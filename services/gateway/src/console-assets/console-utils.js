import { questionIndex, inputQuestionView } from "./console-input-request.js?v=structured-questions-20261016-schedule-recovery-20261020-question-collapse-20261201";
import {
  messageContextSignature,
  normalizeMessageAttachments,
  normalizeMessageWorkspaceFileRefs,
} from "./console-session-message-context.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
import { normalizeAssistantContentBlocks } from "./console-inline-visualization.js";
import { antigravityEventView } from "./console-antigravity-events.js?v=process-plan-20261127-deveco-code-20261127";
import { contextCompactionView, compactionAdvisoryView, isCompactionAdvisory } from "./console-context-compaction.js";
import {
  isAssistantSession,
  sessionGroupKey,
  sessionGroupTitle,
} from "./console-session-type.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-console-whitespace-20261019-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
import {
  applyScheduleDraftUpdate,
  scheduleDraftSearchTerms,
  scheduleDraftViewFromEvent,
} from "./console-schedule-drafts.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-provider-dialog-system-channels-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-provider-select-20261105-antigravity-20261121";
import {
  scheduleRunResultSearchTerms,
  scheduleRunResultViewFromEvent,
} from "./console-schedule-run-results.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
import { getConsoleLocale, tf } from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
import {
  agentTimelineCoveredTurnIds,
  agentTimelineViews,
  hasAgentTimelineEntries,
} from "./console-agent-timeline.js?v=console-agent-timeline-20260907-schedule-recovery-20261020-app-event-policy-20261021-process-tones-20261030-agent-launch-20261102";

import { structuredEventFields } from "./console-agent-tool-detail.js?v=app-event-policy-20261021-process-tones-20261030";
import { claudeToolView } from "./console-claude-tool-detail.js?v=claude-details-20261028-process-tones-20261030-agent-launch-20261102";

export const UI_TIME_ZONE = "Asia/Shanghai";

export function isSessionLocalFileHref(hrefValue, workspacePathValue) {
  let href = String(hrefValue || "").trim();
  const workspacePath = String(workspacePathValue || "").trim();
  if (!href || !workspacePath || href.startsWith("#") || href.startsWith("?")) {
    return false;
  }
  try {
    href = decodeURIComponent(href);
  } catch {
    return false;
  }
  if (/^file:\/\//i.test(href)) {
    return true;
  }

  const windowsHref = /^[A-Za-z]:[\\/]/.test(href);
  const relativeLocationHref = /^[^/\\]+\.[A-Za-z\d][A-Za-z\d._-]*:\d+(?::\d+)?$/i.test(href);
  const scheme = href.match(/^([A-Za-z][A-Za-z\d+.-]*):/);
  if (scheme && !windowsHref && !relativeLocationHref) {
    return false;
  }

  const windowsWorkspace = /^[A-Za-z]:[\\/]/.test(workspacePath);
  if (windowsHref || windowsWorkspace) {
    if (!windowsHref || !windowsWorkspace) {
      return false;
    }
    const normalizedHref = href.replaceAll("/", "\\").toLowerCase();
    const normalizedWorkspace = workspacePath.replaceAll("/", "\\").replace(/\\+$/, "").toLowerCase();
    return normalizedHref === normalizedWorkspace
      || normalizedHref.startsWith(`${normalizedWorkspace}\\`);
  }

  if (href.startsWith("/")) {
    const normalizedWorkspace = workspacePath.replace(/\/+$/, "");
    return href === normalizedWorkspace || href.startsWith(`${normalizedWorkspace}/`);
  }

  return href.startsWith("./")
    || href.includes("/")
    || href.includes("\\")
    || /(^|\/)[^/]+\.[A-Za-z\d][A-Za-z\d._-]*(?::\d+(?::\d+)?)?(?:#L\d+(?:C\d+)?)?$/i.test(href);
}

export function storageValue(storage, key, fallback = "") {
  try {
    return storage?.getItem?.(key) || fallback;
  } catch {
    return fallback;
  }
}

export function setStorageValue(storage, key, value) {
  try {
    storage?.setItem?.(key, value);
  } catch {
    // 测试 VM 或隐私模式可能没有可用 storage，主题和视图状态允许降级为内存态。
  }
}

export function removeStorageValue(storage, key) {
  try {
    storage?.removeItem?.(key);
  } catch {
    // 同上，清理失败不影响当前页面状态。
  }
}

export function formatNumber(value) {
  const number = Number(value || 0);
  if (!Number.isFinite(number)) {
    return "0";
  }
  if (number >= 100000000) {
    return `${Math.round(number / 1000000)}M`;
  }
  if (number >= 1000000) {
    return `${(number / 1000000).toFixed(1).replace(".0", "")}M`;
  }
  if (number >= 1000) {
    return `${Math.round(number / 1000)}K`;
  }
  return String(Math.round(number));
}

export function formatTokenCount(value) {
  const number = Math.max(0, Number(value || 0));
  if (!Number.isFinite(number)) {
    return "0";
  }

  const units = [
    [1, ""],
    [1_000, "K"],
    [1_000_000, "M"],
    [1_000_000_000, "B"],
  ];
  let unitIndex = number >= 1_000_000_000
    ? 3
    : number >= 1_000_000
      ? 2
      : number >= 1_000
        ? 1
        : 0;
  while (unitIndex < units.length) {
    const [divisor, suffix] = units[unitIndex];
    const scaledNumber = Number((number / divisor).toFixed(2));
    // 四舍五入越过 1000 时主动升级单位，避免出现 1000K、1000M。
    if (scaledNumber < 1_000 || unitIndex === units.length - 1) {
      const scaled = scaledNumber
        .toFixed(2)
        .replace(/\.0+$/, "")
        .replace(/(\.\d*[1-9])0+$/, "$1");
      return `${scaled}${suffix}`;
    }
    unitIndex += 1;
  }
  return "0";
}

export function formatFullNumber(value) {
  const number = Number(value || 0);
  if (!Number.isFinite(number)) {
    return "0";
  }
  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits: 0,
  }).format(Math.round(number));
}

export function readInt(value) {
  const number = Number(value || 0);
  return Number.isFinite(number) ? Math.max(0, Math.trunc(number)) : 0;
}

export function contextWindowUsagePercent(usedTokens, modelContextWindow) {
  const used = readInt(usedTokens);
  const windowSize = readInt(modelContextWindow);
  if (used <= 0 || windowSize <= 0) {
    return null;
  }
  return Math.min(100, Math.round((used * 100) / windowSize));
}

export function sessionTokenTotalsById({
  sessions = [],
  summarySessions = [],
  rankedSessions = [],
  sessionTabs = new Map(),
} = {}) {
  const totals = new Map();
  const applyRows = (rows) => {
    for (const row of rows) {
      const id = typeof row?.id === "string" ? row.id : typeof row?.key === "string" ? row.key : "";
      if (!id) {
        continue;
      }
      const total = row.tokenTotal ?? row.totalTokens;
      if (total === undefined || total === null) {
        continue;
      }
      totals.set(id, readInt(total));
    }
  };

  applyRows(rankedSessions);
  applyRows(sessions);
  applyRows(summarySessions);
  // 已加载 Tab 的快照最新，但它必须按会话 ID 覆盖，不能依赖当前选中态。
  for (const [sessionId, tab] of sessionTabs) {
    if (typeof sessionId === "string" && tab?.tokenUsage) {
      totals.set(sessionId, readInt(tab.tokenUsage.totalTokens));
    }
  }
  return totals;
}

export function emptyTokenUsage(updatedAt = "") {
  return {
    totalTokens: 0,
    totalInputTokens: 0,
    totalCachedInputTokens: 0,
    totalOutputTokens: 0,
    totalReasoningOutputTokens: 0,
    lastTokens: 0,
    lastInputTokens: 0,
    lastCachedInputTokens: 0,
    lastOutputTokens: 0,
    lastReasoningOutputTokens: 0,
    lastEventTokens: 0,
    modelContextWindow: 0,
    updatedAt,
    turnId: "",
    isDeltaMode: false,
  };
}

export function normalizeTokenUsage(value) {
  if (!value || typeof value !== "object") {
    return null;
  }
  return {
    ...emptyTokenUsage(String(value.updatedAt || "")),
    totalTokens: readInt(value.totalTokens),
    totalInputTokens: readInt(value.totalInputTokens),
    totalCachedInputTokens: readInt(value.totalCachedInputTokens),
    totalOutputTokens: readInt(value.totalOutputTokens),
    totalReasoningOutputTokens: readInt(value.totalReasoningOutputTokens),
    lastTokens: readInt(value.lastTokens),
    lastInputTokens: readInt(value.lastInputTokens),
    lastCachedInputTokens: readInt(value.lastCachedInputTokens),
    lastOutputTokens: readInt(value.lastOutputTokens),
    lastReasoningOutputTokens: readInt(value.lastReasoningOutputTokens),
    lastEventTokens: readInt(value.lastEventTokens),
    modelContextWindow: readInt(value.modelContextWindow),
    turnId: value.turnId ? String(value.turnId) : "",
    isDeltaMode: value.isDeltaMode === true,
  };
}

export function tokenBlockFromEvent(value) {
  return {
    totalTokens: readInt(value?.totalTokens),
    inputTokens: readInt(value?.inputTokens),
    cachedInputTokens: readInt(value?.cachedInputTokens),
    outputTokens: readInt(value?.outputTokens),
    reasoningOutputTokens: readInt(value?.reasoningOutputTokens),
  };
}

export function sumTokenBlocks(blocks) {
  return blocks.reduce((sum, block) => ({
    totalTokens: sum.totalTokens + readInt(block.totalTokens),
    inputTokens: sum.inputTokens + readInt(block.inputTokens),
    cachedInputTokens: sum.cachedInputTokens + readInt(block.cachedInputTokens),
    outputTokens: sum.outputTokens + readInt(block.outputTokens),
    reasoningOutputTokens: sum.reasoningOutputTokens + readInt(block.reasoningOutputTokens),
  }), tokenBlockFromEvent({}));
}

export function subtractTokenBlocks(left, right) {
  return {
    totalTokens: Math.max(0, readInt(left.totalTokens) - readInt(right.totalTokens)),
    inputTokens: Math.max(0, readInt(left.inputTokens) - readInt(right.inputTokens)),
    cachedInputTokens: Math.max(0, readInt(left.cachedInputTokens) - readInt(right.cachedInputTokens)),
    outputTokens: Math.max(0, readInt(left.outputTokens) - readInt(right.outputTokens)),
    reasoningOutputTokens: Math.max(0, readInt(left.reasoningOutputTokens) - readInt(right.reasoningOutputTokens)),
  };
}

export function snapshotTotalBlock(usage) {
  return tokenBlockFromEvent({
    totalTokens: usage?.totalTokens,
    inputTokens: usage?.totalInputTokens,
    cachedInputTokens: usage?.totalCachedInputTokens,
    outputTokens: usage?.totalOutputTokens,
    reasoningOutputTokens: usage?.totalReasoningOutputTokens,
  });
}

export function snapshotLastBlock(usage) {
  return tokenBlockFromEvent({
    totalTokens: usage?.lastTokens,
    inputTokens: usage?.lastInputTokens,
    cachedInputTokens: usage?.lastCachedInputTokens,
    outputTokens: usage?.lastOutputTokens,
    reasoningOutputTokens: usage?.lastReasoningOutputTokens,
  });
}

export function usageFromBlocks(source, total, last) {
  return {
    ...emptyTokenUsage(source.updatedAt),
    totalTokens: total.totalTokens,
    totalInputTokens: total.inputTokens,
    totalCachedInputTokens: total.cachedInputTokens,
    totalOutputTokens: total.outputTokens,
    totalReasoningOutputTokens: total.reasoningOutputTokens,
    lastTokens: last.totalTokens,
    lastInputTokens: last.inputTokens,
    lastCachedInputTokens: last.cachedInputTokens,
    lastOutputTokens: last.outputTokens,
    lastReasoningOutputTokens: last.reasoningOutputTokens,
    lastEventTokens: source.contextUsedTokens ?? source.last.totalTokens,
    modelContextWindow: source.modelContextWindow,
    updatedAt: source.updatedAt,
    turnId: source.turnId,
    isDeltaMode: source.isDeltaMode,
  };
}

