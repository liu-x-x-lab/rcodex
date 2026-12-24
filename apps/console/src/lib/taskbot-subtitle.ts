import type { TaskBot } from "./gateway-api"

function clean(value: string | undefined, isEnglish: boolean) {
  return (value ?? "")
    .replace(/```[\s\S]*?```/g, isEnglish ? " [code] " : " [代码] ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s*#+\s*/gm, "")
    .replace(/[*_`~>]/g, "")
    .replace(/\s+/g, " ").trim()
}

export function hasRunningAutomation(bot: TaskBot) {
  return bot.enabled && (bot.heartbeatState?.running === true ||
    (bot.scheduleSummary?.runningCount ?? 0) > 0 || (bot.stats?.runningScheduleCount ?? 0) > 0)
}

export function taskBotSubtitle(bot: TaskBot, isEnglish: boolean) {
  const stats = bot.stats ?? {}
  const pending = (text: string) => ({ text, tone: "text-warning font-medium" })
  if (bot.enabled) {
    const active = clean(bot.activeSummary, isEnglish)
    const approvals = stats.pendingApprovalCount ?? 0
    const inputs = stats.pendingInputCount ?? 0
    const confirms = stats.awaitingConfirmation ?? 0
    if (approvals) return pending(active || (approvals > 1
      ? isEnglish ? approvals + " approvals pending" : "等待审批（" + approvals + " 项）"
      : isEnglish ? "Awaiting approval" : "等待权限审批"))
    if (inputs) return pending(active || (isEnglish ? "Input needed (" + inputs + ")"
      : inputs > 1 ? "待回答（" + inputs + "）" : "等待你回答问题"))
    if (confirms) {
      const summary = clean(bot.pendingConfirmSummary, isEnglish)
      return pending(summary ? (isEnglish ? "Confirm: " : "待确认：") + summary
        : isEnglish ? "Awaiting confirmation" : confirms > 1 ? "有 " + confirms + " 项待你确认" : "待你确认，点击查看")
    }
    const chat = (stats.runningChatCount ?? 0) > 0
    const task = (stats.activeTasks ?? 0) > 0
    if (chat || task || hasRunningAutomation(bot)) {
      let text = active
      if (!text) {
        if (chat) text = isEnglish ? "Thinking & replying…" : "正在思考与回复…"
        else if (task) text = isEnglish ? "Working…" : "正在处理中…"
        else if (bot.heartbeatState?.running) text = isEnglish ? "Patrolling…" : "正在巡检…"
        else text = isEnglish ? "Running scheduled task…" : "正在执行定时任务…"
      }
      return { text, tone: "text-primary font-medium" }
    }
  }
  const preview = clean(bot.lastMessagePreview, isEnglish)
  const prefix = bot.lastMessageRole === "user" ? isEnglish ? "You: " : "你：" : ""
  return { text: preview ? prefix + preview : clean(bot.description, isEnglish), tone: "text-muted-foreground" }
}
