import {
  BOTGROUP_MAX_DELEGATES_PER_TURN,
  type BotGroupHandoffRecord,
  type BotGroupMemberBinding,
} from "./botgroup-types.js";

export function isSilentPassOutput(text: string): boolean {
  const cleaned = text
    .trim()
    .replace(/^`+|`+$/g, "")
    .trim();
  return /^\[pass\][.。!！]?$/i.test(cleaned);
}

export type AutonomousBotActionKind = "reply" | "delegate" | "ask_user";

export type BotGroupActionParseErrorReason =
  | "invalid_json"
  | "payload_too_large"
  | "unresolved_handoff_targets";

export interface BotGroupActionParseError {
  reason: BotGroupActionParseErrorReason;
  rawLength: number;
  unresolvedTargets?: string[];
}

export interface ParsedAutonomousBotOutput {
  /** 已剥离 botgroup-action 控制块、适合直接展示在群公屏的干净正文。 */
  cleanContent: string;
  /** 是否静默跳过（如输出 [PASS]）。 */
  passed: boolean;
  /** 显式解析出的动作；未附带控制块时默认 reply，杜绝正文顺口提及 @某人 误唤醒队友。 */
  action: AutonomousBotActionKind;
  /** 仅当 action === "delegate" 时非空，已剔除 self-send 并限制单轮最多派发数量。 */
  handoffs: BotGroupHandoffRecord[];
  /** 仅当 action === "ask_user" 时提供需要管理员确认/拍板的问题摘要。 */
  question?: string;
  /** 仅当 action === "ask_user" 时提供结构化候选选项（有界去重，最多 6 项）。 */
  askUserOptions?: string[];
  /** botgroup-action 控制块解析失败或委派目标无法解析时的结构化错误信息。 */
  actionParseError?: BotGroupActionParseError;
}

export type MissedBotGroupActionIntent = {
  kind: "parse_error" | "missed_delegate" | "missed_ask_user";
  mentionedHandles: string[];
  reason: string;
};

// 单字“交”只认紧跟点名的用法，避免把“提交 @某人的改动”误判为派单。
const HANDOFF_INTENT_RE = /交棒|交由|交回|回派|退回|移交|交给|指派|(?<!提)交(?=\s*@)|请.{0,100}(?:评审|复审|审计|验收|修复|核对|核验|推送|上线|发布|合入|创建\s*PR|处理|排查)/u;
const PAST_OR_NEGATED_HANDOFF_RE = /(?:已(?:经)?|刚刚|此前|无需|不要|不再|未)(?:完成)?(?:交棒|交由|交回|回派|退回|移交|交给|指派|交(?=\s*@)|请)|^\s*(?:收到|感谢|谢谢|已按|按照|依据|参考|已完成|已处理|已核对)[^，,]*@/u;
// 延后条件只影响当前句，不能遮蔽下一句的即时交接。
const DEFERRED_HANDOFF_RE = /后续|暂不|暂时不|先不|稍后|以后|留待|择机|待[^，,。]{0,20}(?:再|后)|(?:上线|合入|验收)前再|(?:再|时)按规范交/u;

/** 识别“正文说了要交棒/拍板却没发动作”的确定性信号，纯客套和已完成陈述会被排除。 */
export function detectMissedBotGroupActionIntent(input: {
  cleanContent: string;
  members: BotGroupMemberBinding[];
  senderBotId: string;
  nameByBotId: Map<string, string>;
  actionParseError?: BotGroupActionParseError;
  allowHandoffs: boolean;
  allowAskUser: boolean;
}): MissedBotGroupActionIntent | undefined {
  if (input.actionParseError) return { kind: "parse_error", mentionedHandles: input.actionParseError.unresolvedTargets ?? [], reason: input.actionParseError.reason };
  const text = input.cleanContent.trim();
  if (!text || isSilentPassOutput(text)) return undefined;
  const mentions = new Set<string>();
  for (const sentence of text.split(/[。！？!?；;\n]+/u)) {
    if (!input.allowHandoffs || !HANDOFF_INTENT_RE.test(sentence)) continue;
    if (PAST_OR_NEGATED_HANDOFF_RE.test(sentence) || DEFERRED_HANDOFF_RE.test(sentence)) continue;
    for (const member of input.members) {
      if (member.botId === input.senderBotId) continue;
      for (const label of [member.handle, input.nameByBotId.get(member.botId)]) {
        if (!label) continue;
        const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        if (new RegExp(`@${escaped}(?![a-z0-9_.-])`, "iu").test(sentence)) mentions.add(member.handle);
      }
    }
  }
  if (mentions.size) {
    return { kind: "missed_delegate", mentionedHandles: [...mentions], reason: "正文包含交接动词和有效成员点名，但未提交动作" };
  }
  const candidateIds = new Set<string>();
  for (const match of text.matchAll(/(?:方案\s*([0-9]+)|选项\s*([A-Z]))/giu)) candidateIds.add((match[1] ?? match[2] ?? "").toLowerCase());
  const hasOptions = (candidateIds.size >= 2 || (/推荐方案/u.test(text) && /备选方案/u.test(text)))
    && /(?:请(?:管理员|主人|您)?(?:拍板|确认|选择)|是否继续)/u.test(text);
  if (input.allowAskUser && hasOptions) return { kind: "missed_ask_user", mentionedHandles: [], reason: "正文包含多方案拍板请求，但未提交 ask_user 动作" };
  return undefined;
}