export function tokenUsageFromMessage(message) {
  const payload = message?.payload || {};
  const contextOnly = payload.eventType === "thread/contextUsage/updated";
  if (message?.type !== "session-output" || (!contextOnly && payload.eventType !== "thread/tokenUsage/updated")) {
    return null;
  }
  const jsonPayload = payload.jsonPayload || {};
  if (contextOnly) {
    const context = jsonPayload.contextUsage;
    if (!context || typeof context !== "object") return null;
    return { contextOnly: true, contextUsedTokens: readInt(context.usedTokens),
      modelContextWindow: readInt(context.modelContextWindow), updatedAt: message.timestamp || "" };
  }
  const tokenUsage = jsonPayload.tokenUsage || {};
  if (!tokenUsage || typeof tokenUsage !== "object") {
    return null;
  }
  const sourceProvider = typeof jsonPayload.sourceProvider === "string" ? jsonPayload.sourceProvider : "";
  const isAcpProvider = jsonPayload.sourceProtocol === "acp"
    || sourceProvider === "antigravity"
    || sourceProvider === "deveco-code";
  const hasTurnUsage = Boolean(tokenUsage.turnUsage && typeof tokenUsage.turnUsage === "object");
  const total = tokenBlockFromEvent(tokenUsage.total || {});
  const eventLast = tokenBlockFromEvent(tokenUsage.last || {});
  const last = tokenBlockFromEvent(tokenUsage.turnUsage || tokenUsage.last || {});
  const modelContextWindow = readInt(tokenUsage.modelContextWindow);
  // 旧版 ACP 事件把整轮累计直接复制到了 last，回放历史时不能覆盖先前的上下文占用。
  const legacyAcpLast = isAcpProvider && hasTurnUsage
    && eventLast.totalTokens === last.totalTokens
    && eventLast.inputTokens === last.inputTokens
    && (eventLast.outputTokens > 0 || eventLast.cachedInputTokens > 0 || eventLast.reasoningOutputTokens > 0
      || (modelContextWindow > 0 && eventLast.totalTokens > modelContextWindow));
  return {
    total,
    last,
    contextUsedTokens: legacyAcpLast ? 0 : eventLast.totalTokens,
    preserveLastEventTokens: legacyAcpLast,
    modelContextWindow,
    updatedAt: message.timestamp || new Date().toISOString(),
    turnId: jsonPayload.turnId ? String(jsonPayload.turnId) : "",
    isDeltaMode: tokenUsage.mode === "delta",
  };
}

export function mergeTokenUsage(previous, eventUsage) {
  if (!eventUsage) {
    return previous || null;
  }
  const existing = normalizeTokenUsage(previous);
  if (eventUsage.contextOnly) {
    // 压缩只改变当前占用，不进入账本，也不覆盖“本轮”统计。
    return { ...(existing || emptyTokenUsage()), lastEventTokens: eventUsage.contextUsedTokens,
      modelContextWindow: eventUsage.modelContextWindow, updatedAt: eventUsage.updatedAt };
  }
  if (eventUsage.isDeltaMode) {
    const total = sumTokenBlocks([snapshotTotalBlock(existing), eventUsage.total]);
    const sameTurn = existing?.isDeltaMode && existing.turnId && existing.turnId === eventUsage.turnId;
    const last = sameTurn ? sumTokenBlocks([snapshotLastBlock(existing), eventUsage.last]) : eventUsage.last;
    const next = usageFromBlocks(eventUsage, total, last);
    if (eventUsage.preserveLastEventTokens) {
      next.lastEventTokens = existing?.lastEventTokens ?? 0;
      if (!next.modelContextWindow && existing?.modelContextWindow) {
        next.modelContextWindow = existing.modelContextWindow;
      }
    }
    return next;
  }
  if (!existing || !eventUsage.turnId) {
    return usageFromBlocks(eventUsage, eventUsage.total, eventUsage.last);
  }
  if (existing.turnId === eventUsage.turnId) {
    const baseline = subtractTokenBlocks(snapshotTotalBlock(existing), snapshotLastBlock(existing));
    return usageFromBlocks(eventUsage, eventUsage.total, subtractTokenBlocks(eventUsage.total, baseline));
  }
  const last = subtractTokenBlocks(eventUsage.total, snapshotTotalBlock(existing));
  const hasLast = Object.values(last).some((value) => value > 0);
  return usageFromBlocks(eventUsage, eventUsage.total, hasLast ? last : eventUsage.last);
}

export function tokenUsageFromEvents(entries) {
  return [...(entries || [])]
    .map((entry) => entry?.message || entry)
    .filter(Boolean)
    .sort((left, right) => String(left.timestamp || "").localeCompare(String(right.timestamp || "")))
    .reduce((usage, message) => mergeTokenUsage(usage, tokenUsageFromMessage(message)), null);
}

export function tokenUsageSummaryText(usage) {
  const normalized = normalizeTokenUsage(usage);
  if (!normalized) {
    return tf("本轮 {last} · 总 {total}", { last: 0, total: 0 });
  }
  return tf("本轮 {last} · 总 {total}", {
    last: formatTokenCount(normalized.lastTokens),
    total: formatTokenCount(normalized.totalTokens),
  });
}

