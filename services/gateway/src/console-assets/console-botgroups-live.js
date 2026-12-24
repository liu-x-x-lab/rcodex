/**
 * 研发群实时工作看板与角色执行流水解析模块：
 * - 支持从后端 SSE 推送的 liveActivities 渲染多成员执行进度；
 * - 支持按需从 /sessions/:id/events 提取每个正在执行角色的真实步骤流水（命令、读/改文件、思考、草稿），
 *   展开即可查看该角色当前在做什么，折叠态保持轻巧紧凑。
 */

const MAX_TRACE_STEPS = 14;
const MAX_TRACE_REASONING_CHARS = 420;
const MAX_TRACE_PREVIEW_CHARS = 420;

export function formatElapsed(iso) {
  if (!iso) return "";
  const startedMs = Date.parse(iso);
  if (!Number.isFinite(startedMs)) return "";
  const totalSec = Math.max(0, Math.floor((Date.now() - startedMs) / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const mm = String(mins).padStart(2, "0");
  const ss = String(secs).padStart(2, "0");
  return hrs > 0 ? `${hrs}:${mm}:${ss}` : `${mm}:${ss}`;
}

function formatShortClock(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

function cleanSingleLine(raw, maxChars = 96) {
  const text = String(raw ?? "").trim().replace(/\s+/g, " ");
  if (!text) return "";
  const chars = [...text];
  return chars.length <= maxChars ? text : `${chars.slice(0, maxChars - 1).join("")}…`;
}

function tailText(raw, maxChars = 360) {
  const text = String(raw ?? "").trim();
  if (!text) return "";
  const chars = [...text];
  return chars.length <= maxChars ? text : `…${chars.slice(-(maxChars - 1)).join("")}`;
}

/** 整理模型流式思考摘要：拆分粘连的 **标题****标题** 为清晰分行并清理裸星号。 */
function formatReadableReasoning(raw) {
  let text = String(raw ?? "").trim();
  if (!text) return "";
  text = text
    .replace(/\*\*([^*\n]{2,120})\*\*/g, (_, title) => `\n${title.trim()}\n`)
    .replace(/\*\*/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
  return tailText(text, MAX_TRACE_REASONING_CHARS);
}

function formatReadableCommand(raw) {
  let text = String(raw ?? "").trim().replace(/\s+/g, " ");
  text = text.replace(/^\/bin\/(?:ba|z)?sh\s+-[a-z]*c\s+/i, "");
  if (
    (text.startsWith("'") && text.endsWith("'"))
    || (text.startsWith("\"") && text.endsWith("\""))
  ) {
    text = text.slice(1, -1).trim();
  }
  return cleanSingleLine(text || "执行终端命令", 84);
}

function formatReadablePath(rawPath) {
  const cleaned = String(rawPath ?? "").trim().replace(/^file:\/\//i, "").replace(/^(?:\.\.\/)+/, "");
  const parts = cleaned.split("/").filter(Boolean);
  if (parts.length <= 3) return cleanSingleLine(cleaned || "项目文件", 78);
  return cleanSingleLine(`…/${parts.slice(-3).join("/")}`, 78);
}

/** 从 /sessions/:id/events 尾部事件列表提取可读的执行流水、当前动作、思考摘要与输出草稿。 */
export function extractLiveTraceFromSessionEvents(entries) {
  const list = Array.isArray(entries) ? entries : [];
  const steps = [];
  const stepIndex = new Map();
  let currentLabel = "";
  let reasoningBuf = "";
  let reasoningDone = "";
  let previewBuf = "";
  let previewDone = "";

  const upsertStep = (key, kind, title, status, at) => {
    const cleanTitle = cleanSingleLine(title, 88);
    if (!cleanTitle) return;
    const idx = stepIndex.get(key);
    if (idx !== undefined && steps[idx]) {
      steps[idx] = {
        ...steps[idx],
        title: cleanTitle,
        status,
        ...(at ? { at } : {}),
      };
      return;
    }
    stepIndex.set(key, steps.length);
    steps.push({ id: key, kind, title: cleanTitle, status, at: at || "" });
  };

  for (const entry of list) {
    const msg = entry?.message || entry;
    if (!msg || typeof msg !== "object") continue;
    const at = formatShortClock(msg.timestamp || entry?.createdAt);
    const payload = msg.payload || {};

    if (msg.type === "session-timeline" && Array.isArray(payload.items)) {
      for (const item of payload.items) {
        if (!item || typeof item !== "object") continue;
        if (item.kind === "assistant-message" && typeof item.text === "string" && item.text.trim()) {
          previewDone = item.text.trim();
          currentLabel = item.status === "streaming" ? "正在输出分析内容…" : "正在整理最终结论…";
          continue;
        }
        if (item.kind === "reasoning") {
          if (typeof item.text === "string" && item.text.trim()) {
            reasoningDone = item.text.trim();
          }
          currentLabel = "正在深入推理分析…";
          continue;
        }
        if (item.kind === "tool-call") {
          const st = item.status === "completed"
            ? "completed"
            : (item.status === "failed" || item.status === "cancelled")
              ? "failed"
              : "running";
          const detail = item.detail || {};
          let kind = "tool";
          let title = item.name || "调用工具";
          if (detail.type === "shell") {
            kind = "command";
            title = `执行命令：${formatReadableCommand(detail.command || item.name)}`;
          } else if (detail.type === "read") {
            title = `查阅文件：${formatReadablePath(detail.path || item.name)}`;
          } else if (detail.type === "write" || detail.type === "edit") {
            kind = "file";
            title = `${detail.type === "write" ? "写入" : "修改"}文件：${formatReadablePath(detail.path || item.name)}`;
          } else if (detail.type === "search") {
            title = `检索代码：${cleanSingleLine(detail.query || detail.path || "代码检索", 68)}`;
          } else if (detail.type === "file-change") {
            kind = "file";
            const first = detail.changes?.[0]?.path;
            title = `修改文件：${first ? formatReadablePath(first) : "代码文件"}`;
          }
          upsertStep(item.callId || item.itemId || `tl:${title}`, kind, title, st, at);
          currentLabel = title;
        }
      }
      continue;
    }

    if (msg.type !== "session-output") continue;
    const eventType = payload.eventType;
    const json = payload.jsonPayload || {};

    if (
      (eventType === "antigravity/notice" || eventType === "deveco-code/notice")
      && typeof json.message === "string"
      && json.message.trim()
    ) {
      const notice = cleanSingleLine(json.message, 88);
      if (json.kind === "focus" || json.kind === "progress") {
        upsertStep(`notice:${notice.slice(0, 28)}`, "tool", notice, "running", at);
      }
      currentLabel = notice;
      continue;
    }

    if (eventType === "item/agentMessage/delta") {
      const delta = typeof json.delta === "string" ? json.delta : (typeof payload.chunk === "string" ? payload.chunk : "");
      if (delta) {
        previewBuf = `${previewBuf}${delta}`.slice(-MAX_TRACE_PREVIEW_CHARS * 2);
        currentLabel = "正在撰写回复内容…";
      }
      continue;
    }

    if (eventType === "item/reasoning/textDelta" || eventType === "item/reasoning/summaryTextDelta") {
      const delta = typeof json.delta === "string" ? json.delta : (typeof payload.chunk === "string" ? payload.chunk : "");
      if (delta) {
        reasoningBuf = `${reasoningBuf}${delta}`.slice(-MAX_TRACE_REASONING_CHARS * 2);
        currentLabel = "正在深入推理分析…";
      }
      continue;
    }

    if (eventType === "item/reasoning/completed") {
      if (typeof json.text === "string" && json.text.trim()) {
        reasoningDone = json.text.trim();
        reasoningBuf = "";
      }
      currentLabel = "完成一段推理，继续下一步…";
      continue;
    }

    if (eventType === "item/started" || eventType === "item/updated" || eventType === "item/completed") {
      const item = json.item;
      if (!item || typeof item !== "object") continue;
      const itemType = String(item.type || "");
      const rawStatus = String(item.status || "");
      const st = (eventType === "item/completed" || rawStatus === "completed")
        ? "completed"
        : (rawStatus === "failed" || rawStatus === "declined" || rawStatus === "error")
          ? "failed"
          : "running";

      if (itemType === "agentMessage" && typeof item.text === "string" && item.text.trim()) {
        previewDone = item.text.trim();
        previewBuf = "";
        currentLabel = eventType === "item/completed" ? "正在收尾整理回复…" : "正在撰写回复内容…";
        continue;
      }

      if (itemType === "reasoning") {
        if (typeof item.text === "string" && item.text.trim()) {
          reasoningDone = item.text.trim();
          reasoningBuf = "";
        }
        currentLabel = "正在深入推理分析…";
        continue;
      }

      const itemId = typeof item.id === "string" && item.id.trim() ? item.id.trim() : "";
      if (itemType === "commandExecution") {
        const rawCmd = Array.isArray(item.command)
          ? item.command.join(" ")
          : (typeof item.command === "string" ? item.command : (item.title || ""));
        const cmd = formatReadableCommand(rawCmd);
        upsertStep(itemId || `cmd:${cmd}`, "command", `执行命令：${cmd}`, st, at);
        currentLabel = `执行命令：${cmd}`;
      } else if (itemType === "fileChange") {
        const target = formatReadablePath(item.title || "代码文件");
        upsertStep(itemId || `file:${target}`, "file", `修改文件：${target}`, st, at);
        currentLabel = `修改文件：${target}`;
      } else if (itemType === "dynamicToolCall" || itemType === "mcpToolCall" || itemType === "toolCall") {
        const rawTool = item.title || item.tool || item.name || item.toolName || "查阅项目上下文";
        const fileMatch = String(rawTool).trim().match(/^File\s+(.+)$/i);
        const title = fileMatch
          ? `查阅文件：${formatReadablePath(fileMatch[1])}`
          : cleanSingleLine(rawTool, 84);
        upsertStep(itemId || `tool:${title}`, "tool", title, st, at);
        currentLabel = title;
      }
    }
  }

  return {
    currentLabel,
    steps: steps.slice(-MAX_TRACE_STEPS),
    reasoning: formatReadableReasoning(reasoningBuf || reasoningDone),
    preview: tailText(previewBuf || previewDone, MAX_TRACE_PREVIEW_CHARS),
  };
}

/** 渲染研发群底部实时工作看板（支持逐角色展开/收起执行流水明细）。 */
export function renderLivePanelHtml({
  liveActivities,
  group,
  activeWorkflows,
  recentWorkflows,
  expandedKeys,
  tracesBySession,
  renderAvatarHtml,
  escapeHtml,
}) {
  if (!Array.isArray(liveActivities) || liveActivities.length === 0) return "";
  const memberMap = new Map((group?.members || []).map((m) => [m.botId, m]));

  const rowsHtml = liveActivities.map((a) => {
    const key = a.sessionId || `${a.workflowId || "chat"}:${a.botId}`;
    const expanded = expandedKeys?.has?.(key) === true;
    const trace = a.sessionId ? tracesBySession?.get?.(a.sessionId) : null;
    const member = memberMap.get(a.botId);
    const avatarCfg = a.botAvatar || member?.avatar || null;
    const avatarHtml = avatarCfg
      ? renderAvatarHtml(avatarCfg, a.botId, 20)
      : escapeHtml((a.botName || "B").slice(0, 1));
    const statusCls = a.status === "waiting_approval"
      ? "is-approval"
      : a.status === "queued"
        ? "is-queued"
        : "is-running";

    const elapsedFrom = a.startedAt || a.updatedAt || "";
    const elapsedText = formatElapsed(elapsedFrom);
    const wfTag = a.workflowTag ? `<span class="botgroup-pill tone-primary">#${escapeHtml(a.workflowTag)}</span>` : "";
    const modelTag = a.model ? `<span class="botgroup-live-model">${escapeHtml(a.model)}</span>` : "";

    // 优先展示实时解析出的具体动作，再回退到服务端默认 label。
    const mergedSteps = (trace?.steps?.length ? trace.steps : (Array.isArray(a.steps) ? a.steps : []));
    const isGenericLabel = !a.label || /^执行阶段\s+\w+/.test(a.label) || a.label === "处理中…";
    const displayLabel = (trace?.currentLabel && (isGenericLabel || !a.steps?.length))
      ? trace.currentLabel
      : (a.label || trace?.currentLabel || "正在处理中…");
    const reasoning = formatReadableReasoning(a.reasoning || trace?.reasoning || "");
    const preview = (a.preview || trace?.preview || "").trim();
    const compactSteps = mergedSteps.slice(-3);

    const compactStepsHtml = !expanded && compactSteps.length > 0
      ? `
        <div class="botgroup-live-steps">
          ${compactSteps.map((st) => {
            const icon = st.status === "completed" ? "✓" : st.status === "failed" ? "✕" : "◌";
            return `<span class="botgroup-live-step is-${escapeHtml(st.status || "running")}" title="${escapeHtml(st.title || "")}">${icon} ${escapeHtml(st.title || "")}</span>`;
          }).join("")}
        </div>
      `
      : "";

    const snippet = !expanded ? (preview || reasoning) : "";
    const snippetHtml = snippet
      ? `<div class="botgroup-live-snippet">${escapeHtml(snippet)}</div>`
      : "";

    let traceDrawerHtml = "";
    if (expanded) {
      const traceLines = mergedSteps.length > 0
        ? mergedSteps.map((st) => {
          const icon = st.status === "completed" ? "✓" : st.status === "failed" ? "✕" : "◌";
          const timeHtml = st.at ? `<span class="botgroup-trace-time">${escapeHtml(st.at)}</span>` : "";
          return `
            <div class="botgroup-trace-line is-${escapeHtml(st.status || "running")}">
              <span class="botgroup-trace-icon">${icon}</span>
              ${timeHtml}
              <span class="botgroup-trace-text">${escapeHtml(st.title || "")}</span>
            </div>
          `;
        }).join("")
        : `<div class="botgroup-trace-empty">${a.sessionId ? "正在同步执行流水…" : "正在等待分配执行会话…"}</div>`;

      const reasoningBlock = reasoning
        ? `
          <div class="botgroup-trace-note">
            <span class="botgroup-trace-note-label">思考摘要</span>
            <p>${escapeHtml(reasoning)}</p>
          </div>
        `
        : "";
      const previewBlock = preview
        ? `
          <div class="botgroup-trace-note is-output">
            <span class="botgroup-trace-note-label">最新输出</span>
            <p>${escapeHtml(preview)}</p>
          </div>
        `
        : "";

      traceDrawerHtml = `
        <div class="botgroup-live-trace">
          <div class="botgroup-trace-list">${traceLines}</div>
          ${reasoningBlock}
          ${previewBlock}
        </div>
      `;
    }

    let approvalActionsHtml = "";
    if (a.status === "waiting_approval" && a.workflowId) {
      const wf = activeWorkflows.find((w) => w.id === a.workflowId)
        || recentWorkflows.find((w) => w.id === a.workflowId);
      if (wf?.pendingApproval?.approvalId) {
        approvalActionsHtml = `
          <div class="botgroup-live-approval-actions">
            <button type="button" class="botgroup-btn primary" data-bg-action="resolve-approval" data-workflow-id="${escapeHtml(wf.id)}" data-approval-id="${escapeHtml(wf.pendingApproval.approvalId)}" data-decision="approved">批准执行</button>
            <button type="button" class="botgroup-btn danger" data-bg-action="resolve-approval" data-workflow-id="${escapeHtml(wf.id)}" data-approval-id="${escapeHtml(wf.pendingApproval.approvalId)}" data-decision="rejected">拒绝</button>
          </div>
        `;
      }
    }

    const traceBtnLabel = expanded
      ? "收起流水"
      : (mergedSteps.length > 0 ? `流水 (${mergedSteps.length})` : "查看流水");

    return `
      <div class="botgroup-live-row ${statusCls}${expanded ? " is-expanded" : ""}">
        <div class="botgroup-live-row-main">
          <span class="botgroup-live-dot ${statusCls}" aria-hidden="true"></span>
          <span class="botgroup-live-avatar">${avatarHtml}</span>
          <strong class="botgroup-live-name">${escapeHtml(a.botName)}</strong>
          ${wfTag}
          ${modelTag}
          <span class="botgroup-live-label" title="${escapeHtml(displayLabel)}">${escapeHtml(displayLabel)}</span>
          ${elapsedText ? `<span class="botgroup-live-elapsed" data-bg-elapsed-from="${escapeHtml(elapsedFrom)}">${escapeHtml(elapsedText)}</span>` : ""}
          <button type="button" class="botgroup-live-trace-toggle" data-bg-action="toggle-live-trace" data-live-key="${escapeHtml(key)}" data-session-id="${escapeHtml(a.sessionId || "")}" aria-expanded="${expanded ? "true" : "false"}">${escapeHtml(traceBtnLabel)}</button>
        </div>
        ${compactStepsHtml}
        ${snippetHtml}
        ${traceDrawerHtml}
        ${approvalActionsHtml}
      </div>
    `;
  }).join("");

  return `
    <div class="botgroup-live-head">
      <span class="botgroup-live-head-title">
        <span class="botgroup-live-dot is-running" aria-hidden="true"></span>
        <span>当前有 ${liveActivities.length} 位成员正在推进中</span>
      </span>
      <button type="button" class="botgroup-btn danger" data-bg-action="interrupt-group">打断</button>
    </div>
    <div class="botgroup-live-rows" data-bg-live-scroll="rows">${rowsHtml}</div>
  `;
}
