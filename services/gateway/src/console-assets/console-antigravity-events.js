import { structuredEventFields } from "./console-agent-tool-detail.js?v=app-event-policy-20261021-process-tones-20261030";

// Antigravity ACP 的 item.title 是完整操作描述（可能含超长查询词），左侧胶囊只显示短类别名。
const TOOL_LABELS = {
  shell: "命令",
  read: "读取",
  edit: "编辑",
  write: "写入",
  search: "搜索",
  fetch: "抓取",
  "file-change": "文件变更",
  subagent: "子代理",
};

function antigravityToolLabel(item, fields) {
  return TOOL_LABELS[fields.toolType] || (item.type === "commandExecution" ? "命令" : "工具");
}

export function antigravityEventView(message, payload) {
  const data = payload.jsonPayload || {};
  const common = { sessionId: message.sessionId || payload.sessionId || "", timestamp: message.timestamp, turnId: data.turnId };
  const isAcpProtocol = data.sourceProtocol === "acp"
    || ["antigravity", "deveco-code"].includes(data.sourceProvider);
  const isAcpNotice = payload.eventType === "antigravity/notice"
    || payload.eventType === "deveco-code/notice"
    || (isAcpProtocol && typeof payload.eventType === "string" && payload.eventType.endsWith("/notice"));
  if (isAcpNotice) {
    const isFocus = data.noticeKind === "focus";
    const text = String(data.message || "").trim();
    if (!text) return null;
    const providerPrefix = String(payload.eventType || "acp/notice").replace(/\/notice$/, "") || "acp";
    return {
      ...common,
      id: isFocus
        ? `${providerPrefix}-focus-${message.timestamp}-${text.slice(0, 24)}`
        : `${providerPrefix}-notice-${message.timestamp}`,
      kind: "event",
      eventType: isFocus ? "focus" : "notice",
      label: isFocus ? "进度" : "提示",
      text,
    };
  }
  const item = data.item || {};
  // 所有 ACP 协议 Agent（含既有 Antigravity / DevEco Code 与后续新接入 ACP Provider）共用同一工具事件渲染逻辑。
  if (!isAcpProtocol
    || !["item/started", "item/updated", "item/completed"].includes(payload.eventType)
    || !["commandExecution", "dynamicToolCall"].includes(item.type) || !item.id) return null;
  const fields = structuredEventFields(item);
  const label = antigravityToolLabel(item, fields);
  const title = typeof item.title === "string" ? item.title.trim() : "";
  const command = typeof item.command === "string" ? item.command.trim() : "";
  // 标题退化为默认“工具”时优先展示命令，避免摘要信息空洞。
  const subject = title && title !== "工具" ? title : (command || title || label);
  const status = { pending: "等待执行", inProgress: "执行中", completed: "已完成", failed: "执行失败", cancelled: "已取消" }[item.status];
  const details = Array.isArray(item.details) ? item.details.flatMap((detail) => [
    { title: detail.title, body: detail.body, format: detail.format, agentContent: detail.content },
    ...(detail.truncated ? [{ title: "提示", body: detail.content
      ? "输出预览已截断，可加载完整内容" : "输出预览已截断，完整内容未保留" }] : []),
  ]) : item.output ? [{ title: "输出", body: item.output }] : [];
  if (Number.isInteger(item.exitCode)) details.push({ title: "退出码", body: String(item.exitCode) });
  return { ...common, ...fields,
    id: `acp-tool-${item.id}`, itemId: item.id, callId: item.id, eventType: "tool-call", antigravityTool: true,
    kind: "event", label, text: [subject, status].filter(Boolean).join(" · "), details };
}