export function formatDateTime(value) {
  if (!value) {
    return "--";
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "--";
  }
  return date.toLocaleString(getConsoleLocale() === "en" ? "en-US" : "zh-CN", {
    timeZone: UI_TIME_ZONE,
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export function formatHourLabel(value) {
  if (!value) {
    return "--";
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "--";
  }
  return date.toLocaleString(getConsoleLocale() === "en" ? "en-US" : "zh-CN", {
    timeZone: UI_TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export function formatMoneyFromTokens(tokens) {
  const value = (Number(tokens || 0) / 1000000) * 0.86;
  return `$${value.toFixed(value >= 100 ? 0 : 2)}`;
}

export function text(value, fallback = "--") {
  if (value === undefined || value === null || value === "") {
    return fallback;
  }
  return String(value);
}

export function clearNode(node) {
  node.replaceChildren();
}

export function el(tag, className, content) {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (content !== undefined) {
    node.textContent = content;
  }
  return node;
}

export function tag(label, tone = "") {
  return el("span", `tag${tone ? ` ${tone}` : ""}`, label);
}

export function emptyState(message) {
  return el("div", "empty-state", message);
}

export function workspaceTail(path) {
  if (!path) {
    return "未记录工作区";
  }
  return String(path).split(/[\\/]/).filter(Boolean).at(-1) || path;
}

function normalizeImportableWorkspacePath(path) {
  const normalized = String(path || "").trim();
  if (normalized === "/" || /^[A-Za-z]:[\\/]$/.test(normalized)) {
    return normalized;
  }
  return normalized.replace(/[\\/]+$/, "");
}

export function importableWorkspacePathDisplay(path) {
  const normalized = normalizeImportableWorkspacePath(path);
  if (!normalized) {
    return "未指定目录";
  }
  return normalized;
}

export function importableThreadKey(thread) {
  const provider = String(thread?.provider || "codex").trim() || "codex";
  return `${provider}:${String(thread?.id || "").trim()}`;
}

export async function runWithConcurrency(items, limit, worker) {
  const entries = Array.isArray(items) ? items : [];
  if (entries.length === 0) {
    return [];
  }
  const concurrency = Math.min(
    entries.length,
    Math.max(1, Math.floor(Number(limit) || 1)),
  );
  const results = new Array(entries.length);
  let nextIndex = 0;

  // JavaScript 同步分配下标，多个异步 worker 不会领取同一条任务。
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (nextIndex < entries.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await worker(entries[index], index);
    }
  }));
  return results;
}

export function importableThreadGroups(payload, groupLimit = Infinity, perGroupLimit = Infinity) {
  // 数据保持完整；展开面板按批次渲染，避免用数据截断控制 DOM 数量。
  const safeGroupLimit = Math.max(1, Number(groupLimit) || Infinity);
  const safePerGroupLimit = Math.max(1, Number(perGroupLimit) || Infinity);
  if (Array.isArray(payload?.groups)) {
    return payload.groups
      .slice(0, safeGroupLimit)
      .map((group) => {
        const threads = Array.isArray(group?.threads)
          ? group.threads.slice(0, safePerGroupLimit)
          : [];
        return {
          workspacePath: normalizeImportableWorkspacePath(group?.workspacePath),
          updatedAt: String(group?.updatedAt || threads[0]?.updatedAt || ""),
          totalCount: Math.max(threads.length, Number(group?.totalCount) || 0),
          truncated: Boolean(group?.truncated) || Number(group?.totalCount) > threads.length,
          threads,
        };
      })
      .filter((group) => group.threads.length > 0);
  }

  const grouped = new Map();
  for (const thread of Array.isArray(payload?.threads) ? payload.threads : []) {
    const workspacePath = normalizeImportableWorkspacePath(thread?.workspacePath);
    const items = grouped.get(workspacePath) || [];
    items.push(thread);
    grouped.set(workspacePath, items);
  }
  return [...grouped.entries()]
    .map(([workspacePath, items]) => {
      const sorted = [...items].sort((left, right) =>
        String(right?.updatedAt || right?.createdAt || "")
          .localeCompare(String(left?.updatedAt || left?.createdAt || ""))
      );
      return {
        workspacePath,
        updatedAt: String(sorted[0]?.updatedAt || sorted[0]?.createdAt || ""),
        totalCount: sorted.length,
        truncated: sorted.length > safePerGroupLimit,
        threads: sorted.slice(0, safePerGroupLimit),
      };
    })
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .slice(0, safeGroupLimit);
}

export function workspaceGroupPreferenceKey(workspacePath) {
  const normalized = String(workspacePath || "").trim();
  return normalized || "__unset_workspace__";
}

export function workspaceGroupTitle(workspacePath) {
  const normalized = String(workspacePath || "").trim();
  if (!normalized) {
    return "未设置目录";
  }
  return workspaceTail(normalized);
}

export function sessionActivityTime(session) {
  const time = new Date(session?.lastUpdatedAt || session?.updatedAt || session?.createdAt || 0).getTime();
  return Number.isFinite(time) ? time : 0;
}

export function sessionGroupPriority(session) {
  if (session?.status === "waiting-approval") {
    return 3;
  }
  if (session?.status === "running" || session?.status === "starting") {
    return 2;
  }
  if (session?.canResume === true) {
    return 1;
  }
  return 0;
}

export function loadSessionGroupPreferenceSet(storage, key) {
  const raw = storageValue(storage, key, "[]");
  try {
    const values = JSON.parse(raw);
    if (!Array.isArray(values)) {
      return new Set();
    }
    return new Set(values.map((value) => String(value || "").trim()).filter(Boolean));
  } catch {
    return new Set();
  }
}

export function saveSessionGroupPreferenceSet(storage, key, values) {
  setStorageValue(storage, key, JSON.stringify([...values].filter(Boolean)));
}

export function sessionDisplayTitle(session) {
  return String(
    session?.displayName
    || session?.latestPrompt
    || session?.title
    || session?.prompt
    || session?.id
    || "未命名会话",
  ).trim();
}

export function sessionDisplaySubtitle(session) {
  const title = sessionDisplayTitle(session);
  const candidates = [
    session?.title,
    session?.prompt,
    session?.latestPrompt,
    isAssistantSession(session) ? "" : session?.workspacePath,
  ];
  const subtitle = candidates
    .map((value) => String(value || "").trim())
    .find((value) => value && value !== title);
  return subtitle || (isAssistantSession(session) ? "" : session?.workspacePath) || "";
}

function sessionPinnedTime(session) {
  const value = new Date(session?.pinnedAt || 0).getTime();
  return Number.isFinite(value) ? value : 0;
}

export function compareConsoleSessions(left, right) {
  const pinCompare = Number(Boolean(right?.pinnedAt)) - Number(Boolean(left?.pinnedAt));
  if (pinCompare !== 0) {
    return pinCompare;
  }
  if (left?.pinnedAt && right?.pinnedAt) {
    const pinnedAtCompare = sessionPinnedTime(right) - sessionPinnedTime(left);
    if (pinnedAtCompare !== 0) {
      return pinnedAtCompare;
    }
  }
  const priorityCompare = sessionGroupPriority(right) - sessionGroupPriority(left);
  if (priorityCompare !== 0) {
    return priorityCompare;
  }
  return sessionActivityTime(right) - sessionActivityTime(left);
}

export function workspaceSessionGroups(sessions, options = {}) {
  const expandedSessionGroups = options.expandedSessionGroups || new Set();
  const collapsedSessionGroups = options.collapsedSessionGroups || new Set();
  const selectedSessionId = options.selectedSessionId || "";
  const buckets = new Map();
  for (const session of sessions || []) {
    const assistant = isAssistantSession(session);
    const workspacePath = assistant
      ? ""
      : String(session?.workspacePath || "").trim();
    const key = sessionGroupKey(session);
    if (!buckets.has(key)) {
      buckets.set(key, {
        key,
        workspacePath,
        title: sessionGroupTitle({ key, workspacePath }),
        sessionType: assistant ? "assistant" : "development",
        sessions: [],
        latestActivityAt: 0,
        latestPinnedAt: 0,
        priority: 0,
        count: 0,
        hasActiveSession: false,
        hasRunningSession: false,
        hasPinnedSession: false,
        hasSelectedSession: false,
        expandedPreference: expandedSessionGroups?.has(key) === true,
        collapsedPreference: collapsedSessionGroups?.has(key) === true,
      });
    }
    const group = buckets.get(key);
    group.sessions.push(session);
    group.latestActivityAt = Math.max(group.latestActivityAt, sessionActivityTime(session));
    group.latestPinnedAt = Math.max(group.latestPinnedAt, sessionPinnedTime(session));
    group.priority = Math.max(group.priority, sessionGroupPriority(session));
    // 主题色只表示真正执行中，等待授权和可继续会话仍由各自状态标识。
    group.hasRunningSession ||= session?.status === "running" || session?.status === "starting";
  }

  const groups = [...buckets.values()].map((group) => {
    group.sessions.sort(compareConsoleSessions);
    group.count = group.sessions.length;
    group.hasActiveSession = group.priority > 0;
    group.hasPinnedSession = group.latestPinnedAt > 0;
    group.hasSelectedSession = group.sessions.some((session) => session?.id === selectedSessionId);
    return group;
  });
  groups.sort((left, right) => {
    const pinCompare = Number(right.hasPinnedSession) - Number(left.hasPinnedSession);
    if (pinCompare !== 0) {
      return pinCompare;
    }
    if (left.hasPinnedSession && right.hasPinnedSession) {
      const pinnedAtCompare = right.latestPinnedAt - left.latestPinnedAt;
      if (pinnedAtCompare !== 0) {
        return pinnedAtCompare;
      }
    }
    const priorityCompare = right.priority - left.priority;
    if (priorityCompare !== 0) {
      return priorityCompare;
    }
    return right.latestActivityAt - left.latestActivityAt;
  });
  return groups;
}

export function isWorkspaceGroupCollapsed(group) {
  if (group?.collapsedPreference) {
    return true;
  }
  if (group?.hasActiveSession || group?.hasSelectedSession || group?.expandedPreference) {
    return false;
  }
  return true;
}

export function messageTimestamp(message) {
  return formatDateTime(message?.timestamp);
}

export function normalizeInlineText(value, maxLength = 56) {
  const normalized = String(value || "").replace(/\s+/g, " ").trim();
  if (normalized.length <= maxLength) {
    return normalized;
  }
  return `${normalized.slice(0, maxLength - 3)}...`;
}

export function normalizeCommandText(command) {
  const trimmed = String(command || "").trim();
  if (!trimmed.startsWith("/bin/bash -lc ")) {
    return trimmed;
  }
  const body = trimmed.slice("/bin/bash -lc ".length).trim();
  if ((body.startsWith("'") && body.endsWith("'")) || (body.startsWith("\"") && body.endsWith("\""))) {
    return body.slice(1, -1);
  }
  return body;
}

export function commandTag(command) {
  const normalized = normalizeCommandText(command).toLowerCase();
  if (normalized.startsWith("git ")) {
    return "Git";
  }
  if (normalized.startsWith("curl ")) {
    return "Curl";
  }
  return "命令";
}

const SESSION_EVENT_ICON_PATHS = Object.freeze({
  git: ["M6 6h12M6 6v6m0 0h6m-6 0v6m6-6v6m0-6h6m0 0v6"],
  shell: ["m8 9 3 3-3 3", "m13 15h3", "M5 5h14v14H5z"],
  file: ["M6 3h8l4 4v14H6z", "M14 3v5h5"],
  search: ["m11 5a6 6 0 1 0 0 12 6 6 0 0 0 0-12", "m16 16 4 4"],
  reasoning: ["M9 18h6", "M10 21h4", "M8 14a6 6 0 1 1 8 0c-1 1-2 2-2 4h-4c0-2-1-3-2-4Z"],
  subagent: ["M12 5v5", "M6 19v-3h12v3", "M4 19h4", "M16 19h4", "M9 5a3 3 0 1 0 6 0a3 3 0 0 0-6 0"],
  approval: ["M12 3 20 6v5c0 5-3.5 8.5-8 10-4.5-1.5-8-5-8-10V6z", "m8 12 3 3 5-6"],
  warning: ["m12 4 9 16H3z", "M12 9v5", "M12 17h.01"],
  error: ["M12 4a8 8 0 1 0 0 16a8 8 0 0 0 0-16", "m9 9 6 6", "m15 9-6 6"],
  command: ["M5 5h14v14H5z", "m8 9 3 3-3 3", "M13 15h3"],
  event: ["M12 8v4", "M12 16h.01", "M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18"],
});

export function sessionEventIconPaths(tone, category) {
  const key = SESSION_EVENT_ICON_PATHS[tone] ? tone : category;
  return SESSION_EVENT_ICON_PATHS[key] || SESSION_EVENT_ICON_PATHS.event;
}


const STARTED_TOOL_TYPE_LABELS = Object.freeze({
  commandExecution: "命令执行",
  fileChange: "文件变更",
  mcpToolCall: "MCP 工具",
  dynamicToolCall: "工具执行",
  collabAgentToolCall: "子 Agent 调度",
  imageGeneration: "图片生成",
  webSearch: "联网搜索",
});

export function prettyJson(value) {
  if (value === undefined) {
    return "undefined";
  }
  try {
    return JSON.stringify(value ?? null, null, 2);
  } catch {
    return String(value);
  }
}

export function readStructuredText(value) {
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "string") {
    return value.trim();
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const text = readStructuredText(item);
      if (text) {
        return text;
      }
    }
    return "";
  }
  if (typeof value === "object") {
    for (const key of ["message", "error", "text", "detail", "details", "reason", "summary", "description", "status"]) {
      const text = readStructuredText(value[key]);
      if (text) {
        return text;
      }
    }
    return readStructuredText(value.item);
  }
  return "";
}

export function warningOrErrorText({ eventType, chunk, jsonPayload, payload }) {
  const trimmedChunk = String(chunk || "").trim();
  if (trimmedChunk) {
    try {
      const parsed = JSON.parse(trimmedChunk);
      const parsedText = readStructuredText(parsed);
      if (parsedText) {
        return parsedText;
      }
    } catch {
      return trimmedChunk;
    }
    return trimmedChunk;
  }
  return readStructuredText(jsonPayload) || readStructuredText(payload) || eventType || "系统异常事件";
}

export function buildEventDetails(message, jsonPayload, leading = [], options = {}) {
  const payload = message?.payload || {};
  const eventType = payload.eventType || "";
  const hideRawStructure = options.hideRawStructure || eventType === "item/agentMessage/delta" || eventType === "item/commandExecution/outputDelta";
  return [
    ...leading,
    { title: "时间", body: message?.timestamp || "" },
    ...(message?.sessionId ? [{ title: "会话 ID", body: message.sessionId }] : []),
    ...(eventType && !hideRawStructure ? [{ title: "底层事件类型", body: eventType }] : []),
    ...(!hideRawStructure ? [{ title: "原始事件", body: prettyJson(jsonPayload || payload) }] : []),
  ];
}

export function trimToRecentRounds(views, maxRounds) {
  if (maxRounds <= 0 || views.length === 0) {
    return [];
  }
  const userViews = views.filter((view) => view.kind === "user");
  if (userViews.length <= maxRounds) {
    return views;
  }
  const firstKept = userViews[userViews.length - maxRounds];
  const startIndex = views.indexOf(firstKept);
  return startIndex >= 0 ? views.slice(startIndex) : views;
}

export function assistantMessageKey(payload, jsonPayload, item) {
  const turnId = jsonPayload?.turnId || payload?.turnId || "";
  const itemId = jsonPayload?.itemId || item?.id || "";
  if (itemId) {
    return `${turnId || "turn"}:${itemId}`;
  }
  return turnId ? `turn:${turnId}` : "";
}

export function sessionEventMessageKey(entry) {
  const message = entry?.message || entry;
  if (!message) {
    return "";
  }
  if (message.type === "session-timeline") {
    return [
      message.type,
      message.sessionId || message.payload?.sessionId || "",
      message.payload?.items?.[0]?.itemId || "",
    ].join("\u0000");
  }
  return [
    message.type || "",
    message.sessionId || "",
    message.timestamp || "",
    JSON.stringify(message.payload || {}),
  ].join("\u0000");
}

export function mergeSessionEventEntries(...entryGroups) {
  const result = [];
  const indexByKey = new Map();
  for (const entries of entryGroups) {
    // 每个输入组通常分别来自历史页、当前窗口或实时快照。只抵消“前一组已经
    // 拥有的数量”，保留本组内部合法的同毫秒重复 delta，避免逐字符输出丢字。
    const remainingMatches = new Map();
    for (const [key, value] of indexByKey) {
      if (value?.kind === "count") {
        remainingMatches.set(key, value.count);
      }
    }
    for (const entry of entries || []) {
      const key = sessionEventMessageKey(entry);
      if (!key) {
        result.push(entry);
        continue;
      }
      const incomingMessage = entry?.message || entry;
      if (incomingMessage?.type === "session-timeline") {
        const timelineSlot = indexByKey.get(key);
        if (!timelineSlot || timelineSlot.kind !== "timeline") {
          indexByKey.set(key, { kind: "timeline", index: result.length });
          result.push(entry);
          continue;
        }
        // timeline 条目碰撞时保留 sequence 更高的版本（内容更新），位置不变。
        const existingMessage = result[timelineSlot.index]?.message || result[timelineSlot.index];
        if (
          (Number(incomingMessage.payload?.sequence) || 0)
            > (Number(existingMessage?.payload?.sequence) || 0)
        ) {
          result[timelineSlot.index] = entry;
        }
        continue;
      }

      const remaining = remainingMatches.get(key) || 0;
      if (remaining > 0) {
        remainingMatches.set(key, remaining - 1);
        continue;
      }
      const countSlot = indexByKey.get(key);
      indexByKey.set(key, {
        kind: "count",
        count: countSlot?.kind === "count" ? countSlot.count + 1 : 1,
      });
      result.push(entry);
    }
  }
  return result;
}

export const SESSION_PLAN_STEP_LIMIT = 100;
export const SESSION_PLAN_STEP_TEXT_LIMIT = 500;

function normalizeSessionPlanText(value, maxLength) {
  return String(value || "").trim().slice(0, maxLength);
}

function normalizeSessionPlanStatus(value) {
  const status = String(value || "").trim().toLowerCase();
  if (status === "completed" || status === "complete" || status === "done" || status === "skipped") {
    return "completed";
  }
  if (status === "inprogress" || status === "in_progress" || status === "in-progress" || status === "running") {
    return "inProgress";
  }
  return "pending";
}

function alignSessionPlanSteps(steps) {
  const activeIndex = steps.findIndex((step) => step.status === "inProgress");
  if (activeIndex <= 0) {
    return steps;
  }

  // 兼容旧快照中“后一步进行中、前一步仍 pending”的非单调状态。
  return steps.map((step, index) => (
    index < activeIndex && step.status === "pending"
      ? { ...step, status: "completed" }
      : step
  ));
}

function buildSessionPlanSnapshot({
  sessionId,
  threadId,
  turnId,
  explanation,
  updatedAt,
  sourceSteps,
}) {
  const steps = alignSessionPlanSteps(
    sourceSteps
      .map((item) => ({
        step: normalizeSessionPlanText(
          item?.step ?? item?.title ?? item?.content ?? item?.text,
          SESSION_PLAN_STEP_TEXT_LIMIT,
        ),
        status: normalizeSessionPlanStatus(item?.status),
      }))
      .filter((item) => item.step)
      .slice(0, SESSION_PLAN_STEP_LIMIT),
  );
  if (steps.length === 0) {
    return null;
  }

  const activeStep = steps.find((step) => step.status === "inProgress")
    || steps.find((step) => step.status === "pending")
    || steps.at(-1)
    || null;
  const completedCount = steps.filter((step) => step.status === "completed").length;
  return {
    sessionId: normalizeSessionPlanText(sessionId, 160),
    threadId: normalizeSessionPlanText(threadId, 160),
    turnId: normalizeSessionPlanText(turnId, 160),
    explanation: normalizeSessionPlanText(explanation, 1000),
    updatedAt: normalizeSessionPlanText(updatedAt, 80),
    steps,
    activeStep,
    completedCount,
    totalCount: steps.length,
    isCompleted: completedCount === steps.length,
  };
}

export function sessionPlanSnapshotFromMessage(message) {
  if (message?.type === "session-plan-updated") {
    const payload = message.payload || {};
    const sourceSteps = Array.isArray(payload.steps)
      ? payload.steps
      : Array.isArray(payload.plan)
        ? payload.plan
        : [];
    return buildSessionPlanSnapshot({
      sessionId: payload.sessionId || message.sessionId,
      threadId: payload.threadId,
      turnId: payload.turnId,
      explanation: payload.explanation,
      updatedAt: message.timestamp,
      sourceSteps,
    });
  }
  if (message?.type === "session-output" && message.payload?.eventType === "turn/plan/updated") {
    const payload = message.payload || {};
    const jsonPayload = payload.jsonPayload || {};
    const sourceSteps = Array.isArray(jsonPayload.plan)
      ? jsonPayload.plan
      : Array.isArray(jsonPayload.steps)
        ? jsonPayload.steps
        : [];
    return buildSessionPlanSnapshot({
      sessionId: payload.sessionId || message.sessionId,
      threadId: jsonPayload.threadId,
      turnId: jsonPayload.turnId,
      explanation: jsonPayload.explanation,
      updatedAt: message.timestamp,
      sourceSteps,
    });
  }
  if (message?.type === "session-timeline") {
    const items = Array.isArray(message.payload?.items) ? message.payload.items : [];
    let latestTodo = null;
    for (const item of items) {
      if (item?.kind === "todo" && Array.isArray(item.entries) && item.entries.length > 0) {
        latestTodo = item;
      }
    }
    if (!latestTodo) return null;
    return buildSessionPlanSnapshot({
      sessionId: latestTodo.sessionId || message.sessionId,
      threadId: "",
      turnId: latestTodo.turnId,
      explanation: latestTodo.title && latestTodo.title !== "任务清单" ? latestTodo.title : "",
      updatedAt: latestTodo.updatedAt || latestTodo.createdAt || message.timestamp,
      sourceSteps: latestTodo.entries,
    });
  }
  return null;
}

function sessionPlanViewFromSnapshot(snapshot, message) {
  if (!snapshot || !Array.isArray(snapshot.steps) || snapshot.steps.length === 0) {
    return null;
  }
  const key = snapshot.turnId || snapshot.sessionId || "session";
  return {
    id: `plan-${key}`,
    kind: "plan",
    label: "执行计划",
    text: snapshot.activeStep?.step || `${snapshot.completedCount}/${snapshot.totalCount}`,
    timestamp: snapshot.updatedAt || message?.timestamp || "",
    sessionId: snapshot.sessionId || message?.sessionId || "",
    turnId: snapshot.turnId || "",
    explanation: snapshot.explanation || "",
    steps: snapshot.steps,
    activeStep: snapshot.activeStep,
    completedCount: snapshot.completedCount,
    totalCount: snapshot.totalCount,
    isCompleted: snapshot.isCompleted,
  };
}

function extractReasoningItemText(item) {
  if (!item || typeof item !== "object") return "";
  const parts = [];
  const collect = (value) => {
    if (typeof value === "string") {
      const trimmed = value.trim();
      if (trimmed) parts.push(trimmed);
      return;
    }
    if (Array.isArray(value)) {
      for (const entry of value.slice(0, 32)) {
        if (typeof entry === "string") {
          const trimmed = entry.trim();
          if (trimmed) parts.push(trimmed);
        } else if (entry && typeof entry === "object" && typeof entry.text === "string") {
          const trimmed = entry.text.trim();
          if (trimmed) parts.push(trimmed);
        }
      }
    }
  };
  collect(item.text);
  if (parts.length === 0) collect(item.summary);
  if (parts.length === 0) collect(item.content);
  return parts.join("\n\n");
}

export function sessionPlanSnapshotFromEvents(entries) {
  let latest = null;
  for (const entry of entries || []) {
    latest = sessionPlanSnapshotFromMessage(entry?.message || entry) || latest;
  }
  return latest;
}

export const SESSION_SUBAGENT_LIMIT = 20;

function normalizeSessionSubagentStatus(value) {
  const normalized = String(value?.status || value?.type || value || "")
    .trim()
    .toLowerCase();
  if (["running", "inprogress", "in_progress", "active", "started", "working"].includes(normalized)) {
    return "running";
  }
  if (["completed", "complete", "done", "succeeded", "success", "idle"].includes(normalized)) {
    return "completed";
  }
  if (["failed", "failure", "error", "cancelled", "canceled"].includes(normalized)) {
    return "failed";
  }
  if (["interrupted", "interrupt", "stopped", "aborted"].includes(normalized)) {
    return "interrupted";
  }
  if (["waitingapproval", "waiting_approval", "approval", "blocked"].includes(normalized)) {
    return "waitingApproval";
  }
  return "pending";
}

function isDoneSubagentStatus(status) {
  return status === "completed" || status === "failed";
}

function normalizedSubagentText(value, maxLength) {
  return String(value || "").trim().slice(0, maxLength);
}

function normalizeSessionSubagentActivityType(value) {
  const normalized = normalizedSubagentText(value, 40);
  return [
    "starting",
    "message",
    "command",
    "fileChange",
    "tool",
    "waiting",
    "approval",
    "completed",
    "interrupted",
    "failed",
  ].includes(normalized) ? normalized : "";
}

function mergeSessionSubagent(byId, record, timestamp, limit = SESSION_SUBAGENT_LIMIT) {
  const id = normalizedSubagentText(
    record?.id || record?.agentId || record?.subagentId || record?.threadId,
    160,
  );
  if (!id) {
    return;
  }
  const previous = byId.get(id);
  const nextStatus = normalizeSessionSubagentStatus(record?.status || record?.state || record?.phase);
  const revision = Number.isSafeInteger(record?.revision) && record.revision > 0 ? record.revision : 0;
  const updatedAt = normalizedSubagentText(record?.updatedAt || timestamp || previous?.updatedAt, 80);
  if (previous?.revision && revision <= previous.revision) return;
  if (previous && !revision) {
    const nextTime = Date.parse(updatedAt);
    const previousTime = Date.parse(previous.updatedAt);
    if (nextTime < previousTime) return;
    const newTurn = record?.turnId && record.turnId !== previous.turnId;
    // 旧 Gateway 无序号时只凭更新的明确启动/新轮次越过终态，避免迟到 active 回退。
    if (isDoneSubagentStatus(previous.status) && !isDoneSubagentStatus(nextStatus)
      && !(nextTime > previousTime && (newTurn || record?.activityType === "starting"))) return;
  }
  const restarted = previous && (isDoneSubagentStatus(previous.status) || previous.status === "interrupted")
    && ["running", "waitingApproval"].includes(nextStatus);
  // 统计按子运行隔离；同运行快照不相加，恢复到新线程时不能继承旧累计数。
  const newRun = restarted || previous && (
    record?.threadId && record.threadId !== previous.threadId
    || record?.turnId && record.turnId !== previous.turnId
  );
  // 父发起锚不跟随子 turn 的指标清零；明确换线程或新父发起才放弃旧锚。
  const rebindOrigin = previous && (
    record?.threadId && record.threadId !== previous.threadId
    || record?.parentTurnId && previous.parentTurnId && record.parentTurnId !== previous.parentTurnId
    || record?.originToolCallId && previous.originToolCallId && record.originToolCallId !== previous.originToolCallId
  );
  const oldCount = newRun ? undefined : previous?.toolCallCount;
  const count = Number.isSafeInteger(record?.toolCallCount) && record.toolCallCount >= 0
    ? record.toolCallCount : undefined;
  const oldToolTime = newRun ? undefined : previous?.lastToolActivityAt;
  const toolTime = typeof record?.lastToolActivityAt === "string" && Number.isFinite(Date.parse(record.lastToolActivityAt))
    ? new Date(record.lastToolActivityAt).toISOString() : undefined;
  byId.set(id, {
    ...previous,
    id,
    toolCallCount: count === undefined ? oldCount : Math.max(oldCount ?? 0, count),
    lastToolActivityAt: toolTime && (!oldToolTime || Date.parse(toolTime) > Date.parse(oldToolTime)) ? toolTime : oldToolTime,
    name: normalizedSubagentText(
      record?.name || record?.nickname || record?.displayName || record?.title || previous?.name || `Agent ${id.slice(0, 6)}`,
      80,
    ),
    status: nextStatus,
    revision,
    role: normalizedSubagentText(record?.role || previous?.role, 80),
    task: normalizedSubagentText(
      record?.task || record?.taskName || record?.currentTask || previous?.task,
      80,
    ),
    summary: normalizedSubagentText(record?.summary || record?.message || record?.prompt || previous?.summary, 400),
    result: normalizedSubagentText(record?.result || record?.conclusion || (!restarted && previous?.result), 400),
    error: normalizedSubagentText(record?.error || (!restarted && previous?.error), 400),
    threadId: normalizedSubagentText(record?.threadId || previous?.threadId, 160),
    turnId: normalizedSubagentText(record?.turnId || previous?.turnId, 160),
    parentTurnId: normalizedSubagentText(record?.parentTurnId || (!rebindOrigin && previous?.parentTurnId), 160),
    originToolCallId: normalizedSubagentText(record?.originToolCallId || (!rebindOrigin && previous?.originToolCallId), 200),
    activityType: normalizeSessionSubagentActivityType(record?.activityType || previous?.activityType),
    activitySummary: normalizedSubagentText(record?.activitySummary || previous?.activitySummary, 400),
    lastActivityAt: normalizedSubagentText(record?.lastActivityAt || previous?.lastActivityAt, 80),
    updatedAt,
  });
  while (byId.size > limit) {
    byId.delete(byId.keys().next().value);
  }
}

function applyRawCollabAgentEvent(byId, message, limit = SESSION_SUBAGENT_LIMIT) {
  if (message?.type !== "session-output") {
    return false;
  }
  const payload = message.payload || {};
  const item = payload.jsonPayload?.item;
  if (item?.type !== "collabAgentToolCall") {
    return false;
  }
  const tool = String(item.tool || "").toLowerCase();
  const ids = Array.isArray(item.receiverThreadIds)
    ? item.receiverThreadIds.map((value) => normalizedSubagentText(value, 160)).filter(Boolean)
    : [];
  if (ids.length === 0 && item.agentsStates && typeof item.agentsStates === "object") {
    ids.push(...Object.keys(item.agentsStates).map((value) => normalizedSubagentText(value, 160)).filter(Boolean));
  }
  if (ids.length === 0 && item.agentId) {
    ids.push(normalizedSubagentText(item.agentId, 160));
  }
  if (tool === "spawnagent") {
    const prompt = normalizedSubagentText(item.prompt, 400);
    const name = normalizedSubagentText(
      prompt.split(/\r?\n/).find((line) => line.trim()) || "",
      80,
    );
    for (const id of ids) {
      mergeSessionSubagent(byId, {
        id,
        name: name || `Agent ${id.slice(0, 6)}`,
        status: item.agentsStates?.[id] || "running",
        task: name,
        summary: prompt,
        threadId: id,
        parentTurnId: payload.jsonPayload?.turnId || payload.jsonPayload?.turn?.id || payload.turnId,
        originToolCallId: item.id,
        activityType: "starting",
        activitySummary: "子 Agent 正在启动",
        lastActivityAt: message.timestamp,
      }, message.timestamp, limit);
    }
    return ids.length > 0;
  }
  if (tool !== "closeagent" && tool !== "wait") {
    return false;
  }
  let changed = false;
  for (const id of ids) {
    const previous = byId.get(id);
    if (!previous) {
      continue;
    }
    mergeSessionSubagent(byId, {
      ...previous,
      updatedAt: message.timestamp,
      status: tool === "closeagent" ? "completed" : (item.agentsStates?.[id] || previous.status),
      ...(tool === "closeagent" ? {
        activityType: "completed",
        activitySummary: "子 Agent 已完成",
        lastActivityAt: message.timestamp,
      } : {}),
    }, message.timestamp, limit);
    changed = true;
  }
  return changed;
}

export function sessionSubagentSnapshotFromEvents(entries, options = {}) {
  // 历史展示仅扩大当前已加载窗口的聚合容量；默认缓存仍为 20，任何输入都不得突破 200。
  const limit = Number.isFinite(options?.limit)
    ? Math.max(1, Math.min(200, Math.floor(options.limit)))
    : SESSION_SUBAGENT_LIMIT;
  const byId = new Map();
  let sessionId = "";
  let threadId = "";
  let turnId = "";
  let updatedAt = "";
  let parentWaiting = false;
  const starts = new Map();

  for (const entry of entries || []) {
    const message = entry?.message || entry;
    if (!message) {
      continue;
    }
    if (options?.provider === "codex" && message.type === "session-output") {
      const data = message.payload?.jsonPayload;
      const item = data?.item;
      if (item?.type === "subAgentActivity" && item.kind === "started" && item.agentThreadId && data.turnId && item.id) {
        starts.set(item.agentThreadId, { parentTurnId: data.turnId, originToolCallId: item.id });
        if (starts.size > limit) starts.delete(starts.keys().next().value);
      }
    }
    if (message.type === "session-subagents-updated") {
      const payload = message.payload || {};
      for (const agent of payload.agents || payload.subagents || []) {
        mergeSessionSubagent(byId, agent, message.timestamp, limit);
      }
      sessionId = normalizedSubagentText(payload.sessionId || message.sessionId || sessionId, 160);
      threadId = normalizedSubagentText(payload.threadId || threadId, 160);
      turnId = normalizedSubagentText(payload.turnId || turnId, 160);
      parentWaiting = payload.parentWaiting === true;
      updatedAt = normalizedSubagentText(message.timestamp || updatedAt, 80);
      continue;
    }
    if (applyRawCollabAgentEvent(byId, message, limit)) {
      sessionId = normalizedSubagentText(message.sessionId || sessionId, 160);
      threadId = normalizedSubagentText(message.payload?.jsonPayload?.threadId || threadId, 160);
      turnId = normalizedSubagentText(message.payload?.jsonPayload?.turnId || turnId, 160);
      updatedAt = normalizedSubagentText(message.timestamp || updatedAt, 80);
      continue;
    }
    if (message.type === "session-finished" && byId.size > 0) {
      const terminalStatus = message.payload?.status === "failed" || message.payload?.status === "cancelled"
        ? "failed"
        : "completed";
      for (const agent of [...byId.values()]) {
        if (!isDoneSubagentStatus(agent.status) && agent.status !== "interrupted"
          && !(Date.parse(message.timestamp) < Date.parse(agent.updatedAt))) {
          // 旧历史可能只有父轮次终态；这是本地收尾，不制造服务端 revision。
          byId.set(agent.id, { ...agent, status: terminalStatus, updatedAt: message.timestamp });
        }
      }
      updatedAt = normalizedSubagentText(message.timestamp || updatedAt, 80);
    }
  }

  // 只在投影结果时恢复 Claude 旧任务自身的父轮次，避免兼容锚影响 revision/乱序合并。
  // snapshot 顶层 turn 可能属于后续主轮次，Codex 的任务 turn 则是子轮次，均不能借用。
  const agents = [...byId.values()].map((agent) => (
    options?.provider === "claude-code" && !agent.parentTurnId && agent.turnId
      ? { ...agent, parentTurnId: agent.turnId }
      : !agent.parentTurnId && !agent.originToolCallId && starts.has(agent.threadId)
        ? { ...agent, ...starts.get(agent.threadId) } : agent
  ));
  if (agents.length === 0) {
    return null;
  }
  const interruptedAgents = agents.filter((agent) => agent.status === "interrupted");
  const activeAgents = agents.filter((agent) => (
    !isDoneSubagentStatus(agent.status) && agent.status !== "interrupted"
  ));
  const doneAgents = agents.filter((agent) => isDoneSubagentStatus(agent.status));
  return {
    sessionId,
    threadId,
    turnId,
    updatedAt,
    parentWaiting,
    agents,
    activeAgents,
    interruptedAgents,
    doneAgents,
    totalCount: agents.length,
    activeCount: activeAgents.length,
    interruptedCount: interruptedAgents.length,
    completedCount: doneAgents.filter((agent) => agent.status === "completed").length,
    failedCount: doneAgents.filter((agent) => agent.status === "failed").length,
  };
}

export function mergeSessionSubagentMessage(previous, message) {
  // 每次最多合并两份 20 项快照，实时更新无需重新扫描会话历史。
  return sessionSubagentSnapshotFromEvents([
    ...(previous ? [{ type: "session-subagents-updated", timestamp: previous.updatedAt, payload: previous }] : []),
    message,
  ]);
}

export function sessionSubagentDetailText(agent) {
  const activitySummary = normalizedSubagentText(agent?.activitySummary, 400);
  if (activitySummary) {
    return activitySummary;
  }
  const error = normalizedSubagentText(agent?.error, 400);
  if (error) {
    return error;
  }
  const result = normalizedSubagentText(agent?.result, 400);
  if (result) {
    return result;
  }
  const task = normalizedSubagentText(agent?.task, 80);
  const summary = normalizedSubagentText(agent?.summary, 400);
  if (task && summary && task !== summary) {
    return `${task} · ${summary}`;
  }
  return summary || task || "";
}

function sessionPixelAvatarHash(seed) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < String(seed || "").length; index += 1) {
    hash ^= String(seed || "").charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) & 0x7fffffff;
  }
  return hash;
}

