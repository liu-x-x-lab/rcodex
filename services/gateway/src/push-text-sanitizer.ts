// 先脱敏再截断，避免把凭据截成能通过 Relay 校验的短前缀。
const sensitive = /(?:https?|ftp|javascript|data):\/\/\S*|www\.\S*|bearer\s+\S+|(?:password|token|secret|api[_-]?key|密码|密钥)\s*[:=：]\s*\S+|sk-[a-z0-9_-]{8,}|gh[pousr]_[a-z0-9]{8,}|eyJ[a-z0-9_-]{10,}\.\S*|[a-z0-9_-]{24,}/gi;
const unsafe = /[^\p{L}\p{N} ，。！？、：；·…（）()\[\]\/,:+.#_%~—–-]/gu;
export function pushText(raw: string | undefined, max: number, fallback = "…"): string {
  if (!raw || raw.length > 8192) return fallback;
  const value = raw.replace(/\s+/gu, " ").replace(sensitive, "…")
    .replace(/(^|[^\p{L}\p{N}])(?:[A-Za-z]:)?[\\/](?:[^\s/\\，。；]+[\\/])+([^\s/\\，。；]*)/gu,
      (_, prefix, name) => prefix + (name || "…"))
    .replace(unsafe, " ").replace(/ +/g, " ").trim().replace(sensitive, "…");
  // 过滤符号可能重新拼出受限路径，最后再校验一次。
  if (/(?:^|\s)\/(?:private|Users|data|home|etc|root|var|tmp)\//i.test(value)) return fallback;
  const chars = [...value];
  return chars.length > max ? chars.slice(0, max - 1).join("") + "…" : value || fallback;
}

export interface PushDetail {
  title?: string;
  groupName?: string;
  spaceName?: string;
  activeWorkers?: number;
  pendingCount?: number;
  stepCurrent?: number;
  stepTotal?: number;
  memberName?: string;
  stepSummary?: string;
  question?: string;
  optionCount?: number;
  approval?: string;
}

export function approvalCategory(approval: { requestMethod?: string; command?: string }) {
  if (/file|patch|edit/i.test(approval.requestMethod ?? "")) return "修改文件";
  if (approval.command || /command|shell|exec/i.test(approval.requestMethod ?? "")) return "执行终端命令";
  return "调用工具";
}

export function outputPhase(event?: string, command?: unknown) {
  if (event?.startsWith("item/reasoning/")) return "思考规划";
  if (/fileChange|applyPatch/i.test(event ?? "")) return "修改文件";
  if (/commandExecution/i.test(event ?? "")) {
    return typeof command === "string" && /\b(?:test|pytest|vitest|jest|go test)\b/i.test(command) ? "运行测试" : "执行命令";
  }
  return event === "item/agentMessage/delta" ? "生成回复" : "任务进行中";
}

export function pushContent(status: string, detail: PushDetail, plan?: { completed: number; total: number; currentStep: string }, duration?: number) {
  const category = detail.approval || "调用工具";
  const question = pushText(detail.question?.split(/[。！？；?!\r\n]/u)[0], 100, "有新的方案选项待确认");
  const elapsed = duration === undefined ? "" : "耗时 " +
    (duration >= 60 ? Math.floor(duration / 60) + "m" : "") + duration % 60 + "s";
  const stats = [plan ? "共 " + plan.total + " 步" : "", elapsed].filter(Boolean).join(" · ");
  switch (status) {
    case "waiting_approval":
      return { suffix: "需要审批", body: "申请执行：" + category + "，点击处理", step: (detail.pendingCount ? detail.pendingCount + "项待审 · " : "申请：") + category };
    case "waiting_decision":
      return { suffix: "等待拍板", body: question + (detail.optionCount ? "（共 " + detail.optionCount + " 个选项）" : ""), step: (detail.memberName ? pushText(detail.memberName, 20) + "：" : "") + question };
    case "completed":
      return { suffix: "已完成", body: "已完成" + (stats ? "（" + stats + "）" : "") + "，点击查看", step: stats };
    case "failed":
      return { suffix: "执行中断", body: "执行异常，点击查看详情", step: "任务中断，轻点查看" };
    default:
      return { suffix: "", body: "", step: plan ? plan.completed + "/" + plan.total +
        (plan.currentStep ? " · " + plan.currentStep : "") : detail.stepSummary };
  }
}
