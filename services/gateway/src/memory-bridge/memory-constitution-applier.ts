import { randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { redactMemorySecrets } from "../gateway-memory-validation.js";
import type { TaskBotStore } from "../taskbot-store.js";
import { TASKBOT_MAX_SOUL_BYTES } from "../taskbot-types.js";
import {
  buildBotGlobalRuleUri,
  buildMemoryTags,
  buildProjectEntryUri,
  inferScopeFromUri,
  isUriAllowedForScope,
  normalizeVikingUri,
  sanitizeSlug,
  type MemoryProposalKind,
  type MemoryScope,
} from "./memory-bridge-types.js";
import { sha256Hex } from "./memory-fingerprint.js";
import {
  APPROVAL_ROLLBACK_TTL_MS,
  toFrontmatterMeta,
  type MemoryGovernanceStore,
} from "./memory-governance-store.js";
import {
  MemoryGovernanceError,
  type ApprovalRollbackSnapshot,
  type ConstitutionProposal,
  type ConstitutionTargetType,
  type MemoryEntryIndexRecord,
} from "./memory-governance-types.js";
import type { OpenVikingClient } from "./openviking-client.js";

const MAX_SKILL_BYTES = 256 * 1024;
const ALLOWED_SKILL_EXTS = new Set([".md", ".markdown", ".txt"]);

export const AUTO_APPROVED_DECISION_NOTE = "系统已自动生效（仅智能体核心 SOUL/Skill 需人工审批）";
export const BACKLOG_AUTO_APPROVED_DECISION_NOTE =
  "启动自动消化历史积压提案（仅智能体核心 SOUL/Skill 需人工审批）";

/** 判断提案是否涉及 Bot 核心人设（SOUL）或技能文件（Skill），仅此两类保留人工审批。 */
export function requiresManualApprovalTargetType(targetType: ConstitutionTargetType): boolean {
  return targetType === "bot_soul" || targetType === "bot_skill";
}

function resolveSafeKnowledgePath(
  botHomeDir: string,
  rawRelPath: string,
): { relativePath: string; absolutePath: string } {
  const normalized = rawRelPath.trim().replace(/\\/g, "/").replace(/^\/+/, "");
  const cleanRel = normalized.startsWith("knowledge/")
    ? normalized.slice("knowledge/".length)
    : normalized;
  if (!cleanRel || cleanRel.length > 200 || cleanRel.includes("\0")) {
    throw new MemoryGovernanceError("知识库文件路径不合法", "memory_uri_forbidden", 403);
  }
  const segments = cleanRel.split("/").filter(Boolean);
  if (segments.length === 0 || segments.length > 4) {
    throw new MemoryGovernanceError("知识库文件路径层级越界", "memory_uri_forbidden", 403);
  }
  for (const seg of segments) {
    if (seg === "." || seg === ".." || seg.startsWith(".")) {
      throw new MemoryGovernanceError("知识库路径禁止包含隐藏或上级跳转段", "memory_uri_forbidden", 403);
    }
  }
  const ext = path.extname(segments[segments.length - 1]!).toLowerCase();
  if (!ALLOWED_SKILL_EXTS.has(ext)) {
    throw new MemoryGovernanceError("Skill 规范仅支持 .md / .markdown / .txt 文件", "memory_invalid_params", 400);
  }
  const relativePath = segments.join("/");
  const knowledgeRoot = path.resolve(botHomeDir, "knowledge");
  const absolutePath = path.resolve(knowledgeRoot, relativePath);
  if (absolutePath !== knowledgeRoot && !absolutePath.startsWith(`${knowledgeRoot}${path.sep}`)) {
    throw new MemoryGovernanceError("知识库文件路径越界", "memory_uri_forbidden", 403);
  }
  return { relativePath, absolutePath };
}

async function atomicWriteText(filePath: string, content: string): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tmpPath = `${filePath}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  await fs.writeFile(tmpPath, content, { encoding: "utf8", mode: 0o600 });
  await fs.chmod(tmpPath, 0o600).catch(() => undefined);
  await fs.rename(tmpPath, filePath);
}

async function readTextIfExists(filePath: string): Promise<{ exists: boolean; content: string }> {
  try {
    const content = await fs.readFile(filePath, "utf8");
    return { exists: true, content };
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
      return { exists: false, content: "" };
    }
    throw error;
  }
}

export interface MemoryConstitutionApplierOptions {
  store: MemoryGovernanceStore;
  client: OpenVikingClient;
  taskBotStore?: Pick<
    TaskBotStore,
    "botDir" | "getBot" | "readCoreFiles" | "writeCoreFiles" | "readKnowledgeFile" | "writeKnowledgeFile"
  >;
  dataDir: string;
  now?: () => number;
  onLog?: (message: string) => void;
}

/**
 * L3 宪法级提案生成、原子落盘与 10 分钟快照回滚执行器：
 * - 统一覆盖 bot_soul / bot_skill / bot_global_promotion / pinned_override / project_constitution；
 * - 按提案 ID 进程内互斥防并发双击；批准前校验 beforeHash 防漂移；回滚前校验 appliedHash 防覆盖人工修改。
 */
export class MemoryConstitutionApplier {
  private readonly store: MemoryGovernanceStore;
  private readonly client: OpenVikingClient;
  private readonly taskBotStore?: MemoryConstitutionApplierOptions["taskBotStore"];
  private readonly dataDir: string;
  private readonly now: () => number;
  private readonly onLog?: (message: string) => void;
  private readonly locks = new Map<string, Promise<unknown>>();

  constructor(options: MemoryConstitutionApplierOptions) {
    this.store = options.store;
    this.client = options.client;
    this.taskBotStore = options.taskBotStore;
    this.dataDir = options.dataDir;
    this.now = options.now ?? (() => Date.now());
    this.onLog = options.onLog;
  }

  private async withProposalLock<T>(proposalId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(proposalId) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(fn);
    const tail = next.then(() => undefined, () => undefined);
    this.locks.set(proposalId, tail);
    try {
      return await next;
    } finally {
      if (this.locks.get(proposalId) === tail) {
        this.locks.delete(proposalId);
      }
    }
  }

  private resolveBotHomeDir(botId: string): string {
    if (this.taskBotStore) {
      return this.taskBotStore.botDir(botId);
    }
    const cleanId = sanitizeSlug(botId, "bot");
    return path.join(this.dataDir, "taskbots", cleanId);
  }

  private async assertBotExistsIfManaged(botId: string): Promise<void> {
    if (!this.taskBotStore) return;
    const bot = await this.taskBotStore.getBot(botId).catch(() => undefined);
    if (!bot) {
      throw new MemoryGovernanceError(`目标智能体不存在： ${botId}`, "memory_bot_not_found", 404);
    }
  }

  private validateExternalTargetUri(
    rawTargetUri: string,
    scopeContext: { projectId?: string; botId?: string; groupId?: string },
    targetType?: ConstitutionTargetType,
  ): string {
    const normalized = normalizeVikingUri(rawTargetUri);
    if (normalized.includes("/repo-map/")) {
      throw new MemoryGovernanceError("禁止将 L3 提案目标指向项目结构地图", "memory_invalid_target_uri", 400);
    }
    if (
      !isUriAllowedForScope(normalized, {
        ...(scopeContext.projectId ? { projectId: scopeContext.projectId } : {}),
        ...(scopeContext.botId ? { botId: scopeContext.botId } : {}),
        ...(scopeContext.groupId ? { groupId: scopeContext.groupId } : {}),
      })
    ) {
      throw new MemoryGovernanceError("提案目标 URI 超出当前作用域范围", "memory_scope_forbidden", 403);
    }
    const uriScope = inferScopeFromUri(normalized);
    if (targetType === "bot_global_promotion" && uriScope !== "bot_global") {
      throw new MemoryGovernanceError("跨项目通用规则晋升目标必须属于智能体全局域", "memory_scope_forbidden", 403);
    }
    if (targetType === "project_constitution" && uriScope !== "project") {
      throw new MemoryGovernanceError("项目宪法规范目标必须属于项目共享域", "memory_scope_forbidden", 403);
    }
    return normalized;
  }

  private async readTargetState(input: {
    targetType: ConstitutionTargetType;
    botId?: string;
    projectId?: string;
    groupId?: string;
    targetFilePath?: string;
    targetUri?: string;
  }): Promise<{ exists: boolean; content: string; entry?: MemoryEntryIndexRecord }> {
    if (input.targetType === "bot_soul") {
      if (!input.botId) {
        throw new MemoryGovernanceError("bot_soul 提案必须指定 botId", "memory_invalid_params", 400);
      }
      await this.assertBotExistsIfManaged(input.botId);
      if (this.taskBotStore) {
        const core = await this.taskBotStore.readCoreFiles(input.botId).catch(() => undefined);
        if (core) return { exists: Boolean(core.soul), content: core.soul };
      }
      return await readTextIfExists(path.join(this.resolveBotHomeDir(input.botId), "SOUL.md"));
    }

    if (input.targetType === "bot_skill") {
      if (!input.botId || !input.targetFilePath) {
        throw new MemoryGovernanceError("bot_skill 提案必须指定 botId 与 targetFilePath", "memory_invalid_params", 400);
      }
      await this.assertBotExistsIfManaged(input.botId);
      const botHomeDir = this.resolveBotHomeDir(input.botId);
      const { relativePath, absolutePath } = resolveSafeKnowledgePath(botHomeDir, input.targetFilePath);
      if (this.taskBotStore) {
        const existing = await this.taskBotStore.readKnowledgeFile(input.botId, relativePath).catch(() => undefined);
        if (existing) return { exists: true, content: existing.content };
      }
      return await readTextIfExists(absolutePath);
    }

    if (input.targetUri) {
      const normalized = this.validateExternalTargetUri(input.targetUri, {
        projectId: input.projectId,
        botId: input.botId,
        groupId: input.groupId,
      });
      const entry = await this.store.getEntryByUri(normalized);
      if (entry) {
        const disk = await this.store.readEntryBody(normalized);
        return { exists: true, content: disk?.body ?? entry.overview ?? entry.abstract, entry };
      }
    }
    return { exists: false, content: "" };
  }

  async createProposal(input: {
    targetType: ConstitutionTargetType;
    title: string;
    content?: string;
    kind?: MemoryProposalKind;
    scopeContext: { projectId?: string; botId?: string; groupId?: string };
    targetUri?: string;
    targetFilePath?: string;
    sourceEntryId?: string;
    rationale?: string;
    evidence?: ConstitutionProposal["evidence"];
    autoApply?: boolean;
  }): Promise<ConstitutionProposal> {
    const res = await this.createProposalWithResult(input);
    return res.proposal;
  }

  /**
   * 创建 L3 提案并在通过脱敏与作用域校验后按类型路由：
   * - bot_soul / bot_skill：进入 pending_approval 人工审批；
   * - 其余记忆提案（project_constitution / bot_global_promotion / pinned_override）：默认自动批准生效，并保留完整 Diff 与 10 分钟撤销快照。
   */
  async createProposalWithResult(input: {
    targetType: ConstitutionTargetType;
    title: string;
    content?: string;
    kind?: MemoryProposalKind;
    scopeContext: { projectId?: string; botId?: string; groupId?: string };
    targetUri?: string;
    targetFilePath?: string;
    sourceEntryId?: string;
    rationale?: string;
    evidence?: ConstitutionProposal["evidence"];
    autoApply?: boolean;
  }): Promise<{ proposal: ConstitutionProposal; appliedEntry?: MemoryEntryIndexRecord }> {
    const safeTitle = redactMemorySecrets(input.title).trim().slice(0, 120);
    let rawBody = input.content ?? "";

    let sourceEntry: MemoryEntryIndexRecord | undefined;
    if (input.sourceEntryId) {
      sourceEntry = await this.store.getEntryById(input.sourceEntryId);
      if (!sourceEntry) {
        throw new MemoryGovernanceError("源记忆条目不存在", "memory_not_found", 404);
      }
      if (!rawBody) {
        const disk = await this.store.readEntryBody(sourceEntry.uri);
        rawBody = disk?.body ?? sourceEntry.overview ?? sourceEntry.abstract;
      }
    }

    const afterText = redactMemorySecrets(rawBody).trim().slice(0, 16_000);
    if (!safeTitle || afterText.length < 4) {
      throw new MemoryGovernanceError("提案内容脱敏后为空或有效字符不足", "memory_secret_blocked", 422);
    }

    const botId = input.scopeContext.botId ?? sourceEntry?.botId;
    const projectId = input.scopeContext.projectId ?? sourceEntry?.projectId;
    const groupId = input.scopeContext.groupId ?? sourceEntry?.groupId;

    let targetUri = input.targetUri
      ? this.validateExternalTargetUri(input.targetUri, { projectId, botId, groupId }, input.targetType)
      : undefined;
    if (!targetUri && input.targetType === "bot_global_promotion" && botId) {
      const slug = `${sanitizeSlug(safeTitle, "rule").slice(0, 40)}-${randomUUID().slice(0, 6)}`;
      targetUri = buildBotGlobalRuleUri(botId, slug);
    } else if (!targetUri && input.targetType === "project_constitution" && projectId) {
      const slug = `${sanitizeSlug(safeTitle, "rule").slice(0, 40)}-${randomUUID().slice(0, 6)}`;
      targetUri = buildProjectEntryUri(projectId, "decisions", slug);
    }

    const beforeState = await this.readTargetState({
      targetType: input.targetType,
      botId,
      projectId,
      groupId,
      targetFilePath: input.targetFilePath,
      targetUri,
    });

    const operation: ConstitutionProposal["operation"] =
      input.targetType === "bot_global_promotion"
        ? "promote"
        : input.targetType === "pinned_override"
          ? "override_pinned"
          : beforeState.exists
            ? "modify"
            : "create";

    const proposal: ConstitutionProposal = {
      id: `prop_${randomUUID().replace(/-/g, "").slice(0, 10)}`,
      targetType: input.targetType,
      operation,
      title: safeTitle,
      kind: input.kind ?? sourceEntry?.kind ?? "rule",
      scopeContext: {
        ...(projectId ? { projectId } : {}),
        ...(botId ? { botId } : {}),
        ...(groupId ? { groupId } : {}),
      },
      ...(targetUri ? { targetUri } : {}),
      ...(input.targetFilePath ? { targetFilePath: input.targetFilePath } : {}),
      ...(sourceEntry ? { sourceEntryId: sourceEntry.id } : {}),
      diff: {
        beforeText: beforeState.content,
        afterText,
        beforeHash: sha256Hex(beforeState.content),
        patchSummary: `${operation === "promote" ? "晋升" : operation === "create" ? "新增" : "修改"}：${safeTitle.slice(0, 80)}`,
      },
      rationale: input.rationale?.trim().slice(0, 400) || "申请将高频或核心规约提升为长期生效规则",
      evidence: {
        ...(input.evidence ?? {}),
        ...(sourceEntry?.hitCount !== undefined ? { hitCount7d: sourceEntry.hitCount } : {}),
        ...(sourceEntry?.sourceRef && !input.evidence?.sourceRef ? { sourceRef: sourceEntry.sourceRef } : {}),
        ...(botId && !input.evidence?.sourceBotId ? { sourceBotId: botId } : {}),
        ...(groupId && !input.evidence?.sourceGroupId ? { sourceGroupId: groupId } : {}),
      },
      impactScope: {
        affectedBots: botId ? [botId] : [],
        affectedProjects: projectId ? [projectId] : [],
      },
      status: "pending_approval",
      createdAt: new Date(this.now()).toISOString(),
    };

    const saved = await this.store.appendProposal(proposal);
    if (input.autoApply !== false && !requiresManualApprovalTargetType(input.targetType)) {
      return await this.decideProposal(saved.id, {
        decision: "approve",
        expectedBeforeHash: saved.diff.beforeHash,
        decisionNote: AUTO_APPROVED_DECISION_NOTE,
      });
    }
    return { proposal: saved };
  }

  async decideProposal(
    id: string,
    input: {
      decision: "approve" | "edit_approve" | "reject";
      editedTitle?: string;
      editedContent?: string;
      expectedBeforeHash?: string;
      blockSimilar?: boolean;
      rejectReason?: string;
      decisionNote?: string;
    },
  ): Promise<{ proposal: ConstitutionProposal; appliedEntry?: MemoryEntryIndexRecord }> {
    return await this.withProposalLock(id, async () => {
      const proposal = await this.store.getProposal(id);
      if (!proposal) {
        throw new MemoryGovernanceError("待审提案不存在", "proposal_not_found", 404);
      }
      if (proposal.status !== "pending_approval") {
        throw new MemoryGovernanceError("该提案已处理，无法重复审批", "proposal_already_decided", 409);
      }

      const nowMs = this.now();
      const nowIso = new Date(nowMs).toISOString();

      if (input.decision === "reject") {
        if (input.blockSimilar !== false) {
          const scope: MemoryScope =
            proposal.targetType === "bot_global_promotion" || proposal.targetType === "bot_soul" || proposal.targetType === "bot_skill"
              ? "bot_global"
              : proposal.scopeContext.projectId
                ? "project"
                : "user";
          await this.store.addRejectionFingerprint({
            scope,
            projectId: proposal.scopeContext.projectId,
            groupId: proposal.scopeContext.groupId,
            botId: proposal.scopeContext.botId,
            sourceProposalId: proposal.id,
            title: proposal.title,
            content: proposal.diff.afterText,
            reason: input.rejectReason,
          });
        }

        const updated = await this.store.updateProposal(id, (cur) => ({
          ...cur,
          status: "rejected",
          decidedAt: nowIso,
          ...(input.rejectReason ? { decisionNote: input.rejectReason.trim().slice(0, 200) } : {}),
        }));
        return { proposal: updated! };
      }

      // approve / edit_approve
      const finalTitle = input.decision === "edit_approve" && input.editedTitle?.trim()
        ? redactMemorySecrets(input.editedTitle).trim().slice(0, 120)
        : proposal.title;
      const rawAfter = input.decision === "edit_approve"
        ? (input.editedContent ?? "")
        : proposal.diff.afterText;
      const finalAfterText = redactMemorySecrets(rawAfter).trim();
      if (!finalTitle || finalAfterText.length < 4) {
        throw new MemoryGovernanceError("审批内容脱敏后为空或过短", "memory_secret_blocked", 422);
      }

      const currentTarget = await this.readTargetState({
        targetType: proposal.targetType,
        botId: proposal.scopeContext.botId,
        projectId: proposal.scopeContext.projectId,
        groupId: proposal.scopeContext.groupId,
        targetFilePath: proposal.targetFilePath,
        targetUri: proposal.targetUri,
      });
      const currentBeforeHash = sha256Hex(currentTarget.content);
      if (
        currentBeforeHash !== proposal.diff.beforeHash
        || (input.expectedBeforeHash && input.expectedBeforeHash !== currentBeforeHash)
      ) {
        throw new MemoryGovernanceError(
          "目标文件或规则在审批期间已被修改，请重新核对 Diff 后再决定。",
          "proposal_target_drifted",
          409,
          {
            currentBeforeText: currentTarget.content,
            expectedHash: proposal.diff.beforeHash,
            actualHash: currentBeforeHash,
          },
        );
      }

      const rollbackToken = `rbt_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
      const rollbackExpiresAt = new Date(nowMs + APPROVAL_ROLLBACK_TTL_MS).toISOString();
      const appliedHash = sha256Hex(finalAfterText);

      const snapshot: ApprovalRollbackSnapshot = {
        proposalId: proposal.id,
        targetType: proposal.targetType,
        rollbackToken,
        createdAt: nowIso,
        expiresAt: rollbackExpiresAt,
        targetUri: proposal.targetUri,
        targetFilePath: proposal.targetFilePath,
        botId: proposal.scopeContext.botId,
        ...(proposal.scopeContext.projectId ? { projectId: proposal.scopeContext.projectId } : {}),
        ...(proposal.scopeContext.groupId ? { groupId: proposal.scopeContext.groupId } : {}),
        sourceEntryId: proposal.sourceEntryId,
        previousExists: currentTarget.exists,
        previousContent: currentTarget.content,
        ...(currentTarget.entry ? { previousEntryRecord: currentTarget.entry } : {}),
        appliedHash,
      };

      let appliedEntry: MemoryEntryIndexRecord | undefined;

      if (proposal.targetType === "bot_soul") {
        const botId = proposal.scopeContext.botId!;
        if (Buffer.byteLength(finalAfterText, "utf8") > TASKBOT_MAX_SOUL_BYTES) {
          throw new MemoryGovernanceError(
            `SOUL.md 大小不能超过 ${TASKBOT_MAX_SOUL_BYTES / 1024} KiB`,
            "taskbot_soul_too_large",
            413,
          );
        }
        await this.assertBotExistsIfManaged(botId);
        await this.store.saveApprovalSnapshot(snapshot);
        if (this.taskBotStore) {
          await this.taskBotStore.writeCoreFiles(botId, { soul: finalAfterText });
        } else {
          await atomicWriteText(path.join(this.resolveBotHomeDir(botId), "SOUL.md"), finalAfterText);
        }
      } else if (proposal.targetType === "bot_skill") {
        const botId = proposal.scopeContext.botId!;
        const botHomeDir = this.resolveBotHomeDir(botId);
        const { relativePath, absolutePath } = resolveSafeKnowledgePath(botHomeDir, proposal.targetFilePath!);
        if (Buffer.byteLength(finalAfterText, "utf8") > MAX_SKILL_BYTES) {
          throw new MemoryGovernanceError("Skill 规范文档大小不能超过 256 KiB", "memory_invalid_params", 413);
        }
        await this.assertBotExistsIfManaged(botId);
        await this.store.saveApprovalSnapshot(snapshot);
        if (this.taskBotStore) {
          await this.taskBotStore.writeKnowledgeFile(botId, relativePath, finalAfterText);
        } else {
          await atomicWriteText(absolutePath, finalAfterText);
        }
      } else {
        // bot_global_promotion | pinned_override | project_constitution
        const targetUri = proposal.targetUri
          ?? (proposal.scopeContext.botId
            ? buildBotGlobalRuleUri(proposal.scopeContext.botId, sanitizeSlug(finalTitle, "rule"))
            : buildProjectEntryUri(proposal.scopeContext.projectId || "default", "decisions", sanitizeSlug(finalTitle, "rule")));

        const scope: MemoryScope = proposal.targetType === "bot_global_promotion"
          ? "bot_global"
          : currentTarget.entry?.scope
            ?? (proposal.scopeContext.projectId ? "project" : proposal.scopeContext.botId ? "bot_project" : "user");

        const entryId = currentTarget.entry?.id
          ?? `mem_${nowIso.slice(0, 10).replace(/-/g, "")}_${randomUUID().slice(0, 6)}`;

        const nextRecord: MemoryEntryIndexRecord = {
          id: entryId,
          uri: targetUri,
          version: (currentTarget.entry?.version ?? 0) + 1,
          title: finalTitle,
          scope,
          kind: proposal.kind,
          tier: "L3_CONSTITUTION",
          status: "active",
          pinned: true,
          abstract: "",
          relatedPaths: proposal.evidence.relatedPaths ?? currentTarget.entry?.relatedPaths ?? [],
          ...(proposal.scopeContext.projectId ? { projectId: proposal.scopeContext.projectId } : {}),
          ...(proposal.scopeContext.botId ? { botId: proposal.scopeContext.botId } : {}),
          ...(proposal.scopeContext.groupId ? { groupId: proposal.scopeContext.groupId } : {}),
          ...(proposal.evidence.sourceRef ? { sourceRef: proposal.evidence.sourceRef } : {}),
          hitCount: currentTarget.entry?.hitCount ?? 0,
          ...(currentTarget.entry?.lastHitAt ? { lastHitAt: currentTarget.entry.lastHitAt } : {}),
          readCount: currentTarget.entry?.readCount ?? 0,
          ...(currentTarget.entry?.lastReadAt ? { lastReadAt: currentTarget.entry.lastReadAt } : {}),
          createdAt: currentTarget.entry?.createdAt ?? nowIso,
          updatedAt: nowIso,
        };

        snapshot.targetUri = targetUri;
        if (!currentTarget.entry) {
          snapshot.createdEntryId = entryId;
          snapshot.createdEntryUri = targetUri;
        }
        if (proposal.targetType === "bot_global_promotion" && proposal.sourceEntryId) {
          const src = await this.store.getEntryById(proposal.sourceEntryId);
          if (src) snapshot.previousSourceEntryStatus = src.status;
        }

        await this.store.saveApprovalSnapshot(snapshot);
        appliedEntry = await this.store.writeEntry(nextRecord, finalAfterText);

        // 同步 OpenViking，失败时标记 syncPending 供后台恢复重传，不阻断管理员审批
        if (this.client.isAvailable()) {
          await this.client
            .writeContent({
              uri: targetUri,
              content: (await this.store.readEntryBody(targetUri))?.raw ?? finalAfterText,
              mode: "replace",
              wait: false,
              tags: buildMemoryTags(toFrontmatterMeta(appliedEntry)),
              tagMode: "replace",
            })
            .catch(async (err) => {
              this.onLog?.(
                `[memory-governance] L3 审批同步 OpenViking 失败（已标 syncPending）: ${
                  err instanceof Error ? err.message : String(err)
                }`,
              );
              await this.store.writeEntry({ ...appliedEntry!, syncPending: true }, finalAfterText);
            });
        } else {
          appliedEntry = await this.store.writeEntry({ ...appliedEntry, syncPending: true }, finalAfterText);
        }

        // 记录 bot_project -> bot_global 晋升溯源
        if (proposal.targetType === "bot_global_promotion" && proposal.sourceEntryId) {
          const src = await this.store.getEntryById(proposal.sourceEntryId);
          if (src) {
            const disk = await this.store.readEntryBody(src.uri);
            await this.store.writeEntry(
              { ...src, version: src.version + 1, promotedToUri: targetUri, updatedAt: nowIso },
              disk?.body ?? src.overview ?? src.abstract,
            );
          }
        }
      }

      const trimmedDecisionNote = input.decisionNote?.trim().slice(0, 200);
      const updatedProposal = await this.store.updateProposal(id, (cur) => ({
        ...cur,
        title: finalTitle,
        targetUri: snapshot.targetUri ?? cur.targetUri,
        diff: {
          ...cur.diff,
          afterText: finalAfterText,
        },
        status: "approved",
        decidedAt: nowIso,
        ...(trimmedDecisionNote ? { decisionNote: trimmedDecisionNote } : {}),
        rollbackToken,
        rollbackExpiresAt,
      }));

      return { proposal: updatedProposal!, ...(appliedEntry ? { appliedEntry } : {}) };
    });
  }

  async revertProposal(
    id: string,
    rollbackToken: string,
  ): Promise<{ proposal: ConstitutionProposal }> {
    return await this.withProposalLock(id, async () => {
      const proposal = await this.store.getProposal(id);
      if (!proposal) {
        throw new MemoryGovernanceError("提案不存在", "proposal_not_found", 404);
      }
      if (proposal.status !== "approved") {
        throw new MemoryGovernanceError("仅支持撤销已批准的提案", "proposal_already_decided", 409);
      }
      if (!rollbackToken || proposal.rollbackToken !== rollbackToken) {
        throw new MemoryGovernanceError("撤销令牌无效", "memory_invalid_params", 400);
      }
      const snap = await this.store.loadApprovalSnapshot(id);
      if (!snap || Date.parse(snap.expiresAt) <= this.now()) {
        throw new MemoryGovernanceError("撤销审批窗口（10 分钟）已过期", "proposal_rollback_expired", 409);
      }

      const currentTarget = await this.readTargetState({
        targetType: snap.targetType,
        botId: snap.botId ?? proposal.scopeContext.botId,
        projectId: snap.projectId ?? proposal.scopeContext.projectId,
        groupId: snap.groupId ?? proposal.scopeContext.groupId,
        targetFilePath: snap.targetFilePath,
        targetUri: snap.targetUri,
      });
      if (sha256Hex(currentTarget.content) !== snap.appliedHash) {
        throw new MemoryGovernanceError(
          "目标内容在批准后已被人工再次编辑，为避免覆盖最新内容，已拒绝自动回滚。",
          "proposal_target_drifted",
          409,
          { currentBeforeText: currentTarget.content },
        );
      }

      if (snap.targetType === "bot_soul") {
        const botId = snap.botId!;
        if (this.taskBotStore && await this.taskBotStore.getBot(botId).catch(() => undefined)) {
          await this.taskBotStore.writeCoreFiles(botId, { soul: snap.previousContent });
        } else {
          await atomicWriteText(path.join(this.resolveBotHomeDir(botId), "SOUL.md"), snap.previousContent);
        }
      } else if (snap.targetType === "bot_skill") {
        const botId = snap.botId!;
        const botHomeDir = this.resolveBotHomeDir(botId);
        const { relativePath, absolutePath } = resolveSafeKnowledgePath(botHomeDir, snap.targetFilePath!);
        if (!snap.previousExists) {
          await fs.rm(absolutePath, { force: true }).catch(() => undefined);
        } else if (this.taskBotStore && await this.taskBotStore.getBot(botId).catch(() => undefined)) {
          await this.taskBotStore.writeKnowledgeFile(botId, relativePath, snap.previousContent);
        } else {
          await atomicWriteText(absolutePath, snap.previousContent);
        }
      } else {
        if (!snap.previousExists && snap.createdEntryId) {
          const deleted = await this.store.deleteEntryPermanent(snap.createdEntryId);
          if (deleted && this.client.isAvailable()) {
            await this.client.deleteFs(deleted.uri, false).catch(() => undefined);
          }
        } else if (snap.previousEntryRecord) {
          const restored = await this.store.writeEntry(
            { ...snap.previousEntryRecord, version: snap.previousEntryRecord.version + 1, updatedAt: new Date(this.now()).toISOString() },
            snap.previousContent,
          );
          if (this.client.isAvailable()) {
            const disk = await this.store.readEntryBody(restored.uri);
            await this.client.writeContent({
              uri: restored.uri,
              content: disk?.raw ?? snap.previousContent,
              mode: "replace",
              wait: false,
              tags: buildMemoryTags(toFrontmatterMeta(restored)),
              tagMode: "replace",
            }).catch(() => undefined);
          }
        }
        if (snap.targetType === "bot_global_promotion" && snap.sourceEntryId) {
          const src = await this.store.getEntryById(snap.sourceEntryId);
          if (src) {
            const disk = await this.store.readEntryBody(src.uri);
            const nextSrc: MemoryEntryIndexRecord = {
              ...src,
              version: src.version + 1,
              ...(snap.previousSourceEntryStatus ? { status: snap.previousSourceEntryStatus } : {}),
              updatedAt: new Date(this.now()).toISOString(),
            };
            delete nextSrc.promotedToUri;
            await this.store.writeEntry(nextSrc, disk?.body ?? src.overview ?? src.abstract);
          }
        }
      }

      await this.store.deleteApprovalSnapshot(id);
      const updatedProposal = await this.store.updateProposal(id, (cur) => {
        const next: ConstitutionProposal = {
          ...cur,
          status: "reverted",
          decidedAt: new Date(this.now()).toISOString(),
        };
        delete next.rollbackToken;
        delete next.rollbackExpiresAt;
        return next;
      });
      return { proposal: updatedProposal! };
    });
  }
}
