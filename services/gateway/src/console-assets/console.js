import { createToolPageTabs } from "./console-tool-page-tabs.js?v=admin-shadow-20261104";
import { createConsoleSessionListLoader } from "./console-session-list-loader.js?v=all-sessions-20261030";
import { createConsoleLoadingController, loadingTargetsForRequest } from "./console-loading.js?v=console-compact-20261120";
import { sessionEventStatus, sessionEventTone } from "./console-session-event-tone.js?v=app-process-colors-20261021-app-event-policy-20261021-native-error-color-20261021-process-tones-20261030";
import { createSessionImageRail } from "./console-session-image-rail.js?v=console-interactions-20261020-console-image-feedback-20261020";
import { createConsoleImageFeedback } from "./console-image-feedback.js?v=console-image-feedback-20261020";
import { imageFeedbackSubmission, validateFeedbackCapacity } from "./console-image-feedback-model.js?v=console-image-feedback-20261020";
import { createInputRequestController } from "./console-input-request.js?v=structured-questions-20261016-schedule-recovery-20261020-question-collapse-20261201";
import { createConsoleApi } from "./console-api.js?v=handoff-20261119-network-notice-20261127-rail-audit-20261201";
import { allowedApprovalDecisions, approvalPermissionMetadata, appendPermissionDeniedNotice } from "./console-tool-permissions.js";
import { createConsoleSubagentStopController } from "./console-subagent-stop.js";
import { createAgentIcon, labelAgentIcon } from "./console-agent-icons.js?v=agent-card-icons-20261102";
import { assistantAllowsHtml, closeReplyPreview } from "./console-reply-preview.js";
import { createAgentRelationships } from "./console-agent-relationships.js?v=agent-card-icons-20261102-agent-metrics-20261102-agent-launch-20261102-agent-directory-detail-20261102-agent-stop-icons-20261102-agent-history-20261102-agent-recent-first-20261102-agent-turn-compact-20261120";
import { createConsoleNotice } from "./console-notice.js?v=console-notice-copy-20261014-schedule-recovery-20261020-auto-dismiss-20261127";
import {
  canBranchConsoleSession,
  consoleBranchMessageTargets,
  consoleBranchSource,
  createConsoleSessionBranchController,
} from "./console-session-branch.js?v=console-session-branch-20261014-schedule-recovery-20261020-handoff-20261119";
import { pickConsoleHandoffTarget } from "./console-session-handoff-picker.js?v=handoff-20261119";
import {
  createConsoleBranchIcon,
  createConsoleSessionBranchView,
} from "./console-session-branch-view.js?v=console-session-branch-20261014-console-notice-copy-20261014-schedule-recovery-20261020-handoff-20261119";
import {
  consoleBasePath,
  consoleWebSocketUrl as buildConsoleWebSocketUrl,
  withConsoleBasePath,
} from "./console-base-path.js";
import { formatBytes, formatDuration, createHealthController } from "./console-health.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-console-monitor-fold-20261029-agent-metrics-20261102-antigravity-20261121-rail-health-20261201";
import { createApiProviderController } from "./console-api-provider.js?v=console-provider-auto-reasoning-20261006-model-list-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-provider-dialog-system-channels-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-provider-hierarchy-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-codex-provider-add-20261030-agent-metrics-20261102-admin-shadow-20261104-provider-inline-20261105-provider-select-20261105-antigravity-20261121-deveco-code-20261126";
import { createModelReasoningController } from "./console-model-reasoning.js?v=console-model-capabilities-20261006-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121-models-dev-inline-20261125-deveco-code-20261126";
import { createFilePaneController } from "./console-file-pane.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-file-preview-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-wide-reader-20261029-agent-metrics-20261102-tool-floats-20261120-antigravity-20261121-file-download-picker-fallback-20261123-file-download-progress-20261123-file-download-writable-guard-20261130-tool-floats-resize-20261201";
import { createSessionToolFloatController } from "./console-tool-floats.js?v=agent-metrics-20261102-tool-floats-resize-20261201";
import { nextSessionSidePanel } from "./console-workspace-git-data.js?v=console-workspace-git-20261008-schedule-recovery-20261020-git-navigation-20261105-tool-floats-20261120";
import { createWorkspaceGitExplorer } from "./console-workspace-git-explorer.js?v=console-workspace-git-20261008-schedule-recovery-20261020-git-navigation-20261105";
import { createWorkspaceGitController } from "./console-workspace-git.js?v=console-workspace-git-20261008-schedule-recovery-20261020-git-navigation-20261105-tool-floats-20261120";
import { createWorkspaceGitView } from "./console-workspace-git-view.js?v=console-workspace-git-20261008-schedule-recovery-20261020-git-navigation-20261105-tool-floats-20261120";
import { createDashboardOverviewController } from "./console-dashboard-overview.js?v=console-raw-token-20260923-default-model-20261007-console-workspace-git-20261008-console-workspace-input-20261008-v2-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-console-polish-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-provider-token-chart-20261030-million-wide-agent-metrics-20261102-antigravity-20261121";
import { createSessionWorkspaceSuggestionsController } from "./console-session-workspace-suggestions.js?v=console-workspace-input-20261008-v2-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-compact-project-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
import { createImportPanelController } from "./console-import-panel.js?v=console-session-toolbar-20260923-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-session-unlimited-20261029-agent-metrics-20261102-import-tone-20261120-antigravity-20261121";
import { createConnectionPageController } from "./console-connection-page.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-console-settings-20261029-agent-metrics-20261102-antigravity-20261121";
import { createUsageReportToggle } from "./console-usage-report.js?v=usage-report-20261106";
import { createRelayAccessController } from "./console-relay-access.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-console-settings-20261029-agent-metrics-20261102-antigravity-20261121-relay-e2ee-20261130";
import { createConsoleE2eeTransport } from "./console-e2ee.js?v=relay-e2ee-20261130";
import { createQuickPromptsController } from "./console-quick-prompts.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-tool-tone-20261120-inline-antigravity-20261121";
import { adoptUnchangedMarkdownBlocks, createMarkdownController } from "./console-markdown.js?v=console-rich-links-20260929-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-console-image-preview-20261014-console-feed-stream-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-console-whitespace-20261019-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-provider-dialog-system-channels-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-file-preview-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-app-event-policy-20261021-subagent-lifecycle-20261022-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-claude-details-20261028-context-create-20261029-file-drawer-20261029-session-unlimited-20261029-process-tones-20261030-agent-metrics-20261102-agent-launch-20261102-agent-history-20261102-provider-select-20261105-antigravity-20261121-process-plan-20261127-deveco-code-20261126-stream-polish-20261201";
import { applyFileChangeSummaries } from "./console-file-change-summary.js?v=console-file-change-labels-20260929-schedule-recovery-20261020";
import {
  applyStaticConsoleTranslations,
  getConsoleLocale,
  subscribeConsoleLocale,
  t,
  tf,
  toggleConsoleLocale,
} from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
import { createConsoleConfirmDialogController } from "./console-confirm-dialog.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-claw-20261120-antigravity-20261121";
import { createConsoleProviderAddDialogController } from "./console-provider-add-dialog.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-provider-inline-20261105-antigravity-20261121-deveco-code-20261126";
import { renderToolDiff } from "./console-tool-diff.js";
import { languageDescriptorForFile } from "./console-code-language.js?v=console-session-toolbar-20260923-schedule-recovery-20261020";
import { loadCodeReaderModule } from "./console-code-reader.js?v=console-session-toolbar-20260923-schedule-recovery-20261020";
import {
  createSessionFileTreeState,
  limitSessionFileSearchResults,
  sessionFileDirectoryAncestors,
  sessionFileTreeRows,
  storeSessionDirectoryListing,
  toggleSessionFileDirectory,
} from "./console-file-tree.js";
import {
  assistantContentBlocksSignature,
  MAX_ACTIVE_INLINE_VISUALIZATIONS,
  normalizeAssistantContentBlocks,
} from "./console-inline-visualization.js";
import {
  applyAgentTimelineMessage,
  mergeAgentTimelineEntries,
  mergeLatestAgentTimelinePage,
  prependAgentTimelinePage,
  resetAgentTimelinePage,
  retainAgentTimelineEntries,
  stripAgentTimelineEntries,
} from "./console-agent-timeline-state.js?v=console-session-history-live-20260928-schedule-recovery-20261020";
import { createAgentContentViewController } from "./console-agent-content-view.js?v=console-agent-content-20260907-schedule-recovery-20261020";
import {
  consoleFeatureModuleUrl,
  createConsoleFeatureLoader,
} from "./console-feature-loader.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
import {
  createScheduleDraftActionRunner,
  renderScheduleDraftCard,
  scheduleDraftViewSignature,
} from "./console-schedule-drafts.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-provider-dialog-system-channels-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-provider-select-20261105-antigravity-20261121";
import {
  renderScheduleRunResultCard,
  scheduleRunResultViewSignature,
} from "./console-schedule-run-results.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
import {
  applyConsoleTheme,
  nextThemeMode,
  updateThemeToggleButton,
} from "./console-render-shell.js?v=console-system-controls-20260923-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
import {
  enhanceSelects,
  disposeThemedSelects,
  reasoningOptionsForModel,
  refreshThemedSelect,
  sortModelOptions,
  supportsFastServiceTier,
} from "./console-select.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-reasoning-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-provider-dialog-system-channels-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-provider-select-20261105-antigravity-20261121";
import { installAutoHideScrollbars } from "./console-scrollbars.js";
// markdown-image imports 已移至 console-markdown.js
// scanMarkdownListBlock 已移至 console-markdown.js
import { createConsoleSoundController } from "./console-sound.js?v=board-tones-20261119";
import { createSessionCockpitController, hasSessionUsage, sessionFactTitles } from "./console-session-cockpit.js?v=console-cockpit-readability-20260911-schedule-recovery-20261020-console-hierarchy-20261020-console-polish-20261020-file-drawer-20261029-details-open-20261029-info-20261120";
import { createSessionCreateControls } from "./console-session-create-controls.js?v=create-popovers-20261030-unified-picker-20261127";
import { renderSessionPixelStatus } from "./console-session-status.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-console-whitespace-20261019-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-provider-dialog-system-channels-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-app-event-policy-20261021-subagent-lifecycle-20261022-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-claude-details-20261028-context-create-20261029-file-drawer-20261029-session-unlimited-20261029-process-tones-20261030-agent-metrics-20261102-agent-launch-20261102-agent-history-20261102-provider-select-20261105-antigravity-20261121-process-plan-20261127-deveco-code-20261126";
import {
  createSessionChangesController,
  createSessionChangesWorkbenchState,
} from "./console-session-changes.js?v=console-session-diff-20260910-schedule-recovery-20261020";
import { createSessionDiffController } from "./console-session-diff.js?v=console-session-diff-20260910-schedule-recovery-20261020";
import { createProviderUsagePanelController } from "./console-provider-usage-panel.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
import { renderUsageCalendar } from "./console-usage-calendar.js?v=console-raw-token-20260923-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
import {
  gatewayUpdatePresentation,
  shouldPollGatewayUpdate,
} from "./console-gateway-update.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-source-update-notice-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
import { createTopbarStatusController } from "./console-topbar-status.js?v=console-direct-two-row-topbar-20260826-schedule-recovery-20261020-console-monitor-fold-20261029";
import { createTopbarQuotaController } from "./console-topbar-quota.js?v=agent-metrics-20261102-topbar-quota-20261126-rail-compact-20261201-rail-audit-20261201";
// connectionQrCountdownPresentation 已移至 console-connection-page.js
import {
  applyConsoleSessionsUpdate,
  consoleSummaryRefreshDelay,
} from "./console-live-sync.js";
import {
  applyConsolePaginatedSessionUpdates,
  applyConsoleSessionPage,
  beginConsoleSessionPageRequest,
  consoleSessionPageUrl,
  createConsoleSessionPaginationState,
  failConsoleSessionPage,
  projectConsolePaginatedSessions,
  removeConsolePaginatedSession,
  resetConsoleSessionPagination,
} from "./console-session-pagination.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-session-unlimited-20261029-agent-metrics-20261102-antigravity-20261121";
import { reconcileConsoleSessionSnapshot } from "./console-session-state-reconcile.js?v=console-session-state-20260927-console-runtime-config-20261009-schedule-recovery-20261020";
import { prepareConsoleSessionList } from "./console-session-list-data.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-session-unlimited-20261029-agent-metrics-20261102-antigravity-20261121";
import { bindConsoleSessionListMenu, sessionListMenuReturnTarget } from "./console-session-list-menu.js?v=console-single-line-20261021";
import {
  beginConnectionGeneration,
  createReconnectState,
  invalidateReconnectState,
  isCurrentConnectionGeneration,
  reconnectDelayMs,
  resetReconnectState,
} from "./console-reconnect.js";
import {
  addPendingSessionFiles,
  addPendingWorkspaceFileReference,
  clipboardImageFiles,
  uploadConsoleSessionAttachments,
} from "./console-session-input.js";
import { sessionComposerAction, sessionComposerButtonLabels } from "./console-session-composer.js?v=console-provider-capabilities-20260912-console-runtime-config-20261009-schedule-recovery-20261020-pi-direct-steer-20261028-antigravity-20261123-capabilities-deveco-code-20261126";
import { resetSessionCreationRuntime, reconcileSessionCreationProvider, sessionCreationModelChoices } from "./console-session-create-default.js?v=default-model-20261007-schedule-recovery-20261020";
import { createSessionWorkspacePickerController } from "./console-session-workspace-picker.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-workspace-roots-20261030-agent-metrics-20261102-antigravity-20261121";
import { createConsoleSessionRuntimeConfigController } from "./console-session-runtime-config.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-runtime-compact-20261010-extension-source-i18n-20261010-mcp-oauth-20261014-runtime-app-style-20261015-model-only-effort-default-structured-questions-20261016-claude-user-extensions-20261016-dsh-reasoning-20261016-dsh-token-20261016-console-whitespace-20261019-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-provider-dialog-system-channels-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-app-event-policy-20261021-provider-hierarchy-20261021-subagent-lifecycle-20261022-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-claude-details-20261028-context-create-20261029-file-drawer-20261029-session-unlimited-20261029-create-popovers-20261030-process-tones-20261030-agent-metrics-20261102-agent-launch-20261102-agent-history-20261102-provider-select-20261105-antigravity-20261123-runtime-default-unified-picker-v2-20261127-process-plan-20261127-deveco-code-20261126";
import {
  createConsoleSessionPermissionController,
  sessionPermissionOptions,
} from "./console-session-permission.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-console-whitespace-20261019-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-create-popovers-20261030-agent-metrics-20261102-antigravity-20261123-capabilities-deveco-code-20261126";
import { resolveConsoleProviderCapabilities } from "./console-provider-capabilities.js?v=console-provider-capabilities-20260912-schedule-recovery-20261020-handoff-20261119-antigravity-20261123-capabilities-deveco-code-20261126";
import {
  providerDefaultModelDescriptor,
} from "./console-provider-model-default.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
import {
  defaultSessionProviderOptionValue,
  enabledSessionProviderCatalogs,
  resolveSessionProviderCapabilities,
  resolveSessionProviderCatalog,
  sessionProviderOptionValue,
} from "./console-session-provider.js";
import {
  createOptimisticSessionInputEntry,
  mergeSessionSnapshotWithOptimisticInputs,
  reconcileOptimisticSessionInput,
  removeOptimisticSessionInput,
  updateOptimisticSessionInputAttachments,
} from "./console-session-optimistic-input.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-console-whitespace-20261019-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-provider-dialog-system-channels-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-app-event-policy-20261021-subagent-lifecycle-20261022-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-claude-details-20261028-context-create-20261029-file-drawer-20261029-session-unlimited-20261029-process-tones-20261030-agent-metrics-20261102-agent-launch-20261102-agent-history-20261102-provider-select-20261105-antigravity-20261121-process-plan-20261127-deveco-code-20261126";
import {
  appendSessionMessageContext,
  messageContextSignature,
} from "./console-session-message-context.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
import { createConsoleImagePreview } from "./console-image-preview.js?v=console-image-preview-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-file-preview-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
import {
  createSessionGeneratedImageController,
  generatedImageViewSignature,
} from "./console-session-generated-images.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-console-image-preview-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
import {
  collectTurnSpeeds,
  filterSessionConversationEntries,
  formatSessionStageElapsed,
  sessionConversationEntries,
  sessionStageSearchText,
  summarizeSessionStageTitle,
} from "./console-session-stages.js?v=console-turn-files-20260928-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-agent-launch-20261102-agent-history-20261102-antigravity-20261121-turn-speed-v2-20261127-process-plan-20261127-plan-dedup-align-20261201-stage-summary-20261201";
import {
  renderSessionTurnFiles,
  turnFileListRenderSignature,
} from "./console-session-turn-files.js?v=console-turn-files-20260928-schedule-recovery-20261020";
import { createSessionMessagePositionController } from "./console-session-message-position.js?v=console-history-retain-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-console-feed-smooth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-console-whitespace-20261019-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-provider-dialog-system-channels-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-app-event-policy-20261021-subagent-lifecycle-20261022-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-claude-details-20261028-context-create-20261029-file-drawer-20261029-session-unlimited-20261029-process-tones-20261030-agent-metrics-20261102-agent-launch-20261102-agent-history-20261102-provider-select-20261105-antigravity-20261121-process-plan-20261127-deveco-code-20261126";
import {
  localizeSessionEventDetailBody,
  localizeSessionEventSummary,
} from "./console-session-event-i18n.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121-process-plan-20261127";
import { createSessionStageClockController } from "./console-session-stage-clock.js?v=console-stage-clock-20260902-schedule-recovery-20261020-stage-summary-20261201";
import {
  SESSION_HISTORY_AUTO_CHAIN_PAGE_LIMIT,
  SESSION_HISTORY_SCROLL_COOLDOWN_MS,
  SESSION_HISTORY_TOP_THRESHOLD_PX,
  SESSION_OLDER_EVENT_FETCH_LIMIT,
  appendHistorySessionEvent,
  compensatedHistoryScrollTop,
  limitLatestSessionEvents,
  mergeHistorySessionEvents,
  mergeLatestSessionEvents,
  mergeOlderSessionEvents,
  olderSessionPageState,
  shouldContinueSessionHistoryBatch,
} from "./console-session-history.js?v=console-history-reset-20260928-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-history-retain-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-console-whitespace-20261019-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-provider-dialog-system-channels-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-app-event-policy-20261021-subagent-lifecycle-20261022-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-claude-details-20261028-context-create-20261029-file-drawer-20261029-session-unlimited-20261029-process-tones-20261030-agent-metrics-20261102-agent-launch-20261102-agent-history-20261102-provider-select-20261105-antigravity-20261121-process-plan-20261127-deveco-code-20261126";
import {
  SUBAGENT_DETAIL_FETCH_LIMIT,
  isSubagentDetailEventFor,
  mergeSubagentDetailEvents,
} from "./console-session-subagent-detail.js?v=console-provider-usage-20260812-schedule-recovery-20261020";
import {
  messageSearchResultKeys,
  resolveMessageSearchSelection,
  stepMessageSearchSelection,
} from "./console-session-message-search.js?v=console-provider-usage-20260812-schedule-recovery-20261020";
import {
  SESSION_EVENT_FETCH_LIMIT,
  SESSION_GROUP_COLLAPSED_KEY,
  SESSION_GROUP_EXPANDED_KEY,
  SESSION_HIDDEN_DEFAULT_QUICK_PROMPTS_KEY,
  SESSION_LIST_COLLAPSED_KEY,
  SESSION_CREATE_TYPE_KEY,
  SESSION_QUICK_PROMPTS_KEY,
  THEME_FAMILY_KEY,
  THEME_KEY,
  VIEW_KEY,
  beginSessionDetailRequest,
  consoleTokenStorageKey,
  createConsoleState,
  isCurrentSessionDetailRequest,
} from "./console-state.js?v=console-session-first-frame-20260923-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-console-session-branch-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-console-whitespace-20261019-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-provider-dialog-system-channels-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-file-preview-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-app-event-policy-20261021-subagent-lifecycle-20261022-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-claude-details-20261028-context-create-20261029-file-drawer-20261029-session-unlimited-20261029-process-tones-20261030-agent-metrics-20261102-agent-launch-20261102-agent-history-20261102-provider-select-20261105-tool-floats-20261120-project-first-antigravity-20261121-process-plan-20261127-deveco-code-20261126";
import { createBoltIconNode, createModelPicker, formatShortEffortLabel } from "./console-model-picker.js?v=create-draft-20261029-context-create-20261029-antigravity-20261123-capabilities-unified-picker-v2-20261127";
import { providerIconDescriptor, resolveModelBrandKey } from "./console-provider-icon.js";
import {
  createSessionCreateDraft, updateCreateDraft, reconcileCreateDraftDefaults, isCreateDraftDirty,
  beginCreateDraftSubmission, isCurrentCreateDraftSubmission,
  finishCreateDraftSubmission, invalidateCreateDraftSubmission,
} from "./console-session-create-draft.js?v=create-draft-20261029-context-create-20261029";
import {
  closeSessionTab,
  CREATE_DRAFT_TAB_ID,
  isCreateDraftTab,
  openCreateDraftTab,
  replaceCreateDraftTab,
  openSessionTab,
  saveSessionTabPreference,
  shouldMaskInitialSessionRestore,
} from "./console-session-tabs.js?v=console-session-first-frame-20260923-console-workspace-git-20261008-console-session-branch-20261014-schedule-recovery-20261020-console-image-feedback-20261020-create-draft-20261029-context-create-20261029-session-unlimited-20261029-tool-floats-20261120-project-first";
import {
  createSessionTabRenderScheduler,
  reconcileSessionTabStrip,
} from "./console-session-tab-strip.js?v=console-stable-tabs-20260928-schedule-recovery-20261020";
import { shouldReconcileTerminalSession } from "./console-session-terminal-reconcile.js?v=console-gateway-channels-20260828-schedule-recovery-20261020";
import {
  assistantSessionCapability,
  assistantSessionCapabilityMessage,
  buildSessionCreatePayload,
  isAssistantSession,
  normalizeSessionType,
  sessionListSections,
} from "./console-session-type.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-console-whitespace-20261019-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
import { createSessionAgentPresetController } from "./console-session-agent-preset.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
import {
  clearNode,
  compactEventText,
  contextWindowUsagePercent,
  el,
  emptyState,
  formatDateTime,
  formatFullNumber,
  formatHourLabel,
  formatNumber,
  formatTokenCount,
  importableThreadKey,
  importableThreadGroups,
  importableWorkspacePathDisplay,
  isWorkspaceGroupCollapsed,
  mergeSessionEventEntries,
  messageTimestamp,
  mergeTokenUsage,
  normalizeTokenUsage,
  readInt,
  removeStorageValue,
  runWithConcurrency,
  saveSessionGroupPreferenceSet,
  sessionMessageCategory,
  sessionEventIconPaths,
  sessionMessageSearchText,
  sessionPlanSnapshotFromEvents,
  sessionPlanSnapshotFromMessage,
  sessionPixelAvatarCells,
  sessionPixelAvatarTone,
  sessionSubagentDetailText,
  sessionSubagentSnapshotFromEvents,
  mergeSessionSubagentMessage,
  sessionDisplayTitle,
  sessionMessageViews,
  setStorageValue,
  tag,
  text,
  tokenUsageFromEvents,
  tokenUsageFromMessage,
  tokenUsageSummaryText,
  workspaceTail,
  workspaceGroupPreferenceKey,
  workspaceSessionGroups,
} from "./console-utils.js?v=console-history-event-merge-20260928-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-console-whitespace-20261019-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-provider-dialog-system-channels-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-app-event-policy-20261021-subagent-lifecycle-20261022-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-claude-details-20261028-context-create-20261029-file-drawer-20261029-session-unlimited-20261029-process-tones-20261030-agent-metrics-20261102-agent-launch-20261102-agent-history-20261102-provider-select-20261105-antigravity-20261121-process-plan-20261127-deveco-code-20261126-acp-context-snapshot-20261130";
import { queryConsoleElements } from "./console-core-elements.js?v=console-js-split-20261201-tool-floats-resize-20261201-rail-compact-20261201";
import { registerConsoleAnimations } from "./console-core-animations.js?v=console-js-split-20261201";
import { registerConsoleShell } from "./console-core-shell.js?v=console-js-split-20261201-rail-compact-20261201-rail-audit-20261201-bg-nav";
import { registerConsoleGatewayTabs } from "./console-core-gateway-tabs.js?v=console-js-split-20261201";
import { registerConsoleSessionSidebar } from "./console-core-session-sidebar.js?v=console-js-split-20261201";
import { registerConsoleSessionActions } from "./console-core-session-actions.js?v=console-js-split-20261201";
import { registerConsoleSessionComposer } from "./console-core-session-composer.js?v=console-js-split-20261201";
import { registerConsoleSessionAgents } from "./console-core-session-agents.js?v=console-js-split-20261201";
import { registerConsoleSessionStageRender } from "./console-core-session-stage-render.js?v=console-js-split-20261201-stage-summary-20261201-stage-app-align-20261201-msg-meta-clean-20261201-stream-polish-20261201";
import { registerConsoleSessionTools } from "./console-core-session-tools.js?v=console-js-split-20261201";
import { registerConsoleSessionLoader } from "./console-core-session-loader.js?v=console-js-split-20261201";
import { registerConsoleSessionRealtime } from "./console-core-session-realtime.js?v=console-js-split-20261201";
import { registerConsoleDashboardLive } from "./console-core-dashboard-live.js?v=console-js-split-20261201-tool-floats-resize-20261201-rail-audit-20261201";
import { registerConsoleSessionCreate } from "./console-core-session-create.js?v=console-js-split-20261201";
import { registerConsoleSessionCreateOptions } from "./console-core-session-create-options.js?v=console-js-split-20261201";
import { registerConsoleWorkbenchControllers } from "./console-core-workbench-controllers.js?v=console-js-split-20261201-rail-audit-20261201";
import { registerConsoleAdminControllers } from "./console-core-admin-controllers.js?v=console-js-split-20261201-claude-details-20261028-agent-metrics-20261102-agent-launch-20261102-agent-history-20261102-tool-floats-resize-20261201-av-fix";
import { registerConsoleSessionMessageHelpers } from "./console-core-session-message-helpers.js?v=console-js-split-20261201";
import { bindConsoleSessionEvents } from "./console-core-session-events.js?v=console-js-split-20261201-tool-floats-resize-20261201";
import { bindConsoleEventsAndBoot } from "./console-core-events-boot.js?v=console-js-split-20261201-rail-compact-20261201-rail-audit-20261201";

