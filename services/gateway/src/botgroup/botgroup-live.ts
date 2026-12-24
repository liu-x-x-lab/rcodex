import type { ApprovalRequest } from "../approval.js";
import type { InputRequest } from "../input-request.js";
import type { TimelineItem } from "../agent-runtime-event.js";
import type { ServerMessage } from "../protocol.js";
import { isPlanToolName, toPlanSnapshot } from "../session/session-plan-snapshot.js";
import type { TaskBotLiveStep } from "../taskbot-types.js";
import type { BotGroupLiveMemberActivity } from "./botgroup-types.js";

const MAX_LIVE_STEPS = 12;
const MAX_LIVE_LABEL_CHARS = 96;
const MAX_LIVE_PREVIEW_CHARS = 720;
const MAX_PREVIEW_BUFFER = 4096;
const previewBuffers = new WeakMap<BotGroupLiveMemberActivity, string>();
const MAX_LIVE_REASONING_CHARS = 240;

/** 生成对用户友好的中文初始提示，避免暴露内部英文状态名。 */
export function buildInitialLiveLabel(stage: "chat" = "chat", _title?: string): string {
  if (stage === "chat") return "正在思考回复…";
  return "正在处理中…";
}

function truncateText(raw: string, maxChars: number): string {
  const cleaned = raw.trim().replace(/\s+/g, " ");
  const chars = [...cleaned];
  if (chars.length <= maxChars) return cleaned;
  return `${chars.slice(0, maxChars - 1).join("")}…`;
}

function truncateTail(raw: string, maxChars: number): string {
  const cleaned = raw.trim().replace(/\s+/g, " ");
  const chars = [...cleaned];
  if (chars.length <= maxChars) return cleaned;
  return `…${chars.slice(-(maxChars - 1)).join("")}`;
}

const actionFence = "```botgroup-action";

// 截尾前消去动作正文，未闭合时保留起始标记和跨帧的结束反引号。
// 即使 JSON 超过缓冲上限，也不会因起始围栏被挤出而露出后续参数。
function compactActions(raw: string): string {
  return raw.replace(/```[ \t]*botgroup-action[\s\S]*?(?:```|$)/gi, block =>
    block.endsWith("```") ? "\n" : actionFence + (block.match(/`{1,2}$/)?.[0] ?? ""));
}

function hasOpenFence(text: string) {
  return (text.match(/```/g)?.length ?? 0) % 2 === 1;
}

export function sanitizeLivePreview(raw: string, maxChars = MAX_LIVE_PREVIEW_CHARS): string | undefined {
  let text = compactActions(raw).replace(/```botgroup-action`{0,2}$/i, "")
    .replace(/\r\n?/g, "\n").replace(/(?<![ \t])[ \t]+$/gm, "")
    .replace(/^[ \t]*\[PASS\]$/gim, "").replace(/\n{3,}/g, "\n\n").trim();
  // 末帧可能只收到动作块语言名的一部分；普通代码的闭合围栏仍保留。
  const partial = /```[ \t]*([a-z-]*)$/i.exec(text);
  if (partial && "botgroup-action".startsWith(partial[1]!.toLowerCase())) {
    const before = text.slice(0, partial.index).trimEnd();
    if (partial[1] || !hasOpenFence(before)) text = before;
  } else {
    text = text.replace(/(?:^|\n)[ \t]*`{1,2}$/, "").trimEnd();
  }
  const chars = [...text];
  const open = hasOpenFence(text);
  const limit = open ? maxChars - 4 : maxChars;
  if (chars.length > limit) {
    // 优先保留完整段落、行、句，避免为最后一个短句丢掉大部分上下文。
    let tail = chars.slice(1 - limit).join("");
    const head = tail.slice(0, Math.floor(maxChars / 3));
    const boundary = /\n\n/.exec(head) ?? /\n/.exec(head) ?? /[。！？!?]|\.\s/.exec(head);
    if (boundary) tail = tail.slice(boundary.index + boundary[0].length);
    // 如果开头落在代码块内部，移除孤立的闭合围栏，避免后文被当作代码。
    if (hasOpenFence(tail) !== open) tail = tail.replace("```", "");
    text = "…" + tail.trimStart();
  }
  if (hasOpenFence(text)) text += "\n```";
  return /[\p{L}\p{N}\p{S}]/u.test(text) ? text : undefined;
}

