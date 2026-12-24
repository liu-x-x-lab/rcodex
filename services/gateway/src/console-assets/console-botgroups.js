import {
  hydrateTaskBotAvatarMedia,
  renderTaskBotAvatarSvg,
  resolveTaskBotAvatar,
} from "./console-taskbot-avatar.js?v=taskbots-avatar-media-20261201-v2";
import {
  extractLiveTraceFromSessionEvents,
  formatElapsed,
  renderLivePanelHtml,
} from "./console-botgroups-live.js?v=botgroups-20261201-v10";
import {
  createBotGroupDirPickerState,
  loadBotGroupDirListing,
  openBotGroupDirPicker,
  renderBotGroupDirPickerHtml,
} from "./console-botgroups-dir-picker.js?v=botgroups-20261201-v6";

const SIDEBAR_COLLAPSED_STORAGE_KEY = "rcodex.console.botgroups.sidebarCollapsed";
const BOTTOM_STICKY_THRESHOLD_PX = 140;
const LIVE_SCROLL_STICKY_PX = 28;
const MAX_TRACKED_LIVE_SCROLL_KEYS = 32;
const LIVE_TRACE_POLL_MS = 2500;
const MAX_CACHED_LIVE_TRACES = 16;

const ROLE_LABELS = {
  lead: "Lead",
  dev: "开发",
  ops: "运维",
  reviewer: "评审",
  specialist: "专家",
};

const STAGE_META = {
  discussing: { label: "方案讨论中", tone: "primary", step: 0 },
  awaiting_spec_approval: { label: "待冻结方案", tone: "warn", step: 1 },
  implementing: { label: "隔离开发中", tone: "primary", step: 2 },
  machine_checking: { label: "预检运行中", tone: "primary", step: 2 },
  reviewing: { label: "Lead 审计中", tone: "primary", step: 3 },
  pre_deploy: { label: "上线预检中", tone: "primary", step: 4 },
  awaiting_deploy_approval: { label: "待批准上线", tone: "warn", step: 4 },
  deploying: { label: "上线验收中", tone: "primary", step: 4 },
  paused_for_human: { label: "已暂停待处理", tone: "warn", step: 2 },
  completed: { label: "已上线", tone: "ok", step: 5 },
  failed: { label: "执行失败", tone: "danger", step: 4 },
  cancelled: { label: "已取消", tone: "default", step: 0 },
};

const PIPELINE_STEPS = ["方案讨论", "方案冻结", "隔离开发", "Lead 审计", "运维上线"];

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function formatTime(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
}

