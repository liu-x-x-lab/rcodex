export interface BotGroupMentionTarget {
  botId: string
  handle?: string
  name: string
}

export interface MentionTextMatch {
  start: number
  end: number
  token: string
}

interface CompiledMentionAlias {
  lower: string
  endsWithAsciiWord: boolean
}

export interface BotGroupMentionMatcher {
  entries: ReadonlyArray<CompiledMentionAlias>
}

export const ALL_MENTION_ALIASES = ["全体成员", "所有人", "all"] as const
const ALL_MENTION_SET = new Set<string>(ALL_MENTION_ALIASES)

const FALLBACK_SHORT_TOKEN_RE = /^([\p{L}\p{N}_.-]{1,32})/u
const LEFT_BLOCKED_CHAR_RE = /[a-zA-Z0-9._%+@-]/
const ASCII_WORD_TAIL_RE = /[a-zA-Z0-9_-]$/
const ASCII_WORD_CHAR_RE = /[a-zA-Z0-9_-]/

/** 统一清洗外部草稿，避免 contenteditable 的 NBSP 与换行差异触发重复重建。 */
export function normalizeMentionDraft(text: string): string {
  return text.replace(/\r\n?/g, "\n").replace(/\u00a0/g, " ")
}

export function isAllMentionToken(token: string): boolean {
  return ALL_MENTION_SET.has(token.trim().replace(/^@+/, "").toLowerCase())
}

/**
 * 为群成员列表编译按长度降序的确定性 `@` 前缀匹配器（零模型开销）。
 * 覆盖成员全称（含空格与中点 `·`）、handle、botId 与全员广播词。
 */
export function buildBotGroupMentionMatcher(
  members: ReadonlyArray<BotGroupMentionTarget>
): BotGroupMentionMatcher {
  const seenLower = new Set<string>()
  const rawAliases: string[] = []

  const pushAlias = (raw?: string) => {
    const trimmed = raw?.trim()
    if (!trimmed) return
    const lower = trimmed.toLowerCase()
    if (seenLower.has(lower)) return
    seenLower.add(lower)
    rawAliases.push(lower)
  }

  for (const alias of ALL_MENTION_ALIASES) {
    pushAlias(alias)
  }
  for (const member of members) {
    pushAlias(member.name)
    pushAlias(member.handle)
    pushAlias(member.botId)
  }

  rawAliases.sort((a, b) => b.length - a.length)

  return {
    entries: rawAliases.map((lower) => ({
      lower,
      endsWithAsciiWord: ASCII_WORD_TAIL_RE.test(lower),
    })),
  }
}

function canStartMentionAt(text: string, atIndex: number): boolean {
  if (atIndex <= 0) return true
  const prev = text[atIndex - 1] ?? ""
  return !LEFT_BLOCKED_CHAR_RE.test(prev)
}

function matchMentionAt(
  text: string,
  lowerText: string,
  atIndex: number,
  matcher?: BotGroupMentionMatcher
): MentionTextMatch | null {
  const start = atIndex + 1
  if (start >= text.length) return null

  if (matcher && matcher.entries.length > 0) {
    for (const entry of matcher.entries) {
      if (!lowerText.startsWith(entry.lower, start)) continue
      const end = start + entry.lower.length
      if (entry.endsWithAsciiWord && end < text.length) {
        const nextChar = text[end] ?? ""
        if (ASCII_WORD_CHAR_RE.test(nextChar)) {
          continue
        }
      }
      return {
        start: atIndex,
        end,
        token: text.slice(start, end),
      }
    }
  }

  const fallback = FALLBACK_SHORT_TOKEN_RE.exec(text.slice(start, start + 33))
  if (!fallback?.[1]) return null
  const token = fallback[1]
  const end = start + token.length
  return {
    start: atIndex,
    end,
    token,
  }
}

/**
 * 扫描文本中全部合法 `@` 提及候选区间：
 * - 排除 `foo@bar.com` 等邮箱紧邻字母数字的前置误伤；
 * - 优先走 `matcher` 最长前缀匹配并校验 ASCII 结尾右侧词边界；
 * - 未命中时回落标准短 token 正则供调用方进一步反查。
 */
export function findMentionMatchesInText(
  text: string,
  matcher?: BotGroupMentionMatcher
): MentionTextMatch[] {
  if (!text || !text.includes("@")) return []
  const matches: MentionTextMatch[] = []
  const lowerText = text.toLowerCase()
  let scanFrom = 0

  while (scanFrom < text.length) {
    const atIndex = text.indexOf("@", scanFrom)
    if (atIndex < 0) break
    if (!canStartMentionAt(text, atIndex)) {
      scanFrom = atIndex + 1
      continue
    }
    const matched = matchMentionAt(text, lowerText, atIndex, matcher)
    if (!matched) {
      scanFrom = atIndex + 1
      continue
    }
    matches.push(matched)
    scanFrom = matched.end
  }

  return matches
}

