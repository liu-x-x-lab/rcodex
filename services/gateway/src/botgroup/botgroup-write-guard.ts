import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import {
  normalizeBotGroupCapabilities,
  normalizeBotGroupResourceScopes,
  parseBotGroupCapabilityPolicyMode,
  type BotGroupCapability,
  type BotGroupCapabilityPolicyMode,
  type BotGroupGitChangeCommit,
  type BotGroupGitChangeFile,
  type BotGroupGitChangesMeta,
  type BotGroupGitCommitState,
  type BotGroupMemberBinding,
  type BotGroupRole,
} from "./botgroup-types.js";

const execFileAsync = promisify(execFile);
const GIT_TIMEOUT_MS = 10_000;
const MAX_HASH_FILES = 64;
const MAX_HASH_FILE_BYTES = 512 * 1024;
const MAX_GIT_CHANGE_FILES = 50;
const MAX_GIT_CHANGE_COMMITS = 10;

export interface GitStatusEntry {
  relPath: string;
  xy: string;
  origPath?: string;
}

export interface GitWriteSnapshot {
  repoRoot: string;
  headSha: string;
  entries: Map<string, GitStatusEntry>;
  dirtyHashes: Map<string, string>;
}

export interface UnauthorizedWriteGuardResult {
  detected: boolean;
  reverted: boolean;
  addedOrModifiedPaths: string[];
  revertedPaths: string[];
  /** 回合前原本已脏但回合中被追加修改、或因并发研发未自动回退的路径清单。 */
  unrevertedPaths: string[];
  headChanged: boolean;
}

/**
 * 老配置缺省 capabilities（undefined）时的 role 兼容推导集合。
 * 安全红线：严禁自动新增 git.push_feature / pr.create / deploy.production。
 */
const LEGACY_ROLE_CAPABILITIES: Record<BotGroupRole, readonly BotGroupCapability[]> = {
  dev: [
    "code.write",
    "code.review",
    "test.execute",
    "artifact.write",
    "git.commit_local",
    "orchestrate.delegate",
    "approval.request",
  ],
  ops: [
    "code.write",
    "code.review",
    "test.execute",
    "artifact.write",
    "git.commit_local",
    "deploy.verify",
    "orchestrate.delegate",
    "approval.request",
  ],
  lead: [
    "code.review",
    "artifact.write",
    "deploy.verify",
    "orchestrate.delegate",
    "approval.request",
  ],
  reviewer: [
    "code.review",
    "artifact.write",
    "orchestrate.delegate",
    "approval.request",
  ],
  specialist: [
    "artifact.write",
    "orchestrate.delegate",
    "approval.request",
  ],
};

/**
 * 新配置显式推荐权限模板（面向 enforced 模式迁移与配置示例）：
 * - ops_delivery 显式排除 code.write 与 git.commit_local；
 * - architect_readonly 显式排除 code.write 与 git.commit_local；
 * - qa_tester 独立持有 test.execute，不具备源码写权。
 */
export const RECOMMENDED_PROFILE_CAPABILITIES = {
  lead: [
    "code.review",
    "artifact.write",
    "deploy.verify",
    "orchestrate.delegate",
    "approval.request",
  ],
  dev_implementer: [
    "code.write",
    "code.review",
    "test.execute",
    "artifact.write",
    "git.commit_local",
    "orchestrate.delegate",
    "approval.request",
  ],
  architect_readonly: [
    "code.review",
    "artifact.write",
    "orchestrate.delegate",
    "approval.request",
  ],
  ops_delivery: [
    "code.review",
    "artifact.write",
    "git.push_feature",
    "pr.create",
    "deploy.verify",
    "orchestrate.delegate",
    "approval.request",
  ],
  qa_tester: [
    "test.execute",
    "artifact.write",
    "deploy.verify",
    "orchestrate.delegate",
    "approval.request",
  ],
  designer: [
    "artifact.write",
    "orchestrate.delegate",
    "approval.request",
  ],
} as const satisfies Record<string, readonly BotGroupCapability[]>;

export interface ResolvedMemberCapabilities {
  policyMode: BotGroupCapabilityPolicyMode;
  source: "explicit" | "legacy_role";
  capabilities: ReadonlySet<BotGroupCapability>;
  legacyCapabilities: ReadonlySet<BotGroupCapability>;
  /** 实际生效的能力集合：shadow 模式恒等于 legacyCapabilities；enforced 模式按显式能力执行。 */
  effectiveCapabilities: ReadonlySet<BotGroupCapability>;
  /** 显式配置与旧 role 推导存在差异时返回结构化 diff（不含任何敏感信息）。 */
  shadowDiff: {
    added: BotGroupCapability[];
    removed: BotGroupCapability[];
  } | null;
}

/**
 * 统一成员权限解析器（角色 / 职能 / 权限三元分离唯一真源）：
 * - 老配置 capabilities === undefined 时按 role 推导兼容集合（不新增高危远端/发布权限）；
 * - 新配置显式 capabilities: [] 代表零授权，严禁回退到 role 默认值；
 * - 非法 policyMode 或非法 capabilities 必须抛 BotGroupValidationError 拒绝生效，严禁静默降级为 shadow 或回退扩权；
 * - 身份文件、模型输出或队友派单均不可在此扩权。
 */
