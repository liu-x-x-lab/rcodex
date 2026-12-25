import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  BOTGROUP_CAPABILITIES,
  BotGroupValidationError,
  normalizeBotGroupCapabilities,
  normalizeBotGroupResourceScopes,
  parseBotGroupCapabilityPolicyMode,
  type BotGroupConfig,
  type BotGroupMemberBinding,
} from "./botgroup-types.js";
import { BotGroupStore } from "./botgroup-store.js";
import {
  canMemberCommitLocal,
  canMemberCreatePr,
  canMemberDelegate,
  canMemberDeployProduction,
  canMemberExecuteTest,
  canMemberPushFeature,
  canMemberRequestApproval,
  canMemberReviewCode,
  canMemberVerifyDeploy,
  canMemberWriteCode,
  captureGitWriteSnapshot,
  evaluateMemberCapabilityGate,
  evaluateMemberResourceScope,
  inspectAndGuardResourceScopeWrites,
  RECOMMENDED_PROFILE_CAPABILITIES,
  resolveMemberCapabilities,
} from "./botgroup-write-guard.js";
import {
  actionMcpServers,
  BotGroupActionToolPolicy,
} from "./botgroup-action-tool-policy.js";
import { BotGroupActionToolRouteService } from "./botgroup-action-tool-route.js";
import { buildGroupChatStaticInstructions } from "./botgroup-prompt.js";
import { BotGroupService } from "./botgroup-service.js";
import { BotGroupTaskLedger } from "./botgroup-task-ledger.js";
import type { StartSessionRequest } from "../codex-session-manager.js";
import type { ServerMessage } from "../protocol.js";
import type { RemoteSession } from "../session.js";
import type { SessionTimelineEntry } from "../session-history.js";
import type { TaskBotSessionManager } from "../taskbot-service.js";
import { TaskBotStore } from "../taskbot-store.js";
import type { TaskBotConfig } from "../taskbot-types.js";

function makeMember(
  overrides: Partial<BotGroupMemberBinding> = {},
): BotGroupMemberBinding {
  return {
    botId: "bot-1",
    role: "dev",
    handle: "bot-1",
    focus: "核心开发",
    ...overrides,
  };
}

function makeBot(id = "bot-1", name = "测试成员"): TaskBotConfig {
  const now = new Date().toISOString();
  return {
    id,
    name,
    description: "",
    provider: "codex",
    model: "gpt-5.4",
    enabled: true,
    repoKnowledgePaths: [],
    createdAt: now,
    updatedAt: now,
  } as TaskBotConfig;
}

