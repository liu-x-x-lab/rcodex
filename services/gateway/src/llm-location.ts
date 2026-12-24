import type { RemoteSession } from "./session.js";

export const operationLabels = new Map(Object.entries({
  turn_step: "模型步骤", subagent_step: "子任务步骤",
  turn: "对话回合", assistant_api: "直连对话", group_route: "协作群路由",
  memory_govern: "记忆自动治理", memory_dream: "记忆夜间整理", memory_distill: "记忆批量蒸馏",
  memory_curate: "会话记忆提炼", bot_curate: "智能体记忆提炼", daily_report: "智能体工作日报",
  model_benchmark: "模型测速",
  handoff: "会话交接摘要", computer_use: "电脑视觉操作", voucher_verify: "体验码验证",
  draft: "AI 草稿生成", plugin_llm: "插件模型调用",
}));

export function workspaceBase(path?: string) {
  const name = path?.trim().split(/[\\/]+/).filter(Boolean).at(-1);
  return name && !/^(?:[a-z]:|\.{1,2})$/i.test(name) ? name : undefined;
}

// 自动标题可能直接截取首条指令，只允许自定义名或独立于输入内容的标题。
export function controlledTitle(session: RemoteSession) {
  const name = session.displayName?.trim() || session.title?.trim();
  if (!name) return undefined;
  const plain = (s: string) => s.replace(/\s+/g, "").replace(/[.…]+$/, "");
  const title = plain(name.slice(0, 128));
  if ([session.prompt,session.latestPrompt].some(p => p && plain(p.slice(0, 256)).startsWith(title))) return undefined;
  return name;
}

export function sessionLocation(session: RemoteSession, action?: string) {
  const workspaceName = workspaceBase(session.workspacePath);
  const title = controlledTitle(session);
  return { workspaceName, locationDetail: [workspaceName,title,action].filter(Boolean).join(" · ") };
}