export function resolveMemberCapabilities(
  member: Pick<BotGroupMemberBinding, "role" | "capabilities">,
  groupPolicyMode: BotGroupCapabilityPolicyMode = "shadow",
): ResolvedMemberCapabilities {
  const policyMode = parseBotGroupCapabilityPolicyMode(groupPolicyMode, "shadow");
  const legacyCapabilities = new Set<BotGroupCapability>(
    LEGACY_ROLE_CAPABILITIES[member.role] ?? [],
  );
  const normalizedExplicit = normalizeBotGroupCapabilities(member.capabilities, true);
  const isExplicit = normalizedExplicit !== undefined;
  const capabilities = isExplicit
    ? new Set<BotGroupCapability>(normalizedExplicit)
    : new Set<BotGroupCapability>(legacyCapabilities);

  const added: BotGroupCapability[] = [];
  const removed: BotGroupCapability[] = [];
  if (isExplicit) {
    for (const cap of capabilities) {
      if (!legacyCapabilities.has(cap)) added.push(cap);
    }
    for (const cap of legacyCapabilities) {
      if (!capabilities.has(cap)) removed.push(cap);
    }
  }
  const shadowDiff = added.length > 0 || removed.length > 0
    ? { added, removed }
    : null;

  return {
    policyMode,
    source: isExplicit ? "explicit" : "legacy_role",
    capabilities,
    legacyCapabilities,
    effectiveCapabilities: policyMode === "enforced" ? capabilities : legacyCapabilities,
    shadowDiff,
  };
}

export interface CapabilityGateDecision {
  allowed: boolean;
  code: "capability_denied" | null;
  statusCode: 200 | 403;
  capability: BotGroupCapability;
  policyMode: BotGroupCapabilityPolicyMode;
  source: "explicit" | "legacy_role";
  /** shadow 模式下当前放行但切换 enforced 后将被拒绝时为 true，供外层记录灰度差异。 */
  shadowDenied: boolean;
  reason: string | null;
}

/**
 * 统一能力门禁判定函数：
 * - enforced 模式下缺少对应 capability 时硬拒绝并返回 capability_denied / 403；
 * - shadow 模式下沿用旧 role 推导，同时标记 shadowDenied 供日志观测。
 */
export function evaluateMemberCapabilityGate(
  member: Pick<BotGroupMemberBinding, "role" | "capabilities">,
  capability: BotGroupCapability,
  groupPolicyMode: BotGroupCapabilityPolicyMode = "shadow",
): CapabilityGateDecision {
  const resolved = resolveMemberCapabilities(member, groupPolicyMode);
  const hasEffective = resolved.effectiveCapabilities.has(capability);
  const hasExplicit = resolved.capabilities.has(capability);
  const shadowDenied = resolved.policyMode === "shadow" && hasEffective && !hasExplicit;

  if (!hasEffective) {
    return {
      allowed: false,
      code: "capability_denied",
      statusCode: 403,
      capability,
      policyMode: resolved.policyMode,
      source: resolved.source,
      shadowDenied: false,
      reason: `成员缺少 ${capability} 权限`,
    };
  }
  return {
    allowed: true,
    code: null,
    statusCode: 200,
    capability,
    policyMode: resolved.policyMode,
    source: resolved.source,
    shadowDenied,
    reason: null,
  };
}

export function hasMemberCapability(
  member: Pick<BotGroupMemberBinding, "role" | "capabilities">,
  capability: BotGroupCapability,
  groupPolicyMode: BotGroupCapabilityPolicyMode = "shadow",
): boolean {
  return resolveMemberCapabilities(member, groupPolicyMode).effectiveCapabilities.has(capability);
}

export function canMemberWriteCode(
  member: Pick<BotGroupMemberBinding, "role" | "capabilities">,
  groupPolicyMode: BotGroupCapabilityPolicyMode = "shadow",
): boolean {
  return hasMemberCapability(member, "code.write", groupPolicyMode);
}

export function canMemberCommitLocal(
  member: Pick<BotGroupMemberBinding, "role" | "capabilities">,
  groupPolicyMode: BotGroupCapabilityPolicyMode = "shadow",
): boolean {
  return hasMemberCapability(member, "git.commit_local", groupPolicyMode);
}

export function canMemberPushFeature(
  member: Pick<BotGroupMemberBinding, "role" | "capabilities">,
  groupPolicyMode: BotGroupCapabilityPolicyMode = "shadow",
): boolean {
  return hasMemberCapability(member, "git.push_feature", groupPolicyMode);
}

export function canMemberCreatePr(
  member: Pick<BotGroupMemberBinding, "role" | "capabilities">,
  groupPolicyMode: BotGroupCapabilityPolicyMode = "shadow",
): boolean {
  return hasMemberCapability(member, "pr.create", groupPolicyMode);
}

export function canMemberReviewCode(
  member: Pick<BotGroupMemberBinding, "role" | "capabilities">,
  groupPolicyMode: BotGroupCapabilityPolicyMode = "shadow",
): boolean {
  return hasMemberCapability(member, "code.review", groupPolicyMode);
}

export function canMemberExecuteTest(
  member: Pick<BotGroupMemberBinding, "role" | "capabilities">,
  groupPolicyMode: BotGroupCapabilityPolicyMode = "shadow",
): boolean {
  return hasMemberCapability(member, "test.execute", groupPolicyMode);
}

export function canMemberVerifyDeploy(
  member: Pick<BotGroupMemberBinding, "role" | "capabilities">,
  groupPolicyMode: BotGroupCapabilityPolicyMode = "shadow",
): boolean {
  return hasMemberCapability(member, "deploy.verify", groupPolicyMode);
}

export function canMemberDeployProduction(
  member: Pick<BotGroupMemberBinding, "role" | "capabilities">,
  groupPolicyMode: BotGroupCapabilityPolicyMode = "shadow",
): boolean {
  return hasMemberCapability(member, "deploy.production", groupPolicyMode);
}

export function canMemberDelegate(
  member: Pick<BotGroupMemberBinding, "role" | "capabilities">,
  groupPolicyMode: BotGroupCapabilityPolicyMode = "shadow",
): boolean {
  return hasMemberCapability(member, "orchestrate.delegate", groupPolicyMode);
}

export function canMemberRequestApproval(
  member: Pick<BotGroupMemberBinding, "role" | "capabilities">,
  groupPolicyMode: BotGroupCapabilityPolicyMode = "shadow",
): boolean {
  return hasMemberCapability(member, "approval.request", groupPolicyMode);
}

export interface ResourceScopeTarget {
  repo?: string;
  branch?: string;
  paths?: readonly string[];
}

