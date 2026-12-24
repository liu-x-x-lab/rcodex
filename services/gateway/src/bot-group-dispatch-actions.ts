import { randomUUID } from "node:crypto";
import { BOT_MAX_ATTACHMENTS_PER_MESSAGE } from "./bot-attachment-shared.js";
import type {
  BotGroupDispatchedFromMeta,
  BotGroupMessage,
} from "./botgroup/botgroup-types.js";
import type {
  TaskBotGroupDispatchAttachmentSource,
  TaskBotGroupDispatchProposal,
} from "./taskbot-types.js";

export const GROUP_DISPATCH_ACTION_FENCE_RE = /```rcodex-group-dispatch-action[ \t]*\r?\n([\s\S]*?)```/gi;
export const MAX_DISPATCH_ACTIONS_PER_TURN = 3;
export const MAX_DISPATCH_GROUPS_IN_PROMPT = 20;
export const CROSS_GROUP_INTENT_RE =
  /发到.*群|发给.*群|转发.*群|转到.*群|转给.*群|交给.*群|同步.*群|投放到|派单给|发给.*组|转发.*组|协作群|研发群|发进.*群|放到.*群/iu;

const MAX_MENTIONS_PER_DISPATCH = 20;
const MAX_ATTACHMENT_REL_PATH_CHARS = 512;
const MAX_ATTACHMENT_ID_CHARS = 128;

export interface BotGroupDispatchTargetMember {
  handle: string;
  name: string;
  role?: string;
}

export interface BotGroupDispatchTargetSummary {
  groupId: string;
  name: string;
  description?: string;
  memberHandles: string[];
  members: BotGroupDispatchTargetMember[];
  busyCount: number;
}

export type BotGroupDispatchSourceMeta = BotGroupDispatchedFromMeta;

export interface TaskBotGroupDispatchContext {
  listAvailableGroups: () => Promise<BotGroupDispatchTargetSummary[]>;
  inspectGroup?: (
    groupIdOrName: string,
  ) => Promise<
    | { status: "ok"; group: BotGroupDispatchTargetSummary }
    | { status: "not_found" | "disabled" | "ambiguous" }
  >;
  dispatchToGroup: (input: {
    groupId: string;
    resolvedGroupName: string;
    beforeSend?: () => Promise<void>;
    content: string;
    mentions?: string[];
    senderName: string;
    deliveryMode?: "auto" | "queue";
    sourceFiles?: Array<{
      absolutePath: string;
      originalName: string;
      mimeType?: string;
    }>;
    sourceMeta: BotGroupDispatchSourceMeta;
  }) => Promise<{
    groupId: string;
    groupName: string;
    userMessage: BotGroupMessage;
    routedBotIds: string[];
    steeredBotIds: string[];
  }>;
}

function summarizeGroupDescription(raw?: string): string {
  const cleaned = (raw ?? "").replace(/\s+/g, " ").trim();
  if (!cleaned) return "无";
  const chars = [...cleaned];
  return chars.length <= 60 ? cleaned : `${chars.slice(0, 59).join("")}…`;
}

/**
 * 构造单聊智能体向协作群投放的精简目录提示（仅人工单聊轮次按需注入，严禁进入定时任务/巡检/协作群）：
 * - 上限 20 个已启用协作群，单群仅占 1 行以控制 Token 开销；
 * - 仅管理员显式授权的群允许免确认投放。
 */
export function buildBotGroupDispatchPromptDirective(input: {
  groups: readonly BotGroupDispatchTargetSummary[];
  maxGroups?: number;
  directEnabled?: boolean;
}): string {
  if (!input.groups.length) return "";
  const cap = Math.max(1, Math.min(MAX_DISPATCH_GROUPS_IN_PROMPT, input.maxGroups ?? MAX_DISPATCH_GROUPS_IN_PROMPT));
  const lines = input.groups.slice(0, cap).map((group) => {
    const handles = group.memberHandles.length > 0 ? group.memberHandles.join(", ") : "无";
    return `- \`${group.groupId}\` | ${group.name} | 简介: ${summarizeGroupDescription(group.description)} | handles: ${handles}`;
  });
  return [
    "## 向协作群生成投放提案（跨运行时通用）",
    "仅当用户在单聊中明确要求将结论、方案或关联文件发到/转发/同步到协作群时，在回复**末尾**附加 `rcodex-group-dispatch-action` JSON 代码块（单轮最多 3 个）。",
    input.directEnabled
      ? "- 明确命中授权白名单的提案可能直接发送，请勿承诺仍需确认或声称已发送。未明确要求投群时严禁输出该控制块。"
      : "- 服务端会先将其渲染为「待投放至协作群」确认卡片/选群小窗，待管理员确认后才会实际投递到群并唤醒成员；若未明确提出投群需求，严禁输出该控制块。",
    "- 目标明确时填写 `groupId`（可同时附 `candidateGroupIds`）；若用户仅口语提及模糊群名（如「转发给研发群」）或存在多个候选/不确定时，**仍必须输出该控制块交由前端小窗选群**——将相关候选填入 `candidateGroupIds` 数组（按匹配度排序），`groupId` 留空 `\"\"`。",
    "- `attachments` 仅可声明相对路径（`source: \"workspace\"` 或 `\"home\"` 如 `outputs/report.md`）或当前对话附件 ID（`source: \"chat_attachment\"`），严禁传系统路径。",
    "可用协作群目录：",
    ...lines,
    "控制块示例（精确目标 / 多候选选群）：",
    "```rcodex-group-dispatch-action",
    '{"action":"dispatch","groupId":"product-design-studio","candidateGroupIds":["product-design-studio"],"content":"整理后的方案摘要与执行要求","mentions":["pm","ux"],"attachments":[{"source":"home","path":"outputs/proposal.md"}],"deliveryMode":"auto"}',
    "```",
    "```rcodex-group-dispatch-action",
    '{"action":"dispatch","groupId":"","candidateGroupIds":["rd-backend-group","product-design-studio"],"content":"需要研发评估与推进的方案摘要"}',
    "```",
  ].join("\n");
}