function makeGroup(overrides: Partial<BotGroupConfig> = {}): BotGroupConfig {
  const now = new Date().toISOString();
  return {
    id: "g-cap-test",
    name: "权限测试群",
    description: "",
    workspacePath: "/tmp/mock-repo",
    enabled: true,
    members: [
      makeMember({ botId: "lead-1", role: "lead", handle: "lead" }),
      makeMember({ botId: "bot-1", role: "dev", handle: "dev" }),
    ],
    orchestration: {
      autonomousEnabled: true,
      maxAutonomousHops: 4,
      maxPingPongRounds: 2,
    },
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

test("老配置缺省 capabilities 按 role 推导兼容集合且不自动授予高危远端/部署权限", () => {
  assert.ok(BOTGROUP_CAPABILITIES.includes("test.execute"));
  for (const role of ["lead", "dev", "ops", "reviewer", "specialist"] as const) {
    const member = makeMember({ role, capabilities: undefined });
    const resolvedShadow = resolveMemberCapabilities(member, "shadow");
    const resolvedEnforced = resolveMemberCapabilities(member, "enforced");

    assert.equal(resolvedShadow.source, "legacy_role");
    assert.equal(resolvedShadow.shadowDiff, null);
    assert.equal(resolvedEnforced.source, "legacy_role");
    // 安全红线：任何老角色缺省都不自动获得远端推送、建 PR、正式部署权限
    assert.equal(canMemberPushFeature(member, "enforced"), false);
    assert.equal(canMemberCreatePr(member, "enforced"), false);
    assert.equal(canMemberDeployProduction(member, "enforced"), false);
  }

  assert.equal(canMemberWriteCode(makeMember({ role: "dev" }), "enforced"), true);
  assert.equal(canMemberWriteCode(makeMember({ role: "ops" }), "enforced"), true);
  assert.equal(canMemberExecuteTest(makeMember({ role: "dev" }), "enforced"), true);
  assert.equal(canMemberExecuteTest(makeMember({ role: "specialist" }), "enforced"), false);
  assert.equal(
    canMemberExecuteTest(
      makeMember({ role: "specialist", capabilities: [...RECOMMENDED_PROFILE_CAPABILITIES.qa_tester] }),
      "enforced",
    ),
    true,
  );
  assert.equal(canMemberVerifyDeploy(makeMember({ role: "ops" }), "enforced"), true);
  assert.equal(canMemberVerifyDeploy(makeMember({ role: "lead" }), "enforced"), true);
  assert.equal(canMemberWriteCode(makeMember({ role: "lead" }), "enforced"), false);
  assert.equal(canMemberWriteCode(makeMember({ role: "reviewer" }), "enforced"), false);
  assert.equal(canMemberWriteCode(makeMember({ role: "specialist" }), "enforced"), false);

  // 核对推荐预设模板：运维显式排除 code.write / git.commit_local；只读架构师显式排除 code.write / git.commit_local
  assert.equal((RECOMMENDED_PROFILE_CAPABILITIES.ops_delivery as readonly string[]).includes("code.write"), false);
  assert.equal((RECOMMENDED_PROFILE_CAPABILITIES.ops_delivery as readonly string[]).includes("git.commit_local"), false);
  assert.equal((RECOMMENDED_PROFILE_CAPABILITIES.architect_readonly as readonly string[]).includes("code.write"), false);
  assert.equal((RECOMMENDED_PROFILE_CAPABILITIES.architect_readonly as readonly string[]).includes("git.commit_local"), false);
  assert.equal((RECOMMENDED_PROFILE_CAPABILITIES.qa_tester as readonly string[]).includes("test.execute"), true);
  assert.equal((RECOMMENDED_PROFILE_CAPABILITIES.qa_tester as readonly string[]).includes("code.write"), false);
});

test("显式 capabilities: [] 代表零授权，enforced 下严禁回退角色默认值", () => {
  const devZero = makeMember({ role: "dev", capabilities: [] });
  const shadow = resolveMemberCapabilities(devZero, "shadow");
  assert.equal(shadow.source, "explicit");
  assert.equal(shadow.effectiveCapabilities.has("code.write"), true, "shadow 保持现网行为");
  assert.ok(shadow.shadowDiff?.removed.includes("code.write"));
  assert.ok(shadow.shadowDiff?.removed.includes("git.commit_local"));

  const enforced = resolveMemberCapabilities(devZero, "enforced");
  assert.equal(enforced.source, "explicit");
  assert.equal(enforced.effectiveCapabilities.size, 0);
  for (const cap of BOTGROUP_CAPABILITIES) {
    assert.equal(enforced.effectiveCapabilities.has(cap), false);
  }
  assert.equal(canMemberWriteCode(devZero, "enforced"), false);
  assert.equal(canMemberCommitLocal(devZero, "enforced"), false);
  assert.equal(canMemberReviewCode(devZero, "enforced"), false);
  assert.equal(canMemberDelegate(devZero, "enforced"), false);
  assert.equal(canMemberRequestApproval(devZero, "enforced"), false);

  // 切回 shadow 模式时立即恢复兼容语义
  assert.equal(canMemberWriteCode(devZero, "shadow"), true);
});

test("enforced 模式按显式能力精准放行/拒绝，shadow 模式输出结构化差异", () => {
  const opsDeliveryOnly = makeMember({
    role: "ops",
    capabilities: [...RECOMMENDED_PROFILE_CAPABILITIES.ops_delivery],
  });
  const shadow = resolveMemberCapabilities(opsDeliveryOnly, "shadow");
  assert.deepEqual(shadow.shadowDiff?.added.sort(), ["git.push_feature", "pr.create"]);
  assert.ok(shadow.shadowDiff?.removed.includes("code.write"));
  assert.equal(canMemberWriteCode(opsDeliveryOnly, "shadow"), true);
  assert.equal(canMemberPushFeature(opsDeliveryOnly, "shadow"), false);

  assert.equal(canMemberWriteCode(opsDeliveryOnly, "enforced"), false);
  assert.equal(canMemberCommitLocal(opsDeliveryOnly, "enforced"), false);
  assert.equal(canMemberPushFeature(opsDeliveryOnly, "enforced"), true);
  assert.equal(canMemberCreatePr(opsDeliveryOnly, "enforced"), true);
  assert.equal(canMemberVerifyDeploy(opsDeliveryOnly, "enforced"), true);
  assert.equal(canMemberDeployProduction(opsDeliveryOnly, "enforced"), false);

  const reviewerOnly = makeMember({
    role: "dev",
    specialties: ["architecture", "code-review"],
    capabilities: [...RECOMMENDED_PROFILE_CAPABILITIES.architect_readonly],
  });
  assert.equal(canMemberWriteCode(reviewerOnly, "enforced"), false);
  assert.equal(canMemberCommitLocal(reviewerOnly, "enforced"), false);
  assert.equal(canMemberReviewCode(reviewerOnly, "enforced"), true);
});

test("非法 capabilityPolicyMode 与非法能力配置在写路径、读路径与运行时均拒绝生效（禁止静默降级 shadow）", async (t) => {
  assert.equal(parseBotGroupCapabilityPolicyMode(undefined), "shadow");
  assert.equal(parseBotGroupCapabilityPolicyMode("enforced"), "enforced");
  assert.throws(() => parseBotGroupCapabilityPolicyMode("invalid"), BotGroupValidationError);
  assert.throws(() => parseBotGroupCapabilityPolicyMode(""), BotGroupValidationError);
  assert.throws(() => parseBotGroupCapabilityPolicyMode(null), BotGroupValidationError);

  assert.equal(normalizeBotGroupCapabilities(undefined, true), undefined);
  assert.deepEqual(normalizeBotGroupCapabilities([], true), []);
  assert.throws(() => normalizeBotGroupCapabilities(["unknown.cap"], true), BotGroupValidationError);
  assert.throws(() => normalizeBotGroupCapabilities("code.write" as never, true), BotGroupValidationError);
  assert.throws(
    () => resolveMemberCapabilities(makeMember({ role: "dev" }), "bypass" as never),
    BotGroupValidationError,
  );
  assert.throws(
    () => resolveMemberCapabilities(makeMember({ role: "dev", capabilities: ["sudo.all" as never] }), "enforced"),
    BotGroupValidationError,
  );

  // 保留 resourceScopes undefined 与 [] 的差异，严格拒绝非数组、空字符串、超 32 条与单条超 200 字符
  assert.equal(normalizeBotGroupResourceScopes(undefined, true), undefined);
  assert.deepEqual(normalizeBotGroupResourceScopes([], true), []);
  assert.throws(() => normalizeBotGroupResourceScopes([""], true), BotGroupValidationError);
  assert.throws(() => normalizeBotGroupResourceScopes("branch:main" as never, true), BotGroupValidationError);
  assert.throws(
    () => normalizeBotGroupResourceScopes([`path:${"a".repeat(200)}`], true),
    BotGroupValidationError,
  );
  assert.throws(
    () =>
      normalizeBotGroupResourceScopes(
        Array.from({ length: 33 }, (_, i) => `path:dir-${i}/**`),
        true,
      ),
    BotGroupValidationError,
  );

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-bg-cap-store-"));
  t.after(() => fs.rm(tmpDir, { recursive: true, force: true }));
  const store = new BotGroupStore(tmpDir);

  const created = await store.createGroup({
    name: "三元分离验证群",
    capabilityPolicyMode: "enforced",
    members: [
      {
        botId: "lead-1",
        role: "lead",
        handle: "lead",
        specialties: ["project-mgmt"],
        capabilities: ["orchestrate.delegate", "approval.request"],
        policyVersion: 2,
      },
      {
        botId: "arch-dev",
        role: "dev",
        handle: "arch",
        specialties: ["architecture"],
        capabilities: ["code.review", "orchestrate.delegate"],
        resourceScopes: ["branch:fix/*"],
        policyVersion: 2,
      },
      {
        botId: "zero-ops",
        role: "ops",
        handle: "ops",
        capabilities: [],
        resourceScopes: [],
      },
    ],
  });

  // 写路径拒绝非法策略模式与非法能力键，且原策略保持 enforced 不被覆盖
  await assert.rejects(
    () => store.updateGroup(created.id, { capabilityPolicyMode: "bypass" as never }),
    BotGroupValidationError,
  );
  await assert.rejects(
    () => store.updateGroup(created.id, { capabilityPolicyMode: "" as never }),
    BotGroupValidationError,
  );
  await assert.rejects(
    () =>
      store.updateGroup(created.id, {
        members: [{ botId: "lead-1", role: "lead", capabilities: ["sudo.all" as never] }],
      }),
    BotGroupValidationError,
  );
  const afterRejected = await store.getGroup(created.id);
  assert.equal(afterRejected?.capabilityPolicyMode, "enforced");
  assert.deepEqual(afterRejected?.members.find((m) => m.botId === "zero-ops")?.resourceScopes, []);

  // 落盘 group.json 被篡改为非法 capabilityPolicyMode 时，getGroup 拒绝生效（抛错，禁止静默降级为 shadow）
  const groupFile = path.join(tmpDir, "botgroups", created.id, "group.json");
  const rawJson = JSON.parse(await fs.readFile(groupFile, "utf8")) as Record<string, unknown>;
  await fs.writeFile(groupFile, JSON.stringify({ ...rawJson, capabilityPolicyMode: "tampered" }, null, 2), "utf8");
  await assert.rejects(() => store.getGroup(created.id), BotGroupValidationError);
  const listed = await store.listGroups();
  assert.equal(listed.some((g) => g.id === created.id), false, "listGroups 不应将策略损坏的群降级放行");

  // 落盘 group.json 成员含非法能力键时同样拒绝生效
  const tamperedMembers = (rawJson.members as Array<Record<string, unknown>>).map((m) =>
    m.botId === "arch-dev" ? { ...m, capabilities: ["illegal.cap"] } : m,
  );
  await fs.writeFile(groupFile, JSON.stringify({ ...rawJson, members: tamperedMembers }, null, 2), "utf8");
  await assert.rejects(() => store.getGroup(created.id), BotGroupValidationError);
});

test("旧客户端全量更新成员列表未携带权限字段时，完整保留既有显式授权（防止只读 dev 恢复写权限）", async (t) => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-bg-cap-legacy-client-"));
  t.after(() => fs.rm(tmpDir, { recursive: true, force: true }));
  const store = new BotGroupStore(tmpDir);

  const created = await store.createGroup({
    name: "旧客户端兼容防扩权群",
    capabilityPolicyMode: "enforced",
    members: [
      {
        botId: "lead-1",
        role: "lead",
        handle: "lead",
        focus: "排期",
        capabilities: ["code.review", "orchestrate.delegate", "approval.request"],
        policyVersion: 3,
      },
      {
        botId: "arch-dev",
        role: "dev",
        handle: "arch",
        focus: "只读架构评审",
        specialties: ["architecture", "contract-review"],
        capabilities: ["code.review", "orchestrate.delegate"],
        resourceScopes: ["branch:feat/*"],
        policyVersion: 3,
      },
      {
        botId: "locked-ops",
        role: "ops",
        handle: "ops",
        focus: "受控发布",
        capabilities: [],
        resourceScopes: [],
        policyVersion: 3,
      },
    ],
  });

  // 模拟旧客户端全量保存成员（仅带 botId / role / handle / focus，未携带新字段）
  const updated = await store.updateGroup(created.id, {
    members: [
      { botId: "lead-1", role: "lead", handle: "lead", focus: "更新后的排期说明" },
      { botId: "arch-dev", role: "dev", handle: "arch", focus: "更新后的架构说明" },
      { botId: "locked-ops", role: "ops", handle: "ops", focus: "更新后的运维说明" },
    ],
  });

  const arch = updated.members.find((m) => m.botId === "arch-dev")!;
  const ops = updated.members.find((m) => m.botId === "locked-ops")!;
  assert.equal(arch.focus, "更新后的架构说明");
  assert.deepEqual(arch.specialties, ["architecture", "contract-review"]);
  assert.deepEqual(arch.capabilities, ["code.review", "orchestrate.delegate"]);
  assert.deepEqual(arch.resourceScopes, ["branch:feat/*"]);
  assert.equal(arch.policyVersion, 3);
  // 关键防扩权断言：只读 dev 保存后绝对不可恢复 code.write 或 git.commit_local
  assert.equal(canMemberWriteCode(arch, updated.capabilityPolicyMode), false);
  assert.equal(canMemberCommitLocal(arch, updated.capabilityPolicyMode), false);

  // 显式 [] 零授权与显式 [] resourceScopes 同样完整保留
  assert.deepEqual(ops.capabilities, []);
  assert.deepEqual(ops.resourceScopes, []);
  assert.equal(canMemberWriteCode(ops, updated.capabilityPolicyMode), false);
});

test("orchestrate.delegate 与 approval.request 动作权限绑定：shadow 记差异、enforced 硬拒并返回 capability_denied / 403", async () => {
  const noActionDev = makeMember({
    botId: "a",
    role: "dev",
    handle: "bot-a",
    capabilities: ["code.write", "git.commit_local"],
  });

  const shadowDel = evaluateMemberCapabilityGate(noActionDev, "orchestrate.delegate", "shadow");
  assert.equal(shadowDel.allowed, true);
  assert.equal(shadowDel.shadowDenied, true);
  assert.equal(shadowDel.code, null);
  assert.equal(shadowDel.statusCode, 200);

  const enforcedDel = evaluateMemberCapabilityGate(noActionDev, "orchestrate.delegate", "enforced");
  assert.equal(enforcedDel.allowed, false);
  assert.equal(enforcedDel.code, "capability_denied");
  assert.equal(enforcedDel.statusCode, 403);

  const enforcedAsk = evaluateMemberCapabilityGate(noActionDev, "approval.request", "enforced");
  assert.equal(enforcedAsk.allowed, false);
  assert.equal(enforcedAsk.code, "capability_denied");
  assert.equal(enforcedAsk.statusCode, 403);

  // MCP 工具策略 + HTTP 路由层集成验证：缺能力时返回 HTTP 403 与 capability_denied，且为不可补偿硬拒绝
  const policy = new BotGroupActionToolPolicy({
    internalUrl: "http://127.0.0.1/internal/botgroup-action-tools",
  });
  const route = new BotGroupActionToolRouteService(policy);
  const actionCtx = {
    groupId: "g-cap",
    botId: "a",
    allowDelegate: enforcedDel.allowed,
    allowAskUser: enforcedAsk.allowed,
    delegateCapabilityDenied: !enforcedDel.allowed,
    askUserCapabilityDenied: !enforcedAsk.allowed,
    members: [
      noActionDev,
      makeMember({ botId: "b", role: "reviewer", handle: "bot-b" }),
    ],
    nameByBotId: new Map([["a", "无交棒研发"], ["b", "架构师"]]),
  };

  const turnRes = await policy.run(actionCtx, undefined, async (turnId) => {
    const token = actionMcpServers("sess-cap").rcodex_botgroup!.env.RCODEX_BOTGROUP_ACTION_INTERNAL_TOKEN!;
    const req = {
      socket: { remoteAddress: "::1" },
      headers: { authorization: `Bearer ${token}` },
    } as IncomingMessage;

    const delResp = route.handle(req, {
      sessionId: "sess-cap",
      operation: "botgroup_delegate",
      arguments: { turnId, handoffs: [{ to: "bot-b", task: "请评审" }] },
    });
    assert.equal(delResp.statusCode, 403);
    assert.equal(delResp.body.ok, false);
    assert.equal(delResp.body.error, "capability_denied");

    const askResp = route.handle(req, {
      sessionId: "sess-cap",
      operation: "botgroup_ask_user",
      arguments: { turnId, question: "选哪个方案？", options: ["方案A", "方案B"] },
    });
    assert.equal(askResp.statusCode, 403);
    assert.equal(askResp.body.ok, false);
    assert.equal(askResp.body.error, "capability_denied");
    return { sessionId: "sess-cap" };
  });

  assert.equal(turnRes.toolRejected, true);
  assert.equal(turnRes.toolRejection, "capability_denied");
  assert.equal(turnRes.toolAction, undefined);
});

test("resourceScopes 匹配校验与 enforced 写入门禁：空数组不放行、越界路径拒绝并自动回退", async (t) => {
  // undefined 兼容老配置放行；[] 显式零范围一律拒绝
  assert.equal(evaluateMemberResourceScope(undefined, { repo: "rcodex", branch: "main", paths: ["a.ts"] }).allowed, true);
  const emptyScope = evaluateMemberResourceScope([], { repo: "rcodex", branch: "fix/a", paths: ["services/gateway/a.ts"] });
  assert.equal(emptyScope.allowed, false);
  assert.equal(emptyScope.code, "capability_denied");
  assert.equal(emptyScope.statusCode, 403);

  // 仓库 + 分支 + 路径组合校验
  const scopes = [
    "repo:sample-repo",
    "branch:feat/botgroup-*",
    "path:services/gateway/src/botgroup/**",
  ];
  assert.equal(
    evaluateMemberResourceScope(scopes, {
      repo: "/Users/example/sample-repo",
      branch: "feat/botgroup-p0-capabilities",
      paths: ["services/gateway/src/botgroup/botgroup-store.ts"],
    }).allowed,
    true,
  );
  // 跨分支拒绝
  const wrongBranch = evaluateMemberResourceScope(scopes, {
    repo: "sample-repo",
    branch: "main",
    paths: ["services/gateway/src/botgroup/botgroup-store.ts"],
  });
  assert.equal(wrongBranch.allowed, false);
  assert.equal(wrongBranch.code, "capability_denied");
  assert.equal(wrongBranch.statusCode, 403);

  // 跨仓库拒绝
  const wrongRepo = evaluateMemberResourceScope(scopes, {
    repo: "other-repo",
    branch: "feat/botgroup-p0-capabilities",
    paths: ["services/gateway/src/botgroup/botgroup-store.ts"],
  });
  assert.equal(wrongRepo.allowed, false);

  // 越界路径与 `..` 路径穿越拒绝
  const wrongPath = evaluateMemberResourceScope(scopes, {
    repo: "sample-repo",
    branch: "feat/botgroup-p0-capabilities",
    paths: ["apps/console/src/index.ts", "services/gateway/src/botgroup/../../secret.ts"],
  });
  assert.equal(wrongPath.allowed, false);
  assert.equal(wrongPath.statusCode, 403);
  assert.equal(wrongPath.violatedTargets.length, 2);

  // 仅含无法识别前缀的 scope 时无匹配拒绝
  const unknownScope = evaluateMemberResourceScope(["invalid_prefix:abc"], {
    repo: "sample-repo",
    branch: "fix/1",
  });
  assert.equal(unknownScope.allowed, false);
  assert.equal(unknownScope.code, "capability_denied");

  // 混配 ["*", "branch:feat/*"] 不短路跳过 branch 限制；单独 ["*"] 仍阻断 .. 路径穿越
  const mixedWildcard = evaluateMemberResourceScope(["*", "branch:feat/*"], {
    repo: "sample-repo",
    branch: "main",
  });
  assert.equal(mixedWildcard.allowed, false);
  assert.equal(mixedWildcard.code, "capability_denied");
  const wildcardTraversal = evaluateMemberResourceScope(["*"], {
    paths: ["allowed/../../etc/passwd"],
  });
  assert.equal(wildcardTraversal.allowed, false);
  assert.equal(wildcardTraversal.code, "capability_denied");

  // 真实临时 Git 仓库端到端验证：
  // 1) 单人写：放行授权路径、拦截回退越界新增文件
  const repoDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-scope-guard-"));
  t.after(() => fs.rm(repoDir, { recursive: true, force: true }));
  execFileSync("git", ["init", "-b", "feat/botgroup-p0"], { cwd: repoDir });
  execFileSync("git", ["config", "user.name", "Test Bot"], { cwd: repoDir });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: repoDir });
  await fs.mkdir(path.join(repoDir, "allowed"), { recursive: true });
  await fs.mkdir(path.join(repoDir, "forbidden"), { recursive: true });
  await fs.writeFile(path.join(repoDir, "allowed", "ok.txt"), "init\n", "utf8");
  execFileSync("git", ["add", "."], { cwd: repoDir });
  execFileSync("git", ["commit", "-m", "init"], { cwd: repoDir });

  const before = await captureGitWriteSnapshot(repoDir);
  await fs.writeFile(path.join(repoDir, "allowed", "ok.txt"), "updated\n", "utf8");
  await fs.writeFile(path.join(repoDir, "forbidden", "leak.txt"), "should revert\n", "utf8");

  const guardRes = await inspectAndGuardResourceScopeWrites({
    workspacePath: repoDir,
    before,
    resourceScopes: ["branch:feat/*", "path:allowed/**"],
    allowRevert: true,
  });
  assert.equal(guardRes.detected, true);
  assert.equal(guardRes.code, "capability_denied");
  assert.equal(guardRes.statusCode, 403);
  assert.deepEqual(guardRes.violatedPaths, ["forbidden/leak.txt"]);
  assert.deepEqual(guardRes.revertedPaths, ["forbidden/leak.txt"]);
  await assert.rejects(() => fs.stat(path.join(repoDir, "forbidden", "leak.txt")));
  assert.equal(await fs.readFile(path.join(repoDir, "allowed", "ok.txt"), "utf8"), "updated\n");

  // 2) 共享工作树并发研发（allowRevert: false）绝不误删并行队友文件，仅记录越界审计与 unrevertedPaths
  const beforePeer = await captureGitWriteSnapshot(repoDir);
  await fs.writeFile(path.join(repoDir, "forbidden", "peer-file.txt"), "peer work\n", "utf8");
  const peerGuardRes = await inspectAndGuardResourceScopeWrites({
    workspacePath: repoDir,
    before: beforePeer,
    resourceScopes: ["branch:feat/*", "path:allowed/**"],
    allowRevert: false,
  });
  assert.equal(peerGuardRes.detected, true);
  assert.equal(peerGuardRes.code, "capability_denied");
  assert.deepEqual(peerGuardRes.revertedPaths, []);
  assert.deepEqual(peerGuardRes.unrevertedPaths, ["forbidden/peer-file.txt"]);
  assert.equal(await fs.readFile(path.join(repoDir, "forbidden", "peer-file.txt"), "utf8"), "peer work\n");
  await fs.rm(path.join(repoDir, "forbidden", "peer-file.txt"));

  // 3) 越界修改后立即 git commit（工作树恢复干净）仍被 HEAD 差异核验拦截，不可漏检
  execFileSync("git", ["add", "allowed/ok.txt"], { cwd: repoDir });
  execFileSync("git", ["commit", "-m", "clean base"], { cwd: repoDir });
  const beforeCommitBypass = await captureGitWriteSnapshot(repoDir);
  await fs.writeFile(path.join(repoDir, "forbidden", "committed-leak.txt"), "committed\n", "utf8");
  execFileSync("git", ["add", "forbidden/committed-leak.txt"], { cwd: repoDir });
  execFileSync("git", ["commit", "-m", "越界提交"], { cwd: repoDir });
  const commitGuardRes = await inspectAndGuardResourceScopeWrites({
    workspacePath: repoDir,
    before: beforeCommitBypass,
    resourceScopes: ["branch:feat/*", "path:allowed/**"],
    allowRevert: true,
  });
  assert.equal(commitGuardRes.detected, true);
  assert.equal(commitGuardRes.code, "capability_denied");
  assert.equal(commitGuardRes.statusCode, 403);
  assert.equal(commitGuardRes.headChanged, true);
  assert.deepEqual(commitGuardRes.violatedPaths, ["forbidden/committed-leak.txt"]);
  assert.deepEqual(commitGuardRes.committedViolatedPaths, ["forbidden/committed-leak.txt"]);
  assert.deepEqual(commitGuardRes.unrevertedPaths, ["forbidden/committed-leak.txt"]);

  // 4) 回合内切到未授权分支并提交，实采当前 HEAD 分支后被拦截（不盲信回合前旧分支）
  const beforeBranchSwitch = await captureGitWriteSnapshot(repoDir);
  execFileSync("git", ["checkout", "-b", "release/unauthorized"], { cwd: repoDir });
  await fs.writeFile(path.join(repoDir, "allowed", "on-wrong-branch.txt"), "x\n", "utf8");
  execFileSync("git", ["add", "allowed/on-wrong-branch.txt"], { cwd: repoDir });
  execFileSync("git", ["commit", "-m", "错分支提交"], { cwd: repoDir });
  const branchSwitchGuard = await inspectAndGuardResourceScopeWrites({
    workspacePath: repoDir,
    before: beforeBranchSwitch,
    resourceScopes: ["branch:feat/*", "path:allowed/**"],
    branch: "feat/botgroup-p0", // 故意传回合前旧分支名，验证函数实采当前 HEAD 分支
    allowRevert: true,
  });
  assert.equal(branchSwitchGuard.detected, true);
  assert.equal(branchSwitchGuard.code, "capability_denied");
  assert.equal(branchSwitchGuard.headChanged, true);
  assert.ok(branchSwitchGuard.violatedPaths.includes("allowed/on-wrong-branch.txt"));

  // 5) 中途提交越界文件后又删回/恢复（before..after 两端 diff 为空），逐提交历史核验仍必须拦截
  execFileSync("git", ["checkout", "feat/botgroup-p0"], { cwd: repoDir });
  const beforeCommitAndRevert = await captureGitWriteSnapshot(repoDir);
  await fs.writeFile(path.join(repoDir, "forbidden", "transient-leak.txt"), "secret\n", "utf8");
  execFileSync("git", ["add", "forbidden/transient-leak.txt"], { cwd: repoDir });
  execFileSync("git", ["commit", "-m", "中途越界提交"], { cwd: repoDir });
  await fs.rm(path.join(repoDir, "forbidden", "transient-leak.txt"));
  execFileSync("git", ["add", "-A"], { cwd: repoDir });
  execFileSync("git", ["commit", "-m", "删回越界文件伪装干净"], { cwd: repoDir });
  const transientGuardRes = await inspectAndGuardResourceScopeWrites({
    workspacePath: repoDir,
    before: beforeCommitAndRevert,
    resourceScopes: ["branch:feat/*", "path:allowed/**"],
    allowRevert: true,
  });
  assert.equal(transientGuardRes.detected, true);
  assert.equal(transientGuardRes.code, "capability_denied");
  assert.equal(transientGuardRes.statusCode, 403);
  assert.equal(transientGuardRes.headChanged, true);
  assert.ok(transientGuardRes.committedViolatedPaths.includes("forbidden/transient-leak.txt"));

  // 6) 缺失回合前快照时 fail-closed，拒绝静默放行
  const missingBeforeRes = await inspectAndGuardResourceScopeWrites({
    workspacePath: repoDir,
    before: null,
    resourceScopes: ["branch:feat/*"],
    allowRevert: true,
  });
  assert.equal(missingBeforeRes.detected, true);
  assert.equal(missingBeforeRes.code, "capability_denied");
  assert.equal(missingBeforeRes.statusCode, 403);
});