export interface ResourceScopeCheckResult {
  allowed: boolean;
  code: "capability_denied" | null;
  statusCode: 200 | 403;
  matchedScopes: string[];
  violatedTargets: string[];
  reason: string | null;
}

/** 归一化受检相对路径并防御 `..` 路径穿越或绝对路径逃逸。 */
function normalizeScopedRelativePath(rawPath: string): string | null {
  const replaced = rawPath.trim().replace(/\\/g, "/");
  if (!replaced || replaced.startsWith("/") || /^[A-Za-z]:\//.test(replaced)) {
    return null;
  }
  const segments = replaced.split("/").filter((seg) => seg !== "" && seg !== ".");
  if (segments.length === 0) return null;
  for (const seg of segments) {
    if (seg === "..") return null;
  }
  return segments.join("/");
}

function escapeRegExpChar(ch: string): string {
  return ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * 线性受限通配符匹配器：
 * - path 维度启用 slashSensitive（`*` 匹配单段，`**` 跨目录段）；
 * - repo / branch 维度允许 `*` 匹配任意字符序列（符合 Git refspec `fix/*` 习惯）。
 */
function matchScopedWildcard(pattern: string, value: string, slashSensitive: boolean): boolean {
  const cleanPattern = pattern.trim();
  if (!cleanPattern) return false;
  if (cleanPattern === "*" && !slashSensitive) return true;
  if (cleanPattern === "**") return true;
  let regexSrc = "^";
  for (let i = 0; i < cleanPattern.length; i += 1) {
    const ch = cleanPattern[i]!;
    if (ch === "*") {
      if (cleanPattern[i + 1] === "*") {
        // 兼容 `dir/**` 匹配 dir 下任意层级（含直接子文件）
        if (slashSensitive && cleanPattern[i + 2] === "/") {
          regexSrc += "(?:.*/)?";
          i += 2;
        } else {
          regexSrc += ".*";
          i += 1;
        }
      } else {
        regexSrc += slashSensitive ? "[^/]*" : ".*";
      }
    } else if (ch === "?") {
      regexSrc += slashSensitive ? "[^/]" : ".";
    } else {
      regexSrc += escapeRegExpChar(ch);
    }
  }
  regexSrc += "$";
  return new RegExp(regexSrc).test(value);
}

/**
 * 成员 resourceScopes 基础路径 / 仓库 / 分支匹配校验纯函数：
 * - resourceScopes === undefined：兼容未配置作用域的老配置，放行；
 * - resourceScopes: []（显式空数组）：拒绝所有受控资源操作，不放行；
 * - 规则格式支持 `repo:<pattern>`、`branch:<pattern>`、`path:<pattern>` 及无前缀相对路径；
 * - 所有已配置维度均须命中，无匹配 scope 时拒绝越界并返回 capability_denied / 403。
 */
export function evaluateMemberResourceScope(
  resourceScopes: readonly string[] | undefined,
  target: ResourceScopeTarget,
  options: { checkPathsOnlyWhenProvided?: boolean } = {},
): ResourceScopeCheckResult {
  if (resourceScopes === undefined) {
    return {
      allowed: true,
      code: null,
      statusCode: 200,
      matchedScopes: [],
      violatedTargets: [],
      reason: null,
    };
  }

  const normalizedScopes = normalizeBotGroupResourceScopes(resourceScopes, true) ?? [];
  if (normalizedScopes.length === 0) {
    return {
      allowed: false,
      code: "capability_denied",
      statusCode: 403,
      matchedScopes: [],
      violatedTargets: ["<empty_resource_scopes>"],
      reason: "成员 resourceScopes 为空数组，拒绝所有受控资源操作。",
    };
  }

  const repoRules: Array<{ raw: string; pattern: string }> = [];
  const branchRules: Array<{ raw: string; pattern: string }> = [];
  const pathRules: Array<{ raw: string; pattern: string }> = [];
  let hasGlobalWildcard = false;
  let hasUnrecognizedRule = false;

  for (const scope of normalizedScopes) {
    if (scope === "*") {
      hasGlobalWildcard = true;
      continue;
    }
    const colonIdx = scope.indexOf(":");
    if (colonIdx > 0) {
      const prefix = scope.slice(0, colonIdx).toLowerCase();
      const pattern = scope.slice(colonIdx + 1).trim();
      if (!pattern) {
        hasUnrecognizedRule = true;
        continue;
      }
      if (prefix === "repo") {
        repoRules.push({ raw: scope, pattern });
      } else if (prefix === "branch") {
        branchRules.push({ raw: scope, pattern });
      } else if (prefix === "path") {
        pathRules.push({ raw: scope, pattern: pattern.replace(/\\/g, "/").replace(/^\.\//, "") });
      } else {
        hasUnrecognizedRule = true;
      }
    } else {
      pathRules.push({ raw: scope, pattern: scope.replace(/\\/g, "/").replace(/^\.\//, "") });
    }
  }

  if (hasGlobalWildcard && normalizedScopes.length === 1) {
    // 仅当显式仅配置单个 "*" 时才视为全局放行；即便如此，仍对显式传入的 paths 执行穿越防御校验。
    if (target.paths && target.paths.length > 0) {
      const invalidPaths: string[] = [];
      for (const rawPath of target.paths) {
        if (!normalizeScopedRelativePath(rawPath)) {
          invalidPaths.push(`path:${rawPath}`);
        }
      }
      if (invalidPaths.length > 0) {
        return {
          allowed: false,
          code: "capability_denied",
          statusCode: 403,
          matchedScopes: [],
          violatedTargets: invalidPaths,
          reason: `操作路径包含非法绝对路径或穿越段：${invalidPaths.join("、")}`,
        };
      }
    }
    return {
      allowed: true,
      code: null,
      statusCode: 200,
      matchedScopes: ["*"],
      violatedTargets: [],
      reason: null,
    };
  }

  if (repoRules.length === 0 && branchRules.length === 0 && pathRules.length === 0) {
    return {
      allowed: false,
      code: "capability_denied",
      statusCode: 403,
      matchedScopes: [],
      violatedTargets: [hasUnrecognizedRule ? "<unrecognized_scope>" : "<no_matching_scope>"],
      reason: "成员 resourceScopes 无可匹配的仓库、分支或路径规则。",
    };
  }

  const matched = new Set<string>();
  const violatedTargets: string[] = [];

  if (repoRules.length > 0) {
    const repoRaw = target.repo?.trim();
    if (!repoRaw) {
      violatedTargets.push("repo:<missing>");
    } else {
      const repoCandidates = new Set<string>([repoRaw, path.basename(repoRaw)]);
      let repoMatched = false;
      for (const rule of repoRules) {
        for (const candidate of repoCandidates) {
          if (matchScopedWildcard(rule.pattern, candidate, false)) {
            matched.add(rule.raw);
            repoMatched = true;
          }
        }
      }
      if (!repoMatched) {
        violatedTargets.push(`repo:${repoRaw}`);
      }
    }
  }

  if (branchRules.length > 0) {
    const branchRaw = target.branch?.trim();
    if (!branchRaw) {
      violatedTargets.push("branch:<missing>");
    } else {
      let branchMatched = false;
      for (const rule of branchRules) {
        if (matchScopedWildcard(rule.pattern, branchRaw, false)) {
          matched.add(rule.raw);
          branchMatched = true;
        }
      }
      if (!branchMatched) {
        violatedTargets.push(`branch:${branchRaw}`);
      }
    }
  }

  if (pathRules.length > 0) {
    if (target.paths === undefined) {
      // 回合前预检仅验证 repo/branch 维度时允许延后到回合后路径检查；普通直接校验缺少 paths 时拒绝放行。
      if (!options.checkPathsOnlyWhenProvided) {
        violatedTargets.push("path:<missing>");
      }
    } else if (target.paths.length === 0) {
      if (!options.checkPathsOnlyWhenProvided) {
        violatedTargets.push("path:<empty>");
      }
    } else {
      for (const rawPath of target.paths) {
        const cleanPath = normalizeScopedRelativePath(rawPath);
        if (!cleanPath) {
          violatedTargets.push(`path:${rawPath}`);
          continue;
        }
        let pathMatched = false;
        for (const rule of pathRules) {
          if (matchScopedWildcard(rule.pattern, cleanPath, true)) {
            matched.add(rule.raw);
            pathMatched = true;
          }
        }
        if (!pathMatched) {
          violatedTargets.push(`path:${cleanPath}`);
        }
      }
    }
  }

  if (violatedTargets.length > 0) {
    return {
      allowed: false,
      code: "capability_denied",
      statusCode: 403,
      matchedScopes: Array.from(matched),
      violatedTargets,
      reason: `操作目标越出成员 resourceScopes 授权范围：${violatedTargets.join("、")}`,
    };
  }

  return {
    allowed: true,
    code: null,
    statusCode: 200,
    matchedScopes: Array.from(matched),
    violatedTargets: [],
    reason: null,
  };
}

export interface ResourceScopeWriteGuardResult {
  detected: boolean;
  code: "capability_denied" | null;
  statusCode: 200 | 403;
  violatedPaths: string[];
  committedViolatedPaths: string[];
  revertedPaths: string[];
  unrevertedPaths: string[];
  headChanged: boolean;
  reason: string | null;
}

/**
 * enforced 模式下检查研发成员本轮实际触碰的文件（含未提交改动与回合内新增 git commit 改动）是否越出 resourceScopes：
 * - 回合后实采当前 HEAD 分支，防回合内切分支绕过；
 * - 同步检查 `before.headSha..after.headSha` 提交差异，防越界修改后立即 git commit 绕过；
 * - 对未提交的越界新增文件按 allowRevert 决定是否自动回退（并发研发时 allowRevert=false 禁止误删队友代码）；
 * - 工作树核验异常时 fail-closed 返回 capability_denied / 403，严禁静默放行。
 */
export async function inspectAndGuardResourceScopeWrites(input: {
  workspacePath: string;
  before: GitWriteSnapshot | null;
  resourceScopes: readonly string[] | undefined;
  repo?: string;
  branch?: string;
  allowRevert: boolean;
}): Promise<ResourceScopeWriteGuardResult> {
  if (input.resourceScopes === undefined) {
    return {
      detected: false,
      code: null,
      statusCode: 200,
      violatedPaths: [],
      committedViolatedPaths: [],
      revertedPaths: [],
      unrevertedPaths: [],
      headChanged: false,
      reason: null,
    };
  }
  if (!input.before) {
    return {
      detected: true,
      code: "capability_denied",
      statusCode: 403,
      violatedPaths: [],
      committedViolatedPaths: [],
      revertedPaths: [],
      unrevertedPaths: [],
      headChanged: false,
      reason: "缺失回合前 Git 快照，无法完成 resourceScopes 越界核验（拒绝静默放行）。",
    };
  }
  const after = await captureGitWriteSnapshot(input.workspacePath);
  if (!after) {
    return {
      detected: true,
      code: "capability_denied",
      statusCode: 403,
      violatedPaths: [],
      committedViolatedPaths: [],
      revertedPaths: [],
      unrevertedPaths: [],
      headChanged: false,
      reason: "回合后 Git 工作树快照采集失败，无法完成 resourceScopes 越界核验（拒绝静默放行）。",
    };
  }

  const { newlyDirtied, modifiedPreexisting } = diffSnapshotsForTouched(input.before, after);
  const dirtyTouched = [...newlyDirtied, ...modifiedPreexisting];
  const headChanged = Boolean(
    input.before.headSha && after.headSha && input.before.headSha !== after.headSha,
  );

  // 逐提交收集 before.headSha..after.headSha 区间内全部触碰路径（覆盖“中途提交越界文件后又删回/恢复”的绕过场景）
  const committedPathSetRaw = new Set<string>();
  if (headChanged) {
    try {
      const [diffRaw, logRaw] = await Promise.all([
        runGitCommand(
          ["-c", "core.quotepath=false", "diff", "--name-only", "-z", `${input.before.headSha}..${after.headSha}`],
          after.repoRoot,
        ),
        runGitCommand(
          ["-c", "core.quotepath=false", "log", "-m", "--format=", "--name-only", "-z", `${input.before.headSha}..${after.headSha}`],
          after.repoRoot,
        ),
      ]);
      for (const rawOutput of [diffRaw, logRaw]) {
        for (const token of rawOutput.split("\0")) {
          // git log --format= --name-only -z 在多提交之间可能附带前导/尾随换行符，需去除边界换行
          const clean = token.replace(/^[\r\n]+|[\r\n]+$/g, "").trim();
          if (clean) committedPathSetRaw.add(clean);
        }
      }
    } catch {
      return {
        detected: true,
        code: "capability_denied",
        statusCode: 403,
        violatedPaths: [],
        committedViolatedPaths: [],
        revertedPaths: [],
        unrevertedPaths: [],
        headChanged: true,
        reason: "回合内 HEAD 发生变化且提交历史差异核验失败，拒绝静默放行。",
      };
    }
  }
  const committedPaths = Array.from(committedPathSetRaw);

  const allPathSet = new Set<string>([
    ...dirtyTouched.map((entry) => entry.relPath),
    ...committedPaths,
  ]);
  if (allPathSet.size === 0 && !headChanged) {
    return {
      detected: false,
      code: null,
      statusCode: 200,
      violatedPaths: [],
      committedViolatedPaths: [],
      revertedPaths: [],
      unrevertedPaths: [],
      headChanged: false,
      reason: null,
    };
  }

  // 优先实采当前 HEAD 实际分支，防止回合内切到未授权分支后沿用回合前旧分支名绕过
  const liveBranchRaw = await runGitCommand(["rev-parse", "--abbrev-ref", "HEAD"], after.repoRoot)
    .then((s) => s.trim())
    .catch(() => "");
  const branch = liveBranchRaw || input.branch;
  const repo = input.repo ?? path.basename(after.repoRoot);
  const allPaths = Array.from(allPathSet);
  const check = evaluateMemberResourceScope(
    input.resourceScopes,
    {
      repo,
      ...(branch ? { branch } : {}),
      ...(allPaths.length > 0 ? { paths: allPaths } : {}),
    },
    ...(allPaths.length === 0 ? [{ checkPathsOnlyWhenProvided: true }] : []),
  );
  if (check.allowed) {
    return {
      detected: false,
      code: null,
      statusCode: 200,
      violatedPaths: [],
      committedViolatedPaths: [],
      revertedPaths: [],
      unrevertedPaths: [],
      headChanged,
      reason: null,
    };
  }

  const violatedPathSet = new Set<string>();
  const nonPathViolation = check.violatedTargets.some((t) => !t.startsWith("path:"));
  if (nonPathViolation) {
    for (const p of allPaths) violatedPathSet.add(p);
  } else {
    for (const target of check.violatedTargets) {
      if (target.startsWith("path:")) {
        violatedPathSet.add(target.slice("path:".length));
      }
    }
  }

  const committedPathSet = new Set(committedPaths);
  const committedViolatedPaths = committedPaths.filter((p) => violatedPathSet.has(p));
  const revertedPaths: string[] = [];
  const unrevertedPathSet = new Set<string>(committedViolatedPaths);

  for (const entry of modifiedPreexisting) {
    if (violatedPathSet.has(entry.relPath)) {
      unrevertedPathSet.add(entry.relPath);
    }
  }
  for (const entry of newlyDirtied) {
    if (!violatedPathSet.has(entry.relPath)) continue;
    if (input.allowRevert) {
      const ok = await revertSingleNewEntry(after.repoRoot, entry);
      if (ok) revertedPaths.push(entry.relPath);
      else unrevertedPathSet.add(entry.relPath);
    } else {
      unrevertedPathSet.add(entry.relPath);
    }
  }
  // 若非路径维度越界且有已提交文件但未被上述遍历覆盖，全部记入 unreverted
  for (const p of violatedPathSet) {
    if (committedPathSet.has(p)) unrevertedPathSet.add(p);
  }

  return {
    detected: true,
    code: "capability_denied",
    statusCode: 403,
    violatedPaths: Array.from(violatedPathSet),
    committedViolatedPaths,
    revertedPaths,
    unrevertedPaths: Array.from(unrevertedPathSet),
    headChanged,
    reason: check.reason,
  };
}

/** @deprecated 请改用 resolveMemberCapabilities / canMemberWriteCode。 */
export function isImplementerGroupRole(role: BotGroupRole): boolean {
  return role === "dev" || role === "ops";
}

async function runGitCommand(args: string[], cwd: string): Promise<string> {
  const { stdout } = await execFileAsync("git", args, {
    cwd,
    timeout: GIT_TIMEOUT_MS,
    maxBuffer: 4 * 1024 * 1024,
    env: {
      ...process.env,
      GIT_OPTIONAL_LOCKS: "0",
    },
  });
  return stdout;
}

function parsePorcelainZ(raw: string): Map<string, GitStatusEntry> {
  const result = new Map<string, GitStatusEntry>();
  if (!raw) return result;
  const tokens = raw.split("\0");
  let idx = 0;
  while (idx < tokens.length) {
    const token = tokens[idx]!;
    idx += 1;
    if (!token || token.length < 4) continue;
    const xy = token.slice(0, 2);
    const relPath = token.slice(3);
    if (!relPath) continue;
    let origPath: string | undefined;
    if (xy[0] === "R" || xy[0] === "C" || xy[1] === "R" || xy[1] === "C") {
      const nextToken = tokens[idx];
      if (nextToken) {
        origPath = nextToken;
        idx += 1;
      }
    }
    result.set(relPath, { relPath, xy, ...(origPath ? { origPath } : {}) });
  }
  return result;
}

async function computeDirtyFileHashes(
  repoRoot: string,
  entries: Map<string, GitStatusEntry>,
): Promise<Map<string, string>> {
  const hashes = new Map<string, string>();
  let count = 0;
  for (const entry of entries.values()) {
    if (count >= MAX_HASH_FILES) break;
    if (entry.xy[1] === "D" || entry.xy[0] === "D") {
      hashes.set(entry.relPath, "__deleted__");
      count += 1;
      continue;
    }
    const absPath = path.resolve(repoRoot, entry.relPath);
    if (!absPath.startsWith(`${repoRoot}${path.sep}`)) continue;
    try {
      const stat = await fs.lstat(absPath);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_HASH_FILE_BYTES) continue;
      const content = await fs.readFile(absPath);
      hashes.set(entry.relPath, createHash("sha1").update(content).digest("hex"));
      count += 1;
    } catch {
      // 忽略瞬时不可读文件
    }
  }
  return hashes;
}

/**
 * 采集 Git 工作树快照（0 Token，仅执行 `git status --porcelain -z` 与 `rev-parse`）。
 * 若目录不属于 Git 仓库则返回 `null`，避免非仓库目录触发误报。
 */
export async function captureGitWriteSnapshot(
  workspacePath: string,
): Promise<GitWriteSnapshot | null> {
  try {
    const rawRoot = await runGitCommand(["rev-parse", "--show-toplevel"], workspacePath);
    const repoRoot = path.resolve(rawRoot.trim());
    if (!repoRoot) return null;

    const headSha = await runGitCommand(["rev-parse", "--verify", "HEAD"], repoRoot)
      .then((s) => s.trim())
      .catch(() => "");

    const rawStatus = await runGitCommand(
      ["-c", "core.quotepath=false", "status", "--porcelain", "-z", "-uall"],
      repoRoot,
    );
    const entries = parsePorcelainZ(rawStatus);
    const dirtyHashes = await computeDirtyFileHashes(repoRoot, entries);
    return { repoRoot, headSha, entries, dirtyHashes };
  } catch {
    return null;
  }
}

async function existsInHead(repoRoot: string, relPath: string): Promise<boolean> {
  try {
    await runGitCommand(["cat-file", "-e", `HEAD:${relPath}`], repoRoot);
    return true;
  } catch {
    return false;
  }
}

async function safeRemoveInRepo(repoRoot: string, relPath: string): Promise<boolean> {
  const absPath = path.resolve(repoRoot, relPath);
  if (absPath === repoRoot || !absPath.startsWith(`${repoRoot}${path.sep}`)) {
    return false;
  }
  await fs.rm(absPath, { force: true, recursive: true });
  return true;
}

async function revertSingleNewEntry(
  repoRoot: string,
  entry: GitStatusEntry,
): Promise<boolean> {
  try {
    if (entry.xy === "??") {
      return await safeRemoveInRepo(repoRoot, entry.relPath);
    }

    if (entry.xy[0] !== " ") {
      await runGitCommand(["reset", "-q", "HEAD", "--", entry.relPath], repoRoot).catch(() => undefined);
    }
    if (entry.origPath) {
      await runGitCommand(["reset", "-q", "HEAD", "--", entry.origPath], repoRoot).catch(() => undefined);
      if (await existsInHead(repoRoot, entry.origPath)) {
        await runGitCommand(["checkout", "--", entry.origPath], repoRoot);
      }
    }

    if (await existsInHead(repoRoot, entry.relPath)) {
      await runGitCommand(["checkout", "--", entry.relPath], repoRoot);
      return true;
    }
    return await safeRemoveInRepo(repoRoot, entry.relPath);
  } catch {
    return false;
  }
}

function diffSnapshotsForTouched(
  before: GitWriteSnapshot,
  after: GitWriteSnapshot,
): {
  newlyDirtied: GitStatusEntry[];
  modifiedPreexisting: GitStatusEntry[];
} {
  const newlyDirtied: GitStatusEntry[] = [];
  const modifiedPreexisting: GitStatusEntry[] = [];
  for (const [relPath, afterEntry] of after.entries.entries()) {
    const beforeEntry = before.entries.get(relPath);
    if (!beforeEntry) {
      newlyDirtied.push(afterEntry);
      continue;
    }
    const prevHash = before.dirtyHashes.get(relPath);
    const nextHash = after.dirtyHashes.get(relPath);
    if (prevHash !== undefined && nextHash !== undefined && prevHash !== nextHash) {
      modifiedPreexisting.push(afterEntry);
    }
  }
  return { newlyDirtied, modifiedPreexisting };
}

function mapPorcelainStatusCode(xy: string): "A" | "M" | "D" | "R" {
  if (xy === "??" || xy[0] === "A" || xy[1] === "A") return "A";
  if (xy[0] === "D" || xy[1] === "D") return "D";
  if (xy[0] === "R" || xy[1] === "R") return "R";
  return "M";
}

function parseNumstatZ(raw: string): Map<string, { additions: number; deletions: number; originalPath?: string }> {
  const map = new Map<string, { additions: number; deletions: number; originalPath?: string }>();
  if (!raw) return map;
  const tokens = raw.split("\0");
  let idx = 0;
  while (idx < tokens.length) {
    const token = tokens[idx]!;
    idx += 1;
    if (!token) continue;
    const firstTab = token.indexOf("\t");
    const secondTab = firstTab >= 0 ? token.indexOf("\t", firstTab + 1) : -1;
    if (firstTab < 0 || secondTab < 0) continue;
    const rawAdd = token.slice(0, firstTab);
    const rawDel = token.slice(firstTab + 1, secondTab);
    const additions = rawAdd === "-" ? 0 : Math.max(0, Number.parseInt(rawAdd, 10) || 0);
    const deletions = rawDel === "-" ? 0 : Math.max(0, Number.parseInt(rawDel, 10) || 0);
    let filePath = token.slice(secondTab + 1);
    let originalPath: string | undefined;
    if (filePath === "") {
      // `-z` 重命名/复制条目的格式为 `<add>\t<del>\t\0<oldPath>\0<newPath>\0`。
      const oldTok = tokens[idx];
      const newTok = tokens[idx + 1];
      if (oldTok && newTok) {
        originalPath = oldTok;
        filePath = newTok;
        idx += 2;
      } else {
        continue;
      }
    }
    if (!filePath) continue;
    const prev = map.get(filePath);
    map.set(filePath, {
      additions: (prev?.additions ?? 0) + additions,
      deletions: (prev?.deletions ?? 0) + deletions,
      ...(originalPath ? { originalPath } : prev?.originalPath ? { originalPath: prev.originalPath } : {}),
    });
  }
  return map;
}

function parseNameStatusZ(raw: string): Map<string, { status: "A" | "M" | "D" | "R"; originalPath?: string }> {
  const map = new Map<string, { status: "A" | "M" | "D" | "R"; originalPath?: string }>();
  if (!raw) return map;
  const tokens = raw.split("\0");
  let idx = 0;
  while (idx < tokens.length) {
    const statusTok = tokens[idx]!;
    idx += 1;
    if (!statusTok) continue;
    const code = statusTok[0] ?? "M";
    if (code === "R" || code === "C") {
      const orig = tokens[idx];
      const next = tokens[idx + 1];
      idx += 2;
      if (next) {
        map.set(next, { status: "R", ...(orig ? { originalPath: orig } : {}) });
      }
      continue;
    }
    const relPath = tokens[idx];
    idx += 1;
    if (!relPath) continue;
    const status: "A" | "M" | "D" | "R" = code === "A" ? "A" : code === "D" ? "D" : "M";
    map.set(relPath, { status });
  }
  return map;
}

async function countUntrackedFileLines(repoRoot: string, relPath: string): Promise<number> {
  const absPath = path.resolve(repoRoot, relPath);
  if (!absPath.startsWith(`${repoRoot}${path.sep}`)) return 0;
  try {
    const stat = await fs.lstat(absPath);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_HASH_FILE_BYTES) return 0;
    const buf = await fs.readFile(absPath);
    if (buf.length === 0) return 0;
    // 二进制文件不计行数，避免失真。
    if (buf.subarray(0, Math.min(buf.length, 4096)).includes(0)) return 0;
    let lines = 1;
    for (let i = 0; i < buf.length; i += 1) {
      if (buf[i] === 0x0a) lines += 1;
    }
    if (buf[buf.length - 1] === 0x0a) lines -= 1;
    return Math.max(0, lines);
  } catch {
    return 0;
  }
}

/**
 * 采集研发类成员（dev/ops）单轮产出的 Git 变更摘要（路径、状态、增删行数、本轮新增 Commit），
 * 绝不保存 Diff 正文；若工作树在本轮无任何新增变更且 HEAD 未推进则返回 `null`。
 */
export async function collectImplementerGitChanges(input: {
  workspacePath: string;
  before: GitWriteSnapshot | null;
}): Promise<BotGroupGitChangesMeta | null> {
  if (!input.before) return null;
  const after = await captureGitWriteSnapshot(input.workspacePath);
  if (!after) return null;

  const branchRaw = await runGitCommand(["rev-parse", "--abbrev-ref", "HEAD"], after.repoRoot)
    .then((s) => s.trim())
    .catch(() => "");
  const branch = branchRaw && branchRaw !== "HEAD" ? branchRaw : undefined;

  const commits: BotGroupGitChangeCommit[] = [];
  const mergedFiles = new Map<string, BotGroupGitChangeFile>();

  if (input.before.headSha && after.headSha && input.before.headSha !== after.headSha) {
    const range = `${input.before.headSha}..${after.headSha}`;
    const logRaw = await runGitCommand(
      [
        "log",
        "--no-show-signature",
        "--no-decorate",
        "--no-notes",
        "--no-color",
        `--max-count=${MAX_GIT_CHANGE_COMMITS}`,
        "--format=%H%x00%h%x00%s%x00",
        range,
      ],
      after.repoRoot,
    ).catch(() => "");
    if (logRaw) {
      const parts = logRaw.split("\0");
      for (let i = 0; i + 2 < parts.length && commits.length < MAX_GIT_CHANGE_COMMITS; i += 3) {
        const hash = parts[i]!.trim();
        const shortHash = parts[i + 1]!.trim();
        const subject = parts[i + 2]!.replace(/\s+/g, " ").trim().slice(0, 160);
        if (hash && shortHash) {
          commits.push({ hash, shortHash, subject });
        }
      }
    }

    const [nameStatusRaw, numstatRaw] = await Promise.all([
      runGitCommand(
        ["-c", "core.quotepath=false", "diff", "--name-status", "--find-renames", "-z", input.before.headSha, after.headSha],
        after.repoRoot,
      ).catch(() => ""),
      runGitCommand(
        ["-c", "core.quotepath=false", "diff", "--numstat", "--find-renames", "-z", input.before.headSha, after.headSha],
        after.repoRoot,
      ).catch(() => ""),
    ]);
    const commitStatuses = parseNameStatusZ(nameStatusRaw);
    const commitStats = parseNumstatZ(numstatRaw);
    for (const relPath of new Set([...commitStatuses.keys(), ...commitStats.keys()])) {
      const st = commitStatuses.get(relPath);
      const ns = commitStats.get(relPath);
      const originalPath = st?.originalPath ?? ns?.originalPath;
      mergedFiles.set(relPath, {
        path: relPath,
        ...(originalPath ? { originalPath } : {}),
        status: st?.status ?? "M",
        additions: ns?.additions ?? 0,
        deletions: ns?.deletions ?? 0,
        committed: true,
      });
    }
  }

  const { newlyDirtied, modifiedPreexisting } = diffSnapshotsForTouched(input.before, after);
  const touchedEntries = [...newlyDirtied, ...modifiedPreexisting];
  const trackedTouched = touchedEntries.filter((e) => e.xy !== "??");
  const untrackedTouched = touchedEntries.filter((e) => e.xy === "??");

  let trackedNumstat = new Map<string, { additions: number; deletions: number; originalPath?: string }>();
  if (trackedTouched.length > 0 && after.headSha) {
    const pathArgs = trackedTouched.slice(0, MAX_HASH_FILES).map((e) => e.relPath);
    const diffRaw = await runGitCommand(
      ["-c", "core.quotepath=false", "diff", "--numstat", "-z", "HEAD", "--", ...pathArgs],
      after.repoRoot,
    ).catch(() => "");
    trackedNumstat = parseNumstatZ(diffRaw);
  }

  for (const entry of trackedTouched) {
    const ns = trackedNumstat.get(entry.relPath);
    const prev = mergedFiles.get(entry.relPath);
    const originalPath = entry.origPath ?? ns?.originalPath ?? prev?.originalPath;
    mergedFiles.set(entry.relPath, {
      path: entry.relPath,
      ...(originalPath ? { originalPath } : {}),
      status: mapPorcelainStatusCode(entry.xy),
      additions: (prev?.additions ?? 0) + (ns?.additions ?? 0),
      deletions: (prev?.deletions ?? 0) + (ns?.deletions ?? 0),
      committed: false,
    });
  }

  for (const entry of untrackedTouched.slice(0, MAX_HASH_FILES)) {
    const lineCount = await countUntrackedFileLines(after.repoRoot, entry.relPath);
    const prev = mergedFiles.get(entry.relPath);
    mergedFiles.set(entry.relPath, {
      path: entry.relPath,
      status: "A",
      additions: (prev?.additions ?? 0) + lineCount,
      deletions: prev?.deletions ?? 0,
      committed: false,
    });
  }

  const allFiles = [...mergedFiles.values()].sort((a, b) => a.path.localeCompare(b.path));
  if (commits.length === 0 && allFiles.length === 0) {
    return null;
  }

  let totalAdditions = 0;
  let totalDeletions = 0;
  let uncommittedCount = 0;
  let hasCommittedFile = false;
  for (const f of allFiles) {
    totalAdditions += f.additions;
    totalDeletions += f.deletions;
    if (f.committed === false) {
      uncommittedCount += 1;
    } else if (f.committed === true) {
      hasCommittedFile = true;
    }
  }
  const hasCommittedWork = commits.length > 0 || hasCommittedFile;
  const commitState: BotGroupGitCommitState = uncommittedCount === 0
    ? "committed"
    : hasCommittedWork
      ? "partial"
      : "uncommitted";
  const truncated = allFiles.length > MAX_GIT_CHANGE_FILES;
  return {
    ...(branch ? { branch } : {}),
    ...(input.before.headSha ? { baseSha: input.before.headSha } : {}),
    ...(after.headSha ? { headSha: after.headSha } : {}),
    commits,
    files: truncated ? allFiles.slice(0, MAX_GIT_CHANGE_FILES) : allFiles,
    totalFiles: allFiles.length,
    additions: totalAdditions,
    deletions: totalDeletions,
    commitState,
    uncommittedCount,
    ...(truncated ? { truncated: true } : {}),
  };
}

/**
 * 比对非研发成员回合前后的 Git 工作树快照：
 * - 仅针对本轮新增变脏/新建的文件做精准回退（不碰回合前原有未提交改动）；
 * - 当回合窗口内存在并发研发/运维活动时（allowRevert=false），绝不自动回退以免误伤，仅返回告警清单。
 */
export async function inspectAndGuardUnauthorizedWrites(input: {
  workspacePath: string;
  before: GitWriteSnapshot | null;
  allowRevert: boolean;
}): Promise<UnauthorizedWriteGuardResult> {
  if (!input.before) {
    return {
      detected: false,
      reverted: false,
      addedOrModifiedPaths: [],
      revertedPaths: [],
      unrevertedPaths: [],
      headChanged: false,
    };
  }

  const after = await captureGitWriteSnapshot(input.workspacePath);
  if (!after) {
    return {
      detected: false,
      reverted: false,
      addedOrModifiedPaths: [],
      revertedPaths: [],
      unrevertedPaths: [],
      headChanged: false,
    };
  }

  const { newlyDirtied, modifiedPreexisting } = diffSnapshotsForTouched(input.before, after);

  const headChanged = Boolean(input.before.headSha && after.headSha && input.before.headSha !== after.headSha);
  const allDetectedPaths = [
    ...newlyDirtied.map((e) => e.relPath),
    ...modifiedPreexisting.map((e) => e.relPath),
  ];

  if (allDetectedPaths.length === 0 && !headChanged) {
    return {
      detected: false,
      reverted: false,
      addedOrModifiedPaths: [],
      revertedPaths: [],
      unrevertedPaths: [],
      headChanged: false,
    };
  }

  const revertedPaths: string[] = [];
  const unrevertedPaths: string[] = modifiedPreexisting.map((e) => e.relPath);

  if (input.allowRevert && newlyDirtied.length > 0) {
    for (const entry of newlyDirtied) {
      const ok = await revertSingleNewEntry(after.repoRoot, entry);
      if (ok) {
        revertedPaths.push(entry.relPath);
      } else {
        unrevertedPaths.push(entry.relPath);
      }
    }
  } else {
    for (const entry of newlyDirtied) {
      unrevertedPaths.push(entry.relPath);
    }
  }

  return {
    detected: true,
    reverted: input.allowRevert && revertedPaths.length > 0,
    addedOrModifiedPaths: allDetectedPaths,
    revertedPaths,
    unrevertedPaths,
    headChanged,
  };
}
