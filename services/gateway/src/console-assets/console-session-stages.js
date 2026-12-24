import { isConsoleEnglish, t } from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";

const MAXIMUM_FALLBACK_ELAPSED_MS = 7 * 24 * 60 * 60 * 1000;

function timestampMs(value) {
  const parsed = Date.parse(String(value || ""));
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeTerminalStatus(value) {
  const normalized = String(value || "").trim().toLowerCase();
  if (normalized === "completed" || normalized === "failed") {
    return normalized;
  }
  if (normalized === "cancelled" || normalized === "canceled") {
    return "cancelled";
  }
  return "";
}

function terminalStatusFromView(view) {
  const explicit = normalizeTerminalStatus(view?.sessionStatus);
  if (explicit) {
    return explicit;
  }
  if (view?.label !== "状态") {
    return "";
  }
  const text = String(view.text || "");
  if (text.includes("失败")) {
    return "failed";
  }
  if (text.includes("取消")) {
    return "cancelled";
  }
  if (text.includes("完成") || text.includes("结束")) {
    return "completed";
  }
  return "";
}

function stageElapsedMs({ stage, nextStage, finalAnswer, terminalView, isCurrent, now }) {
  const startedAt = timestampMs(stage.firstView?.timestamp);
  let endedAt = timestampMs(nextStage?.firstView?.timestamp)
    ?? timestampMs(finalAnswer?.timestamp)
    ?? timestampMs(terminalView?.timestamp);
  if (endedAt === null && isCurrent) {
    endedAt = now.getTime();
  }
  endedAt ??= timestampMs(stage.lastView?.timestamp);
  if (startedAt === null || endedAt === null) {
    return null;
  }
  const elapsedMs = endedAt - startedAt;
  if (elapsedMs < 0 || elapsedMs > MAXIMUM_FALLBACK_ELAPSED_MS) {
    return null;
  }
  return elapsedMs;
}

function finalAnswerForRound(views, isClosed) {
  const lastView = views.at(-1);
  if (lastView?.kind === "assistant" && lastView.assistantPhase === "final_answer") {
    return lastView;
  }
  const assistants = views.filter((view) => view.kind === "assistant");
  if (!isClosed || assistants.some((view) => String(view.assistantPhase || "").trim())) {
    return null;
  }
  for (let index = assistants.length - 1; index >= 0; index -= 1) {
    if (!assistants[index].streaming) {
      return assistants[index];
    }
  }
  return null;
}

function stageId(view) {
  return `stage-${String(view?.id || view?.timestamp || "unknown")}`;
}

export function collectTurnSpeeds(events) {
  const result = Object.create(null);
  for (const entry of events || []) {
    const message = entry?.message || entry;
    if (message?.type !== "session-output") continue;
    const payload = message.payload;
    if (payload?.eventType !== "thread/tokenUsage/updated") continue;
    const turnId = String(payload.jsonPayload?.turnId || "").trim();
    const speed = payload.jsonPayload?.tokenUsage?.turnSpeed;
    if (!turnId || !speed || typeof speed.tokensPerSecond !== "number" || !Number.isFinite(speed.tokensPerSecond) || speed.tokensPerSecond <= 0) {
      continue;
    }
    result[turnId] = {
      tokensPerSecond: speed.tokensPerSecond,
      outputTokens: Number(speed.outputTokens) || 0,
      generationMs: Number(speed.generationMs) || 0,
      ...(typeof speed.totalMs === "number" && Number.isFinite(speed.totalMs) ? { totalMs: speed.totalMs } : {}),
      ...(typeof speed.nonLlmMs === "number" && Number.isFinite(speed.nonLlmMs) ? { nonLlmMs: speed.nonLlmMs } : {}),
      ...(typeof speed.ttftMs === "number" && Number.isFinite(speed.ttftMs) ? { ttftMs: speed.ttftMs } : {}),
    };
  }
  return result;
}

function buildRoundEntries(
  round,
  now,
  fallbackStatus = "",
  turnFileCounts = {},
  turnFileChanges = {},
  turnSpeeds = {},
  activeFloatingPlanId = "",
) {
  const detachedViews = round.views.filter((view) => {
    // 顶部计划栏正在展示的进行中计划只留在顶栏，待完成或本轮结束后再在流水中呈现，避免双份重复。
    if (
      view?.kind === "plan"
      && activeFloatingPlanId
      && view.id === activeFloatingPlanId
      && !view.isCompleted
    ) {
      return false;
    }
    return (
      view?.kind === "plan"
      || view?.kind === "generated-image"
      || view?.kind === "schedule-draft"
      || view?.kind === "schedule-run-result"
      || view?.kind === "input-request"
    );
  });
  // 执行计划、图片、任务确认和调度结果都必须直接可见，不能跟随处理过程一起折叠。
  const stageCandidateViews = round.views.filter((view) => (
    view?.kind !== "plan"
    && view?.kind !== "generated-image"
    && view?.kind !== "schedule-draft"
    && view?.kind !== "schedule-run-result"
    && view?.kind !== "input-request"
  ));
  const terminalView = [...stageCandidateViews].reverse().find((view) => terminalStatusFromView(view)) || null;
  const terminalStatus = terminalStatusFromView(terminalView)
    || normalizeTerminalStatus(fallbackStatus);
  const visibleViews = stageCandidateViews.filter((view) => view !== terminalView);
  const lastVisibleView = visibleViews.at(-1);
  const exactFinalAnswer = lastVisibleView?.kind === "assistant"
    && lastVisibleView.assistantPhase === "final_answer"
    ? lastVisibleView
    : null;
  const isClosed = round.closedByNextUser || Boolean(terminalStatus) || Boolean(exactFinalAnswer);
  const finalAnswer = finalAnswerForRound(visibleViews, isClosed);
  const turnId = String(
    finalAnswer?.turnId
    || stageCandidateViews.find((view) => view?.turnId)?.turnId
    || detachedViews.find((view) => view?.turnId)?.turnId
    || round.user?.turnId
    || "",
  );
  const turnFileCount = Object.hasOwn(turnFileCounts, turnId) ? turnFileCounts[turnId] : undefined;
  const turnFiles = Object.hasOwn(turnFileChanges, turnId) ? turnFileChanges[turnId] : undefined;
  const turnFileMetadata = turnFiles
    ? { turnFileChanges: turnFiles }
    : Number.isInteger(turnFileCount)
      ? { turnFileCount }
      : {};
  const isRunning = !isClosed;
  const stages = [];
  let currentStage = null;

  for (const view of visibleViews) {
    if (view === finalAnswer) {
      continue;
    }
    // 发起工具是独立时间线边界，不放进可增长/折叠的阶段尾部。
    if (view.agentLaunch && view.callId && view.turnId) {
      stages.push({ launch: view, events: [], firstView: view, lastView: view });
      currentStage = null;
      continue;
    }
    if (view.kind === "assistant") {
      currentStage = {
        id: stageId(view),
        assistant: view,
        events: [],
        firstView: view,
        lastView: view,
      };
      stages.push(currentStage);
      continue;
    }
    if (!currentStage) {
      currentStage = {
        id: stageId(view),
        assistant: null,
        events: [],
        firstView: view,
        lastView: view,
      };
      stages.push(currentStage);
    }
    currentStage.events.push(view);
    currentStage.lastView = view;
  }

  let summaryStageIndex = -1;
  for (let index = stages.length - 1; index >= 0; index -= 1) {
    if (stages[index].events.length > 0) {
      summaryStageIndex = index;
      break;
    }
  }

  const result = round.user ? [round.user] : [];
  stages.forEach((stage, index) => {
    if (stage.launch) {
      result.push(stage.launch);
      return;
    }
    if (stage.events.length === 0) {
      if (stage.assistant) {
        result.push(stage.assistant);
      }
      return;
    }
    const isCurrent = isRunning && index === summaryStageIndex;
    result.push({
      kind: "stage",
      id: stage.id,
      turnId,
      assistant: stage.assistant,
      events: stage.events,
      startedAtMs: timestampMs(stage.firstView?.timestamp),
      elapsedMs: stageElapsedMs({
        stage,
        nextStage: stages[index + 1] || null,
        finalAnswer,
        terminalView,
        isCurrent,
        now,
      }),
      isCurrent,
      status: index === summaryStageIndex
        ? (terminalStatus || (isCurrent ? "running" : "completed"))
        : "completed",
      ...(index === summaryStageIndex && !finalAnswer && !isRunning
        ? turnFileMetadata
        : {}),
    });
  });
  result.push(...detachedViews);
  const turnSpeed = isClosed && turnId && Object.hasOwn(turnSpeeds, turnId) ? turnSpeeds[turnId] : undefined;
  const finalMeta = {
    ...turnFileMetadata,
    ...(turnSpeed && !finalAnswer?.streaming ? { turnSpeed } : {}),
  };
  if (finalAnswer) {
    result.push(Object.keys(finalMeta).length > 0
      ? { ...finalAnswer, ...finalMeta }
      : finalAnswer);
  }
  return result;
}

export function sessionConversationEntries(views, options = {}) {
  const now = options.now instanceof Date ? options.now : new Date();
  const leadingViews = [];
  const rounds = [];
  let currentRound = null;

  // 任务回执可能晚于工具开始；只有父轮次与原生调用 ID 同时匹配才拆出后台工具。
  const launches = new Set((options.agents || []).slice(0, 200)
    .filter((agent) => agent.parentTurnId && agent.originToolCallId)
    .map((agent) => JSON.stringify([agent.parentTurnId, agent.originToolCallId])));
  for (const original of views || []) {
    const view = original?.kind === "event" && original.callId && original.turnId
      && launches.has(JSON.stringify([original.turnId, original.callId]))
      ? { ...original, agentLaunch: true } : original;
    if (view?.kind === "user") {
      if (currentRound) {
        currentRound.closedByNextUser = true;
        rounds.push(currentRound);
      }
      currentRound = { user: view, views: [], closedByNextUser: false };
      continue;
    }
    if (currentRound) {
      currentRound.views.push(view);
    } else if (view) {
      leadingViews.push(view);
    }
  }
  if (currentRound) {
    rounds.push(currentRound);
  }

  const activeFloatingPlanId = String(options.activeFloatingPlanId || "").trim();
  const leadingEntries = leadingViews.length > 0
    ? buildRoundEntries({
        user: null,
        views: leadingViews,
        closedByNextUser: rounds.length > 0,
      }, now, rounds.length === 0 ? options.sessionStatus : "", options.turnFileCounts, options.turnFileChanges, options.turnSpeeds, activeFloatingPlanId)
    : [];

  return [
    ...leadingEntries,
    ...rounds.flatMap((round, index) => buildRoundEntries(
      round,
      now,
      index === rounds.length - 1 ? options.sessionStatus : "",
      options.turnFileCounts,
      options.turnFileChanges,
      options.turnSpeeds,
      activeFloatingPlanId,
    )),
  ];
}

export function sessionStageSearchText(stage) {
  if (!stage || stage.kind !== "stage") {
    return "";
  }
  const eventText = stage.events.flatMap((view) => [
    view.label,
    view.text,
    ...(view.details || []).flatMap((detail) => [detail.title, detail.body]),
  ]);
  return [stage.assistant?.text, ...eventText].join(" ").toLowerCase();
}

export function filterSessionConversationEntries(entries, options = {}) {
  const filter = String(options.filter || "all");
  const search = String(options.search || "").trim().toLowerCase();
  const categoryForView = typeof options.categoryForView === "function"
    ? options.categoryForView
    : (view) => view?.kind || "event";
  const searchTextForView = typeof options.searchTextForView === "function"
    ? options.searchTextForView
    : (view) => String(view?.text || "").toLowerCase();
  const result = [];

  for (const entry of entries || []) {
    if (entry?.kind !== "stage") {
      if (filter !== "all" && categoryForView(entry) !== filter) {
        continue;
      }
      if (search && !searchTextForView(entry).includes(search)) {
        continue;
      }
      result.push(entry);
      continue;
    }

    if (filter === "assistant") {
      if (
        entry.assistant
        && (!search || searchTextForView(entry.assistant).includes(search))
      ) {
        result.push(entry.assistant);
      }
      continue;
    }

    if (filter === "all") {
      if (!search || sessionStageSearchText(entry).includes(search)) {
        result.push(entry);
      }
      continue;
    }

    const matchedEvents = entry.events.filter((view) => (
      categoryForView(view) === filter
      && (!search || searchTextForView(view).includes(search))
    ));
    if (matchedEvents.length > 0) {
      result.push({
        ...entry,
        assistant: null,
        events: matchedEvents,
      });
    }
  }
  return result;
}

/**
 * 对齐 App 端 SessionProcessSummary：提取阶段内最多 2 类代表性动作，用于双语汇总标题。
 */
function unwrapShellCommand(command) {
  let text = typeof command === "string" ? command.trim() : "";
  if (text.length > 4096) return text;
  const wrapped = /^(?:\/bin\/)?(?:bash|sh) -lc (['"])([\s\S]*)\1$/.exec(text);
  if (wrapped) text = wrapped[2].trim();
  return text;
}

function stageEventProcessKind(event, category) {
  if (!event) return "generic";
  if (category === "approval" || event.eventType === "approval") return "approval";
  if (event.eventType === "reasoning" || event.piEventType === "reasoning") return "reasoning";
  switch (event.toolType) {
    case "fetch":
      return "network";
    case "shell":
    case "hook":
      return /^(?:curl|wget)(?:\s|$)/i.test(unwrapShellCommand(event.command)) ? "network" : "command";
    case "read":
    case "write":
    case "edit":
    case "file-change":
      return "file";
    case "search":
      return "search";
    case "subagent":
      return "subagent";
    default:
      break;
  }
  if (event.label === "Curl" || event.label === "抓取") return "network";
  if (event.label === "Git" || event.eventType === "tool-call" || category === "command") return "command";
  if (category === "file") return "file";
  return "generic";
}

const STAGE_PROCESS_KIND_LABELS = {
  command: { zh: "执行命令", en: "Run command" },
  file: { zh: "处理文件", en: "Handle files" },
  search: { zh: "搜索内容", en: "Search content" },
  network: { zh: "获取信息", en: "Fetch information" },
  subagent: { zh: "协作 Agent", en: "Collaborate with Agent" },
  reasoning: { zh: "分析任务", en: "Analyze task" },
  approval: { zh: "授权申请", en: "Approval request" },
  generic: { zh: "处理任务", en: "Process task" },
};

function translateStageProcessKind(kind, translate, english) {
  const entry = STAGE_PROCESS_KIND_LABELS[kind] || STAGE_PROCESS_KIND_LABELS.generic;
  const translated = translate(entry.zh);
  // 兼容旧版缓存的 console-i18n.js：英文模式下若未命中词典则回退到内置英文译文。
  return english && translated === entry.zh ? entry.en : translated;
}

export function summarizeSessionStageTitle(events, resolveCategory, options = {}) {
  const translate = typeof options.translate === "function" ? options.translate : t;
  const english = typeof options.isEnglish === "boolean" ? options.isEnglish : isConsoleEnglish();
  const kinds = [];
  for (const event of Array.isArray(events) ? events : []) {
    const category = typeof resolveCategory === "function" ? resolveCategory(event) : "";
    const kind = stageEventProcessKind(event, category);
    // 具体动作优先占用摘要槽位，仅当全部为泛化事件时才回退为“处理任务”。
    if (kind === "generic") continue;
    if (!kinds.includes(kind)) {
      kinds.push(kind);
      if (kinds.length >= 2) break;
    }
  }
  const labels = (kinds.length ? kinds : ["generic"]).map(
    (kind) => translateStageProcessKind(kind, translate, english),
  );
  return labels.join(english ? ", " : "、");
}

export function formatSessionStageElapsed(elapsedMs) {
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0) {
    return "";
  }
  const totalSeconds = Math.floor(elapsedMs / 1000);
  if (totalSeconds < 60) {
    return `${totalSeconds}s`;
  }
  const totalMinutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (totalMinutes < 60) {
    return `${totalMinutes}m${seconds > 0 ? ` ${seconds}s` : ""}`;
  }
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${hours}h${minutes > 0 ? ` ${minutes}m` : ""}`;
}