export function sessionPixelAvatarCells(seed) {
  const hash = sessionPixelAvatarHash(seed);
  const cells = Array.from({ length: 25 }, () => false);
  for (let y = 0; y < 5; y += 1) {
    for (let x = 0; x < 3; x += 1) {
      const bitIndex = y * 3 + x;
      const isFilled = ((hash >> bitIndex) & 1) === 1 || (x === 1 && y === 2);
      if (!isFilled) {
        continue;
      }
      cells[y * 5 + x] = true;
      cells[y * 5 + (4 - x)] = true;
    }
  }
  return cells;
}

export function sessionPixelAvatarTone(seed) {
  return sessionPixelAvatarHash(seed) % 6;
}

export function appendAssistantDelta(views, streamingByKey, fallbackRef, message, payload, jsonPayload) {
  const delta = payload.chunk || jsonPayload.delta || "";
  if (!delta) {
    return fallbackRef;
  }

  const key = assistantMessageKey(payload, jsonPayload);
  const assistantPhase = String(jsonPayload.phase || "").trim();
  let view = key ? streamingByKey.get(key) : fallbackRef.current;
  if (!view) {
    view = {
      id: key || `assistant-${message.timestamp}`,
      kind: "assistant",
      label: "助手",
      text: "",
      sessionId: message.sessionId || payload.sessionId || "",
      timestamp: message.timestamp,
      markdown: true,
      streaming: true,
      assistantPhase,
    };
    views.push(view);
    if (key) {
      streamingByKey.set(key, view);
    } else {
      fallbackRef.current = view;
    }
  }
  view.text += delta;
  view.timestamp = message.timestamp;
  if (assistantPhase) {
    view.assistantPhase = assistantPhase;
  }
  view.turnId = String(jsonPayload.turnId || payload.turnId || view.turnId || "").trim();
  view.itemId = String(jsonPayload.itemId || view.itemId || "").trim();
  return view;
}

