import { useCallback, useEffect, useRef, useState } from "react"
import { leaderboardApi } from "@/lib/leaderboard-api"
import {
  notifyLeaderboardChange,
  onLeaderboardChange,
} from "@/lib/leaderboard-profile"
import type { ReportPatch, UsageReport } from "@/lib/leaderboard-settings"
import { getActiveRemoteNode } from "@/lib/remote-node-selection"

// 本机开关先独立可用。榜单超时不能阻塞停发，也不能用迟到的公开状态覆盖停发结果。
export function useTelemetrySettings() {
  const [report, setReport] = useState<UsageReport>()
  const [listed, setListed] = useState<boolean>()
  const [checking, setChecking] = useState(true)
  const [failed, setFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const read = useRef<AbortController | null>(null)
  const busy = useRef(false)
  const refresh = useCallback(async (confirmed?: UsageReport) => {
    read.current?.abort()
    const controller = new AbortController()
    read.current = controller
    const { signal } = controller
    setFailed(false)
    setChecking(true)
    try {
      const local = confirmed ?? (await leaderboardApi.report(signal))
      if (signal.aborted) return
      setReport(local)
      if (!local.enabled || local.lockedByEnv) {
        setListed(false)
        return
      }
      const board = await leaderboardApi.board("today", 1, signal)
      if (!signal.aborted) setListed(!!board.me?.publicOptIn)
    } catch {
      if (!signal.aborted) setFailed(true)
    } finally {
      if (!signal.aborted) setChecking(false)
    }
  }, [])
  useEffect(() => {
    void refresh()
    const focus = () => {
      if (!busy.current) void refresh()
    }
    const unsubscribe = onLeaderboardChange(focus)
    window.addEventListener("focus", focus)
    return () => {
      unsubscribe()
      read.current?.abort()
      read.current = null
      window.removeEventListener("focus", focus)
    }
  }, [refresh])
  async function save(patch: ReportPatch | null) {
    if (!report || report.lockedByEnv || busy.current) return
    busy.current = true
    // 保存中的回执优先于后台读取，避免旧频率或上榜状态回跳。
    read.current?.abort()
    setSaving(true)
    setError("")
    const signal = getActiveRemoteNode().signal
    try {
      if (patch) {
        const next = await leaderboardApi.setReport(patch)
        if (signal.aborted) return
        setReport(next)
        if (patch.enabled !== undefined || checking) {
          if (next.enabled && read.current) void refresh(next)
          else {
            setFailed(false)
            setListed(false)
            setChecking(false)
          }
        }
      } else {
        await leaderboardApi.profile({ publicOptIn: false })
        if (signal.aborted) return
        setListed(false)
      }
      notifyLeaderboardChange()
    } catch {
      if (!signal.aborted && read.current) {
        setError("设置未保存，请重试")
        void refresh()
      }
    } finally {
      busy.current = false
      setSaving(false)
    }
  }
  return {
    report,
    listed,
    failed,
    checking,
    error,
    saving,
    save,
    refresh,
    joined: () => {
      setListed(true)
      setError("")
    },
  }
}