test("BotGroupService 端到端：enforced 下越出 resourceScopes 写入后将 403 传递至交付状态机，彻底阻断向下游交棒", async (t) => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-scope-e2e-data-"));
  const repoDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-scope-e2e-repo-"));
  t.after(async () => {
    await fs.rm(dataDir, { recursive: true, force: true });
    await fs.rm(repoDir, { recursive: true, force: true });
  });

  execFileSync("git", ["init", "-b", "feat/scope-e2e"], { cwd: repoDir });
  execFileSync("git", ["config", "user.name", "Test Bot"], { cwd: repoDir });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: repoDir });
  await fs.mkdir(path.join(repoDir, "allowed"), { recursive: true });
  await fs.mkdir(path.join(repoDir, "forbidden"), { recursive: true });
  await fs.writeFile(path.join(repoDir, "allowed", "ok.txt"), "base\n", "utf8");
  execFileSync("git", ["add", "."], { cwd: repoDir });
  execFileSync("git", ["commit", "-m", "init"], { cwd: repoDir });

  const taskBotStore = new TaskBotStore(dataDir);
  await taskBotStore.ensureRoot();
  const botGroupStore = new BotGroupStore(dataDir);
  await botGroupStore.ensureRoot();

  await taskBotStore.createBot({ id: "lead-bot", name: "负责人", provider: "codex", workspacePath: repoDir });
  await taskBotStore.createBot({ id: "dev-bot", name: "研发A", provider: "codex", workspacePath: repoDir });
  await taskBotStore.createBot({ id: "rev-bot", name: "评审B", provider: "codex", workspacePath: repoDir });

  const group = await botGroupStore.createGroup({
    id: "scope-e2e-group",
    name: "越权阻断交棒测试群",
    workspacePath: repoDir,
    worktreeMode: "direct",
    capabilityPolicyMode: "enforced",
    members: [
      {
        botId: "lead-bot",
        role: "lead",
        handle: "lead",
        capabilities: ["code.review", "orchestrate.delegate", "approval.request"],
      },
      {
        botId: "dev-bot",
        role: "dev",
        handle: "dev",
        capabilities: ["code.write", "git.commit_local", "orchestrate.delegate", "approval.request"],
        resourceScopes: ["branch:feat/*", "path:allowed/**"],
      },
      {
        botId: "rev-bot",
        role: "reviewer",
        handle: "reviewer",
        capabilities: ["code.review", "orchestrate.delegate"],
      },
    ],
  });

  let seq = 0;
  const sessionsMap = new Map<string, RemoteSession>();
  const eventsMap = new Map<string, SessionTimelineEntry[]>();
  const invokedTitles: string[] = [];
  const fakeSessions: TaskBotSessionManager = {
    async startSession(input: StartSessionRequest): Promise<RemoteSession> {
      seq += 1;
      const id = `e2e-sess-${seq}`;
      invokedTitles.push(input.title ?? "");
      const now = new Date().toISOString();
      const sess: RemoteSession = {
        id,
        sessionType: "development",
        title: input.title || "mock",
        provider: input.provider || "codex",
        workspacePath: input.workspacePath,
        status: "completed",
        createdAt: now,
        updatedAt: now,
        events: [],
        approvals: [],
      };
      sessionsMap.set(id, sess);

      let replyText = "评审收到";
      if (input.title?.includes("研发A")) {
        // 研发A 越界修改 forbidden/leak.txt，并企图通过 botgroup-action 交棒给下游评审B
        await fs.writeFile(path.join(repoDir, "forbidden", "leak.txt"), "unauthorized\n", "utf8");
        replyText = [
          "已改完代码，请评审。",
          "```botgroup-action",
          '{"action":"delegate","handoffs":[{"to":"reviewer","task":"请评审改动"}]}',
          "```",
        ].join("\n");
      }
      eventsMap.set(id, [
        {
          seq: 1,
          message: {
            type: "session-output",
            sessionId: id,
            payload: {
              eventType: "item/completed",
              jsonPayload: {
                item: { type: "agentMessage", phase: "final_answer", text: replyText },
              },
            },
          },
        } as unknown as SessionTimelineEntry,
      ]);
      return sess;
    },
    getSessionById: (id) => sessionsMap.get(id),
    waitForSessionTerminal: async (id) => sessionsMap.get(id)!,
    listRecentSessionEvents: (id) => eventsMap.get(id) ?? [],
    interruptSession: async (id) => sessionsMap.get(id),
    resolveApproval: async () => undefined,
    onSessionEvent: (_listener: (message: ServerMessage) => void) => () => {},
  };

  const service = new BotGroupService({
    store: botGroupStore,
    taskBotStore,
    sessions: fakeSessions,
  });
  t.after(() => service.dispose());
  await service.sendGroupMessage(group.id, { content: "@dev 请处理需求" });
  await service.waitForIdle();

  const timeline = await service.getTimeline(group.id, { limit: 20 });
  const devMsg = timeline.messages.find((m) => m.senderBotId === "dev-bot");

  assert.ok(devMsg, "应已落盘研发A 回复");
  const deniedMeta = devMsg!.meta?.resourceScopeDenied as Record<string, unknown> | undefined;
  assert.ok(deniedMeta, "消息 meta 必须记录 resourceScopeDenied");
  assert.equal(deniedMeta!.code, "capability_denied");
  assert.equal(deniedMeta!.statusCode, 403);
  assert.equal(devMsg!.meta?.handoffs, undefined, "越权回合严禁继续向下游交棒");
  assert.equal(
    (devMsg!.meta?.actionArbitration as { downgradedReason?: string } | undefined)?.downgradedReason,
    "capability_denied",
  );
  // 下游评审B 绝不能被唤醒
  assert.equal(invokedTitles.some((title) => title.includes("评审B")), false);
  // 越界文件已被自动回退
  await assert.rejects(() => fs.stat(path.join(repoDir, "forbidden", "leak.txt")));
});