function updatePreview(activity: BotGroupLiveMemberActivity, value: string, append = false) {
  const previous = append ? previewBuffers.get(activity) ?? "" : "";
  const merged = compactActions(previous + value);
  // 拷贝越界尾段，避免 V8 的切片长期引用整个历史字符串。
  const raw = merged.length <= MAX_PREVIEW_BUFFER ? merged
    : [...merged.slice(-MAX_PREVIEW_BUFFER)].join("");
  previewBuffers.set(activity, raw);
  const preview = sanitizeLivePreview(raw);
  if (preview) activity.preview = preview;
  else delete activity.preview;
}

/** 清理 bash 包装外壳与冗长相对/绝对路径，输出清晰可读的工具步骤标题。 */
function formatReadableCommand(raw: string): string {
  let text = raw.trim().replace(/\s+/g, " ");
  text = text.replace(/^\/bin\/(?:ba|z)?sh\s+-[a-z]*c\s+/i, "");
  if (
    (text.startsWith("'") && text.endsWith("'"))
    || (text.startsWith("\"") && text.endsWith("\""))
  ) {
    text = text.slice(1, -1).trim();
  }
  return truncateText(text || "执行终端命令", 76);
}

function formatReadablePath(rawPath: string): string {
  const cleaned = rawPath.trim().replace(/^file:\/\//i, "").replace(/^(?:\.\.\/)+/, "");
  const parts = cleaned.split("/").filter(Boolean);
  if (parts.length <= 3) return truncateText(cleaned || "project-file", 72);
  return truncateText(`…/${parts.slice(-3).join("/")}`, 72);
}

function formatToolStepText(
  toolName: string | undefined,
  target: string | undefined,
  fallbackTool: string,
): string {
  const cleanTool = toolName?.trim();
  const cleanTarget = target?.trim();
  const name = cleanTool || fallbackTool;
  if (!cleanTarget || cleanTarget.toLowerCase() === name.toLowerCase()) {
    return truncateText(name, 80);
  }
  const lowerTarget = cleanTarget.toLowerCase();
  const lowerName = name.toLowerCase();
  if (lowerTarget.startsWith(`${lowerName} `) || lowerTarget.startsWith(`${lowerName}:`)) {
    return truncateText(cleanTarget, 80);
  }
  return truncateText(`${name} ${cleanTarget}`, 80);
}

function upsertLiveStep(
  activity: BotGroupLiveMemberActivity,
  key: string,
  kind: TaskBotLiveStep["kind"],
  title: string,
  status: TaskBotLiveStep["status"],
): void {
  const steps: TaskBotLiveStep[] = [...(activity.steps ?? [])];
  const existingIdx = steps.findIndex((s) => s.id === key);
  const nextStep: TaskBotLiveStep = {
    id: key,
    kind,
    title: truncateText(title, 80),
    status,
  };
  if (existingIdx >= 0) {
    steps[existingIdx] = nextStep;
  } else {
    steps.push(nextStep);
  }
  activity.steps = steps.slice(-MAX_LIVE_STEPS);
}

/** 统一解析 Gateway 的底层审批事件（同时兼容短横线正式协议与旧测试下划线格式）。 */
export function extractApprovalEventFromServerMessage(message: ServerMessage):
  | { kind: "requested"; sessionId: string; approval: ApprovalRequest }
  | { kind: "resolved"; sessionId: string }
  | undefined {
  const rec = message as unknown as Record<string, unknown>;
  const payload = rec.payload && typeof rec.payload === "object"
    ? (rec.payload as Record<string, unknown>)
    : undefined;
  const sessionId = typeof rec.sessionId === "string"
    ? rec.sessionId
    : typeof payload?.sessionId === "string"
      ? payload.sessionId
      : undefined;
  if (!sessionId) return undefined;

  if (rec.type === "approval-requested" || rec.type === "approval_requested") {
    const approval = (payload?.approval ?? rec.approval) as ApprovalRequest | undefined;
    if (approval && typeof approval === "object") {
      return { kind: "requested", sessionId, approval };
    }
  }
  if (rec.type === "approval-resolved" || rec.type === "approval_resolved") {
    return { kind: "resolved", sessionId };
  }
  return undefined;
}

/** 统一解析 Gateway 的运行时问答事件（input-requested / input-resolved），对称审批事件提取。 */
export function extractInputEventFromServerMessage(message: ServerMessage):
  | { kind: "requested"; sessionId: string; request: InputRequest }
  | { kind: "resolved"; sessionId: string; request: InputRequest }
  | undefined {
  const rec = message as unknown as Record<string, unknown>;
  const payload = rec.payload && typeof rec.payload === "object"
    ? (rec.payload as Record<string, unknown>)
    : undefined;
  const sessionId = typeof rec.sessionId === "string"
    ? rec.sessionId
    : typeof payload?.sessionId === "string"
      ? payload.sessionId
      : undefined;
  if (!sessionId) return undefined;

  if (rec.type === "input-requested" || rec.type === "input-resolved") {
    const request = (payload?.request ?? rec.request) as InputRequest | undefined;
    if (request && typeof request === "object" && typeof request.id === "string") {
      return {
        kind: rec.type === "input-requested" ? "requested" : "resolved",
        sessionId,
        request,
      };
    }
  }
  return undefined;
}

/** 解析单个 session-timeline TimelineItem 并增量投影到群成员实时状态。 */
function applyTimelineItem(activity: BotGroupLiveMemberActivity, item: TimelineItem): boolean {
  if (item.kind === "assistant-message") {
    if (typeof item.text === "string") {
      updatePreview(activity, item.text);
      if (item.status === "streaming") {
        activity.label = "正在输出分析内容…";
      }
      return true;
    }
    return false;
  }

  if (item.kind === "reasoning") {
    if (item.text?.trim()) {
      activity.reasoning = truncateTail(item.text, MAX_LIVE_REASONING_CHARS);
    }
    activity.label = "正在深入推理分析…";
    return true;
  }

  if (item.kind === "tool-call") {
    if (isPlanToolName(item.name)) return false;
    const stepStatus: TaskBotLiveStep["status"] = item.status === "completed"
      ? "completed"
      : item.status === "failed" || item.status === "cancelled"
        ? "failed"
        : "running";
    const detail = item.detail;
    let kind: TaskBotLiveStep["kind"] = "tool";
    let stepTitle = item.name?.trim() || "Tool";
    let label = stepTitle;

    switch (detail.type) {
      case "shell": {
        kind = "command";
        const cmd = detail.command ? formatReadableCommand(detail.command) : "";
        stepTitle = cmd ? formatToolStepText(item.name, cmd, "Shell") : (item.name?.trim() || "Shell");
        label = stepTitle;
        break;
      }
      case "read": {
        kind = "tool";
        const target = detail.path ? formatReadablePath(detail.path) : undefined;
        stepTitle = formatToolStepText(item.name, target, "Read");
        label = stepTitle;
        break;
      }
      case "write":
      case "edit": {
        kind = "file";
        const target = detail.path ? formatReadablePath(detail.path) : undefined;
        stepTitle = formatToolStepText(item.name, target, detail.type === "write" ? "Write" : "Edit");
        label = stepTitle;
        break;
      }
      case "search": {
        kind = "tool";
        const query = detail.query || detail.path ? truncateText(detail.query || detail.path || "", 64) : undefined;
        stepTitle = formatToolStepText(item.name, query, "Search");
        label = stepTitle;
        break;
      }
      case "file-change": {
        kind = "file";
        const first = detail.changes?.[0]?.path;
        const target = first ? formatReadablePath(first) : undefined;
        const suffix = target && (detail.changes?.length ?? 0) > 1 ? ` (+${detail.changes!.length - 1})` : "";
        stepTitle = formatToolStepText(item.name, target ? `${target}${suffix}` : undefined, "Edit");
        label = stepTitle;
        break;
      }
      case "fetch": {
        kind = "tool";
        const url = detail.url ? truncateText(detail.url, 64) : undefined;
        stepTitle = formatToolStepText(item.name, url, "Fetch");
        label = stepTitle;
        break;
      }
      case "subagent": {
        kind = "tool";
        const task = detail.task || detail.agentType ? truncateText(detail.task || detail.agentType || "", 64) : undefined;
        stepTitle = formatToolStepText(item.name, task, "Agent");
        label = stepTitle;
        break;
      }
      default: {
        stepTitle = truncateText(item.name?.trim() || "Tool", 72);
        label = stepTitle;
        break;
      }
    }

    upsertLiveStep(activity, item.callId || item.itemId || `tc:${stepTitle}`, kind, stepTitle, stepStatus);
    activity.label = truncateText(label, MAX_LIVE_LABEL_CHARS);
    return true;
  }

  return false;
}

/**
 * 将 Gateway 实时 ServerMessage 增量投影到群成员实时状态（O(1) 原地更新，避免扫描历史事件）。
 * 返回 true 表示有可见状态变化，需要节流推送给订阅者。
 */
export function applyServerMessageToLiveActivity(
  activity: BotGroupLiveMemberActivity,
  message: ServerMessage,
  nowIso: string,
): boolean {
  const rec = message as unknown as Record<string, unknown>;

  // 1. 兼容旧测试下划线格式 session_event
  if (rec.type === "session_event" && rec.event && typeof rec.event === "object") {
    const ev = rec.event as Record<string, unknown>;
    if (typeof ev.text === "string") {
      updatePreview(activity, ev.text);
      activity.updatedAt = nowIso;
      return true;
    }
    if (typeof ev.title === "string" && ev.title.trim()) {
      const title = truncateText(ev.title, 80);
      upsertLiveStep(activity, `legacy:${title}`, "tool", title, "running");
      activity.label = truncateText(title, MAX_LIVE_LABEL_CHARS);
      activity.updatedAt = nowIso;
      return true;
    }
    return false;
  }

  // 2. 标准 session-plan-updated（O(1) 覆盖/清空成员当前计划）
  if (message.type === "session-plan-updated") {
    const snapshot = toPlanSnapshot(message.payload, message.timestamp || nowIso);
    if (snapshot) {
      activity.plan = snapshot;
      activity.updatedAt = nowIso;
      return true;
    }
    if (activity.plan !== undefined) {
      delete activity.plan;
      activity.updatedAt = nowIso;
      return true;
    }
    return false;
  }

  // 3. 标准 session-timeline（Antigravity / Claude / Codex 统一时间线项）
  if (message.type === "session-timeline" && Array.isArray(message.payload?.items)) {
    let changed = false;
    for (const item of message.payload.items) {
      if (applyTimelineItem(activity, item)) {
        changed = true;
      }
    }
    if (changed) activity.updatedAt = nowIso;
    return changed;
  }

  // 3. 标准 session-output（Codex / Claude / Antigravity JSONL 流事件）
  if (message.type === "session-output" && message.payload) {
    const { eventType, jsonPayload, chunk } = message.payload;
    if (
      (eventType === "antigravity/notice" || eventType === "deveco-code/notice")
      && jsonPayload
      && typeof jsonPayload.message === "string"
      && jsonPayload.message.trim()
    ) {
      const noticeText = truncateText(jsonPayload.message, MAX_LIVE_LABEL_CHARS);
      if (jsonPayload.kind === "focus" || jsonPayload.kind === "progress") {
        upsertLiveStep(activity, `notice:${noticeText.slice(0, 32)}`, "tool", noticeText, "running");
      }
      activity.label = noticeText;
      activity.updatedAt = nowIso;
      return true;
    }

    if (eventType === "item/agentMessage/delta") {
      const delta = typeof jsonPayload?.delta === "string"
        ? jsonPayload.delta
        : typeof chunk === "string"
          ? chunk
          : "";
      if (!delta) return false;
      updatePreview(activity, delta, true);
      activity.label = "正在撰写回复内容…";
      activity.updatedAt = nowIso;
      return true;
    }

    if (eventType === "item/reasoning/textDelta" || eventType === "item/reasoning/summaryTextDelta") {
      const delta = typeof jsonPayload?.delta === "string"
        ? jsonPayload.delta
        : typeof chunk === "string"
          ? chunk
          : "";
      if (!delta) return false;
      const merged = `${activity.reasoning ?? ""}${delta}`;
      activity.reasoning = truncateTail(merged, MAX_LIVE_REASONING_CHARS);
      activity.label = "正在深入推理分析…";
      activity.updatedAt = nowIso;
      return true;
    }

    if (eventType === "item/reasoning/completed") {
      const text = typeof jsonPayload?.text === "string" ? jsonPayload.text.trim() : "";
      if (text) {
        activity.reasoning = truncateTail(text, MAX_LIVE_REASONING_CHARS);
      }
      activity.label = "推理完成，准备下一步…";
      activity.updatedAt = nowIso;
      return true;
    }

    if (eventType === "item/started" || eventType === "item/updated" || eventType === "item/completed") {
      const item = jsonPayload?.item;
      if (!item || typeof item !== "object" || Array.isArray(item)) return false;
      const record = item as Record<string, unknown>;
      const itemType = typeof record.type === "string" ? record.type : "";
      const rawStatus = typeof record.status === "string" ? record.status : "";
      const stepStatus: TaskBotLiveStep["status"] = eventType === "item/completed" || rawStatus === "completed"
        ? "completed"
        : rawStatus === "failed" || rawStatus === "declined" || rawStatus === "error"
          ? "failed"
          : "running";

      if (itemType === "agentMessage" && typeof record.text === "string") {
        updatePreview(activity, record.text);
        activity.label = eventType === "item/completed" ? "正在收尾整理回复…" : "正在撰写回复内容…";
        activity.updatedAt = nowIso;
        return true;
      }

      if (itemType === "reasoning") {
        if (typeof record.text === "string" && record.text.trim()) {
          activity.reasoning = truncateTail(record.text, MAX_LIVE_REASONING_CHARS);
        }
        activity.label = "正在深入推理分析…";
        activity.updatedAt = nowIso;
        return true;
      }

      const itemId = typeof record.id === "string" && record.id.trim() ? record.id.trim() : "";
      if (itemType === "commandExecution") {
        const rawCmd = Array.isArray(record.command)
          ? record.command.map((v) => String(v)).join(" ")
          : typeof record.command === "string" && record.command.trim()
            ? record.command
            : typeof record.title === "string"
              ? record.title
              : "";
        const title = formatReadableCommand(rawCmd);
        upsertLiveStep(activity, itemId || `cmd:${title}`, "command", title, stepStatus);
        activity.label = truncateText(`执行命令：${title}`, MAX_LIVE_LABEL_CHARS);
        activity.updatedAt = nowIso;
        return true;
      }

      if (itemType === "fileChange") {
        const toolName =
          typeof record.tool === "string" && record.tool.trim()
            ? record.tool.trim()
            : typeof record.name === "string" && record.name.trim()
              ? record.name.trim()
              : typeof record.toolName === "string" && record.toolName.trim()
                ? record.toolName.trim()
                : "Edit";
        const rawTarget = typeof record.title === "string" && record.title.trim()
          ? formatReadablePath(record.title)
          : undefined;
        const title = formatToolStepText(toolName, rawTarget, "Edit");
        upsertLiveStep(activity, itemId || `file:${title}`, "file", title, stepStatus);
        activity.label = truncateText(title, MAX_LIVE_LABEL_CHARS);
        activity.updatedAt = nowIso;
        return true;
      }

      if (itemType === "dynamicToolCall" || itemType === "mcpToolCall" || itemType === "toolCall") {
        const toolName =
          typeof record.tool === "string" && record.tool.trim()
            ? record.tool.trim()
            : typeof record.name === "string" && record.name.trim()
              ? record.name.trim()
              : typeof record.toolName === "string" && record.toolName.trim()
                ? record.toolName.trim()
                : undefined;
        const rawTitle = typeof record.title === "string" && record.title.trim() ? record.title.trim() : undefined;
        if (isPlanToolName(toolName || rawTitle || "")) return false;
        const fileMatch = rawTitle?.match(/^File\s+(.+)$/i);
        const target = fileMatch
          ? formatReadablePath(fileMatch[1]!)
          : rawTitle;
        const title = fileMatch
          ? formatToolStepText(toolName, target, "File")
          : formatToolStepText(toolName, target, "Tool");
        upsertLiveStep(activity, itemId || `tool:${title}`, "tool", title, stepStatus);
        activity.label = truncateText(title, MAX_LIVE_LABEL_CHARS);
        activity.updatedAt = nowIso;
        return true;
      }
    }
  }

  return false;
}