const LEGACY_TRUNCATED_AGENT_MESSAGE_LENGTH = 4001;

function completedAssistantText(existingText, completedText, truncated = false) {
  if (truncated && existingText.length > completedText.length && existingText.startsWith(completedText)) return existingText;
  const legacyPrefix = completedText.endsWith("…")
    ? completedText.slice(0, -1)
    : "";
  // 仅兼容旧 Gateway 固定的 4000 字符截断，正常终态仍应覆盖流式草稿。
  return existingText.length > completedText.length
    && completedText.length === LEGACY_TRUNCATED_AGENT_MESSAGE_LENGTH
    && legacyPrefix.length === LEGACY_TRUNCATED_AGENT_MESSAGE_LENGTH - 1
    && existingText.startsWith(legacyPrefix)
    ? existingText
    : completedText;
}

export function completeAssistantMessage(views, streamingByKey, fallbackRef, message, payload, jsonPayload, item) {
  if (typeof item.text !== "string") {
    return;
  }

  const key = assistantMessageKey(payload, jsonPayload, item);
  const assistantPhase = String(item.phase || jsonPayload.phase || "").trim();
  const view = key ? streamingByKey.get(key) : fallbackRef.current;
  if (view) {
    view.text = completedAssistantText(view.text, item.text, item.textTruncated);
    view.agentContent = item.textContent;
    view.textTruncated = item.textTruncated === true;
    view.contentBlocks = normalizeAssistantContentBlocks(item.contentBlocks);
    view.sessionId = message.sessionId || payload.sessionId || view.sessionId || "";
    view.timestamp = message.timestamp;
    view.streaming = false;
    view.assistantPhase = assistantPhase;
    view.turnId = String(jsonPayload.turnId || payload.turnId || view.turnId || "").trim();
    view.itemId = String(item.id || jsonPayload.itemId || view.itemId || "").trim();
    if (key) {
      streamingByKey.delete(key);
    } else {
      fallbackRef.current = null;
    }
    return view;
  }

  const completedView = {
    id: key || `assistant-${message.timestamp}`,
    kind: "assistant",
    label: "助手",
    text: item.text,
    agentContent: item.textContent,
    textTruncated: item.textTruncated === true,
    contentBlocks: normalizeAssistantContentBlocks(item.contentBlocks),
    sessionId: message.sessionId || payload.sessionId || "",
    timestamp: message.timestamp,
    markdown: true,
    assistantPhase,
    turnId: String(jsonPayload.turnId || payload.turnId || "").trim(),
    itemId: String(item.id || jsonPayload.itemId || "").trim(),
  };
  views.push(completedView);
  return completedView;
}

const SESSION_MEMORY_CITATION_ENTRY_LIMIT = 8;
const SESSION_MEMORY_CITATION_SCAN_LIMIT = 32;
const SESSION_MEMORY_CITATION_SOURCE_LIMIT = 20;
const SESSION_MEMORY_CITATION_NOTE_LIMIT = 240;

function normalizeSessionMemoryCitationView(message) {
  if (message?.type !== "session-memory-citation") {
    return null;
  }
  const payload = message.payload || {};
  const entries = [];
  const sourceEntries = Array.isArray(payload.entries) ? payload.entries : [];
  for (const entry of sourceEntries.slice(0, SESSION_MEMORY_CITATION_SCAN_LIMIT)) {
    if (entries.length >= SESSION_MEMORY_CITATION_ENTRY_LIMIT) {
      break;
    }
    const note = typeof entry?.note === "string"
      ? Array.from(entry.note.trim()).slice(0, SESSION_MEMORY_CITATION_NOTE_LIMIT).join("")
      : "";
    if (!note) {
      continue;
    }
    const sourceLabel = typeof entry?.sourceLabel === "string"
      ? entry.sourceLabel.trim().slice(0, 80)
      : "";
    entries.push({ note, sourceLabel: sourceLabel || "历史记忆" });
  }
  if (entries.length === 0) {
    return null;
  }
  const sourceThreadCount = Number(payload.sourceThreadCount);
  return {
    turnId: typeof payload.turnId === "string" ? payload.turnId.trim().slice(0, 160) : "",
    itemId: typeof payload.itemId === "string" ? payload.itemId.trim().slice(0, 160) : "",
    entries,
    sourceThreadCount: Number.isFinite(sourceThreadCount)
      ? Math.min(SESSION_MEMORY_CITATION_SOURCE_LIMIT, Math.max(0, Math.floor(sourceThreadCount)))
      : 0,
  };
}

function attachSessionMemoryCitation(view, citation) {
  if (!view || !citation) {
    return false;
  }
  view.memoryCitation = citation;
  return true;
}

