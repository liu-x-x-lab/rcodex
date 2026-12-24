export interface ParsedAskUserOption {
  key: string
  label: string
  /** 是否属于反问/子问题而非可直接发送的答案选项（如以 ? / ？ 结尾）。 */
  isSubQuestion: boolean
}

export interface ParsedAskUserDecision {
  prompt: string
  options: ParsedAskUserOption[]
  /** 当所有条目均非子问题且 >= 2 项（或后端显式提供 options）时，视为可直接点击拍板的选项集。 */
  interactiveChoices: boolean
}

function cleanOptionText(raw: string): string {
  return raw
    .trim()
    .replace(/[;；。\s]+$/, "")
    .trim()
}

function looksLikeQuestion(text: string): boolean {
  return /[?？]\s*$/.test(text.trim())
}

/**
 * 从后端显式 `meta.askUserOptions` 或历史/纯文本 `meta.askUserQuestion` 中解析拍板问题与编号选项。
 * 支持：
 * 1. 结构化 `options: string[]`；
 * 2. 多行编号列表（`1. ...` / `2、...` / `A. ...` / `- ...`）；
 * 3. 行内编号列表（`请拍板：1）... 2）...` 或 `1) ... 2) ...`）。
 */
export function parseAskUserDecision(
  rawQuestion?: string,
  rawOptions?: unknown
): ParsedAskUserDecision {
  const question = typeof rawQuestion === "string" ? rawQuestion.trim() : ""

  // 1. 优先使用后端显式解析出的结构化 options
  if (Array.isArray(rawOptions)) {
    const explicit = rawOptions
      .map((item) => (typeof item === "string" ? cleanOptionText(item) : ""))
      .filter(Boolean)
      .slice(0, 6)
    if (explicit.length > 0) {
      return {
        prompt: question,
        options: explicit.map((label, idx) => ({
          key: String(idx + 1),
          label,
          isSubQuestion: false,
        })),
        interactiveChoices: true,
      }
    }
  }

  if (!question) {
    return { prompt: "", options: [], interactiveChoices: false }
  }

  // 2. 尝试解析多行编号列表（如 "1. ...\n2. ..." / "1）...\n2）..." / "A. ...\nB. ..."）
  const lines = question
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  const lineItemRe = /^(?:(\d+|[A-Fa-f])\s*[.、)）]|[-•*])\s+(.+)$/
  const multiLinePrompt: string[] = []
  const multiLineOptions: ParsedAskUserOption[] = []
  let seenOption = false
  for (const line of lines) {
    const match = lineItemRe.exec(line)
    if (match) {
      seenOption = true
      const rawBody = match[2] ?? ""
      const label = cleanOptionText(rawBody)
      if (label && multiLineOptions.length < 6) {
        multiLineOptions.push({
          key: match[1] ? match[1].toUpperCase() : String(multiLineOptions.length + 1),
          label,
          isSubQuestion: looksLikeQuestion(rawBody),
        })
      }
    } else if (!seenOption) {
      multiLinePrompt.push(line)
    } else if (multiLineOptions.length > 0) {
      const last = multiLineOptions[multiLineOptions.length - 1]!
      last.label = cleanOptionText(`${last.label} ${line}`)
      last.isSubQuestion = looksLikeQuestion(last.label)
    }
  }

  if (multiLineOptions.length >= 2) {
    const hasSubQuestions = multiLineOptions.every((item) => item.isSubQuestion)
    return {
      prompt: multiLinePrompt.join("\n").trim(),
      options: multiLineOptions,
      interactiveChoices: !hasSubQuestions,
    }
  }

  // 3. 尝试解析行内编号列表（如 "请管理员拍板：1）...？2）...？" 或 "选哪项：1. 方案A；2. 方案B"）
  const inlineMarkerRe = /(?:^|[\s:：;；。？?])([1-6])\s*[)）.、]\s*/g
  const markers: Array<{ num: string; start: number; bodyStart: number }> = []
  for (const match of question.matchAll(inlineMarkerRe)) {
    const fullMatch = match[0]
    const num = match[1]
    const index = match.index ?? 0
    if (!num) continue
    const leadingLen = fullMatch.length - fullMatch.trimStart().length
    const markerStart =
      index + leadingLen + (/^[:：;；。？?]/.test(fullMatch.trimStart()) ? 1 : 0)
    markers.push({
      num,
      start: markerStart,
      bodyStart: index + fullMatch.length,
    })
  }

  // 仅当编号从 1 开始严格递增且至少 2 项时才切分，避免误切正文中的版本号/日期数字。
  if (markers.length >= 2 && markers[0]?.num === "1") {
    const sequential: typeof markers = []
    for (const marker of markers) {
      if (Number(marker.num) === sequential.length + 1) {
        sequential.push(marker)
      }
    }
    if (sequential.length >= 2) {
      const prompt = question.slice(0, sequential[0]!.start).trim()
      const inlineOptions: ParsedAskUserOption[] = sequential
        .map((marker, idx) => {
          const end = sequential[idx + 1]?.start ?? question.length
          const rawBody = question.slice(marker.bodyStart, end).trim()
          return {
            key: marker.num,
            label: cleanOptionText(rawBody),
            isSubQuestion: looksLikeQuestion(rawBody),
          }
        })
        .filter((item) => item.label.length > 0)

      if (inlineOptions.length >= 2) {
        const allQuestions = inlineOptions.every((item) => item.isSubQuestion)
        return {
          prompt,
          options: inlineOptions,
          interactiveChoices: !allQuestions,
        }
      }
    }
  }

  return { prompt: question, options: [], interactiveChoices: false }
}
