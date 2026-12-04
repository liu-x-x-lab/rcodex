import {
  loadSessionGroupPreferenceSet,
  storageValue,
} from "./console-utils.js?v=console-history-event-merge-20260928-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-console-whitespace-20261019-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-provider-dialog-system-channels-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-app-event-policy-20261021-subagent-lifecycle-20261022-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-claude-details-20261028-context-create-20261029-file-drawer-20261029-session-unlimited-20261029-process-tones-20261030-agent-metrics-20261102-agent-launch-20261102-agent-history-20261102-provider-select-20261105-antigravity-20261121-process-plan-20261127-deveco-code-20261126-acp-context-snapshot-20261130";
import {
  createLimitedTaskQueue,
  createReconnectState,
} from "./console-reconnect.js";
import { createSessionTabsState } from "./console-session-tabs.js?v=console-session-first-frame-20260923-console-workspace-git-20261008-console-session-branch-20261014-schedule-recovery-20261020-console-image-feedback-20261020-create-draft-20261029-context-create-20261029-session-unlimited-20261029-tool-floats-20261120-project-first";
import { createSessionChangesWorkbenchState } from "./console-session-changes.js?v=console-session-diff-20260910-schedule-recovery-20261020";
import { createSessionFileTreeState } from "./console-file-tree.js";
import { normalizeSessionType } from "./console-session-type.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-console-whitespace-20261019-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
import { createConsoleSessionPaginationState } from "./console-session-pagination.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-session-unlimited-20261029-agent-metrics-20261102-antigravity-20261121";

export const TOKEN_KEY = "rcodexConsoleToken";
export const VIEW_KEY = "rcodexConsoleView";
export const THEME_KEY = "rcodexConsoleTheme";
export const THEME_FAMILY_KEY = "rcodexConsoleThemeFamily";
export const SESSION_QUICK_PROMPTS_KEY = "rcodexConsoleCustomQuickPrompts";
export const SESSION_HIDDEN_DEFAULT_QUICK_PROMPTS_KEY = "rcodexConsoleHiddenDefaultQuickPrompts";
export const SESSION_GROUP_EXPANDED_KEY = "rcodexConsoleExpandedSessionGroups";
export const SESSION_GROUP_COLLAPSED_KEY = "rcodexConsoleCollapsedSessionGroups";
export const SESSION_LIST_COLLAPSED_KEY = "rcodexConsoleSessionListCollapsed";
export const SESSION_CREATE_TYPE_KEY = "rcodexConsoleLastSessionType";
export const SESSION_SEND_SHORTCUT_KEY = "rcodexConsoleSendShortcut";
export const CONSOLE_CLIENT_INSTANCE_ID_KEY = "rcodexConsoleClientInstanceId";
export const SESSION_EVENT_FETCH_LIMIT = 300;

export function consoleTokenStorageKey(globalScope = globalThis) {
  const origin = String(globalScope?.location?.origin || "").trim();
  const serviceOrigin = origin && origin !== "null" ? origin : "unknown-origin";
  return `${TOKEN_KEY}:${serviceOrigin}`;
}

export function beginSessionDetailRequest(state) {
  state.sessionDetailRequestId += 1;
  return state.sessionDetailRequestId;
}

export function isCurrentSessionDetailRequest(state, sessionId, requestId) {
  return state.selectedSessionId === sessionId
    && state.sessionDetailRequestId === requestId;
}