export function upsertSessionView(views, viewById, view) {
  if (!view?.id) {
    views.push(view);
    return;
  }
  const existingIndex = viewById.get(view.id);
  if (existingIndex === undefined) {
    viewById.set(view.id, views.length);
    views.push(view);
    return;
  }
  const current = views[existingIndex];
  if (current.antigravityTool && view.antigravityTool) {
    if (["completed", "failed", "cancelled"].includes(current.eventStatus)
      && !["completed", "failed", "cancelled"].includes(view.eventStatus)) return;
    view = { ...view, timestamp: current.timestamp };
  }
  if (current.claudeToolStatus && view.claudeToolStatus) {
    // 历史分页与实时开始事件交错时保留已知终态。
    if (current.claudeToolStatus !== "running" && view.claudeToolStatus === "running") return;
    view = { ...view, timestamp: current.timestamp };
  }
  if (current.compactionStatus && view.compactionStatus) {
    if (current.compactionStatus !== "running" && view.compactionStatus === "running") return;
    view = { ...view, timestamp: current.timestamp };
  }
  // 局部快照替换正文时只继承缺失元数据，不把未知退出码转换为 0。
  view = { ...view };
  for (const field of ["toolType", "eventStatus", "exitCode", "eventLevel", "command", "eventType"]) {
    if (view[field] === undefined && current[field] !== undefined) view[field] = current[field];
  }
  views[existingIndex] = view;
}

export function appendCommandOutputDelta(views, viewById, message, payload, jsonPayload) {
  const itemId = jsonPayload.itemId || "";
  if (!itemId) {
    return;
  }
  const id = `command-${itemId}`;
  const existingIndex = viewById.get(id);
  const existing = existingIndex === undefined ? null : views[existingIndex];
  const outputChunk = payload.chunk || jsonPayload.delta || "";
  const metadata = structuredEventFields({
    ...existing, ...jsonPayload,
    type: jsonPayload.type || jsonPayload.itemType
      || (jsonPayload.sourceProvider === "deepseek-harness" ? undefined : "commandExecution"),
    eventStatus: jsonPayload.status ?? existing?.eventStatus ?? "running",
  });
  // 输出增量不代表重新开始，已知终态及对应等级必须保留。
  if (["completed", "failed", "cancelled", "interrupted"].includes(existing?.eventStatus)) {
    metadata.eventStatus = existing.eventStatus;
    metadata.eventLevel = existing.eventLevel;
  }
  if (jsonPayload.sourceProvider === "deepseek-harness") {
    const previousDetail = existing?.details?.find((detail) => detail.title === "执行结果")?.body || "";
    const mergedOutput = `${previousDetail}${outputChunk}`;
    const command = String(jsonPayload.command || "").trim();
    const path = String(jsonPayload.path || "").trim();
    const summary = normalizeInlineText(jsonPayload.summary || "", 480);
    const toolName = normalizeInlineText(jsonPayload.toolName || "", 120);
    const retainedDetails = Array.isArray(existing?.details)
      ? existing.details.filter((detail) => detail.title !== "执行结果")
      : buildEventDetails(
        message,
        jsonPayload,
        [
          ...(command ? [{ title: "命令", body: command }] : []),
          ...(path ? [{ title: "目标", body: path }] : []),
        ],
        { hideRawStructure: true },
      );
    upsertSessionView(views, viewById, {
      ...metadata,
      eventType: "tool-call",
      id,
      kind: "event",
      label: existing?.label || toolName || "工具执行",
      text: existing?.text || summary || path || (command ? normalizeCommandText(command) : "工具执行中"),
      timestamp: message.timestamp,
      tone: existing?.tone || "",
      details: [
        ...retainedDetails,
        {
          title: "执行结果",
          body: mergedOutput.trim() ? mergedOutput : "暂无输出",
        },
      ],
    });
    return;
  }
  const previousDetail = existing?.details?.find((detail) => detail.title === "实时输出")?.body || "";
  const mergedOutput = `${previousDetail}${outputChunk}`;
  upsertSessionView(views, viewById, {
    ...metadata,
    eventType: "tool-call",
    id,
    kind: "event",
    label: "输出流",
    text: existing?.text || "命令执行中",
    timestamp: message.timestamp,
    tone: "",
    details: buildEventDetails(
      message,
      jsonPayload,
      [{
        title: "实时输出",
        body: mergedOutput.trim() ? mergedOutput : "暂无输出",
      }],
      { hideRawStructure: true },
    ),
  });
}

function normalizeGeneratedImageView(message) {
  if (message?.type !== "session-generated-image") {
    return null;
  }
  const payload = message.payload || {};
  const imageId = String(payload.imageId || "").trim();
  const sha256 = String(payload.sha256 || "").trim().toLowerCase();
  const relativePath = String(payload.relativePath || "").trim();
  const identity = imageId || sha256 || relativePath;
  if (!identity || !relativePath) {
    return null;
  }
  const turnId = String(payload.turnId || "").trim();
  const byteSize = Number(payload.byteSize);
  return {
    id: turnId ? `generated-images-${turnId}` : `generated-image-${identity}`,
    kind: "generated-image",
    label: "图片",
    text: String(payload.revisedPrompt || "").trim() || "生成图片",
    sessionId: String(message.sessionId || payload.sessionId || "").trim(),
    turnId,
    timestamp: message.timestamp,
    images: [{
      imageId,
      sha256,
      mimeType: String(payload.mimeType || "application/octet-stream").trim(),
      byteSize: Number.isFinite(byteSize) && byteSize > 0 ? Math.round(byteSize) : 0,
      relativePath,
      revisedPrompt: String(payload.revisedPrompt || "").trim(),
    }],
  };
}

function generatedImageIdentity(image) {
  return String(image?.imageId || image?.sha256 || image?.relativePath || "").trim();
}

function appendGeneratedImageView(views, viewById, message) {
  const incoming = normalizeGeneratedImageView(message);
  if (!incoming) {
    return;
  }
  const existingIndex = viewById.get(incoming.id);
  if (existingIndex === undefined) {
    upsertSessionView(views, viewById, incoming);
    return;
  }
  const existing = views[existingIndex];
  const identities = new Set((existing.images || []).map(generatedImageIdentity));
  const image = incoming.images[0];
  const identity = generatedImageIdentity(image);
  if (!identity || identities.has(identity)) {
    return;
  }
  // 图片事件可能分多次到达；只在新增图片时推进时间，重复快照不改变视图。
  views[existingIndex] = {
    ...existing,
    text: existing.text === "生成图片" ? incoming.text : existing.text,
    timestamp: incoming.timestamp,
    images: [...existing.images, image],
  };
}

export function sessionMessageViews(entries, currentRequests = []) {
  const questions = questionIndex(entries, currentRequests);
  const views = [];
  const streamingByKey = new Map();
  const fallbackRef = { current: null };
  const viewById = new Map();
  const assistantByItemId = new Map();
  const assistantByTurnId = new Map();
  const pendingMemoryCitations = [];
  const seenMessages = new Set();
  const activeCompactions = new Map();
  const pendingPiViews = new Map();
  const upsertCompactionAware = (view) => {
    upsertSessionView(views, viewById, view);
    if (view.piEventType) {
      const current = views[viewById.get(view.id)];
      if (isPendingPiView(current)) pendingPiViews.set(view.id, current);
      else pendingPiViews.delete(view.id);
    }
    if (!view.compactionStatus) return;
    const current = views[viewById.get(view.id)];
    if (current.compactionStatus === "running") activeCompactions.set(view.id, current);
    else activeCompactions.delete(view.id);
  };
  const hasUnifiedTimeline = hasAgentTimelineEntries(entries);
  const unifiedTimelineTurnIds = hasUnifiedTimeline
    ? agentTimelineCoveredTurnIds(entries)
    : new Set();

  const registerAssistantView = (view) => {
    if (!view) {
      return;
    }
    if (view.itemId) {
      assistantByItemId.set(view.itemId, view);
    }
    if (view.turnId) {
      assistantByTurnId.set(view.turnId, view);
    }
    for (let index = pendingMemoryCitations.length - 1; index >= 0; index -= 1) {
      const citation = pendingMemoryCitations[index];
      const matchesItem = citation.itemId && citation.itemId === view.itemId;
      const matchesTurnWithoutItem = !citation.itemId
        && citation.turnId
        && citation.turnId === view.turnId;
      if (matchesItem || matchesTurnWithoutItem) {
        attachSessionMemoryCitation(view, citation);
        pendingMemoryCitations.splice(index, 1);
      }
    }
  };

  for (const entry of entries) {
    const messageKey = sessionEventMessageKey(entry);
    if (messageKey && seenMessages.has(messageKey)) {
      continue;
    }
    if (messageKey) {
      seenMessages.add(messageKey);
    }
    const message = entry?.message || entry;
    const payload = message?.payload || {};
    const jsonPayload = payload.jsonPayload || {};
    const item = jsonPayload.item || {};

    if (message?.type === "session-finished" ||
        (message?.type === "session-output" && payload.eventType === "turn/completed")) {
      const turnId = jsonPayload.turnId || jsonPayload.turn?.id;
      for (const current of activeCompactions.values()) {
        if (message.type !== "session-finished" && (!turnId || turnId !== current.turnId)) continue;
        upsertCompactionAware(contextCompactionView({ status: "cancelled" }, current));
      }
      const status = jsonPayload.turn?.status || payload.status || payload.session?.status;
      for (const current of pendingPiViews.values()) {
        if (message.type !== 'session-finished' && (!turnId || turnId !== current.turnId)) continue;
        const closed = interruptPiView(current, status);
        if (closed) upsertCompactionAware(closed);
      }
    }

    const request = ["input-requested", "input-resolved"].includes(message?.type)
      ? questions.byId.get(payload.request?.id)
      : questions.byItem.get(item.id || jsonPayload.itemId);
    if (request) {
      upsertSessionView(views, viewById, inputQuestionView(request));
      continue;
    }

    const memoryCitation = normalizeSessionMemoryCitationView(message);
    if (memoryCitation) {
      const exactView = memoryCitation.itemId
        ? assistantByItemId.get(memoryCitation.itemId)
        : null;
      const turnView = !memoryCitation.itemId && memoryCitation.turnId
        ? assistantByTurnId.get(memoryCitation.turnId)
        : null;
      if (!attachSessionMemoryCitation(exactView || turnView, memoryCitation)) {
        pendingMemoryCitations.push(memoryCitation);
      }
      continue;
    }

    if (message?.type === "session-generated-image") {
      appendGeneratedImageView(views, viewById, message);
      continue;
    }

    if (message?.type === "schedule-draft") {
      const draftView = scheduleDraftViewFromEvent(message);
      if (draftView) upsertSessionView(views, viewById, draftView);
      continue;
    }

    if (message?.type === "schedule-draft-updated") {
      const draftId = String(message.payload?.draftId || "").trim();
      const viewId = `schedule-draft-${draftId}`;
      const existingIndex = viewById.get(viewId);
      if (existingIndex !== undefined) {
        views[existingIndex] = applyScheduleDraftUpdate(views[existingIndex], message);
      }
      continue;
    }

    if (message?.type === "schedule-run-result") {
      const resultView = scheduleRunResultViewFromEvent(message);
      if (resultView) upsertSessionView(views, viewById, resultView);
      continue;
    }

    if (message?.type === "session-plan-updated"
      || (message?.type === "session-output" && payload.eventType === "turn/plan/updated")) {
      const planView = sessionPlanViewFromSnapshot(sessionPlanSnapshotFromMessage(message), message);
      if (planView) upsertSessionView(views, viewById, planView);
      continue;
    }

    if (message?.type === "session-timeline") {
      const timelinePlanSnapshot = sessionPlanSnapshotFromMessage(message);
      const timelinePlanView = sessionPlanViewFromSnapshot(timelinePlanSnapshot, message);
      for (const timelineView of agentTimelineViews(message)) {
        upsertCompactionAware(timelineView);
        if (timelineView.kind === "assistant") {
          registerAssistantView(timelineView);
        }
      }
      if (timelinePlanView) {
        upsertSessionView(views, viewById, timelinePlanView);
      }
      continue;
    }

    // 新时间线已经包含同一批 Claude 内容时，不再同时渲染兼容 session-output。
    if (
      hasUnifiedTimeline
      && message?.type === "session-output"
      && unifiedTimelineTurnIds.has(String(jsonPayload.turnId || "").trim())
    ) {
      continue;
    }

    if (message?.type === "session-output" && ["item/reasoning/textDelta", "item/reasoning/summaryTextDelta", "item/reasoning/completed"].includes(payload.eventType)) {
      const itemId = jsonPayload.itemId || item.id || jsonPayload.turnId || message.timestamp;
      const id = `reasoning-${itemId}`;
      const previous = views[viewById.get(id)];
      const ended = payload.eventType === 'item/reasoning/completed';
      if (!ended && previous?.reasoningComplete) continue;
      const body = ended ? String(jsonPayload.text || previous?.details?.[0]?.body || '')
        : `${previous?.details?.[0]?.body || ''}${payload.chunk || jsonPayload.delta || ''}`;
      upsertCompactionAware({ ...structuredEventFields(jsonPayload, ended ? 'completed' : 'running'),
        id, kind: 'event', label: '思考', piEventType: 'reasoning',
        sessionId: message.sessionId || payload.sessionId || '', itemId,
        text: ended ? jsonPayload.status === 'cancelled' ? '思考已中断' : jsonPayload.status === 'failed' ? '思考未完成' : '思考完成' : body,
        reasoningComplete: ended, eventType: 'reasoning',
        details: [{ title: '思考过程', body, expanded: false, agentContent: jsonPayload.textContent },
          ...(jsonPayload.textTruncated ? [{ title: '提示', body: jsonPayload.textContent
            ? '思考较长，已显示预览' : '思考预览已截断，完整内容未保留' }] : [])],
        timestamp: previous?.timestamp || message.timestamp, turnId: jsonPayload.turnId });
      continue;
    }

    if (message?.type === "session-output" && payload.eventType === "item/completed" && item.type === "reasoning") {
      const itemId = item.id || jsonPayload.itemId || message.timestamp;
      const id = `reasoning-${itemId}`;
      const previous = views[viewById.get(id)];
      const body = extractReasoningItemText(item) || previous?.details?.[0]?.body || "";
      if (body) {
        upsertCompactionAware({
          ...structuredEventFields({ ...jsonPayload, ...item }, "completed"),
          id,
          kind: "event",
          label: "思考",
          piEventType: "reasoning",
          sessionId: message.sessionId || payload.sessionId || "",
          itemId,
          text: "思考完成",
          reasoningComplete: true,
          eventType: "reasoning",
          details: [{ title: "思考过程", body, expanded: false, agentContent: jsonPayload.textContent }],
          timestamp: previous?.timestamp || message.timestamp,
          turnId: jsonPayload.turnId,
        });
      }
      continue;
    }

    if (message?.type === "session-output" && jsonPayload.sourceProvider === "claude-code" && item.timelineItem) {
      const view = claudeToolView(message, payload);
      if (view) upsertCompactionAware(view);
      continue;
    }

    if (message?.type === "session-output" && payload.eventType === "item/agentMessage/delta") {
      registerAssistantView(
        appendAssistantDelta(views, streamingByKey, fallbackRef, message, payload, jsonPayload),
      );
      continue;
    }

    if (message?.type === "session-output" && payload.eventType === "item/completed" && item.type === "agentMessage") {
      registerAssistantView(
        completeAssistantMessage(views, streamingByKey, fallbackRef, message, payload, jsonPayload, item),
      );
      continue;
    }

    if (message?.type === "session-output" && payload.eventType === "item/commandExecution/outputDelta") {
      appendCommandOutputDelta(views, viewById, message, payload, jsonPayload);
      continue;
    }

    const view = sessionMessageView(message);
    if (view) {
      if (view.eventType === "context/compaction-advisory" &&
          views.at(-1)?.compactionStatus === "completed") continue;
      if (view.kind === "user") {
        const previous = [...views].reverse().find((item) => item.kind !== "event");
        if (
          previous?.kind === "user"
          && !message.payload?.clientUserMessageId
          && previous.text.trim() === view.text.trim()
          && messageContextSignature(previous) === messageContextSignature(view)
        ) {
          continue;
        }
      }
      upsertCompactionAware(view);
    }
  }

  // 引用带有 itemId 时优先等待精确助手项，事件流结束后才按 turnId 降级关联。
  for (const citation of pendingMemoryCitations) {
    const view = citation.itemId ? assistantByItemId.get(citation.itemId) : null;
    attachSessionMemoryCitation(
      view || (citation.turnId ? assistantByTurnId.get(citation.turnId) : null),
      citation,
    );
  }

  return views;
}