function readSidebarCollapsedPref(windowRef) {
  try {
    return windowRef?.localStorage?.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function writeSidebarCollapsedPref(windowRef, collapsed) {
  try {
    windowRef?.localStorage?.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, collapsed ? "1" : "0");
  } catch {}
}

function renderSidebarToggleIconSvg(collapsed) {
  return collapsed
    ? `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2.5"></rect><path d="M9 4v16"></path><path d="m13 9 3 3-3 3"></path></svg>`
    : `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2.5"></rect><path d="M9 4v16"></path><path d="m15 9-3 3 3 3"></path></svg>`;
}

function splitLines(text) {
  return String(text ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function renderAvatarHtml(avatar, seed, size = 26, { preferStatic = false } = {}) {
  const resolved = resolveTaskBotAvatar(avatar, seed);
  return renderTaskBotAvatarSvg(resolved, { seed, sizeClass: size <= 24 ? "sm" : "md", preferStatic });
}

/** 检测光标前的 @提及片段，返回替换起点、终点与搜索关键词。 */
function detectActiveMention(value, cursorPos) {
  const pos = Number.isFinite(cursorPos) ? cursorPos : value.length;
  const before = value.slice(0, pos);
  const match = before.match(/(?:^|[\s,，。:：;；(（])@([^\s@]{0,32})$/);
  if (!match) return null;
  const query = match[1] ?? "";
  const atIndex = pos - query.length - 1;
  return { start: atIndex, end: pos, query };
}

export function createConsoleBotGroupsController({
  requestJson,
  requestBlob,
  renderMarkdown,
  copyText,
  notify,
  confirmAction,
  t = (text) => text,
  documentRef = document,
  windowRef = window,
}) {
  const state = {
    active: false,
    groups: [],
    allBots: [],
    selectedGroupId: "",
    selectedWorkflowId: "",
    timeline: null,
    messages: [],
    latestSeq: 0,
    hasMore: false,
    activeWorkflows: [],
    recentWorkflows: [],
    liveActivities: [],
    loading: false,
    loadingTimeline: false,
    timelineLoadSeq: 0,
    sending: false,
    draft: "",
    sidebarCollapsed: readSidebarCollapsedPref(windowRef),
    autoFollowBottom: true,
    unreadNewCount: 0,
    expandedLiveKeys: new Set(),
    liveTracesBySession: new Map(),
    liveTraceInFlight: new Set(),
    liveScrollFollow: new Map(),
    lastLivePanelSignature: "",
    mention: {
      open: false,
      start: 0,
      end: 0,
      query: "",
      activeIndex: 0,
      items: [],
    },
    eventSource: null,
    pollTimer: null,
    liveTickTimer: null,
    liveTraceTimer: null,
    dirPicker: createBotGroupDirPickerState(),
    modal: null,
  };

  /** 暂存当前渲染轮次需要挂载为真实 DOM 的 Markdown 正文（renderMarkdown 返回 HTMLElement 而非 HTML 字符串）。 */
  let pendingMarkdownSlots = [];

  function queueMdSlot(markdown) {
    const idx = pendingMarkdownSlots.length;
    pendingMarkdownSlots.push(String(markdown ?? ""));
    return `data-bg-md-slot="${idx}"`;
  }

  function hydrateMarkdownSlots(container) {
    const slots = container.querySelectorAll("[data-bg-md-slot]");
    for (const slot of slots) {
      const idx = Number(slot.getAttribute("data-bg-md-slot"));
      const raw = Number.isInteger(idx) ? (pendingMarkdownSlots[idx] ?? "") : "";
      if (typeof renderMarkdown === "function") {
        try {
          const rendered = renderMarkdown(raw, {});
          if (typeof rendered === "string") {
            slot.innerHTML = rendered;
            continue;
          }
          if (rendered && typeof slot.replaceChildren === "function") {
            slot.replaceChildren(rendered);
            continue;
          }
        } catch {
          // 渲染异常时安全降级为纯文本。
        }
      }
      slot.innerHTML = `<pre class="botgroup-artifact-pre">${escapeHtml(raw)}</pre>`;
    }
    pendingMarkdownSlots = [];
  }

  function hostEl() {
    return documentRef.getElementById("botgroupsContent");
  }

  function stopLiveTickTimer() {
    if (state.liveTickTimer) {
      windowRef.clearInterval(state.liveTickTimer);
      state.liveTickTimer = null;
    }
  }

  function stopLiveTraceTimer() {
    if (state.liveTraceTimer) {
      windowRef.clearInterval(state.liveTraceTimer);
      state.liveTraceTimer = null;
    }
  }

  /** 对展开流水或尚未拿到服务端步骤的活跃会话按需拉取尾部事件（最多并行 2 个，防并发风暴）。 */
  async function refreshActiveLiveTraces({ forceSessionId } = {}) {
    if (!state.active || !state.liveActivities || state.liveActivities.length === 0) return;
    const targets = [];
    for (const a of state.liveActivities) {
      if (!a.sessionId) continue;
      const key = a.sessionId || `${a.workflowId || "chat"}:${a.botId}`;
      const needTrace = Boolean(
        forceSessionId === a.sessionId
        || state.expandedLiveKeys.has(key)
        || !Array.isArray(a.steps)
        || a.steps.length === 0,
      );
      if (needTrace && !targets.includes(a.sessionId)) {
        targets.push(a.sessionId);
      }
      if (targets.length >= 2) break;
    }
    if (targets.length === 0) return;

    let updatedAny = false;
    await Promise.all(targets.map(async (sessionId) => {
      if (state.liveTraceInFlight.has(sessionId)) return;
      state.liveTraceInFlight.add(sessionId);
      try {
        const resp = await requestJson(`sessions/${encodeURIComponent(sessionId)}/events?limit=60`);
        const entries = Array.isArray(resp?.events) ? resp.events : (Array.isArray(resp) ? resp : []);
        const parsed = extractLiveTraceFromSessionEvents(entries);
        state.liveTracesBySession.set(sessionId, parsed);
        // 控制缓存容量边界，避免长驻页面内存累积。
        while (state.liveTracesBySession.size > MAX_CACHED_LIVE_TRACES) {
          const oldestKey = state.liveTracesBySession.keys().next().value;
          if (!oldestKey) break;
          state.liveTracesBySession.delete(oldestKey);
        }
        updatedAny = true;
      } catch {
        // 单个会话事件读取失败不影响主群聊。
      } finally {
        state.liveTraceInFlight.delete(sessionId);
      }
    }));

    if (updatedAny && state.active) {
      syncLivePanelDom();
    }
  }

  /** 仅在存在活跃成员时开启 1 秒耗时轻刷新与按需流水同步，空闲即自动清理。 */
  function syncLiveTickTimer() {
    const hasRunning = state.active && state.liveActivities.length > 0;
    if (!hasRunning) {
      stopLiveTickTimer();
      stopLiveTraceTimer();
      return;
    }
    if (!state.liveTickTimer) {
      state.liveTickTimer = windowRef.setInterval(() => {
        const host = hostEl();
        if (!host || !state.active || state.liveActivities.length === 0) {
          stopLiveTickTimer();
          return;
        }
        const nodes = host.querySelectorAll("[data-bg-elapsed-from]");
        for (const el of nodes) {
          const from = el.getAttribute("data-bg-elapsed-from");
          if (from) el.textContent = formatElapsed(from);
        }
      }, 1000);
    }
    const needsTracePoll = state.liveActivities.some((a) => {
      if (!a.sessionId) return false;
      const key = a.sessionId || `${a.workflowId || "chat"}:${a.botId}`;
      return state.expandedLiveKeys.has(key) || !Array.isArray(a.steps) || a.steps.length === 0;
    });
    if (needsTracePoll && !state.liveTraceTimer) {
      void refreshActiveLiveTraces();
      state.liveTraceTimer = windowRef.setInterval(() => {
        if (!state.active || state.liveActivities.length === 0) {
          stopLiveTraceTimer();
          return;
        }
        void refreshActiveLiveTraces();
      }, LIVE_TRACE_POLL_MS);
    } else if (!needsTracePoll) {
      stopLiveTraceTimer();
    }
  }

  function closeStream() {
    if (state.eventSource) {
      try {
        state.eventSource.close();
      } catch {}
      state.eventSource = null;
    }
    if (state.pollTimer) {
      windowRef.clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
    stopLiveTickTimer();
    stopLiveTraceTimer();
  }

  function openStream(groupId, expectedSeq = state.timelineLoadSeq) {
    closeStream();
    if (!state.active || !groupId || state.selectedGroupId !== groupId || expectedSeq !== state.timelineLoadSeq) {
      return;
    }

    const isCurrentStream = (es) =>
      state.active &&
      state.selectedGroupId === groupId &&
      expectedSeq === state.timelineLoadSeq &&
      (!es || state.eventSource === es);

    const url = `botgroups/${encodeURIComponent(groupId)}/stream?afterSeq=${encodeURIComponent(String(state.latestSeq || 0))}`;
    if (typeof windowRef.EventSource === "function") {
      try {
        const es = new windowRef.EventSource(url, { withCredentials: true });
        state.eventSource = es;
        es.addEventListener("message", (ev) => {
          if (!isCurrentStream(es)) return;
          try {
            const parsed = JSON.parse(ev.data);
            const msg = parsed?.payload;
            if (!msg || typeof msg.seq !== "number") return;
            if (msg.groupId && msg.groupId !== groupId) return;
            if (state.selectedWorkflowId && msg.workflowId !== state.selectedWorkflowId) {
              state.latestSeq = Math.max(state.latestSeq, msg.seq);
              return;
            }
            let added = false;
            if (!state.messages.some((m) => m.seq === msg.seq)) {
              state.messages.push(msg);
              state.messages.sort((a, b) => a.seq - b.seq);
              added = true;
            }
            state.latestSeq = Math.max(state.latestSeq, msg.seq);
            if (added) {
              const shouldStick = state.autoFollowBottom || isTimelineNearBottom();
              if (shouldStick) {
                state.autoFollowBottom = true;
                state.unreadNewCount = 0;
                render({ scrollMode: "bottom" });
              } else {
                state.unreadNewCount += 1;
                render({ scrollMode: "preserve" });
              }
            }
          } catch {}
        });
        es.addEventListener("workflow", (ev) => {
          if (!isCurrentStream(es)) return;
          try {
            const parsed = JSON.parse(ev.data);
            const wf = parsed?.payload;
            if (!wf?.id) return;
            if (wf.groupId && wf.groupId !== groupId) return;
            upsertWorkflow(wf);
            render();
          } catch {}
        });
        es.addEventListener("live", (ev) => {
          if (!isCurrentStream(es)) return;
          try {
            const parsed = JSON.parse(ev.data);
            const eventGroupId = parsed?.payload?.groupId;
            if (eventGroupId && eventGroupId !== groupId) return;
            if (Array.isArray(parsed?.payload?.liveActivities)) {
              const prevBusy = state.liveActivities.length > 0;
              state.liveActivities = parsed.payload.liveActivities;
              const nextBusy = state.liveActivities.length > 0;
              if (prevBusy === nextBusy && syncLivePanelDom()) {
                syncLiveTickTimer();
                return;
              }
              render();
            }
          } catch {}
        });
        es.addEventListener("group", (ev) => {
          if (!isCurrentStream(es)) return;
          try {
            const parsed = JSON.parse(ev.data);
            if (parsed?.payload?.id) {
              state.groups = state.groups.map((g) => (g.id === parsed.payload.id ? parsed.payload : g));
              if (parsed.payload.id === groupId && state.timeline?.group?.id === parsed.payload.id) {
                state.timeline.group = parsed.payload;
              }
              render();
            }
          } catch {}
        });
      } catch {}
    }

    state.pollTimer = windowRef.setInterval(() => {
      if (!isCurrentStream(null) || state.loadingTimeline) return;
      void syncIncremental();
    }, 6_000);
  }

  function upsertWorkflow(wf) {
    const replaceIn = (list) => {
      const idx = list.findIndex((item) => item.id === wf.id);
      if (idx >= 0) {
        const next = [...list];
        next[idx] = wf;
        return next;
      }
      return [wf, ...list];
    };
    state.recentWorkflows = replaceIn(state.recentWorkflows).slice(0, 20);
    const terminal = wf.stage === "completed" || wf.stage === "failed" || wf.stage === "cancelled";
    if (terminal) {
      state.activeWorkflows = state.activeWorkflows.filter((item) => item.id !== wf.id);
    } else {
      state.activeWorkflows = replaceIn(state.activeWorkflows);
    }
  }

  function isTimelineNearBottom() {
    const el = hostEl()?.querySelector(".botgroup-timeline");
    if (!el) return true;
    return (el.scrollHeight - el.scrollTop - el.clientHeight) <= BOTTOM_STICKY_THRESHOLD_PX;
  }

  function syncScrollBottomButtonDom() {
    const btn = hostEl()?.querySelector("#botgroupScrollBottomBtn");
    if (!btn) return;
    const show = !state.autoFollowBottom || state.unreadNewCount > 0;
    btn.hidden = !show;
    if (show) {
      btn.textContent = state.unreadNewCount > 0
        ? `↓ ${state.unreadNewCount} 条新消息`
        : "↓ 回到底部";
    }
  }

  function scrollTimelineToBottom({ smooth = false } = {}) {
    const apply = () => {
      const el = hostEl()?.querySelector(".botgroup-timeline");
      if (!el) return;
      if (smooth && typeof el.scrollTo === "function") {
        el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
      } else {
        el.scrollTop = el.scrollHeight;
      }
    };
    state.autoFollowBottom = true;
    state.unreadNewCount = 0;
    apply();
    if (typeof windowRef.requestAnimationFrame === "function") {
      windowRef.requestAnimationFrame(apply);
    }
    syncScrollBottomButtonDom();
  }

  function autoSizeTextarea(textarea) {
    if (!textarea) return;
    textarea.style.height = "auto";
    const nextHeight = Math.min(126, Math.max(38, textarea.scrollHeight));
    textarea.style.height = `${nextHeight}px`;
    textarea.style.overflowY = textarea.scrollHeight > 126 ? "auto" : "hidden";
  }

  function currentGroup() {
    return state.timeline?.group || state.groups.find((g) => g.id === state.selectedGroupId) || null;
  }

  function currentFocusedWorkflow() {
    if (!state.selectedWorkflowId) return null;
    return state.activeWorkflows.find((w) => w.id === state.selectedWorkflowId)
      || state.recentWorkflows.find((w) => w.id === state.selectedWorkflowId)
      || null;
  }

  function buildMentionCandidates(query) {
    const group = currentGroup();
    if (!group) return [];
    const q = String(query ?? "").trim().toLowerCase();
    const members = (group.members || [])
      .filter((m) => m.available)
      .map((m) => ({
        handle: m.handle,
        name: m.name || m.handle,
        roleLabel: ROLE_LABELS[m.role] || m.role,
        model: m.model || m.provider || "",
        avatar: m.avatar,
        seed: m.botId,
        searchText: `${m.handle} ${m.name || ""} ${m.role} ${ROLE_LABELS[m.role] || ""} ${m.model || ""}`.toLowerCase(),
      }));

    if (members.length > 1) {
      members.push({
        handle: "all",
        name: "所有人",
        roleLabel: "全员",
        model: "最多同时唤醒 3 位成员",
        avatar: null,
        seed: "all",
        searchText: "all 所有人 全员 everyone",
      });
    }

    if (!q) return members;
    return members.filter((item) => item.searchText.includes(q));
  }

  function closeMentionPopover() {
    if (!state.mention.open) return;
    state.mention.open = false;
    state.mention.items = [];
    state.mention.activeIndex = 0;
    syncMentionPopoverDom();
  }

  function updateMentionFromTextarea(textarea) {
    if (!textarea) return;
    const hit = detectActiveMention(textarea.value, textarea.selectionStart);
    if (!hit) {
      closeMentionPopover();
      return;
    }
    const items = buildMentionCandidates(hit.query);
    if (items.length === 0) {
      closeMentionPopover();
      return;
    }
    state.mention.open = true;
    state.mention.start = hit.start;
    state.mention.end = hit.end;
    state.mention.query = hit.query;
    state.mention.items = items;
    if (state.mention.activeIndex >= items.length) {
      state.mention.activeIndex = 0;
    }
    syncMentionPopoverDom();
  }

  function renderMentionPopoverInner() {
    if (!state.mention.open || state.mention.items.length === 0) return "";
    const rows = state.mention.items.map((item, idx) => {
      const avatarHtml = item.avatar
        ? renderAvatarHtml(item.avatar, item.seed, 26)
        : escapeHtml(item.name.slice(0, 1));
      const activeCls = idx === state.mention.activeIndex ? " is-active" : "";
      return `
        <button type="button" class="botgroup-mention-option${activeCls}" role="option" aria-selected="${idx === state.mention.activeIndex ? "true" : "false"}" data-bg-mention-index="${idx}">
          <span class="botgroup-mention-option-avatar">${avatarHtml}</span>
          <span class="botgroup-mention-option-body">
            <span class="botgroup-mention-option-top">
              <span class="botgroup-mention-option-name">${escapeHtml(item.name)}</span>
              <span class="botgroup-mention-option-handle">@${escapeHtml(item.handle)}</span>
              <span class="botgroup-pill tone-primary">${escapeHtml(item.roleLabel)}</span>
            </span>
            ${item.model ? `<span class="botgroup-mention-option-sub">${escapeHtml(item.model)}</span>` : ""}
          </span>
        </button>
      `;
    }).join("");
    return `
      <div class="botgroup-mention-popover-head">
        <span>选择要提及的成员</span>
        <span>↑↓ 切换 · Enter 确认</span>
      </div>
      ${rows}
    `;
  }

  /** 仅局部刷新 @ 成员浮层，不重建整个输入区，避免打断中文输入法与焦点。 */
  function syncMentionPopoverDom() {
    const popover = hostEl()?.querySelector("#botgroupMentionPopover");
    if (!popover) return;
    if (!state.mention.open || state.mention.items.length === 0) {
      popover.hidden = true;
      popover.innerHTML = "";
      return;
    }
    popover.hidden = false;
    popover.innerHTML = renderMentionPopoverInner();
    hydrateTaskBotAvatarMedia(popover, requestBlob);
    const activeEl = popover.querySelector(".botgroup-mention-option.is-active");
    activeEl?.scrollIntoView?.({ block: "nearest" });
  }

  function applyMentionSelection(index) {
    const item = state.mention.items[index];
    const textarea = hostEl()?.querySelector("#botgroupChatInput");
    if (!item || !textarea) {
      closeMentionPopover();
      return;
    }
    const before = textarea.value.slice(0, state.mention.start);
    const after = textarea.value.slice(state.mention.end);
    const inserted = `@${item.handle} `;
    textarea.value = `${before}${inserted}${after}`;
    state.draft = textarea.value;
    const nextCursor = before.length + inserted.length;
    textarea.focus();
    textarea.setSelectionRange(nextCursor, nextCursor);
    autoSizeTextarea(textarea);
    closeMentionPopover();
  }

  async function loadGroupsAndBots() {
    const [groupsResp, botsResp] = await Promise.all([
      requestJson("botgroups"),
      requestJson("taskbots").catch(() => ({ bots: [] })),
    ]);
    state.groups = Array.isArray(groupsResp?.groups) ? groupsResp.groups : [];
    state.allBots = Array.isArray(botsResp?.bots) ? botsResp.bots : [];
    if (!state.selectedGroupId || !state.groups.some((g) => g.id === state.selectedGroupId)) {
      state.selectedGroupId = state.groups[0]?.id || "";
      state.selectedWorkflowId = "";
    }
  }

  async function loadTimeline(groupId, { reset = true, expectedSeq } = {}) {
    if (!groupId) {
      state.timeline = null;
      state.messages = [];
      state.activeWorkflows = [];
      state.recentWorkflows = [];
      state.liveActivities = [];
      closeStream();
      return;
    }
    const seq = typeof expectedSeq === "number" ? expectedSeq : ++state.timelineLoadSeq;
    const params = new URLSearchParams({ limit: "50" });
    if (state.selectedWorkflowId) params.set("workflowId", state.selectedWorkflowId);
    const data = await requestJson(`botgroups/${encodeURIComponent(groupId)}/timeline?${params.toString()}`);
    if (!state.active || seq !== state.timelineLoadSeq || state.selectedGroupId !== groupId) return;
    if (data?.group?.id && data.group.id !== groupId) return;
    state.timeline = data;
    if (reset) {
      state.messages = Array.isArray(data?.messages) ? data.messages : [];
    }
    state.latestSeq = Number(data?.latestSeq || 0);
    state.hasMore = Boolean(data?.hasMore);
    state.activeWorkflows = Array.isArray(data?.activeWorkflows) ? data.activeWorkflows : [];
    state.recentWorkflows = Array.isArray(data?.recentWorkflows) ? data.recentWorkflows : [];
    state.liveActivities = Array.isArray(data?.liveActivities) ? data.liveActivities : [];
    if (data?.group) {
      state.groups = state.groups.map((g) => (g.id === data.group.id ? data.group : g));
    }
    openStream(groupId, seq);
  }

  async function syncIncremental() {
    const groupId = state.selectedGroupId;
    const seq = state.timelineLoadSeq;
    if (!state.active || !groupId || state.loadingTimeline) return;
    try {
      const params = new URLSearchParams({
        afterSeq: String(state.latestSeq || 0),
        limit: "100",
      });
      if (state.selectedWorkflowId) params.set("workflowId", state.selectedWorkflowId);
      const data = await requestJson(`botgroups/${encodeURIComponent(groupId)}/timeline?${params.toString()}`);
      if (!state.active || state.loadingTimeline || seq !== state.timelineLoadSeq || state.selectedGroupId !== groupId) {
        return;
      }
      if (data?.group?.id && data.group.id !== groupId) return;
      const incoming = Array.isArray(data?.messages) ? data.messages : [];
      let addedCount = 0;
      for (const msg of incoming) {
        if (!state.messages.some((m) => m.seq === msg.seq)) {
          state.messages.push(msg);
          addedCount += 1;
        }
      }
      const changed = addedCount > 0;
      if (changed) state.messages.sort((a, b) => a.seq - b.seq);
      const prevLiveSig = JSON.stringify(state.liveActivities);
      const nextLive = Array.isArray(data?.liveActivities) ? data.liveActivities : state.liveActivities;
      const prevWfSig = JSON.stringify(state.recentWorkflows.map((w) => `${w.id}:${w.stage}:${Boolean(w.pendingGate)}`));
      const nextRecent = Array.isArray(data?.recentWorkflows) ? data.recentWorkflows : state.recentWorkflows;
      const nextWfSig = JSON.stringify(nextRecent.map((w) => `${w.id}:${w.stage}:${Boolean(w.pendingGate)}`));

      state.latestSeq = Math.max(state.latestSeq, Number(data?.latestSeq || 0));
      state.activeWorkflows = Array.isArray(data?.activeWorkflows) ? data.activeWorkflows : state.activeWorkflows;
      state.recentWorkflows = nextRecent;
      state.liveActivities = nextLive;
      if (data?.group) {
        state.groups = state.groups.map((g) => (g.id === data.group.id ? data.group : g));
        if (state.timeline) state.timeline.group = data.group;
      }

      const liveChanged = prevLiveSig !== JSON.stringify(nextLive);
      const wfChanged = prevWfSig !== nextWfSig;
      if (changed) {
        const shouldStick = state.autoFollowBottom || isTimelineNearBottom();
        if (shouldStick) {
          state.autoFollowBottom = true;
          state.unreadNewCount = 0;
          render({ scrollMode: "bottom" });
        } else {
          state.unreadNewCount += addedCount;
          render({ scrollMode: "preserve" });
        }
      } else if (wfChanged) {
        render({ scrollMode: "preserve" });
      } else if (liveChanged) {
        if (!syncLivePanelDom()) {
          render({ scrollMode: "preserve" });
        }
        syncLiveTickTimer();
      }
    } catch {}
  }

  async function loadOlderMessages() {
    const groupId = state.selectedGroupId;
    const seq = state.timelineLoadSeq;
    if (!state.active || !groupId || !state.hasMore || state.messages.length === 0) return;
    const oldestSeq = state.messages[0].seq;
    const params = new URLSearchParams({
      beforeSeq: String(oldestSeq),
      limit: "50",
    });
    if (state.selectedWorkflowId) params.set("workflowId", state.selectedWorkflowId);
    const data = await requestJson(`botgroups/${encodeURIComponent(groupId)}/timeline?${params.toString()}`);
    if (!state.active || seq !== state.timelineLoadSeq || state.selectedGroupId !== groupId) return;
    if (data?.group?.id && data.group.id !== groupId) return;
    const older = Array.isArray(data?.messages) ? data.messages : [];
    state.messages = [...older, ...state.messages];
    state.hasMore = Boolean(data?.hasMore);
    state.autoFollowBottom = false;
    render({ scrollMode: "preserve-older" });
  }

  async function load() {
    state.active = true;
    state.loading = true;
    state.loadingTimeline = false;
    state.autoFollowBottom = true;
    state.unreadNewCount = 0;
    const seq = ++state.timelineLoadSeq;
    render();
    try {
      await loadGroupsAndBots();
      if (!state.active || seq !== state.timelineLoadSeq) return;
      if (state.selectedGroupId) {
        // 群列表就绪后立刻展示左侧栏，右侧保留主区蒙层直至群消息加载完成。
        state.loadingTimeline = true;
        render({ scrollMode: "preserve" });
        await loadTimeline(state.selectedGroupId, { expectedSeq: seq });
      }
    } catch (error) {
      if (state.active && seq === state.timelineLoadSeq) {
        notify?.(error?.message || "加载BOT群失败", "error");
      }
    } finally {
      if (seq === state.timelineLoadSeq) {
        state.loading = false;
        state.loadingTimeline = false;
        render({ scrollMode: "bottom" });
      }
    }
  }

  function deactivate() {
    state.active = false;
    state.loadingTimeline = false;
    state.timelineLoadSeq += 1;
    closeMentionPopover();
    closeStream();
  }

  /** 生成与会话页 #sessionRestoreLoading 一致的统一加载蒙层，保证小助手、BOT群与会话页交互一致。 */
  function renderUnifiedOverlay({ mainOnly = false, label = "正在加载BOT群" } = {}) {
    return `
      <div class="session-restore-loading${mainOnly ? " is-main-only" : ""}" role="status" aria-live="polite">
        <span class="sr-only">${escapeHtml(label)}</span>
        <div class="session-restore-sidebar" aria-hidden="true">
          <div class="session-restore-sidebar-lines">
            <span class="session-restore-line session-restore-line-long"></span>
            <span class="session-restore-line session-restore-line-medium"></span>
            <span class="session-restore-line session-restore-line-short"></span>
          </div>
        </div>
        <div class="session-restore-main" aria-hidden="true">
          <div class="session-restore-signal">
            <span class="session-restore-pixels">
              <i class="session-restore-pixel"></i>
              <i class="session-restore-pixel"></i>
              <i class="session-restore-pixel"></i>
              <i class="session-restore-pixel"></i>
            </span>
          </div>
          <div class="session-restore-message-stack">
            <div class="session-restore-message">
              <span class="session-restore-line session-restore-line-long"></span>
              <span class="session-restore-line session-restore-line-medium"></span>
              <span class="session-restore-line session-restore-line-short"></span>
            </div>
            <div class="session-restore-message session-restore-message-compact">
              <span class="session-restore-line session-restore-line-medium"></span>
              <span class="session-restore-line session-restore-line-short"></span>
            </div>
          </div>
          <div class="session-restore-composer"></div>
        </div>
      </div>
    `;
  }

  function renderStageStrip(wf) {
    if (!wf) return "";
    const meta = STAGE_META[wf.stage] || { label: wf.stage, tone: "default", step: 0 };
    const stepsHtml = PIPELINE_STEPS.map((label, idx) => {
      let cls = "botgroup-stage-node";
      if (wf.stage === "failed" && idx === meta.step) cls += " failed";
      else if (idx < meta.step) cls += " done";
      else if (idx === meta.step) cls += " current";
      return `<span class="${cls}">${escapeHtml(label)}</span>`;
    }).join("");

    const canInterrupt = ["discussing", "implementing", "machine_checking", "reviewing", "pre_deploy"].includes(wf.stage);
    const pendingGateHtml = renderWorkflowQuickGateButtons(wf);

    return `
      <div class="botgroup-stage-strip">
        <div class="botgroup-stage-steps">
          <span class="botgroup-pill tone-${meta.tone}">#${escapeHtml(wf.shortTag)} · ${escapeHtml(meta.label)}</span>
          ${stepsHtml}
          ${wf.gitBranch ? `<span class="botgroup-pill">${escapeHtml(wf.gitBranch)}</span>` : ""}
        </div>
        <div class="botgroup-header-actions">
          ${pendingGateHtml}
          <button type="button" class="botgroup-btn" data-bg-action="open-artifacts" data-workflow-id="${escapeHtml(wf.id)}">查看产物</button>
          ${canInterrupt ? `<button type="button" class="botgroup-btn danger" data-bg-action="interrupt-wf" data-workflow-id="${escapeHtml(wf.id)}">打断</button>` : ""}
        </div>
      </div>
    `;
  }

  function renderWorkflowQuickGateButtons(wf) {
    const parts = [];
    if (wf.pendingApproval) {
      parts.push(
        `<button type="button" class="botgroup-btn primary" data-bg-action="resolve-approval" data-workflow-id="${escapeHtml(wf.id)}" data-approval-id="${escapeHtml(wf.pendingApproval.approvalId)}" data-decision="approved">批准执行</button>`,
        `<button type="button" class="botgroup-btn danger" data-bg-action="resolve-approval" data-workflow-id="${escapeHtml(wf.id)}" data-approval-id="${escapeHtml(wf.pendingApproval.approvalId)}" data-decision="rejected">拒绝</button>`,
      );
    }
    if (wf.pendingGate) {
      const actions = wf.pendingGate.allowedActions || [];
      if (actions.includes("approve_spec")) {
        parts.push(`<button type="button" class="botgroup-btn primary" data-bg-action="gate" data-workflow-id="${escapeHtml(wf.id)}" data-gate-action="approve_spec">冻结并开发</button>`);
      }
      if (actions.includes("revise_spec")) {
        parts.push(`<button type="button" class="botgroup-btn" data-bg-action="gate-note" data-workflow-id="${escapeHtml(wf.id)}" data-gate-action="revise_spec">打回补充</button>`);
      }
      if (actions.includes("approve_deploy")) {
        parts.push(`<button type="button" class="botgroup-btn primary" data-bg-action="gate" data-workflow-id="${escapeHtml(wf.id)}" data-gate-action="approve_deploy">批准上线</button>`);
      }
      if (actions.includes("reject_deploy")) {
        parts.push(`<button type="button" class="botgroup-btn danger" data-bg-action="gate-note" data-workflow-id="${escapeHtml(wf.id)}" data-gate-action="reject_deploy">拒绝上线</button>`);
      }
      if (actions.includes("resume")) {
        parts.push(`<button type="button" class="botgroup-btn primary" data-bg-action="gate" data-workflow-id="${escapeHtml(wf.id)}" data-gate-action="resume">继续当前阶段</button>`);
      }
      if (actions.includes("trigger_rollback")) {
        parts.push(`<button type="button" class="botgroup-btn danger" data-bg-action="gate" data-workflow-id="${escapeHtml(wf.id)}" data-gate-action="trigger_rollback">执行回滚</button>`);
      }
    }
    return parts.join("");
  }

  function renderLivePanelInner() {
    return renderLivePanelHtml({
      liveActivities: state.liveActivities,
      group: currentGroup(),
      activeWorkflows: state.activeWorkflows,
      recentWorkflows: state.recentWorkflows,
      expandedKeys: state.expandedLiveKeys,
      tracesBySession: state.liveTracesBySession,
      renderAvatarHtml,
      escapeHtml,
    });
  }

  function setLiveScrollFollow(key, follow) {
    if (!key) return;
    state.liveScrollFollow.set(key, Boolean(follow));
    while (state.liveScrollFollow.size > MAX_TRACKED_LIVE_SCROLL_KEYS) {
      const oldest = state.liveScrollFollow.keys().next().value;
      if (!oldest) break;
      state.liveScrollFollow.delete(oldest);
    }
  }

  /** 剥离实时已耗时秒数变化，避免每秒刷新误判内容变动而整块重绘引起跳动。 */
  function buildLivePanelSignature(html) {
    return String(html || "").replace(
      /(<span class="botgroup-live-elapsed"[^>]*>)[^<]*(<\/span>)/g,
      "$1$2",
    );
  }

  /** 采集实时看板内各滚动容器的位置与贴底状态；未溢出的容器沿用自动贴底意图。 */
  function captureLivePanelScrollState(panel) {
    const snapshot = new Map();
    if (!panel) return snapshot;
    const nodes = panel.querySelectorAll("[data-bg-live-scroll]");
    for (const el of nodes) {
      const key = el.getAttribute("data-bg-live-scroll");
      if (!key) continue;
      const canScroll = el.scrollHeight > el.clientHeight + 2;
      const atBottom = canScroll
        ? (el.scrollHeight - el.scrollTop - el.clientHeight) <= LIVE_SCROLL_STICKY_PX
        : (state.liveScrollFollow.get(key) ?? true);
      setLiveScrollFollow(key, atBottom);
      snapshot.set(key, { scrollTop: el.scrollTop, atBottom });
    }
    return snapshot;
  }

  /** 恢复实时看板内各滚动容器位置：处于跟随底部或首次展开时无缝滚至最新一条，手动上翻时原位锁定。 */
  function restoreLivePanelScrollState(panel, snapshot) {
    if (!panel) return;
    const nodes = panel.querySelectorAll("[data-bg-live-scroll]");
    for (const el of nodes) {
      const key = el.getAttribute("data-bg-live-scroll");
      if (!key) continue;
      const prev = snapshot?.get(key);
      const shouldFollow = prev ? prev.atBottom : (state.liveScrollFollow.get(key) ?? true);
      if (shouldFollow) {
        el.scrollTop = el.scrollHeight;
        setLiveScrollFollow(key, true);
      } else if (prev) {
        el.scrollTop = Math.min(prev.scrollTop, Math.max(0, el.scrollHeight - el.clientHeight));
      }
    }
  }

  /** 仅局部刷新底部实时进度面板，保留滚动锚点并在无内容变更时跳过 DOM 替换以彻底消除跳动。 */
  function syncLivePanelDom({ force = false } = {}) {
    const panel = hostEl()?.querySelector("#botgroupLivePanel");
    if (!panel) return false;
    if (!state.liveActivities || state.liveActivities.length === 0) {
      panel.hidden = true;
      panel.innerHTML = "";
      state.lastLivePanelSignature = "";
      return true;
    }
    const nextHtml = renderLivePanelInner();
    const nextSignature = buildLivePanelSignature(nextHtml);
    if (!force && !panel.hidden && nextSignature === state.lastLivePanelSignature) {
      const elapsedNodes = panel.querySelectorAll("[data-bg-elapsed-from]");
      for (const el of elapsedNodes) {
        const from = el.getAttribute("data-bg-elapsed-from");
        if (from) el.textContent = formatElapsed(from);
      }
      return true;
    }
    const prevScroll = captureLivePanelScrollState(panel);
    panel.hidden = false;
    panel.innerHTML = nextHtml;
    hydrateTaskBotAvatarMedia(panel, requestBlob);
    state.lastLivePanelSignature = nextSignature;
    restoreLivePanelScrollState(panel, prevScroll);
    if (state.autoFollowBottom) {
      const timeline = hostEl()?.querySelector(".botgroup-timeline");
      if (timeline) timeline.scrollTop = timeline.scrollHeight;
    }
    return true;
  }

  function renderMessage(msg) {
    if (msg.kind === "stage_event") {
      const isBotProgress = msg.senderType === "bot" && msg.senderName;
      const senderChip = isBotProgress
        ? `
          <span class="botgroup-stage-sender">
            <span class="botgroup-stage-avatar">${msg.senderAvatar ? renderAvatarHtml(msg.senderAvatar, msg.senderBotId || msg.senderName, 18, { preferStatic: true }) : escapeHtml(msg.senderName.slice(0, 1))}</span>
            <strong>${escapeHtml(msg.senderName)}</strong>
          </span>
        `
        : "";
      return `
        <div class="botgroup-msg kind-stage_event${isBotProgress ? " is-member-progress" : ""}">
          <div class="botgroup-msg-body">
            <div class="botgroup-msg-card">
              ${senderChip}
              ${msg.workflowTag ? `<span class="botgroup-pill tone-primary botgroup-stage-tag">#${escapeHtml(msg.workflowTag)}</span>` : ""}
              <div class="botgroup-stage-md markdown-body" ${queueMdSlot(msg.content || "")}></div>
            </div>
          </div>
        </div>
      `;
    }

    const avatarHtml = msg.senderType === "user"
      ? `<div class="botgroup-msg-avatar">我</div>`
      : msg.senderAvatar
        ? `<div class="botgroup-msg-avatar">${renderAvatarHtml(msg.senderAvatar, msg.senderBotId || msg.senderName, 30, { preferStatic: true })}</div>`
        : `<div class="botgroup-msg-avatar">${escapeHtml((msg.senderName || "B").slice(0, 1))}</div>`;

    const rolePill = msg.senderRole
      ? `<span class="botgroup-pill tone-primary">${escapeHtml(ROLE_LABELS[msg.senderRole] || msg.senderRole)}</span>`
      : "";
    const wfPill = msg.workflowTag
      ? `<span class="botgroup-pill">#${escapeHtml(msg.workflowTag)}</span>`
      : "";
    const modelMeta = msg.senderModel ? `<span>${escapeHtml(msg.senderModel)}</span>` : "";

    const relatedWf = msg.workflowId
      ? state.activeWorkflows.find((w) => w.id === msg.workflowId)
        || state.recentWorkflows.find((w) => w.id === msg.workflowId)
      : null;

    const actionButtons = [];
    if (msg.artifactRef) {
      actionButtons.push(
        `<button type="button" class="botgroup-btn" data-bg-action="open-artifacts" data-workflow-id="${escapeHtml(msg.artifactRef.workflowId)}" data-artifact="${escapeHtml(msg.artifactRef.name)}">${escapeHtml(msg.artifactRef.label || "查看产物")}</button>`,
      );
    }
    if (
      relatedWf?.pendingGate
      && ((msg.kind === "spec_card" && relatedWf.pendingGate.type === "spec_approval")
        || (msg.kind === "deploy_plan" && relatedWf.pendingGate.type === "deploy_approval")
        || (msg.kind === "approval_card" && relatedWf.pendingGate.type === "human_intervention"))
    ) {
      actionButtons.push(renderWorkflowQuickGateButtons(relatedWf));
    }

    const handoffs = Array.isArray(msg.meta?.handoffs) ? msg.meta.handoffs : [];
    const handoffsHtml = handoffs.length > 0
      ? `
        <div class="botgroup-handoff-list" aria-label="已转交协作">
          ${handoffs.map((h) => `
            <div class="botgroup-handoff-item">
              <span class="botgroup-handoff-arrow" aria-hidden="true">→</span>
              <span class="botgroup-handoff-target">@${escapeHtml(h.handle || h.botId || "")}</span>
              ${h.task ? `<span class="botgroup-handoff-task">${escapeHtml(h.task)}</span>` : ""}
            </div>
          `).join("")}
        </div>
      `
      : "";
    const askUserHtml = msg.meta?.askUser
      ? `<div class="botgroup-ask-user-pill">等待你的决策与回复</div>`
      : "";

    return `
      <div class="botgroup-msg sender-${escapeHtml(msg.senderType)} kind-${escapeHtml(msg.kind)}${msg.meta?.askUser ? " is-ask-user" : ""}">
        ${avatarHtml}
        <div class="botgroup-msg-body">
          <div class="botgroup-msg-head">
            <span class="botgroup-msg-sender">${escapeHtml(msg.senderName)}</span>
            ${rolePill}
            ${wfPill}
            ${modelMeta}
            <span>${escapeHtml(formatTime(msg.createdAt))}</span>
          </div>
          <div class="botgroup-msg-card">
            ${askUserHtml}
            <div class="markdown-body" ${queueMdSlot(msg.content || "")}></div>
            ${handoffsHtml}
            ${actionButtons.length > 0 ? `<div class="botgroup-card-actions">${actionButtons.join("")}</div>` : ""}
          </div>
        </div>
      </div>
    `;
  }

  function closeDirPicker() {
    state.dirPicker.open = false;
    state.dirPicker.loading = false;
    state.dirPicker.requestId += 1;
    state.dirPicker.error = "";
    syncDirPickerDom();
  }

  /** 仅局部刷新项目目录选择器区域，确保用户正在编辑的群名、成员勾选状态不被重置。 */
  function syncDirPickerDom() {
    const slot = hostEl()?.querySelector("#botgroupDirPickerSlot");
    if (!slot) return;
    if (!state.dirPicker.open) {
      slot.hidden = true;
      slot.innerHTML = "";
      return;
    }
    slot.hidden = false;
    slot.innerHTML = renderBotGroupDirPickerHtml(state.dirPicker, escapeHtml);
  }

  function renderModal() {
    if (!state.modal) return "";
    const modal = state.modal;

    if (modal.type === "group_editor") {
      const editing = modal.group || null;
      const memberMap = new Map((editing?.members || []).map((m) => [m.botId, m]));
      const memberRows = state.allBots.map((bot) => {
        const bound = memberMap.get(bot.id);
        const checked = bound ? "checked" : "";
        const role = bound?.role || "specialist";
        const handle = bound?.handle || bot.id;
        const focus = bound?.focus || bot.description || "";
        const avatarHtml = bot.avatar
          ? renderAvatarHtml(bot.avatar, bot.id, 24)
          : escapeHtml((bot.name || "B").slice(0, 1));
        return `
          <div class="botgroup-member-picker-row" data-bot-row="${escapeHtml(bot.id)}" data-bot-handle="${escapeHtml(handle)}">
            <input type="checkbox" class="bg-member-check" value="${escapeHtml(bot.id)}" ${checked}>
            <span class="botgroup-member-picker-avatar">${avatarHtml}</span>
            <div class="botgroup-member-picker-info">
              <strong>${escapeHtml(bot.name)}</strong>
              <div class="botgroup-list-sub">${escapeHtml(bot.model || bot.provider || "")}</div>
            </div>
            <select class="bg-member-role" aria-label="成员角色">
              ${Object.entries(ROLE_LABELS).map(([k, v]) => `<option value="${k}" ${role === k ? "selected" : ""}>${v}</option>`).join("")}
            </select>
            <input type="text" class="bg-member-focus" value="${escapeHtml(focus)}" maxlength="300" placeholder="填写该成员的职能与专长（如：负责前端交互与样式、负责后端接口与数据库）" aria-label="成员职能与专长">
          </div>
        `;
      }).join("");

      const orch = editing?.orchestration || {};
      const dep = editing?.deployProfile || {};
      const hasAdvancedConfig = Boolean(
        editing?.description
        || (dep.precheckCommands && dep.precheckCommands.length > 0)
        || (dep.deployCommands && dep.deployCommands.length > 0)
        || (dep.healthCheckCommands && dep.healthCheckCommands.length > 0)
        || dep.healthCheckUrl
        || (dep.rollbackCommands && dep.rollbackCommands.length > 0),
      );
      return `
        <div class="botgroup-modal-backdrop" data-bg-backdrop="true">
          <div class="botgroup-modal" role="dialog" aria-modal="true">
            <div class="botgroup-modal-head">
              <span class="botgroup-modal-title">${editing ? "编辑BOT群" : "新建BOT群"}</span>
              <button type="button" class="botgroup-btn" data-bg-action="close-modal">关闭</button>
            </div>
            <form class="botgroup-modal-body" data-bg-form="group-editor">
              <div class="botgroup-field">
                <label>群名称</label>
                <input name="name" required value="${escapeHtml(editing?.name || "")}" placeholder="例如：核心研发协作群">
              </div>
              <div class="botgroup-field">
                <label>项目目录（可选）</label>
                <div class="botgroup-dir-input-row">
                  <input id="botgroupWorkspaceInput" name="workspacePath" value="${escapeHtml(editing?.workspacePath || "")}" placeholder="点击右侧选择目录，或直接输入仓库绝对路径">
                  <button type="button" class="botgroup-btn" data-bg-action="open-dir-picker">选择目录</button>
                </div>
                <div id="botgroupDirPickerSlot" class="botgroup-dir-picker-slot"${state.dirPicker.open ? "" : " hidden"}>${renderBotGroupDirPickerHtml(state.dirPicker, escapeHtml)}</div>
              </div>
              <div class="botgroup-field">
                <label>群成员与职能分工（选 1 位 Lead 作为默认接单人，填写各自职能便于成员自动找人协作）</label>
                <div class="botgroup-member-picker-list">
                  ${memberRows || `<p class="subtle">${escapeHtml(t("请先在「智能体」中创建至少 1 个智能体"))}</p>`}
                </div>
              </div>
              <div class="botgroup-field">
                <label>自主协作设置</label>
                <div class="botgroup-inline-controls">
                  <label class="botgroup-check-row"><input type="checkbox" name="autonomousEnabled" ${orch.autonomousEnabled !== false ? "checked" : ""}><span>允许成员按职能自主找人协作</span></label>
                  <span class="botgroup-inline-kv"><span>单轮接力上限</span><input type="number" name="maxAutonomousHops" min="1" max="30" value="${escapeHtml(orch.maxAutonomousHops ?? 12)}"></span>
                </div>
              </div>
              <div class="botgroup-field">
                <label>团队协作约定（可选）</label>
                <textarea name="guidelines" rows="2" placeholder="可选：用自然语言说明协作偏好，例如「改完代码先跑单测并让评审看一眼；涉及上线发布先询问我」">${escapeHtml(orch.guidelines || "")}</textarea>
              </div>
              <details class="botgroup-advanced-details"${hasAdvancedConfig ? "" : ""}>
                <summary>高级设置（可选：群简介、目标分支与发布命令）</summary>
                <div class="botgroup-advanced-body">
                  <div class="botgroup-field">
                    <label>群简介（可选）</label>
                    <input name="description" value="${escapeHtml(editing?.description || "")}" placeholder="简述该群负责的项目或模块">
                  </div>
                  <div class="botgroup-field">
                    <label>讨论与并发默认参数</label>
                    <div class="botgroup-inline-controls">
                      <label class="botgroup-check-row"><input type="checkbox" name="blindReviewEnabled" ${orch.blindReviewEnabled !== false ? "checked" : ""}><span>开启独立盲评</span></label>
                      <span class="botgroup-inline-kv"><span>互评轮次</span><input type="number" name="maxDiscussionRounds" min="0" max="6" value="${escapeHtml(orch.maxDiscussionRounds ?? 1)}"></span>
                      <span class="botgroup-inline-kv"><span>返工上限</span><input type="number" name="maxReviewRevisions" min="1" max="5" value="${escapeHtml(orch.maxReviewRevisions ?? 3)}"></span>
                      <span class="botgroup-inline-kv"><span>并行上限</span><input type="number" name="maxConcurrentWorkflows" min="1" max="8" value="${escapeHtml(orch.maxConcurrentWorkflows ?? 5)}"></span>
                    </div>
                  </div>
                  <div class="botgroup-field">
                    <label>目标合入分支</label>
                    <input name="targetBranch" value="${escapeHtml(dep.targetBranch || "main")}" placeholder="main">
                  </div>
                  <div class="botgroup-field">
                    <label>预检命令（每行一条，如构建/单测，可选）</label>
                    <textarea name="precheckCommands" rows="2" placeholder="npm test">${escapeHtml((dep.precheckCommands || []).join("\n"))}</textarea>
                  </div>
                  <div class="botgroup-field">
                    <label>发布白名单命令（每行一条；留空则走人工审批上线）</label>
                    <textarea name="deployCommands" rows="2" placeholder="./scripts/deploy.sh">${escapeHtml((dep.deployCommands || []).join("\n"))}</textarea>
                  </div>
                  <div class="botgroup-field">
                    <label>健康检查命令（每行一条，可选）</label>
                    <textarea name="healthCheckCommands" rows="2">${escapeHtml((dep.healthCheckCommands || []).join("\n"))}</textarea>
                  </div>
                  <div class="botgroup-field">
                    <label>健康检查 URL（可选）</label>
                    <input name="healthCheckUrl" value="${escapeHtml(dep.healthCheckUrl || "")}" placeholder="http://127.0.0.1:8787/health">
                  </div>
                  <div class="botgroup-field">
                    <label>失败回滚命令（每行一条，可选）</label>
                    <textarea name="rollbackCommands" rows="2">${escapeHtml((dep.rollbackCommands || []).join("\n"))}</textarea>
                  </div>
                </div>
              </details>
              <div class="botgroup-modal-foot">
                <button type="button" class="botgroup-btn" data-bg-action="close-modal">取消</button>
                <button type="submit" class="botgroup-btn primary">${editing ? "保存群设置" : "创建BOT群"}</button>
              </div>
            </form>
          </div>
        </div>
      `;
    }

    if (modal.type === "start_workflow") {
      const group = currentGroup();
      const devs = (group?.members || []).filter((m) => m.role === "dev" && m.available);
      const showDevSelect = devs.length > 1;
      const singleDevId = devs.length === 1 ? devs[0].botId : "";
      return `
        <div class="botgroup-modal-backdrop" data-bg-backdrop="true">
          <div class="botgroup-modal is-compact" role="dialog" aria-modal="true">
            <div class="botgroup-modal-head">
              <span class="botgroup-modal-title">发起研发需求</span>
              <button type="button" class="botgroup-btn" data-bg-action="close-modal">关闭</button>
            </div>
            <form class="botgroup-modal-body" data-bg-form="start-workflow">
              <div class="botgroup-field">
                <label>需求描述</label>
                <textarea name="prompt" rows="6" required placeholder="直接描述要解决的问题、期望效果和约束条件（默认取首行作为标题）…"></textarea>
              </div>
              ${showDevSelect ? `
                <div class="botgroup-field">
                  <label>负责实现的开发成员</label>
                  <select name="devBotId">
                    ${devs.map((d) => `<option value="${escapeHtml(d.botId)}">${escapeHtml(d.name)} (${escapeHtml(d.model || d.provider || "")})</option>`).join("")}
                  </select>
                </div>
              ` : (singleDevId ? `<input type="hidden" name="devBotId" value="${escapeHtml(singleDevId)}">` : "")}
              <label class="botgroup-check-row">
                <input type="checkbox" name="blindReviewEnabled" ${group?.orchestration?.blindReviewEnabled !== false ? "checked" : ""}>
                <span>先由各成员独立盲评，再汇总形成技术方案</span>
              </label>
              <details class="botgroup-advanced-details is-slim">
                <summary>自定义需求标题（可选，默认取描述首行）</summary>
                <div class="botgroup-advanced-body">
                  <div class="botgroup-field">
                    <input name="title" placeholder="例如：优化右侧菜单栏布局">
                  </div>
                </div>
              </details>
              <div class="botgroup-modal-foot">
                <button type="button" class="botgroup-btn" data-bg-action="close-modal">取消</button>
                <button type="submit" class="botgroup-btn primary">启动研发流水线</button>
              </div>
            </form>
          </div>
        </div>
      `;
    }

    if (modal.type === "gate_note") {
      const label = modal.gateAction === "revise_spec" ? "打回方案补充意见" : "拒绝上线原因";
      return `
        <div class="botgroup-modal-backdrop" data-bg-backdrop="true">
          <div class="botgroup-modal" role="dialog" aria-modal="true">
            <div class="botgroup-modal-head">
              <span class="botgroup-modal-title">${escapeHtml(label)}</span>
              <button type="button" class="botgroup-btn" data-bg-action="close-modal">关闭</button>
            </div>
            <form class="botgroup-modal-body" data-bg-form="gate-note">
              <div class="botgroup-field">
                <label>说明与修改要求</label>
                <textarea name="note" rows="4" required placeholder="请写明需要补充的边界或拒绝原因…"></textarea>
              </div>
              <div class="botgroup-modal-foot">
                <button type="button" class="botgroup-btn" data-bg-action="close-modal">取消</button>
                <button type="submit" class="botgroup-btn primary">确认提交</button>
              </div>
            </form>
          </div>
        </div>
      `;
    }

    if (modal.type === "artifacts") {
      const tabs = [
        { name: "spec.md", label: "技术方案" },
        { name: "blind-opinions.json", label: "盲评意见" },
        { name: "review-history.json", label: "审计历史" },
        { name: "deploy-report.md", label: "上线报告" },
      ];
      const activeName = modal.artifactName || "spec.md";
      const isJson = activeName.endsWith(".json");
      const contentHtml = modal.loading
        ? `<p class="subtle">正在加载产物…</p>`
        : modal.error
          ? `<p class="subtle">${escapeHtml(modal.error)}</p>`
          : isJson
            ? `<pre class="botgroup-artifact-pre">${escapeHtml(modal.content || "")}</pre>`
            : `<div class="markdown-body" ${queueMdSlot(modal.content || "")}></div>`;

      return `
        <div class="botgroup-modal-backdrop" data-bg-backdrop="true">
          <div class="botgroup-modal" role="dialog" aria-modal="true">
            <div class="botgroup-modal-head">
              <span class="botgroup-modal-title">需求产物文档</span>
              <div class="botgroup-header-actions">
                ${modal.content ? `<button type="button" class="botgroup-btn" data-bg-action="copy-artifact">复制</button>` : ""}
                <button type="button" class="botgroup-btn" data-bg-action="close-modal">关闭</button>
              </div>
            </div>
            <div class="botgroup-modal-body">
              <div class="botgroup-artifact-tabs">
                ${tabs.map((tab) => `
                  <button type="button" class="botgroup-btn ${tab.name === activeName ? "primary" : ""}" data-bg-action="switch-artifact" data-artifact="${tab.name}">${tab.label}</button>
                `).join("")}
              </div>
              ${contentHtml}
            </div>
          </div>
        </div>
      `;
    }

    return "";
  }

  function render({ scrollMode = "auto" } = {}) {
    pendingMarkdownSlots = [];
    const host = hostEl();
    if (!host) return;

    // 重建 DOM 前采集原时间线与实时看板滚动锚点，防止任意刷新把用户弹回最顶部。
    const prevLiveScroll = captureLivePanelScrollState(host.querySelector("#botgroupLivePanel"));
    const prevTimeline = host.querySelector(".botgroup-timeline");
    const prevScroll = prevTimeline
      ? {
        scrollTop: prevTimeline.scrollTop,
        scrollHeight: prevTimeline.scrollHeight,
        clientHeight: prevTimeline.clientHeight,
        atBottom: (prevTimeline.scrollHeight - prevTimeline.scrollTop - prevTimeline.clientHeight) <= BOTTOM_STICKY_THRESHOLD_PX,
      }
      : null;

    const prevInput = host.querySelector("#botgroupChatInput");
    const wasFocused = Boolean(prevInput && documentRef.activeElement === prevInput);
    const prevSelStart = prevInput?.selectionStart ?? null;
    const prevSelEnd = prevInput?.selectionEnd ?? null;
    if (prevInput) {
      state.draft = prevInput.value;
    }

    const group = currentGroup();
    const focusedWf = currentFocusedWorkflow();

    const sidebarItems = state.groups.map((g) => {
      const avatars = (g.members || []).slice(0, 3).map((m) => (
        `<span class="botgroup-avatar-chip">${renderAvatarHtml(m.avatar, m.botId, 24)}</span>`
      )).join("");
      const activeBadge = g.stats?.activeWorkflows > 0
        ? `<span class="botgroup-pill tone-primary">${g.stats.activeWorkflows} 进行中</span>`
        : "";
      const gateBadge = g.stats?.pendingGates > 0
        ? `<span class="botgroup-pill tone-warn">${g.stats.pendingGates} 待审批</span>`
        : "";
      return `
        <button type="button" class="botgroup-list-item ${g.id === state.selectedGroupId ? "active" : ""}" data-bg-action="select-group" data-group-id="${escapeHtml(g.id)}">
          <div class="botgroup-avatar-stack">${avatars}</div>
          <div class="botgroup-list-meta">
            <div class="botgroup-list-name">${escapeHtml(g.name)}</div>
            <div class="botgroup-list-sub">
              <span>${g.members?.length || 0} 成员</span>
              ${activeBadge}
              ${gateBadge}
            </div>
          </div>
        </button>
      `;
    }).join("");

    const expandSidebarBtnHtml = state.sidebarCollapsed
      ? `<button type="button" class="botgroup-sidebar-toggle is-expand" data-bg-action="toggle-sidebar" title="展开群列表" aria-label="展开群列表">${renderSidebarToggleIconSvg(true)}</button>`
      : "";

    const showFullOverlay = state.loading && state.groups.length === 0;
    const showMainOverlay = !showFullOverlay && Boolean(group) && (state.loading || state.loadingTimeline);

    let mainHtml = "";
    if (showFullOverlay) {
      mainHtml = "";
    } else if (!group) {
      mainHtml = `
        <div class="botgroup-empty">
          ${expandSidebarBtnHtml}
          <strong>还没有BOT群</strong>
          <span>${escapeHtml(t("将不同职能与模型的智能体拉进同一个群，只需描述需求，成员会按各自专长自主分工、互相接力完成任务。"))}</span>
          <button type="button" class="botgroup-btn primary" data-bg-action="open-create">新建BOT群</button>
        </div>
      `;
    } else {
      const wfChips = state.recentWorkflows.slice(0, 12).map((w) => {
        const meta = STAGE_META[w.stage] || { label: w.stage, tone: "default" };
        return `
          <button type="button" class="botgroup-wf-chip ${state.selectedWorkflowId === w.id ? "active" : ""}" data-bg-action="focus-wf" data-workflow-id="${escapeHtml(w.id)}">
            <span>#${escapeHtml(w.shortTag)} ${escapeHtml(w.title.slice(0, 18))}</span>
            <span class="botgroup-pill tone-${meta.tone}">${escapeHtml(meta.label)}</span>
          </button>
        `;
      }).join("");

      const livePanelInner = renderLivePanelInner();
      state.lastLivePanelSignature = buildLivePanelSignature(livePanelInner);
      const liveBarHtml = `
        <div id="botgroupLivePanel" class="botgroup-live-bar"${state.liveActivities.length > 0 ? "" : " hidden"}>
          ${livePanelInner}
        </div>
      `;

      const memberAvatars = (group.members || []).slice(0, 6).map((m) => (
        `<span class="botgroup-avatar-chip" title="${escapeHtml(`${m.name} (${ROLE_LABELS[m.role] || m.role})${m.focus ? ` · ${m.focus}` : ""}${m.model ? ` · ${m.model}` : ""}`)}">${renderAvatarHtml(m.avatar, m.botId, 24)}</span>`
      )).join("");

      const isBusy = state.liveActivities.length > 0;
      const showInterrupt = isBusy && !state.draft.trim();
      const sendBtnHtml = showInterrupt
        ? `<button type="button" class="session-send-button is-interrupt" data-bg-action="interrupt-group" title="停止协作" aria-label="停止协作"><svg class="session-stop-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="2"></rect></svg></button>`
        : `<button type="button" class="session-send-button" data-bg-action="send-message" title="发送消息" aria-label="发送消息"${state.sending ? " disabled" : ""}><svg class="session-send-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5"></path><path d="m5 12 7-7 7 7"></path></svg></button>`;

      const placeholder = focusedWf
        ? `在 #${focusedWf.shortTag} 中发言，输入 @ 提及成员，Enter 发送`
        : `直接描述需求，群成员将按职能自主协作；输入 @ 可指定成员，Enter 发送`;

      const showJumpBottom = !state.autoFollowBottom || state.unreadNewCount > 0;
      const jumpBottomLabel = state.unreadNewCount > 0
        ? `↓ ${state.unreadNewCount} 条新消息`
        : "↓ 回到底部";

      mainHtml = `
        <div class="botgroup-header">
          <div class="botgroup-header-leading">
            ${expandSidebarBtnHtml}
            <div class="botgroup-header-info">
              <div class="botgroup-header-title-row">
                <span class="botgroup-header-title">${escapeHtml(group.name)}</span>
                <div class="botgroup-avatar-stack">${memberAvatars}</div>
              </div>
              <div class="botgroup-header-sub">${escapeHtml(group.workspacePath || group.description || "未绑定仓库目录")}</div>
            </div>
          </div>
          <div class="botgroup-header-actions">
            <button type="button" class="botgroup-btn" data-bg-action="reset-context" title="清空成员会话上下文并保留聊天记录，适合切到全新话题">新话题</button>
            <button type="button" class="botgroup-btn" data-bg-action="open-edit">群设置</button>
            <button type="button" class="botgroup-btn danger" data-bg-action="delete-group">删除</button>
          </div>
        </div>
        ${group.diversityHint ? `<div class="botgroup-diversity-banner">${escapeHtml(group.diversityHint)}</div>` : ""}
        ${state.recentWorkflows.length > 0 ? `
          <div class="botgroup-workflow-bar">
            <button type="button" class="botgroup-wf-chip ${!state.selectedWorkflowId ? "active" : ""}" data-bg-action="focus-wf" data-workflow-id="">全部动态</button>
            ${wfChips}
          </div>
        ` : ""}
        ${renderStageStrip(focusedWf)}
        <div class="botgroup-timeline-wrap">
          <div class="botgroup-timeline">
            ${state.hasMore ? `<button type="button" class="botgroup-btn botgroup-load-more" data-bg-action="load-older">加载更早消息</button>` : ""}
            ${state.messages.length > 0 ? state.messages.map(renderMessage).join("") : (showMainOverlay ? "" : `<div class="botgroup-empty">暂无消息。直接描述你的需求或问题，群成员将按各自职能自主分工与接力协作，也可以输入 @ 指定成员。</div>`)}
          </div>
          <button type="button" id="botgroupScrollBottomBtn" class="botgroup-scroll-bottom-btn" data-bg-action="scroll-bottom"${showJumpBottom ? "" : " hidden"}>${escapeHtml(jumpBottomLabel)}</button>
        </div>
        ${liveBarHtml}
        <div class="session-input-bar botgroups-input-bar">
          <div class="session-input-box">
            <div id="botgroupMentionPopover" class="botgroup-mention-popover" role="listbox" aria-label="选择群成员"${state.mention.open ? "" : " hidden"}>${renderMentionPopoverInner()}</div>
            <div class="session-composer-body">
              <textarea id="botgroupChatInput" rows="1" placeholder="${escapeHtml(placeholder)}">${escapeHtml(state.draft)}</textarea>
            </div>
            <div class="session-composer-toolbar">
              <div class="botgroups-composer-left">
                <button type="button" class="botgroup-composer-tool-btn is-at" data-bg-action="trigger-mention" title="提及成员 (@)" aria-label="提及成员">@</button>
                ${focusedWf ? `<button type="button" class="botgroup-focus-chip" data-bg-action="focus-wf" data-workflow-id="" title="点击退出聚焦">#${escapeHtml(focusedWf.shortTag)} ×</button>` : ""}
              </div>
              ${sendBtnHtml}
            </div>
          </div>
        </div>
      `;
    }

    host.innerHTML = `
      <div class="botgroups-workbench${state.sidebarCollapsed ? " is-sidebar-collapsed" : ""}">
        <aside class="botgroups-sidebar" aria-hidden="${state.sidebarCollapsed ? "true" : "false"}">
          <div class="botgroups-sidebar-head">
            <span class="botgroups-sidebar-title">BOT群</span>
            <div class="botgroups-sidebar-head-actions">
              <button type="button" class="icon-button" data-bg-action="open-create" title="新建BOT群" aria-label="新建BOT群">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"></path></svg>
              </button>
              <button type="button" class="botgroup-sidebar-toggle" data-bg-action="toggle-sidebar" title="收起群列表" aria-label="收起群列表">${renderSidebarToggleIconSvg(false)}</button>
            </div>
          </div>
          <div class="botgroups-sidebar-list">
            ${sidebarItems || (showFullOverlay ? "" : `<p class="subtle">暂无BOT群</p>`)}
          </div>
        </aside>
        <section class="botgroups-main">
          ${mainHtml}
          ${showMainOverlay ? renderUnifiedOverlay({ mainOnly: true, label: "正在加载群消息" }) : ""}
        </section>
        ${showFullOverlay ? renderUnifiedOverlay({ mainOnly: false, label: "正在加载BOT群" }) : ""}
      </div>
      ${renderModal()}
    `;

    hydrateMarkdownSlots(host);
    hydrateTaskBotAvatarMedia(host, requestBlob);
    syncLiveTickTimer();
    restoreLivePanelScrollState(host.querySelector("#botgroupLivePanel"), prevLiveScroll);

    // 重建后按语义恢复或自动贴底滚动。
    const nextTimeline = host.querySelector(".botgroup-timeline");
    if (nextTimeline) {
      if (scrollMode === "bottom" || (scrollMode === "auto" && state.autoFollowBottom && (!prevScroll || prevScroll.atBottom))) {
        scrollTimelineToBottom();
      } else if (scrollMode === "preserve-older" && prevScroll) {
        const delta = nextTimeline.scrollHeight - prevScroll.scrollHeight;
        nextTimeline.scrollTop = Math.max(0, prevScroll.scrollTop + delta);
      } else if (prevScroll) {
        nextTimeline.scrollTop = prevScroll.scrollTop;
      }
      syncScrollBottomButtonDom();
    }

    const nextInput = host.querySelector("#botgroupChatInput");
    if (nextInput) {
      autoSizeTextarea(nextInput);
      if (wasFocused && !state.modal) {
        nextInput.focus();
        if (prevSelStart !== null && prevSelEnd !== null) {
          try {
            nextInput.setSelectionRange(prevSelStart, prevSelEnd);
          } catch {}
        }
      }
    }
    bindEvents(host);
  }

  async function openArtifactModal(workflowId, artifactName = "spec.md") {
    state.modal = { type: "artifacts", workflowId, artifactName, loading: true, content: "", error: "" };
    render();
    try {
      const resp = await requestJson(
        `botgroups/${encodeURIComponent(state.selectedGroupId)}/workflows/${encodeURIComponent(workflowId)}/artifacts/${encodeURIComponent(artifactName)}`,
      );
      if (state.modal?.type === "artifacts" && state.modal.artifactName === artifactName) {
        state.modal.loading = false;
        state.modal.content = resp?.artifact?.content || "";
        render();
      }
    } catch (error) {
      if (state.modal?.type === "artifacts" && state.modal.artifactName === artifactName) {
        state.modal.loading = false;
        state.modal.error = error?.message || "该产物尚未生成";
        render();
      }
    }
  }

  async function submitGate(workflowId, action, note = "") {
    try {
      await requestJson(
        `botgroups/${encodeURIComponent(state.selectedGroupId)}/workflows/${encodeURIComponent(workflowId)}/gate`,
        {
          method: "POST",
          body: JSON.stringify({ action, ...(note ? { note } : {}) }),
        },
      );
      notify?.("操作已提交", "info");
      await syncIncremental();
    } catch (error) {
      notify?.(error?.message || "提交操作失败", "error");
    }
  }

  async function handleSendMessage(host) {
    const input = host.querySelector("#botgroupChatInput");
    const content = (input?.value || "").trim();
    if (!content || !state.selectedGroupId || state.sending) return;
    closeMentionPopover();
    state.sending = true;
    state.draft = "";
    if (input) {
      input.value = "";
      autoSizeTextarea(input);
    }
    try {
      await requestJson(`botgroups/${encodeURIComponent(state.selectedGroupId)}/messages`, {
        method: "POST",
        body: JSON.stringify({
          content,
          ...(state.selectedWorkflowId ? { workflowId: state.selectedWorkflowId } : {}),
        }),
      });
      state.autoFollowBottom = true;
      state.unreadNewCount = 0;
      await syncIncremental();
    } catch (error) {
      state.draft = content;
      if (input) {
        input.value = content;
        autoSizeTextarea(input);
      }
      notify?.(error?.message || "发送失败", "error");
    } finally {
      state.sending = false;
      render({ scrollMode: state.autoFollowBottom ? "bottom" : "preserve" });
    }
  }

  function bindEvents(host) {
    if (host.dataset.bgBound === "1") return;
    host.dataset.bgBound = "1";

    host.addEventListener("scroll", (event) => {
      const target = event.target;
      if (target?.getAttribute?.("data-bg-live-scroll")) {
        const key = target.getAttribute("data-bg-live-scroll");
        const canScroll = target.scrollHeight > target.clientHeight + 2;
        if (canScroll) {
          const atBottom = (target.scrollHeight - target.scrollTop - target.clientHeight) <= LIVE_SCROLL_STICKY_PX;
          setLiveScrollFollow(key, atBottom);
        }
        return;
      }
      if (!target?.classList?.contains?.("botgroup-timeline")) return;
      const nearBottom = isTimelineNearBottom();
      state.autoFollowBottom = nearBottom;
      if (nearBottom && state.unreadNewCount > 0) {
        state.unreadNewCount = 0;
      }
      syncScrollBottomButtonDom();
    }, true);

    host.addEventListener("input", (event) => {
      if (event.target?.id !== "botgroupChatInput") return;
      const textarea = event.target;
      state.draft = textarea.value;
      autoSizeTextarea(textarea);
      updateMentionFromTextarea(textarea);
    });

    host.addEventListener("click", (event) => {
      if (event.target?.id === "botgroupChatInput") {
        updateMentionFromTextarea(event.target);
      }
    });

    // 悬停同步高亮项，鼠标和键盘切换丝滑衔接。
    host.addEventListener("mousemove", (event) => {
      const opt = event.target?.closest?.("[data-bg-mention-index]");
      if (!opt || !state.mention.open) return;
      const idx = Number(opt.dataset.bgMentionIndex);
      if (Number.isInteger(idx) && idx !== state.mention.activeIndex) {
        state.mention.activeIndex = idx;
        syncMentionPopoverDom();
      }
    });

    // 使用 mousedown preventDefault 避免点击浮层选项时导致 textarea 失焦。
    host.addEventListener("mousedown", (event) => {
      const opt = event.target?.closest?.("[data-bg-mention-index]");
      if (!opt) return;
      event.preventDefault();
      const idx = Number(opt.dataset.bgMentionIndex);
      if (Number.isInteger(idx)) {
        applyMentionSelection(idx);
      }
    });

    host.addEventListener("keydown", (event) => {
      if (event.target?.id !== "botgroupChatInput") return;
      if (event.isComposing) return;

      if (state.mention.open && state.mention.items.length > 0) {
        if (event.key === "ArrowDown") {
          event.preventDefault();
          state.mention.activeIndex = (state.mention.activeIndex + 1) % state.mention.items.length;
          syncMentionPopoverDom();
          return;
        }
        if (event.key === "ArrowUp") {
          event.preventDefault();
          state.mention.activeIndex =
            (state.mention.activeIndex - 1 + state.mention.items.length) % state.mention.items.length;
          syncMentionPopoverDom();
          return;
        }
        if (event.key === "Enter" || event.key === "Tab") {
          event.preventDefault();
          applyMentionSelection(state.mention.activeIndex);
          return;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          closeMentionPopover();
          return;
        }
      }

      // 与会话页和小助手一致：Enter 发送，Shift+Enter 换行。
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        void handleSendMessage(host);
      }
    });

    host.addEventListener("keyup", (event) => {
      if (event.target?.id !== "botgroupChatInput") return;
      if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
        updateMentionFromTextarea(event.target);
      }
    });

    host.addEventListener("click", async (event) => {
      const backdrop = event.target?.closest?.("[data-bg-backdrop='true']");
      if (backdrop && event.target === backdrop) {
        state.dirPicker.open = false;
        state.modal = null;
        render({ scrollMode: "preserve" });
        return;
      }

      if (
        state.mention.open
        && !event.target?.closest?.("#botgroupMentionPopover")
        && event.target?.id !== "botgroupChatInput"
        && !event.target?.closest?.("[data-bg-action='trigger-mention']")
      ) {
        closeMentionPopover();
      }

      const btn = event.target?.closest?.("[data-bg-action]");
      if (!btn) return;
      const action = btn.dataset.bgAction;

      if (action === "toggle-sidebar") {
        state.sidebarCollapsed = !state.sidebarCollapsed;
        writeSidebarCollapsedPref(windowRef, state.sidebarCollapsed);
        render({ scrollMode: "preserve" });
        return;
      }
      if (action === "scroll-bottom") {
        scrollTimelineToBottom({ smooth: true });
        return;
      }
      if (action === "toggle-live-trace") {
        const key = btn.dataset.liveKey || "";
        const sessionId = btn.dataset.sessionId || "";
        if (!key) return;
        if (state.expandedLiveKeys.has(key)) {
          state.expandedLiveKeys.delete(key);
        } else {
          state.expandedLiveKeys.add(key);
          // 首次或重新展开流水时自动滚到最底部显示最新动作与摘要。
          setLiveScrollFollow("rows", true);
          setLiveScrollFollow(`steps:${key}`, true);
          setLiveScrollFollow(`reasoning:${key}`, true);
          setLiveScrollFollow(`preview:${key}`, true);
          if (sessionId) {
            void refreshActiveLiveTraces({ forceSessionId: sessionId });
          }
        }
        syncLivePanelDom({ force: true });
        syncLiveTickTimer();
        return;
      }

      if (action === "trigger-mention") {
        const textarea = host.querySelector("#botgroupChatInput");
        if (!textarea) return;
        const pos = textarea.selectionStart ?? textarea.value.length;
        const before = textarea.value.slice(0, pos);
        const after = textarea.value.slice(textarea.selectionEnd ?? pos);
        const needsSpace = before.length > 0 && !/[\s,，。:：;；(（]$/.test(before);
        const prefix = needsSpace ? " @" : "@";
        textarea.value = `${before}${prefix}${after}`;
        state.draft = textarea.value;
        const nextPos = before.length + prefix.length;
        textarea.focus();
        textarea.setSelectionRange(nextPos, nextPos);
        autoSizeTextarea(textarea);
        updateMentionFromTextarea(textarea);
        return;
      }
      if (action === "open-dir-picker") {
        if (state.dirPicker.open) {
          closeDirPicker();
          return;
        }
        const currentInputPath = host.querySelector("#botgroupWorkspaceInput")?.value || "";
        await openBotGroupDirPicker({
          picker: state.dirPicker,
          requestJson,
          currentInputPath,
          onUpdate: syncDirPickerDom,
        });
        return;
      }
      if (action === "dir-enter") {
        const nextPath = btn.dataset.dirPath || "";
        if (nextPath) {
          await loadBotGroupDirListing({
            picker: state.dirPicker,
            requestJson,
            targetPath: nextPath,
            onUpdate: syncDirPickerDom,
          });
        }
        return;
      }
      if (action === "dir-up") {
        if (state.dirPicker.parentPath) {
          await loadBotGroupDirListing({
            picker: state.dirPicker,
            requestJson,
            targetPath: state.dirPicker.parentPath,
            onUpdate: syncDirPickerDom,
          });
        }
        return;
      }
      if (action === "dir-confirm") {
        const input = host.querySelector("#botgroupWorkspaceInput");
        if (input && state.dirPicker.path) {
          input.value = state.dirPicker.path;
        }
        closeDirPicker();
        return;
      }
      if (action === "dir-close") {
        closeDirPicker();
        return;
      }

      if (action === "close-modal") {
        state.dirPicker.open = false;
        state.modal = null;
        render({ scrollMode: "preserve" });
        return;
      }
      if (action === "open-create") {
        await loadGroupsAndBots().catch(() => undefined);
        state.dirPicker = createBotGroupDirPickerState();
        state.modal = { type: "group_editor", group: null };
        render({ scrollMode: "preserve" });
        return;
      }
      if (action === "open-edit") {
        await loadGroupsAndBots().catch(() => undefined);
        state.dirPicker = createBotGroupDirPickerState();
        state.modal = { type: "group_editor", group: currentGroup() };
        render({ scrollMode: "preserve" });
        return;
      }
      if (action === "select-group") {
        const nextId = btn.dataset.groupId || "";
        if (nextId && nextId !== state.selectedGroupId) {
          closeMentionPopover();
          closeStream();
          state.selectedGroupId = nextId;
          state.selectedWorkflowId = "";
          state.draft = "";
          state.timeline = null;
          state.messages = [];
          state.latestSeq = 0;
          state.hasMore = false;
          state.activeWorkflows = [];
          state.recentWorkflows = [];
          state.liveActivities = [];
          state.autoFollowBottom = true;
          state.unreadNewCount = 0;
          const seq = ++state.timelineLoadSeq;
          state.loadingTimeline = true;
          render({ scrollMode: "preserve" });
          try {
            await loadTimeline(nextId, { expectedSeq: seq });
          } catch (error) {
            if (seq === state.timelineLoadSeq) {
              notify?.(error?.message || "加载群消息失败", "error");
            }
          } finally {
            if (seq === state.timelineLoadSeq) {
              state.loadingTimeline = false;
              render({ scrollMode: "bottom" });
            }
          }
        }
        return;
      }
      if (action === "focus-wf") {
        state.selectedWorkflowId = btn.dataset.workflowId || "";
        state.autoFollowBottom = true;
        state.unreadNewCount = 0;
        const seq = ++state.timelineLoadSeq;
        state.loadingTimeline = true;
        render({ scrollMode: "preserve" });
        try {
          await loadTimeline(state.selectedGroupId, { expectedSeq: seq });
        } catch (error) {
          if (seq === state.timelineLoadSeq) {
            notify?.(error?.message || "加载需求消息失败", "error");
          }
        } finally {
          if (seq === state.timelineLoadSeq) {
            state.loadingTimeline = false;
            render({ scrollMode: "bottom" });
          }
        }
        return;
      }
      if (action === "load-older") {
        await loadOlderMessages();
        return;
      }
      if (action === "send-message") {
        await handleSendMessage(host);
        return;
      }
      if (action === "open-start-wf") {
        closeMentionPopover();
        state.modal = { type: "start_workflow" };
        render();
        return;
      }
      if (action === "open-artifacts") {
        await openArtifactModal(btn.dataset.workflowId, btn.dataset.artifact || "spec.md");
        return;
      }
      if (action === "switch-artifact" && state.modal?.type === "artifacts") {
        await openArtifactModal(state.modal.workflowId, btn.dataset.artifact);
        return;
      }
      if (action === "copy-artifact" && state.modal?.type === "artifacts") {
        await copyText?.(state.modal.content || "");
        notify?.("已复制产物内容", "info");
        return;
      }
      if (action === "gate") {
        await submitGate(btn.dataset.workflowId, btn.dataset.gateAction);
        return;
      }
      if (action === "gate-note") {
        state.modal = {
          type: "gate_note",
          workflowId: btn.dataset.workflowId,
          gateAction: btn.dataset.gateAction,
        };
        render();
        return;
      }
      if (action === "resolve-approval") {
        try {
          await requestJson(
            `botgroups/${encodeURIComponent(state.selectedGroupId)}/workflows/${encodeURIComponent(btn.dataset.workflowId)}/approvals/${encodeURIComponent(btn.dataset.approvalId)}`,
            {
              method: "POST",
              body: JSON.stringify({ decision: btn.dataset.decision }),
            },
          );
          notify?.("审批已处理", "info");
          await syncIncremental();
        } catch (error) {
          notify?.(error?.message || "审批处理失败", "error");
        }
        return;
      }
      if (action === "reset-context") {
        if (!state.selectedGroupId) return;
        try {
          await requestJson(`botgroups/${encodeURIComponent(state.selectedGroupId)}/reset-context`, {
            method: "POST",
            body: JSON.stringify({}),
          });
          notify?.("已开启新话题，成员上下文已重置", "info");
          await syncIncremental();
        } catch (error) {
          notify?.(error?.message || "重置上下文失败", "error");
        }
        return;
      }
      if (action === "interrupt-wf" || action === "interrupt-group") {
        try {
          await requestJson(`botgroups/${encodeURIComponent(state.selectedGroupId)}/interrupt`, {
            method: "POST",
            body: JSON.stringify(action === "interrupt-wf" ? { workflowId: btn.dataset.workflowId } : {}),
          });
          notify?.("已发送打断指令", "info");
          await syncIncremental();
        } catch (error) {
          notify?.(error?.message || "打断失败", "error");
        }
        return;
      }
      if (action === "delete-group") {
        const group = currentGroup();
        if (!group) return;
        const confirmed = confirmAction
          ? await confirmAction({ title: "删除BOT群", message: `确认删除「${group.name}」及其群聊与产物记录吗？`, danger: true })
          : windowRef.confirm(`确认删除「${group.name}」？`);
        if (!confirmed) return;
        try {
          await requestJson(`botgroups/${encodeURIComponent(group.id)}`, { method: "DELETE" });
          state.selectedGroupId = "";
          state.selectedWorkflowId = "";
          await loadGroupsAndBots();
          await loadTimeline(state.selectedGroupId);
          render();
          notify?.("BOT群已删除", "info");
        } catch (error) {
          notify?.(error?.message || "删除BOT群失败", "error");
        }
      }
    });

    host.addEventListener("change", (event) => {
      const rootSelect = event.target?.closest?.("[data-bg-dir-root='1']");
      if (!rootSelect || !state.dirPicker.open) return;
      const nextRoot = rootSelect.value;
      if (nextRoot) {
        void loadBotGroupDirListing({
          picker: state.dirPicker,
          requestJson,
          targetPath: nextRoot,
          onUpdate: syncDirPickerDom,
        });
      }
    });

    host.addEventListener("submit", async (event) => {
      const form = event.target?.closest?.("[data-bg-form]");
      if (!form) return;
      event.preventDefault();
      const formKind = form.dataset.bgForm;

      if (formKind === "group-editor") {
        const fd = new FormData(form);
        const members = [];
        for (const row of form.querySelectorAll("[data-bot-row]")) {
          const check = row.querySelector(".bg-member-check");
          if (!check?.checked) continue;
          const focusInput = row.querySelector(".bg-member-focus");
          members.push({
            botId: check.value,
            role: row.querySelector(".bg-member-role")?.value || "specialist",
            handle: row.dataset.botHandle || check.value,
            focus: String(focusInput?.value ?? row.dataset.botFocus ?? "").trim(),
          });
        }
        const rawHops = Number(fd.get("maxAutonomousHops"));
        const rawRounds = Number(fd.get("maxDiscussionRounds"));
        const rawRevisions = Number(fd.get("maxReviewRevisions"));
        const rawConcurrent = Number(fd.get("maxConcurrentWorkflows"));
        const payload = {
          name: String(fd.get("name") || "").trim(),
          description: String(fd.get("description") || "").trim(),
          workspacePath: String(fd.get("workspacePath") || "").trim() || undefined,
          members,
          orchestration: {
            autonomousEnabled: Boolean(fd.get("autonomousEnabled")),
            maxAutonomousHops: Number.isFinite(rawHops) && rawHops >= 1 ? rawHops : 12,
            guidelines: String(fd.get("guidelines") || "").trim(),
            blindReviewEnabled: Boolean(fd.get("blindReviewEnabled")),
            maxDiscussionRounds: Number.isFinite(rawRounds) ? rawRounds : 1,
            maxReviewRevisions: Number.isFinite(rawRevisions) && rawRevisions >= 1 ? rawRevisions : 3,
            maxConcurrentWorkflows: Number.isFinite(rawConcurrent) && rawConcurrent >= 1 ? rawConcurrent : 5,
          },
          deployProfile: {
            targetBranch: String(fd.get("targetBranch") || "main").trim() || "main",
            precheckCommands: splitLines(fd.get("precheckCommands")),
            deployCommands: splitLines(fd.get("deployCommands")),
            healthCheckCommands: splitLines(fd.get("healthCheckCommands")),
            healthCheckUrl: String(fd.get("healthCheckUrl") || "").trim() || undefined,
            rollbackCommands: splitLines(fd.get("rollbackCommands")),
          },
        };
        try {
          const editing = state.modal?.group;
          const resp = editing
            ? await requestJson(`botgroups/${encodeURIComponent(editing.id)}`, {
              method: "PATCH",
              body: JSON.stringify(payload),
            })
            : await requestJson("botgroups", {
              method: "POST",
              body: JSON.stringify(payload),
            });
          state.dirPicker.open = false;
          state.modal = null;
          await loadGroupsAndBots();
          if (resp?.group?.id) state.selectedGroupId = resp.group.id;
          await loadTimeline(state.selectedGroupId);
          render({ scrollMode: "bottom" });
          notify?.(editing ? "群设置已保存" : "BOT群已创建", "info");
        } catch (error) {
          notify?.(error?.message || "保存BOT群失败", "error");
        }
        return;
      }

      if (formKind === "start-workflow") {
        const fd = new FormData(form);
        try {
          const resp = await requestJson(`botgroups/${encodeURIComponent(state.selectedGroupId)}/workflows`, {
            method: "POST",
            body: JSON.stringify({
              title: String(fd.get("title") || "").trim() || undefined,
              prompt: String(fd.get("prompt") || "").trim(),
              devBotId: String(fd.get("devBotId") || "").trim() || undefined,
              blindReviewEnabled: Boolean(fd.get("blindReviewEnabled")),
            }),
          });
          state.modal = null;
          if (resp?.workflow?.id) {
            state.selectedWorkflowId = resp.workflow.id;
          }
          state.autoFollowBottom = true;
          state.unreadNewCount = 0;
          await loadTimeline(state.selectedGroupId);
          render({ scrollMode: "bottom" });
          notify?.("已启动研发需求流水线", "info");
        } catch (error) {
          notify?.(error?.message || "发起需求失败", "error");
        }
        return;
      }

      if (formKind === "gate-note" && state.modal?.type === "gate_note") {
        const fd = new FormData(form);
        const note = String(fd.get("note") || "").trim();
        const { workflowId, gateAction } = state.modal;
        state.modal = null;
        render();
        await submitGate(workflowId, gateAction, note);
      }
    });
  }

  return {
    load,
    deactivate,
  };
}