export function normalizeGroupDispatchMentions(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const mentions: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const cleaned = item.trim().replace(/^@+/, "").trim();
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    mentions.push(cleaned.slice(0, 64));
    if (mentions.length >= MAX_MENTIONS_PER_DISPATCH) break;
  }
  return mentions;
}

/** 校验并归一化投放附件声明列表；strict 模式（REST 接口）对非法项或超限直接抛错。 */
export function parseGroupDispatchAttachmentRefs(
  raw: unknown,
  options: {
    strict?: boolean;
    createError?: (message: string, code: string, statusCode: number) => Error;
  } = {},
): TaskBotGroupDispatchAttachmentSource[] {
  const strict = options.strict === true;
  const makeErr = options.createError ?? ((msg: string) => new Error(msg));
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    if (strict) throw makeErr("attachments 必须为数组", "taskbot_group_dispatch_invalid", 400);
    return [];
  }
  if (raw.length > BOT_MAX_ATTACHMENTS_PER_MESSAGE) {
    if (strict) {
      throw makeErr(
        `单次投放最多附带 ${BOT_MAX_ATTACHMENTS_PER_MESSAGE} 个文件`,
        "taskbot_group_dispatch_payload_too_large",
        413,
      );
    }
  }

  const parsed: TaskBotGroupDispatchAttachmentSource[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      if (strict) throw makeErr("attachments 元素必须为对象", "taskbot_group_dispatch_invalid", 400);
      continue;
    }
    const obj = item as Record<string, unknown>;
    const source = typeof obj.source === "string" ? obj.source.trim() : "";
    if (source === "workspace" || source === "home") {
      const relPath = typeof obj.path === "string" ? obj.path.trim() : "";
      if (!relPath || relPath.length > MAX_ATTACHMENT_REL_PATH_CHARS) {
        if (strict) {
          throw makeErr(
            "workspace/home 附件必须提供有效的相对 path",
            "taskbot_group_dispatch_invalid",
            400,
          );
        }
        continue;
      }
      const dedupeKey = `${source}\u0000${relPath}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      parsed.push({ source, path: relPath });
    } else if (source === "chat_attachment") {
      const attachmentId = typeof obj.attachmentId === "string" ? obj.attachmentId.trim() : "";
      if (!attachmentId || attachmentId.length > MAX_ATTACHMENT_ID_CHARS) {
        if (strict) {
          throw makeErr(
            "chat_attachment 必须提供有效的 attachmentId",
            "taskbot_group_dispatch_invalid",
            400,
          );
        }
        continue;
      }
      const dedupeKey = `${source}\u0000${attachmentId}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      parsed.push({ source: "chat_attachment", attachmentId });
    } else {
      if (strict) {
        throw makeErr(
          "附件 source 仅支持 workspace、home 或 chat_attachment",
          "taskbot_group_dispatch_invalid",
          400,
        );
      }
      continue;
    }
    if (!strict && parsed.length >= BOT_MAX_ATTACHMENTS_PER_MESSAGE) break;
  }
  return parsed;
}

/** 根据 groupId 精确匹配或按群名唯一精确匹配目标协作群；存在歧义时不盲猜。 */
export function resolveTargetDispatchGroup(
  rawGroupRef: string,
  availableGroups: readonly BotGroupDispatchTargetSummary[],
): BotGroupDispatchTargetSummary | { ambiguous: true } | undefined {
  const ref = rawGroupRef.trim();
  if (!ref) return undefined;
  const byId = availableGroups.find((g) => g.groupId === ref);
  if (byId) return byId;

  const lowerRef = ref.toLowerCase();
  const byName = availableGroups.filter((g) => g.name.trim().toLowerCase() === lowerRef);
  if (byName.length === 1) return byName[0];
  if (byName.length > 1) return { ambiguous: true };
  return undefined;
}