export function sessionMessageCategory(view) {
  const details = Array.isArray(view.details) ? view.details : [];
  const detailTitles = details.map((detail) => detail.title || "").join(" ");
  const label = view.label || "";
  const text = view.text || "";
  if (view.kind === "assistant") {
    return "assistant";
  }
  if (view.kind === "plan") {
    return "status";
  }
  if (view.kind === "input-request" || view.kind === "schedule-draft" || view.kind === "schedule-run-result") {
    return "input";
  }
  if (view.kind === "error" || label.includes("错误")) {
    return "error";
  }
  if (label.includes("警告")) {
    return "warning";
  }
  if (label.includes("状态")) {
    return "status";
  }
  if (label.includes("授权")) {
    return "approval";
  }
  if (label.includes("输入")) {
    return "input";
  }
  // 结构化 shell 事件优先按命令分类；命令输出可能带有 Diff 详情，不能因此伪装成文件变更。
  if (view.toolType === "shell" || view.isCommand === true) {
    return "command";
  }
  if (
    label.includes("代码变更") ||
    detailTitles.includes("变更详情") ||
    detailTitles.includes("Diff 详情")
  ) {
    return "file";
  }
  if (
    label.includes("命令") ||
    label.includes("输出流") ||
    text.includes("命令执行") ||
    detailTitles.includes("命令") ||
    detailTitles.includes("输出") ||
    detailTitles.includes("实时输出")
  ) {
    return "command";
  }
  return view.kind || "event";
}

export function sessionMessageSearchText(view) {
  const details = Array.isArray(view.details) ? view.details : [];
  const memoryEntries = Array.isArray(view.memoryCitation?.entries)
    ? view.memoryCitation.entries
    : [];
  return [
    view.label,
    view.text,
    view.kind,
    view.explanation,
    ...(view.steps || []).map((step) => step?.step),
    ...(view.attachments || []).flatMap((item) => [item.name, item.relativePath]),
    ...(view.workspaceFileRefs || []).flatMap((item) => [item.name, item.path]),
    view.memoryCitation ? "引用了历史记忆" : "",
    view.memoryCitation?.sourceThreadCount
      ? `${view.memoryCitation.sourceThreadCount} 个来源会话`
      : "",
    ...scheduleDraftSearchTerms(view.draft),
    ...scheduleRunResultSearchTerms(view.result),
    ...memoryEntries.flatMap((item) => [item.sourceLabel, item.note]),
    ...details.flatMap((detail) => [detail.title, detail.body]),
  ].join(" ").toLowerCase();
}

export function compactEventText(value, maxLength = 180) {
  const normalized = String(value || "").replace(/\s+/g, " ").trim();
  if (!normalized) {
    return "事件已更新";
  }
  return normalized.length > maxLength ? `${normalized.slice(0, maxLength - 3)}...` : normalized;
}

import { piEventView, interruptPiView, isPendingPiView } from "./console-pi-events.js?v=process-tones-20261030";

export function sessionMessageView(entry) {
  const message = entry?.message || entry;
  const view = sessionMessageViewContent(entry);
  if (!view) return null;
  const payload = message.payload || {};
  const data = payload.jsonPayload || payload;
  const source = { ...data, ...data.item };
  const eventType = payload.eventType || "";
  const itemEvent = ["item/started", "item/completed"].includes(eventType);
  const level = message.type === "error" || eventType.startsWith("error") ? "error"
    : eventType.startsWith("warning") ? "warning" : source.level;
  const metadata = structuredEventFields({ ...source, level },
    message.type === "error" ? "failed" : itemEvent ? (eventType === "item/started" ? "running" : "completed") : undefined);
  return {
    ...metadata,
    ...(itemEvent ? {
      eventType: source.type === "reasoning" ? "reasoning" : "tool-call",
      callId: String(data.item?.id || data.itemId || ""),
      turnId: String(data.turnId || data.turn?.id || payload.turnId || ""),
      ...(source.type === "collabAgentToolCall" && String(source.tool || "").toLowerCase() === "spawnagent"
        ? { agentLaunch: true } : {}),
    } : {}),
    ...view,
  };
}