for (const variant of ["pass", "duplicate_preamble"] as const) {
  test(`BotGroupService 端到端：首轮预告触发 selfContinue，续跑越权且返回 ${variant === "pass" ? "[PASS]" : "重复预告"} 仍必须锁定 403、落账 failed/needs_attention 且无后续调用`, async (t) => {
    const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), `rcodex-scope-sc-${variant}-data-`));
    const repoDir = await fs.mkdtemp(path.join(os.tmpdir(), `rcodex-scope-sc-${variant}-repo-`));
    t.after(async () => {
      await fs.rm(dataDir, { recursive: true, force: true });
      await fs.rm(repoDir, { recursive: true, force: true });
    });

    execFileSync("git", ["init", "-b", "feat/scope-self-continue"], { cwd: repoDir });
    execFileSync("git", ["config", "user.name", "Test Bot"], { cwd: repoDir });
    execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: repoDir });
    await fs.mkdir(path.join(repoDir, "allowed"), { recursive: true });
    await fs.mkdir(path.join(repoDir, "forbidden"), { recursive: true });
    await fs.writeFile(path.join(repoDir, "allowed", "ok.txt"), "base\n", "utf8");
    execFileSync("git", ["add", "."], { cwd: repoDir });
    execFileSync("git", ["commit", "-m", "init"], { cwd: repoDir });

    const taskBotStore = new TaskBotStore(dataDir);
    await taskBotStore.ensureRoot();
    const botGroupStore = new BotGroupStore(dataDir);
    await botGroupStore.ensureRoot();

    await taskBotStore.createBot({ id: "lead-bot", name: "负责人", provider: "codex", workspacePath: repoDir });
    await taskBotStore.createBot({ id: "dev-bot", name: "研发A", provider: "codex", workspacePath: repoDir });
    await taskBotStore.createBot({ id: "rev-bot", name: "评审B", provider: "codex", workspacePath: repoDir });

    const group = await botGroupStore.createGroup({
      id: `scope-sc-${variant}`,
      name: "selfContinue 越权阻断验证群",
      workspacePath: repoDir,
      worktreeMode: "direct",
      capabilityPolicyMode: "enforced",
      members: [
        {
          botId: "lead-bot",
          role: "lead",
          handle: "lead",
          capabilities: ["code.review", "orchestrate.delegate", "approval.request"],
        },
        {
          botId: "dev-bot",
          role: "dev",
          handle: "dev",
          capabilities: ["code.write", "git.commit_local", "orchestrate.delegate", "approval.request"],
          resourceScopes: ["branch:feat/*", "path:allowed/**"],
        },
        {
          botId: "rev-bot",
          role: "reviewer",
          handle: "reviewer",
          capabilities: ["code.review", "orchestrate.delegate"],
        },
      ],
      orchestration: {
        taskIsolationMode: "enforced",
        autonomousEnabled: true,
        maxAutonomousHops: 6,
        autoRouteProviderConfigId: "fast-router",
        autoRouteModel: "fast-mini",
      },
    });

    const providers = {
      list: () => [],
      get: (id: string) =>
        id === "fast-router"
          ? ({
              id: "fast-router",
              type: "openai-compatible",
              displayName: "Fast",
              enabled: true,
              baseUrl: "http://127.0.0.1:9999/v1",
              apiKey: "sk-test",
              defaultModel: "fast-mini",
            } as never)
          : undefined,
    };

    let seq = 0;
    let devTurnCalls = 0;
    const sessionsMap = new Map<string, RemoteSession>();
    const eventsMap = new Map<string, SessionTimelineEntry[]>();
    const invokedTitles: string[] = [];
    const preambleText = "收到，我先查看一下目标文件，马上开始修改。";

    const fakeSessions: TaskBotSessionManager = {
      async startSession(input: StartSessionRequest): Promise<RemoteSession> {
        seq += 1;
        const id = `sc-sess-${seq}`;
        invokedTitles.push(input.title ?? "");
        const now = new Date().toISOString();
        const sess: RemoteSession = {
          id,
          sessionType: "development",
          title: input.title || "mock",
          provider: input.provider || "codex",
          workspacePath: input.workspacePath,
          status: "completed",
          createdAt: now,
          updatedAt: now,
          events: [],
          approvals: [],
        };
        sessionsMap.set(id, sess);

        let replyText = "不应调用";
        if (input.title?.includes("研发A")) {
          devTurnCalls += 1;
          if (devTurnCalls === 1) {
            // 首轮仅发预告旁白，触发 selfContinue
            replyText = preambleText;
          } else {
            // 续跑轮越权写 forbidden 目录，并分别以 [PASS] 或重复预告企图逃逸 403 落账
            await fs.writeFile(path.join(repoDir, "forbidden", "self-continue-leak.txt"), "bad\n", "utf8");
            replyText = variant === "pass" ? "[PASS]" : preambleText;
          }
        }
        eventsMap.set(id, [
          {
            seq: 1,
            message: {
              type: "session-output",
              sessionId: id,
              payload: {
                eventType: "item/completed",
                jsonPayload: {
                  item: { type: "agentMessage", phase: "final_answer", text: replyText },
                },
              },
            },
          } as unknown as SessionTimelineEntry,
        ]);
        return sess;
      },
      getSessionById: (id) => sessionsMap.get(id),
      waitForSessionTerminal: async (id) => sessionsMap.get(id)!,
      listRecentSessionEvents: (id) => eventsMap.get(id) ?? [],
      interruptSession: async (id) => sessionsMap.get(id),
      resolveApproval: async () => undefined,
      onSessionEvent: (_listener: (message: ServerMessage) => void) => () => {},
    };

    const service = new BotGroupService({
      store: botGroupStore,
      taskBotStore,
      sessions: fakeSessions,
      providers: providers as never,
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            choices: [{
              message: {
                content: '{"handoffs":[],"selfContinue":[{"needed":true,"reason":"首轮仅预告动作"}]}',
              },
            }],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    });
    t.after(() => service.dispose());

    const sent = await service.sendGroupMessage(group.id, { content: "@dev 请处理需求" });
    await service.waitForIdle();

    // 断言：仅首轮 + 1 次续跑（共 2 次），严禁再次续跑或唤醒任何其他成员
    assert.equal(devTurnCalls, 2);
    assert.equal(invokedTitles.length, 2);
    assert.equal(invokedTitles.some((title) => title.includes("评审B") || title.includes("负责人")), false);

    // 断言：消息必须落盘 403 resourceScopeDenied，不得通过 [PASS] 静默跳过或吞掉
    const timeline = await service.getTimeline(group.id, { limit: 20 });
    const devMsg = timeline.messages.find((m) => m.senderBotId === "dev-bot");
    assert.ok(devMsg, "续跑越权后必须落盘拒绝消息，不能走 [PASS] 提前返回");
    const deniedMeta = devMsg!.meta?.resourceScopeDenied as Record<string, unknown> | undefined;
    assert.ok(deniedMeta, "必须锁定 resourceScopeDenied");
    assert.equal(deniedMeta!.code, "capability_denied");
    assert.equal(deniedMeta!.statusCode, 403);
    assert.equal(devMsg!.meta?.handoffs, undefined);

    // 断言：任务账本必须转入 needs_attention + intent failed
    const ledger = new BotGroupTaskLedger(path.join(dataDir, "botgroups", group.id), group.id);
    const rootSeq = (sent as { seq?: number }).seq ?? timeline.messages.find((m) => m.senderType === "user")?.seq;
    assert.ok(typeof rootSeq === "number", "应获取到根消息 seq");
    const task = await ledger.getTask(`${group.id}:${rootSeq}`);
    assert.ok(task, "应存在任务账本记录");
    assert.equal(task!.status, "needs_attention");
    assert.equal(task!.attentionReason, "capability_denied");
    const devIntent = task!.intents.find((i) => i.targetBotId === "dev-bot");
    assert.equal(devIntent?.status, "failed");

    // 断言：越界文件已被自动回退
    await assert.rejects(() => fs.stat(path.join(repoDir, "forbidden", "self-continue-leak.txt")));
  });
}