export const BOTGROUP_ACTION_FENCE_RE = /```botgroup-action(?:[ \t]*\r?\n|[ \t]+)([\s\S]*?)```/gi;
const TRAILING_UNCLOSED_ACTION_FENCE_RE = /```botgroup-action(?:[ \t]*\r?\n|[ \t]+)([\s\S]*)$/i;
export const MAX_TASK_SUMMARY_CHARS = 4_000;
const TASK_SUMMARY_TRUNCATION_MARKER = "\n…（派单摘要超长已截断，完整要求请核对群内原消息或落盘文档）…\n";
const MAX_ASK_USER_QUESTION_CHARS = 1_200;
const MAX_ASK_USER_OPTIONS = 6;
const MAX_ASK_USER_OPTION_CHARS = 200;
const MAX_LENIENT_JSON_CHARS = 32_768;
const MAX_UNRESOLVED_HANDOFF_TARGETS = 6;

/**
 * 规范化并安全截断派单任务摘要：
 * - 常规长度（<= 4000 字符）完整保留；
 * - 超限时按 Unicode 字符边界保留首尾关键要求与交棒验收点，并显式插入截断提示。
 */
export function truncateHandoffTaskSummary(
  rawTask: string,
  maxChars = MAX_TASK_SUMMARY_CHARS,
): string {
  const trimmed = rawTask.trim();
  if (!trimmed) return "";
  const chars = [...trimmed];
  if (chars.length <= maxChars) return trimmed;
  if (maxChars <= 0) return "";
  if (maxChars <= TASK_SUMMARY_TRUNCATION_MARKER.length + 12) {
    return maxChars === 1 ? chars[0]! : `${chars.slice(0, maxChars - 1).join("")}…`;
  }
  const remaining = maxChars - TASK_SUMMARY_TRUNCATION_MARKER.length;
  const headChars = Math.ceil(remaining * 0.6);
  const tailChars = remaining - headChars;
  return `${chars.slice(0, headChars).join("")}${TASK_SUMMARY_TRUNCATION_MARKER}${chars.slice(-tailChars).join("")}`;
}

/**
 * 剥离文本中的全部 `botgroup-action` 控制块（含单行写法及末尾未闭合围栏），避免内部 JSON 泄漏到公屏。
 */
export function stripBotGroupActionFences(rawText: string): string {
  return String(rawText ?? "")
    .replace(BOTGROUP_ACTION_FENCE_RE, "")
    .replace(TRAILING_UNCLOSED_ACTION_FENCE_RE, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function parseAskUserOptions(rawOptions: unknown): string[] | undefined {
  if (!Array.isArray(rawOptions)) return undefined;
  const result: string[] = [];
  const seen = new Set<string>();
  for (const item of rawOptions) {
    if (result.length >= MAX_ASK_USER_OPTIONS) break;
    let text = "";
    if (typeof item === "string") {
      text = item.trim();
    } else if (item && typeof item === "object" && !Array.isArray(item)) {
      const rec = item as Record<string, unknown>;
      const label = String(rec.label ?? rec.title ?? rec.text ?? rec.value ?? "").trim();
      const desc = String(rec.description ?? rec.detail ?? "").trim();
      text = label && desc && !label.includes(desc) ? `${label}（${desc}）` : label || desc;
    }
    const normalized = text.replace(/\s+/g, " ").trim().slice(0, MAX_ASK_USER_OPTION_CHARS);
    if (!normalized) continue;
    const key = normalized.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(normalized);
  }
  return result.length > 0 ? result : undefined;
}

function normalizeKey(value: string): string {
  return value.trim().replace(/^@+/, "").toLowerCase();
}

const ROLE_ALIAS_TO_GROUP_ROLE: Readonly<Record<string, BotGroupMemberBinding["role"]>> = {
  ops: "ops",
  devops: "ops",
  sre: "ops",
  "运维": "ops",
  "发布": "ops",
  "运维发布": "ops",
  lead: "lead",
  pm: "lead",
  product: "lead",
  "产品": "lead",
  "产品经理": "lead",
  "负责人": "lead",
  qa: "reviewer",
  test: "reviewer",
  reviewer: "reviewer",
  "测试": "reviewer",
  "评审": "reviewer",
  "质检": "reviewer",
  dev: "dev",
  developer: "dev",
  engineer: "dev",
  "研发": "dev",
  "开发": "dev",
};

function buildMemberLookup(
  members: BotGroupMemberBinding[],
  nameByBotId?: ReadonlyMap<string, string>,
): Map<string, BotGroupMemberBinding> {
  const map = new Map<string, BotGroupMemberBinding>();
  for (const member of members) {
    map.set(normalizeKey(member.botId), member);
    map.set(normalizeKey(member.handle), member);
    const displayName = nameByBotId?.get(member.botId);
    if (displayName) {
      map.set(normalizeKey(displayName), member);
    }
  }
  return map;
}

/**
 * 智能解析委派目标成员（去脆弱化，不再强依赖精确 handle 如 @rd-ops）：
 * 1. 精确匹配 botId / handle / 昵称；
 * 2. 短词段唯一匹配（如 `ops` 匹配 `rd-ops`、`ux` 匹配 `ux-architect`）；
 * 3. 角色语义唯一回退（如 `@ops`/`@运维` 命中群内唯一 ops 角色，`@qa`/`@测试` 命中唯一测试/评审角色）。
 */
export function resolveAutonomousTargetMember(
  rawTarget: string,
  members: BotGroupMemberBinding[],
  nameByBotId?: ReadonlyMap<string, string>,
  senderBotId?: string,
  exactLookup?: ReadonlyMap<string, BotGroupMemberBinding>,
): BotGroupMemberBinding | undefined {
  const targetKey = normalizeKey(rawTarget);
  if (!targetKey) return undefined;
  const senderKey = senderBotId ? normalizeKey(senderBotId) : "";

  const lookup = exactLookup ?? buildMemberLookup(members, nameByBotId);
  const exact = lookup.get(targetKey);
  if (exact) return exact;

  const candidates = members.filter((m) => normalizeKey(m.botId) !== senderKey);
  if (candidates.length === 0) return undefined;

  // 短词段唯一匹配：例如 target="ops" 命中 handle="rd-ops" / botId="rd-ops"，仅在唯一命中时采用以防误指派。
  const tokenHits = candidates.filter((m) => {
    const tokens = [
      ...normalizeKey(m.handle).split(/[-_.\s/]+/),
      ...normalizeKey(m.botId).split(/[-_.\s/]+/),
    ].filter(Boolean);
    return tokens.includes(targetKey);
  });
  if (tokenHits.length === 1) {
    return tokenHits[0];
  }

  // 角色语义唯一回退：例如 "@ops" / "@运维" 自动命中群内唯一 role="ops" 成员。
  const mappedRole = ROLE_ALIAS_TO_GROUP_ROLE[targetKey];
  if (mappedRole) {
    const roleHits = candidates.filter((m) => m.role === mappedRole);
    if (roleHits.length === 1) {
      return roleHits[0];
    }
  }

  // 昵称包含唯一匹配（如 "@运维发布" 命中 "运维发布 · Ops"），长度 >= 2 避免单字误命中。
  if (targetKey.length >= 2) {
    const nameHits = candidates.filter((m) => {
      const displayName = normalizeKey(nameByBotId?.get(m.botId) ?? "");
      return Boolean(displayName && displayName.includes(targetKey));
    });
    if (nameHits.length === 1) {
      return nameHits[0];
    }
  }

  return undefined;
}

/**
 * 对 LLM 输出的松散 JSON 对象做安全容错解析（O(N) 线性扫描，防 ReDoS）：
 * - 先尝试严格 JSON.parse；
 * - 失败时再修复常见小毛病：// 与 /* * / 注释、字符串内裸换行/制表符、尾随逗号、外层中文智能引号与末尾截断闭合。
 */
export function parseLenientJsonObject(rawBlock: string): Record<string, unknown> | undefined {
  const trimmed = String(rawBlock ?? "").trim();
  if (!trimmed || trimmed.length > MAX_LENIENT_JSON_CHARS) return undefined;
  const unfenced = trimmed
    .replace(/^```(?:json|botgroup-action)?[ \t]*(?:\r?\n)?/i, "")
    .replace(/\s*```$/, "")
    .trim();
  const start = unfenced.indexOf("{");
  if (start < 0) return undefined;
  const end = unfenced.lastIndexOf("}");
  const slice = end > start ? unfenced.slice(start, end + 1) : unfenced.slice(start);

  try {
    const strictParsed = JSON.parse(slice);
    if (strictParsed && typeof strictParsed === "object" && !Array.isArray(strictParsed)) {
      return strictParsed as Record<string, unknown>;
    }
    return undefined;
  } catch {
    // 严格解析失败时继续走线性容错恢复
  }

  const sanitized = sanitizeLenientJson(slice);
  try {
    const recovered = JSON.parse(sanitized);
    if (recovered && typeof recovered === "object" && !Array.isArray(recovered)) {
      return recovered as Record<string, unknown>;
    }
  } catch {
    // 常规容错失败时继续尝试对字符串内偶发裸英文双引号进行安全线性修复
  }

  const repairedQuotes = sanitizeLenientJson(slice, { repairUnescapedQuotes: true });
  try {
    const recovered = JSON.parse(repairedQuotes);
    if (recovered && typeof recovered === "object" && !Array.isArray(recovered)) {
      return recovered as Record<string, unknown>;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function isHexDigit(ch: string | undefined): boolean {
  if (!ch) return false;
  const code = ch.charCodeAt(0);
  return (
    (code >= 48 && code <= 57)
    || (code >= 65 && code <= 70)
    || (code >= 97 && code <= 102)
  );
}

function isValidUnicodeEscape(input: string, slashIndex: number): boolean {
  if (input[slashIndex + 1] !== "u" || slashIndex + 5 >= input.length) {
    return false;
  }
  return (
    isHexDigit(input[slashIndex + 2])
    && isHexDigit(input[slashIndex + 3])
    && isHexDigit(input[slashIndex + 4])
    && isHexDigit(input[slashIndex + 5])
  );
}

function sanitizeLenientJson(
  input: string,
  options: { repairUnescapedQuotes?: boolean } = {},
): string {
  const out: string[] = [];
  const stack: Array<"}" | "]"> = [];
  let stringCloseChar: '"' | "”" | null = null;
  let stringRole: "key" | "value" = "value";
  let lastToken: "open_brace" | "open_bracket" | "comma" | "colon" | "other" = "other";
  const repairUnescapedQuotes = options.repairUnescapedQuotes === true;

  const peekNextNonWsIndexAfter = (fromIndex: number): number => {
    let idx = fromIndex;
    while (idx < input.length) {
      const ch = input[idx]!;
      if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
        idx += 1;
        continue;
      }
      if (ch === "/" && input[idx + 1] === "/") {
        idx += 2;
        while (idx < input.length && input[idx] !== "\n") idx += 1;
        continue;
      }
      if (ch === "/" && input[idx + 1] === "*") {
        const closeIdx = input.indexOf("*/", idx + 2);
        idx = closeIdx >= 0 ? closeIdx + 2 : input.length;
        continue;
      }
      return idx;
    }
    return input.length;
  };

  const peekNextNonWsAfter = (fromIndex: number): string => {
    const idx = peekNextNonWsIndexAfter(fromIndex);
    return idx < input.length ? input[idx]! : "";
  };

  const isPlausibleStringClosingQuote = (quoteIndex: number): boolean => {
    const nextIdx = peekNextNonWsIndexAfter(quoteIndex + 1);
    const nextCh = nextIdx < input.length ? input[nextIdx]! : "";
    if (stringRole === "key") {
      return nextCh === ":" || nextCh === "";
    }
    if (nextCh === "") return true;
    if (nextCh === "}" || nextCh === "]") {
      if (stack.length <= 1) {
        const afterClose = peekNextNonWsAfter(nextIdx + 1);
        return afterClose === "" || afterClose === "," || afterClose === "}" || afterClose === "]";
      }
      return true;
    }
    if (nextCh === ",") {
      const afterComma = peekNextNonWsAfter(nextIdx + 1);
      if (stack.at(-1) === "}") {
        return afterComma === '"' || afterComma === "“" || afterComma === "}" || afterComma === "";
      }
      return (
        afterComma === '"'
        || afterComma === "“"
        || afterComma === "{"
        || afterComma === "["
        || afterComma === "]"
        || afterComma === "-"
        || afterComma === ""
        || (afterComma >= "0" && afterComma <= "9")
        || afterComma === "t"
        || afterComma === "f"
        || afterComma === "n"
      );
    }
    return false;
  };

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;
    if (stringCloseChar !== null) {
      if (ch === "\\") {
        const next = input[i + 1];
        if (
          next === '"'
          || next === "\\"
          || next === "/"
          || next === "b"
          || next === "f"
          || next === "n"
          || next === "r"
          || next === "t"
        ) {
          // 仅放行 RFC 8259 单字符合法转义并立即跳过下一字符，防止已有双反斜杠被二次转义。
          out.push("\\", next);
          i += 1;
          continue;
        }
        if (next === "u" && isValidUnicodeEscape(input, i)) {
          out.push(input.slice(i, i + 6));
          i += 5;
          continue;
        }
        // 非法反斜杠转义（正则 \. \s \d \w \( \'、Windows 路径、残缺 \u 或末尾孤立 \）补转义为双反斜杠。
        out.push("\\\\");
        continue;
      }
      if (ch === stringCloseChar || (stringCloseChar === "”" && ch === '"')) {
        if (repairUnescapedQuotes && ch === '"' && !isPlausibleStringClosingQuote(i)) {
          out.push('\\"');
          continue;
        }
        out.push('"');
        stringCloseChar = null;
        lastToken = "other";
        continue;
      }
      if (ch === "\n") {
        out.push("\\n");
        continue;
      }
      if (ch === "\r") {
        out.push("\\r");
        continue;
      }
      if (ch === "\t") {
        out.push("\\t");
        continue;
      }
      const code = ch.charCodeAt(0);
      if (code < 0x20) {
        out.push(`\\u00${code.toString(16).padStart(2, "0")}`);
        continue;
      }
      out.push(ch);
      continue;
    }

    if (ch === "/" && input[i + 1] === "/") {
      i += 1;
      while (i + 1 < input.length && input[i + 1] !== "\n") i += 1;
      continue;
    }
    if (ch === "/" && input[i + 1] === "*") {
      const closeIdx = input.indexOf("*/", i + 2);
      i = closeIdx >= 0 ? closeIdx + 1 : input.length - 1;
      continue;
    }
    if (ch === '"') {
      stringRole = stack.at(-1) === "}" && (lastToken === "open_brace" || lastToken === "comma")
        ? "key"
        : "value";
      stringCloseChar = '"';
      out.push('"');
      continue;
    }
    if (ch === "“") {
      stringRole = stack.at(-1) === "}" && (lastToken === "open_brace" || lastToken === "comma")
        ? "key"
        : "value";
      stringCloseChar = "”";
      out.push('"');
      continue;
    }
    if (ch === ",") {
      const next = peekNextNonWsAfter(i + 1);
      if (next === "}" || next === "]" || next === "") {
        continue;
      }
      out.push(ch);
      lastToken = "comma";
      continue;
    }
    if (ch === "{") {
      stack.push("}");
      lastToken = "open_brace";
    } else if (ch === "[") {
      stack.push("]");
      lastToken = "open_bracket";
    } else if ((ch === "}" || ch === "]") && stack.length > 0 && stack[stack.length - 1] === ch) {
      stack.pop();
      lastToken = "other";
    } else if (ch === ":") {
      lastToken = "colon";
    } else if (ch !== " " && ch !== "\t" && ch !== "\r" && ch !== "\n") {
      lastToken = "other";
    }
    out.push(ch);
  }

  if (stringCloseChar !== null) {
    out.push('"');
  }
  while (stack.length > 0) {
    out.push(stack.pop()!);
  }
  return out.join("");
}

interface ParsedActionPayloadDetail {
  payload?: Record<string, unknown>;
  rawLength: number;
  error?: BotGroupActionParseError;
}

function parseActionPayloadDetail(rawBlock: string): ParsedActionPayloadDetail {
  const trimmed = String(rawBlock ?? "").trim();
  const rawLength = trimmed.length;
  if (rawLength > MAX_LENIENT_JSON_CHARS) {
    return {
      rawLength,
      error: {
        reason: "payload_too_large",
        rawLength,
      },
    };
  }
  const payload = parseLenientJsonObject(rawBlock);
  if (!payload) {
    return {
      rawLength,
      error: {
        reason: "invalid_json",
        rawLength,
      },
    };
  }
  return { payload, rawLength };
}

/**
 * 解析 Bot 在自主协作群聊中的输出：
 * - 严格把“公屏正文”和“显式唤醒动作（```botgroup-action```）”解耦，避免客套提及 @某人 导致死循环；
 * - 展示前自动剥离控制块，确保群消息干净可读；
 * - 自动拦截 self-send、去重，并钳制单轮最多唤醒 BOTGROUP_MAX_DELEGATES_PER_TURN 名队友。
 */
export function parseAutonomousBotOutput(input: {
  rawText: string;
  toolAction?: import("./botgroup-action-tool-policy.js").BotGroupAction;
  members: BotGroupMemberBinding[];
  senderBotId: string;
  nameByBotId: Map<string, string>;
}): ParsedAutonomousBotOutput {
  const raw = String(input.rawText ?? "").trim();
  if (!input.toolAction && (!raw || isSilentPassOutput(raw))) {
    return {
      cleanContent: "",
      passed: true,
      action: "reply",
      handoffs: [],
    };
  }

  // 查找所有 ```botgroup-action``` 块（兼容单行与末尾未闭合围栏），以最后一个合法块作为本轮最终动作指令。
  const matches = [...raw.matchAll(BOTGROUP_ACTION_FENCE_RE)];
  let parsedAction: Record<string, unknown> | undefined;
  let parsedActionRawLength = 0;
  let lastActionError: BotGroupActionParseError | undefined;
  if (matches.length > 0) {
    for (let i = matches.length - 1; i >= 0; i -= 1) {
      const candidate = parseActionPayloadDetail(matches[i]![1] ?? "");
      if (candidate.payload) {
        parsedAction = candidate.payload;
        parsedActionRawLength = candidate.rawLength;
        break;
      }
      lastActionError ??= candidate.error;
    }
  }
  const withoutClosedFences = matches.length > 0
    ? raw.replace(BOTGROUP_ACTION_FENCE_RE, "")
    : raw;
  const unclosedTailMatch = withoutClosedFences.match(TRAILING_UNCLOSED_ACTION_FENCE_RE);
  if (!parsedAction && unclosedTailMatch) {
    const candidate = parseActionPayloadDetail(unclosedTailMatch[1] ?? "");
    if (candidate.payload) {
      parsedAction = candidate.payload;
      parsedActionRawLength = candidate.rawLength;
    } else {
      lastActionError ??= candidate.error;
    }
  }

  // 从公屏正文中剥离全部控制块，并整理多余空行。
  let cleanContent = matches.length > 0 || unclosedTailMatch
    ? stripBotGroupActionFences(raw)
    : raw;

  // 工具与正文共用后续解析及权限边界，正文中的冗余控制块仍然剥离。
  if (input.toolAction) {
    parsedAction = input.toolAction;
    lastActionError = undefined;
  }
  // 工具已经提交动作时，[PASS] 只表示没有补充正文，沿用动作的默认展示文案。
  if (parsedAction && isSilentPassOutput(cleanContent)) cleanContent = "";
  if (cleanContent && isSilentPassOutput(cleanContent) && !parsedAction) {
    return {
      cleanContent: "",
      passed: true,
      action: "reply",
      handoffs: [],
    };
  }

  if (!parsedAction) {
    return {
      cleanContent,
      passed: false,
      action: "reply",
      handoffs: [],
      ...(lastActionError ? { actionParseError: lastActionError } : {}),
    };
  }

  const rawAction = String(parsedAction.action ?? "reply")
    .trim()
    .toLowerCase()
    .replace(/[-\s]+/g, "_");
  if (rawAction === "ask_user" || rawAction === "askuser") {
    const question =
      String(
        parsedAction.question ?? parsedAction.summary ?? parsedAction.prompt ?? parsedAction.title ?? "",
      )
        .trim()
        .slice(0, MAX_ASK_USER_QUESTION_CHARS) || undefined;
    const askUserOptions = parseAskUserOptions(parsedAction.options ?? parsedAction.choices);
    if (!cleanContent) {
      cleanContent = question || "需要管理员确认后继续推进。";
    }
    return {
      cleanContent,
      passed: false,
      action: "ask_user",
      handoffs: [],
      question,
      ...(askUserOptions ? { askUserOptions } : {}),
    };
  }

  let unresolvedActionError: BotGroupActionParseError | undefined;
  if (rawAction === "delegate" || rawAction === "handoff") {
    const lookup = buildMemberLookup(input.members, input.nameByBotId);
    const rawHandoffs = Array.isArray(parsedAction.handoffs)
      ? parsedAction.handoffs
      : parsedAction.to
        ? [{ to: parsedAction.to, task: parsedAction.task }]
        : [];

    const handoffs: BotGroupHandoffRecord[] = [];
    const seenTargets = new Set<string>();
    const unresolvedTargets: string[] = [];
    const seenUnresolved = new Set<string>();
    const senderKey = normalizeKey(input.senderBotId);

    for (const entry of rawHandoffs) {
      if (handoffs.length >= BOTGROUP_MAX_DELEGATES_PER_TURN) break;
      if (!entry || typeof entry !== "object") continue;
      const rec = entry as Record<string, unknown>;
      const rawTargets = Array.isArray(rec.to) ? rec.to : [rec.to];
      const taskText = truncateHandoffTaskSummary(
        String(rec.task ?? rec.instruction ?? rec.reason ?? ""),
      );

      for (const rawTarget of rawTargets) {
        if (handoffs.length >= BOTGROUP_MAX_DELEGATES_PER_TURN) break;
        const rawTargetText = String(rawTarget ?? "").trim();
        const member = resolveAutonomousTargetMember(
          rawTargetText,
          input.members,
          input.nameByBotId,
          input.senderBotId,
          lookup,
        );
        if (!member) {
          if (rawTargetText && unresolvedTargets.length < MAX_UNRESOLVED_HANDOFF_TARGETS) {
            const unresolvedKey = rawTargetText.toLowerCase();
            if (!seenUnresolved.has(unresolvedKey)) {
              seenUnresolved.add(unresolvedKey);
              unresolvedTargets.push(rawTargetText);
            }
          }
          continue;
        }
        // 严禁自我唤醒，防止单 Bot 陷入自循环。
        if (normalizeKey(member.botId) === senderKey) continue;
        if (seenTargets.has(member.botId)) continue;
        seenTargets.add(member.botId);
        handoffs.push({
          botId: member.botId,
          handle: member.handle,
          name: input.nameByBotId.get(member.botId) ?? member.handle,
          task: taskText || "请根据上述进展按你的职能继续协助处理。",
        });
      }
    }

    if (handoffs.length > 0) {
      if (!cleanContent) {
        cleanContent = handoffs
          .map((h) => `已交由 @${h.handle}（${h.name}）继续处理：${h.task}`)
          .join("\n");
      }
      return {
        cleanContent,
        passed: false,
        action: "delegate",
        handoffs,
      };
    }

    if (unresolvedTargets.length > 0) {
      unresolvedActionError = {
        reason: "unresolved_handoff_targets",
        rawLength: parsedActionRawLength,
        unresolvedTargets,
      };
    }
  }

  // 解析到无效或空目标的 delegate 时安全降级为普通公屏回复。
  if (!cleanContent) {
    return {
      cleanContent: "",
      passed: true,
      action: "reply",
      handoffs: [],
      ...(unresolvedActionError ? { actionParseError: unresolvedActionError } : {}),
    };
  }
  return {
    cleanContent,
    passed: false,
    action: "reply",
    handoffs: [],
    ...(unresolvedActionError ? { actionParseError: unresolvedActionError } : {}),
  };
}
