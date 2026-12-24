import * as React from "react"

export const CONSOLE_SOUND_ENABLED_KEY = "rcodexConsoleSoundEnabled"
const MAX_SOUND_EVENT_KEYS = 300
// 与 ESP32 看板 audio.c（48 kHz 下 200 帧线性淡入淡出）保持一致，避免破音。
const SOUND_FADE_SECONDS = 200 / 48000

export type SoundKind = "start" | "complete" | "approval"

const PROFILES: Record<SoundKind, Array<{ frequency: number; offset: number; duration: number }>> = {
  start: [
    { frequency: 440, offset: 0, duration: 0.09 },
    { frequency: 660, offset: 0.09, duration: 0.09 },
    { frequency: 880, offset: 0.18, duration: 0.09 },
  ],
  complete: [{ frequency: 1200, offset: 0, duration: 0.05 }],
  approval: [
    { frequency: 880, offset: 0, duration: 0.08 },
    { frequency: 1100, offset: 0.12, duration: 0.08 },
  ],
}

let sharedAudioCtx: AudioContext | null = null
const seenSoundKeys = new Set<string>()

function readSoundEnabled(): boolean {
  try {
    return window.localStorage.getItem(CONSOLE_SOUND_ENABLED_KEY) === "true"
  } catch {
    return false
  }
}

function writeSoundEnabled(val: boolean): void {
  try {
    window.localStorage.setItem(CONSOLE_SOUND_ENABLED_KEY, val ? "true" : "false")
  } catch {
    // 存储不可用时忽略
  }
}

async function ensureAudioContext(): Promise<AudioContext> {
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctor) throw new Error("audio_not_supported")
  sharedAudioCtx ||= new Ctor()
  if (sharedAudioCtx.state === "suspended") {
    await sharedAudioCtx.resume()
  }
  return sharedAudioCtx
}

export async function playConsoleSound(kind: SoundKind): Promise<void> {
  const ctx = await ensureAudioContext()
  const now = ctx.currentTime
  const notes = PROFILES[kind]
  if (!notes) return
  for (const note of notes) {
    const start = now + note.offset
    const end = start + note.duration
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = "sine"
    osc.frequency.setValueAtTime(note.frequency, start)
    gain.gain.setValueAtTime(0, start)
    gain.gain.linearRampToValueAtTime(0.14, start + SOUND_FADE_SECONDS)
    gain.gain.setValueAtTime(0.14, end - SOUND_FADE_SECONDS)
    gain.gain.linearRampToValueAtTime(0, end)
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start(start)
    osc.stop(end)
  }
}

export function playSoundForWsEvent(
  raw: {
    key?: string
    type?: string
    sessionId?: string
    timestamp?: string
    requestId?: string
    payload?: Record<string, unknown>
  },
  enabled: boolean
): void {
  if (!enabled) return
  const type = typeof raw.type === "string" ? raw.type : ""
  const kind: SoundKind | "" =
    type === "session-started"
      ? "start"
      : type === "session-finished"
        ? "complete"
        : type === "approval-requested"
          ? "approval"
          : ""
  if (!kind) return

  const payload = (raw.payload || {}) as Record<string, unknown>
  const sessionId = String(raw.sessionId || payload.sessionId || "").trim()
  const entityId = String(
    raw.key ||
      (payload.approval as { id?: string } | undefined)?.id ||
      (payload.request as { id?: string } | undefined)?.id ||
      raw.requestId ||
      raw.timestamp ||
      ""
  ).trim()
  const key = raw.key?.trim() || (sessionId && entityId ? `${sessionId}:${type}:${entityId}` : "")
  if (key) {
    if (seenSoundKeys.has(key)) return
    seenSoundKeys.add(key)
    while (seenSoundKeys.size > MAX_SOUND_EVENT_KEYS) {
      const oldest = seenSoundKeys.values().next().value
      if (!oldest) break
      seenSoundKeys.delete(oldest)
    }
  }
  playConsoleSound(kind).catch(() => {})
}

export function useConsoleSound() {
  const [enabled, setEnabledState] = React.useState<boolean>(readSoundEnabled)

  const toggle = React.useCallback(async () => {
    const next = !enabled
    setEnabledState(next)
    writeSoundEnabled(next)
    if (next) {
      try {
        await playConsoleSound("complete")
      } catch {
        // 浏览器策略限制时仍保留开启状态
      }
    }
    return next
  }, [enabled])

  return { enabled, toggle }
}