function sessionMessageViewContent(entry) {
  const message = entry?.message || entry;
  if (!message) {
    return null;
  }

  if (message.type === "session-user-input") {
    const text = message.payload?.prompt || "";
    if (!String(text).trim()) {
      return null;
    }
    return {
      id: message.payload?.clientUserMessageId || `user-${message.sessionId || ""}-${message.timestamp}`,
      kind: "user",
      label: "用户",
      text,
      timestamp: message.timestamp,
      markdown: false,
      sessionId: message.sessionId || "",
      attachments: normalizeMessageAttachments(message.payload?.attachments),
      workspaceFileRefs: normalizeMessageWorkspaceFileRefs(
        message.payload?.workspaceFileRefs,
      ),
    };
  }

  if (message.type === "error") {
    return {
      id: `error-${message.timestamp}`,
      kind: "error",
      label: "错误",
      text: message.payload?.message || "发生错误",
      timestamp: message.timestamp,
      markdown: false,
    };
  }

  if (message.type === "approval-requested") {
    const approval = message.payload?.approval || {};
    const lines = ["检测到新的授权申请，请先确认后再继续执行。"];
    if (approval.summary) {
      lines.push(`待确认内容：${approval.summary}`);
    }
    if (approval.reason) {
      lines.push(`触发原因：${approval.reason}`);
    }
    return {
      id: `approval-requested-${approval.id || message.timestamp}`,
      kind: "event",
      label: "授权申请",
      text: lines.join("\n"),
      timestamp: message.timestamp,
      tone: "warning",
      details: buildEventDetails(message, approval, [
        ...(approval.command ? [{ title: "命令", body: approval.command }] : []),
        ...(approval.cwd ? [{ title: "工作目录", body: approval.cwd }] : []),
        ...(approval.requestMethod ? [{ title: "授权类型", body: approval.requestMethod }] : []),
        ...(approval.sourceEventType ? [{ title: "来源事件", body: approval.sourceEventType }] : []),
      ]),
    };
  }

  if (message.type === "approval-resolved") {
    const approval = message.payload?.approval || {};
    const decision = message.payload?.decision || approval.status || "";
    const decisionNote = approval.decisionNote || "";
    const lines = [];
    if (decisionNote === "auto-approved-for-workspace") {
      lines.push("该授权已按当前项目规则自动放行。");
    } else if (decisionNote === "always-approved-for-workspace") {
      lines.push("该授权已处理，并已加入当前项目的自动允许规则。");
    } else if (decision === "approved") {
      lines.push("该授权已批准，本轮继续执行。");
    } else if (decision === "rejected") {
      lines.push("该授权已拒绝，本轮已停止继续执行。");
    } else {
      lines.push("该授权状态已更新。");
    }
    if (approval.summary) {
      lines.push(`处理内容：${approval.summary}`);
    }
    return {
      id: `approval-resolved-${approval.id || message.timestamp}-${decisionNote || decision}`,
      kind: "event",
      label: "授权结果",
      text: lines.join("\n"),
      timestamp: message.timestamp,
      tone: "warning",
      details: buildEventDetails(message, approval, [
        ...(approval.resolvedAt ? [{ title: "处理时间", body: approval.resolvedAt }] : []),
        ...(approval.command ? [{ title: "命令", body: approval.command }] : []),
        ...(approval.cwd ? [{ title: "工作目录", body: approval.cwd }] : []),
      ]),
    };
  }

  if (message.type === "input-requested") {
    const request = message.payload?.request || {};
    const questions = Array.isArray(request.questions) ? request.questions : [];
    const detailBody = questions.map((question) => {
      const options = Array.isArray(question.options) ? question.options.map((option) => option.label).filter(Boolean).join(" / ") : "";
      return `${question.header || "未命名问题"}\n${question.question || ""}${options ? `\n可选项：${options}` : ""}`;
    }).join("\n\n");
    return {
      id: `input-requested-${request.id || message.timestamp}`,
      kind: "event",
      label: "输入请求",
      text: "AI 助手需要你补充一个选择项后才能继续。",
      timestamp: message.timestamp,
      tone: "warning",
      details: buildEventDetails(message, request, [{
        title: "问题详情",
        body: detailBody || "无题目明细",
      }]),
    };
  }

  if (message.type === "input-resolved") {
    const request = message.payload?.request || {};
    const answers = request.answers || {};
    const answerBody = Object.entries(answers).map(([key, value]) => `${key}: ${Array.isArray(value) ? value.join(" / ") : value}`).join("\n");
    return {
      id: `input-resolved-${request.id || message.timestamp}`,
      kind: "event",
      label: "输入完成",
      text: "选择项已提交，AI 助手将按你的选择继续执行。",
      timestamp: message.timestamp,
      tone: "warning",
      details: buildEventDetails(message, request, [{
        title: "已提交答案",
        body: answerBody || "无答案明细",
      }]),
    };
  }

  if (message.type === "session-status") {
    return null;
  }

  if (message.type === "session-finished") {
    const status = message.payload?.status || message.payload?.session?.status;
    return {
      id: `finish-${message.sessionId || ""}-${message.timestamp}`,
      kind: "event",
      label: "状态",
      text: status === "completed" ? "本次会话已完成" : status === "failed" ? "本次会话执行失败" : status === "cancelled" ? "本次会话已取消" : "本次会话已结束",
      timestamp: message.timestamp,
      sessionStatus: status || "",
    };
  }

  if (message.type !== "session-output") {
    return null;
  }

  const payload = message.payload || {};
  const jsonPayload = payload.jsonPayload || {};
  const item = jsonPayload.item || {};
  const antigravityView = antigravityEventView(message, payload);
  if (antigravityView) return antigravityView;
  // 统计快照只更新指示器，不因 JSON 较长而落到通用正文兜底。
  if (["claude-code/toolSnapshot", "thread/tokenUsage/updated", "thread/contextUsage/updated"].includes(payload.eventType)) return null;
  const claudeView = claudeToolView(message, payload);
  if (claudeView) return claudeView;
  const piView = piEventView(message, payload);
  if (piView) return piView;
  if (payload.eventType === "pi-agent/inputStatus") {
    const labels = { queued: jsonPayload.mode === "followUp" ? "输入已排队" : "插话已提交", sent: "输入已送入模型", cancelled: "输入未处理，已取消", failed: "输入未送入，请重试" };
    const status = jsonPayload.status;
    if (!jsonPayload.inputId || !labels[status]) return null;
    return { id: `pi-input-${jsonPayload.turnId}-${jsonPayload.inputId}`, kind: "event", label: "输入状态",
      text: labels[status], timestamp: message.timestamp, tone: status === "failed" ? "danger" : "muted",
      turnId: jsonPayload.turnId, piEventType: payload.eventType, piStatus: status };
  }
  if ((payload.eventType === "item/started" || payload.eventType === "item/completed") &&
      item.type === "contextCompaction") {
    if (!item.id) return null;
    return contextCompactionView({
      trigger: item.trigger, error: item.error, summary: item.summary, summaryContent: item.summaryContent,
      summaryTruncated: item.summaryTruncated, tokensBefore: item.tokensBefore,
      status: ["failed", "cancelled"].includes(item.status) ? item.status
        : payload.eventType === "item/started" ? "running" : "completed",
    }, { id: item.id, itemId: item.id, sessionId: message.sessionId || payload.sessionId || "", timestamp: message.timestamp, turnId: jsonPayload.turnId });
  }
  if (payload.eventType === "item/completed" && item.type === "collabAgentToolCall") {
    return {
      id: `started-${jsonPayload.itemId || item.id || message.timestamp}`,
      kind: "event",
      label: item.tool || "子 Agent 调度",
      text: `${item.tool || "子 Agent 调度"} · ${item.status === "failed" ? "执行失败" : "已完成"}`,
      timestamp: message.timestamp,
      details: buildEventDetails(message, jsonPayload),
    };
  }
  if (payload.eventType === "item/completed" && item.type === "agentMessage") {
    return null;
  }
  if (payload.eventType === "item/agentMessage/delta") {
    return null;
  }
  if (payload.eventType === "item/completed" && item.type === "commandExecution") {
    const command = item.command || "未知命令";
    const output = item.aggregatedOutput || "";
    const exitCode = item.exitCode == null ? "未知" : String(item.exitCode);
    return {
      id: `command-${item.id || message.timestamp}`,
      kind: "event",
      label: commandTag(command),
      text: normalizeInlineText(normalizeCommandText(command), 480),
      timestamp: message.timestamp,
      details: buildEventDetails(message, jsonPayload, [
        { title: "命令", body: command },
        { title: "输出", body: output || "无输出" },
        { title: "退出码", body: exitCode },
        ...(item.phase ? [{ title: "阶段", body: item.phase }] : []),
      ]),
    };
  }
  if (payload.eventType === "item/completed" && item.type === "fileChange") {
    const changes = Array.isArray(item.changes) ? item.changes : [];
    const fileNames = changes.slice(0, 3).map((change) => String(change.path || "未知文件").split("/").pop());
    const suffix = changes.length > 3 ? ` 等 ${changes.length} 个文件` : "";
    const detailBody = changes.map((change) => `${change.path || "未知路径"}\n${change.diff || ""}`).join("\n\n");
    return {
      id: `file-change-${item.id || message.timestamp}`,
      kind: "event",
      label: "代码变更",
      text: normalizeInlineText(fileNames.length ? `${fileNames.join("、")}${suffix}` : "文件变更", 480),
      timestamp: message.timestamp,
      details: buildEventDetails(message, jsonPayload, [
        { title: "摘要", body: changes.length ? `${changes.length} 个文件变更` : "文件变更" },
        { title: "变更详情", body: detailBody || "无明细" },
      ]),
    };
  }

  if (payload.eventType === "turn/diff/updated") {
    const diff = jsonPayload.diff || payload.chunk || "";
    return {
      id: `diff-${message.timestamp}`,
      kind: "event",
      label: "代码变更",
      text: "本轮生成了代码变更",
      timestamp: message.timestamp,
      details: buildEventDetails(message, jsonPayload, [{
        title: "Diff 详情",
        body: diff || "无 diff 内容",
      }]),
    };
  }

  if (payload.eventType === "foreground/approval-alert") {
    const summary = String(jsonPayload.summary || "").trim();
    const reason = String(jsonPayload.reason || "").trim();
    const lines = ["检测到新的待授权操作，请先完成确认后再继续执行。"];
    if (summary) {
      lines.push(`待确认内容：${summary}`);
    }
    if (reason) {
      lines.push(`触发原因：${reason}`);
    }
    return {
      id: `foreground-approval-${message.sessionId || ""}-${message.timestamp}`,
      kind: "event",
      label: "授权申请",
      text: lines.join("\n"),
      timestamp: message.timestamp,
      tone: "warning",
    };
  }

  if (String(payload.eventType || "").startsWith("warning") || String(payload.eventType || "").startsWith("error")) {
    const text = warningOrErrorText({ eventType: payload.eventType || "", chunk: payload.chunk || "", jsonPayload, payload });
    if (String(payload.eventType || "").startsWith("warning") && isCompactionAdvisory(text)) {
      return compactionAdvisoryView({ id: `system-${message.timestamp}`, timestamp: message.timestamp });
    }
    return {
      id: `system-${message.timestamp}`,
      kind: "event",
      label: String(payload.eventType || "").startsWith("error") ? "错误" : "警告",
      text,
      timestamp: message.timestamp,
      tone: String(payload.eventType || "").startsWith("error") ? "danger" : "warning",
      details: buildEventDetails(message, jsonPayload),
    };
  }

  // -- 扩展事件类型：工具开始、思考、子任务、内存回忆、通知 --

  if (payload.eventType === "provider/contextInjected") {
    const label = normalizeInlineText(jsonPayload.label || "运行时上下文", 480);
    const path = String(jsonPayload.path || "").trim();
    return {
      id: `context-${jsonPayload.itemId || message.timestamp}`,
      kind: "event",
      label: "上下文注入",
      text: label,
      timestamp: message.timestamp,
      tone: "muted",
      details: buildEventDetails(
        message,
        jsonPayload,
        path && path !== label ? [{ title: "目标", body: path }] : [],
        { hideRawStructure: true },
      ),
    };
  }

  // 有些历史窗口只保留启动调用的回执；与开始帧共用 started-ID，不生成第二个派发行。
  if (payload.eventType === "item/started" || (payload.eventType === "item/completed"
      && item.type === "subAgentActivity" && item.kind === "started")) {
    const itemType = String(item.type || jsonPayload.itemType || "").trim();
    const toolName = normalizeInlineText(
      item.toolName
        || jsonPayload.toolName
        || item.tool
        || jsonPayload.tool
        || item.name
        || jsonPayload.name
        || "",
      120,
    );
    const command = String(item.command || jsonPayload.command || "").trim();
    const path = String(item.path || jsonPayload.path || "").trim();
    const summary = normalizeInlineText(item.summary || jsonPayload.summary || "", 480);
    const sourceProvider = String(jsonPayload.sourceProvider || "").trim();
    const itemId = jsonPayload.itemId || item.id || message.timestamp;
    const isDeepSeekHarness = sourceProvider === "deepseek-harness";
    const agentDescription = normalizeInlineText(
      item.agentDescription || item.description || item.agentId || jsonPayload.agentDescription || "",
      160,
    );
    const isSubAgent = itemType === "subAgentActivity";
    const structuredLabel = Object.prototype.hasOwnProperty.call(STARTED_TOOL_TYPE_LABELS, itemType)
      ? STARTED_TOOL_TYPE_LABELS[itemType]
      : "";

    // Codex 某些版本只发送 threadId/turnId 的裸开始事件；它不包含可展示信息，
    // 继续渲染只会形成“执行工具：”空卡片并放大长会话的 DOM 开销。
    if (!isSubAgent && !toolName && !structuredLabel && !command) {
      return null;
    }

    const label = isSubAgent
      ? (agentDescription || "子任务")
      : (toolName || structuredLabel || "工具执行");
    let text;
    if (isDeepSeekHarness && summary) {
      text = summary;
    } else if (isSubAgent) {
      text = agentDescription ? `启动子任务：${agentDescription}` : "正在启动子任务";
    } else if (itemType === "commandExecution") {
      text = command ? `执行命令：${normalizeInlineText(normalizeCommandText(command), 480)}` : "正在执行命令";
    } else if (itemType === "fileChange") {
      text = "正在修改文件";
    } else if (itemType === "imageGeneration") {
      text = "正在生成图片";
    } else if (itemType === "webSearch") {
      text = "正在联网搜索";
    } else {
      text = toolName ? `执行工具：${toolName}` : "正在执行工具";
    }
    return {
      id: isDeepSeekHarness || itemType === "commandExecution" ? `command-${itemId}` : `started-${itemId}`,
      kind: "event",
      label,
      text,
      timestamp: message.timestamp,
      details: buildEventDetails(
        message,
        jsonPayload,
        isDeepSeekHarness
          ? [
            ...(command ? [{ title: "命令", body: command }] : []),
            ...(path ? [{ title: "目标", body: path }] : []),
          ]
          : [],
        { hideRawStructure: isDeepSeekHarness },
      ),
    };
  }

  if (payload.eventType === "item/agentMessage/thinking") {
    const tokens = jsonPayload.thinkingTokens || 0;
    return {
      id: `thinking-${message.timestamp}`,
      eventType: "reasoning",
      ...structuredEventFields(jsonPayload, "running"),
      kind: "event",
      label: "思考中",
      text: `已使用 ${tokens.toLocaleString()} thinking tokens`,
      timestamp: message.timestamp,
      tone: "muted",
    };
  }

  if (payload.eventType === "session/memory-recall") {
    const recall = jsonPayload.memoryRecall || {};
    return {
      id: `memory-${message.timestamp}`,
      kind: "event",
      label: "记忆回忆",
      text: `回忆了 ${recall.count || 0} 条${recall.mode === "synthesize" ? "综合" : ""}记忆`,
      timestamp: message.timestamp,
    };
  }

  if (String(payload.eventType || "").startsWith("info/")) {
    const text = jsonPayload.message || payload.chunk || "";
    if (text) {
      return {
        id: `info-${message.timestamp}`,
        kind: "event",
        label: "信息",
        text,
        timestamp: message.timestamp,
        tone: "muted",
      };
    }
  }

  // -- Fallback：未知 eventType 但有 chunk 文本时，作为通用事件显示 --
  if (payload.chunk && String(payload.chunk).trim()) {
    const chunkText = String(payload.chunk).trim();
    // 跳过纯 JSON 状态更新（如 tokenUsage）
    if (!chunkText.startsWith("{") || chunkText.length > 200) {
      return {
        id: `event-${message.timestamp}`,
        kind: "event",
        label: String(payload.eventType || "事件").split("/").pop() || "事件",
        text: chunkText.length > 500 ? `${chunkText.slice(0, 500)}…` : chunkText,
        timestamp: message.timestamp,
        tone: "muted",
      };
    }
  }

  return null;
}