function createClientId() {
  if (globalThis.crypto?.randomUUID) {
    return globalThis.crypto.randomUUID();
  }
  return `console-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function loadClientInstanceId(storage) {
  const current = storageValue(storage, CONSOLE_CLIENT_INSTANCE_ID_KEY).trim();
  if (current) {
    return current;
  }
  const next = createClientId();
  try {
    storage?.setItem(CONSOLE_CLIENT_INSTANCE_ID_KEY, next);
  } catch {
    // 本地存储不可用时仍保留本页诊断 ID，不影响 Console 主链路。
  }
  return next;
}

function loadQuickPromptList(storage, key) {
  const raw = storageValue(storage, key, "[]");
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    const seen = new Set();
    return parsed
      .map((item) => String(item || "").trim())
      .filter((item) => {
        if (!item || seen.has(item)) {
          return false;
        }
        seen.add(item);
        return true;
      })
      .slice(0, 12);
  } catch {
    return [];
  }
}

function loadBooleanPreference(storage, key) {
  return storageValue(storage, key) === "true";
}

export function createConsoleState(globalScope = globalThis) {
  const sessionTabs = createSessionTabsState(globalScope.sessionStorage);
  return {
    token: storageValue(globalScope.localStorage, consoleTokenStorageKey(globalScope)),
    view: storageValue(globalScope.sessionStorage, VIEW_KEY, "sessions"),
    themeMode: storageValue(globalScope.localStorage, THEME_KEY, "system"),
    themeFamily: storageValue(globalScope.localStorage, THEME_FAMILY_KEY, "openclaw"),
    sendShortcut: storageValue(globalScope.localStorage, SESSION_SEND_SHORTCUT_KEY, "ctrl-enter") === "enter"
      ? "enter"
      : "ctrl-enter",
    refreshTimer: 0,
    consoleReconnect: createReconnectState(),
    sessionReconcileQueue: createLimitedTaskQueue(2),
    dashboardRefreshPromise: null,
    loading: false,
    protocolCapabilities: null,
    protocolCapabilitiesLoaded: false,
    summary: null,
    connection: null,
    connectionLoading: false,
    connectionError: "",
    relayAccess: null,
    relayAccessLoading: false,
    relayAccessError: "",
    serverHealth: null,
    gatewayUpdateStatus: null,
    gatewayUpdateLoading: false,
    gatewayUpdatePollTimer: 0,
    clients: null,
    workspaceSearch: "",
    hasPlayedIntro: false,
    usagePeriod: "today",
    usageAnalytics: null,
    usageAnalyticsError: "",
    usageAnalyticsLoading: false,
    usageAnalyticsByPeriod: new Map(),
    usageAnalyticsRequestId: 0,
    captcha: null,
    sessions: [],
    sessionPagination: createConsoleSessionPaginationState(),
    sessionSearchTimer: 0,
    sessionReconcileTimer: 0,
    sessionListLoadId: 0,
    sessionTabs,
    sessionInitialRestorePending: Boolean(sessionTabs.activeId),
    selectedSessionId: "",
    sessionEvents: [],
    sessionHasMoreOlderEvents: false,
    sessionNextBefore: "",
    sessionLoadingOlderEvents: false,
    sessionOlderEventsError: "",
    sessionTrimmedLatestEvents: false,
    sessionHistoryMode: false,
    sessionPlanSnapshot: null,
    sessionPlanCollapsed: true,
    sessionSubagentSnapshot: null,
    sessionAgentCollapsed: true,
    sessionAgentDetailOpen: false,
    sessionAgentDetailSessionId: "",
    sessionAgentDetailThreadId: "",
    sessionAgentDetailAgentId: "",
    sessionAgentDetailAgent: null,
    sessionAgentDetailEvents: [],
    sessionAgentDetailPendingEvents: [],
    sessionAgentDetailLoading: false,
    sessionAgentDetailLoadingOlder: false,
    sessionAgentDetailHasMore: false,
    sessionAgentDetailNextBefore: "",
    sessionAgentDetailAtLatest: true,
    sessionAgentDetailError: "",
    sessionAgentDetailRequestId: 0,
    sessionSummary: null,
    sessionOverview: null,
    sessionChanges: null,
    sessionApprovals: [],
    sessionInputRequests: [],
    sessionMessageFilter: "all",
    sessionMessageSearch: "",
    sessionMessageSearchOpen: false,
    sessionMessageSearchCurrentKey: "",
    sessionMessageSearchResultKeys: [],
    sessionMessageSearchRenderFrame: 0,
    sessionMessageFilterMenuOpen: false,
    expandedSessionEventIds: new Set(),
    collapsedSessionEventIds: new Set(),
    expandedSessionStageIds: new Set(),
    collapsedSessionStageIds: new Set(),
    sessionRealtimeRenderFrame: 0,
    sessionRealtimeViewport: null,
    sessionRealtimeListDirty: false,
    sessionRealtimeMessagesDirty: false,
    sessionDiffDialog: {
      open: false,
      filePath: "",
      content: "",
      cursor: 0,
      nextCursor: null,
      loading: false,
      error: "",
    },
    sessionChangesWorkbench: createSessionChangesWorkbenchState(),
    sessionFileWorktreePath: "",
    sessionFileBrowserOpen: true,
    sessionFileTree: createSessionFileTreeState(),
    sessionFileSearch: "",
    sessionFileSearchResults: [],
    sessionFileSearchLoading: false,
    sessionFileSearchError: "",
    sessionFileLineWrapping: false,
    // Markdown 文件默认显示渲染效果，用户切到源码后在后续文件中保持该选择。
    sessionFileMarkdownView: "rendered",
    sessionFileDownloadLoading: false,
    sessionFileDownloadProgress: null,
    sessionFileLoading: false,
    sessionFileError: "",
    sessionFileRequestId: 0,
    sessionFilePreview: null,
    sessionFilePreviewLoading: false,
    sessionFilePreviewError: "",
    sessionFilePreviewRequestId: 0,
    sessionFilePreviewUrl: "",
    sessionPendingAttachments: [],
    sessionImageFeedback: null,
    sessionPendingWorkspaceFileRefs: [],
    sessionAttachmentUploading: false,
    sessionTokenUsage: null,
    consoleSocket: null,
    consoleSocketReady: false,
    consoleRevision: 0,
    consoleSummaryDirty: false,
    consoleSummaryRefreshTimer: 0,
    consoleSummaryLastRefreshAt: 0,
    consoleSeenEventKeys: new Set(),
    consoleClientInstanceId: loadClientInstanceId(globalScope.localStorage),
    consoleViewId: createClientId(),
    sessionDetailRequestId: 0,
    sessionLoading: false,
    sessionActionLoading: false,
    sessionMutationLoading: false,
    sessionMutationError: "",
    hiddenSessionsExpanded: false,
    sessionListCollapsed: loadBooleanPreference(
      globalScope.localStorage,
      SESSION_LIST_COLLAPSED_KEY,
    ),
    sessionActionTargetId: "",
    sessionActionDialog: {
      open: false,
      action: "",
      sessionId: "",
      displayName: "",
      error: "",
    },
    sessionRuntimeConfigSaving: false,
    sessionRuntimeConfigOpen: false,
    sessionRuntimeConfigView: "root",
    sessionRuntimeConfigDraft: null,
    sessionPermissionOpen: false,
    sessionPermissionSaving: false,
    sessionCreateOpen: false,
    sessionCreateLoading: false,
    sessionCreateType: normalizeSessionType(
      storageValue(globalScope.localStorage, SESSION_CREATE_TYPE_KEY),
    ),
    sessionWorkspacePicker: {
      open: false,
      loading: false,
      roots: [],
      defaultRoot: "",
      path: "",
      parentPath: null,
      entries: [],
      truncated: false,
      limit: 500,
      error: "",
      requestId: 0,
    },
    sessionImportOpen: false,
    sessionImportLoading: false,
    sessionImportActionLoading: false,
    sessionImportSelectedKeys: new Set(),
    sessionImportProgress: { completed: 0, total: 0 },
    sessionImportJobs: new Map(),
    sessionImportSources: [],
    importableThreads: [],
    importableThreadGroups: [],
    importableThreadExpandedPaths: new Set(),
    importSearch: "",
    // 紧凑视口只保留当前页面的临时开合状态，不能覆盖宽屏持久化偏好。
    sessionListCompactOpen: false,
    sessionSidePanel: null,
    customQuickPrompts: loadQuickPromptList(globalScope.localStorage, SESSION_QUICK_PROMPTS_KEY),
    hiddenDefaultQuickPrompts: loadQuickPromptList(
      globalScope.localStorage,
      SESSION_HIDDEN_DEFAULT_QUICK_PROMPTS_KEY,
    ),
    apiConfigLoaded: false,
    apiConfigLoading: false,
    apiConfigActionLoading: false,
    codexApiConfig: null,
    claudeApiConfig: null,
    providers: [],
    providersLoaded: false,
    providersLoading: false,
    providerActionLoading: false,
    providerUsageById: new Map(),
    providerUsageRequestId: 0,
    extensionSources: [],
    extensionSourcesLoaded: false,
    extensionSourceId: "",
    extensionRuntimeLists: new Map(),
    extensionTab: "plugins",
    extensionSearch: "",
    extensionWorkspacePath: "",
    extensionPlugins: [],
    extensionSkills: [],
    extensionMcpServers: [],
    extensionApps: [],
    extensionHooks: [],
    extensionAppsMeta: {
      supported: true,
      accountType: "",
      emptyReason: "",
    },
    extensionMcpOauthPending: null,
    extensionLoaded: {
      plugins: false,
      skills: false,
      mcp: false,
      apps: false,
      hooks: false,
    },
    extensionLoading: false,
    extensionActionKey: "",
    extensionError: "",
    extensionDialogPluginId: "",
    sessionSearch: "",
    sessionSearchOpen: false,
    expandedSessionGroups: loadSessionGroupPreferenceSet(globalScope.localStorage, SESSION_GROUP_EXPANDED_KEY),
    collapsedSessionGroups: loadSessionGroupPreferenceSet(globalScope.localStorage, SESSION_GROUP_COLLAPSED_KEY),
  };
}
