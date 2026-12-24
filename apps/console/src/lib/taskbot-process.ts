// 只消费公开的过程投影，不在客户端解析原始会话事件。
export type ProcessItem =
  | {
      itemId: string
      kind: "text"
      phase: "commentary" | "final_answer" | "unknown"
      text: string
      at?: string
    }
  | {
      itemId: string
      kind: "command" | "tool" | "file"
      title: string
      status: string
      at?: string
      detail?: string
    }

const SINGLE_WORD_TOOL_RE = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/
const TOOL_PREFIX_RE =
  /^([A-Za-z][A-Za-z0-9_.-]{0,63}(?::[A-Za-z0-9_.-]+)?)(?::\s+|\s+)([\s\S]+)$/

/** 将执行步骤标题拆分为「原样工具名」与「首行参数/路径摘要」，工具名不做汉化转译。 */
export function splitProcessStepTitle(title: string): {
  toolName: string
  summary: string
  firstLine: string
} {
  const firstLine = title.split(/\r?\n/)[0]?.trim() ?? ""
  if (!firstLine) {
    return { toolName: "", summary: "", firstLine: "" }
  }
  const match = firstLine.match(TOOL_PREFIX_RE)
  if (match) {
    return {
      toolName: match[1]!,
      summary: match[2]!.trim(),
      firstLine,
    }
  }
  if (SINGLE_WORD_TOOL_RE.test(firstLine)) {
    return { toolName: firstLine, summary: "", firstLine }
  }
  return { toolName: "", summary: firstLine, firstLine }
}

/** 判断行是否存在除单行截断外的固有展开内容（额外 detail 或换行）。 */
export function hasProcessRowIntrinsicOverflow(row: ProcessItem): boolean {
  if (row.kind === "text") {
    return /\r?\n/.test(row.text)
  }
  return Boolean(row.detail?.trim()) || /\r?\n/.test(row.title)
}

export interface ProcessPage {
  turnId: string
  events: (ProcessItem & { seq: number; op?: "append" | "replace" })[]
  nextCursor: number
  hasMore: boolean
}

type ReadPage = (
  turnId: string,
  after: number,
  signal: AbortSignal
) => Promise<ProcessPage>

export function publicRows(rows: ProcessItem[], answer?: string) {
  if (!answer?.trim()) return rows
  // 仅去掉与正式回复相同的末段，保留先前同文的公开说明。
  const last = rows.findLastIndex((row) => row.kind === "text")
  const row = rows[last]
  if (
    row?.kind !== "text" ||
    row.phase === "commentary" ||
    row.text.trim() !== answer.trim()
  )
    return rows
  return rows.filter((_, i) => i !== last)
}

export class TaskBotProcess {
  private cursor = 0
  private items = new Map<string, ProcessItem>()
  private listeners = new Set<() => void>()
  private busy = false
  private again = false
  private snapshot = { rows: [] as ProcessItem[], failed: false, loaded: false }
  private read: ReadPage
  private turnId: string
  private signal: AbortSignal

  constructor(turnId: string, read: ReadPage, signal: AbortSignal) {
    this.turnId = turnId
    this.read = read
    this.signal = signal
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  getSnapshot = () => this.snapshot

  private publish(failed: boolean) {
    this.snapshot = { rows: [...this.items.values()], failed, loaded: !failed }
    this.listeners.forEach((notify) => notify())
  }

  // 同轮串行追赶。终答可能在最后一次 GET 尚未返回时到达，需再读一次。
  refresh = async () => {
    if (this.busy) {
      this.again = true
      return
    }
    this.busy = true
    try {
      do {
        this.again = false
        const page = await this.read(this.turnId, this.cursor, this.signal)
        if (this.signal.aborted) return
        if (page.turnId !== this.turnId || !Array.isArray(page.events))
          throw Error()
        let seq = this.cursor
        const updates = new Map<string, ProcessItem>()
        for (const event of page.events) {
          if (event.seq <= seq) continue
          if (event.seq !== seq + 1 || !event.itemId) throw Error()
          seq = event.seq
          const prev = updates.get(event.itemId) ?? this.items.get(event.itemId)
          const firstAt = prev?.at ?? event.at
          if (event.kind === "text") {
            const prefix =
              event.op === "append" && prev?.kind === "text" ? prev.text : ""
            updates.set(event.itemId, {
              ...event,
              text: prefix + event.text,
              ...(firstAt ? { at: firstAt } : {}),
            })
          } else if (["command", "tool", "file"].includes(event.kind)) {
            const detail =
              event.detail?.trim()
                ? event.detail
                : prev && prev.kind !== "text" && prev.detail
                  ? prev.detail
                  : undefined
            updates.set(event.itemId, {
              ...event,
              ...(firstAt ? { at: firstAt } : {}),
              ...(detail ? { detail } : {}),
            })
          }
        }
        if (page.nextCursor !== seq || (page.hasMore && seq === this.cursor))
          throw Error()
        updates.forEach((row, id) => this.items.set(id, row))
        this.cursor = seq
        if (updates.size || !this.snapshot.loaded) this.publish(false)
        this.again ||= page.hasMore
      } while (this.again && !this.signal.aborted)
    } catch {
      if (!this.signal.aborted) this.publish(true)
    } finally {
      this.busy = false
    }
  }
}

const MAX_OPEN_TURN_ENTRIES = 200

// 同一智能体的历史与实时展示共用游标，避免终答落地时从头播放。
export class TaskBotProcessBook {
  private turns = new Map<string, TaskBotProcess>()
  private openTurns = new Map<string, boolean>()
  private controller = new AbortController()
  private read: ReadPage
  private running = 0
  private waiting: (() => void)[] = []
  constructor(read: ReadPage) {
    this.read = read
  }
  private limited: ReadPage = async (id, after, signal) => {
    if (this.running >= 3)
      await new Promise<void>((resolve) => this.waiting.push(resolve))
    else this.running++
    try {
      signal.throwIfAborted()
      return await this.read(id, after, signal)
    } finally {
      const next = this.waiting.shift()
      if (next) next()
      else this.running--
    }
  }
  isTurnOpen(id: string): boolean {
    return this.openTurns.get(id) === true
  }
  setTurnOpen(id: string, open: boolean): void {
    if (!id) return
    if (this.openTurns.has(id)) {
      this.openTurns.delete(id)
    } else if (this.openTurns.size >= MAX_OPEN_TURN_ENTRIES) {
      const oldest = this.openTurns.keys().next().value
      if (oldest !== undefined) this.openTurns.delete(oldest)
    }
    this.openTurns.set(id, open)
  }
  turn(id: string) {
    let turn = this.turns.get(id)
    if (!turn) {
      turn = new TaskBotProcess(id, this.limited, this.controller.signal)
      this.turns.set(id, turn)
    }
    return turn
  }
  reset() {
    this.controller.abort()
    this.controller = new AbortController()
    this.turns.clear()
    this.openTurns.clear()
  }
}