/** 模糊群名/ID 包含匹配：优先同名精确集合，其次全词包含，再剥离“群/组”后缀做核心词包含匹配。 */
function findFuzzyDispatchGroups(
  rawRef: string,
  availableGroups: readonly BotGroupDispatchTargetSummary[],
): BotGroupDispatchTargetSummary[] {
  const ref = rawRef.trim();
  if (!ref) return [];
  const lower = ref.toLowerCase();
  const seen = new Set<string>();
  const matched: BotGroupDispatchTargetSummary[] = [];
  const push = (group: BotGroupDispatchTargetSummary) => {
    if (seen.has(group.groupId)) return;
    seen.add(group.groupId);
    matched.push(group);
  };

  for (const g of availableGroups) {
    if (g.name.trim().toLowerCase() === lower) push(g);
  }
  for (const g of availableGroups) {
    const gNameLower = g.name.trim().toLowerCase();
    if (!gNameLower) continue;
    if (gNameLower.includes(lower) || (gNameLower.length >= 2 && lower.includes(gNameLower))) {
      push(g);
    }
  }
  const coreRef = lower.replace(/(?:协作群|讨论群|工作群|群组|小组|群|组)$/u, "").trim();
  if (coreRef && coreRef !== lower && coreRef.length >= 2) {
    for (const g of availableGroups) {
      const gNameLower = g.name.trim().toLowerCase();
      const gIdLower = g.groupId.trim().toLowerCase();
      if (gNameLower.includes(coreRef) || gIdLower.includes(coreRef)) {
        push(g);
      }
    }
  }
  if (lower.length >= 2) {
    for (const g of availableGroups) {
      if (g.groupId.trim().toLowerCase().includes(lower)) push(g);
    }
  }
  return matched;
}

function normalizeCandidateGroupIds(input: {
  rawCandidates: unknown;
  leadingIds?: readonly string[];
  availableGroups?: readonly BotGroupDispatchTargetSummary[];
}): string[] {
  const seen = new Set<string>();
  const normalized: string[] = [];
  const pushId = (id: string) => {
    const trimmed = id.trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    normalized.push(trimmed);
  };

  for (const id of input.leadingIds ?? []) {
    pushId(id);
    if (normalized.length >= MAX_DISPATCH_GROUPS_IN_PROMPT) return normalized;
  }

  if (!Array.isArray(input.rawCandidates)) {
    return normalized;
  }
  for (const rawItem of input.rawCandidates) {
    if (typeof rawItem !== "string") continue;
    const item = rawItem.trim();
    if (!item) continue;
    if (!input.availableGroups) {
      pushId(item);
      if (normalized.length >= MAX_DISPATCH_GROUPS_IN_PROMPT) break;
      continue;
    }
    const exact = resolveTargetDispatchGroup(item, input.availableGroups);
    if (exact && !("ambiguous" in exact)) {
      pushId(exact.groupId);
    } else {
      for (const fuzzy of findFuzzyDispatchGroups(item, input.availableGroups)) {
        pushId(fuzzy.groupId);
        if (normalized.length >= MAX_DISPATCH_GROUPS_IN_PROMPT) break;
      }
    }
    if (normalized.length >= MAX_DISPATCH_GROUPS_IN_PROMPT) break;
  }
  return normalized;
}