const tokenStorageKey = consoleTokenStorageKey(globalThis);
const CONSOLE_BASE_PATH = consoleBasePath(window.location.pathname);
const state = createConsoleState(globalThis);
const SESSION_COMPACT_MEDIA_QUERY = "(max-width: 1100px)";
const compactSessionMediaQuery = window.matchMedia?.(SESSION_COMPACT_MEDIA_QUERY) || null;
const compactDockQuery = window.matchMedia("(max-width: 600px)");
const GATEWAY_UPDATE_POLL_INTERVAL_MS = 1500;
const SESSION_IMPORT_CONCURRENCY = 2;
const SESSION_IMPORT_POLL_INTERVAL_MS = 400;
const AGENT_TIMELINE_FETCH_LIMIT = 200;
const AGENT_CONTENT_PAGE_BYTES = 256 * 1024;
const AGENT_CONTENT_VIEW_MAX_BYTES = 2 * 1024 * 1024;
const SESSION_IMPORT_MAX_POLL_ERRORS = 10;
const CONSOLE_ICON_VERSION = "console-icon-20260630";
const SESSION_PREVIEW_IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp"]);
const SESSION_PAGE_RECONCILE_DELAY_MS = 160;
const elements = queryConsoleElements(document);

// 共享 Console 运行时上下文：集中承载稳定依赖、跨模块状态与各领域注册方法。
const ctx = {
  AGENT_CONTENT_PAGE_BYTES,
  AGENT_CONTENT_VIEW_MAX_BYTES,
  AGENT_TIMELINE_FETCH_LIMIT,
  CONSOLE_BASE_PATH,
  CONSOLE_ICON_VERSION,
  CREATE_DRAFT_TAB_ID,
  GATEWAY_UPDATE_POLL_INTERVAL_MS,
  MAX_ACTIVE_INLINE_VISUALIZATIONS,
  SESSION_COMPACT_MEDIA_QUERY,
  SESSION_CREATE_TYPE_KEY,
  SESSION_EVENT_FETCH_LIMIT,
  SESSION_GROUP_COLLAPSED_KEY,
  SESSION_GROUP_EXPANDED_KEY,
  SESSION_HIDDEN_DEFAULT_QUICK_PROMPTS_KEY,
  SESSION_HISTORY_AUTO_CHAIN_PAGE_LIMIT,
  SESSION_HISTORY_SCROLL_COOLDOWN_MS,
  SESSION_HISTORY_TOP_THRESHOLD_PX,
  SESSION_IMPORT_CONCURRENCY,
  SESSION_IMPORT_MAX_POLL_ERRORS,
  SESSION_IMPORT_POLL_INTERVAL_MS,
  SESSION_LIST_COLLAPSED_KEY,
  SESSION_OLDER_EVENT_FETCH_LIMIT,
  SESSION_PAGE_RECONCILE_DELAY_MS,
  SESSION_PREVIEW_IMAGE_EXTENSIONS,
  SESSION_QUICK_PROMPTS_KEY,
  SUBAGENT_DETAIL_FETCH_LIMIT,
  THEME_FAMILY_KEY,
  THEME_KEY,
  VIEW_KEY,
  addPendingSessionFiles,
  addPendingWorkspaceFileReference,
  adoptUnchangedMarkdownBlocks,
  allowedApprovalDecisions,
  appendHistorySessionEvent,
  appendPermissionDeniedNotice,
  appendSessionMessageContext,
  applyAgentTimelineMessage,
  applyConsolePaginatedSessionUpdates,
  applyConsoleSessionPage,
  applyConsoleSessionsUpdate,
  applyConsoleTheme,
  applyFileChangeSummaries,
  applyStaticConsoleTranslations,
  approvalPermissionMetadata,
  assistantAllowsHtml,
  assistantContentBlocksSignature,
  assistantSessionCapability,
  assistantSessionCapabilityMessage,
  beginConnectionGeneration,
  beginConsoleSessionPageRequest,
  beginCreateDraftSubmission,
  beginSessionDetailRequest,
  bindConsoleSessionListMenu,
  buildConsoleWebSocketUrl,
  buildSessionCreatePayload,
  canBranchConsoleSession,
  clearNode,
  clipboardImageFiles,
  closeReplyPreview,
  closeSessionTab,
  collectTurnSpeeds,
  compactDockQuery,
  compactEventText,
  compactSessionMediaQuery,
  compensatedHistoryScrollTop,
  consoleBasePath,
  consoleBranchMessageTargets,
  consoleBranchSource,
  consoleFeatureModuleUrl,
  consoleSessionPageUrl,
  consoleSummaryRefreshDelay,
  consoleTokenStorageKey,
  contextWindowUsagePercent,
  createAgentContentViewController,
  createAgentIcon,
  createAgentRelationships,
  createApiProviderController,
  createBoltIconNode,
  createConnectionPageController,
  createConsoleApi,
  createConsoleBranchIcon,
  createConsoleConfirmDialogController,
  createConsoleE2eeTransport,
  createConsoleFeatureLoader,
  createConsoleImageFeedback,
  createConsoleImagePreview,
  createConsoleLoadingController,
  createConsoleNotice,
  createConsoleProviderAddDialogController,
  createConsoleSessionBranchController,
  createConsoleSessionBranchView,
  createConsoleSessionListLoader,
  createConsoleSessionPaginationState,
  createConsoleSessionPermissionController,
  createConsoleSessionRuntimeConfigController,
  createConsoleSoundController,
  createConsoleState,
  createConsoleSubagentStopController,
  createDashboardOverviewController,
  createFilePaneController,
  createSessionToolFloatController,
  createHealthController,
  createImportPanelController,
  createInputRequestController,
  createMarkdownController,
  createModelPicker,
  createModelReasoningController,
  createOptimisticSessionInputEntry,
  createProviderUsagePanelController,
  createQuickPromptsController,
  createReconnectState,
  createRelayAccessController,
  createScheduleDraftActionRunner,
  createSessionAgentPresetController,
  createSessionChangesController,
  createSessionChangesWorkbenchState,
  createSessionCockpitController,
  createSessionCreateControls,
  createSessionCreateDraft,
  createSessionDiffController,
  createSessionFileTreeState,
  createSessionGeneratedImageController,
  createSessionImageRail,
  createSessionMessagePositionController,
  createSessionStageClockController,
  createSessionTabRenderScheduler,
  createSessionWorkspacePickerController,
  createSessionWorkspaceSuggestionsController,
  createToolPageTabs,
  createTopbarQuotaController,
  createTopbarStatusController,
  createUsageReportToggle,
  createWorkspaceGitController,
  createWorkspaceGitExplorer,
  createWorkspaceGitView,
  defaultSessionProviderOptionValue,
  disposeThemedSelects,
  el,
  elements,
  emptyState,
  enabledSessionProviderCatalogs,
  enhanceSelects,
  failConsoleSessionPage,
  filterSessionConversationEntries,
  finishCreateDraftSubmission,
  formatBytes,
  formatDateTime,
  formatDuration,
  formatFullNumber,
  formatHourLabel,
  formatNumber,
  formatSessionStageElapsed,
  summarizeSessionStageTitle,
  formatShortEffortLabel,
  formatTokenCount,
  gatewayUpdatePresentation,
  generatedImageViewSignature,
  getConsoleLocale,
  hasSessionUsage,
  imageFeedbackSubmission,
  importableThreadGroups,
  importableThreadKey,
  importableWorkspacePathDisplay,
  installAutoHideScrollbars,
  invalidateCreateDraftSubmission,
  invalidateReconnectState,
  isAssistantSession,
  isCreateDraftDirty,
  isCreateDraftTab,
  isCurrentConnectionGeneration,
  isCurrentCreateDraftSubmission,
  isCurrentSessionDetailRequest,
  isSubagentDetailEventFor,
  isWorkspaceGroupCollapsed,
  labelAgentIcon,
  languageDescriptorForFile,
  limitLatestSessionEvents,
  limitSessionFileSearchResults,
  loadCodeReaderModule,
  loadingTargetsForRequest,
  localizeSessionEventDetailBody,
  localizeSessionEventSummary,
  mergeAgentTimelineEntries,
  mergeHistorySessionEvents,
  mergeLatestAgentTimelinePage,
  mergeLatestSessionEvents,
  mergeOlderSessionEvents,
  mergeSessionEventEntries,
  mergeSessionSnapshotWithOptimisticInputs,
  mergeSessionSubagentMessage,
  mergeSubagentDetailEvents,
  mergeTokenUsage,
  messageContextSignature,
  messageSearchResultKeys,
  messageTimestamp,
  nextSessionSidePanel,
  nextThemeMode,
  normalizeAssistantContentBlocks,
  normalizeSessionType,
  normalizeTokenUsage,
  olderSessionPageState,
  openCreateDraftTab,
  openSessionTab,
  pickConsoleHandoffTarget,
  prepareConsoleSessionList,
  prependAgentTimelinePage,
  projectConsolePaginatedSessions,
  providerDefaultModelDescriptor,
  providerIconDescriptor,
  readInt,
  reasoningOptionsForModel,
  reconcileConsoleSessionSnapshot,
  reconcileCreateDraftDefaults,
  reconcileOptimisticSessionInput,
  reconcileSessionCreationProvider,
  reconcileSessionTabStrip,
  reconnectDelayMs,
  refreshThemedSelect,
  removeConsolePaginatedSession,
  removeOptimisticSessionInput,
  removeStorageValue,
  renderScheduleDraftCard,
  renderScheduleRunResultCard,
  renderSessionPixelStatus,
  renderSessionTurnFiles,
  renderToolDiff,
  renderUsageCalendar,
  replaceCreateDraftTab,
  resetAgentTimelinePage,
  resetConsoleSessionPagination,
  resetReconnectState,
  resetSessionCreationRuntime,
  resolveConsoleProviderCapabilities,
  resolveMessageSearchSelection,
  resolveModelBrandKey,
  resolveSessionProviderCapabilities,
  resolveSessionProviderCatalog,
  retainAgentTimelineEntries,
  runWithConcurrency,
  saveSessionGroupPreferenceSet,
  saveSessionTabPreference,
  scheduleDraftViewSignature,
  scheduleRunResultViewSignature,
  sessionComposerAction,
  sessionComposerButtonLabels,
  sessionConversationEntries,
  sessionCreationModelChoices,
  sessionDisplayTitle,
  sessionEventIconPaths,
  sessionEventStatus,
  sessionEventTone,
  sessionFactTitles,
  sessionFileDirectoryAncestors,
  sessionFileTreeRows,
  sessionListMenuReturnTarget,
  sessionListSections,
  sessionMessageCategory,
  sessionMessageSearchText,
  sessionMessageViews,
  sessionPermissionOptions,
  sessionPixelAvatarCells,
  sessionPixelAvatarTone,
  sessionPlanSnapshotFromEvents,
  sessionPlanSnapshotFromMessage,
  sessionProviderOptionValue,
  sessionStageSearchText,
  sessionSubagentDetailText,
  sessionSubagentSnapshotFromEvents,
  setStorageValue,
  shouldContinueSessionHistoryBatch,
  shouldMaskInitialSessionRestore,
  shouldPollGatewayUpdate,
  shouldReconcileTerminalSession,
  sortModelOptions,
  state,
  stepMessageSearchSelection,
  storeSessionDirectoryListing,
  stripAgentTimelineEntries,
  subscribeConsoleLocale,
  supportsFastServiceTier,
  t,
  tag,
  text,
  tf,
  toggleConsoleLocale,
  toggleSessionFileDirectory,
  tokenStorageKey,
  tokenUsageFromEvents,
  tokenUsageFromMessage,
  tokenUsageSummaryText,
  turnFileListRenderSignature,
  updateCreateDraft,
  updateOptimisticSessionInputAttachments,
  updateThemeToggleButton,
  uploadConsoleSessionAttachments,
  validateFeedbackCapacity,
  withConsoleBasePath,
  workspaceGroupPreferenceKey,
  workspaceSessionGroups,
  workspaceTail,
  branchNavigationRevision: 0,
  viewLoadGeneration: 0,
  approvalDetailsSummary: null,
  approvalDetails: null,
  sessionActionMenuAnchor: null,
};

registerConsoleAnimations(ctx);
registerConsoleShell(ctx);
registerConsoleGatewayTabs(ctx);
registerConsoleSessionSidebar(ctx);
registerConsoleSessionActions(ctx);
registerConsoleSessionComposer(ctx);
registerConsoleSessionAgents(ctx);
registerConsoleSessionStageRender(ctx);
registerConsoleSessionTools(ctx);
registerConsoleSessionLoader(ctx);
registerConsoleSessionRealtime(ctx);
registerConsoleDashboardLive(ctx);
registerConsoleSessionCreate(ctx);
registerConsoleSessionCreateOptions(ctx);
registerConsoleWorkbenchControllers(ctx);
registerConsoleAdminControllers(ctx);
registerConsoleSessionMessageHelpers(ctx);
bindConsoleSessionEvents(ctx);
bindConsoleEventsAndBoot(ctx);