test("提示词注入与实际生效能力严格一致（含运维、只读架构师、独立测试角色与受限作用域）", () => {
  const opsMember = makeMember({
    botId: "ops-1",
    role: "ops",
    handle: "ops",
    capabilities: [...RECOMMENDED_PROFILE_CAPABILITIES.ops_delivery],
  });
  const reviewerMember = makeMember({
    botId: "arch-1",
    role: "dev",
    handle: "arch",
    capabilities: [...RECOMMENDED_PROFILE_CAPABILITIES.architect_readonly],
  });
  const qaMember = makeMember({
    botId: "qa-1",
    role: "specialist",
    handle: "qa",
    capabilities: ["test.execute", "artifact.write"],
    resourceScopes: ["branch:fix/*"],
  });
  const group = makeGroup({
    capabilityPolicyMode: "enforced",
    members: [makeMember({ botId: "lead-1", role: "lead", handle: "lead" }), opsMember, reviewerMember, qaMember],
  });

  const emptyCoreFiles = { identity: "", soul: "", memory: "" };
  const nameByBotId = new Map([
    ["lead-1", "奶子哥"],
    ["ops-1", "运维小助手"],
    ["arch-1", "只读架构师"],
    ["qa-1", "测试小伙"],
  ]);
  const opsPrompt = buildGroupChatStaticInstructions({
    group,
    member: opsMember,
    bot: makeBot("ops-1", "运维小助手"),
    botHomeDir: "/tmp/bot-home",
    coreFiles: emptyCoreFiles,
    knowledgeFiles: [],
    nameByBotId,
  });
  assert.match(opsPrompt, /交付权限边界/);
  assert.match(opsPrompt, /git\.push_feature/);
  assert.match(opsPrompt, /pr\.create/);
  assert.match(opsPrompt, /无 `code\.write`/);
  assert.doesNotMatch(opsPrompt, /非研发只读代码红线/);

  const archPrompt = buildGroupChatStaticInstructions({
    group,
    member: reviewerMember,
    bot: makeBot("arch-1", "只读架构师"),
    botHomeDir: "/tmp/bot-home",
    coreFiles: emptyCoreFiles,
    knowledgeFiles: [],
    nameByBotId,
  });
  assert.match(archPrompt, /只读代码评审红线/);
  assert.match(archPrompt, /显式排除 `code\.write` 与 `git\.commit_local`/);
  assert.doesNotMatch(archPrompt, /研发本地提交铁律/);

  const qaPrompt = buildGroupChatStaticInstructions({
    group,
    member: qaMember,
    bot: makeBot("qa-1", "测试小伙"),
    botHomeDir: "/tmp/bot-home",
    coreFiles: emptyCoreFiles,
    knowledgeFiles: [],
    nameByBotId,
  });
  assert.match(qaPrompt, /test\.execute/);
  assert.match(qaPrompt, /branch:fix\/\*/);
  assert.match(qaPrompt, /orchestrate\.delegate/);
  assert.match(qaPrompt, /approval\.request/);
});