function parseJsonObject(rawBlock: string): Record<string, unknown> | undefined {
  const trimmed = rawBlock.trim();
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start < 0 || end <= start) return undefined;
  try {
    const parsed = JSON.parse(trimmed.slice(start, end + 1));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

/**
 * 剥离单聊回复中的 `rcodex-group-dispatch-action` 控制块，并将其转换为待确认提案（`status: "pending"`）：
 * - 解析阶段不发送，待单聊落盘后由服务校验直投资格；
 * - 精确命中填 `groupId` + `candidateGroupIds`；多候选、模糊群名或仅含有效 `candidateGroupIds` 时不静默丢弃，
 *   保留归一化去重后的 `candidateGroupIds`（精确/模糊匹配置前）并将 `groupId` 留空 `""` 交由小窗点选；
 * - 单轮最多提取 3 个有效提案，畸形 JSON 或无任何有效候选群容错跳过且剥离原始围栏。
 */
export function extractAndStripBotGroupDispatchProposals(input: {
  rawContent: string;
  autoTargets?: ReadonlySet<string>;
  availableGroups?: readonly BotGroupDispatchTargetSummary[];
  turnMsgId: string;
  nowIso?: string;
}): {
  cleanContent: string;
  proposals: TaskBotGroupDispatchProposal[];
} {
  const re = new RegExp(GROUP_DISPATCH_ACTION_FENCE_RE.source, "gi");
  const rawBlocks: string[] = [];
  const stripped = input.rawContent
    .replace(re, (_full, body: string) => {
      rawBlocks.push(body);
      return "";
    })
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  if (rawBlocks.length === 0) {
    return { cleanContent: input.rawContent, proposals: [] };
  }

  const createdAt = input.nowIso ?? new Date().toISOString();
  const proposals: TaskBotGroupDispatchProposal[] = [];

  for (let i = 0; i < rawBlocks.length; i += 1) {
    if (proposals.length >= MAX_DISPATCH_ACTIONS_PER_TURN) break;
    const obj = parseJsonObject(rawBlocks[i]!);
    if (!obj) continue;

    const action = typeof obj.action === "string" ? obj.action.trim().toLowerCase() : "dispatch";
    if (action !== "dispatch") continue;

    const rawGroupRef = typeof obj.groupId === "string"
      ? obj.groupId
      : typeof obj.targetGroupId === "string"
        ? obj.targetGroupId
        : "";
    const trimmedGroupRef = rawGroupRef.trim();
    const rawCandidateInput = obj.candidateGroupIds ?? obj.candidates;

    let resolvedGroupId = "";
    let resolvedGroupName: string | undefined;
    let candidateGroupIds: string[] = [];

    // 目录过滤了停用群。保留显式授权 ID 交发送链路复核，禁止按同名群改投。
    if (input.autoTargets?.has(trimmedGroupRef) && !input.availableGroups?.some(g => g.groupId === trimmedGroupRef)) {
      resolvedGroupId = trimmedGroupRef;
    } else if (input.availableGroups) {
      const exact = trimmedGroupRef
        ? resolveTargetDispatchGroup(trimmedGroupRef, input.availableGroups)
        : undefined;
      if (exact && !("ambiguous" in exact)) {
        resolvedGroupId = exact.groupId;
        resolvedGroupName = exact.name;
        candidateGroupIds = normalizeCandidateGroupIds({
          rawCandidates: rawCandidateInput,
          leadingIds: [exact.groupId],
          availableGroups: input.availableGroups,
        });
      } else {
        const fuzzyMatches = trimmedGroupRef
          ? findFuzzyDispatchGroups(trimmedGroupRef, input.availableGroups)
          : [];
        candidateGroupIds = normalizeCandidateGroupIds({
          rawCandidates: rawCandidateInput,
          leadingIds: fuzzyMatches.map((g) => g.groupId),
          availableGroups: input.availableGroups,
        });
        if (candidateGroupIds.length === 0) continue;
        resolvedGroupId = "";
      }
    } else {
      resolvedGroupId = trimmedGroupRef;
      candidateGroupIds = normalizeCandidateGroupIds({
        rawCandidates: rawCandidateInput,
        leadingIds: trimmedGroupRef ? [trimmedGroupRef] : [],
      });
      if (!resolvedGroupId && candidateGroupIds.length === 0) continue;
    }

    const content = typeof obj.content === "string" ? obj.content.trim() : "";
    const mentions = normalizeGroupDispatchMentions(obj.mentions ?? obj.mentionHandles);
    const eligible = !!resolvedGroupId && input.autoTargets?.has(resolvedGroupId);
    let attachments: TaskBotGroupDispatchProposal["attachments"];
    let autoDispatchFallbackReason: string | undefined;
    try {
      attachments = parseGroupDispatchAttachmentRefs(obj.attachments, { strict: !!eligible });
    } catch {
      // 宽松解析仅供人工编辑，不能自动发送缺附件的正文。
      attachments = parseGroupDispatchAttachmentRefs(obj.attachments, { strict: false });
      autoDispatchFallbackReason = "部分附件不可用，请调整后确认投放";
    }
    if (!content && attachments.length === 0 && !autoDispatchFallbackReason) continue;

    const deliveryMode = obj.deliveryMode === "queue" ? "queue" : "auto";
    const idempotencyKey = typeof obj.idempotencyKey === "string" && obj.idempotencyKey.trim()
      ? obj.idempotencyKey.trim().slice(0, 160)
      : `${input.turnMsgId}:${i}`;

    proposals.push({
      id: `dsp_${randomUUID().slice(0, 12)}`,
      status: "pending",
      groupId: resolvedGroupId,
      ...(autoDispatchFallbackReason ? { autoDispatchFallbackReason } : {}),
      ...(resolvedGroupName ? { groupName: resolvedGroupName } : {}),
      ...(candidateGroupIds.length > 0 ? { candidateGroupIds } : {}),
      mentions,
      content,
      attachments,
      deliveryMode,
      idempotencyKey,
      createdAt,
    });
  }

  return {
    cleanContent: stripped,
    proposals,
  };
}