/** 提取纯单个 `@成员` 行内代码包裹内的 token（长度受限且不含换行，避免误伤普通代码片段）。 */
export function extractInlineCodeMentionToken(rawText: string): string | null {
  const trimmed = rawText.trim()
  if (!trimmed.startsWith("@") || trimmed.length <= 1 || trimmed.length > 64) {
    return null
  }
  if (/[\r\n]/.test(trimmed)) return null
  const token = trimmed.slice(1).trim()
  return token.length > 0 ? token : null
}

const MAX_MENTION_QUERY_CHARS = 24

/**
 * 基于光标位置提取光标前的 `@query` 触发片段：
 * - 支持在已有文本开头或中间（任意字符前）输入 `@` 触发选人，而不仅限于文末；
 * - 复用 `canStartMentionAt` 边界规则，中文/标点/空格前可触发，邮箱等 ASCII 词内不误触。
 */
export function extractMentionTriggerAtCaret(
  text: string,
  caretPos?: number | null
): { atIndex: number; query: string } | null {
  const caret = Math.max(0, Math.min(text.length, caretPos ?? text.length))
  if (caret === 0) return null

  const scanStart = Math.max(0, caret - (MAX_MENTION_QUERY_CHARS + 1))
  for (let i = caret - 1; i >= scanStart; i -= 1) {
    const ch = text[i] ?? ""
    if (/\s/.test(ch)) return null
    if (ch === "@") {
      if (!canStartMentionAt(text, i)) return null
      return {
        atIndex: i,
        query: text.slice(i + 1, caret),
      }
    }
  }
  return null
}

/**
 * 在当前光标位原地替换或插入 `@成员 `，保留光标后缀文字并返回最新光标位置。
 */
export function applyMentionSelectionAtCaret(
  text: string,
  caretPos: number | null | undefined,
  displayLabel: string,
  replaceTrigger = true
): { nextDraft: string; nextCaret: number } {
  const caret = Math.max(0, Math.min(text.length, caretPos ?? text.length))
  const trigger = replaceTrigger ? extractMentionTriggerAtCaret(text, caret) : null
  if (trigger) {
    const before = text.slice(0, trigger.atIndex)
    const after = text.slice(caret)
    const inserted = `@${displayLabel} `
    return {
      nextDraft: `${before}${inserted}${after}`,
      nextCaret: before.length + inserted.length,
    }
  }

  const before = text.slice(0, caret)
  const after = text.slice(caret)
  const sep = before.length > 0 && !/\s$/.test(before) ? " " : ""
  const inserted = `${sep}@${displayLabel} `
  return {
    nextDraft: `${before}${inserted}${after}`,
    nextCaret: before.length + inserted.length,
  }
}

/** 删除选区时展开相交的原子标签。退格同时吞掉插入选人时附带的一个空格。 */
export function mentionDeletion(text: string, start: number, end: number,
  backward: boolean, atoms: ReadonlyArray<{ start: number; end: number }>) {
  let left = start
  let right = end
  for (const atom of atoms) {
    const hit = start !== end ? start < atom.end && end > atom.start
      : backward ? start === atom.end || (start === atom.end + 1 && text[atom.end] === " ")
      : start === atom.start
    if (hit) {
      left = Math.min(left, atom.start)
      right = Math.max(right, atom.end)
    }
  }
  return left === right ? null : { text: text.slice(0, left) + text.slice(right), caret: left }
}

export function shouldQueryMention(previous: string, next: string, caret: number,
  active: boolean, inputType: string, composing: boolean) {
  if (composing || inputType.startsWith("delete") || inputType === "insertFromPaste" ||
      inputType === "insertFromDrop" || previous === next) return false
  return active ? next.length >= previous.length : next[caret - 1] === "@"
}

export function plainMentionPaste(data: Pick<DataTransfer, "getData">) {
  return normalizeMentionDraft(data.getData("text/plain"))
}

export function serializeMentionParts(parts: Array<string | { handle: string; label: string }>) {
  const handles = new Set<string>()
  const content = parts.map(part => {
    if (typeof part === "string") return normalizeMentionDraft(part)
    handles.add(part.handle)
    return "@" + part.label
  }).join("")
  return { content, handles: [...handles] }
}
