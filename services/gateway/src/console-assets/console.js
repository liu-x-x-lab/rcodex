import { createToolPageTabs } from "./console-tool-page-tabs.js?v=admin-shadow-20261104";
import { createConsoleSessionListLoader } from "./console-session-list-loader.js?v=all-sessions-20261030";
import { createConsoleLoadingController, loadingTargetsForRequest } from "./console-loading.js?v=console-compact-20261120";
import { sessionEventStatus, sessionEventTone } from "./console-session-event-tone.js?v=app-process-colors-20261021-app-event-policy-20261021-native-error-color-20261021-process-tones-20261030";
import { createSessionImageRail } from "./console-session-image-rail.js?v=console-interactions-20261020-console-image-feedback-20261020";
import { createConsoleImageFeedback } from "./console-image-feedback.js?v=console-image-feedback-20261020";
import { imageFeedbackSubmission, validateFeedbackCapacity } from "./console-image-feedback-model.js?v=console-image-feedback-20261020";
import { createInputRequestController } from "./console-input-request.js?v=structured-questions-20261016-schedule-recovery-20261020";
import { createConsoleApi } from "./console-api.js?v=handoff-20261119-network-notice-20261127";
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
import { formatBytes, formatDuration, createHealthController } from "./console-health.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-console-monitor-fold-20261029-agent-metrics-20261102-antigravity-20261121";
import { createApiProviderController } from "./console-api-provider.js?v=console-provider-auto-reasoning-20261006-model-list-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-provider-dialog-system-channels-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-provider-hierarchy-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-codex-provider-add-20261030-agent-metrics-20261102-admin-shadow-20261104-provider-inline-20261105-provider-select-20261105-antigravity-20261121-deveco-code-20261126";
import { createModelReasoningController } from "./console-model-reasoning.js?v=console-model-capabilities-20261006-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121-models-dev-inline-20261125-deveco-code-20261126";
import { createFilePaneController } from "./console-file-pane.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-file-preview-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-wide-reader-20261029-agent-metrics-20261102-tool-floats-20261120-antigravity-20261121-file-download-picker-fallback-20261123-file-download-progress-20261123";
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
import { adoptUnchangedMarkdownBlocks, createMarkdownController } from "./console-markdown.js?v=console-rich-links-20260929-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-console-image-preview-20261014-console-feed-stream-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-console-whitespace-20261019-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-provider-dialog-system-channels-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-file-preview-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-app-event-policy-20261021-subagent-lifecycle-20261022-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-claude-details-20261028-context-create-20261029-file-drawer-20261029-session-unlimited-20261029-process-tones-20261030-agent-metrics-20261102-agent-launch-20261102-agent-history-20261102-provider-select-20261105-antigravity-20261121-process-plan-20261127-deveco-code-20261126";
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
import { createTopbarQuotaController } from "./console-topbar-quota.js?v=agent-metrics-20261102-topbar-quota-20261126";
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
  isMacPlatform,
  normalizeSessionSendShortcut,
  sessionSendShortcutPresentation,
  shouldSubmitPromptOnKeydown,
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
} from "./console-session-stages.js?v=console-turn-files-20260928-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-agent-launch-20261102-agent-history-20261102-antigravity-20261121-turn-speed-v2-20261127-process-plan-20261127";
import {
  renderSessionTurnFiles,
  turnFileListRenderSignature,
} from "./console-session-turn-files.js?v=console-turn-files-20260928-schedule-recovery-20261020";
import { createSessionMessagePositionController } from "./console-session-message-position.js?v=console-history-retain-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-console-feed-smooth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-console-whitespace-20261019-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-provider-dialog-system-channels-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-app-event-policy-20261021-subagent-lifecycle-20261022-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-claude-details-20261028-context-create-20261029-file-drawer-20261029-session-unlimited-20261029-process-tones-20261030-agent-metrics-20261102-agent-launch-20261102-agent-history-20261102-provider-select-20261105-antigravity-20261121-process-plan-20261127-deveco-code-20261126";
import {
  localizeSessionEventDetailBody,
  localizeSessionEventSummary,
} from "./console-session-event-i18n.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121-process-plan-20261127";
import { createSessionStageClockController } from "./console-session-stage-clock.js?v=console-stage-clock-20260902-schedule-recovery-20261020";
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
  SESSION_SEND_SHORTCUT_KEY,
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

const tokenStorageKey = consoleTokenStorageKey(globalThis);
const CONSOLE_BASE_PATH = consoleBasePath(window.location.pathname);
const state = createConsoleState(globalThis);
const inputRequestController = createInputRequestController({
  submit: (request, data) => resolveInputRequest(request.id, data.answers, { ...data, sessionId: request.sessionId }),
  getSession: (sessionId) => state.sessionTabs.byId.get(sessionId)?.session,
  t,
});
let branchNavigationRevision = 0;
const soundController = createConsoleSoundController(globalThis);
const SESSION_COMPACT_MEDIA_QUERY = "(max-width: 1100px)";
const compactSessionMediaQuery = window.matchMedia?.(SESSION_COMPACT_MEDIA_QUERY) || null;
const compactDockQuery = window.matchMedia("(max-width: 600px)");
let compactSessionViewportActive = isCompactSessionViewport();
if (compactSessionViewportActive) {
  state.sessionListCompactOpen = false;
}
const imagePreview = createConsoleImagePreview({ document, onFeedback: (options) => imageFeedback.open(options) });
const generatedImageController = createSessionGeneratedImageController({
  document,
  maxConcurrent: 3,
  loadImage: (view, relativePath) => loadSessionMessageImage(view, relativePath),
  openImagePreview: (options) => imagePreview.open(options),
});
const GATEWAY_UPDATE_POLL_INTERVAL_MS = 1500;
const SESSION_IMPORT_CONCURRENCY = 2;
const SESSION_IMPORT_POLL_INTERVAL_MS = 400;
const AGENT_TIMELINE_FETCH_LIMIT = 200;
const AGENT_CONTENT_PAGE_BYTES = 256 * 1024;
const AGENT_CONTENT_VIEW_MAX_BYTES = 2 * 1024 * 1024;
const SESSION_IMPORT_MAX_POLL_ERRORS = 10;
let viewLoadGeneration = 0;
let approvalDetailsSummary = null;
let approvalDetails = null;
const activeInlineVisualizationFrames = [];
const pendingInlineVisualizationLoads = new Set();

const elements = {
  loginView: document.getElementById("loginView"),
  dashboardView: document.getElementById("dashboardView"),
  loginForm: document.getElementById("loginForm"),
  usernameInput: document.getElementById("usernameInput"),
  passwordInput: document.getElementById("passwordInput"),
  captchaInput: document.getElementById("captchaInput"),
  captchaImage: document.getElementById("captchaImage"),
  captchaRefreshButton: document.getElementById("captchaRefreshButton"),
  loginSubmitButton: document.getElementById("loginSubmitButton"),
  loginError: document.getElementById("loginError"),
  loginThemeToggleButton: document.getElementById("loginThemeToggleButton"),
  soundToggleButton: document.getElementById("soundToggleButton"),
  localeToggleButton: document.getElementById("localeToggleButton"),
  themeToggleButton: document.getElementById("themeToggleButton"),
  loginLocaleToggleButton: document.getElementById("loginLocaleToggleButton"),
  logoutButton: document.getElementById("logoutButton"),
  topbarLogoutButton: document.getElementById("topbarLogoutButton"),
  tabButtons: Array.from(document.querySelectorAll(".tab-button")),
  viewSections: Array.from(document.querySelectorAll(".view-section")),
  storyLinks: Array.from(document.querySelectorAll(".story-nav a")),
  periodButtons: Array.from(document.querySelectorAll(".period-tabs button")),
  gatewayVersion: document.getElementById("gatewayVersion"),
  systemGatewayVersion: document.getElementById("systemGatewayVersion"),
  gatewayUpdateNotes: document.getElementById("gatewayUpdateNotes"),
  gatewayUpdatePopoverTitle: document.getElementById("gatewayUpdatePopoverTitle"),
  gatewayUpdatePopoverList: document.getElementById("gatewayUpdatePopoverList"),
  gatewayUpdatePopoverLink: document.getElementById("gatewayUpdatePopoverLink"),
  topbarStatusButton: document.getElementById("topbarStatusButton"),
  topbarRuntimeStrip: document.getElementById("topbarRuntimeStrip"),
  topbarQuotaButton: document.getElementById("topbarQuotaButton"),
  topbarQuotaStrip: document.getElementById("topbarQuotaStrip"),
  topbarQuotaList: document.getElementById("topbarQuotaList"),
  topbarQuotaRefresh: document.getElementById("topbarQuotaRefresh"),
  topbarHealthStrip: document.getElementById("topbarHealthStrip"),
  topbarHealthAlerts: document.getElementById("topbarHealthAlerts"),
  updatedAt: document.getElementById("updatedAt"),
  workspaceSearchInput: document.getElementById("workspaceSearchInput"),
  workspaceResultCount: document.getElementById("workspaceResultCount"),
  workspaceList: document.getElementById("workspaceList"),
  usageTotal: document.getElementById("usageTotal"),
  tokenTrend: document.getElementById("tokenTrend"),
  apiConfigUpdated: document.getElementById("apiConfigUpdated"),
  providerStrip: document.getElementById("providerStrip"),
  providerSearchInput: document.getElementById("providerSearchInput"),
  providerSearchEmpty: document.getElementById("providerSearchEmpty"),
  providerCount: document.getElementById("providerCount"),
  providerConfigGrid: document.getElementById("providerConfigGrid"),
  providerEditDialog: document.getElementById("providerEditDialog"),
  providerEmptyMessage: document.getElementById("providerEmptyMessage"),
  addProviderButton: document.getElementById("addProviderButton"),
  providerAddDialog: document.getElementById("providerAddDialog"),
  providerAddDialogClose: document.getElementById("providerAddDialogClose"),
  providerAddDialogCancel: document.getElementById("providerAddDialogCancel"),
  providerAddDialogOptions: document.getElementById("providerAddDialogOptions"),
  providerAddDialogStatus: document.getElementById("providerAddDialogStatus"),
  consoleConfirmDialog: document.getElementById("consoleConfirmDialog"),
  consoleConfirmDialogTitle: document.getElementById("consoleConfirmDialogTitle"),
  consoleConfirmDialogMessage: document.getElementById("consoleConfirmDialogMessage"),
  consoleConfirmDialogClose: document.getElementById("consoleConfirmDialogClose"),
  consoleConfirmDialogCancel: document.getElementById("consoleConfirmDialogCancel"),
  consoleConfirmDialogConfirm: document.getElementById("consoleConfirmDialogConfirm"),
  approvalPendingCount: document.getElementById("approvalPendingCount"),
  approvalSecurityPendingCount: document.getElementById("approvalSecurityPendingCount"),
  approvalRuleCount: document.getElementById("approvalRuleCount"),
  approvalRiskCount: document.getElementById("approvalRiskCount"),
  approvalWorkspaceCount: document.getElementById("approvalWorkspaceCount"),
  approvalPendingSectionCount: document.getElementById("approvalPendingSectionCount"),
  approvalRuleSectionCount: document.getElementById("approvalRuleSectionCount"),
  approvalPendingList: document.getElementById("approvalPendingList"),
  approvalRulesList: document.getElementById("approvalRulesList"),
  serverHealthGrid: document.getElementById("serverHealthGrid"),
  serverHealthRisks: document.getElementById("serverHealthRisks"),
  diagnosticList: document.getElementById("diagnosticList"),
  connectionRefreshButton: document.getElementById("connectionRefreshButton"),
  connectionError: document.getElementById("connectionError"),
  connectionGatewayStatus: document.getElementById("connectionGatewayStatus"),
  connectionDetails: document.getElementById("connectionDetails"),
  connectionDetailsButton: document.getElementById("connectionDetailsButton"),
  gatewayConnectionQr: document.getElementById("gatewayConnectionQr"),
  connectionQrExpiry: document.getElementById("connectionQrExpiry"),
  connectionQrCountdown: document.getElementById("connectionQrCountdown"),
  connectionQrCountdownStatus: document.getElementById("connectionQrCountdownStatus"),
  connectionPrimaryUrl: document.getElementById("connectionPrimaryUrl"),
  connectionCopyButton: document.getElementById("connectionCopyButton"),
  connectionCopyUriButton: document.getElementById("connectionCopyUriButton"),
  connectionUrlList: document.getElementById("connectionUrlList"),
  connectionStatusGrid: document.getElementById("connectionStatusGrid"),
  connectionSampledAt: document.getElementById("connectionSampledAt"),
  relayAccessStatus: document.getElementById("relayAccessStatus"),
  relayAccessDescription: document.getElementById("relayAccessDescription"),
  relayAccessConfigured: document.getElementById("relayAccessConfigured"),
  relayAccessGatewayId: document.getElementById("relayAccessGatewayId"),
  relayAccessPublicUrl: document.getElementById("relayAccessPublicUrl"),
  relayAccessSafetyNumber: document.getElementById("relayAccessSafetyNumber"),
  relayAccessToggleSwitch: document.getElementById("relayAccessToggleSwitch"),
  relayAccessToggleLabel: document.getElementById("relayAccessToggleLabel"),
  relayAccessDetails: document.getElementById("relayAccessDetails"),
  relayAccessDetailsButton: document.getElementById("relayAccessDetailsButton"),
  relayAccessMessage: document.getElementById("relayAccessMessage"),
  usageTotalTokensCard: document.getElementById("usageTotalTokensCard"),
  usageTokensCard: document.getElementById("usageTokensCard"),
  usageCacheHitCard: document.getElementById("usageCacheHitCard"),
  usageSessionsCard: document.getElementById("usageSessionsCard"),
  usageCalendar: document.getElementById("usageCalendar"),
  usageCalendarSummary: document.getElementById("usageCalendarSummary"),
  usageProviderBreakdown: document.getElementById("usageProviderBreakdown"),
  usageProviderSummary: document.getElementById("usageProviderSummary"),
  usageAnalyticsMessage: document.getElementById("usageAnalyticsMessage"),
  sessionCreateToggle: document.getElementById("sessionCreateToggle"),
  sessionCreateDialog: document.getElementById("sessionCreateDialog"),
  sessionCreatePanel: document.getElementById("sessionCreatePanel"),
  sessionCreateType: document.getElementById("sessionCreateType"),
  sessionCreateTypeDevelopment: document.getElementById("sessionCreateTypeDevelopment"),
  sessionCreateTypeAssistant: document.getElementById("sessionCreateTypeAssistant"),
  sessionCreateWorkspaceField: document.getElementById("sessionCreateWorkspaceField"),
  sessionCreateWorkspace: document.getElementById("sessionCreateWorkspace"),
  sessionWorkspaceSuggestions: document.getElementById("sessionWorkspaceSuggestions"),
  sessionWorkspaceDropdown: document.getElementById("sessionWorkspaceDropdown"),
  sessionWorkspaceSearch: document.getElementById("sessionWorkspaceSearch"),
  sessionCreateWorkspacePreview: document.getElementById("sessionCreateWorkspacePreview"),
  sessionWorkspacePickerOpen: document.getElementById("sessionWorkspacePickerOpen"),
  sessionWorkspacePickerDialog: document.getElementById("sessionWorkspacePickerDialog"),
  sessionWorkspacePickerClose: document.getElementById("sessionWorkspacePickerClose"),
  sessionWorkspacePickerRoot: document.getElementById("sessionWorkspacePickerRoot"),
  sessionWorkspacePickerUp: document.getElementById("sessionWorkspacePickerUp"),
  sessionWorkspacePickerRefresh: document.getElementById("sessionWorkspacePickerRefresh"),
  sessionWorkspacePickerPath: document.getElementById("sessionWorkspacePickerPath"),
  sessionWorkspacePickerList: document.getElementById("sessionWorkspacePickerList"),
  sessionWorkspacePickerStatus: document.getElementById("sessionWorkspacePickerStatus"),
  sessionWorkspacePickerCancel: document.getElementById("sessionWorkspacePickerCancel"),
  sessionWorkspacePickerSelect: document.getElementById("sessionWorkspacePickerSelect"),
  sessionCreateProviderField: document.getElementById("sessionCreateProviderField"),
  sessionCreateProvider: document.getElementById("sessionCreateProvider"),
  sessionCreateAgentPresetField: document.getElementById("sessionCreateAgentPresetField"),
  sessionCreateAgentPreset: document.getElementById("sessionCreateAgentPreset"),
  sessionCreateAgentPresetHint: document.getElementById("sessionCreateAgentPresetHint"),
  sessionCreatePermission: document.getElementById("sessionCreatePermission"),
  sessionCreateModel: document.getElementById("sessionCreateModel"),
  sessionCreateReasoning: document.getElementById("sessionCreateReasoning"),
  sessionCreateSpeed: document.getElementById("sessionCreateSpeed"),
  sessionCreatePrompt: document.getElementById("sessionCreatePrompt"),
  sessionCreateError: document.getElementById("sessionCreateError"),
  sessionCreateSubmit: document.getElementById("sessionCreateSubmit"),
  sessionImportToggle: document.getElementById("sessionImportToggle"),
  sessionImportDialog: document.getElementById("sessionImportDialog"),
  sessionImportPanel: document.getElementById("sessionImportPanel"),
  sessionImportClose: document.getElementById("sessionImportClose"),
  sessionImportSearchInput: document.getElementById("sessionImportSearchInput"),
  sessionImportSelectAllButton: document.getElementById("sessionImportSelectAllButton"),
  sessionImportRefreshButton: document.getElementById("sessionImportRefreshButton"),
  sessionImportError: document.getElementById("sessionImportError"),
  sessionImportList: document.getElementById("sessionImportList"),
  sessionImportSelectionStatus: document.getElementById("sessionImportSelectionStatus"),
  sessionImportSubmitButton: document.getElementById("sessionImportSubmitButton"),
  sessionDrawerToggle: document.getElementById("sessionDrawerToggle"),
  sessionUsageToggle: document.getElementById("sessionUsageToggle"),
  sessionPendingToggle: document.getElementById("sessionPendingToggle"),
  sessionGitToggle: document.getElementById("sessionGitToggle"),
  sessionDetailsHeading: document.getElementById("sessionDetailsHeading"),
  sessionCockpitScroll: document.getElementById("sessionCockpitScroll"),
  sessionGitHeading: document.getElementById("sessionGitHeading"),
  sessionGitPanel: document.getElementById("sessionGitPanel"),
  sessionGitRefresh: document.getElementById("sessionGitRefresh"),
  sessionDrawerBadge: document.getElementById("sessionDrawerBadge"),
  sessionListToolbar: document.getElementById("sessionListToolbar"),
  sessionListSearchPanel: document.getElementById("sessionListSearchPanel"),
  sessionListSearchToggle: document.getElementById("sessionListSearchToggle"),
  sessionListSearchClose: document.getElementById("sessionListSearchClose"),
  sessionSearchInput: document.getElementById("sessionSearchInput"),
  sessionWorkbench: document.getElementById("sessionWorkbench"),
  sessionDetailPane: document.querySelector(".session-detail-pane"),
  sessionToolLayer: document.querySelector(".session-tool-layer"),
  sessionRestoreLoading: document.getElementById("sessionRestoreLoading"),
  sessionListPane: document.getElementById("sessionListPane"),
  sessionListCollapseButton: document.getElementById("sessionListCollapseButton"),
  sessionListExpandButton: document.getElementById("sessionListExpandButton"),
  sessionList: document.getElementById("sessionList"),
  sessionActionMenu: document.getElementById("sessionActionMenu"),
  sessionActionDialog: document.getElementById("sessionActionDialog"),
  sessionActionDialogTitle: document.getElementById("sessionActionDialogTitle"),
  sessionActionDialogMessage: document.getElementById("sessionActionDialogMessage"),
  sessionActionNameField: document.getElementById("sessionActionNameField"),
  sessionActionNameInput: document.getElementById("sessionActionNameInput"),
  sessionActionNameClear: document.getElementById("sessionActionNameClear"),
  sessionActionDialogError: document.getElementById("sessionActionDialogError"),
  sessionActionDialogClose: document.getElementById("sessionActionDialogClose"),
  sessionActionDialogCancel: document.getElementById("sessionActionDialogCancel"),
  sessionActionDialogConfirm: document.getElementById("sessionActionDialogConfirm"),
  sessionDetailEmpty: document.getElementById("sessionDetailEmpty"),
  sessionTabs: document.getElementById("sessionTabs"),
  sessionDetail: document.getElementById("sessionDetail"),
  sessionToolDockToggle: document.getElementById("sessionToolDockToggle"),
  sessionFilesToggle: document.getElementById("sessionFilesToggle"),
  sessionNotice: document.getElementById("sessionNotice"),
  sessionPendingBanner: document.getElementById("sessionPendingBanner"),
  sessionMessageFilterToggle: document.getElementById("sessionMessageFilterToggle"),
  sessionMessageFilterMenu: document.getElementById("sessionMessageFilterMenu"),
  sessionMessageSearchControl: document.getElementById("sessionMessageSearchControl"),
  sessionMessageSearchToggle: document.getElementById("sessionMessageSearchToggle"),
  sessionMessageSearchPanel: document.getElementById("sessionMessageSearchPanel"),
  sessionMessageSearchInput: document.getElementById("sessionMessageSearchInput"),
  sessionMessageSearchCount: document.getElementById("sessionMessageSearchCount"),
  sessionMessageSearchPrevious: document.getElementById("sessionMessageSearchPrevious"),
  sessionMessageSearchNext: document.getElementById("sessionMessageSearchNext"),
  sessionMessageSearchClose: document.getElementById("sessionMessageSearchClose"),
  sessionPlanPanel: document.getElementById("sessionPlanPanel"),
  sessionPlanProgress: document.getElementById("sessionPlanProgress"),
  sessionPlanProgressTrack: document.getElementById("sessionPlanProgressTrack"),
  sessionPlanProgressBar: document.getElementById("sessionPlanProgressBar"),
  sessionPlanActiveStep: document.getElementById("sessionPlanActiveStep"),
  sessionPlanSteps: document.getElementById("sessionPlanSteps"),
  sessionPlanToggle: document.getElementById("sessionPlanToggle"),
  sessionAgentPanel: document.getElementById("sessionAgentPanel"),
  sessionAgentToggle: document.getElementById("sessionAgentToggle"),
  sessionAgentSummary: document.getElementById("sessionAgentSummary"),
  sessionAgentBody: document.getElementById("sessionAgentBody"),
  sessionAgentDetailDrawer: document.getElementById("sessionAgentDetailDrawer"),
  sessionAgentDetailTitle: document.getElementById("sessionAgentDetailTitle"),
  sessionAgentDetailMeta: document.getElementById("sessionAgentDetailMeta"),
  sessionAgentDetailClose: document.getElementById("sessionAgentDetailClose"),
  sessionAgentDetailHistory: document.getElementById("sessionAgentDetailHistory"),
  sessionAgentDetailLoadOlder: document.getElementById("sessionAgentDetailLoadOlder"),
  sessionAgentDetailBody: document.getElementById("sessionAgentDetailBody"),
  sessionAgentDetailLatest: document.getElementById("sessionAgentDetailLatest"),
  sessionMessages: document.getElementById("sessionMessages"),
  sessionHistoryControl: document.getElementById("sessionHistoryControl"),
  sessionHistoryButton: document.getElementById("sessionHistoryButton"),
  sessionMessageList: document.getElementById("sessionMessageList"),
  sessionInputForm: document.getElementById("sessionInputForm"),
  sessionQuickPrompts: document.getElementById("sessionQuickPrompts"),
  sessionQuickPromptForm: document.getElementById("sessionQuickPromptForm"),
  sessionQuickPromptInput: document.getElementById("sessionQuickPromptInput"),
  sessionQuickPromptError: document.getElementById("sessionQuickPromptError"),
  sessionQuickPromptCancel: document.getElementById("sessionQuickPromptCancel"),
  sessionQuickPromptSave: document.getElementById("sessionQuickPromptSave"),
  sessionInputBox: document.getElementById("sessionInputBox"),
  sessionContextMenuButton: document.getElementById("sessionContextMenuButton"),
  sessionContextMenu: document.getElementById("sessionContextMenu"),
  sessionAttachmentButton: document.getElementById("sessionAttachmentButton"),
  sessionAttachmentButtonLabel: document.getElementById("sessionAttachmentButtonLabel"),
  sessionAttachmentInput: document.getElementById("sessionAttachmentInput"),
  sessionReferenceButton: document.getElementById("sessionReferenceButton"),
  sessionPendingContext: document.getElementById("sessionPendingContext"),
  sessionPromptInput: document.getElementById("sessionPromptInput"),
  sessionRuntimeConfigButton: document.getElementById("sessionRuntimeConfigButton"),
  sessionContextUsage: document.getElementById("sessionContextUsage"),
  sessionContextUsageProgress: document.getElementById("sessionContextUsageProgress"),
  sessionContextUsagePercent: document.getElementById("sessionContextUsagePercent"),
  sessionRuntimeConfigSummary: document.getElementById("sessionRuntimeConfigSummary"),
  sessionRuntimeConfigPopover: document.getElementById("sessionRuntimeConfigPopover"),
  sessionRuntimeRootPanel: document.getElementById("sessionRuntimeRootPanel"),
  sessionRuntimeModelButton: document.getElementById("sessionRuntimeModelButton"),
  sessionRuntimeModelValue: document.getElementById("sessionRuntimeModelValue"),
  sessionRuntimeFastToggle: document.getElementById("sessionRuntimeFastToggle"),
  sessionRuntimeReasoningSection: document.getElementById("sessionRuntimeReasoningSection"),
  sessionRuntimeReasoningValue: document.getElementById("sessionRuntimeReasoningValue"),
  sessionRuntimeReasoningGroup: document.getElementById("sessionRuntimeReasoningGroup"),
  sessionPermissionButton: document.getElementById("sessionPermissionButton"),
  sessionPermissionLabel: document.getElementById("sessionPermissionLabel"),
  sessionPermissionPopover: document.getElementById("sessionPermissionPopover"),
  sessionPermissionOptions: document.getElementById("sessionPermissionOptions"),
  preferencesSendShortcutSelect: document.getElementById("preferencesSendShortcutSelect"),
  sessionSubmitButton: document.getElementById("sessionSubmitButton"),
  sessionDrawer: document.getElementById("sessionDrawer"),
  sessionDrawerClose: document.getElementById("sessionDrawerClose"),
  sessionDrawerTitle: document.getElementById("sessionDrawerTitle"),
  sessionInfoPanel: document.getElementById("sessionInfoPanel"),
  sessionFilePane: document.getElementById("sessionFilePane"),
  sessionFileReader: document.getElementById("sessionFileReader"),
  sessionFileReaderClose: document.getElementById("sessionFileReaderClose"),
  sessionFilePath: document.getElementById("sessionFilePath"),
  sessionFileRefresh: document.getElementById("sessionFileRefresh"),
  sessionFileClose: document.getElementById("sessionFileClose"),
  sessionFileSearchInput: document.getElementById("sessionFileSearchInput"),
  sessionFileSearchStatus: document.getElementById("sessionFileSearchStatus"),
  sessionFileError: document.getElementById("sessionFileError"),
  sessionFileTree: document.getElementById("sessionFileTree"),
  sessionFilePreviewTitle: document.getElementById("sessionFilePreviewTitle"),
  sessionFilePreviewMeta: document.getElementById("sessionFilePreviewMeta"),
  sessionFileLanguage: document.getElementById("sessionFileLanguage"),
  sessionFileWrapToggle: document.getElementById("sessionFileWrapToggle"),
  sessionFileMarkdownToggle: document.getElementById("sessionFileMarkdownToggle"),
  sessionFileSearchCode: document.getElementById("sessionFileSearchCode"),
  sessionFileCopy: document.getElementById("sessionFileCopy"),
  sessionFilePreviewReference: document.getElementById("sessionFilePreviewReference"),
  sessionFileDownload: document.getElementById("sessionFileDownload"),
  sessionFileDownloadProgress: document.getElementById("sessionFileDownloadProgress"),
  sessionFileDownloadProgressBar: document.getElementById("sessionFileDownloadProgressBar"),
  sessionFileDownloadProgressStatus: document.getElementById("sessionFileDownloadProgressStatus"),
  sessionFilePreviewBody: document.getElementById("sessionFilePreviewBody"),
  sessionPendingPanel: document.getElementById("sessionPendingPanel"),
  sessionUsagePanel: document.getElementById("sessionUsagePanel"),
  sessionDiffDialog: document.getElementById("sessionDiffDialog"),
  sessionDiffTitle: document.getElementById("sessionDiffTitle"),
  sessionDiffClose: document.getElementById("sessionDiffClose"),
  sessionDiffError: document.getElementById("sessionDiffError"),
  sessionDiffContent: document.getElementById("sessionDiffContent"),
  sessionDiffLoadMore: document.getElementById("sessionDiffLoadMore"),
  sessionChangesWorkbench: document.getElementById("sessionChangesWorkbench"),
  sessionChangesWorkbenchTitle: document.getElementById("sessionChangesWorkbenchTitle"),
  sessionChangesSessionTitle: document.getElementById("sessionChangesSessionTitle"),
  sessionChangesClose: document.getElementById("sessionChangesClose"),
  sessionChangesSearch: document.getElementById("sessionChangesSearch"),
  sessionChangesFilters: document.getElementById("sessionChangesFilters"),
  sessionChangesSummary: document.getElementById("sessionChangesSummary"),
  sessionChangesError: document.getElementById("sessionChangesError"),
  sessionChangesList: document.getElementById("sessionChangesList"),
  sessionChangesPrevious: document.getElementById("sessionChangesPrevious"),
  sessionChangesNext: document.getElementById("sessionChangesNext"),
  sessionChangesPageStatus: document.getElementById("sessionChangesPageStatus"),
  sessionDiffWorkbenchEmpty: document.getElementById("sessionDiffWorkbenchEmpty"),
  sessionDiffWorkbenchContent: document.getElementById("sessionDiffWorkbenchContent"),
  sessionDiffWorkbenchTitle: document.getElementById("sessionDiffWorkbenchTitle"),
  sessionDiffWorkbenchPath: document.getElementById("sessionDiffWorkbenchPath"),
  sessionDiffWorkbenchStatus: document.getElementById("sessionDiffWorkbenchStatus"),
  sessionDiffWorkbenchLanguage: document.getElementById("sessionDiffWorkbenchLanguage"),
  sessionDiffUnified: document.getElementById("sessionDiffUnified"),
  sessionDiffSplit: document.getElementById("sessionDiffSplit"),
  sessionDiffIgnoreWhitespace: document.getElementById("sessionDiffIgnoreWhitespace"),
  sessionDiffWrap: document.getElementById("sessionDiffWrap"),
  sessionDiffPreviousChange: document.getElementById("sessionDiffPreviousChange"),
  sessionDiffNextChange: document.getElementById("sessionDiffNextChange"),
  sessionDiffWorkbenchError: document.getElementById("sessionDiffWorkbenchError"),
  sessionDiffWorkbenchReader: document.getElementById("sessionDiffWorkbenchReader"),
  sessionDiffWorkbenchFallback: document.getElementById("sessionDiffWorkbenchFallback"),
  sessionDiffPreviousPage: document.getElementById("sessionDiffPreviousPage"),
  sessionDiffNextPage: document.getElementById("sessionDiffNextPage"),
  sessionDiffPageStatus: document.getElementById("sessionDiffPageStatus"),
  extensionSummary: document.getElementById("extensionSummary"),
  extensionSourceSwitcher: document.getElementById("extensionSourceSwitcher"),
  extensionSourceStatus: document.getElementById("extensionSourceStatus"),
  extensionCategoryStatus: document.getElementById("extensionCategoryStatus"),
  extensionRefreshButton: document.getElementById("extensionRefreshButton"),
  extensionTabs: document.getElementById("extensionTabs"),
  extensionSearchInput: document.getElementById("extensionSearchInput"),
  extensionWorkspaceField: document.getElementById("extensionWorkspaceField"),
  extensionWorkspaceSelect: document.getElementById("extensionWorkspaceSelect"),
  mcpOauthManualPanel: document.getElementById("mcpOauthManualPanel"),
  mcpOauthAuthorizationLink: document.getElementById("mcpOauthAuthorizationLink"),
  mcpOauthAuthorizationCopyButton: document.getElementById("mcpOauthAuthorizationCopyButton"),
  mcpOauthCallbackUrlInput: document.getElementById("mcpOauthCallbackUrlInput"),
  mcpOauthCallbackSubmitButton: document.getElementById("mcpOauthCallbackSubmitButton"),
  mcpOauthCallbackCancelButton: document.getElementById("mcpOauthCallbackCancelButton"),
  mcpOauthManualStatus: document.getElementById("mcpOauthManualStatus"),
  extensionError: document.getElementById("extensionError"),
  extensionList: document.getElementById("extensionList"),
  extensionDialog: document.getElementById("extensionDialog"),
  extensionDialogTitle: document.getElementById("extensionDialogTitle"),
  extensionDialogClose: document.getElementById("extensionDialogClose"),
  extensionDialogBody: document.getElementById("extensionDialogBody"),
};

const topbarStatusController = createTopbarStatusController({
  document,
  trigger: elements.topbarStatusButton,
  panel: elements.topbarRuntimeStrip,
  onOpen: () => topbarQuotaController.close(),
});
const topbarQuotaController = createTopbarQuotaController({
  document,
  trigger: elements.topbarQuotaButton,
  panel: elements.topbarQuotaStrip,
  list: elements.topbarQuotaList,
  refreshButton: elements.topbarQuotaRefresh,
  requestJson,
  onOpen: () => topbarStatusController.close(),
});
const sessionMessageScrollController = createSessionMessagePositionController({
  getTab: activeSessionTab,
  getStream: () => elements.sessionMessages,
  getList: () => elements.sessionMessageList,
  isNearBottom: () => isSessionMessagesNearBottom(),
  onReadHistory: (tab) => {
    if (tab?.loaded && !tab.historyMode) {
      tab.historyMode = true;
      // 标签切换会保存投影状态，阅读模式必须同步，避免旧字段覆盖保留意图。
      projectSessionTabRefreshState(tab);
    }
  },
});
const sessionStageClockController = createSessionStageClockController({
  document,
  timerScope: window,
  isActive: () => (
    Boolean(state.token)
    && state.view === "sessions"
    && isActiveSession(selectedSession())
  ),
  findCurrentMeta: () => elements.sessionMessageList?.querySelector(
    ".session-stage.is-current .session-stage-meta[data-stage-started-at-ms]",
  ) || null,
  formatElapsed: formatSessionStageElapsed,
});
const sessionCockpitController = createSessionCockpitController({
  document,
  elements: { info: elements.sessionInfoPanel, usage: elements.sessionUsagePanel },
  copyWorkspace: copySessionWorkspacePath,
  createCopyIcon: () => createSessionMessageActionIcon("copy"),
  workspaceTail,
  t,
  formatDateTime,
  formatTokenCount,
});

const consoleLoading = createConsoleLoadingController({
  document,
  t,
  retry: () => {
    applyView(state.view);
    if (state.view === "system" && systemPageTabs.current() === "connection") {
      void loadConnection({ force: true }); void loadRelayAccess({ force: true });
    }
    if (state.view === "providers") {
      void loadApiConfig({ force: true });
      if (providerPageTabs.current() === "usage") void loadUsageAnalytics({ refresh: true });
    }
    void refreshDashboard({ refreshSessions: false });
  },
});
const consoleE2eeTransport = createConsoleE2eeTransport({
  basePath: CONSOLE_BASE_PATH,
  onVerifySafetyNumber: ({ gatewayId, safetyNumber }) => confirmDialogController.confirmAction({
    title: t("确认远程 Gateway 安全码"),
    message: tf(
      "首次通过中继连接此 Gateway（{gatewayId}）。请核对本机控制台显示的端到端安全码一致后再继续：\n\n{safetyNumber}",
      { gatewayId, safetyNumber },
    ),
    confirmLabel: t("确认并信任"),
    cancelLabel: t("取消"),
  }),
  onKeyMismatch: ({ gatewayId, expectedSafetyNumber, receivedSafetyNumber }) => confirmDialogController.confirmAction({
    title: t("检测到 Gateway 身份密钥变更"),
    message: tf(
      "警告：此 Gateway（{gatewayId}）的端到端加密公钥与此前记录不一致，可能存在中间人攻击或 Gateway 已被重新安装。\n\n原安全码：{expected}\n当前安全码：{received}\n\n如非您本人重装 Gateway，请立即取消。",
      {
        gatewayId,
        expected: expectedSafetyNumber,
        received: receivedSafetyNumber,
      },
    ),
    confirmLabel: t("仍要更新信任"),
    cancelLabel: t("取消"),
    tone: "danger",
  }),
});
const consoleApi = createConsoleApi({
  fetchImpl: consoleE2eeTransport.fetch,
  getToken: () => state.token,
  onUnauthorized: () => showLogin(t("登录已失效，请重新登录。")),
  resolvePath: (path) => withConsoleBasePath(path, CONSOLE_BASE_PATH),
});

const sessionBranchController = createConsoleSessionBranchController({
  requestJson,
  getConnectionKey: () => state.token,
  getNavigationKey: () => `${state.view}:${state.selectedSessionId}:${branchNavigationRevision}`,
  getCapabilities: sessionBranchCapabilities,
  getTargets: () => enabledSessionProviderCatalogs(state.summary || {}, "development"),
  pickTarget: options => pickConsoleHandoffTarget(document, sessionBranchView.t, options),
  onChange: () => {
    sessionBranchView.render();
    sessionBranchView.syncButtons();
  },
  onCreated: async (session, context) => {
    upsertConsoleSession(session);
    renderSessionList();
    return context.canNavigate ? openBranchSession(session, context) : false;
  },
  onOpenSession: openBranchSession,
});
const sessionBranchView = createConsoleSessionBranchView({
  document, controller: sessionBranchController, getSession: selectedSession,
  getLocale: getConsoleLocale, t, sessionTitle: sessionDisplayTitle,
});

async function openBranchSession(session, options) {
  upsertConsoleSession(session);
  await selectSession(session.id, {
    session,
    allowHidden: options.allowHidden,
    backgroundLoad: true,
    preserveDrafts: true,
    protectedSessionIds: [options.sourceId],
  });
  const opened = state.selectedSessionId === session.id;
  if (!opened) showSessionNotice(sessionBranchView.t("已保留当前聊天和草稿，请先关闭一个标签页再打开。"));
  return opened;
}

const workspaceGitController = createWorkspaceGitController({
  requestJson,
  onChange: (view) => { workspaceGitExplorer.sync(view); workspaceGitView.render(view); },
});
const workspaceGitExplorer = createWorkspaceGitExplorer({
  document, controller: workspaceGitController, requestJson, loadReaderModule: loadCodeReaderModule,
  getLocale: getConsoleLocale, t, formatDateTime, workbench: elements.sessionWorkbench,
  host: document.querySelector(".session-tool-layer"), branchHost: document.getElementById("sessionGitPanel"),
});
const workspaceGitView = createWorkspaceGitView({
  onBranch: workspaceGitExplorer.openBranches, onFile: workspaceGitExplorer.openFile,
  createCommit: workspaceGitExplorer.createCommit,
  document, controller: workspaceGitController, t, tf, formatDateTime, getLocale: getConsoleLocale,
  elements: {
    summary: document.getElementById("sessionGitSummary"),
    refresh: elements.sessionGitRefresh,
    filesTab: document.getElementById("sessionGitFilesTab"),
    historyTab: document.getElementById("sessionGitHistoryTab"),
    filesSection: document.getElementById("sessionGitFilesSection"),
    historySection: document.getElementById("sessionGitHistorySection"),
    filesList: document.getElementById("sessionGitFilesList"),
    historyList: document.getElementById("sessionGitHistoryList"),
    filesContent: document.getElementById("sessionGitFilesContent"),
    historyContent: document.getElementById("sessionGitHistoryContent"),
    filesMessage: document.getElementById("sessionGitFilesMessage"),
    historyMessage: document.getElementById("sessionGitHistoryMessage"),
    filesMore: document.getElementById("sessionGitFilesMore"),
    historyMore: document.getElementById("sessionGitHistoryMore"),
  },
});

const sessionDiffWorkbenchController = createSessionDiffController({
  document,
  elements: {
    empty: elements.sessionDiffWorkbenchEmpty,
    content: elements.sessionDiffWorkbenchContent,
    title: elements.sessionDiffWorkbenchTitle,
    path: elements.sessionDiffWorkbenchPath,
    language: elements.sessionDiffWorkbenchLanguage,
    status: elements.sessionDiffWorkbenchStatus,
    unified: elements.sessionDiffUnified,
    split: elements.sessionDiffSplit,
    ignoreWhitespace: elements.sessionDiffIgnoreWhitespace,
    wrap: elements.sessionDiffWrap,
    previousChange: elements.sessionDiffPreviousChange,
    nextChange: elements.sessionDiffNextChange,
    error: elements.sessionDiffWorkbenchError,
    reader: elements.sessionDiffWorkbenchReader,
    fallback: elements.sessionDiffWorkbenchFallback,
    pageStatus: elements.sessionDiffPageStatus,
    previousPage: elements.sessionDiffPreviousPage,
    nextPage: elements.sessionDiffNextPage,
  },
  requestJson,
  loadReaderModule: loadCodeReaderModule,
  getSession: selectedSession,
  getState: () => state.sessionChangesWorkbench.diff,
  t,
});

const sessionChangesWorkbenchController = createSessionChangesController({
  document,
  timerScope: window,
  elements: {
    workbench: elements.sessionChangesWorkbench,
    heading: elements.sessionChangesWorkbenchTitle,
    sessionTitle: elements.sessionChangesSessionTitle,
    close: elements.sessionChangesClose,
    search: elements.sessionChangesSearch,
    filters: elements.sessionChangesFilters,
    summary: elements.sessionChangesSummary,
    error: elements.sessionChangesError,
    list: elements.sessionChangesList,
    pageStatus: elements.sessionChangesPageStatus,
    previous: elements.sessionChangesPrevious,
    next: elements.sessionChangesNext,
  },
  requestJson,
  getSession: selectedSession,
  getState: () => state.sessionChangesWorkbench,
  diffController: sessionDiffWorkbenchController,
  t,
  onLayoutChange: (open) => {
    elements.sessionWorkbench?.classList.toggle("changes-open", open);
    syncWorkspaceGitPanel();
  },
  onCloseFocus: () => elements.sessionDrawerToggle?.focus({ preventScroll: true }),
});

const confirmDialogController = createConsoleConfirmDialogController({
  elements: {
    dialog: elements.consoleConfirmDialog,
    title: elements.consoleConfirmDialogTitle,
    message: elements.consoleConfirmDialogMessage,
    closeButton: elements.consoleConfirmDialogClose,
    cancelButton: elements.consoleConfirmDialogCancel,
    confirmButton: elements.consoleConfirmDialogConfirm,
  },
  documentRef: document,
  requestFrame: (callback) => window.requestAnimationFrame(callback),
});

const extensionFeatureLoader = createConsoleFeatureLoader({
  exportName: "createExtensionCenterController",
  loadModule: (requestVersion) => import(consoleFeatureModuleUrl("./console-extensions.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-provider-capabilities-20261010-provider-routing-20261010-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-extension-tools-20261105-antigravity-20261121", requestVersion)),
  createController: (factory) => factory({
    state,
    elements: {
      summary: elements.extensionSummary,
      sourceSwitcher: elements.extensionSourceSwitcher,
      sourceStatus: elements.extensionSourceStatus,
      categoryStatus: elements.extensionCategoryStatus,
      refreshButton: elements.extensionRefreshButton,
      tabs: elements.extensionTabs,
      searchInput: elements.extensionSearchInput,
      workspaceField: elements.extensionWorkspaceField,
      workspaceSelect: elements.extensionWorkspaceSelect,
      oauthManualPanel: elements.mcpOauthManualPanel,
      oauthAuthorizationLink: elements.mcpOauthAuthorizationLink,
      oauthAuthorizationCopyButton: elements.mcpOauthAuthorizationCopyButton,
      oauthCallbackUrlInput: elements.mcpOauthCallbackUrlInput,
      oauthCallbackSubmitButton: elements.mcpOauthCallbackSubmitButton,
      oauthCallbackCancelButton: elements.mcpOauthCallbackCancelButton,
      oauthManualStatus: elements.mcpOauthManualStatus,
      error: elements.extensionError,
      list: elements.extensionList,
      dialog: elements.extensionDialog,
      dialogTitle: elements.extensionDialogTitle,
      dialogClose: elements.extensionDialogClose,
      dialogBody: elements.extensionDialogBody,
    },
    requestJson: (...args) => requestJson(...args),
    notify: (...args) => showSessionNotice(...args),
    getSummary: () => state.summary,
    confirmAction: (...args) => confirmDialogController.confirmAction(...args),
    refreshSelect: (select) => refreshThemedSelect(select),
  }),
});

const memoryFeatureLoader = createConsoleFeatureLoader({
  exportName: "createConsoleMemoryController",
  loadModule: (requestVersion) => import(consoleFeatureModuleUrl("./console-memory.js?v=memory-monthly-budget-20261119-memory-galaxy-hover-20261120-agent-metrics-20261102-antigravity-20261121-unified-workbench-20261125-v2", requestVersion)),
  createController: (factory) => factory({
    requestJson: (...args) => requestJson(...args),
    confirmAction: (...args) => confirmDialogController.confirmAction(...args),
    notify: (...args) => showSessionNotice(...args),
    openSession: async (sessionId) => {
      applyView("sessions");
      await loadSessions({ listOnly: true, skipAutoSelect: true });
      await selectSession(sessionId);
    },
    documentRef: document,
    windowRef: window,
  }),
});

const scheduleFeatureLoader = createConsoleFeatureLoader({
  exportName: "createConsoleSchedulesController",
  loadModule: (requestVersion) => import(consoleFeatureModuleUrl("./console-schedules.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-console-whitespace-20261019-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-provider-dialog-system-channels-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-app-event-policy-20261021-subagent-lifecycle-20261022-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-claude-details-20261028-context-create-20261029-file-drawer-20261029-session-unlimited-20261029-process-tones-20261030-agent-metrics-20261102-agent-launch-20261102-agent-history-20261102-provider-select-20261105-antigravity-20261121-process-plan-20261127-deveco-code-20261126", requestVersion)),
  createController: (factory) => factory({
    requestJson: (...args) => requestJson(...args),
    renderMarkdown: (text, options) => markdownController.renderMarkdown(text, options),
    copyText: (text) => copyText(text),
    notify: (...args) => showSessionNotice(...args),
    getSummary: () => state.summary,
    getSessions: () => state.sessions,
    openSession: async (sessionId) => {
      applyView("sessions");
      await loadSessions({ listOnly: true, skipAutoSelect: true });
      await selectSession(sessionId);
    },
    documentRef: document,
    windowRef: window,
    confirmAction: (...args) => confirmDialogController.confirmAction(...args),
  }),
});

const notificationChannelFeatureLoader = createConsoleFeatureLoader({
  exportName: "createConsoleNotificationChannelsController",
  loadModule: (requestVersion) => import(consoleFeatureModuleUrl(
    "./console-notification-channels.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-console-whitespace-20261019-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-provider-dialog-system-channels-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-app-event-policy-20261021-subagent-lifecycle-20261022-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-claude-details-20261028-context-create-20261029-file-drawer-20261029-session-unlimited-20261029-process-tones-20261030-agent-metrics-20261102-agent-launch-20261102-agent-history-20261102-provider-select-20261105-antigravity-20261121-process-plan-20261127-deveco-code-20261126",
    requestVersion,
  )),
  createController: (factory) => factory({
    requestJson: (...args) => requestJson(...args),
    notify: (...args) => showSessionNotice(...args),
    documentRef: document,
    windowRef: window,
    confirmAction: (...args) => confirmDialogController.confirmAction(...args),
  }),
});
const scheduleDraftActionRunner = createScheduleDraftActionRunner({
  requestJson: (...args) => requestJson(...args),
});

const workspaceSuggestionsController = createSessionWorkspaceSuggestionsController({
  input: elements.sessionCreateWorkspace,
  list: elements.sessionWorkspaceSuggestions,
  dropdown: elements.sessionWorkspaceDropdown,
  search: elements.sessionWorkspaceSearch,
  preview: elements.sessionCreateWorkspacePreview,
  isAvailable: () => state.sessionCreateOpen && state.sessionCreateType === "development"
    && !state.sessionCreateLoading && !state.sessionWorkspacePicker.open,
});

const workspacePickerController = createSessionWorkspacePickerController({
  state,
  elements: {
    openButton: elements.sessionWorkspacePickerOpen,
    dialog: elements.sessionWorkspacePickerDialog,
    closeButton: elements.sessionWorkspacePickerClose,
    rootSelect: elements.sessionWorkspacePickerRoot,
    rootAdd: document.getElementById("sessionWorkspaceRootAdd"),
    rootForm: document.getElementById("sessionWorkspaceRootForm"),
    rootPath: document.getElementById("sessionWorkspaceRootPath"),
    rootCancel: document.getElementById("sessionWorkspaceRootCancel"),
    rootSave: document.getElementById("sessionWorkspaceRootSave"),
    rootError: document.getElementById("sessionWorkspaceRootError"),
    upButton: elements.sessionWorkspacePickerUp,
    refreshButton: elements.sessionWorkspacePickerRefresh,
    pathLabel: elements.sessionWorkspacePickerPath,
    list: elements.sessionWorkspacePickerList,
    status: elements.sessionWorkspacePickerStatus,
    cancelButton: elements.sessionWorkspacePickerCancel,
    selectButton: elements.sessionWorkspacePickerSelect,
    workspaceInput: elements.sessionCreateWorkspace,
  },
  requestJson: (...args) => requestJson(...args),
  refreshSelect: (select) => refreshThemedSelect(select),
  isCreateLoading: () => state.sessionCreateLoading,
});

const sessionAgentPresetController = createSessionAgentPresetController({
  elements: {
    field: elements.sessionCreateAgentPresetField,
    select: elements.sessionCreateAgentPreset,
    hint: elements.sessionCreateAgentPresetHint,
  },
  getSelectedProvider: () => selectedSessionCreateProvider(),
  isDevelopmentSession: () => state.sessionCreateType === "development",
  requestJson,
  refreshSelect: refreshThemedSelect,
  isCreateLoading: () => state.sessionCreateLoading,
  onStateChange: () => renderSessionCreatePanel(),
});

const sessionRuntimeConfigController = createConsoleSessionRuntimeConfigController({
  state,
  elements: {
    button: elements.sessionRuntimeConfigButton,
    summary: elements.sessionRuntimeConfigSummary,
    popover: elements.sessionRuntimeConfigPopover,
    rootPanel: elements.sessionRuntimeRootPanel,
    modelButton: elements.sessionRuntimeModelButton,
    modelValue: elements.sessionRuntimeModelValue,
    fastToggle: elements.sessionRuntimeFastToggle,
    reasoningSection: elements.sessionRuntimeReasoningSection,
    reasoningValue: elements.sessionRuntimeReasoningValue,
    reasoningGroup: elements.sessionRuntimeReasoningGroup,
  },
  getSelectedSession: () => selectedSession(),
  getSessionModels: (session) => sessionProviderModels(session),
  getProviderCatalog: (session) => resolveSessionProviderCatalog(
    state.summary || {},
    session?.providerConfigId,
    session?.provider,
  ),
  getProviderCapabilities: (session) => sessionProviderCapabilities(session),
  requestJson: (...args) => requestJson(...args),
  upsertSession: (session) => upsertConsoleSession(session),
  notify: (...args) => showSessionNotice(...args),
  renderShell: () => renderSessionShell(),
  unifiedPicker: true,
  documentRef: document,
  requestFrame: (callback) => window.requestAnimationFrame(callback),
});

function buildSessionCreateReasoningState() {
  const catalog = selectedSessionCreateProvider();
  if (!catalog) return null;
  const capabilities = resolveConsoleProviderCapabilities(catalog);
  const models = sortModelOptions(catalog.models || []);
  const defaultModel = providerDefaultModelDescriptor(catalog).model;
  const selectedId = String(elements.sessionCreateModel.value || "").trim();
  const model = findModelOption(models, selectedId || defaultModel);
  const supportsReasoning = Boolean(capabilities.runtimeConfig.reasoningEffort);
  let options = supportsReasoning ? reasoningOptionsForModel(model).filter((item) => item.value) : [];
  const defaultEffort = String(model?.reasoning?.defaultEffort || "");
  if (defaultEffort && options.some((item) => item.value === defaultEffort)) {
    options = options.map((item) => (item.value === defaultEffort ? { ...item, subtitle: t("默认") } : item));
  }
  const allowUnset = state.sessionCreateType === "assistant";
  if (allowUnset && supportsReasoning && (options.length > 0 || elements.sessionCreateReasoning.value)) {
    options.unshift({ value: "", label: t("不指定") });
  }
  const showSpeed = Boolean(
    capabilities.runtimeConfig.serviceTier
    && (supportsFastServiceTier(model) || elements.sessionCreateSpeed.value === "fast"),
  );
  const value = String(elements.sessionCreateReasoning.value || "")
    || (allowUnset ? "" : (options.some((item) => item.value === defaultEffort) ? defaultEffort : ""));
  return {
    options,
    value,
    showSpeed,
    fastEnabled: elements.sessionCreateSpeed.value === "fast",
    disabled: Boolean(state.sessionCreateLoading),
  };
}

const sessionCreateModelButton = document.getElementById("sessionCreateModelPickerButton");
const sessionCreateModelLabel = document.getElementById("sessionCreateModelPickerLabel");
const sessionCreateModelPicker = createModelPicker({
  anchor: sessionCreateModelButton,
  popover: document.getElementById("sessionCreateModelPickerPopover"),
  unified: true,
  expandSelectedGroup: true,
  keepOpenOnSelect: true,
  getCatalog: () => enabledSessionProviderCatalogs(state.summary || {}, state.sessionCreateType)
    .map((catalog) => ({ ...catalog, providerConfigId: sessionProviderOptionValue(catalog) })),
  getSelection: () => {
    const catalog = selectedSessionCreateProvider();
    const defaultModel = providerDefaultModelDescriptor(catalog).model;
    return {
      providerConfigId: elements.sessionCreateProvider.value,
      modelId: elements.sessionCreateModel.value || defaultModel || "",
      providerLabel: catalog?.label,
    };
  },
  getReasoning: () => buildSessionCreateReasoningState(),
  onSelectReasoning: (value) => {
    if (!state.sessionCreateOpen || state.sessionCreateLoading) return;
    if (value && !Array.from(elements.sessionCreateReasoning.options).some((opt) => opt.value === value)) {
      appendSelectOption(elements.sessionCreateReasoning, value, value, value);
    }
    elements.sessionCreateReasoning.value = value;
    renderSessionCreatePanel();
    captureCreateDraft();
  },
  onToggleFast: (enabled) => {
    if (!state.sessionCreateOpen || state.sessionCreateLoading) return;
    elements.sessionCreateSpeed.value = enabled ? "fast" : "";
    renderSessionCreatePanel();
    captureCreateDraft();
  },
  onSelect: ({ providerConfigId, modelId }) => {
    if (!state.sessionCreateOpen || state.sessionCreateLoading) return;
    const catalog = enabledSessionProviderCatalogs(state.summary || {}, state.sessionCreateType)
      .find((item) => sessionProviderOptionValue(item) === providerConfigId);
    if (!catalog) return;
    // 先切换配置并清理依赖，再写入点击的型号，避免 change 回调清掉新选择。
    if (elements.sessionCreateProvider.value !== providerConfigId) {
      elements.sessionCreateProvider.value = providerConfigId;
      handleSessionCreateProviderChange();
    }
    // 目录先按新配置重建（会重置旧型号），再写入点击的型号并按其能力归一化参数。
    renderSessionCreateModelOptions();
    if (modelId && !Array.from(elements.sessionCreateModel.options).some((option) => option.value === modelId)) {
      appendSelectOption(elements.sessionCreateModel, modelId, modelId, modelId);
    }
    elements.sessionCreateModel.value = modelId;
    handleSessionCreateModelChange();
    renderSessionCreatePanel();
    captureCreateDraft();
  },
  t,
});

function renderCreateModelPicker() {
  const catalog = selectedSessionCreateProvider();
  const defaultModel = providerDefaultModelDescriptor(catalog).model;
  const effectiveModelId = elements.sessionCreateModel.value || defaultModel || "";
  const model = findModelOption(sortModelOptions(catalog?.models || []), effectiveModelId);
  const label = effectiveModelId
    ? model?.label || effectiveModelId
    : t(catalog?.defaultModelSource === "runtime-default" ? "由 Provider 决定" : "选择模型");
  const providerName = String(catalog?.label || "").trim();
  const rs = buildSessionCreateReasoningState();
  const shortEffort = rs && rs.options.length > 0 && rs.value
    ? formatShortEffortLabel(rs.value)
    : "";
  const brandKey = resolveModelBrandKey(`${elements.sessionCreateModel.value || ""} ${label}`)
    || (catalog?.provider === "claude-code" ? "anthropic"
      : catalog?.provider === "deepseek-harness" ? "deepseek"
      : catalog?.provider === "codex" ? "openai"
      : catalog?.provider === "antigravity" ? "google" : "");
  const iconDescriptor = providerIconDescriptor(brandKey);

  // 替换按钮内首图标为当前模型品牌图标，并紧凑展示 模型名 + 推理等级(蓝紫) + 下拉箭头。
  sessionCreateModelButton.classList.add("is-unified-trigger");
  const existingBrand = sessionCreateModelButton.querySelector(":scope > .runtime-summary-brand-icon");
  const legacySvg = sessionCreateModelButton.querySelector(":scope > svg:not(.runtime-summary-caret)");
  if (iconDescriptor) {
    if (legacySvg) legacySvg.hidden = true;
    const img = existingBrand || document.createElement("img");
    img.className = "runtime-summary-brand-icon";
    img.src = iconDescriptor.src;
    img.width = 15;
    img.height = 15;
    img.alt = "";
    img.setAttribute("aria-hidden", "true");
    img.draggable = false;
    img.style.filter = (iconDescriptor.darkFilter && document.documentElement.dataset.resolvedTheme === "dark")
      ? iconDescriptor.darkFilter
      : "";
    if (!existingBrand) sessionCreateModelButton.prepend(img);
  } else {
    existingBrand?.remove();
    if (legacySvg) legacySvg.hidden = false;
  }

  clearNode(sessionCreateModelLabel);
  sessionCreateModelLabel.classList.add("is-unified-summary");
  sessionCreateModelLabel.append(el("span", "runtime-summary-model", label));
  if (shortEffort) {
    sessionCreateModelLabel.append(el(
      "span",
      `runtime-summary-effort${rs.value === "ultra" ? " is-ultra" : ""}`,
      shortEffort,
    ));
  }
  if (rs?.fastEnabled) {
    const fastTag = el("span", "runtime-summary-fast");
    fastTag.setAttribute("aria-hidden", "true");
    fastTag.append(createBoltIconNode(document));
    sessionCreateModelLabel.append(fastTag);
  }
  if (!sessionCreateModelButton.querySelector(":scope > .runtime-summary-caret")) {
    const caret = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    caret.setAttribute("class", "runtime-summary-caret");
    caret.setAttribute("viewBox", "0 0 24 24");
    caret.setAttribute("aria-hidden", "true");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "m6 9 6 6 6-6");
    caret.append(path);
    sessionCreateModelButton.append(caret);
  }

  const titleParts = [providerName, label, shortEffort].filter(Boolean);
  sessionCreateModelButton.title = titleParts.join(" · ");
  sessionCreateModelButton.disabled = state.sessionCreateLoading;
  if (!state.sessionCreateOpen || state.view !== "sessions" || state.sessionCreateLoading) sessionCreateModelPicker.close(false);
  else sessionCreateModelPicker.render();
}

const sessionCreateControls = createSessionCreateControls({
  documentRef: document,
  createRuntimeController: createConsoleSessionRuntimeConfigController,
  createPermissionController: createConsoleSessionPermissionController,
  getContext: () => {
    const catalog = selectedSessionCreateProvider();
    return {
      visible: state.sessionCreateOpen && state.view === "sessions",
      loading: state.sessionCreateLoading,
      catalog,
      capabilities: resolveConsoleProviderCapabilities(catalog || { provider: elements.sessionCreateProvider.value }),
      session: catalog ? {
        id: CREATE_DRAFT_TAB_ID,
        provider: catalog.provider,
        providerConfigId: elements.sessionCreateProvider.value,
        sessionType: state.sessionCreateType,
        modelOverride: elements.sessionCreateModel.value,
        reasoningEffort: elements.sessionCreateReasoning.value,
        serviceTier: elements.sessionCreateSpeed.value,
        permissionMode: elements.sessionCreatePermission.value,
      } : null,
    };
  },
  saveDraft: (draft) => {
    if (!state.sessionCreateOpen || state.sessionCreateLoading) return;
    if (Object.hasOwn(draft, "reasoningEffort")) elements.sessionCreateReasoning.value = draft.reasoningEffort;
    if (Object.hasOwn(draft, "serviceTier")) elements.sessionCreateSpeed.value = draft.serviceTier;
    if (Object.hasOwn(draft, "permissionMode")) elements.sessionCreatePermission.value = draft.permissionMode;
    captureCreateDraft();
  },
  t,
});

const sessionPermissionController = createConsoleSessionPermissionController({
  state,
  elements: {
    button: elements.sessionPermissionButton,
    label: elements.sessionPermissionLabel,
    popover: elements.sessionPermissionPopover,
    options: elements.sessionPermissionOptions,
  },
  getSelectedSession: () => selectedSession(),
  getProviderCapabilities: (session) => sessionProviderCapabilities(session),
  requestJson: (...args) => requestJson(...args),
  upsertSession: (session) => upsertConsoleSession(session),
  notify: (...args) => showSessionNotice(...args),
  renderShell: () => renderSessionShell(),
  documentRef: document,
});

const healthController = createHealthController({
  elements, state, formatNumber, formatDateTime, el, clearNode, emptyState, tag,
});
const { metricCard, renderTopbarHealth, renderServerHealth, renderDiagnostics } = healthController;

const providerUsagePanelController = createProviderUsagePanelController({
  state,
  requestJson,
});

const apiProviderController = createApiProviderController({
  state, elements, requestJson, refreshDashboard, confirmDialogController,
  formatNumber, formatTokenCount, formatDateTime, el, clearNode,
  providerUsagePanelController, notify: showSessionNotice,
  enhanceSelects: (selects) => enhanceSelects(selects, { menuClassName: "provider-select-menu" }),
  disposeSelects: disposeThemedSelects,
  refreshSelect: refreshThemedSelect,
  onSelectProvider: () => providerPageTabs.select("config"),
});
const modelReasoningController = createModelReasoningController({
  requestJson,
  refreshDashboard,
  confirmDialogController,
  refreshSelect: refreshThemedSelect,
  getProviders: () => state.providers || [],
  inline: true,
  elements: Object.fromEntries(Object.entries({
    trigger: "Trigger", dialog: "Dialog", closeButton: "Close",
    search: "Search", protocolFilter: "Filter", reload: "Reload", addButton: "Add", jsonToggle: "JsonToggle",
    moreButton: "MoreButton", moreMenu: "MoreMenu",
    importToggle: "ImportToggle", importPanel: "ImportPanel",
    tablePanel: "TablePanel", rows: "Rows", pagination: "Pagination", prev: "Prev", next: "Next", editor: "Editor",
    model: "Model", protocol: "Protocol", providerScope: "ProviderScope", displayName: "DisplayName",
    contextWindow: "ContextWindow", maxTokens: "MaxTokens", inputImage: "InputImage",
    costInput: "CostInput", costOutput: "CostOutput", costCacheRead: "CostCacheRead", costCacheWrite: "CostCacheWrite",
    advancedSection: "Advanced",
    efforts: "Efforts", customEffort: "CustomEffort", customField: "CustomField",
    addEffort: "AddEffort", defaultEffort: "Default", serviceTiers: "ServiceTiers", cancelEdit: "CancelEdit", saveEntry: "SaveEntry",
    jsonPanel: "JsonPanel", jsonText: "Json", saveJson: "SaveJson", status: "Status",
  }).map(([key, suffix]) => [key, document.getElementById(`modelReasoning${suffix}`)])),
});
const {
  loadApiConfig, loadLegacyApiConfig, addProvider, focusProviderCard,
  renderProviderCards, syncProviderButtons, updateProviderUpdatedLabel,
  providerTypeLabel, refreshSelectedProviderModelUsage,
} = apiProviderController;

const providerPageTabs = createToolPageTabs({
  root: document.getElementById("view-providers"), initialTab: "config",
  onChange: () => {
    if (state.token && state.view === "providers") syncProviderTab(++viewLoadGeneration);
  },
});
const automationPageTabs = createToolPageTabs({
  root: document.getElementById("view-automation"), initialTab: "tasks",
  onChange: () => {
    if (state.token && state.view === "automation") syncAutomationTab(++viewLoadGeneration);
  },
});
const systemPageTabs = createToolPageTabs({
  root: document.getElementById("view-system"), initialTab: "connection",
  onChange: () => {
    if (state.token && state.view === "system") syncSystemTab(++viewLoadGeneration);
  },
});

const filePaneController = createFilePaneController({
  state, elements, requestJson, requestBlob, requestText, requestFileResponse,
  selectedSession, showSessionNotice, formatBytes, renderSessionToolWindows,
  el, clearNode, emptyState, formatDateTime, languageDescriptorForFile,
  loadCodeReaderModule,
  sessionFileTreeRows, storeSessionDirectoryListing, toggleSessionFileDirectory,
  sessionFileDirectoryAncestors, limitSessionFileSearchResults,
  createSessionFileTreeState, isAssistantSession,
  beforeOpen: () => {
    if (state.sessionChangesWorkbench.open) sessionChangesWorkbenchController.close();
    closeSessionAgentDetail({ restoreFocus: false });
  },
  // Markdown 渲染器依赖文件抽屉的链接打开能力，晚于本控制器创建，这里在调用时再取。
  renderMarkdown: (text, options) => markdownController.renderMarkdown(text, options),
  openImagePreview: (options) => imagePreview.open(options),
});
const {
  resetSessionFilePane, closeSessionFilePane, openSessionFilePane,
  openSessionMarkdownFileLink, renderSessionFilePane, renderSessionFileTree,
  renderSessionFileReaderToolbar, loadSessionFiles, refreshSessionFileTree,
  loadSessionFilePreview, copySessionFileContent, downloadSelectedSessionFile,
  disposeSessionFileRequests, revokeSessionFilePreviewUrl,
  disposeSessionFilePreviewContent, expandSessionFilePath, searchSessionFiles,
} = filePaneController;

const dashboardOverviewController = createDashboardOverviewController({
  state, elements, selectSession, applyView, openSessionFilePane,
  renderGatewayVersion, renderSessionList, renderSessionListSearchState,
  setActivePeriodButton,
  formatNumber, formatTokenCount, formatFullNumber, formatDateTime, formatHourLabel,
  sessionDisplayTitle, workspaceTail, el, clearNode, emptyState, tag,
  renderUsageCalendar,
});
const {
  renderMetricSummary, renderUsageAnalytics,
  renderWorkspaces, openWorkspaceSessions, openWorkspaceFiles,
  renderUsage,
} = dashboardOverviewController;

const importPanelController = createImportPanelController({
  state, elements, requestJson, requestBlob, createWorkspacePathLabel, loadSessions,
  providerLabel, renderSessionWorkbench, upsertConsoleSession,
  importableThreadKey, importableThreadGroups, compactEventText, runWithConcurrency,
  formatDateTime, el, clearNode, emptyState, tag,
  SESSION_IMPORT_CONCURRENCY, SESSION_IMPORT_POLL_INTERVAL_MS, SESSION_IMPORT_MAX_POLL_ERRORS,
});
const {
  loadImportableThreads, openSessionImportPanel,
  closeSessionImportPanel, renderSessionImportPanel, importSelectedThreads,
} = importPanelController;

const connectionPageController = createConnectionPageController({
  state, elements, requestJson, formatBytes, formatDateTime,
  el, clearNode, emptyState, tag,
});
const {
  loadConnection, copyConnectionValue, statusLabel,
  stopConnectionQrCountdown, syncConnectionQrCountdown, renderConnectionPage,
  toggleConnectionDetails,
} = connectionPageController;

const relayAccessController = createRelayAccessController({
  state,
  elements,
  requestJson,
  refreshConnection: () => loadConnection({ force: true }),
});
const {
  loadRelayAccess, renderRelayAccess, toggleRelayAccess,
  toggleRelayAccessDetails,
  startRelayAccessPolling, stopRelayAccessPolling,
} = relayAccessController;
const usageReportToggle = createUsageReportToggle({
  state,
  toggle: document.getElementById("usageReportToggleSwitch"),
  requestJson,
});

const quickPromptsController = createQuickPromptsController({
  state, elements, setStorageValue, SESSION_QUICK_PROMPTS_KEY,
  SESSION_HIDDEN_DEFAULT_QUICK_PROMPTS_KEY, el, clearNode,
});
const {
  renderSessionQuickPrompts, updateSessionQuickPromptAvailability,
  addCustomQuickPrompt, closeQuickPromptForm,
  handleQuickPromptInputKeydown, handleSessionQuickPromptsClick,
} = quickPromptsController;

const markdownController = createMarkdownController({
  state, requestJson, requestBlob, selectedSession, openSessionMarkdownFileLink,
  openImagePreview: (options) => void imagePreview.open(options),
});
const { renderMarkdown } = markdownController;
const sessionImageRail = createSessionImageRail({
  host: elements.sessionDetail, stream: elements.sessionMessages, t,
  loadImage: (sessionId, source, signal) => markdownController.loadSessionImage(sessionId, source, signal),
  openPreview: (options) => imagePreview.open(options),
  closePreview: () => imagePreview.close(),
});
const imageFeedback = createConsoleImageFeedback({
  document, t, selectedSession,
  getCandidates: (id) => sessionImageRail.images(id),
  loadImage: (id, source, signal) => markdownController.loadSessionImage(id, source, signal),
  addDraft: (draft) => {
    if (draft.sessionId !== selectedSession()?.id || state.sessionActionLoading || elements.sessionPromptInput.disabled) {
      throw new Error(t("当前会话不可添加反馈，请稍后重试。"));
    }
    if (state.sessionImageFeedback) throw new Error(t("已有图片反馈，请先发送或移除。"));
    validateFeedbackCapacity(state.sessionPendingAttachments.length, draft.files.length);
    state.sessionImageFeedback = draft;
    const tab = activeSessionTab();
    if (tab) tab.imageFeedback = draft;
    renderSessionPendingContext(); renderSessionComposerAction();
    // 弹窗关闭恢复原触发焦点后，将用户带回待发送草稿。
    queueMicrotask(() => elements.sessionPromptInput.focus({ preventScroll: true }));
  },
});


const providerAddDialogController = createConsoleProviderAddDialogController({
  elements: {
    trigger: elements.addProviderButton,
    dialog: elements.providerAddDialog,
    closeButton: elements.providerAddDialogClose,
    cancelButton: elements.providerAddDialogCancel,
    options: elements.providerAddDialogOptions,
    status: elements.providerAddDialogStatus,
  },
  onOpen: () => { elements.providerEditDialog.hidden = true; providerPageTabs.select("config"); },
  onClose: () => { elements.providerEditDialog.hidden = false; },
  onSelect: (type) => addProvider(type),
  onSuccess: (provider) => {
    if (provider?.id) {
      focusProviderCard(provider.id);
    }
  },
  documentRef: document,
});

elements.providerStrip.addEventListener("click", (event) => {
  const select = event.target.closest('[data-role="providerSelect"]');
  if (select && !state.providerActionLoading && providerAddDialogController.close({ restoreFocus: false })) {
    // 添加区收起后再聚焦配置，避免聚焦尚处于隐藏状态的字段。
    focusProviderCard(select.closest("[data-provider-id]")?.dataset.providerId);
  }
});

const CONSOLE_ICON_VERSION = "console-icon-20260630";
// WORKSPACE_RENDER_LIMIT 已移至 console-dashboard-overview.js
const SESSION_PREVIEW_IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp"]);
const SESSION_PAGE_RECONCILE_DELAY_MS = 160;
let sessionActionMenuAnchor = null;
let sessionActionDialogReturnFocus = null;
let loginIntroAnimations = [];
let loginAmbientAnimations = [];
let captchaRefreshPromise = null;
let sessionFileGeneration = 0;
let sessionFileSearchTimer = 0;
let sessionFileSearchController = null;
let sessionFilePreviewController = null;
let sessionFileDownloadController = null;
let sessionFileDirectoryControllers = new Map();

function consoleIconHref(fileName) {
  return withConsoleBasePath(
    `/console/${fileName}?v=${CONSOLE_ICON_VERSION}`,
    CONSOLE_BASE_PATH,
  );
}

function updateConsoleFavicon(resolvedMode) {
  const suffix = resolvedMode === "dark" ? "-dark" : "";
  document.getElementById("consoleFavicon")
    ?.setAttribute("href", consoleIconHref(`favicon${suffix}.ico`));
  document.getElementById("consoleFaviconPng")
    ?.setAttribute("href", consoleIconHref(`app-icon${suffix}.png`));
}

function applyTheme() {
  const selection = applyConsoleTheme(document.documentElement, {
    mode: state.themeMode,
    family: state.themeFamily,
  }, window.matchMedia?.bind(window));
  state.themeMode = selection.mode;
  state.themeFamily = selection.family;
  syncConsoleRailOrientation();
  updateThemeToggleButton(elements.themeToggleButton, selection);
  updateThemeToggleButton(elements.loginThemeToggleButton, selection);
  updateConsoleFavicon(selection.resolvedMode);
}

function toggleTheme() {
  state.themeMode = nextThemeMode(state.themeMode);
  setStorageValue(globalThis.localStorage, THEME_KEY, state.themeMode);
  setStorageValue(globalThis.localStorage, THEME_FAMILY_KEY, state.themeFamily);
  applyTheme();
}

function renderSoundToggle() {
  const button = elements.soundToggleButton;
  if (!button) {
    return;
  }
  const enabled = soundController.enabled;
  button.classList.toggle("is-enabled", enabled);
  button.setAttribute("aria-pressed", enabled ? "true" : "false");
  button.setAttribute("aria-label", t(enabled ? "关闭提示音" : "开启提示音"));
  button.title = t(enabled ? "关闭提示音" : "开启提示音");
}

async function toggleConsoleSound() {
  const button = elements.soundToggleButton;
  if (!button) {
    return;
  }
  button.disabled = true;
  const changed = await soundController.setEnabled(!soundController.enabled);
  button.disabled = false;
  renderSoundToggle();
  if (!changed && !soundController.enabled) {
    showSessionNotice(t("浏览器无法播放提示音。"), "risk");
  }
}

async function playConsoleEventSound(event) {
  await soundController.notify(event);
  renderSoundToggle();
}

function setActivePeriodButton() {
  for (const button of elements.periodButtons) {
    button.classList.toggle("active", button.dataset.period === state.usagePeriod);
  }
}

function showDashboard() {
  document.body.classList.remove("auth-pending");
  document.body.classList.remove("login-active");
  stopLoginAnimations();
  elements.loginView.classList.add("hidden");
  renderSessionInitialRestoreState();
  elements.dashboardView.classList.remove("hidden");
  elements.logoutButton.classList.remove("hidden");
  elements.topbarLogoutButton?.classList.remove("hidden");
  applyView(state.view);
}

function showLogin(message = "") {
  consoleLoading.reset();
  sessionBranchController.reset();
  showSessionNotice.controller?.dismiss();
  workspaceGitController.clear();
  workspaceGitView.clear();
  disposeInlineVisualizations();
  generatedImageController.disposeSession();
  sessionImageRail.reset();
  imageFeedback.close();
  imagePreview.close();
  importPanelController.reset();
  document.body.classList.remove("auth-pending");
  document.body.classList.add("login-active");
  stopRefreshLoop();
  stopGatewayUpdatePolling();
  stopConnectionQrCountdown();
  stopRelayAccessPolling();
  topbarStatusController.close();
  closeConsoleSocket();
  closeAllSessionTabs();
  window.clearTimeout(state.sessionSearchTimer);
  window.clearTimeout(state.sessionReconcileTimer);
  state.sessionSearchTimer = 0;
  state.sessionReconcileTimer = 0;
  state.sessionListLoadId += 1;
  state.sessionPagination = createConsoleSessionPaginationState();
  state.sessionSearch = "";
  state.sessionSearchOpen = false;
  state.token = "";
  sessionStageClockController.sync();
  state.summary = null;
  approvalDetails = null;
  approvalDetailsSummary = null;
  renderApprovals({ approvals: { pending: [], rules: [], riskCount: 0 } });
  state.usageAnalytics = null;
  state.usageAnalyticsError = "";
  state.usageAnalyticsLoading = false;
  state.usageAnalyticsByPeriod.clear();
  state.usageAnalyticsRequestId += 1;
  state.providerUsageById.clear();
  state.providerUsageRequestId += 1;
  state.connection = null;
  state.connectionError = "";
  state.relayAccess = null;
  state.relayAccessError = "";
  state.serverHealth = null;
  state.gatewayUpdateStatus = null;
  state.sessions = [];
  state.consoleRevision = 0;
  state.consoleSummaryDirty = false;
  state.consoleSeenEventKeys.clear();
  state.importableThreads = [];
  state.importableThreadGroups = [];
  state.sessionImportSources = [];
  state.importableThreadExpandedPaths = new Set();
  state.sessionImportSelectedKeys = new Set();
  state.sessionImportProgress = { completed: 0, total: 0 };
  state.sessionImportJobs = new Map();
  state.importSearch = "";
  viewLoadGeneration += 1;
  extensionFeatureLoader.reset();
  scheduleFeatureLoader.reset();
  memoryFeatureLoader.reset();
  notificationChannelFeatureLoader.reset();
  providerAddDialogController.close({ force: true, restoreFocus: false });
  apiProviderController.closeProviderEditor({ force: true, restoreFocus: false });
  providerPageTabs.select("config", { notify: false });
  automationPageTabs.select("tasks", { notify: false });
  systemPageTabs.select("connection", { notify: false });
  if (elements.providerSearchInput) elements.providerSearchInput.value = "";
  state.hasPlayedIntro = false;
  state.captcha = null;
  removeStorageValue(globalThis.localStorage, tokenStorageKey);
  elements.dashboardView.classList.add("hidden");
  elements.logoutButton.classList.add("hidden");
  elements.topbarLogoutButton?.classList.add("hidden");
  elements.loginView.classList.remove("hidden");
  elements.loginError.textContent = message;
  elements.loginSubmitButton.disabled = false;
  elements.loginSubmitButton.classList.remove("is-loading");
  elements.loginSubmitButton.removeAttribute("aria-busy");
  void refreshCaptcha();
  window.requestAnimationFrame(runLoginAnimation);
}

async function requestJson(path, options = {}) {
  if (path === "/importable-threads") options = { ...options, headers: { ...options.headers, "X-Rcodex-Import-View": "groups" } };
  const finish = consoleLoading.begin(loadingTargetsForRequest(path, options));
  try {
    const result = await consoleApi.requestJson(path, options);
    finish();
    return result;
  } catch (error) {
    finish(true);
    throw error;
  }
}

async function requestText(path, options = {}) {
  return consoleApi.requestText(path, options);
}

async function requestBlob(path, options = {}) {
  const headers = {
    Accept: options.accept || "*/*",
    ...(path === "/importable-threads" ? { "X-Rcodex-Import-View": "groups" } : {}),
    ...(options.headers || {}),
  };
  if (state.token) {
    headers.Authorization = `Bearer ${state.token}`;
  }
  const response = await consoleE2eeTransport.fetch(withConsoleBasePath(path, CONSOLE_BASE_PATH), {
    ...options,
    headers,
  });
  if (response.status === 401) {
    showLogin(t("登录已失效，请重新登录。"));
    throw new Error("unauthorized");
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.message || tf("请求失败：HTTP {status}", { status: response.status }));
  }
  return response.blob();
}

async function requestFileResponse(path, options = {}) {
  const headers = { Accept: "application/octet-stream", ...options.headers };
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  const response = await consoleE2eeTransport.fetch(withConsoleBasePath(path, CONSOLE_BASE_PATH), { ...options, headers });
  if (response.status === 401) {
    await response.body?.cancel();
    showLogin(t("登录已失效，请重新登录。"));
    throw new Error("unauthorized");
  }
  return response;
}

async function login(username, password) {
  if (!state.captcha) {
    await refreshCaptcha();
  }
  const payload = await requestJson("/auth/login", {
    method: "POST",
    body: JSON.stringify({
      username,
      password,
      captchaId: state.captcha?.captchaId,
      captchaAnswer: elements.captchaInput.value.trim(),
    }),
  });
  state.token = payload.token || "";
  if (!state.token) {
    throw new Error(t("登录响应缺少 token"));
  }
  setStorageValue(globalThis.localStorage, tokenStorageKey, state.token);
}

async function refreshCaptcha() {
  if (captchaRefreshPromise) {
    return captchaRefreshPromise;
  }

  state.captcha = null;
  elements.captchaRefreshButton.disabled = true;
  elements.captchaRefreshButton.classList.add("is-loading");
  elements.captchaRefreshButton.setAttribute("aria-busy", "true");

  captchaRefreshPromise = (async () => {
    const payload = await requestJson("/auth/captcha", { method: "GET" });
    state.captcha = payload;
    elements.captchaImage.src = `data:image/svg+xml;utf8,${encodeURIComponent(payload.imageSvg || "")}`;
    return payload;
  })();

  try {
    return await captchaRefreshPromise;
  } catch (error) {
    elements.loginError.textContent = error instanceof Error ? error.message : t("验证码加载失败");
    return null;
  } finally {
    captchaRefreshPromise = null;
    elements.captchaRefreshButton.disabled = false;
    elements.captchaRefreshButton.classList.remove("is-loading");
    elements.captchaRefreshButton.removeAttribute("aria-busy");
  }
}

function normalizeConsoleView(view) {
  const legacyViews = {
    overview: "providers",
    usage: "providers",
    models: "providers",
    "api-config": "providers",
    extensions: "providers",
    schedules: "automation",
    notifications: "automation",
    gateway: "system",
    connection: "system",
    systems: "system",
    approvals: "system",
  };
  return legacyViews[view] || view;
}

function renderConsoleFeatureLoadState(expectedView, status, target = "") {
  const scope = target || expectedView;
  if (scope === "memory" && status !== "ready") {
    const content = document.getElementById("memoryContent");
    if (content) content.textContent = t(status === "loading" ? "正在加载…" : "功能加载失败，请重试。");
    return;
  }
  const message = t(status === "loading" ? "正在加载…" : "功能加载失败，请重试。");
  if (scope === "extensions") {
    elements.extensionError.textContent = status === "error" ? message : "";
    if (status === "loading") elements.extensionSummary.textContent = message;
    return;
  }
  if (scope === "schedules" && status !== "ready") {
    const taskList = document.getElementById("scheduleTaskList");
    if (!taskList) return;
    clearNode(taskList);
    taskList.append(el("div", "schedule-empty-row", message));
    return;
  }
  if (scope === "notifications" && status !== "ready") {
    const channelList = document.getElementById("gatewayChannelList");
    const channelSummary = document.getElementById("gatewayChannelSummary");
    if (channelSummary) {
      channelSummary.textContent = t(status === "loading" ? "正在加载" : "加载失败");
    }
    if (!channelList) return;
    clearNode(channelList);
    channelList.append(el("div", "notification-channel-empty", message));
  }
}

async function loadConsoleFeatureView({
  expectedView,
  requestGeneration,
  loader,
  onReady,
  target = "",
}) {
  const scope = target || expectedView;
  const loadingRegion = { memory: "memoryContent", extensions: "extensionList", schedules: "scheduleTaskList", automation: "scheduleTaskList", notifications: "gatewayChannelList", system: "gatewayChannelList" }[scope];
  const finishLoading = consoleLoading.begin(loadingRegion ? [loadingRegion] : []);
  if (!loader.peek()) renderConsoleFeatureLoadState(expectedView, "loading", target);
  try {
    const controller = await loader.load();
    if (
      !controller
      || !state.token
      || state.view !== expectedView
      || requestGeneration !== viewLoadGeneration
    ) {
      return;
    }
    renderConsoleFeatureLoadState(expectedView, "ready", target);
    await onReady(controller);
  } catch {
    finishLoading(true);
    if (
      state.token
      && state.view === expectedView
      && requestGeneration === viewLoadGeneration
    ) {
      renderConsoleFeatureLoadState(expectedView, "error", target);
    }
  } finally {
    finishLoading();
  }
}

function syncProviderTab(requestGeneration) {
  const name = state.view === "providers" ? providerPageTabs.current() : "";
  document.getElementById("view-providers")?.setAttribute("data-provider-tab", name || "config");
  if (name === "usage") {
    if (state.summary) renderUsage(state.summary);
    void loadUsageAnalytics();
  }
  if (name === "capabilities") {
    void modelReasoningController.load();
  }
  if (name === "extensions") {
    void loadConsoleFeatureView({
      expectedView: "providers",
      requestGeneration,
      loader: extensionFeatureLoader,
      target: "extensions",
      onReady: (controller) => {
        controller.syncWorkspaces();
        return controller.load();
      },
    });
  }
}

function syncAutomationTab(requestGeneration) {
  const name = state.view === "automation" ? automationPageTabs.current() : "";
  document.getElementById("view-automation")?.setAttribute("data-automation-tab", name || "tasks");
  if (name === "notifications") {
    scheduleFeatureLoader.peek()?.deactivate?.();
    void loadConsoleFeatureView({
      expectedView: "automation",
      requestGeneration,
      loader: notificationChannelFeatureLoader,
      target: "notifications",
      onReady: (controller) => controller.load(),
    });
    return;
  }
  notificationChannelFeatureLoader.peek()?.deactivate?.();
  if (name === "tasks" || name === "runs") {
    void loadConsoleFeatureView({
      expectedView: "automation",
      requestGeneration,
      loader: scheduleFeatureLoader,
      target: "schedules",
      onReady: (controller) => {
        controller.activate?.(name, { skipLoad: true });
        return controller.load();
      },
    });
  } else {
    scheduleFeatureLoader.peek()?.deactivate?.();
  }
}

function syncSystemTab(requestGeneration) {
  const name = state.view === "system" ? systemPageTabs.current() : "";
  if (name === "connection") {
    void loadConnection();
    void loadRelayAccess();
    void usageReportToggle.load();
    startRelayAccessPolling();
  } else {
    stopConnectionQrCountdown();
    stopRelayAccessPolling();
  }
  approvalDetailsSummary = null;
  if (name === "security" && state.summary) syncApprovalDetails(state.summary);
}

function applyView(view) {
  const normalizedView = normalizeConsoleView(view);
  // 旧入口继续直达对应子面板，普通一级导航保留用户上次查看的分区。
  if (view === "extensions") providerPageTabs.select("extensions", { notify: false });
  else if (view === "usage") providerPageTabs.select("usage", { notify: false });
  else if (view === "notifications") automationPageTabs.select("notifications", { notify: false });
  else if (view === "approvals") systemPageTabs.select("security", { notify: false });
  else if (view === "gateway" || view === "connection") systemPageTabs.select("connection", { notify: false });
  const nextView = elements.viewSections.some((section) => section.id === `view-${normalizedView}` && !section.classList.contains("legacy-section"))
    ? normalizedView
    : "sessions";
  const requestGeneration = ++viewLoadGeneration;
  if (state.view !== nextView) {
    branchNavigationRevision += 1;
    sessionBranchController.navigationChanged();
    captureCreateDraft();
    sessionCreateModelPicker.close(false);
  }
  state.view = nextView;
  syncConsoleRailOrientation();
  if (nextView !== "sessions") workspaceGitController.deactivate();
  setStorageValue(globalThis.sessionStorage, VIEW_KEY, nextView);
  for (const button of elements.tabButtons) {
    const selected = button.dataset.view === nextView;
    button.setAttribute("aria-selected", selected ? "true" : "false");
    button.tabIndex = selected ? 0 : -1;
  }
  for (const section of elements.viewSections) {
    const active = section.id === `view-${nextView}` && !section.classList.contains("legacy-section");
    section.hidden = !active;
    section.setAttribute("aria-hidden", active ? "false" : "true");
  }
  if (nextView === "sessions") {
    void loadSessions({ listOnly: true, skipAutoSelect: true });
  }
  if (nextView === "workspaces") {
    renderWorkspaces(state.summary || {});
  }
  if (nextView === "providers") {
    void loadApiConfig();
  }
  syncProviderTab(requestGeneration);
  syncAutomationTab(requestGeneration);
  syncSystemTab(requestGeneration);
  if (nextView !== "memory") memoryFeatureLoader.peek()?.deactivate?.();
  if (nextView === "memory") {
    void loadConsoleFeatureView({
      expectedView: "memory",
      requestGeneration,
      loader: memoryFeatureLoader,
      onReady: (controller) => controller.load(),
    });
  }
  sessionStageClockController.sync();
  syncWorkspaceGitPanel();
  scheduleConsoleSummaryRefresh();
}

function isCompactSessionViewport() {
  return compactSessionMediaQuery?.matches
    ?? window.matchMedia?.(SESSION_COMPACT_MEDIA_QUERY)?.matches
    ?? false;
}

function syncConsoleRailOrientation() {
  const vertical = state.view === "sessions" && state.themeFamily === "openclaw" && !isCompactSessionViewport();
  document.body.classList.toggle("session-rail-vertical", vertical);
  const trigger = elements.sessionCreateToggle;
  const slot = elements.sessionListToolbar?.querySelector(".session-list-toolbar-actions");
  // 新建会话按钮始终留在会话栏工具区内，避免切换主视图时挤动左侧 Rail 图标位置。
  if (slot && trigger && trigger.parentElement !== slot) slot.prepend(trigger);
}

function syncCompactSessionLayout(matches) {
  const nextCompact = Boolean(matches);
  if (nextCompact === compactSessionViewportActive) {
    return;
  }
  compactSessionViewportActive = nextCompact;
  state.sessionListCompactOpen = false;
  if (state.view === "sessions") {
    renderSessionWorkbench();
  }
}

function handleTabKeydown(event, button) {
  const currentIndex = elements.tabButtons.indexOf(button);
  if (currentIndex < 0) {
    return;
  }

  const keyOffset = {
    ArrowLeft: -1,
    ArrowUp: -1,
    ArrowRight: 1,
    ArrowDown: 1,
  }[event.key];
  let nextIndex = currentIndex;

  if (typeof keyOffset === "number") {
    nextIndex = (currentIndex + keyOffset + elements.tabButtons.length) % elements.tabButtons.length;
  } else if (event.key === "Home") {
    nextIndex = 0;
  } else if (event.key === "End") {
    nextIndex = elements.tabButtons.length - 1;
  } else {
    return;
  }

  event.preventDefault();
  const nextButton = elements.tabButtons[nextIndex];
  nextButton.focus();
  applyView(nextButton.dataset.view || "sessions");
}

// 动效只使用原生 Web Animations API 增强关键过渡；浏览器不支持或用户要求减少动态时，页面保持完整静态可用。
function prefersReducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function canAnimate() {
  return !prefersReducedMotion()
    && typeof Element !== "undefined"
    && typeof Element.prototype.animate === "function";
}

function animateElements(targets, keyframes, options = {}) {
  if (!canAnimate()) {
    return [];
  }
  const list = targets instanceof Element
    ? [targets]
    : Array.from(targets || []).filter((item) => item instanceof HTMLElement);
  const {
    stagger = 0,
    delay = 0,
    transformOrigin,
    ...effectOptions
  } = options;
  const animations = [];
  list.forEach((element, index) => {
    if (transformOrigin) {
      element.style.transformOrigin = transformOrigin;
    }
    const animation = element.animate(keyframes, {
      ...effectOptions,
      delay: delay + stagger * index,
    });
    animations.push(animation);
  });
  return animations;
}

function clearLoginAnimationStyles() {
  const targets = new Set([
    elements.loginForm,
    elements.loginView.querySelector(".login-brand-mark"),
    ...elements.loginView.querySelectorAll("[data-login-animate], .login-signal-pulse, .login-signal-node"),
  ]);
  for (const target of targets) {
    if (!(target instanceof HTMLElement)) {
      continue;
    }
    target.style.removeProperty("opacity");
    target.style.removeProperty("visibility");
    target.style.removeProperty("transform");
  }
}

function stopLoginAnimations() {
  for (const animation of loginIntroAnimations) {
    animation.cancel();
  }
  for (const animation of loginAmbientAnimations) {
    animation.cancel();
  }
  loginIntroAnimations = [];
  loginAmbientAnimations = [];
  clearLoginAnimationStyles();
}

function runLoginAnimation() {
  stopLoginAnimations();
  if (!canAnimate() || document.hidden || !document.body.classList.contains("login-active")) {
    return;
  }

  const introTargets = elements.loginView.querySelectorAll("[data-login-animate]");
  const easeOut = "cubic-bezier(0.22, 1, 0.36, 1)";
  loginIntroAnimations = [
    ...animateElements(
      elements.loginForm,
      [
        { opacity: 0, transform: "translateY(14px)" },
        { opacity: 1, transform: "translateY(0)" },
      ],
      { duration: 320, easing: easeOut, fill: "backwards" },
    ),
    ...animateElements(
      elements.loginView.querySelector(".login-brand-mark"),
      [
        { opacity: 0, transform: "scale(0.92)" },
        { opacity: 1, transform: "scale(1)" },
      ],
      { duration: 280, delay: 40, easing: easeOut, fill: "backwards" },
    ),
    ...animateElements(
      introTargets,
      [
        { opacity: 0, transform: "translateY(8px)" },
        { opacity: 1, transform: "translateY(0)" },
      ],
      { duration: 240, delay: 60, stagger: 30, easing: easeOut, fill: "backwards" },
    ),
  ];

  loginAmbientAnimations = [
    ...animateElements(
      elements.loginView.querySelectorAll(".login-signal-pulse"),
      [
        { opacity: 0, transform: "translateX(-180%)" },
        { opacity: 0.78, transform: "translateX(1600%)" },
      ],
      { duration: 6800, stagger: 1050, easing: "linear", iterations: Infinity },
    ),
    ...animateElements(
      elements.loginView.querySelectorAll(".login-signal-node"),
      [
        { opacity: 0.34, transform: "scale(0.92)" },
        { opacity: 0.82, transform: "scale(1.08)" },
      ],
      {
        duration: 2200,
        stagger: 220,
        easing: "ease-in-out",
        direction: "alternate",
        iterations: Infinity,
      },
    ),
  ];
}

function syncLoginAnimationVisibility() {
  const shouldRun = document.body.classList.contains("login-active") && !document.hidden;
  if (!shouldRun) {
    stopLoginAnimations();
    return;
  }
  if (loginAmbientAnimations.length === 0) {
    runLoginAnimation();
    return;
  }
  for (const animation of loginIntroAnimations) {
    animation.play();
  }
  for (const animation of loginAmbientAnimations) {
    animation.play();
  }
}

function runIntroAnimation() {
  if (!canAnimate()) {
    return;
  }

  const activeSection = elements.viewSections.find((section) => !section.hidden && !section.classList.contains("legacy-section"));
  const activeCards = Array.from(activeSection?.querySelectorAll("[data-animate='card']") || []).slice(0, 12);
  const easeOut = "cubic-bezier(0.22, 1, 0.36, 1)";
  animateElements(
    activeCards,
    [
      { transform: "translateY(8px)" },
      { transform: "translateY(0)" },
    ],
    { duration: 240, stagger: 20, easing: easeOut },
  );

  animateElements(
    activeSection?.querySelectorAll(".trend-bar-fill") || [],
    [
      { transform: "scaleY(0.18)" },
      { transform: "scaleY(1)" },
    ],
    {
      duration: 520,
      delay: 180,
      stagger: 18,
      transformOrigin: "bottom",
      easing: "cubic-bezier(0.16, 1, 0.3, 1)",
    },
  );
}

function runRefreshAnimation() {
  if (!canAnimate()) {
    return;
  }

  const easeOut = "cubic-bezier(0.22, 1, 0.36, 1)";
  animateElements(
    document.querySelectorAll(".hero-token"),
    [
      { transform: "scale(0.985)" },
      { transform: "scale(1)" },
    ],
    { duration: 360, easing: easeOut },
  );
  animateElements(
    document.querySelectorAll(".trend-bar-fill"),
    [
      { transform: "scaleY(0.72)" },
      { transform: "scaleY(1)" },
    ],
    { duration: 420, stagger: 15, transformOrigin: "bottom", easing: easeOut },
  );
  animateElements(
    document.querySelectorAll(".segment.used"),
    [
      { transform: "scaleY(0.72)" },
      { transform: "scaleY(1)" },
    ],
    { duration: 340, stagger: 6, transformOrigin: "bottom", easing: easeOut },
  );
}

function renderGatewayVersion(gateway) {
  const currentVersion = text(gateway?.version);
  const update = gateway?.gatewayUpdate;
  const presentation = gatewayUpdatePresentation({
    manifestUpdate: update,
    runtimeStatus: state.gatewayUpdateStatus,
  });
  const hasAction = Boolean(presentation.action) && !state.gatewayUpdateLoading;
  const hasUpdate = Boolean(presentation.targetVersion);
  const releaseHighlights = presentation.releaseHighlights.length > 0
    ? presentation.releaseHighlights
    : [t("新版本可用")];
  const upgradeDocUrl = presentation.upgradeDocUrl;

  clearNode(elements.gatewayUpdatePopoverList);
  elements.gatewayUpdateNotes.hidden = !hasUpdate;
  if (!hasUpdate) elements.gatewayUpdateNotes.open = false;
  elements.gatewayUpdatePopoverTitle.textContent = hasUpdate
    ? tf("Gateway {version} 更新内容", { version: presentation.targetVersion })
    : "";
  if (hasUpdate) {
    for (const highlight of releaseHighlights) {
      elements.gatewayUpdatePopoverList.append(el("li", "", highlight));
    }
  }
  if (hasUpdate && upgradeDocUrl) {
    elements.gatewayUpdatePopoverLink.href = upgradeDocUrl;
    elements.gatewayUpdatePopoverLink.hidden = false;
  } else {
    elements.gatewayUpdatePopoverLink.removeAttribute("href");
    elements.gatewayUpdatePopoverLink.hidden = true;
  }
  // 两个入口共享请求锁与更新阶段，刷新期间不能重新启用另一处按钮。
  for (const button of [elements.gatewayVersion, elements.systemGatewayVersion]) {
    button.replaceChildren(el("span", "gateway-version-current", `Gateway ${currentVersion}`));
    button.classList.toggle("is-update", hasUpdate);
    button.classList.toggle("is-busy", presentation.busy || state.gatewayUpdateLoading);
    button.disabled = !hasAction;
    button.dataset.action = presentation.action;
    if (hasUpdate) {
      button.append(el("span", "gateway-version-update", `${presentation.targetVersion} · ${presentation.actionLabel}`));
      button.setAttribute("aria-label", tf("Gateway 当前版本 {currentVersion}，目标版本 {targetVersion}，{action}", {
        currentVersion,
        targetVersion: presentation.targetVersion,
        action: presentation.actionLabel,
      }));
      button.title = presentation.errorMessage || presentation.actionLabel;
    } else {
      button.setAttribute("aria-label", tf("Gateway 当前版本 {version}", { version: currentVersion }));
      button.title = `Gateway ${currentVersion}`;
    }
  }
}

function stopGatewayUpdatePolling() {
  window.clearTimeout(state.gatewayUpdatePollTimer);
  state.gatewayUpdatePollTimer = 0;
}

function scheduleGatewayUpdatePolling() {
  stopGatewayUpdatePolling();
  if (!shouldPollGatewayUpdate(state.gatewayUpdateStatus)) {
    return;
  }
  state.gatewayUpdatePollTimer = window.setTimeout(() => {
    state.gatewayUpdatePollTimer = 0;
    void refreshGatewayUpdateStatus();
  }, GATEWAY_UPDATE_POLL_INTERVAL_MS);
}

async function refreshGatewayUpdateStatus() {
  if (!state.token) {
    return;
  }
  try {
    const result = await requestJson("/console-api/gateway-update");
    state.gatewayUpdateStatus = result.status || null;
    renderGatewayVersion(state.summary?.gateway);
  } catch (error) {
    if (!(error instanceof Error && error.message === "unauthorized")) {
      console.warn("[Console] Gateway 更新状态读取失败");
    }
  } finally {
    scheduleGatewayUpdatePolling();
  }
}

async function runGatewayUpdateAction(action) {
  if (!action || state.gatewayUpdateLoading) {
    return;
  }
  state.gatewayUpdateLoading = true;
  renderGatewayVersion(state.summary?.gateway);
  try {
    const endpoint = action === "restart"
      ? "/console-api/gateway-update/restart"
      : "/console-api/gateway-update/download";
    const result = await requestJson(endpoint, { method: "POST" });
    state.gatewayUpdateStatus = result.status || null;
    renderGatewayVersion(state.summary?.gateway);
    scheduleGatewayUpdatePolling();
  } catch (error) {
    const message = error instanceof Error ? error.message : t("Gateway 更新失败");
    showSessionNotice(message, "risk");
    await refreshGatewayUpdateStatus();
  } finally {
    state.gatewayUpdateLoading = false;
    renderGatewayVersion(state.summary?.gateway);
  }
}

// 仪表盘概览已拆分到 console-dashboard-overview.js
// Provider 管理已拆分到 console-api-provider.js

function approvalWorkspaceTitle(item) {
  return item.workspaceName || workspaceTail(item.workspacePath) || t("未设置工作区");
}

function approvalTypeLabel(requestMethod) {
  const method = String(requestMethod || "").toLowerCase();
  if (method.includes("commandexecution") || method.includes("bash") || method.includes("exec") || method.includes("command")) {
    return t("命令执行");
  }
  if (method.includes("filechange") || method.includes("write") || method.includes("edit") || method.includes("patch")) {
    return t("文件修改");
  }
  if (method.includes("network") || method.includes("http") || method.includes("fetch")) {
    return t("网络访问");
  }
  if (method.includes("mcp") || method.includes("tool")) {
    return t("扩展调用");
  }
  return t("通用授权");
}

function renderApprovalItem(item, type) {
  const row = el("article", `approval-row ${item.riskLevel || ""}`.trim());
  const main = el("div", "approval-row-main");
  const pending = type === "pending";
  const permission = approvalTypeLabel(item.requestMethod);
  // 已授权的是工作区内的请求类型，历史命令仅作示例，不代表授权边界。
  const primaryText = pending
    ? item.summary || item.command || t("待处理授权")
    : permission;
  const primary = el("p", "approval-row-title", primaryText);
  primary.title = primaryText;
  main.append(primary);

  const secondaryText = pending ? item.command : item.commandPreview;
  if (secondaryText && secondaryText !== primaryText) {
    const secondary = el("code", "approval-row-command", secondaryText);
    secondary.title = secondaryText;
    main.append(secondary);
  }

  const meta = el("div", "approval-row-meta");
  if (pending) meta.append(el("div", "approval-row-type", permission));
  meta.append(tag(item.riskLabel || t("常规"), item.riskLevel));
  if (pending) meta.append(el("span", "approval-row-source", item.title || t("未命名会话")));
  const time = el("time", "approval-row-time", formatDateTime(item.createdAt));
  if (item.createdAt) {
    time.dateTime = item.createdAt;
  }
  meta.append(time);
  const scope = el("div", "approval-row-scope");
  scope.append(el("strong", "approval-group-title", approvalWorkspaceTitle(item)));
  if (item.workspacePath) scope.append(el("span", "approval-group-path", item.workspacePath));
  row.append(main, scope, meta);
  return row;
}

function renderApprovalList(container, items, type) {
  if (!items.length) {
    const empty = emptyState(t(type === "pending" ? "暂无待处理授权" : "暂无自动授权规则"));
    empty.classList.add("approval-empty-row");
    container.replaceChildren(empty);
    return;
  }

  // 先按创建时间排整份清单，避免同项目的旧授权挤到其他项目的新请求前面。
  const ordered = items.map((item) => ({ item, at: Date.parse(item.createdAt) || 0 }))
    .sort((a, b) => b.at - a.at);
  const rows = document.createDocumentFragment();
  for (const { item } of ordered) rows.append(renderApprovalItem(item, type));
  container.replaceChildren(rows);
}

function syncApprovalDetails(summary) {
  if (Array.isArray(summary.approvals?.pending)) {
    renderApprovals(summary);
    return;
  }
  const pending = Number(summary.approvals?.pendingCount || 0);
  elements.approvalSecurityPendingCount.textContent = formatNumber(pending);
  elements.approvalSecurityPendingCount.parentElement.classList.toggle("attention", pending > 0);
  if (state.view !== "system" || systemPageTabs.current() !== "security") return;
  if (approvalDetailsSummary === summary) {
    if (approvalDetails) renderApprovals({ approvals: approvalDetails });
    return;
  }
  approvalDetailsSummary = summary;
  approvalDetails = null;
  const generation = viewLoadGeneration;
  // 离开安全页或收到新快照后，旧响应不能覆盖新的待处理清单。
  void requestJson("/console-api/approvals").then((approvals) => {
    if (generation !== viewLoadGeneration || approvalDetailsSummary !== summary) return;
    approvalDetails = approvals;
    renderApprovals({ approvals });
  }).catch(() => {
    if (generation === viewLoadGeneration && approvalDetailsSummary === summary) approvalDetailsSummary = null;
  });
}

function renderApprovals(summary) {
  const approvals = summary.approvals || { pending: [], rules: [], riskCount: 0 };
  const pending = approvals.pending || [];
  const rules = approvals.rules || [];
  const workspaces = new Set(
    [...pending, ...rules]
      .map((item) => item.workspacePath || "")
      .filter(Boolean),
  );

  elements.approvalPendingCount.textContent = formatNumber(pending.length);
  // 标题计数在授权区折叠时依然可见。
  elements.approvalSecurityPendingCount.textContent = formatNumber(pending.length);
  elements.approvalSecurityPendingCount.parentElement.classList.toggle("attention", pending.length > 0);
  elements.approvalRuleCount.textContent = formatNumber(rules.length);
  elements.approvalRiskCount.textContent = formatNumber(approvals.riskCount);
  elements.approvalWorkspaceCount.textContent = formatNumber(workspaces.size);
  elements.approvalPendingSectionCount.textContent = formatNumber(pending.length);
  elements.approvalRuleSectionCount.textContent = formatNumber(rules.length);
  renderApprovalList(elements.approvalPendingList, pending, "pending");
  renderApprovalList(elements.approvalRulesList, rules, "rule");
}

// Health/diagnostics 已拆分到 console-health.js
// 连接页已拆分到 console-connection-page.js
function isActiveSession(session) {
  return session?.status === "running" || session?.status === "starting" || session?.status === "waiting-approval";
}

function canContinueSession(session) {
  if (!session) {
    return false;
  }
  return session.canResume !== false && !["running", "starting", "waiting-approval"].includes(session.status);
}

function selectedSession() {
  return state.sessions.find((session) => session.id === state.selectedSessionId) || null;
}

const SESSION_TAB_STATE_FIELDS = [
  ["sessionEvents", "events"],
  ["sessionHasMoreOlderEvents", "hasMoreOlderEvents"],
  ["sessionNextBefore", "nextBefore"],
  ["sessionLoadingOlderEvents", "loadingOlderEvents"],
  ["sessionOlderEventsError", "olderEventsError"],
  ["sessionTrimmedLatestEvents", "trimmedLatestEvents"],
  ["sessionHistoryMode", "historyMode"],
  ["sessionPlanSnapshot", "planSnapshot"],
  ["sessionPlanCollapsed", "planCollapsed"],
  ["sessionSubagentSnapshot", "subagentSnapshot"],
  ["sessionAgentCollapsed", "agentCollapsed"],
  ["sessionSummary", "summary"],
  ["sessionOverview", "overview"],
  ["sessionChanges", "changes"],
  ["sessionApprovals", "approvals"],
  ["sessionInputRequests", "inputRequests"],
  ["sessionMessageFilter", "messageFilter"],
  ["sessionMessageSearch", "messageSearch"],
  ["sessionMessageSearchOpen", "messageSearchOpen"],
  ["sessionMessageSearchCurrentKey", "messageSearchCurrentKey"],
  ["expandedSessionEventIds", "expandedEventIds"],
  ["collapsedSessionEventIds", "collapsedEventIds"],
  ["expandedSessionStageIds", "expandedStageIds"],
  ["collapsedSessionStageIds", "collapsedStageIds"],
  ["sessionFileTree", "fileTree"],
  ["sessionFileSearch", "fileSearch"],
  ["sessionFileSearchResults", "fileSearchResults"],
  ["sessionFileSearchLoading", "fileSearchLoading"],
  ["sessionFileSearchError", "fileSearchError"],
  ["sessionFileLineWrapping", "fileLineWrapping"],
  ["sessionFileDownloadLoading", "fileDownloadLoading"],
  ["sessionFileDownloadProgress", "fileDownloadProgress"],
  ["sessionFileLoading", "fileLoading"],
  ["sessionFileError", "fileError"],
  ["sessionFileRequestId", "fileRequestId"],
  ["sessionFilePreview", "filePreview"],
  ["sessionFilePreviewLoading", "filePreviewLoading"],
  ["sessionFilePreviewError", "filePreviewError"],
  ["sessionFilePreviewRequestId", "filePreviewRequestId"],
  ["sessionFilePreviewUrl", "filePreviewUrl"],
  ["sessionPendingAttachments", "pendingAttachments"],
  ["sessionImageFeedback", "imageFeedback"],
  ["sessionPendingWorkspaceFileRefs", "pendingWorkspaceFileRefs"],
  ["sessionTokenUsage", "tokenUsage"],
  ["sessionSidePanel", "sidePanel"],
  ["sessionDiffDialog", "diffDialog"],
  ["sessionChangesWorkbench", "changesWorkbench"],
];

const SESSION_TAB_REFRESH_STATE_FIELDS = [
  ["sessionEvents", "events"],
  ["sessionHasMoreOlderEvents", "hasMoreOlderEvents"],
  ["sessionNextBefore", "nextBefore"],
  ["sessionLoadingOlderEvents", "loadingOlderEvents"],
  ["sessionOlderEventsError", "olderEventsError"],
  ["sessionTrimmedLatestEvents", "trimmedLatestEvents"],
  ["sessionHistoryMode", "historyMode"],
  ["sessionPlanSnapshot", "planSnapshot"],
  ["sessionSubagentSnapshot", "subagentSnapshot"],
  ["sessionSummary", "summary"],
  ["sessionOverview", "overview"],
  ["sessionChanges", "changes"],
  ["sessionApprovals", "approvals"],
  ["sessionInputRequests", "inputRequests"],
  ["sessionTokenUsage", "tokenUsage"],
];

function activeSessionTab() {
  return state.sessionTabs.byId.get(state.sessionTabs.activeId) || null;
}

function renderSessionInitialRestoreState() {
  if (!activeSessionTab()) {
    state.sessionInitialRestorePending = false;
  }
  const pending = shouldMaskInitialSessionRestore(
    state.sessionTabs,
    state.sessionInitialRestorePending,
  );
  elements.sessionWorkbench?.classList.toggle("is-restoring-session", pending);
  elements.sessionWorkbench?.setAttribute("aria-busy", pending ? "true" : "false");
  elements.sessionRestoreLoading?.classList.toggle("hidden", !pending);
  elements.sessionRestoreLoading?.setAttribute("aria-hidden", pending ? "false" : "true");
}

function nextAnimationFrame() {
  if (document.hidden || typeof window.requestAnimationFrame !== "function") {
    return Promise.resolve();
  }
  return new Promise((resolve) => window.requestAnimationFrame(() => resolve()));
}

async function settleSessionInitialRestore(sessionId, tab) {
  if (!state.sessionInitialRestorePending) {
    renderSessionInitialRestoreState();
    return;
  }
  if (state.sessionTabs.activeId !== sessionId) {
    const activeTab = activeSessionTab();
    if (!activeTab || activeTab.loaded) {
      state.sessionInitialRestorePending = false;
    }
    renderSessionInitialRestoreState();
    return;
  }
  await nextAnimationFrame();
  if (state.sessionTabs.activeId === sessionId && tab.loaded) {
    // 首次刷新不可交互，展示前再次贴齐最新消息，避免浏览器延迟提交滚动位置。
    scrollSessionMessagesToBottom();
  }
  await nextAnimationFrame();
  if (state.sessionTabs.activeId === sessionId) {
    state.sessionInitialRestorePending = false;
  }
  renderSessionInitialRestoreState();
}

function sessionTabFor(sessionId) {
  return state.sessionTabs.byId.get(sessionId) || null;
}

function captureActiveSessionTab() {
  const tab = activeSessionTab();
  if (isCreateDraftTab(tab)) { captureCreateDraft(); return; }
  if (!tab || tab.id !== state.selectedSessionId) {
    return;
  }
  for (const [stateKey, tabKey] of SESSION_TAB_STATE_FIELDS) {
    tab[tabKey] = state[stateKey];
  }
  const session = selectedSession();
  if (session) {
    tab.session = reconcileConsoleSessionSnapshot(tab.session, session);
  }
  tab.draft = elements.sessionPromptInput?.value || "";
  tab.scrollTop = elements.sessionMessages?.scrollTop || 0;
  tab.scrollHeight = elements.sessionMessages?.scrollHeight || 0;
  sessionMessageScrollController.rememberTab();
}

function projectSessionTabState(tab) {
  for (const [stateKey, tabKey] of SESSION_TAB_STATE_FIELDS) {
    state[stateKey] = tab[tabKey];
  }
}

function projectSessionTabRefreshState(tab) {
  for (const [stateKey, tabKey] of SESSION_TAB_REFRESH_STATE_FIELDS) {
    state[stateKey] = tab[tabKey];
  }
}

function restoreSessionTab(tab) {
  if (state.selectedSessionId !== (tab?.id || "")) {
    branchNavigationRevision += 1;
    sessionBranchController.navigationChanged();
  }
  closeSessionContextMenu();
  sessionRuntimeConfigController.close({ render: false });
  sessionPermissionController.close();
  if (state.sessionMessageSearchRenderFrame) {
    window.cancelAnimationFrame(state.sessionMessageSearchRenderFrame);
    state.sessionMessageSearchRenderFrame = 0;
  }
  state.sessionMessageFilterMenuOpen = false;
  state.sessionMessageSearchResultKeys = [];
  const sessionChanged = Boolean(state.selectedSessionId && state.selectedSessionId !== tab?.id);
  if (sessionChanged) {
    disposeInlineVisualizations();
    generatedImageController.disposeSession(state.selectedSessionId);
    imagePreview.close();
    imageFeedback.close();
    disposeSessionFileRequests();
  }
  state.sessionTabs.activeId = tab?.id || "";
  state.sessionCreateOpen = isCreateDraftTab(tab);
  state.selectedSessionId = state.sessionCreateOpen ? "" : (tab?.id || "");
  workspacePickerController.close(false);
  sessionCreateModelPicker.close(false);
  if (state.sessionCreateOpen) {
    state.sessionInitialRestorePending = false;
    state.sessionSidePanel = null;
    state.sessionListCompactOpen = false;
    tab.lastActiveAt = Date.now();
    return;
  }
  sessionMessageScrollController.activateTab();
  if (!tab) {
    return;
  }
  tab.lastActiveAt = Date.now();
  tab.unreadCount = 0;
  projectSessionTabState(tab);
  if (isCompactSessionViewport()) {
    state.sessionListCompactOpen = false;
  }
  if (sessionChanged) {
    resetSessionFilePane();
  }
  if (elements.sessionPromptInput) {
    elements.sessionPromptInput.value = tab.draft || "";
  }
  if (elements.sessionMessageSearchInput) {
    elements.sessionMessageSearchInput.value = tab.messageSearch || "";
  }
}

function persistSessionTabs() {
  saveSessionTabPreference(globalThis.sessionStorage, state.sessionTabs);
}

function sessionTabViews() {
  const views = [];
  for (const sessionId of state.sessionTabs.order) {
    const tab = sessionTabFor(sessionId);
    if (!tab) {
      continue;
    }
    if (isCreateDraftTab(tab)) {
      views.push({ id: tab.id, active: tab.id === state.sessionTabs.activeId,
        // 草稿没有运行状态；提交中借用启动态显示进度，否则不渲染状态图标。
        title: t("新建会话"), status: state.sessionCreateLoading ? "starting" : "completed",
        unreadCount: 0, submitting: state.sessionCreateLoading });
      continue;
    }
    const incomingSession = state.sessions.find((item) => item.id === sessionId)
      || tab.session
      || { id: sessionId };
    tab.session = reconcileConsoleSessionSnapshot(tab.session, incomingSession);
    const session = tab.session || incomingSession;
    views.push({
      id: sessionId,
      active: sessionId === state.sessionTabs.activeId,
      title: sessionDisplayTitle(session),
      status: session.status,
      unreadCount: tab.unreadCount,
    });
  }
  return views;
}

function createSessionTabNode() {
  const wrapper = el("div", "session-tab");
  const activate = el("button", "session-tab-main");
  activate.type = "button";
  activate.setAttribute("role", "tab");
  const statusSlot = el("span", "session-tab-status-slot hidden");
  statusSlot.setAttribute("aria-hidden", "true");
  const label = el("span", "session-tab-label");
  const unread = el("span", "session-tab-unread hidden");
  const close = el("button", "session-tab-close");
  close.type = "button";
  close.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18"></path><path d="m6 6 12 12"></path></svg>';
  activate.append(statusSlot, label, unread);
  wrapper.append(activate, close);
  wrapper.rcodexSessionTabParts = { activate, statusSlot, label, unread, close };
  return wrapper;
}

function updateSessionTabNode(wrapper, view) {
  const parts = wrapper.rcodexSessionTabParts;
  if (!parts) return;
  wrapper.classList.toggle("active", view.active);
  parts.activate.setAttribute("aria-selected", view.active ? "true" : "false");
  parts.activate.dataset.sessionTabId = view.id;
  parts.activate.title = view.title;
  if (parts.label.textContent !== view.title) {
    parts.label.textContent = view.title;
  }

  const unreadCount = Math.max(0, Number(view.unreadCount || 0));
  parts.unread.textContent = unreadCount > 99 ? "99+" : String(unreadCount);
  parts.unread.classList.toggle("hidden", unreadCount === 0);
  parts.close.disabled = Boolean(view.submitting);
  parts.close.dataset.sessionTabClose = view.id;
  parts.close.setAttribute("aria-label", tf("关闭 {name}", { name: view.title }));

  const statusSignature = `${view.id}:${String(view.status || "")}`;
  if (parts.statusSlot.dataset.statusSignature !== statusSignature) {
    parts.statusSlot.dataset.statusSignature = statusSignature;
    clearNode(parts.statusSlot);
    const statusIndicator = renderSessionPixelStatus(
      document,
      view.status,
      view.id,
      "session-tab-pixel-status",
    );
    if (statusIndicator) {
      parts.statusSlot.append(statusIndicator);
    }
    parts.statusSlot.classList.toggle("hidden", !statusIndicator);
    parts.activate.classList.toggle("has-session-pixel-status", Boolean(statusIndicator));
  }
}

function renderSessionTabViews(views) {
  if (!elements.sessionTabs) return;
  elements.sessionTabs.classList.toggle("hidden", views.length === 0);
  reconcileSessionTabStrip({
    container: elements.sessionTabs,
    views,
    createNode: createSessionTabNode,
    updateNode: updateSessionTabNode,
  });
}

const sessionTabRenderScheduler = createSessionTabRenderScheduler({
  requestFrame: (callback) => window.requestAnimationFrame(callback),
  cancelFrame: (frameId) => window.cancelAnimationFrame(frameId),
  readViews: sessionTabViews,
  render: renderSessionTabViews,
});

function scheduleSessionTabsRender() {
  if (!elements.sessionTabs) return;
  sessionTabRenderScheduler.schedule();
}

function renderSessionTabsNow() {
  if (!elements.sessionTabs) return;
  sessionTabRenderScheduler.renderNow();
}

function resetSessionPlanState() {
  state.sessionPlanSnapshot = null;
  state.sessionPlanCollapsed = true;
  if (elements.sessionPlanPanel) {
    elements.sessionPlanPanel.rcodexPlanSnapshot = null;
    elements.sessionPlanPanel.rcodexPlanCollapsed = null;
    elements.sessionPlanPanel.rcodexPlanHidden = null;
  }
}

function resetSessionAgentState() {
  state.sessionSubagentSnapshot = null;
  state.sessionAgentCollapsed = true;
}

function toggleWorkspaceGroup(group) {
  if (!group) {
    return;
  }
  const key = group.key || workspaceGroupPreferenceKey(group.workspacePath);
  const nextCollapsed = !isWorkspaceGroupCollapsed(group);
  saveSessionGroupCollapsedState(key, nextCollapsed);
}

function saveSessionGroupCollapsedState(key, nextCollapsed) {
  if (nextCollapsed) {
    state.expandedSessionGroups.delete(key);
    state.collapsedSessionGroups.add(key);
  } else {
    state.collapsedSessionGroups.delete(key);
    state.expandedSessionGroups.add(key);
  }
  saveSessionGroupPreferenceSet(globalThis.localStorage, SESSION_GROUP_EXPANDED_KEY, state.expandedSessionGroups);
  saveSessionGroupPreferenceSet(globalThis.localStorage, SESSION_GROUP_COLLAPSED_KEY, state.collapsedSessionGroups);
  renderSessionList();
}

// Markdown 渲染已拆分到 console-markdown.js
function defaultCreateWorkspace() {
  const selected = selectedSession();
  if (selected?.workspacePath) {
    return selected.workspacePath;
  }
  return state.summary?.workspaces?.[0]?.id || "";
}

function currentAssistantSessionCapability() {
  return assistantSessionCapability(state.protocolCapabilities);
}

function setSessionCreateType(value) {
  if (state.sessionCreateLoading) {
    return;
  }
  const sessionType = normalizeSessionType(value);
  const capability = currentAssistantSessionCapability();
  if (sessionType === "assistant" && !capability.supported) {
    elements.sessionCreateError.textContent = state.protocolCapabilitiesLoaded
      ? t(assistantSessionCapabilityMessage(capability))
      : t("正在确认日常助手能力，请稍后再试。");
    return;
  }
  state.sessionCreateType = sessionType;
  setStorageValue(globalThis.localStorage, SESSION_CREATE_TYPE_KEY, sessionType);
  elements.sessionCreateError.textContent = "";
  renderSessionCreatePanel();
  void sessionAgentPresetController.sync();
}

function renderSessionCreatePanel() {
  const draft = state.sessionTabs.byId.get(CREATE_DRAFT_TAB_ID)?.createDraft;
  const previousFields = draft ? captureCreateDraftFields() : null;
  const assistant = state.sessionCreateType === "assistant";
  const capability = currentAssistantSessionCapability();
  const sessionCreateTypeButtons = [
    elements.sessionCreateTypeDevelopment,
    elements.sessionCreateTypeAssistant,
  ].filter(Boolean);
  elements.sessionCreateDialog?.classList.toggle("hidden", !state.sessionCreateOpen);
  elements.sessionCreateDialog?.setAttribute("aria-hidden", state.sessionCreateOpen ? "false" : "true");
  elements.sessionCreateToggle?.setAttribute("aria-expanded", state.sessionCreateOpen ? "true" : "false");
  for (const button of sessionCreateTypeButtons) {
    const buttonType = normalizeSessionType(button.dataset.sessionType);
    const unsupportedAssistant = buttonType === "assistant" && !capability.supported;
    button.disabled = state.sessionCreateLoading || unsupportedAssistant;
    button.setAttribute("aria-checked", buttonType === state.sessionCreateType ? "true" : "false");
    button.setAttribute("aria-disabled", button.disabled ? "true" : "false");
    button.title = unsupportedAssistant
      ? state.protocolCapabilitiesLoaded
        ? t(assistantSessionCapabilityMessage(capability))
        : t("正在确认日常助手能力")
      : "";
  }
  if (elements.sessionCreateSubmit) {
    elements.sessionCreateSubmit.disabled = state.sessionCreateLoading
      || sessionAgentPresetController.isLoading()
      || (Array.isArray(state.summary?.models?.providers) && !selectedSessionCreateProvider());
    document.getElementById("sessionCreateSubmitLabel").textContent = t(state.sessionCreateLoading ? "创建中" : "发送");
  }
  elements.sessionCreateWorkspaceField?.classList.toggle("hidden", assistant);
  elements.sessionCreateProviderField?.classList.remove("hidden");
  elements.sessionCreateWorkspace.required = !assistant;
  elements.sessionCreateWorkspace.disabled = assistant || state.sessionCreateLoading;
  elements.sessionWorkspacePickerOpen.disabled = assistant || state.sessionCreateLoading;
  elements.sessionCreateProvider.disabled = state.sessionCreateLoading;
  elements.sessionCreateModel.disabled = state.sessionCreateLoading;
  elements.sessionCreateReasoning.disabled = state.sessionCreateLoading;
  elements.sessionCreateSpeed.disabled = state.sessionCreateLoading;
  elements.sessionCreatePermission.disabled = state.sessionCreateLoading;
  // 提交中保持可读但不可改，避免请求快照与界面显示不一致。
  elements.sessionCreatePrompt.readOnly = state.sessionCreateLoading;
  elements.sessionCreatePrompt.disabled = false;
  elements.sessionCreatePrompt.placeholder = t(assistant
    ? "输入你想了解的内容"
    : "描述要执行的任务");
  renderSessionCreateProviderOptions();
  sessionAgentPresetController.render();
  renderSessionCreatePermissionOptions();
  renderSessionCreateModelOptions();
  renderSessionCreateReasoningOptions();
  renderSessionCreateSpeedOptions();
  renderCreateModelPicker();
  sessionCreateControls.render();
  workspacePickerController.render();
  workspaceSuggestionsController.render();
  if (draft) reconcileCreateDraftDefaults(draft, previousFields, captureCreateDraftFields());
}

function captureCreateDraftFields() {
  return {
    prompt: elements.sessionCreatePrompt.value,
    workspacePath: elements.sessionCreateWorkspace.value,
    sessionType: state.sessionCreateType,
    provider: elements.sessionCreateProvider.value,
    model: elements.sessionCreateModel.value,
    permission: elements.sessionCreatePermission.value,
    reasoning: elements.sessionCreateReasoning.value,
    speed: elements.sessionCreateSpeed.value,
    agentPreset: elements.sessionCreateAgentPreset.value,
  };
}

function captureCreateDraft() {
  const tab = state.sessionTabs.byId.get(CREATE_DRAFT_TAB_ID);
  if (tab?.createDraft && !tab.createDraft.submissionToken) {
    updateCreateDraft(tab.createDraft, captureCreateDraftFields());
  }
  return tab;
}

function openSessionCreatePanel(workspacePath = "") {
  const defaultWorkspace = workspacePath || defaultCreateWorkspace();
  captureActiveSessionTab();
  const opened = openCreateDraftTab(state.sessionTabs);
  if (!opened.ok) {
    return;
  }
  if (opened.evictedTab) disposeSessionTab(opened.evictedTab);
  if (opened.created) {
    // 表单 DOM 只有一份，新草稿必须显式清空上一份草稿留下的正文和参数。
    resetSessionCreationRuntime(elements);
    elements.sessionCreatePrompt.value = "";
    elements.sessionCreatePermission.value = "";
    elements.sessionCreateAgentPreset.value = "";
    elements.sessionCreateWorkspace.value = defaultWorkspace;
    if (workspacePath) state.sessionCreateType = "development";
    elements.sessionCreateError.textContent = "";
    sessionAgentPresetController.reset();
  } else if (workspacePath && workspacePath !== elements.sessionCreateWorkspace.value) {
    showSessionNotice(t("已保留现有草稿；可在工作区输入框中切换项目。"));
  }
  restoreSessionTab(opened.tab);
  state.sessionImportOpen = false;
  if (state.view !== "sessions") applyView("sessions");
  renderSessionWorkbench();
  if (opened.created) opened.tab.createDraft = createSessionCreateDraft(captureCreateDraftFields());
  persistSessionTabs();
  void sessionAgentPresetController.sync();
  requestAnimationFrame(() => {
    if (state.view !== "sessions" || !state.sessionCreateOpen
      || elements.sessionCreateDialog?.contains(document.activeElement)) return;
    elements.sessionCreatePrompt?.focus({ preventScroll: true });
  });
}

async function closeSessionCreatePanel(restoreFocus = true) {
  const tab = captureCreateDraft();
  if (!tab || state.sessionCreateLoading) return;
  if (isCreateDraftDirty(tab.createDraft)) {
    const accepted = await confirmDialogController.confirmAction({
      title: t("放弃新会话草稿？"),
      message: t("尚未发送的内容和设置将被丢弃。"),
      confirmLabel: t("放弃草稿"), tone: "danger",
    });
    if (!accepted || state.sessionTabs.byId.get(tab.id) !== tab || state.sessionCreateLoading) return;
  }
  workspacePickerController.close(false);
  sessionCreateModelPicker.close(false);
  sessionAgentPresetController.reset();
  resetSessionCreationRuntime(elements);
  elements.sessionCreatePrompt.value = "";
  elements.sessionCreateError.textContent = "";
  // 最后一个草稿关闭后会创建新的空白页；先清理旧 DOM，避免再清掉新页的默认配置。
  closeConsoleSessionTab(tab.id, { discardDraft: true });
  renderSessionCreatePanel();
  if (restoreFocus && !isCreateDraftTab(activeSessionTab())) {
    requestAnimationFrame(() => elements.sessionCreateToggle?.focus({ preventScroll: true }));
  }
}

function providerLabel(provider) {
  switch (provider) {
    case "claude-code":
      return "Claude Code";
    case "deepseek-harness":
      return "DeepSeek Harness";
    case "pi-agent":
      return "PI Agent";
    case "antigravity":
      return "Antigravity CLI";
    case "deveco-code":
      return "DevEco Code";
    case "codex":
      return "Codex";
    default:
      return "AI";
  }
}

function createWorkspacePathLabel(className, path, fallback = "未设置工作区路径") {
  const normalized = path ? importableWorkspacePathDisplay(path) : "";
  const fullPath = normalized || t(fallback);
  const label = el("span", `${className} workspace-path-leading-ellipsis`);
  label.title = fullPath;
  label.setAttribute("aria-label", fullPath);
  const content = document.createElement("bdi");
  content.dir = "ltr";
  content.textContent = fullPath;
  label.append(content);
  return label;
}

// 导入面板已拆分到 console-import-panel.js
async function createSession(event) {
  event.preventDefault();
  if (state.sessionCreateLoading || sessionAgentPresetController.isLoading()) {
    if (sessionAgentPresetController.isLoading()) {
      elements.sessionCreateError.textContent = t("正在加载 Agent 模式，请稍后再试。");
    }
    return;
  }
  const draftTab = captureCreateDraft();
  if (!draftTab || !state.token || !state.sessionCreateOpen) return;
  const assistant = state.sessionCreateType === "assistant";
  const workspacePath = elements.sessionCreateWorkspace.value.trim();
  const prompt = elements.sessionCreatePrompt.value;
  // 校验只判断是否为空；正文中的缩进、空行和首尾空白都属于用户输入。
  if (!prompt.trim() || (!assistant && !workspacePath)) {
    elements.sessionCreateError.textContent = assistant
      ? t("请输入你想了解的内容。")
      : t("请填写工作区和需求内容。");
    return;
  }
  const capability = currentAssistantSessionCapability();
  if (assistant && !capability.supported) {
    elements.sessionCreateError.textContent = t(assistantSessionCapabilityMessage(capability));
    return;
  }
  const selectedProvider = selectedSessionCreateProvider();
  if (Array.isArray(state.summary?.models?.providers) && !selectedProvider) {
    elements.sessionCreateError.textContent = t("原 Provider 不可用，请重新选择。");
    return;
  }
  if (!elements.sessionCreateModel.value && selectedProvider?.defaultModelSource === "unconfigured") {
    elements.sessionCreateError.textContent = t("请先设置默认模型或选择本次模型");
    return;
  }
  const payload = buildSessionCreatePayload({
    sessionType: state.sessionCreateType,
    workspacePath,
    prompt,
    provider: selectedProvider?.provider || elements.sessionCreateProvider.value || "codex",
    providerConfigId: selectedProvider?.providerConfigId,
    agentPreset: sessionAgentPresetController.value(),
    permissionMode: elements.sessionCreatePermission.value,
    model: elements.sessionCreateModel.value,
    reasoningEffort: elements.sessionCreateReasoning.value,
    serviceTier: elements.sessionCreateSpeed.value,
  });

  const submission = beginCreateDraftSubmission(draftTab.createDraft);
  if (!submission) return;
  const loginToken = state.token;
  const isCurrent = () => state.token === loginToken
    && state.sessionTabs.byId.get(draftTab.id) === draftTab
    && isCurrentCreateDraftSubmission(draftTab.createDraft, submission);
  state.sessionCreateLoading = true;
  elements.sessionCreateError.textContent = "";
  renderSessionCreatePanel();
  renderSessionTabsNow();
  try {
    const result = await requestJson("/sessions", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    if (!isCurrent()) return;
    const session = result.session;
    if (!session?.id) throw new Error(t("创建结果缺少会话 ID"));
    const wasActive = activeSessionTab() === draftTab;
    const replaced = replaceCreateDraftTab(state.sessionTabs, draftTab, session);
    if (!replaced.ok) return;
    finishCreateDraftSubmission(draftTab.createDraft, submission);
    state.sessionCreateLoading = false;
    state.sessionCreateOpen = false;
    // 取得真实 ID 即完成转化，详情失败不能重新创建；后台成功也不抢当前标签。
    upsertConsoleSession(session);
    elements.sessionCreatePrompt.value = "";
    if (wasActive) restoreSessionTab(replaced.tab);
    persistSessionTabs();
    renderSessionList();
    renderSessionWorkbench();
    if (wasActive) void loadSelectedSession();
  } catch (error) {
    if (!isCurrent()) return;
    elements.sessionCreateError.textContent = error instanceof Error ? error.message : t("创建会话失败");
    if (error instanceof TypeError || error?.name === "AbortError") {
      elements.sessionCreateError.textContent += ` ${t("创建结果未确认，重试可能创建重复会话。")}`;
    }
  } finally {
    if (isCurrent()) {
      finishCreateDraftSubmission(draftTab.createDraft, submission);
      state.sessionCreateLoading = false;
      renderSessionCreatePanel();
      renderSessionTabsNow();
    }
  }
}

function renderSessionList() {
  const actionMenuTargetId = !elements.sessionActionMenu.classList.contains("hidden")
    ? state.sessionActionTargetId
    : "";
  if (state.sessionListCollapsed) {
    closeSessionActionMenu();
    clearNode(elements.sessionList);
    return;
  }
  clearNode(elements.sessionList);
  const {
    active: rows,
    hidden: hiddenSessions,
    matchingHidden: allMatchingHiddenSessions,
  } = prepareConsoleSessionList(state.sessions, state.sessionSearch);
  const hiddenPage = state.sessionPagination.hidden;
  const showHiddenSection = hiddenSessions.length > 0
    || hiddenPage.loading
    || Boolean(hiddenPage.error)
    || (hiddenPage.initialized && hiddenPage.hasMore);
  const matchingHiddenSessions = showHiddenSection
    ? allMatchingHiddenSessions
    : [];
  const activePageAction = renderSessionPageAction("active");

  if (state.sessionMutationError) {
    elements.sessionList.append(
      el("div", "session-list-operation-error", state.sessionMutationError),
    );
  }

  if (rows.length === 0) {
    const empty = !showHiddenSection && !activePageAction
      ? emptyState(t("暂无匹配会话"))
      : el("div", "session-list-empty-inline", t("主列表暂无会话"));
    elements.sessionList.append(empty);
  } else {
    const groups = workspaceSessionGroups(rows, {
      expandedSessionGroups: state.expandedSessionGroups,
      collapsedSessionGroups: state.collapsedSessionGroups,
      selectedSessionId: state.selectedSessionId,
    });
    for (const section of sessionListSections(groups)) {
      elements.sessionList.append(renderSessionPrimarySection(section));
    }
  }

  if (activePageAction) {
    elements.sessionList.append(activePageAction);
  }

  if (showHiddenSection) {
    elements.sessionList.append(
      renderHiddenSessionSection(hiddenSessions, matchingHiddenSessions),
    );
  }
  restoreSessionActionMenuAfterListRender(actionMenuTargetId);
}

function renderSessionPageAction(visibility) {
  const slot = state.sessionPagination[visibility];
  if (!slot || (!slot.loading && !slot.error)) {
    return null;
  }
  const button = document.createElement("button");
  button.type = "button";
  button.className = "session-list-load-more";
  button.dataset.sessionLoadMore = visibility;
  button.disabled = slot.loading;
  button.textContent = t(slot.loading ? "加载中..." : "重试");
  if (slot.error) {
    button.title = slot.error;
    button.setAttribute("aria-label", tf("{section}加载失败，重试", {
      section: t(visibility === "hidden" ? "隐藏会话" : "会话"),
    }));
  }
  return button;
}

function sessionPrimarySectionCount(section) {
  const slot = state.sessionPagination.active;
  if (!slot.initialized) {
    return section.count;
  }
  const summaryCount = section.sessionType === "assistant"
    ? Number(slot.summary?.assistantCount || 0)
    : Number(slot.summary?.developmentCount || 0);
  return Math.max(section.count, summaryCount);
}

function createSessionPrimarySectionIcon(kind) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.classList.add("session-primary-icon");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  if (kind === "conversation") {
    const bubble = document.createElementNS("http://www.w3.org/2000/svg", "path");
    bubble.setAttribute("d", "M20 15a4 4 0 0 1-4 4H8l-4 3V8a4 4 0 0 1 4-4h8a4 4 0 0 1 4 4Z");
    svg.append(bubble);
    return svg;
  }
  for (const pathData of ["m8 9-3 3 3 3", "m16 9 3 3-3 3", "m14 5-4 14"]) {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", pathData);
    svg.append(path);
  }
  return svg;
}

function renderSessionPrimarySection(section) {
  const wrapper = el("section", "session-primary-section");
  const head = el("div", "session-primary-head");
  const icon = section.sessionType === "assistant"
    ? createSessionPrimarySectionIcon("conversation")
    : createSessionPrimarySectionIcon("development");
  head.append(
    icon,
    el("span", "session-primary-title", t(section.title)),
    el("span", "session-primary-count", `${sessionPrimarySectionCount(section)}`),
  );
  wrapper.append(head);

  const body = el("div", "session-primary-body");
  if (section.sessionType === "assistant") {
    const list = el("div", "session-primary-conversation-list");
    for (const session of section.sessions) {
      list.append(renderSessionListCard(session));
    }
    body.append(list);
  } else {
    for (const group of section.groups) {
      body.append(renderWorkspaceSessionGroup(group));
    }
  }
  wrapper.append(body);
  return wrapper;
}

function renderWorkspaceSessionGroup(group) {
  const collapsed = isWorkspaceGroupCollapsed(group);
  const section = el(
    "section",
    `session-workspace-group${group.hasRunningSession ? " has-running-session" : ""}${collapsed ? " collapsed" : ""}`,
  );
  const header = el("div", "session-workspace-header");
  const head = document.createElement("button");
  head.type = "button";
  head.className = "session-workspace-head";
  head.setAttribute("aria-expanded", collapsed ? "false" : "true");
  head.addEventListener("click", () => toggleWorkspaceGroup(group));

  const main = el("span", "session-workspace-main");
  const titleRow = el("span", "session-workspace-title-row");
  titleRow.append(
    createSessionListIcon("folder"),
    el("span", "session-workspace-title", group.title),
  );
  main.append(titleRow);
  const pathLabel = group.workspacePath ? group.workspacePath : t("未设置工作区路径");
  main.append(createWorkspacePathLabel("session-workspace-path", pathLabel));
  head.append(
    main,
    el("span", "session-workspace-count", `${group.count}`),
  );
  header.append(head);
  if (group.workspacePath) {
    const createButton = document.createElement("button");
    createButton.type = "button";
    createButton.className = "session-workspace-create";
    createButton.title = `${t("新建")} ${t("会话")} · ${group.title}`;
    createButton.setAttribute("aria-label", createButton.title);
    createButton.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14"></path><path d="M5 12h14"></path></svg>';
    createButton.addEventListener("click", () => openSessionCreatePanel(group.workspacePath));
    header.append(createButton);
  }
  section.append(header);

  if (!collapsed) {
    const list = el("div", "session-workspace-sessions");
    for (const session of group.sessions) {
      list.append(renderSessionListCard(session));
    }
    section.append(list);
  }
  return section;
}

function createSessionListIcon(kind) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  if (kind === "menu") {
    for (const y of [5, 12, 19]) {
      const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      circle.setAttribute("cx", "12");
      circle.setAttribute("cy", String(y));
      circle.setAttribute("r", "1");
      svg.append(circle);
    }
    return svg;
  }
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  if (kind === "folder") {
    svg.classList.add("session-workspace-folder-icon");
    path.setAttribute("d", "M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z");
    svg.append(path);
    return svg;
  }
  if (kind === "pin") {
    svg.classList.add("session-list-pin");
    path.setAttribute("d", "M12 17v5M5 3h14M7 3l1 8-3 3h14l-3-3 1-8");
    svg.append(path);
    return svg;
  }
  path.setAttribute("d", "m6 9 6 6 6-6");
  svg.append(path);
  return svg;
}

function renderSessionActionButton(session) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "session-list-action-button";
  button.dataset.sessionMenuId = session.id;
  button.setAttribute("aria-label", tf("{name}的会话操作", {
    name: sessionDisplayTitle(session),
  }));
  button.setAttribute("aria-haspopup", "menu");
  button.setAttribute("aria-expanded", "false");
  button.disabled = state.sessionMutationLoading;
  button.append(createSessionListIcon("menu"));
  return button;
}

function renderSessionListCard(session) {
  const row = document.createElement("div");
  row.className = `session-list-row${session.id === state.selectedSessionId ? " active" : ""}`;

  const card = document.createElement("button");
  card.type = "button";
  card.className = "session-list-card";
  card.dataset.sessionId = session.id;
  if (session.id === state.selectedSessionId) card.setAttribute("aria-current", "true");
  const title = sessionDisplayTitle(session);
  card.title = title;
  const status = t(statusLabel(session.status));
  card.setAttribute("aria-label", status === "--" ? title : tf("{name}，{status}", {
    name: title,
    status,
  }));

  const titleRow = el("div", "session-list-title-row");
  const statusIndicator = renderSessionPixelStatus(
    document,
    session.status,
    session.id,
    "session-list-pixel-status",
  );
  if (statusIndicator) {
    titleRow.append(statusIndicator);
  }
  if (session.pinnedAt) {
    const pin = el("span", "session-list-pin-wrap");
    pin.title = t("已置顶");
    pin.setAttribute("aria-label", t("已置顶"));
    pin.append(createSessionListIcon("pin"));
    titleRow.append(pin);
  }
  if (consoleBranchSource(session)) {
    const branch = el("span", "session-list-branch");
    branch.title = sessionBranchView.t("分支会话");
    branch.setAttribute("aria-label", branch.title);
    branch.append(createConsoleBranchIcon(document));
    titleRow.append(branch);
  }
  titleRow.append(el("strong", "", title));
  card.append(titleRow);
  row.append(card, renderSessionActionButton(session));
  return row;
}

function renderHiddenSessionSection(hiddenSessions, matchingHiddenSessions) {
  const section = document.createElement("section");
  section.className = `session-hidden-section${state.hiddenSessionsExpanded ? " expanded" : ""}`;

  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "session-hidden-toggle";
  toggle.dataset.hiddenSessionsToggle = "true";
  toggle.setAttribute(
    "aria-expanded",
    state.hiddenSessionsExpanded ? "true" : "false",
  );

  const hiddenTotal = !state.sessionPagination.hidden.initialized
    ? hiddenSessions.length
    : Math.max(
      hiddenSessions.length,
      Number(state.sessionPagination.hidden.summary?.totalCount || 0),
    );
  const copy = el("span", "session-hidden-copy", tf("隐藏会话 ({count})", { count: hiddenTotal }));
  const icon = createSessionListIcon("chevron");
  icon.classList.add("session-hidden-chevron");
  toggle.append(icon, copy);
  section.append(toggle);

  if (!state.hiddenSessionsExpanded) {
    return section;
  }

  const list = el("div", "session-hidden-list");
  if (matchingHiddenSessions.length === 0) {
    list.append(el("div", "session-list-empty-inline", t("隐藏会话中暂无匹配项")));
  } else {
    const hiddenTypeGroups = [
      {
        title: "对话",
        sessions: matchingHiddenSessions.filter(isAssistantSession),
      },
      {
        title: "研发",
        sessions: matchingHiddenSessions.filter((session) => !isAssistantSession(session)),
      },
    ];
    for (const group of hiddenTypeGroups) {
      if (group.sessions.length === 0) {
        continue;
      }
      list.append(el("div", "session-hidden-type-title", t(group.title)));
      for (const session of group.sessions) {
        list.append(renderHiddenSessionRow(session));
      }
    }
  }
  const pageAction = renderSessionPageAction("hidden");
  if (pageAction) {
    list.append(pageAction);
  }
  section.append(list);
  return section;
}

function renderHiddenSessionRow(session) {
  const row = document.createElement("div");
  row.className = "session-hidden-row";
  const content = el("div", "session-hidden-content");
  content.tabIndex = 0;
  const title = el("strong", "", sessionDisplayTitle(session));
  title.title = sessionDisplayTitle(session);
  content.append(title);
  row.append(content, renderSessionActionButton(session));
  return row;
}

function closeSessionActionMenu(restoreFocus = false) {
  // 全局 scroll（capture）会频繁调用这里；菜单已关闭时直接返回，避免每次滚动都改 DOM。
  if (!elements.sessionActionMenu || (
    elements.sessionActionMenu.classList.contains("hidden")
    && !sessionActionMenuAnchor
    && !state.sessionActionTargetId
  )) {
    return;
  }
  elements.sessionActionMenu.classList.add("hidden");
  elements.sessionActionMenu.replaceChildren();
  state.sessionActionTargetId = "";
  sessionActionMenuAnchor?.setAttribute("aria-expanded", "false");
  if (restoreFocus && sessionActionMenuAnchor?.isConnected) {
    sessionListMenuReturnTarget(sessionActionMenuAnchor)?.focus({ preventScroll: true });
  }
  sessionActionMenuAnchor = null;
}

function positionSessionActionMenu(anchor) {
  const menu = elements.sessionActionMenu;
  if (!menu) {
    return;
  }
  const rect = anchor.getBoundingClientRect();
  const viewportPadding = 8;
  const width = Math.min(190, window.innerWidth - viewportPadding * 2);
  const height = menu.offsetHeight;
  const spaceBelow = window.innerHeight - rect.bottom - viewportPadding;
  const openAbove = spaceBelow < height && rect.top > spaceBelow;
  const left = Math.min(
    Math.max(viewportPadding, rect.right - width),
    Math.max(viewportPadding, window.innerWidth - width - viewportPadding),
  );
  const top = openAbove
    ? Math.max(viewportPadding, rect.top - height - 4)
    : rect.bottom + 4;
  menu.style.width = `${Math.round(width)}px`;
  menu.style.left = `${Math.round(left)}px`;
  menu.style.top = `${Math.round(top)}px`;
  menu.dataset.placement = openAbove ? "top" : "bottom";
}

function restoreSessionActionMenuAfterListRender(sessionId) {
  if (!sessionId || elements.sessionActionMenu.classList.contains("hidden")) {
    return;
  }
  const anchor = Array.from(
    elements.sessionList.querySelectorAll("[data-session-menu-id]"),
  ).find((button) => button.dataset.sessionMenuId === sessionId);
  if (!anchor) {
    closeSessionActionMenu();
    return;
  }
  sessionActionMenuAnchor = anchor;
  anchor.setAttribute("aria-expanded", "true");
  positionSessionActionMenu(anchor);
}

function openSessionActionMenu(sessionId, anchor) {
  const session = state.sessions.find((item) => item.id === sessionId);
  if (!session || state.sessionMutationLoading) {
    return;
  }
  if (
    state.sessionActionTargetId === sessionId
    && !elements.sessionActionMenu.classList.contains("hidden")
  ) {
    closeSessionActionMenu(true);
    return;
  }

  closeSessionActionMenu();
  state.sessionActionTargetId = sessionId;
  sessionActionMenuAnchor = anchor;
  anchor.setAttribute("aria-expanded", "true");
  const actions = session.hiddenAt
    ? [
        { id: "unhide", label: "恢复到主列表" },
        { id: "delete", label: "彻底删除", danger: true },
      ]
    : [
        session.pinnedAt
          ? { id: "unpin", label: "取消置顶" }
          : { id: "pin", label: "置顶" },
        { id: "rename", label: "重命名" },
        { id: "hide", label: "隐藏会话" },
      ];

  if (canBranchConsoleSession(session, sessionBranchCapabilities(session))) {
    actions.unshift({ id: "branch", label: "分支到新聊天" });
  }

  for (const action of actions) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `session-action-menu-item${action.danger ? " danger" : ""}`;
    button.dataset.sessionAction = action.id;
    button.dataset.sessionId = sessionId;
    button.setAttribute("role", "menuitem");
    button.textContent = sessionBranchView.t(action.label);
    if (action.id === "branch" && sessionBranchController.snapshot().busy) {
      button.disabled = true;
      button.textContent = sessionBranchView.t("正在创建分支…");
    }
    elements.sessionActionMenu.append(button);
  }
  elements.sessionActionMenu.classList.remove("hidden");
  positionSessionActionMenu(anchor);
  elements.sessionActionMenu.querySelector("button:not(:disabled)")?.focus({
    preventScroll: true,
  });
}

function resetSessionActionDialog(restoreFocus = false) {
  state.sessionActionDialog = {
    open: false,
    action: "",
    sessionId: "",
    displayName: "",
    error: "",
  };
  renderSessionActionDialog();
  if (restoreFocus && sessionActionDialogReturnFocus?.isConnected) {
    sessionActionDialogReturnFocus.focus({ preventScroll: true });
  }
  sessionActionDialogReturnFocus = null;
}

function openSessionActionDialog(action, session) {
  sessionActionDialogReturnFocus = sessionListMenuReturnTarget(sessionActionMenuAnchor);
  closeSessionActionMenu();
  state.sessionActionDialog = {
    open: true,
    action,
    sessionId: session.id,
    displayName: action === "rename"
      ? (session.displayName || sessionDisplayTitle(session))
      : "",
    error: "",
  };
  renderSessionActionDialog();
  requestAnimationFrame(() => {
    if (action === "rename") {
      elements.sessionActionNameInput?.focus({ preventScroll: true });
      elements.sessionActionNameInput?.select();
    } else {
      elements.sessionActionDialogCancel?.focus({ preventScroll: true });
    }
  });
}

function closeSessionActionDialog() {
  if (state.sessionMutationLoading) {
    return;
  }
  resetSessionActionDialog(true);
}

function renderSessionActionDialog() {
  const dialog = state.sessionActionDialog;
  const open = Boolean(dialog.open);
  elements.sessionActionDialog?.classList.toggle("hidden", !open);
  if (!open) {
    return;
  }

  const deleting = dialog.action === "delete";
  const renaming = dialog.action === "rename";
  elements.sessionActionDialogTitle.textContent = t(renaming
    ? "重命名会话"
    : deleting
      ? "彻底删除会话"
      : "隐藏会话");
  const target = state.sessions.find((item) => item.id === dialog.sessionId)
    || state.sessionTabs.byId.get(dialog.sessionId)?.session;
  const identity = `${target ? sessionDisplayTitle(target) : dialog.sessionId}\n${target?.workspacePath || dialog.sessionId}`;
  elements.sessionActionDialogMessage.textContent = renaming ? "" : `${identity}\n\n${t(deleting
    ? "删除后，这条会话的会话记录、审批记录、输入请求和事件历史都会一起清除，且不能恢复。"
    : "隐藏后，这条会话会从主列表移到“隐藏会话”区域，历史和详情仍会保留。")}`;
  elements.sessionActionDialogMessage.classList.toggle("hidden", renaming);
  elements.sessionActionNameField.classList.toggle("hidden", !renaming);
  elements.sessionActionNameClear.classList.toggle("hidden", !renaming);
  if (renaming && elements.sessionActionNameInput.value !== dialog.displayName) {
    elements.sessionActionNameInput.value = dialog.displayName;
  }
  elements.sessionActionDialogError.textContent = dialog.error || "";
  elements.sessionActionDialogConfirm.textContent = t(state.sessionMutationLoading
    ? "处理中..."
    : renaming
      ? "保存"
      : deleting
        ? "确认删除"
        : "确认隐藏");
  elements.sessionActionDialogConfirm.className = deleting
    ? "danger-button"
    : "primary-button";
  elements.sessionActionDialogConfirm.disabled = state.sessionMutationLoading;
  elements.sessionActionDialogCancel.disabled = state.sessionMutationLoading;
  elements.sessionActionDialogClose.disabled = state.sessionMutationLoading;
}

function upsertConsoleSession(nextSession) {
  const tab = state.sessionTabs.byId.get(nextSession.id);
  if (tab) {
    // 先更新 Tab，再统一投影；否则旧 Tab 会覆盖刚收到的 Gateway 权威配置。
    tab.session = reconcileConsoleSessionSnapshot(tab.session, nextSession);
  }
  const update = applyConsolePaginatedSessionUpdates(
    state.sessionPagination,
    [nextSession],
  );
  projectConsoleSessionPages();
  if (update.requiresRefresh) {
    scheduleSessionPageReconcile();
  }
}

async function setConsoleSessionPinned(session, pinned) {
  if (!session || state.sessionMutationLoading) {
    return;
  }
  state.sessionMutationLoading = true;
  state.sessionMutationError = "";
  renderSessionList();
  try {
    const action = pinned ? "pin" : "unpin";
    const result = await requestJson(
      `/sessions/${encodeURIComponent(session.id)}/${action}`,
      { method: "POST" },
    );
    if (!result.session?.id) {
      throw new Error(t(pinned ? "置顶会话响应无效" : "取消置顶响应无效"));
    }
    upsertConsoleSession(result.session);
  } catch (error) {
    state.sessionMutationError = error instanceof Error
      ? error.message
      : t(pinned ? "置顶会话失败" : "取消置顶失败");
  } finally {
    state.sessionMutationLoading = false;
    renderSessionList();
    renderSessionTabsNow();
    renderSessionShell();
  }
}

async function renameConsoleSession(session) {
  if (!session || state.sessionMutationLoading) {
    return;
  }
  state.sessionMutationLoading = true;
  state.sessionActionDialog.error = "";
  renderSessionActionDialog();
  try {
    const displayName = String(state.sessionActionDialog.displayName || "").trim();
    const result = await requestJson(
      `/sessions/${encodeURIComponent(session.id)}/display-name`,
      {
        method: "PATCH",
        body: JSON.stringify({ displayName }),
      },
    );
    if (!result.session?.id) {
      throw new Error(t("重命名会话响应无效"));
    }
    upsertConsoleSession(result.session);
    resetSessionActionDialog();
  } catch (error) {
    state.sessionActionDialog.error = error instanceof Error
      ? error.message
      : t("重命名会话失败");
  } finally {
    state.sessionMutationLoading = false;
    renderSessionWorkbench();
  }
}

function clearSelectedSession(options = {}) {
  const sessionId = state.selectedSessionId;
  if (sessionId && state.sessionTabs.byId.has(sessionId)) {
    closeConsoleSessionTab(sessionId, options);
    return;
  }
  resetSessionAgentDetailState();
  beginSessionDetailRequest(state);
  resetSessionPendingContext();
  branchNavigationRevision += 1;
  sessionBranchController.navigationChanged();
  state.selectedSessionId = "";
  state.sessionEvents = [];
  resetSessionPlanState();
  resetSessionAgentState();
  state.sessionSummary = null;
  state.sessionOverview = null;
  state.sessionChanges = null;
  state.sessionApprovals = [];
  state.sessionInputRequests = [];
  state.sessionTokenUsage = null;
  state.expandedSessionEventIds.clear();
  state.collapsedSessionEventIds.clear();
  state.expandedSessionStageIds.clear();
  state.collapsedSessionStageIds.clear();
  state.sessionDiffDialog.open = false;
  sessionChangesWorkbenchController.close();
  state.sessionChangesWorkbench = createSessionChangesWorkbenchState();
  resetSessionFilePane();
  if (options.render !== false) {
    renderSessionWorkbench();
  }
}

function disposeSessionTab(tab) {
  if (isCreateDraftTab(tab)) {
    invalidateCreateDraftSubmission(tab.createDraft);
    state.sessionCreateLoading = false;
    state.sessionCreateOpen = false;
    return;
  }
  if (!tab) {
    return;
  }
  closeSessionSocket(tab.id, { permanent: true });
  generatedImageController.disposeSession(tab.id);
  if (tab.filePreviewUrl) {
    URL.revokeObjectURL(tab.filePreviewUrl);
    tab.filePreviewUrl = "";
  }
}

function closeConsoleSessionTab(sessionId, options = {}) {
  if (isCreateDraftTab(sessionTabFor(sessionId)) && !options.discardDraft) {
    void closeSessionCreatePanel();
    return;
  }
  const wasActive = state.sessionTabs.activeId === sessionId;
  if (wasActive) {
    resetSessionAgentDetailState();
    captureActiveSessionTab();
  }
  const closed = closeSessionTab(state.sessionTabs, sessionId);
  if (!closed.closed) {
    return;
  }
  disposeSessionTab(closed.tab);
  persistSessionTabs();
  const nextTab = activeSessionTab();
  if (nextTab && wasActive) {
    restoreSessionTab(nextTab);
  } else if (!nextTab) {
    state.sessionSidePanel = null;
    branchNavigationRevision += 1;
    sessionBranchController.navigationChanged();
    state.selectedSessionId = "";
    beginSessionDetailRequest(state);
    resetSessionPendingContext();
    state.sessionEvents = [];
    resetSessionPlanState();
    resetSessionAgentState();
    state.sessionSummary = null;
    state.sessionOverview = null;
    state.sessionChanges = null;
    state.sessionApprovals = [];
    state.sessionInputRequests = [];
    state.sessionTokenUsage = null;
    sessionChangesWorkbenchController.close();
    state.sessionChangesWorkbench = createSessionChangesWorkbenchState();
    state.expandedSessionEventIds = new Set();
    state.collapsedSessionEventIds = new Set();
    state.expandedSessionStageIds = new Set();
    state.collapsedSessionStageIds = new Set();
    resetSessionFilePane();
  }
  if (options.render !== false) {
    renderSessionList();
    renderSessionWorkbench();
  }
  if (nextTab && !isCreateDraftTab(nextTab) && wasActive && nextTab.loaded) {
    const viewport = {
      ...captureSessionMessageViewport(),
      preserveVisibleMessageAnchor: false,
      nearBottom: false,
      scrollTop: nextTab.scrollTop || 0,
    };
    requestAnimationFrame(() => {
      restoreSessionMessageViewport(viewport);
      resizeSessionPromptInput();
    });
  }
  if (nextTab && !nextTab.loaded) {
    void loadSelectedSession({ silent: true });
  }
}

function closeAllSessionTabs() {
  workspaceGitController.deactivate();
  resetSessionFilePane();
  sessionChangesWorkbenchController.close();
  state.sessionChangesWorkbench = createSessionChangesWorkbenchState();
  captureActiveSessionTab();
  for (const sessionId of [...state.sessionTabs.order]) {
    const tab = state.sessionTabs.byId.get(sessionId);
    disposeSessionTab(tab);
  }
  state.sessionTabs.order = [];
  state.sessionTabs.byId.clear();
  state.sessionTabs.activeId = "";
  persistSessionTabs();
  state.sessionSidePanel = null;
  state.selectedSessionId = "";
}

async function hideConsoleSession(session) {
  if (!session || state.sessionMutationLoading) {
    return;
  }
  state.sessionMutationLoading = true;
  state.sessionMutationError = "";
  state.sessionActionDialog.error = "";
  renderSessionActionDialog();
  try {
    const result = await requestJson(
      `/sessions/${encodeURIComponent(session.id)}/hide`,
      { method: "POST" },
    );
    if (!result.session?.id) {
      throw new Error(t("隐藏会话响应无效"));
    }
    upsertConsoleSession(result.session);
    if (state.selectedSessionId === session.id) {
      clearSelectedSession({ render: false });
    }
    resetSessionActionDialog();
  } catch (error) {
    state.sessionActionDialog.error = error instanceof Error
      ? error.message
      : t("隐藏会话失败");
  } finally {
    state.sessionMutationLoading = false;
    renderSessionWorkbench();
  }
}

async function unhideConsoleSession(session) {
  if (!session || state.sessionMutationLoading) {
    return;
  }
  state.sessionMutationLoading = true;
  state.sessionMutationError = "";
  renderSessionList();
  try {
    const result = await requestJson(
      `/sessions/${encodeURIComponent(session.id)}/unhide`,
      { method: "POST" },
    );
    if (!result.session?.id) {
      throw new Error(t("恢复会话响应无效"));
    }
    upsertConsoleSession(result.session);
  } catch (error) {
    state.sessionMutationError = error instanceof Error
      ? error.message
      : t("恢复会话失败");
  } finally {
    state.sessionMutationLoading = false;
    renderSessionList();
  }
}

async function deleteConsoleSession(session) {
  if (!session || state.sessionMutationLoading) {
    return;
  }
  state.sessionMutationLoading = true;
  state.sessionMutationError = "";
  state.sessionActionDialog.error = "";
  renderSessionActionDialog();
  try {
    await requestJson(`/sessions/${encodeURIComponent(session.id)}`, {
      method: "DELETE",
    });
    if (state.sessionTabs.byId.has(session.id)) {
      closeConsoleSessionTab(session.id, { render: false });
    } else if (state.selectedSessionId === session.id) {
      clearSelectedSession({ render: false });
    }
    removeConsolePaginatedSession(state.sessionPagination, session.id);
    projectConsoleSessionPages();
    scheduleSessionPageReconcile();
    resetSessionActionDialog();
  } catch (error) {
    state.sessionActionDialog.error = error instanceof Error
      ? error.message
      : t("删除会话失败");
  } finally {
    state.sessionMutationLoading = false;
    renderSessionWorkbench();
  }
}

async function confirmSessionAction() {
  const dialog = state.sessionActionDialog;
  const session = state.sessions.find((item) => item.id === dialog.sessionId);
  if (!session) {
    resetSessionActionDialog(true);
    return;
  }
  if (dialog.action === "hide") {
    await hideConsoleSession(session);
    return;
  }
  if (dialog.action === "delete") {
    await deleteConsoleSession(session);
    return;
  }
  if (dialog.action === "rename") {
    await renameConsoleSession(session);
  }
}

function resizeSessionPromptInput() {
  const textarea = elements.sessionPromptInput;
  if (!textarea) {
    return;
  }
  textarea.style.height = "auto";
  const computed = window.getComputedStyle(textarea);
  const lineHeight = Number.parseFloat(computed.lineHeight) || 20;
  const paddingTop = Number.parseFloat(computed.paddingTop) || 0;
  const paddingBottom = Number.parseFloat(computed.paddingBottom) || 0;
  const borderTop = Number.parseFloat(computed.borderTopWidth) || 0;
  const borderBottom = Number.parseFloat(computed.borderBottomWidth) || 0;
  const maxHeight = Math.ceil((lineHeight * 5) + paddingTop + paddingBottom + borderTop + borderBottom);
  textarea.style.height = `${Math.min(textarea.scrollHeight, maxHeight)}px`;
  textarea.style.overflowY = textarea.scrollHeight > maxHeight ? "auto" : "hidden";
}

function handleSessionPromptInput() {
  const tab = activeSessionTab();
  if (tab?.id === state.selectedSessionId) {
    tab.draft = elements.sessionPromptInput.value;
  }
  resizeSessionPromptInput();
  renderSessionComposerAction();
}

function isSessionContextMenuOpen() {
  return Boolean(elements.sessionContextMenu)
    && !elements.sessionContextMenu.classList.contains("hidden");
}

function setSessionContextMenuOpen(open) {
  if (!elements.sessionContextMenu || !elements.sessionContextMenuButton) {
    return;
  }
  const nextOpen = Boolean(open) && !elements.sessionContextMenuButton.disabled;
  elements.sessionContextMenu.classList.toggle("hidden", !nextOpen);
  elements.sessionContextMenuButton.setAttribute("aria-expanded", nextOpen ? "true" : "false");
  if (nextOpen) {
    requestAnimationFrame(() => {
      if (isSessionContextMenuOpen()) {
        elements.sessionAttachmentButton?.focus();
      }
    });
  }
}

function closeSessionContextMenu() {
  setSessionContextMenuOpen(false);
}

function toggleSessionContextMenu() {
  setSessionContextMenuOpen(!isSessionContextMenuOpen());
}

function resetSessionPendingContext() {
  state.sessionPendingAttachments = [];
  state.sessionImageFeedback = null;
  state.sessionPendingWorkspaceFileRefs = [];
  state.sessionAttachmentUploading = false;
  if (elements.sessionAttachmentInput) {
    elements.sessionAttachmentInput.value = "";
  }
  elements.sessionInputBox?.classList.remove("drag-active");
}

function workspaceReferenceErrorMessage(error) {
  switch (error) {
    case "too_many_references":
      return t("最多引用 5 个工作区文件。");
    case "reference_too_large":
      return t("单个引用文件不能超过 1 MB。");
    case "references_too_large":
      return t("引用文件总大小不能超过 2 MB。");
    default:
      return t("当前文件无法引用。");
  }
}

function renderSessionPendingContext() {
  if (!elements.sessionPendingContext) {
    return;
  }
  clearNode(elements.sessionPendingContext);
  const attachments = state.sessionPendingAttachments;
  const feedback = state.sessionImageFeedback;
  const references = isAssistantSession(selectedSession())
    ? []
    : state.sessionPendingWorkspaceFileRefs;
  elements.sessionPendingContext.classList.toggle(
    "hidden",
    attachments.length === 0 && references.length === 0 && !feedback,
  );

  const appendItem = ({ kind, index, name, detail }) => {
    const item = el("div", `session-pending-item ${kind}`);
    const kindLabel = kind === "image-feedback" ? "图片反馈" : kind === "attachment" ? "附件" : "引用";
    const badge = el("span", "session-pending-badge", t(kindLabel));
    const copy = el("span", "session-pending-copy");
    const title = el("strong", "", name || t("未命名文件"));
    const meta = el("span", "", detail || "");
    title.title = name || "";
    meta.title = detail || "";
    copy.append(title, meta);
    const remove = el("button", "session-pending-remove", "×");
    remove.type = "button";
    remove.dataset.contextKind = kind;
    remove.dataset.contextIndex = String(index);
    remove.disabled = state.sessionActionLoading;
    remove.setAttribute("aria-label", tf("移除{kind} {name}", {
      kind: t(kindLabel),
      name: name || "",
    }).trim());
    item.append(badge, copy, remove);
    elements.sessionPendingContext.append(item);
  };

  attachments.forEach((file, index) => appendItem({
    kind: "attachment",
    index,
    name: file.name,
    detail: `${state.sessionAttachmentUploading ? `${t("正在上传")} · ` : ""}${formatBytes(file.size)}`,
  }));
  if (feedback) appendItem({ kind: "image-feedback", index: 0, name: feedback.note,
    detail: `${feedback.metadata.reference ? t("两张原图") : t("一张原图")} · ${t(feedback.metadata.region ? "已标注区域" : "整张图片")} · ${t("发送时附带")}` });
  references.forEach((reference, index) => appendItem({
    kind: "reference",
    index,
    name: reference.name,
    detail: reference.path,
  }));
}

function addSessionAttachments(files) {
  const session = selectedSession();
  if (!session || state.sessionActionLoading) {
    return;
  }
  const incomingFiles = Array.from(files || []);
  const acceptedFiles = isAssistantSession(session)
    ? incomingFiles.filter((file) => String(file?.type || "").toLowerCase().startsWith("image/"))
    : incomingFiles;
  const unsupportedCount = incomingFiles.length - acceptedFiles.length;
  const remaining = Math.max(0, 5 - state.sessionPendingAttachments.length - (state.sessionImageFeedback?.files.length || 0));
  if (acceptedFiles.length > remaining && state.sessionImageFeedback) {
    showSessionNotice(t("最多添加 5 个附件，请先移除部分附件再添加图片反馈。"), "risk");
    return;
  }
  const result = addPendingSessionFiles(state.sessionPendingAttachments, acceptedFiles);
  state.sessionPendingAttachments = result.files;
  renderSessionPendingContext();

  const messages = [];
  if (result.rejectedCount > 0) {
    messages.push(t("最多添加 5 个附件，超出部分未添加。"));
  }
  if (unsupportedCount > 0) {
    messages.push(t("日常助手只支持图片附件，其他文件未添加。"));
  }
  if (messages.length > 0) {
    showSessionNotice(messages.join(" "), "risk");
  }
}

function addCurrentWorkspaceFileReference() {
  const preview = state.sessionFilePreview;
  if (
    !selectedSession()
    || isAssistantSession(selectedSession())
    || !preview?.path
    || state.sessionFileWorktreePath
    || state.sessionActionLoading
  ) {
    return;
  }
  const result = addPendingWorkspaceFileReference(
    state.sessionPendingWorkspaceFileRefs,
    preview,
  );
  if (result.error) {
    showSessionNotice(workspaceReferenceErrorMessage(result.error), "risk");
    return;
  }
  state.sessionPendingWorkspaceFileRefs = result.references;
  renderSessionWorkbench();
}

function openSessionReferenceBrowser() {
  const session = selectedSession();
  if (!session || isAssistantSession(session) || state.sessionActionLoading) {
    return;
  }
  void openSessionFilePane();
}

function handleSessionPendingContextClick(event) {
  const button = event.target instanceof Element
    ? event.target.closest("[data-context-kind][data-context-index]")
    : null;
  if (!button || state.sessionActionLoading) {
    return;
  }
  const index = Number(button.dataset.contextIndex);
  if (!Number.isInteger(index) || index < 0) {
    return;
  }
  if (button.dataset.contextKind === "attachment") {
    state.sessionPendingAttachments = state.sessionPendingAttachments.filter((_, itemIndex) => itemIndex !== index);
  } else if (button.dataset.contextKind === "reference") {
    state.sessionPendingWorkspaceFileRefs = state.sessionPendingWorkspaceFileRefs.filter((_, itemIndex) => itemIndex !== index);
  } else if (button.dataset.contextKind === "image-feedback") {
    state.sessionImageFeedback = null;
    const tab = activeSessionTab(); if (tab) tab.imageFeedback = null;
  }
  renderSessionWorkbench();
}

function handleSessionPromptPaste(event) {
  if (elements.sessionPromptInput.disabled) {
    return;
  }
  const images = clipboardImageFiles(event.clipboardData);
  if (images.length === 0) {
    return;
  }
  event.preventDefault();
  addSessionAttachments(images);
}

function sessionDragContainsFiles(event) {
  return Array.from(event.dataTransfer?.types || []).includes("Files");
}

function handleSessionInputDragOver(event) {
  if (elements.sessionPromptInput.disabled || !sessionDragContainsFiles(event)) {
    return;
  }
  event.preventDefault();
  if (event.dataTransfer) {
    event.dataTransfer.dropEffect = "copy";
  }
  elements.sessionInputBox.classList.add("drag-active");
}

function handleSessionInputDragLeave(event) {
  if (!elements.sessionInputBox.contains(event.relatedTarget)) {
    elements.sessionInputBox.classList.remove("drag-active");
  }
}

function handleSessionInputDrop(event) {
  elements.sessionInputBox.classList.remove("drag-active");
  if (elements.sessionPromptInput.disabled || !sessionDragContainsFiles(event)) {
    return;
  }
  event.preventDefault();
  addSessionAttachments(event.dataTransfer?.files || []);
}

// 快捷提示词已拆分到 console-quick-prompts.js
function renderSessionSendShortcut() {
  state.sendShortcut = normalizeSessionSendShortcut(state.sendShortcut);
  const presentation = sessionSendShortcutPresentation(state.sendShortcut, {
    isMac: isMacPlatform(globalThis.navigator),
  });
  const select = elements.preferencesSendShortcutSelect;
  if (select) {
    for (const option of select.options) {
      if (option.value === "ctrl-enter") {
        option.textContent = presentation.modifierOptionLabel;
      } else if (option.value === "enter") {
        option.textContent = presentation.enterOptionLabel;
      }
    }
    select.value = presentation.mode;
    refreshThemedSelect(select);
  }
  if (elements.sessionPromptInput) {
    elements.sessionPromptInput.dataset.i18nPlaceholder = presentation.promptPlaceholderKey;
    elements.sessionPromptInput.placeholder = t(presentation.promptPlaceholderKey);
  }
}

function selectSessionSendShortcut(mode) {
  state.sendShortcut = normalizeSessionSendShortcut(mode);
  setStorageValue(globalThis.localStorage, SESSION_SEND_SHORTCUT_KEY, state.sendShortcut);
  renderSessionSendShortcut();
}

function handleSessionPromptKeydown(event) {
  if (
    !shouldSubmitPromptOnKeydown(event, state.sendShortcut)
    || elements.sessionSubmitButton.dataset.action === "interrupt"
    || (!elements.sessionPromptInput.value.trim() && !state.sessionImageFeedback)
  ) {
    return;
  }
  event.preventDefault();
  if (typeof elements.sessionInputForm.requestSubmit === "function") {
    elements.sessionInputForm.requestSubmit(elements.sessionSubmitButton);
  } else {
    elements.sessionSubmitButton.click();
  }
}

function sessionProviderModels(session, summary = state.summary || {}) {
  if (!session) {
    return [];
  }
  const provider = resolveSessionProviderCatalog(
    summary,
    session?.providerConfigId,
    session?.provider,
  );
  return sortModelOptions(provider?.models || []);
}

function sessionProviderCapabilities(session, summary = state.summary || {}) {
  return resolveSessionProviderCapabilities(summary, session);
}

function sessionBranchCapabilities(session) {
  const providers = state.summary?.models?.providers;
  if (!session || !Array.isArray(providers)) return sessionProviderCapabilities(session);
  const bound = session.providerConfigId && providers.find(p => p.providerConfigId === session.providerConfigId);
  const caps = bound ? resolveConsoleProviderCapabilities(bound) : sessionProviderCapabilities(session);
  // 原配置停用/删除后仍可从本地历史交接，不能因此重新开放原配置的执行能力。
  return { actions: { fork: caps.actions.fork && (bound ? bound.enabled !== false : !session.providerConfigId),
    handoff: bound ? caps.actions.handoff : providers.some(p => p.capabilities?.actions?.handoff === true) } };
}

function findModelOption(models, modelId) {
  const normalizedModelId = String(modelId || "").trim();
  return models.find((model) => model.id === normalizedModelId);
}

function appendSelectOption(select, value, label, selectedValue) {
  const option = document.createElement("option");
  option.value = value;
  option.textContent = label;
  option.selected = value === selectedValue;
  select.append(option);
}

function renderSessionCreateProviderOptions() {
  const select = elements.sessionCreateProvider;
  if (!select) {
    return;
  }
  const summary = state.summary || {};
  const catalogs = enabledSessionProviderCatalogs(summary, state.sessionCreateType);
  const options = catalogs.length > 0
    ? catalogs.map((catalog) => ({
      catalog,
      value: sessionProviderOptionValue(catalog),
      label: String(catalog?.label || "").trim() || providerLabel(catalog?.provider),
    }))
    : Array.isArray(summary?.models?.providers) ? [] : [
      { catalog: null, value: "codex", label: "Codex" },
      { catalog: null, value: "claude-code", label: "Claude Code" },
    ];
  let nextValue;
  if (Array.isArray(summary?.models?.providers)) {
    // 日常助手同样保留明确 ID；不可用时请用户重新选择，不换成首份 Codex。
    nextValue = defaultSessionProviderOptionValue(summary, select.value, state.sessionCreateType);
  } else {
    nextValue = select.value === "claude-code" ? "claude-code" : "codex";
  }
  if (nextValue && !options.some((option) => option.value === nextValue)) {
    options.unshift({ catalog: null, value: nextValue, label: t("原 Provider 不可用，请重新选择") });
  }
  const optionsKey = options.map((option) => `${option.value}:${option.label}`).join("|");

  // Summary 会周期刷新；目录未变化时不重建下拉框，避免用户选择抖动。
  if (select.dataset.optionsKey !== optionsKey) {
    clearNode(select);
    for (const option of options) {
      appendSelectOption(select, option.value, option.label, nextValue);
    }
    select.dataset.optionsKey = optionsKey;
  }
  select.value = nextValue;
  refreshThemedSelect(select);
}

function selectedSessionCreateProvider(summary = state.summary || {}) {
  return resolveSessionProviderCatalog(
    summary,
    elements.sessionCreateProvider?.value,
    "",
    state.sessionCreateType,
  );
}

function renderReasoningSelectOptions(select, model, selectedValue) {
  const options = reasoningOptionsForModel(model).filter((item) => item.value);
  const optionKey = options.map((item) => `${item.value}:${item.label}`).join("|");
  const allowedValues = new Set(options.map((item) => item.value));
  const nextValue = allowedValues.has(selectedValue) ? selectedValue : "";
  if (select.dataset.reasoningOptionsKey !== optionKey) {
    clearNode(select);
    appendSelectOption(select, "", t("选择推理强度"), nextValue);
    select.options[0].disabled = true;
    for (const option of options) {
      appendSelectOption(
        select,
        option.value,
        option.label,
        nextValue,
      );
    }
    select.dataset.reasoningOptionsKey = optionKey;
  }
  select.value = nextValue;
  refreshThemedSelect(select);
  return nextValue;
}

function renderSessionCreateModelOptions() {
  const select = elements.sessionCreateModel;
  if (!select) {
    return;
  }
  const selectedProvider = selectedSessionCreateProvider();
  const capabilities = resolveConsoleProviderCapabilities(
    selectedProvider || { provider: elements.sessionCreateProvider?.value },
  );
  const providerId = sessionProviderOptionValue(selectedProvider)
    || elements.sessionCreateProvider?.value
    || "codex";
  reconcileSessionCreationProvider(elements, providerId);
  const { models, currentValue: selectedModel } = sessionCreationModelChoices(
    sortModelOptions(selectedProvider?.models || []), select.value,
  );
  const defaultModel = providerDefaultModelDescriptor(selectedProvider).model;
  const currentValue = selectedModel || (models.some((item) => item.id === defaultModel) ? defaultModel : "");
  const optionsKey = [
    providerId,
    selectedProvider?.defaultModel || "",
    selectedProvider?.defaultModelSource || "",
    ...models.map((model) => `${model.id}:${model.label || ""}`),
  ].join("|");

  // Dashboard summary 会实时刷新，目录未变化时保留现有 option 和选择状态。
  if (elements.sessionCreateModel.dataset.optionsKey !== optionsKey) {
    clearNode(select);
    appendSelectOption(
      select,
      "",
      t("选择模型"),
      currentValue,
    );
    select.options[0].disabled = true;
    for (const model of models) {
      appendSelectOption(
        select,
        model.id,
        model.label || model.id,
        currentValue,
      );
    }
    elements.sessionCreateModel.dataset.optionsKey = optionsKey;
  }
  select.value = currentValue;
  select.disabled = state.sessionCreateLoading || !capabilities.runtimeConfig.model;
  refreshThemedSelect(select);
}

function renderSessionCreatePermissionOptions() {
  const select = elements.sessionCreatePermission;
  if (!select) return;
  const selectedProvider = selectedSessionCreateProvider();
  const capabilities = resolveConsoleProviderCapabilities(
    selectedProvider || { provider: elements.sessionCreateProvider?.value },
  );
  const available = state.sessionCreateType === "development"
    && capabilities.runtimeConfig.permissionModes.length > 0;
  if (!available) {
    select.value = "";
    select.disabled = true;
    refreshThemedSelect(select);
    return;
  }

  const options = sessionPermissionOptions(selectedProvider);
  const allowed = new Set(options.map((item) => item.value));
  const selectedValue = allowed.has(select.value) ? select.value : "ask";
  const optionsKey = options.map((item) => `${item.value}:${t(item.label)}`).join("|");
  if (select.dataset.optionsKey !== optionsKey) {
    clearNode(select);
    for (const option of options) {
      appendSelectOption(select, option.value, t(option.label), selectedValue);
    }
    select.dataset.optionsKey = optionsKey;
  }
  select.value = selectedValue;
  select.disabled = state.sessionCreateLoading;
  refreshThemedSelect(select);
}

function renderSessionCreateReasoningOptions() {
  const selectedProvider = selectedSessionCreateProvider();
  const capabilities = resolveConsoleProviderCapabilities(
    selectedProvider || { provider: elements.sessionCreateProvider?.value },
  );
  const models = sortModelOptions(selectedProvider?.models || []);
  const defaultModel = providerDefaultModelDescriptor(selectedProvider).model;
  const model = findModelOption(models, elements.sessionCreateModel.value || defaultModel);
  const available = capabilities.runtimeConfig.reasoningEffort
    && reasoningOptionsForModel(model).some((option) => option.value);
  if (!available) {
    elements.sessionCreateReasoning.value = "";
    elements.sessionCreateReasoning.disabled = true;
    refreshThemedSelect(elements.sessionCreateReasoning);
    return;
  }
  elements.sessionCreateReasoning.disabled = state.sessionCreateLoading;
  renderReasoningSelectOptions(
    elements.sessionCreateReasoning,
    model,
    elements.sessionCreateReasoning.value,
  );
}

function renderSessionCreateSpeedOptions() {
  const select = elements.sessionCreateSpeed;
  if (!select) {
    return;
  }
  const selectedProvider = selectedSessionCreateProvider();
  const capabilities = resolveConsoleProviderCapabilities(
    selectedProvider || { provider: elements.sessionCreateProvider?.value },
  );
  const models = sortModelOptions(selectedProvider?.models || []);
  const defaultModel = providerDefaultModelDescriptor(selectedProvider).model;
  const model = findModelOption(
    models,
    elements.sessionCreateModel.value || defaultModel,
  );
  const supported = capabilities.runtimeConfig.serviceTier
    && supportsFastServiceTier(model);
  if (!supported) {
    select.value = "";
  }
  select.disabled = state.sessionCreateLoading || !supported;
  const fastOption = Array.from(select.options).find((option) => option.value === "fast");
  if (fastOption) {
    fastOption.disabled = !supported;
  }
  select.title = supported ? "" : t("当前模型不支持快速模式");
  refreshThemedSelect(select);
}

function handleSessionCreateProviderChange() {
  elements.sessionCreateModel.value = "";
  elements.sessionCreateReasoning.value = "";
  elements.sessionCreateSpeed.value = "";
  renderSessionCreateModelOptions();
  renderSessionCreateReasoningOptions();
  renderSessionCreateSpeedOptions();
  renderSessionCreatePermissionOptions();
  if (elements.sessionCreateSubmit) elements.sessionCreateSubmit.disabled = state.sessionCreateLoading || !selectedSessionCreateProvider();
  void sessionAgentPresetController.load();
}

function handleSessionCreateModelChange() {
  renderSessionCreateReasoningOptions();
  renderSessionCreateSpeedOptions();
}

function renderSessionComposerAction(session = selectedSession()) {
  const presentation = sessionComposerAction({
    sessionStatus: session?.status || "",
    prompt: state.sessionImageFeedback
      ? `${elements.sessionPromptInput?.value || ""}\n${state.sessionImageFeedback.note}`
      : elements.sessionPromptInput?.value || "",
    canContinue: canContinueSession(session),
    capabilities: sessionProviderCapabilities(session),
    loading: state.sessionActionLoading,
    runtimeConfigSaving: state.sessionRuntimeConfigSaving,
  });
  const interrupt = presentation.action === "interrupt";
  elements.sessionSubmitButton.dataset.action = presentation.action;
  elements.sessionSubmitButton.classList.toggle("is-interrupt", interrupt);
  elements.sessionSubmitButton.disabled = presentation.buttonDisabled;
  const labels = sessionComposerButtonLabels(presentation.action, session?.status);
  elements.sessionSubmitButton.setAttribute("aria-label", t(labels.buttonLabel));
  elements.sessionSubmitButton.title = t(labels.buttonTitle);
  return presentation;
}

function renderSessionShell() {
  renderSessionList();
  renderSessionDetailShell();
}

function renderSessionDetailShell() {
  const session = selectedSession();
  sessionBranchView.render();
  renderSessionPendingContext();
  if (!session) {
    elements.sessionDetailEmpty.classList.add("hidden");
    elements.sessionDetail.classList.add("hidden");
    elements.sessionFilesToggle.disabled = true;
    elements.sessionFilesToggle.classList.remove("hidden");
    const composer = renderSessionComposerAction(null);
    elements.sessionPromptInput.disabled = composer.inputDisabled;
    elements.sessionContextMenuButton.disabled = true;
    elements.sessionAttachmentButton.disabled = true;
    elements.sessionReferenceButton.disabled = true;
    elements.sessionReferenceButton.classList.remove("hidden");
    elements.sessionAttachmentInput.accept = "";
    elements.sessionAttachmentButtonLabel.textContent = t("添加附件");
    closeSessionContextMenu();
    resizeSessionPromptInput();
    updateSessionQuickPromptAvailability();
    sessionRuntimeConfigController.render(null);
    renderSessionContextWindowUsage(null);
    sessionPermissionController.render(null);
    return;
  }

  elements.sessionDetailEmpty.classList.add("hidden");
  elements.sessionDetail.classList.remove("hidden");
  const assistant = isAssistantSession(session);
  if (assistant && state.sessionSidePanel === "files") {
    resetSessionFilePane();
  }
  elements.sessionFilesToggle.classList.toggle("hidden", assistant);
  elements.sessionFilesToggle.disabled = assistant;
  const composer = renderSessionComposerAction(session);
  elements.sessionPromptInput.disabled = composer.inputDisabled;
  const contextDisabled = composer.inputDisabled || state.sessionAttachmentUploading;
  elements.sessionContextMenuButton.disabled = contextDisabled;
  elements.sessionAttachmentButton.disabled = contextDisabled;
  elements.sessionReferenceButton.classList.toggle("hidden", assistant);
  elements.sessionReferenceButton.disabled = assistant || contextDisabled;
  elements.sessionAttachmentInput.accept = assistant ? "image/*" : "";
  elements.sessionAttachmentButtonLabel.textContent = t(assistant ? "添加图片" : "添加附件");
  if (contextDisabled) {
    closeSessionContextMenu();
  }
  resizeSessionPromptInput();
  updateSessionQuickPromptAvailability();
  sessionRuntimeConfigController.render(session);
  renderSessionContextWindowUsage(session);
  sessionPermissionController.render(session);
}

function renderSessionContextWindowUsage(session) {
  const percentage = session
    ? contextWindowUsagePercent(
        state.sessionTokenUsage?.lastEventTokens,
        state.sessionTokenUsage?.modelContextWindow,
      )
    : null;
  const visible = percentage !== null;
  elements.sessionContextUsage.classList.toggle("hidden", !visible);
  elements.sessionContextUsage.setAttribute("aria-hidden", visible ? "false" : "true");
  elements.sessionContextUsage.classList.toggle(
    "is-warning",
    visible && percentage >= 60 && percentage < 80,
  );
  elements.sessionContextUsage.classList.toggle(
    "is-danger",
    visible && percentage >= 80,
  );
  if (!visible) {
    elements.sessionRuntimeConfigButton.setAttribute("aria-label", t("运行配置"));
    return;
  }

  const label = tf("上下文已用 {percentage}%", { percentage });
  elements.sessionContextUsage.title = label;
  elements.sessionContextUsagePercent.textContent = `${percentage}%`;
  elements.sessionContextUsageProgress.style.setProperty(
    "--session-context-usage-progress-offset",
    String(100 - percentage),
  );
  elements.sessionRuntimeConfigButton.setAttribute(
    "aria-label",
    tf("运行配置，{detail}", { detail: label }),
  );
}

function sessionPlanStatusLabel(status) {
  if (status === "completed") {
    return t("已完成");
  }
  if (status === "inProgress") {
    return t("进行中");
  }
  return t("待处理");
}

function renderSessionPlanStep(step, options = {}) {
  const statusClass = step.status === "inProgress" ? "in-progress" : step.status;
  const row = el(
    "div",
    `session-plan-step ${statusClass}${options.compact ? " compact" : ""}`,
  );
  row.setAttribute("role", "listitem");
  const marker = el("span", "session-plan-step-marker");
  marker.setAttribute("aria-hidden", "true");
  const stepText = el("span", "session-plan-step-text", step.step);
  stepText.title = step.step;
  const status = el("span", "session-plan-step-status", sessionPlanStatusLabel(step.status));
  row.append(marker, stepText, status);
  return row;
}

function renderSessionPlanPanel() {
  const session = selectedSession();
  const snapshot = state.sessionPlanSnapshot;
  const terminal = ["completed", "failed", "cancelled"].includes(session?.status);
  const hidden = !session
    || isAssistantSession(session)
    || !snapshot
    || snapshot.isCompleted
    || terminal;
  if (
    elements.sessionPlanPanel.rcodexPlanSnapshot === snapshot
    && elements.sessionPlanPanel.rcodexPlanCollapsed === state.sessionPlanCollapsed
    && elements.sessionPlanPanel.rcodexPlanHidden === hidden
  ) {
    return;
  }

  elements.sessionPlanPanel.rcodexPlanSnapshot = snapshot;
  elements.sessionPlanPanel.rcodexPlanCollapsed = state.sessionPlanCollapsed;
  elements.sessionPlanPanel.rcodexPlanHidden = hidden;
  elements.sessionPlanPanel.classList.toggle("hidden", hidden);
  if (hidden) {
    return;
  }

  const totalCount = Math.max(1, Number(snapshot.totalCount || snapshot.steps.length));
  const completedCount = Math.min(totalCount, Math.max(0, Number(snapshot.completedCount || 0)));
  const percentage = Math.round((completedCount / totalCount) * 100);
  elements.sessionPlanProgress.textContent = `${completedCount} / ${totalCount}`;
  elements.sessionPlanProgressTrack.setAttribute("aria-valuemax", String(totalCount));
  elements.sessionPlanProgressTrack.setAttribute("aria-valuenow", String(completedCount));
  elements.sessionPlanProgressTrack.setAttribute(
    "aria-valuetext",
    tf("已完成 {completed} 项，共 {total} 项", {
      completed: completedCount,
      total: totalCount,
    }),
  );
  elements.sessionPlanProgressBar.style.width = `${percentage}%`;

  const collapsed = state.sessionPlanCollapsed;
  const toggleLabel = t(collapsed ? "展开计划" : "收起计划");
  elements.sessionPlanToggle.setAttribute("aria-expanded", collapsed ? "false" : "true");
  elements.sessionPlanToggle.setAttribute("aria-label", toggleLabel);
  elements.sessionPlanToggle.title = toggleLabel;
  elements.sessionPlanToggle.classList.toggle("is-expanded", !collapsed);
  elements.sessionPlanPanel.classList.toggle("is-expanded", !collapsed);
  elements.sessionPlanSteps.classList.toggle("hidden", collapsed);

  const activeStep = snapshot.activeStep || snapshot.steps[0];
  elements.sessionPlanActiveStep.textContent = activeStep?.step || t("计划");
  elements.sessionPlanActiveStep.title = activeStep?.step || "";
  elements.sessionPlanToggle.setAttribute("aria-label", `${toggleLabel} · ${activeStep?.step || ""} · ${completedCount}/${totalCount}`);
  clearNode(elements.sessionPlanSteps);
  if (collapsed) return;
  for (const step of snapshot.steps) {
    elements.sessionPlanSteps.append(renderSessionPlanStep(step));
  }
}

function sessionAgentStatusLabel(status) {
  if (status === "running") {
    return t("执行中");
  }
  if (status === "waitingApproval") {
    return t("等待授权");
  }
  if (status === "interrupted") {
    return t("已中断");
  }
  if (status === "completed") {
    return t("已完成");
  }
  if (status === "failed") {
    return t("失败");
  }
  return t("待处理");
}

function renderSessionAgentAvatar(agent) {
  const seed = `${agent.id}:${agent.name}`;
  const avatar = el(
    "span",
    `session-agent-avatar tone-${sessionPixelAvatarTone(seed)}`,
  );
  avatar.setAttribute("aria-hidden", "true");
  for (const filled of sessionPixelAvatarCells(seed)) {
    avatar.append(el("i", filled ? "filled" : ""));
  }
  return avatar;
}

let sessionSubagentStopController;
function subagentStopController() {
  sessionSubagentStopController ??= createConsoleSubagentStopController({
    requestJson, confirmAction: (options) => confirmDialogController.confirmAction(options),
    notify: showSessionNotice, render: () => { renderSessionAgentPanel(); renderSessionAgentDetail(); }, t,
  });
  return sessionSubagentStopController;
}

function sessionAgentStopButton(agent) {
  const status = subagentStopController().status(agent?.threadId);
  if (!status || !["running", "waitingApproval"].includes(agent?.status)) return null;
  const button = el("button", "ghost-button session-agent-stop");
  button.append(createAgentIcon(document, "stop"));
  labelAgentIcon(button, t(status === "pending" ? "正在停止" : "停止"));
  button.type = "button";
  button.disabled = status === "pending";
  button.setAttribute("aria-busy", String(status === "pending"));
  button.addEventListener("click", () => void subagentStopController().stop([agent.threadId]));
  return button;
}

let sessionAgentRelationships;
function agentRelationships() {
  sessionAgentRelationships ??= createAgentRelationships({
    document, list: elements.sessionMessageList, t, avatar: renderSessionAgentAvatar,
    statusIcon: (status, seed) => renderSessionPixelStatus(document, status, seed),
    statusLabel: sessionAgentStatusLabel, formatDateTime, stopController: subagentStopController,
    openDetail: (agent) => void openSessionAgentDetail(agent),
  });
  return sessionAgentRelationships;
}

let sessionAgentDisplayCache;
function sessionAgentDisplayAgents() {
  const session = selectedSession();
  const events = state.sessionEvents || [];
  const snapshot = state.sessionSubagentSnapshot;
  const previous = sessionAgentDisplayCache;
  // 空会话首次渲染时双方 session 都为空，必须先确认缓存存在。
  if (previous && previous.session === session?.id && previous.provider === session?.provider && previous.events === events
    && previous.length === events.length && previous.snapshot === snapshot) return previous.agents;
  // 与 App 一致：历史和实时快照先统一按 revision 合并，最后才恢复旧任务父锚。
  // 子 turn 更新不代表换父调用；不能直接覆盖对象或继承提前恢复的兼容锚。
  const replay = events.slice(-10000);
  if (snapshot) replay.push({
    type: "session-subagents-updated",
    sessionId: snapshot.sessionId,
    timestamp: snapshot.updatedAt,
    payload: { ...snapshot, agents: (snapshot.agents || []).slice(-200) },
  });
  const result = sessionSubagentSnapshotFromEvents(replay, { limit: 200, provider: session?.provider })?.agents || [];
  sessionAgentDisplayCache = { session: session?.id, provider: session?.provider, events, length: events.length, snapshot, agents: result };
  return result;
}

function renderSessionAgentPanel() {
  const session = selectedSession();
  const snapshot = state.sessionSubagentSnapshot;
  const displayAgents = sessionAgentDisplayAgents();
  subagentStopController().sync(session?.provider === "claude-code" ? session.id : "", snapshot?.agents || []);
  const hidden = !session || isAssistantSession(session) || displayAgents.length === 0;
  elements.sessionAgentPanel.classList.toggle("hidden", hidden);
  elements.sessionAgentPanel.classList.add("is-compact");
  if (hidden || elements.sessionAgentPanel.dataset.session !== session?.id) {
    elements.sessionAgentBody.classList.add("hidden");
  }
  elements.sessionAgentPanel.dataset.session = session?.id || "";
  elements.sessionAgentToggle.title = t("查看 Agent 任务关系");
  if (!hidden) {
    const preview = displayAgents.slice(0, 3);
    const key = JSON.stringify(preview.map((a) => [a.id, a.name]));
    const faces = elements.sessionAgentToggle.querySelector(".agent-directory-faces");
    if (faces && faces.dataset.key !== key) {
      faces.replaceChildren(...preview.map(renderSessionAgentAvatar));
      faces.dataset.key = key;
    }
    elements.sessionAgentSummary.textContent = String(displayAgents.length);
    elements.sessionAgentToggle.setAttribute("aria-label", `${t("查看 Agent 任务关系")} · ${displayAgents.length}`);
  }
  agentRelationships().sync(session?.id || "", hidden ? [] : displayAgents, { history: true });
  const unplacedCount = agentRelationships().navigation(elements.sessionAgentBody);
  elements.sessionAgentPanel.dataset.unplaced = String(unplacedCount);
  if (hidden) elements.sessionAgentBody.classList.add("hidden");
  elements.sessionAgentToggle.setAttribute("aria-expanded", String(!elements.sessionAgentBody.classList.contains("hidden")));
  elements.sessionAgentToggle.setAttribute("aria-controls", "sessionAgentBody");
}

function activeSessionAgentDetail() {
  const agents = state.sessionSubagentSnapshot?.agents || [];
  return agents.find((agent) => (
    agent.id === state.sessionAgentDetailAgentId
    || agent.threadId === state.sessionAgentDetailThreadId
  )) || state.sessionAgentDetailAgent;
}

function sessionAgentDetailMeta(agent) {
  if (!agent) {
    return "";
  }
  const activityTime = formatDateTime(agent.lastActivityAt || agent.updatedAt);
  return [
    sessionAgentStatusLabel(agent.status),
    agent.task || "",
    activityTime === "--" ? "" : activityTime,
  ].filter(Boolean).join(" · ");
}

function resetSessionAgentDetailState() {
  state.sessionAgentDetailOpen = false;
  state.sessionAgentDetailSessionId = "";
  state.sessionAgentDetailThreadId = "";
  state.sessionAgentDetailAgentId = "";
  state.sessionAgentDetailAgent = null;
  state.sessionAgentDetailEvents = [];
  state.sessionAgentDetailPendingEvents = [];
  state.sessionAgentDetailLoading = false;
  state.sessionAgentDetailLoadingOlder = false;
  state.sessionAgentDetailHasMore = false;
  state.sessionAgentDetailNextBefore = "";
  state.sessionAgentDetailAtLatest = true;
  state.sessionAgentDetailError = "";
  state.sessionAgentDetailRequestId += 1;
}

function closeSessionAgentDetail(options = {}) {
  if (!state.sessionAgentDetailOpen && elements.sessionAgentDetailDrawer.classList.contains("hidden")) {
    return;
  }
  resetSessionAgentDetailState();
  renderSessionAgentDetail();
  if (options.restoreFocus !== false) {
    elements.sessionAgentToggle?.focus();
  }
}

function renderSessionAgentDetail() {
  const open = !isAssistantSession(selectedSession())
    && state.sessionAgentDetailOpen
    && state.sessionAgentDetailSessionId === state.selectedSessionId;
  elements.sessionAgentDetailDrawer.classList.toggle("hidden", !open);
  elements.sessionAgentDetailDrawer.setAttribute("aria-hidden", open ? "false" : "true");
  syncSessionInspectorState();
  if (!open) {
    clearNode(elements.sessionAgentDetailBody);
    elements.sessionAgentDetailHistory.classList.add("hidden");
    elements.sessionAgentDetailLatest.classList.add("hidden");
    return;
  }

  const agent = activeSessionAgentDetail();
  if (agent) {
    state.sessionAgentDetailAgent = agent;
  }
  elements.sessionAgentDetailTitle.textContent = agent?.name || "Agent";
  elements.sessionAgentDetailMeta.textContent = sessionAgentDetailMeta(agent);
  elements.sessionAgentDetailClose.parentElement.querySelector(".session-agent-stop")?.remove();
  const stop = sessionAgentStopButton(agent);
  if (stop) elements.sessionAgentDetailClose.before(stop);

  const showHistory = state.sessionAgentDetailLoadingOlder
    || state.sessionAgentDetailHasMore
    || (Boolean(state.sessionAgentDetailError) && state.sessionAgentDetailEvents.length > 0);
  elements.sessionAgentDetailHistory.classList.toggle("hidden", !showHistory);
  elements.sessionAgentDetailLoadOlder.disabled = state.sessionAgentDetailLoadingOlder;
  elements.sessionAgentDetailLoadOlder.textContent = t(state.sessionAgentDetailLoadingOlder
    ? "加载中"
    : state.sessionAgentDetailError
      ? "重试加载更早内容"
      : "加载更早内容");
  const hasPending = state.sessionAgentDetailPendingEvents.length > 0;
  elements.sessionAgentDetailLatest.classList.toggle(
    "hidden",
    state.sessionAgentDetailAtLatest && !hasPending,
  );
  elements.sessionAgentDetailLatest.textContent = hasPending
    ? tf("回到最新 · {count}", { count: state.sessionAgentDetailPendingEvents.length })
    : t("回到最新");

  if (state.sessionAgentDetailLoading && state.sessionAgentDetailEvents.length === 0) {
    elements.sessionAgentDetailBody.replaceChildren(emptyState(t("正在加载执行记录")));
    return;
  }
  if (state.sessionAgentDetailError && state.sessionAgentDetailEvents.length === 0) {
    const error = emptyState(state.sessionAgentDetailError);
    const retry = el("button", "ghost-button", t("重试"));
    retry.type = "button";
    retry.addEventListener("click", () => void loadLatestSessionAgentDetailEvents());
    error.append(retry);
    elements.sessionAgentDetailBody.replaceChildren(error);
    return;
  }

  const views = sessionConversationEntries(
    applyFileChangeSummaries(sessionMessageViews(state.sessionAgentDetailEvents)),
    {
      sessionStatus: agent?.status || "",
      turnSpeeds: collectTurnSpeeds(state.sessionAgentDetailEvents),
    },
  );
  if (views.length === 0) {
    elements.sessionAgentDetailBody.replaceChildren(
      emptyState(agent?.error || agent?.result || agent?.activitySummary || t("暂无执行记录")),
    );
    return;
  }
  let list = elements.sessionAgentDetailBody.querySelector(":scope > .session-message-list");
  if (!list) {
    list = el("div", "session-message-list session-agent-detail-message-list");
    elements.sessionAgentDetailBody.replaceChildren(list);
  }
  reconcileSessionMessageRows(list, views, { readOnly: true });
}

async function loadLatestSessionAgentDetailEvents() {
  const sessionId = state.sessionAgentDetailSessionId;
  const threadId = state.sessionAgentDetailThreadId;
  if (!state.sessionAgentDetailOpen || !sessionId || !threadId || state.sessionAgentDetailLoading) {
    return;
  }
  state.sessionAgentDetailLoadingOlder = false;
  state.sessionAgentDetailLoading = true;
  state.sessionAgentDetailError = "";
  state.sessionAgentDetailRequestId += 1;
  const requestId = state.sessionAgentDetailRequestId;
  renderSessionAgentDetail();
  try {
    const payload = await requestJson(
      `/sessions/${encodeURIComponent(sessionId)}/subagents/${encodeURIComponent(threadId)}/events?limit=${SUBAGENT_DETAIL_FETCH_LIMIT}`,
    );
    if (
      !state.sessionAgentDetailOpen
      || state.sessionAgentDetailSessionId !== sessionId
      || state.sessionAgentDetailThreadId !== threadId
      || state.sessionAgentDetailRequestId !== requestId
    ) {
      return;
    }
    state.sessionAgentDetailAgent = payload.agent || state.sessionAgentDetailAgent;
    state.sessionAgentDetailEvents = mergeSubagentDetailEvents(
      payload.events || [],
      state.sessionAgentDetailPendingEvents,
    );
    state.sessionAgentDetailPendingEvents = [];
    state.sessionAgentDetailHasMore = payload.hasMore === true
      && Boolean(String(payload.nextBefore || "").trim());
    state.sessionAgentDetailNextBefore = state.sessionAgentDetailHasMore
      ? String(payload.nextBefore || "").trim()
      : "";
    state.sessionAgentDetailAtLatest = true;
    state.sessionAgentDetailError = "";
    renderSessionAgentDetail();
    requestAnimationFrame(() => {
      elements.sessionAgentDetailBody.scrollTop = elements.sessionAgentDetailBody.scrollHeight;
    });
  } catch (error) {
    if (state.sessionAgentDetailRequestId === requestId) {
      state.sessionAgentDetailError = error instanceof Error ? error.message : t("加载子 Agent 记录失败");
      renderSessionAgentDetail();
    }
  } finally {
    if (state.sessionAgentDetailRequestId === requestId) {
      state.sessionAgentDetailLoading = false;
      renderSessionAgentDetail();
    }
  }
}

async function loadOlderSessionAgentDetailEvents() {
  const sessionId = state.sessionAgentDetailSessionId;
  const threadId = state.sessionAgentDetailThreadId;
  const cursor = state.sessionAgentDetailNextBefore;
  if (
    !state.sessionAgentDetailOpen
    || !sessionId
    || !threadId
    || !cursor
    || !state.sessionAgentDetailHasMore
    || state.sessionAgentDetailLoading
    || state.sessionAgentDetailLoadingOlder
  ) {
    return;
  }
  const viewport = {
    scrollTop: elements.sessionAgentDetailBody.scrollTop,
    scrollHeight: elements.sessionAgentDetailBody.scrollHeight,
  };
  state.sessionAgentDetailLoadingOlder = true;
  state.sessionAgentDetailError = "";
  state.sessionAgentDetailRequestId += 1;
  const requestId = state.sessionAgentDetailRequestId;
  renderSessionAgentDetail();
  try {
    const payload = await requestJson(
      `/sessions/${encodeURIComponent(sessionId)}/subagents/${encodeURIComponent(threadId)}/events?before=${encodeURIComponent(cursor)}&limit=${SUBAGENT_DETAIL_FETCH_LIMIT}`,
    );
    if (
      !state.sessionAgentDetailOpen
      || state.sessionAgentDetailSessionId !== sessionId
      || state.sessionAgentDetailThreadId !== threadId
      || state.sessionAgentDetailRequestId !== requestId
    ) {
      return;
    }
    state.sessionAgentDetailAgent = payload.agent || state.sessionAgentDetailAgent;
    state.sessionAgentDetailEvents = mergeSubagentDetailEvents(
      payload.events || [],
      state.sessionAgentDetailEvents,
      { retention: "earliest" },
    );
    const nextBefore = String(payload.nextBefore || "").trim();
    state.sessionAgentDetailHasMore = payload.hasMore === true
      && nextBefore.length > 0
      && nextBefore !== cursor;
    state.sessionAgentDetailNextBefore = state.sessionAgentDetailHasMore ? nextBefore : "";
    state.sessionAgentDetailAtLatest = false;
    state.sessionAgentDetailError = "";
    renderSessionAgentDetail();
    elements.sessionAgentDetailBody.scrollTop = compensatedHistoryScrollTop(
      viewport,
      elements.sessionAgentDetailBody.scrollHeight,
    );
  } catch (error) {
    if (state.sessionAgentDetailRequestId === requestId) {
      state.sessionAgentDetailError = error instanceof Error ? error.message : t("加载更早内容失败");
      renderSessionAgentDetail();
    }
  } finally {
    if (state.sessionAgentDetailRequestId === requestId) {
      state.sessionAgentDetailLoadingOlder = false;
      renderSessionAgentDetail();
    }
  }
}

async function openSessionAgentDetail(agent) {
  const sessionId = state.selectedSessionId;
  const threadId = String(agent?.threadId || "").trim();
  if (!sessionId || !threadId) {
    return;
  }
  if (state.sessionSidePanel) closeSessionSidePanel({ restoreFocus: false });
  resetSessionAgentDetailState();
  state.sessionAgentDetailOpen = true;
  state.sessionAgentDetailSessionId = sessionId;
  state.sessionAgentDetailThreadId = threadId;
  state.sessionAgentDetailAgentId = String(agent.id || "");
  state.sessionAgentDetailAgent = agent;
  renderSessionAgentDetail();
  await loadLatestSessionAgentDetailEvents();
}

function appendSessionAgentDetailLiveEvent(message) {
  if (!isSubagentDetailEventFor(
    message,
    state.sessionAgentDetailSessionId,
    state.sessionAgentDetailThreadId,
  )) {
    return;
  }
  const entry = { message };
  if (state.sessionAgentDetailLoading || !state.sessionAgentDetailAtLatest) {
    state.sessionAgentDetailPendingEvents = mergeSubagentDetailEvents(
      state.sessionAgentDetailPendingEvents,
      [entry],
    );
    renderSessionAgentDetail();
    return;
  }
  const nearBottom = elements.sessionAgentDetailBody.scrollHeight
    - elements.sessionAgentDetailBody.scrollTop
    - elements.sessionAgentDetailBody.clientHeight < 80;
  state.sessionAgentDetailEvents = mergeSubagentDetailEvents(
    state.sessionAgentDetailEvents,
    [entry],
  );
  renderSessionAgentDetail();
  if (nearBottom) {
    requestAnimationFrame(() => {
      elements.sessionAgentDetailBody.scrollTop = elements.sessionAgentDetailBody.scrollHeight;
    });
  }
}

function captureSessionMessageViewport(options = {}) {
  return sessionMessageScrollController.capture(options);
}

function restoreSessionMessageViewport(viewport) {
  sessionMessageScrollController.restore(viewport);
}

function setSessionHistoryButtonState(button, options = {}) {
  const stateClass = String(options.state || "").trim();
  const className = stateClass
    ? `session-history-button is-${stateClass}`
    : "session-history-button";
  const text = String(options.text || "");
  const title = String(options.title || "");
  const ariaLabel = String(options.ariaLabel || text || t("历史记录"));
  if (button.className !== className) {
    button.className = className;
  }
  if (button.textContent !== text) {
    button.textContent = text;
  }
  button.disabled = options.disabled === true;
  if (button.title !== title) {
    button.title = title;
  }
  if (button.getAttribute("aria-label") !== ariaLabel) {
    button.setAttribute("aria-label", ariaLabel);
  }
}

function renderSessionHistoryControl() {
  const control = elements.sessionHistoryControl;
  const button = elements.sessionHistoryButton;
  const tab = activeSessionTab();
  if (!control || !button || !tab?.loaded || tab.id !== state.selectedSessionId) {
    control?.classList.add("hidden");
    return;
  }

  control.classList.remove("hidden");
  if (tab.loadingOlderEvents) {
    setSessionHistoryButtonState(button, {
      state: "loading",
      text: "",
      ariaLabel: t("正在加载更早内容..."),
      disabled: true,
    });
    return;
  }
  if (tab.olderEventsError) {
    setSessionHistoryButtonState(button, {
      state: "error",
      text: t("加载失败，点击重试"),
      title: tab.olderEventsError,
    });
    return;
  }
  if (tab.hasMoreOlderEvents && hasOlderSessionCursor(tab)) {
    setSessionHistoryButtonState(button, {
      text: t("加载更早内容"),
      title: t("继续查看更早的会话消息"),
    });
    return;
  }
  setSessionHistoryButtonState(button, {
    state: "complete",
    text: t("已显示全部历史消息"),
    title: t("已到达会话最早消息"),
    disabled: true,
  });
}

function hasOlderSessionCursor(tab) {
  return Boolean(
    String(tab?.nextBefore || "").trim()
    || (
      tab?.agentTimeline?.hasMore
      && String(tab.agentTimeline.nextCursor || "").trim()
    ),
  );
}

function memoryCitationSignature(citation) {
  if (!citation) {
    return "";
  }
  return JSON.stringify({
    sourceThreadCount: citation.sourceThreadCount || 0,
    entries: Array.isArray(citation.entries)
      ? citation.entries.map((entry) => [entry.sourceLabel || "", entry.note || ""])
      : [],
  });
}

function agentContentReferenceSignature(reference) {
  if (!reference?.contentRef) {
    return "";
  }
  return JSON.stringify([
    reference.contentRef,
    Number(reference.totalBytes || 0),
    Number(reference.retainedBytes || 0),
    Number(reference.omittedBytes || 0),
  ]);
}

function turnFileChangesSignature(summary) {
  if (!summary || !Array.isArray(summary.files)) {
    return "";
  }
  return JSON.stringify([
    Number(summary.totalCount || 0),
    Boolean(summary.truncated),
    summary.files.map((file) => [
      file?.path || "",
      file?.status || "unknown",
      Number(file?.insertions || 0),
      Number(file?.deletions || 0),
      file?.updatedAt || "",
    ]),
  ]);
}

// 同一对象引用的签名必然相同；增量渲染时大多数字段沿用旧引用，先比引用可跳过 JSON 序列化。
function sameBySignature(left, right, signature) {
  return left === right || signature(left) === signature(right);
}

function sessionMessageViewsEqual(left, right) {
  if (left === right && left) {
    return true;
  }
  if (!left || !right) {
    return false;
  }
  if (left.kind === "plan" || right.kind === "plan") {
    if (left.kind !== "plan" || right.kind !== "plan") {
      return false;
    }
    const leftSteps = Array.isArray(left.steps) ? left.steps : [];
    const rightSteps = Array.isArray(right.steps) ? right.steps : [];
    return left.id === right.id
      && left.explanation === right.explanation
      && left.completedCount === right.completedCount
      && left.totalCount === right.totalCount
      && left.isCompleted === right.isCompleted
      && left.timestamp === right.timestamp
      && leftSteps.length === rightSteps.length
      && leftSteps.every((step, index) => (
        step.step === rightSteps[index]?.step && step.status === rightSteps[index]?.status
      ));
  }
  if (left.kind === "stage" || right.kind === "stage") {
    if (left.kind !== "stage" || right.kind !== "stage") {
      return false;
    }
    const leftEvents = Array.isArray(left.events) ? left.events : [];
    const rightEvents = Array.isArray(right.events) ? right.events : [];
    return left.id === right.id
      && left.turnFileCount === right.turnFileCount
      && sameBySignature(left.turnFileChanges, right.turnFileChanges, turnFileChangesSignature)
      && left.startedAtMs === right.startedAtMs
      && left.elapsedMs === right.elapsedMs
      && left.isCurrent === right.isCurrent
      && left.status === right.status
      && (left.assistant || right.assistant
        ? sessionMessageViewsEqual(left.assistant, right.assistant)
        : true)
      && leftEvents.length === rightEvents.length
      && leftEvents.every((event, index) => sessionMessageViewsEqual(event, rightEvents[index]));
  }
  if (
    left.kind !== right.kind
    || left.label !== right.label
    || left.text !== right.text
    || left.timestamp !== right.timestamp
    || left.markdown !== right.markdown
    || left.streaming !== right.streaming
    || left.textTruncated !== right.textTruncated
    || left.assistantPhase !== right.assistantPhase
    || left.turnId !== right.turnId
    || left.callId !== right.callId
    || left.agentLaunch !== right.agentLaunch
    || left.branchTurnId !== right.branchTurnId
    || left.branchSessionId !== right.branchSessionId
    || left.branchLocale !== right.branchLocale
    || left.sessionStatus !== right.sessionStatus
    || JSON.stringify(left.request) !== JSON.stringify(right.request)
    || left.turnFileCount !== right.turnFileCount
    || !sameBySignature(left.turnFileChanges, right.turnFileChanges, turnFileChangesSignature)
    || left.turnSpeed?.tokensPerSecond !== right.turnSpeed?.tokensPerSecond
    || left.turnSpeed?.outputTokens !== right.turnSpeed?.outputTokens
    || left.turnSpeed?.generationMs !== right.turnSpeed?.generationMs
    || left.turnSpeed?.totalMs !== right.turnSpeed?.totalMs
    || left.turnSpeed?.nonLlmMs !== right.turnSpeed?.nonLlmMs
    || left.turnSpeed?.ttftMs !== right.turnSpeed?.ttftMs
    || left.tone !== right.tone
    // 拒绝元数据可能晚于工具终态到达，不能复用缺少权限提示的旧节点。
    || Boolean(left.permissionDenied) !== Boolean(right.permissionDenied)
    || left.permissionDenied?.mode !== right.permissionDenied?.mode
    || left.permissionDenied?.reason !== right.permissionDenied?.reason
    || left.permissionDenied?.source !== right.permissionDenied?.source
    || !sameBySignature(left.agentContent, right.agentContent, agentContentReferenceSignature)
    || !sameBySignature(left.contentBlocks, right.contentBlocks, assistantContentBlocksSignature)
    || !sameBySignature(left.memoryCitation, right.memoryCitation, memoryCitationSignature)
    || generatedImageViewSignature(left) !== generatedImageViewSignature(right)
    || scheduleDraftViewSignature(left) !== scheduleDraftViewSignature(right)
    || scheduleRunResultViewSignature(left) !== scheduleRunResultViewSignature(right)
    || messageContextSignature(left) !== messageContextSignature(right)
  ) {
    return false;
  }
  const leftDetails = Array.isArray(left.details) ? left.details : [];
  const rightDetails = Array.isArray(right.details) ? right.details : [];
  if (leftDetails.length !== rightDetails.length) {
    return false;
  }
  return leftDetails.every((detail, index) => {
    const other = rightDetails[index];
    return detail.title === other?.title
      && detail.field === other?.field
      && detail.body === other?.body
      && detail.format === other?.format
      && detail.expanded === other?.expanded
      && agentContentReferenceSignature(detail.agentContent)
        === agentContentReferenceSignature(other?.agentContent);
  });
}

async function loadSessionMessageImage(view, relativePath) {
  if (!view?.sessionId || view.sessionId !== state.selectedSessionId) {
    throw new Error(t("会话已切换"));
  }
  return markdownController.loadSessionImage(view.sessionId, { path: relativePath });
}

function removeActiveInlineVisualization(record) {
  const index = activeInlineVisualizationFrames.indexOf(record);
  if (index >= 0) {
    activeInlineVisualizationFrames.splice(index, 1);
  }
}

function deactivateInlineVisualization(record, message = "") {
  record.controller?.abort();
  pendingInlineVisualizationLoads.delete(record);
  if (record.frame) {
    record.frame.srcdoc = "";
    record.frame.remove();
    record.frame = null;
  }
  removeActiveInlineVisualization(record);
  record.card?.classList.remove("is-loading", "is-open", "is-error");
  if (record.button?.isConnected) {
    record.button.disabled = false;
    record.button.textContent = t("打开预览");
  }
  if (record.status?.isConnected) {
    record.status.textContent = message;
  }
}

function disposeInlineVisualizations(sessionId = "") {
  closeReplyPreview();
  for (const record of [...pendingInlineVisualizationLoads, ...activeInlineVisualizationFrames]) {
    if (!sessionId || record.sessionId === sessionId) {
      deactivateInlineVisualization(record);
    }
  }
}

function pruneInlineVisualizations() {
  for (const record of [...activeInlineVisualizationFrames]) {
    if (!record.card?.isConnected) {
      deactivateInlineVisualization(record);
    }
  }
}

async function openInlineVisualization(record) {
  if (
    record.loading
    || !record.sessionId
    || record.sessionId !== state.selectedSessionId
  ) {
    return;
  }
  if (record.frame) {
    deactivateInlineVisualization(record);
    return;
  }

  record.loading = true;
  record.controller = new AbortController();
  pendingInlineVisualizationLoads.add(record);
  record.card.classList.add("is-loading");
  record.card.classList.remove("is-error");
  record.button.disabled = true;
  record.button.textContent = t("加载中");
  record.status.textContent = t("正在准备安全预览");

  try {
    const params = new URLSearchParams({ path: record.block.file });
    const payload = await requestJson(
      `/sessions/${encodeURIComponent(record.sessionId)}/visualizations?${params.toString()}`,
      { signal: record.controller.signal },
    );
    if (record.sessionId !== state.selectedSessionId || !record.card.isConnected) {
      return;
    }
    const visualization = payload?.visualization || {};
    if (typeof visualization.html !== "string") {
      throw new Error(t("可视化内容无效"));
    }

    pruneInlineVisualizations();
    while (activeInlineVisualizationFrames.length >= MAX_ACTIVE_INLINE_VISUALIZATIONS) {
      deactivateInlineVisualization(
        activeInlineVisualizationFrames[0],
        t("预览已暂停，可重新打开"),
      );
    }

    const frame = document.createElement("iframe");
    frame.className = "inline-visualization-frame";
    frame.title = tf("{name} 可视化预览", {
      name: visualization.displayName || record.block.displayName,
    });
    frame.setAttribute("sandbox", "allow-scripts");
    frame.setAttribute("referrerpolicy", "no-referrer");
    frame.setAttribute("loading", "lazy");
    frame.srcdoc = visualization.html;
    record.frame = frame;
    activeInlineVisualizationFrames.push(record);
    record.preview.replaceChildren(frame);
    record.card.classList.add("is-open");
    record.button.disabled = false;
    record.button.textContent = t("关闭预览");
    record.status.textContent = t("本地沙箱预览");
  } catch (error) {
    if (error?.name === "AbortError") {
      return;
    }
    record.card.classList.add("is-error");
    record.button.disabled = false;
    record.button.textContent = t("重试");
    record.status.textContent = error instanceof Error ? error.message : t("预览加载失败");
  } finally {
    record.loading = false;
    record.card.classList.remove("is-loading");
    pendingInlineVisualizationLoads.delete(record);
    record.controller = null;
  }
}

function renderInlineVisualizationCard(view, block) {
  const card = el("section", "inline-visualization-card");
  const heading = el("div", "inline-visualization-heading");
  const identity = el("div", "inline-visualization-identity");
  identity.append(
    el("strong", "", block.displayName),
    el("span", "", t("交互式 HTML 可视化")),
  );
  const button = el("button", "inline-visualization-toggle", t("打开预览"));
  button.type = "button";
  const status = el("span", "inline-visualization-status", t("按需加载，不访问网络"));
  const preview = el("div", "inline-visualization-preview");
  const record = {
    block,
    button,
    card,
    controller: null,
    frame: null,
    loading: false,
    preview,
    sessionId: view.sessionId,
    status,
  };
  button.addEventListener("click", () => void openInlineVisualization(record));
  heading.append(identity, button);
  card.append(heading, status, preview);
  return card;
}

function renderAssistantMessageContent(view) {
  const blocks = normalizeAssistantContentBlocks(view.contentBlocks);
  const options = {allowHtmlPreview: assistantAllowsHtml(view)};
  if (blocks.length === 0) {
    return renderMarkdown(view.text, options);
  }
  const content = el("div", "assistant-content-blocks");
  for (const block of blocks) {
    content.append(
      block.type === "markdown"
        ? renderMarkdown(block.text, options)
        : renderInlineVisualizationCard(view, block),
    );
  }
  return content;
}

const agentContentViewController = createAgentContentViewController({
  document,
  globalScope: window,
  pageBytes: AGENT_CONTENT_PAGE_BYTES,
  maxViewBytes: AGENT_CONTENT_VIEW_MAX_BYTES,
  selectedSessionId: () => state.selectedSessionId,
  sessionTabFor: (sessionId) => sessionTabFor(sessionId),
  requestJson: (...args) => requestJson(...args),
  requestBlob: (...args) => requestBlob(...args),
  t,
  tf,
  formatBytes,
  clearNode,
  el,
  renderMarkdown,
  renderAssistantMessageContent,
});

function createSessionProcessIcon(className = "") {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.8");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.className.baseVal = className;
  const paths = [
    "M9.5 4A2.5 2.5 0 0 0 7 6.5v.3a2.5 2.5 0 0 0-1.5 4.6v.2A2.5 2.5 0 0 0 7 16.2v.3a2.5 2.5 0 0 0 5 0V7a3 3 0 0 0-2.5-3Z",
    "M14.5 4A2.5 2.5 0 0 1 17 6.5v.3a2.5 2.5 0 0 1 1.5 4.6v.2a2.5 2.5 0 0 1-1.5 4.6v.3a2.5 2.5 0 0 1-5 0V7a3 3 0 0 1 2.5-3Z",
    "M9 10h.01",
    "M15 10h.01",
    "M8.5 14h7",
  ];
  for (const pathData of paths) {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", pathData);
    svg.append(path);
  }
  return svg;
}

function createSessionChevronIcon(className = "") {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.className.baseVal = className;
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "m9 18 6-6-6-6");
  svg.append(path);
  return svg;
}

function renderSessionMemoryCitationEntries(citation, container) {
  clearNode(container);
  const entries = el("ul", "session-memory-citation-entries");
  for (const item of citation.entries || []) {
    entries.append(el("li", "", item.note || ""));
  }
  container.append(entries);
}

function renderSessionMemoryCitation(view) {
  const citation = view.memoryCitation;
  const section = el("section", "session-memory-citation");
  const toggle = el("button", "session-memory-citation-toggle");
  toggle.type = "button";
  const preferenceKey = `memory:${view.id || view.timestamp || "assistant"}`;
  let expanded = state.expandedSessionEventIds.has(preferenceKey);
  const sourceCount = Number(citation.sourceThreadCount || 0);
  const label = sourceCount > 0
    ? tf("引用了历史记忆 · {count} 个来源会话", { count: sourceCount })
    : t("引用了历史记忆");
  toggle.append(
    createSessionProcessIcon("session-memory-citation-icon"),
    el("span", "session-memory-citation-label", label),
    createSessionChevronIcon("session-memory-citation-chevron"),
  );
  toggle.setAttribute("aria-expanded", expanded ? "true" : "false");

  const body = el("div", "session-memory-citation-body");
  body.hidden = !expanded;
  if (expanded) {
    renderSessionMemoryCitationEntries(citation, body);
  }
  toggle.addEventListener("click", () => {
    expanded = !expanded;
    toggle.setAttribute("aria-expanded", expanded ? "true" : "false");
    body.hidden = !expanded;
    if (expanded) {
      state.expandedSessionEventIds.add(preferenceKey);
      renderSessionMemoryCitationEntries(citation, body);
    } else {
      state.expandedSessionEventIds.delete(preferenceKey);
      clearNode(body);
    }
  });
  section.append(toggle, body);
  return section;
}

function appendSessionMemoryCitation(container, view) {
  if (view?.memoryCitation?.entries?.length) {
    container.append(renderSessionMemoryCitation(view));
  }
}

function sessionMessageDomKey(view, index) {
  return String(view.id || `${view.kind || "message"}-${view.timestamp || index}-${index}`);
}

function createSessionMessageActionIcon(kind) {
  if (kind === "branch") return createConsoleBranchIcon(document);
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.8");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  const paths = kind === "copy"
    ? [
        "M8 8h11a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2Z",
        "M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3",
      ]
    : [
        "M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497Z",
        "m15 5 4 4",
      ];
  for (const pathData of paths) {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", pathData);
    svg.append(path);
  }
  return svg;
}

function createSessionMessageActionButton(kind, label, action) {
  const button = el("button", `session-message-action-button ${kind}`);
  button.type = "button";
  button.title = label;
  button.setAttribute("aria-label", label);
  button.append(createSessionMessageActionIcon(kind));
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    action();
  });
  return button;
}

function reuseSessionMessageText(value) {
  const text = String(value || "");
  const tab = activeSessionTab();
  if (!text.trim() || !tab || tab.id !== state.selectedSessionId || !elements.sessionPromptInput) {
    return;
  }
  tab.draft = text;
  elements.sessionPromptInput.value = text;
  resizeSessionPromptInput();
  renderSessionComposerAction();
  elements.sessionPromptInput.focus({ preventScroll: true });
  elements.sessionPromptInput.setSelectionRange(text.length, text.length);
}

function renderSessionMessageActions(view, options = {}) {
  const actions = el("span", "session-message-actions");
  const copy = createSessionMessageActionButton("copy", t("复制消息"), () => {
    copyText(view.text || "");
  });
  actions.append(copy);
  if (!options.readOnly && view.branchTurnId) {
    const branch = createSessionMessageActionButton("branch", sessionBranchView.t("从这里分支"), () => {
      const session = selectedSession();
      if (session?.id === view.branchSessionId) void sessionBranchController.choose(session, view.branchTurnId);
    });
    branch.dataset.sessionBranch = view.branchTurnId;
    branch.disabled = sessionBranchController.snapshot().busy;
    actions.append(branch);
  }
  if (options.readOnly) {
    return actions;
  }
  const edit = createSessionMessageActionButton("edit", t("修改后发送"), () => {
    reuseSessionMessageText(view.text || "");
  });
  actions.append(edit);
  return actions;
}

function sessionTurnFileExpansionKey(view) {
  return `turn-files:${String(view?.turnId || view?.id || view?.timestamp || "unknown")}`;
}

function renderSessionTurnFileList(view) {
  if (!view?.turnFileChanges) {
    return null;
  }
  const tab = activeSessionTab();
  const expansionKey = sessionTurnFileExpansionKey(view);
  const createList = (currentView) => {
    const expanded = Boolean(tab?.expandedTurnFileLists?.has(expansionKey));
    let list = null;
    list = renderSessionTurnFiles({
      document,
      summary: currentView.turnFileChanges,
      expanded,
      t,
      tf,
      onToggle: () => {
        if (!tab) return;
        if (tab.expandedTurnFileLists.has(expansionKey)) {
          tab.expandedTurnFileLists.delete(expansionKey);
        } else {
          tab.expandedTurnFileLists.add(expansionKey);
        }
        const replacement = createList(list?.rcodexTurnFileView || currentView);
        if (replacement && list?.isConnected) {
          list.replaceWith(replacement);
        }
      },
      onOpenFile: (file) => openSessionChangesWorkbench(file.path),
      onReviewAll: () => openSessionChangesWorkbench(),
    });
    if (list) {
      // DOM 复用时仍保留最新摘要，避免随后展开隐藏文件读取旧数据。
      list.rcodexTurnFileView = currentView;
    }
    return list;
  };
  return createList(view);
}

function appendSessionTurnFileList(container, view) {
  const list = renderSessionTurnFileList(view);
  if (list) container.append(list);
}

function syncSessionStageTurnFiles(stage, view) {
  const currentList = stage?.querySelector(":scope > .session-turn-files");
  const count = stage?.querySelector(":scope > .session-turn-file-count");
  const tab = activeSessionTab();
  const expansionKey = sessionTurnFileExpansionKey(view);
  const expanded = Boolean(tab?.expandedTurnFileLists?.has(expansionKey));
  const nextSignature = view?.turnFileChanges
    ? turnFileListRenderSignature(view.turnFileChanges, expanded)
    : "";
  if (currentList?.rcodexTurnFileRenderSignature === nextSignature) {
    currentList.rcodexTurnFileView = view;
    count?.remove();
    return;
  }
  const nextList = renderSessionTurnFileList(view);
  if (nextList) {
    count?.remove();
    if (currentList) currentList.replaceWith(nextList);
    else stage.append(nextList);
    return;
  }
  currentList?.remove();
  if (Number.isInteger(view.turnFileCount)) {
    const label = tf("本轮修改 {count} 个文件", { count: view.turnFileCount });
    if (count) count.textContent = label;
    else stage.append(el("span", "session-turn-file-count", label));
  } else {
    count?.remove();
  }
}

function renderSessionStageAssistant(view, options = {}) {
  const container = el("div", "session-stage-assistant");
  const bubble = el("div", "session-message-bubble");
  if (view.markdown) {
    agentContentViewController.appendAssistantContent(bubble, view);
  } else {
    bubble.textContent = view.text || "";
  }
  appendSessionMemoryCitation(bubble, view);
  const meta = el("div", "session-message-meta");
  meta.append(el("span", "", `${view.streaming ? `${t("生成中")} · ` : ""}${messageTimestamp(view)}`));
  meta.append(renderSessionMessageActions(view, options));
  if (Number.isInteger(view.turnFileCount)) {
    meta.append(el("span", "session-turn-file-count", tf("本轮修改 {count} 个文件", { count: view.turnFileCount })));
  }
  container.append(bubble, meta);
  appendSessionTurnFileList(container, view);
  return container;
}

// 阶段原地更新时同步顶部助手气泡：阶段内的说明文字也会流式增长，不能停留在首次渲染的内容。
function syncSessionStageAssistant(stage, previousAssistant, nextAssistant, options = {}) {
  if (sessionMessageViewsEqual(previousAssistant, nextAssistant) || (!previousAssistant && !nextAssistant)) {
    return;
  }
  const current = Array.from(stage.children).find((child) => child.classList?.contains("session-stage-assistant")) || null;
  if (!nextAssistant) {
    current?.remove();
    return;
  }
  const replacement = renderSessionStageAssistant(nextAssistant, options);
  if (current) {
    adoptUnchangedMarkdownBlocks(current, replacement);
    current.replaceWith(replacement);
  } else {
    stage.prepend(replacement);
  }
}

function renderSessionStageEvents(view, container, options = {}) {
  // 实时耗时、文件摘要和新事件都会刷新阶段；保留未变化记录，避免清空
  // 已展开的长输出时滚动高度先收缩再恢复，并保留异步内容面板的 DOM。
  reconcileSessionMessageRows(container, view.events, {
    ...options,
    messageKeyPrefix: view.id,
  });
}

function sessionStageStatusLabel(status) {
  if (status === "failed") {
    return t("失败");
  }
  if (status === "cancelled") {
    return t("已取消");
  }
  return "";
}

function createSessionPlanIcon(className = "") {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.8");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.className.baseVal = className;
  for (const d of ["M9 6h11", "M9 12h11", "M9 18h11", "M4 6h.01", "M4 12h.01", "M4 18h.01"]) {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}

function renderSessionPlanCard(view) {
  const steps = Array.isArray(view.steps) ? view.steps : [];
  const totalCount = Math.max(1, Number(view.totalCount || steps.length));
  const completedCount = Math.min(totalCount, Math.max(0, Number(view.completedCount || 0)));
  const percentage = Math.round((completedCount / totalCount) * 100);
  const completed = Boolean(view.isCompleted || completedCount >= totalCount);
  const card = el("section", `session-plan-card${completed ? " is-completed" : ""}`);
  const toggle = el("button", "session-plan-card-toggle");
  toggle.type = "button";
  const key = view.id || `plan-${view.turnId || view.timestamp || "session"}`;
  let expanded = !state.collapsedSessionEventIds.has(key);
  toggle.setAttribute("aria-expanded", expanded ? "true" : "false");

  const activeText = view.activeStep?.step || steps[0]?.step || "";
  const summaryText = completed
    ? (view.explanation || t("已完成"))
    : (activeText || view.explanation || "");
  const summary = el("span", "session-plan-card-summary", summaryText);
  if (summaryText) summary.title = summaryText;
  const count = el("span", "session-plan-card-count", `${completedCount} / ${totalCount}`);
  toggle.append(
    createSessionPlanIcon("session-plan-card-icon"),
    el("span", "session-plan-card-title", t("执行计划")),
    summary,
    count,
    createSessionChevronIcon("session-plan-card-chevron"),
  );

  const progress = el("div", "session-plan-card-progress");
  progress.setAttribute("aria-hidden", "true");
  const bar = el("div", "session-plan-card-progress-bar");
  bar.style.width = `${percentage}%`;
  progress.append(bar);

  const body = el("div", "session-plan-card-body");
  body.hidden = !expanded;
  if (view.explanation) {
    body.append(el("p", "session-plan-card-explanation", view.explanation));
  }
  const list = el("div", "session-plan-steps");
  list.setAttribute("role", "list");
  for (const step of steps) {
    list.append(renderSessionPlanStep(step));
  }
  body.append(list);

  toggle.addEventListener("click", () => {
    expanded = !expanded;
    toggle.setAttribute("aria-expanded", expanded ? "true" : "false");
    body.hidden = !expanded;
    if (expanded) {
      state.collapsedSessionEventIds.delete(key);
      state.expandedSessionEventIds.add(key);
    } else {
      state.expandedSessionEventIds.delete(key);
      state.collapsedSessionEventIds.add(key);
    }
  });

  card.append(toggle, progress, body);
  return card;
}

const GENERIC_REASONING_TEXTS = new Set(["思考完成", "正在思考", "思考已中断", "思考未完成"]);

function reasoningBodySnippet(view) {
  const details = Array.isArray(view?.details) ? view.details : [];
  for (const detail of details) {
    if (detail?.title === "提示") continue;
    const body = String(detail?.body || "").trim();
    if (body) return body;
  }
  return "";
}

function sessionStagePreviewText(view) {
  const events = Array.isArray(view?.events) ? view.events : [];
  let reasoningCandidate = "";
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (!event) continue;
    if (event.eventType === "focus" || event.eventType === "notice") {
      const text = String(event.text || "").trim();
      if (text) return compactEventText(text, 120);
    }
    if (!reasoningCandidate && (event.eventType === "reasoning" || event.piEventType === "reasoning")) {
      const body = reasoningBodySnippet(event) || (
        !GENERIC_REASONING_TEXTS.has(String(event.text || "").trim()) ? String(event.text || "").trim() : ""
      );
      if (body) reasoningCandidate = body;
    }
  }
  return reasoningCandidate ? compactEventText(reasoningCandidate, 120) : "";
}

function renderSessionStageView(view, options = {}) {
  const stage = el("div", `session-stage${view.isCurrent ? " is-current" : ""}`);
  if (view.assistant) {
    stage.append(renderSessionStageAssistant(view.assistant, options));
  }

  const process = el("section", "session-stage-process");
  const expandedByPreference = state.expandedSessionStageIds.has(view.id);
  const collapsedByPreference = state.collapsedSessionStageIds.has(view.id);
  let expanded = expandedByPreference || (view.isCurrent && !collapsedByPreference);
  const toggle = el("button", "session-stage-toggle");
  toggle.type = "button";
  toggle.setAttribute("aria-expanded", expanded ? "true" : "false");
  const processIcon = createSessionProcessIcon("session-stage-process-icon");
  const chevron = createSessionChevronIcon("session-stage-chevron");
  const title = el("span", "session-stage-title", t("执行轨迹"));
  const previewText = view.assistant ? "" : sessionStagePreviewText(view);
  const preview = el("span", "session-stage-preview", previewText);
  preview.hidden = !previewText;
  if (previewText) preview.title = previewText;
  toggle.classList.toggle("has-preview", Boolean(previewText));
  const meta = el("span", "session-stage-meta");
  const elapsed = formatSessionStageElapsed(view.elapsedMs);
  const status = sessionStageStatusLabel(view.status);
  meta.dataset.stageStatus = status;
  meta.dataset.stageItemCount = tf("{count}项", { count: view.events.length });
  if (
    view.isCurrent
    && Number.isFinite(view.startedAtMs)
    && Number.isFinite(view.elapsedMs)
  ) {
    meta.dataset.stageStartedAtMs = String(view.startedAtMs);
  }
  meta.textContent = [status, elapsed, meta.dataset.stageItemCount].filter(Boolean).join(" · ");
  toggle.append(processIcon, title, preview, meta, chevron);

  const events = el("div", "session-stage-events");
  events.hidden = !expanded;
  if (expanded) {
    renderSessionStageEvents(view, events, options);
  }
  toggle.addEventListener("click", () => {
    expanded = !expanded;
    toggle.setAttribute("aria-expanded", expanded ? "true" : "false");
    events.hidden = !expanded;
    if (expanded) {
      state.expandedSessionStageIds.add(view.id);
      state.collapsedSessionStageIds.delete(view.id);
      renderSessionStageEvents(view, events, options);
    } else {
      state.expandedSessionStageIds.delete(view.id);
      state.collapsedSessionStageIds.add(view.id);
      clearNode(events);
    }
  });
  process.append(toggle, events);
  stage.append(process);
  if (view.turnFileChanges) {
    appendSessionTurnFileList(stage, view);
  } else if (Number.isInteger(view.turnFileCount)) {
    stage.append(el("span", "session-turn-file-count", tf("本轮修改 {count} 个文件", { count: view.turnFileCount })));
  }
  return stage;
}

function createSessionMessageRow(view, key, options = {}) {
  const row = el("article", `session-message ${view.kind}`);
  row.dataset.messageId = key;
  row.rcodexMessageView = view;
  if (view.kind === "input-request") {
    row.append(renderInputRequest(view.request));
    return row;
  }
  if (view.kind === "plan") {
    row.append(renderSessionPlanCard(view));
    return row;
  }
  if (view.kind === "stage") {
    row.append(renderSessionStageView(view, options));
    return row;
  }
  if (view.kind === "event") {
    row.append(renderSessionEventView(view));
    return row;
  }
  if (view.kind === "generated-image") {
    const meta = el("div", "session-message-meta");
    meta.append(el("span", "", `${t(view.label || "图片")} · ${messageTimestamp(view)}`));
    row.append(generatedImageController.render(view), meta);
    return row;
  }
  if (view.kind === "schedule-draft") {
    row.append(renderScheduleDraftCard({
      view,
      runner: scheduleDraftActionRunner,
      requestJson: (...args) => requestJson(...args),
      notify: (...args) => showSessionNotice(...args),
      openSchedules: () => applyView("automation"),
      openSession: async (sessionId) => {
        await loadSessions({ listOnly: true, skipAutoSelect: true });
        await selectSession(sessionId);
      },
      documentRef: document,
    }));
    return row;
  }
  if (view.kind === "schedule-run-result") {
    row.append(renderScheduleRunResultCard({
      view,
      renderMarkdown,
      openSession: async (sessionId) => {
        await loadSessions({ listOnly: true, skipAutoSelect: true });
        await selectSession(sessionId);
      },
      documentRef: document,
    }));
    return row;
  }

  const bubble = el("div", "session-message-bubble");
  if (view.markdown) {
    if (view.kind === "assistant") {
      agentContentViewController.appendAssistantContent(bubble, view);
    } else {
      bubble.append(renderMarkdown(view.text));
    }
  } else {
    bubble.textContent = view.text || "";
  }
  if (view.kind === "assistant") {
    appendSessionMemoryCitation(bubble, view);
  }
  if (view.kind === "user") {
    appendSessionMessageContext({
      document,
      bubble,
      view,
      loadImage: (relativePath) => loadSessionMessageImage(view, relativePath),
      openPreview: (options) => void imagePreview.open({ ...options,
        feedback: { sessionId: view.sessionId, source: { ...options.source, messageId: view.id, turnId: view.turnId } } }),
    });
  }
  const meta = el("div", "session-message-meta");
  meta.append(el("span", "", `${view.streaming ? t("生成中") : t(view.label)} · ${messageTimestamp(view)}`));
  meta.append(renderSessionMessageActions(view, options));
  if (view.kind === "assistant" && !view.streaming && view.turnSpeed && view.turnSpeed.tokensPerSecond > 0) {
    const sp = view.turnSpeed;
    const secs = Math.max(0.1, (Number(sp.generationMs) || 0) / 1000).toFixed(1);
    const speedEl = el(
      "span",
      "session-turn-speed",
      `${sp.tokensPerSecond.toFixed(1)} tok/s · ${secs}s · ${sp.outputTokens} tok`,
    );
    const tipParts = [];
    if (typeof sp.totalMs === "number" && sp.totalMs > 0) {
      tipParts.push(`${t("总耗时")} ${(sp.totalMs / 1000).toFixed(1)}s`);
    }
    if (typeof sp.nonLlmMs === "number" && sp.nonLlmMs > 0) {
      tipParts.push(`${t("工具与等待")} ${(sp.nonLlmMs / 1000).toFixed(1)}s`);
    }
    if (typeof sp.ttftMs === "number" && sp.ttftMs >= 0) {
      tipParts.push(`TTFT ${(sp.ttftMs / 1000).toFixed(2)}s`);
    }
    if (tipParts.length > 0) {
      speedEl.title = tipParts.join(" · ");
    }
    meta.append(speedEl);
  }
  if (view.kind === "assistant" && Number.isInteger(view.turnFileCount)) {
    meta.append(el("span", "session-turn-file-count", tf("本轮修改 {count} 个文件", { count: view.turnFileCount })));
  }
  row.append(bubble, meta);
  if (view.kind === "assistant") {
    appendSessionTurnFileList(row, view);
  }
  return row;
}

// 只有说明文字的阶段先以独立助手消息显示，收到第一条过程事件后才变为 stage-<id>；
// 两者键不同，新行创建时沿用旧行中未变化的 Markdown 块，避免图片和代码块重新加载。
function sessionMessagePredecessorKey(view, key) {
  if (view.kind === "stage" && key.endsWith(String(view.id || "")) && String(view.id || "").startsWith("stage-")) {
    return key.slice(0, key.length - String(view.id).length) + String(view.id).slice("stage-".length);
  }
  if (view.kind === "assistant") {
    const id = String(view.id || "");
    return id && key.endsWith(id) ? key.slice(0, key.length - id.length) + `stage-${id}` : "";
  }
  return "";
}

function reconcileSessionMessageRows(list, views, options = {}) {
  if (!list) {
    return;
  }
  const existingRows = new Map(
    Array.from(list.children)
      .filter((row) => row.dataset?.messageId)
      .map((row) => [row.dataset.messageId, row]),
  );
  const retainedRows = new Set();
  let insertionPoint = list.firstElementChild;

  views.forEach((view, index) => {
    const messageKey = sessionMessageDomKey(view, index);
    const key = options.messageKeyPrefix
      ? `${options.messageKeyPrefix}-${messageKey}`
      : messageKey;
    let row = existingRows.get(key) || null;
    if (row && !sessionMessageViewsEqual(row.rcodexMessageView, view)) {
      // 对于 is-current stage，原地更新事件列表而不是替换整行，避免展开状态闪烁。
      if (view.kind === "input-request" && row.rcodexMessageView?.kind === "input-request") {
        // 原地更新状态，不移走正在编辑的表单或焦点。
        renderInputRequest(view.request);
        row.rcodexMessageView = view;
      } else if (view.kind === "stage" && row.rcodexMessageView?.kind === "stage") {
        const toggle = row.querySelector(".session-stage-toggle");
        const events = row.querySelector(".session-stage-events");
        const wasExpanded = toggle?.getAttribute("aria-expanded") === "true";
        // 更新过程摘要预览与 meta（耗时、项数）
        const preview = toggle?.querySelector(".session-stage-preview");
        if (preview) {
          const previewText = view.assistant ? "" : sessionStagePreviewText(view);
          preview.textContent = previewText;
          preview.hidden = !previewText;
          preview.title = previewText;
          toggle?.classList.toggle("has-preview", Boolean(previewText));
        }
        const meta = toggle?.querySelector(".session-stage-meta");
        if (meta) {
          const elapsed = formatSessionStageElapsed(view.elapsedMs);
          const status = sessionStageStatusLabel(view.status);
          meta.dataset.stageStatus = status;
          meta.dataset.stageItemCount = tf("{count}项", { count: view.events.length });
          if (view.isCurrent && Number.isFinite(view.startedAtMs) && Number.isFinite(view.elapsedMs)) {
            meta.dataset.stageStartedAtMs = String(view.startedAtMs);
          }
          meta.textContent = [status, elapsed, meta.dataset.stageItemCount].filter(Boolean).join(" · ");
        }
        // 更新 is-current 类
        const stage = row.querySelector(".session-stage");
        if (stage) {
          stage.classList.toggle("is-current", Boolean(view.isCurrent));
          syncSessionStageTurnFiles(stage, view);
          syncSessionStageAssistant(stage, row.rcodexMessageView?.assistant, view.assistant, options);
        }
        // 展开时刷新事件内容
        if (wasExpanded && events) {
          renderSessionStageEvents(view, events, options);
        }
        row.rcodexMessageView = view;
      } else {
        const replacement = createSessionMessageRow(view, key, options);
        // 流式输出时只有末尾段落在变：沿用未变化的 Markdown 块，已加载的图片和高亮代码不再重建。
        adoptUnchangedMarkdownBlocks(row, replacement);
        const replacesInsertionPoint = row === insertionPoint;
        row.replaceWith(replacement);
        row = replacement;
        if (replacesInsertionPoint) {
          insertionPoint = replacement;
        }
      }
    } else if (!row) {
      row = createSessionMessageRow(view, key, options);
      const predecessor = existingRows.get(sessionMessagePredecessorKey(view, key));
      if (predecessor && !retainedRows.has(predecessor)) {
        adoptUnchangedMarkdownBlocks(predecessor, row);
      }
    }

    if (row !== insertionPoint) {
      list.insertBefore(row, insertionPoint);
    }
    retainedRows.add(row);
    insertionPoint = row.nextElementSibling;
  });

  for (const child of Array.from(list.children)) {
    if (!retainedRows.has(child)) {
      child.remove();
    }
  }
}

function reconcileSessionMessageViews(views) {
  reconcileSessionMessageRows(elements.sessionMessageList, views);
  renderSessionAgentPanel();
}

function renderSessionMessages(viewport = captureSessionMessageViewport()) {
  inputRequestController.refresh();
  pruneInlineVisualizations();
  renderSessionHistoryControl();
  const views = sessionConversationEntries(
    applyFileChangeSummaries(sessionMessageViews(state.sessionEvents, state.sessionInputRequests)),
    {
      sessionStatus: selectedSession()?.status || "",
      agents: sessionAgentDisplayAgents(),
      turnFileCounts: activeSessionTab()?.turnFileCounts || {},
      turnFileChanges: activeSessionTab()?.turnFileChanges || {},
      turnSpeeds: collectTurnSpeeds(state.sessionEvents),
    },
  );
  const session = selectedSession();
  sessionImageRail.update(session, views);
  const branchTargets = canBranchConsoleSession(session, sessionBranchCapabilities(session))
    ? consoleBranchMessageTargets(state.sessionEvents, views, session) : new Set();
  for (const view of views) {
    view.branchTurnId = branchTargets.has(view.id) ? view.turnId : "";
    view.branchSessionId = session?.id || "";
    view.branchLocale = getConsoleLocale();
  }
  if (views.length === 0) {
    // 标签尚未拿到首屏数据时显示消息骨架，而不是先闪一下“暂无会话事件”再跳出内容。
    const tab = activeSessionTab();
    elements.sessionMessageList.replaceChildren(
      tab && !tab.loaded && tab.connectionStatus !== "error"
        ? sessionMessageLoadingSkeleton()
        : emptyState(t("暂无会话事件")),
    );
    renderSessionAgentPanel();
    state.sessionMessageSearchResultKeys = [];
    state.sessionMessageSearchCurrentKey = "";
    syncActiveSessionMessageToolState();
    renderSessionMessageTools();
    restoreSessionMessageViewport(viewport);
    sessionStageClockController.sync();
    return;
  }
  const filteredViews = filteredSessionMessageViews(views);
  if (filteredViews.length === 0) {
    elements.sessionMessageList.replaceChildren(emptyState(t("暂无此类型消息")));
    renderSessionAgentPanel();
    state.sessionMessageSearchResultKeys = [];
    state.sessionMessageSearchCurrentKey = "";
    syncActiveSessionMessageToolState();
    renderSessionMessageTools();
    restoreSessionMessageViewport(viewport);
    sessionStageClockController.sync();
    return;
  }

  reconcileSessionMessageViews(filteredViews);
  updateSessionMessageSearchResults(filteredViews);
  restoreSessionMessageViewport(viewport);
  sessionStageClockController.sync();
}

function sessionMessageLoadingSkeleton() {
  const skeleton = el("div", "session-message-loading-skeleton");
  skeleton.setAttribute("role", "status");
  skeleton.setAttribute("aria-label", t("正在加载会话"));
  for (const [modifier, widths] of [["", ["long", "medium", "short"]], [" is-user", ["medium", "short"]], ["", ["long", "long", "medium"]]]) {
    const message = el("div", `session-message-loading-bubble${modifier}`);
    for (const width of widths) message.append(el("span", `session-restore-line session-restore-line-${width}`));
    skeleton.append(message);
  }
  return skeleton;
}

function isSessionMessagesNearBottom(threshold = 96) {
  const node = elements.sessionMessages;
  if (!node) {
    return true;
  }
  return node.scrollHeight - node.scrollTop - node.clientHeight <= threshold;
}

function scrollSessionMessagesToBottom(viewport) {
  sessionMessageScrollController.scrollToLatest(viewport);
}

function createSessionEventIcon(tone, category) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.classList.add("session-event-icon");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  for (const pathData of sessionEventIconPaths(tone, category)) {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", pathData);
    svg.append(path);
  }
  return svg;
}

function renderSessionEventView(view) {
  const category = sessionMessageCategory(view);
  const tone = sessionEventTone(view, category);
  const wrap = el("div", `session-event-wrap tone-${tone}`);
  const line = el("button", `session-event-line ${view.tone || ""} category-${category}`);
  line.type = "button";
  const details = Array.isArray(view.details) ? view.details : [];
  const hasDetails = details.length > 0 || Boolean(view.permissionDenied);
  const icon = createSessionEventIcon(tone, category);
  const summary = el(
    "span",
    "session-event-summary",
    compactEventText(localizeSessionEventSummary(view), 480),
  );
  const eventStatus = sessionEventStatus(view);
  if (eventStatus) {
    const statusLabel = eventStatus.tone === "error" ? "Error" : "Warning";
    const code = eventStatus.exitCode;
    // 状态带文字和退出码，不依赖色彩区分；保留原工具名及摘要。
    const statusText = `${statusLabel}${code !== null ? ` · ${t("退出码")} ${code}` : ""}`;
    const badge = el("span", "session-event-status", statusText);
    summary.prepend(badge, document.createTextNode(" · "));
    line.title = statusText;
  }
  line.disabled = !hasDetails;
  line.append(
    icon,
    el("span", `session-event-label ${category}`, t(view.label)),
    summary,
    el("span", "session-event-time", messageTimestamp(view)),
    el("span", `session-event-toggle${hasDetails ? "" : " hidden"}`, hasDetails ? t("展开") : ""),
  );
  wrap.append(line);
  if (!hasDetails) {
    return wrap;
  }

  const detailList = el("div", "session-event-details");
  const pendingDiffs = [];
  const prepareDiffs = () => { for (const prepare of pendingDiffs.splice(0)) prepare(); };
  const providerConfigId = selectedSession()?.providerConfigId;
  appendPermissionDeniedNotice(detailList, view.permissionDenied, {
    el, t,
    onManage: async () => {
      const accepted = await confirmDialogController.confirmAction({
        title: t("处理权限"),
        message: t("此工具未获授权，当前没有待处理的授权请求。请检查 Provider 的权限模式与允许规则。修改设置后，请新建会话或切换 Provider，再重新发起任务；已有会话可能仍使用原配置。此操作不会自动重试工具。"),
        confirmLabel: t("查看设置"),
      });
      if (!accepted) return;
      applyView("providers");
      if (providerConfigId) apiProviderController.focusProviderCard(providerConfigId);
    },
  });
  details.forEach((detail) => {
    const item = el("div", "session-event-detail");
    const fallbackText = localizeSessionEventDetailBody(detail);
    const detailBody = el(detail.format === "markdown" ? "div" : "pre", "", fallbackText);
    item.append(el("strong", "", t(detail.title)), detailBody);
    if (detail.format === "diff") pendingDiffs.push(() => renderToolDiff(detailBody, detail.body));
    if (detail.format === 'markdown') pendingDiffs.push(() => {
      clearNode(detailBody); detailBody.append(renderMarkdown(detail.body));
    });
    agentContentViewController.appendDetailContent(
      item,
      detailBody,
      view,
      detail,
      fallbackText,
    );
    detailList.append(item);
  });
  const expandedByDefault = details.some((detail) => detail.expanded);
  const expandedByPreference = view.id ? state.expandedSessionEventIds.has(view.id) : false;
  const collapsedByPreference = view.id ? state.collapsedSessionEventIds.has(view.id) : false;
  const expanded = expandedByPreference || (expandedByDefault && !collapsedByPreference);
  detailList.hidden = !expanded;
  if (expanded) prepareDiffs();
  const toggle = line.children[line.children.length - 1];
  if (toggle) {
    toggle.textContent = t(expanded ? "收起" : "展开");
  }
  line.setAttribute("aria-expanded", expanded ? "true" : "false");
  line.addEventListener("click", () => {
    const nextExpanded = detailList.hidden;
    detailList.hidden = !nextExpanded;
    if (nextExpanded) prepareDiffs();
    line.setAttribute("aria-expanded", nextExpanded ? "true" : "false");
    if (view.id) {
      if (nextExpanded) {
        state.expandedSessionEventIds.add(view.id);
        state.collapsedSessionEventIds.delete(view.id);
      } else {
        state.expandedSessionEventIds.delete(view.id);
        state.collapsedSessionEventIds.add(view.id);
      }
    }
    if (toggle) {
      toggle.textContent = t(nextExpanded ? "收起" : "展开");
    }
  });
  wrap.append(detailList);
  return wrap;
}

function copyText(value) {
  if (!navigator.clipboard) {
    showSessionNotice(t("当前浏览器不支持剪贴板。"), "risk");
    return;
  }
  navigator.clipboard.writeText(value).then(
    () => showSessionNotice(t("已复制消息内容。")),
    () => showSessionNotice(t("复制失败，请手动选择文本。"), "risk"),
  );
}

function showSessionNotice(message, tone = "attention", options = {}) {
  const safeOptions = options && typeof options === "object" ? options : {};
  // 后台静默刷新或标签页不可见时遇到瞬态断网，不再弹出干扰用户的报错条。
  if (safeOptions.isNetworkError && (safeOptions.silent || (typeof document !== "undefined" && document.hidden))) {
    return;
  }
  // 首次使用时绑定一次交互，后续通知复用同一个控制器和计时器。
  showSessionNotice.controller ??= createConsoleNotice({
    document, notice: elements.sessionNotice,
    message: document.getElementById("sessionNoticeMessage"),
    close: document.getElementById("sessionNoticeClose"),
  });
  showSessionNotice.controller.show(message, tone, safeOptions);
}

function filteredSessionMessageViews(views) {
  return filterSessionConversationEntries(views, {
    filter: state.sessionMessageFilter,
    categoryForView: sessionMessageCategory,
    searchTextForView: sessionMessageSearchText,
  });
}

const SESSION_MESSAGE_FILTER_LABELS = {
  all: "全部",
  assistant: "回答",
  command: "命令",
  file: "文件",
  approval: "授权",
  input: "输入",
};

function syncActiveSessionMessageToolState() {
  const tab = activeSessionTab();
  if (!tab || tab.id !== state.selectedSessionId) {
    return;
  }
  tab.messageFilter = state.sessionMessageFilter;
  tab.messageSearch = state.sessionMessageSearch;
  tab.messageSearchOpen = state.sessionMessageSearchOpen;
  tab.messageSearchCurrentKey = state.sessionMessageSearchCurrentKey;
}

function sessionConversationSearchText(view) {
  return view?.kind === "stage"
    ? sessionStageSearchText(view)
    : sessionMessageSearchText(view);
}

function applySessionMessageSearchResultClasses() {
  const resultKeys = new Set(state.sessionMessageSearchResultKeys);
  for (const row of elements.sessionMessageList?.children || []) {
    const key = row.dataset?.messageId || "";
    row.classList.toggle("is-search-match", resultKeys.has(key));
    row.classList.toggle(
      "is-search-current",
      Boolean(key && key === state.sessionMessageSearchCurrentKey),
    );
  }
}

function updateSessionMessageSearchResults(views) {
  const resultKeys = messageSearchResultKeys(views, {
    query: state.sessionMessageSearch,
    keyForView: sessionMessageDomKey,
    searchTextForView: sessionConversationSearchText,
  });
  const selection = resolveMessageSearchSelection(
    resultKeys,
    state.sessionMessageSearchCurrentKey,
  );
  state.sessionMessageSearchResultKeys = resultKeys;
  state.sessionMessageSearchCurrentKey = selection.currentKey;
  syncActiveSessionMessageToolState();
  applySessionMessageSearchResultClasses();
  renderSessionMessageTools();
}

function scrollToCurrentSessionMessageSearchResult() {
  const currentKey = state.sessionMessageSearchCurrentKey;
  if (!currentKey || !elements.sessionMessageList) {
    return;
  }
  const row = Array.from(elements.sessionMessageList.children)
    .find((item) => item.dataset?.messageId === currentKey);
  const stageToggle = row?.querySelector(".session-stage-toggle[aria-expanded=\"false\"]");
  stageToggle?.click();
  row?.scrollIntoView({
    behavior: prefersReducedMotion() ? "auto" : "smooth",
    block: "center",
  });
}

function selectSessionMessageSearchResult(direction) {
  const resultKeys = state.sessionMessageSearchResultKeys;
  const currentIndex = resultKeys.indexOf(state.sessionMessageSearchCurrentKey);
  const nextIndex = stepMessageSearchSelection(
    resultKeys.length,
    currentIndex,
    direction,
  );
  if (nextIndex < 0) {
    return;
  }
  state.sessionMessageSearchCurrentKey = resultKeys[nextIndex];
  syncActiveSessionMessageToolState();
  applySessionMessageSearchResultClasses();
  renderSessionMessageTools();
  scrollToCurrentSessionMessageSearchResult();
}

function scheduleSessionMessageSearchRender() {
  if (state.sessionMessageSearchRenderFrame) {
    return;
  }
  state.sessionMessageSearchRenderFrame = window.requestAnimationFrame(() => {
    state.sessionMessageSearchRenderFrame = 0;
    renderSessionMessages();
    scrollToCurrentSessionMessageSearchResult();
  });
}

function setSessionMessageFilterMenuOpen(open) {
  if (open && state.sessionSidePanel) closeSessionSidePanel({ restoreFocus: false });
  if (open && state.sessionMessageSearchOpen) closeSessionMessageSearch({ restoreFocus: false });
  state.sessionMessageFilterMenuOpen = Boolean(open);
  renderSessionMessageTools();
}

function openSessionMessageSearch() {
  if (state.sessionSidePanel) closeSessionSidePanel({ restoreFocus: false });
  state.sessionMessageFilterMenuOpen = false;
  state.sessionMessageSearchOpen = true;
  syncActiveSessionMessageToolState();
  renderSessionMessageTools();
  window.requestAnimationFrame(() => elements.sessionMessageSearchInput?.focus());
}

function closeSessionMessageSearch({ restoreFocus = true } = {}) {
  if (state.sessionMessageSearchRenderFrame) {
    window.cancelAnimationFrame(state.sessionMessageSearchRenderFrame);
    state.sessionMessageSearchRenderFrame = 0;
  }
  state.sessionMessageSearchOpen = false;
  state.sessionMessageSearch = "";
  state.sessionMessageSearchCurrentKey = "";
  state.sessionMessageSearchResultKeys = [];
  syncActiveSessionMessageToolState();
  renderSessionMessages();
  if (restoreFocus) {
    elements.sessionMessageSearchToggle?.focus();
  }
}

function handleSessionMessageSearchInput() {
  state.sessionMessageSearch = elements.sessionMessageSearchInput?.value || "";
  state.sessionMessageSearchCurrentKey = "";
  syncActiveSessionMessageToolState();
  scheduleSessionMessageSearchRender();
}

function handleSessionMessageSearchKeydown(event) {
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    closeSessionMessageSearch();
    return;
  }
  if (event.key !== "Enter") {
    return;
  }
  event.preventDefault();
  selectSessionMessageSearchResult(event.shiftKey ? -1 : 1);
}

function renderSessionMessageTools() {
  const filterLabel = t(SESSION_MESSAGE_FILTER_LABELS[state.sessionMessageFilter]
    || SESSION_MESSAGE_FILTER_LABELS.all);
  const filterMenuOpen = Boolean(state.sessionMessageFilterMenuOpen);
  const searchOpen = Boolean(state.sessionMessageSearchOpen);
  const resultCount = state.sessionMessageSearchResultKeys.length;
  const currentIndex = resultCount > 0
    ? state.sessionMessageSearchResultKeys.indexOf(state.sessionMessageSearchCurrentKey)
    : -1;

  elements.sessionMessageFilterToggle?.classList.toggle(
    "active",
    state.sessionMessageFilter !== "all",
  );
  elements.sessionMessageFilterToggle?.setAttribute(
    "aria-label",
    tf("筛选消息类型，当前为{type}", { type: filterLabel }),
  );
  elements.sessionMessageFilterToggle?.setAttribute(
    "aria-expanded",
    filterMenuOpen ? "true" : "false",
  );
  elements.sessionMessageFilterMenu?.classList.toggle("hidden", !filterMenuOpen);
  elements.sessionMessageFilterMenu?.setAttribute("aria-hidden", filterMenuOpen ? "false" : "true");
  for (const button of elements.sessionMessageFilterMenu?.querySelectorAll("button") || []) {
    const active = button.dataset.messageFilter === state.sessionMessageFilter;
    button.classList.toggle("active", active);
    button.setAttribute("aria-checked", active ? "true" : "false");
  }

  elements.sessionMessageSearchControl?.classList.toggle("is-open", searchOpen);
  elements.sessionMessageSearchControl?.parentElement?.classList.toggle("search-open", searchOpen);
  elements.sessionMessageSearchToggle?.setAttribute(
    "aria-expanded",
    searchOpen ? "true" : "false",
  );
  elements.sessionMessageSearchPanel?.classList.toggle("hidden", !searchOpen);
  elements.sessionMessageSearchPanel?.setAttribute("aria-hidden", searchOpen ? "false" : "true");
  if (
    elements.sessionMessageSearchInput
    && elements.sessionMessageSearchInput.value !== state.sessionMessageSearch
  ) {
    elements.sessionMessageSearchInput.value = state.sessionMessageSearch;
  }
  if (elements.sessionMessageSearchCount) {
    elements.sessionMessageSearchCount.textContent = resultCount > 0 && currentIndex >= 0
      ? `${currentIndex + 1} / ${resultCount}`
      : "0 / 0";
  }
  elements.sessionMessageSearchPrevious?.toggleAttribute("disabled", resultCount === 0);
  elements.sessionMessageSearchNext?.toggleAttribute("disabled", resultCount === 0);
}

function renderSessionPendingBanner() {
  clearNode(elements.sessionPendingBanner);
  const session = selectedSession();
  if (!session) {
    elements.sessionPendingBanner.classList.add("hidden");
    return;
  }
  // 当前会话已有带数量的待处理工具；横幅只保留跳往其他会话的入口。
  const otherPendingSessions = state.sessions.filter((item) => item.id !== session.id && item.status === "waiting-approval");
  if (!otherPendingSessions.length) {
    elements.sessionPendingBanner.classList.add("hidden");
    return;
  }

  elements.sessionPendingBanner.classList.remove("hidden");
  elements.sessionPendingBanner.append(el("span", "", tf("其他会话有 {count} 个待处理事项", {
    count: otherPendingSessions.length,
  })));
  const button = el("button", "ghost-button", t("查看会话"));
  button.type = "button";
  button.addEventListener("click", () => selectSession(otherPendingSessions[0]?.id));
  elements.sessionPendingBanner.append(button);
}

// 文件面板已拆分到 console-file-pane.js
function infoCard(title, detail) {
  const card = el("div", "session-info-card");
  card.append(el("strong", "", title), el("span", "", detail || "--"));
  return card;
}

async function copySessionWorkspacePath(workspacePath, button) {
  if (!workspacePath) return;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(workspacePath);
    } else {
      // 局域网 HTTP 没有 Clipboard API。直接复制路径文本，浏览器拒绝时保持选中以便手动复制。
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(button.firstChild);
      selection.removeAllRanges();
      selection.addRange(range);
      if (!document.execCommand("copy")) throw new Error("copy_failed");
      selection.removeAllRanges();
    }
    return true;
  } catch {
    showSessionNotice(t("复制失败，请手动选择工作区路径。"), "risk");
    return false;
  }
}

let pendingPanelSnapshot;
function renderSessionDrawer() {
  const session = selectedSession();
  const pendingCount = session ? state.sessionApprovals.reduce((n, item) => n + (item.status === "pending"), 0)
    + state.sessionInputRequests.reduce((n, item) => n + (item.status === "pending"), 0) : 0;
  const usageAvailable = Boolean(session && hasSessionUsage(state.sessionTokenUsage));
  elements.sessionUsageToggle.classList.toggle("hidden", !usageAvailable && state.sessionSidePanel !== "usage");
  elements.sessionPendingToggle.classList.toggle("hidden", !pendingCount && state.sessionSidePanel !== "pending");
  elements.sessionDrawerBadge.textContent = String(pendingCount);
  elements.sessionDrawerBadge.classList.toggle("hidden", !pendingCount);
  elements.sessionPendingToggle.setAttribute("aria-label", pendingCount
    ? tf("当前会话有 {count} 个待处理事项", { count: pendingCount }) : t("待处理"));
  const panel = state.view === "sessions" && !state.sessionChangesWorkbench.open ? state.sessionSidePanel : null;
  sessionCockpitController.render(panel, session, state.sessionOverview?.counts?.turns, state.sessionTokenUsage);
  if (panel !== "pending") {
    if (pendingPanelSnapshot) clearNode(elements.sessionPendingPanel);
    pendingPanelSnapshot = null;
    return;
  }
  // 流式更新没有更换请求时，保留正在输入的答案和键盘焦点。
  const snapshot = [session.id, state.sessionApprovals, state.sessionInputRequests, t("待处理")];
  if (pendingPanelSnapshot && snapshot.every((item, i) => item === pendingPanelSnapshot[i])) return;
  pendingPanelSnapshot = snapshot;
  clearNode(elements.sessionPendingPanel);
  if (!pendingCount) elements.sessionPendingPanel.append(el("p", "", t("没有待处理事项")));
  const pendingApprovals = state.sessionApprovals.filter((item) => item.status === "pending");
  const pendingInputs = state.sessionInputRequests.filter((item) => item.status === "pending");
  pendingApprovals.forEach((approval) => elements.sessionPendingPanel.append(renderApprovalRequest(approval)));
  pendingInputs.forEach((request) => {
    const button = el("button", "question-pending-link", t("回答问题") + " · " + (request.questions?.[0]?.question || request.summary));
    button.type = "button";
    button.addEventListener("click", () => {
      const card = Array.from(elements.sessionMessageList.querySelectorAll("[data-input-request-id]"))
        .find((item) => item.dataset.inputRequestId === request.id);
      if (card) {
        closeSessionSidePanel({ restoreFocus: false });
        card.open = true;
        card.scrollIntoView({ block: "nearest" });
        card.querySelector("summary, input, textarea, button")?.focus({ preventScroll: true });
      }
      else button.replaceWith(renderInputRequest(request));
    });
    elements.sessionPendingPanel.append(button);
  });
}

function renderApprovalRequest(approval) {
  const card = infoCard(t("授权申请"), approval.summary || approval.command || t("等待授权"));
  if (approval.command) {
    card.append(el("span", "", approval.command));
  }
  const allowed = allowedApprovalDecisions(approval);
  const metadata = approvalPermissionMetadata(approval);
  if (metadata.permissionMode) card.append(el("span", "", `${t("权限模式")}：${metadata.permissionMode}`));
  if (!allowed.length) return card;
  const once = el("div", "session-approval-once");
  once.append(el("span", "", t("请选择处理方式")));
  const actions = el("div", "session-action-row");
  const persistent = allowed.includes("always") ? el("div", "session-approval-persistent") : null;
  if (persistent) {
    const workspace = selectedSession()?.workspacePath || approval.workspacePath || t("当前工作区");
    persistent.append(el("p", "session-approval-scope", metadata.permissionMode
      ? t("允许本次请求，并保存此工具建议的允许规则。后续请求仍受权限策略限制。")
      : `${workspace}\n${approval.requestMethod || t("当前请求类型")}\n${t("将在此工作区创建同类请求的自动允许规则，不限于本条命令。可在权限管理中撤销。")}`));
    once.append(persistent);
  }
  for (const [decision, label, className] of [["approved", "允许本次", "primary-button"], ["rejected", "拒绝", "ghost-button"], ["always", "以后允许同类请求", "ghost-button"]]) {
    if (!allowed.includes(decision)) continue;
    const button = el("button", className, t(label)); button.type = "button";
    button.addEventListener("click", () => resolveApproval(approval.id, decision));
    actions.append(button);
  }
  once.append(actions); card.append(once);
  return card;
}

function renderInputRequest(request) {
  return inputRequestController.render(request);
}

function renderSessionDiffDialog() {
  const dialog = state.sessionDiffDialog;
  elements.sessionDiffDialog.classList.toggle("hidden", !dialog.open);
  if (!dialog.open) {
    return;
  }
  elements.sessionDiffTitle.textContent = dialog.filePath || t("文件改动");
  elements.sessionDiffError.textContent = dialog.error || "";
  elements.sessionDiffContent.textContent = dialog.content || t(dialog.loading ? "正在加载 diff..." : "暂无 diff 内容");
  elements.sessionDiffLoadMore.disabled = dialog.loading || dialog.nextCursor === null || dialog.nextCursor === undefined;
  elements.sessionDiffLoadMore.textContent = t(dialog.loading
    ? "加载中"
    : dialog.nextCursor === null || dialog.nextCursor === undefined
      ? "已加载全部"
      : "加载更多");
}

function closeSessionDiff() {
  state.sessionDiffDialog.open = false;
  state.sessionDiffDialog.loading = false;
  renderSessionDiffDialog();
}

function openSessionChangesWorkbench(filePath = "") {
  const session = selectedSession();
  if (!session || isAssistantSession(session)) {
    return;
  }
  state.sessionListCompactOpen = false;
  if (state.sessionSidePanel === "files") resetSessionFilePane();
  void sessionChangesWorkbenchController.open(filePath);
}

async function openSessionDiff(filePath) {
  const session = selectedSession();
  if (!session || !filePath) {
    return;
  }
  state.sessionDiffDialog = {
    open: true,
    filePath,
    content: "",
    cursor: 0,
    nextCursor: 0,
    loading: false,
    error: "",
  };
  renderSessionDiffDialog();
  await loadSessionDiffChunk();
}

async function loadSessionDiffChunk() {
  const session = selectedSession();
  const dialog = state.sessionDiffDialog;
  if (!session || !dialog.open || dialog.loading || dialog.nextCursor === null || dialog.nextCursor === undefined) {
    return;
  }
  dialog.loading = true;
  dialog.error = "";
  renderSessionDiffDialog();
  try {
    const cursor = Number(dialog.nextCursor || 0);
    const payload = await requestJson(`/sessions/${encodeURIComponent(session.id)}/changes/diff?path=${encodeURIComponent(dialog.filePath)}&cursor=${cursor}`);
    const chunk = payload.diff || {};
    const textValue = chunk.diff || "";
    dialog.content = dialog.content
      ? `${dialog.content}${textValue ? `\n${textValue}` : ""}`
      : textValue;
    dialog.cursor = Number(chunk.cursor || cursor);
    dialog.nextCursor = chunk.nextCursor === undefined ? null : Number(chunk.nextCursor);
  } catch (error) {
    dialog.error = error instanceof Error ? error.message : t("加载 diff 失败");
  } finally {
    dialog.loading = false;
    renderSessionDiffDialog();
  }
}

function syncWorkspaceGitPanel() {
  const session = selectedSession();
  const git = state.sessionSidePanel === "git";
  const panel = state.sessionSidePanel;
  const open = Boolean(session && (git || Object.hasOwn(sessionFactTitles, panel)) && !state.sessionChangesWorkbench.open);
  elements.sessionDrawer?.setAttribute("aria-hidden", String(!open));
  elements.sessionDrawer.dataset.tool = open ? panel : "";
  if (elements.sessionDrawerToggle) elements.sessionDrawerToggle.disabled = !session;
  elements.sessionDrawer?.classList.toggle("is-git", git);
  elements.sessionDetailsHeading?.classList.toggle("hidden", git);
  elements.sessionCockpitScroll?.classList.toggle("hidden", git);
  elements.sessionGitHeading?.classList.toggle("hidden", !git);
  elements.sessionGitPanel?.classList.toggle("hidden", !git);
  elements.sessionGitRefresh?.classList.toggle("hidden", !git);
  const title = t(git ? "Git 信息" : sessionFactTitles[panel] || "会话信息");
  elements.sessionDrawer.setAttribute("aria-labelledby", git ? "sessionGitTitle" : "sessionDrawerTitle");
  elements.sessionDrawerTitle.textContent = title;
  elements.sessionDrawerToggle?.setAttribute("aria-expanded", String(open && panel === "details"));
  for (const [key, toggle] of [["usage", elements.sessionUsageToggle], ["pending", elements.sessionPendingToggle]]) {
    toggle.setAttribute("aria-expanded", String(open && panel === key));
  }
  for (const [key, node] of [["details", elements.sessionInfoPanel], ["usage", elements.sessionUsagePanel], ["pending", elements.sessionPendingPanel]]) {
    node.classList.toggle("hidden", !open || panel !== key);
  }
  elements.sessionGitToggle?.setAttribute("aria-expanded", String(open && git));
  if (elements.sessionGitToggle) elements.sessionGitToggle.disabled = !session?.workspacePath;
  const visible = Boolean(state.token && state.view === "sessions" && open && git);
  if (!visible) {
    workspaceGitController.deactivate();
    return;
  }
  // 同工作区重复渲染只同步开关，不触发请求或全量 Git 列表重绘。
  void workspaceGitController.activate({ workspacePath: session.workspacePath, authKey: state.token, active: true });
  workspaceGitView.render();
}

function syncSessionInspectorState() {
  const pane = elements.sessionDetailPane;
  if (!pane) return;
  const layer = elements.sessionToolLayer;
  const drawerOpen = elements.sessionDrawer?.getAttribute("aria-hidden") === "false";
  const filePaneOpen = Boolean(elements.sessionFilePane && !elements.sessionFilePane.classList.contains("hidden"));
  const fileReaderOpen = Boolean(elements.sessionFileReader && !elements.sessionFileReader.hidden);
  const agentDetailOpen = Boolean(elements.sessionAgentDetailDrawer && !elements.sessionAgentDetailDrawer.classList.contains("hidden"));
  const gitDiffOpen = Boolean(
    layer?.querySelector(".workspace-git-diff:not([hidden])")
    || elements.sessionWorkbench?.classList.contains("git-diff-visible"),
  );
  const wide = fileReaderOpen || gitDiffOpen;
  const open = drawerOpen || filePaneOpen || fileReaderOpen || agentDetailOpen || gitDiffOpen;
  pane.classList.toggle("has-inspector", open);
  pane.classList.toggle("has-inspector-wide", wide);
}

// 工具切换不走完整工作台重绘，保留正在阅读的消息节点、滚动锚点和输入草稿。
function renderSessionToolWindows() {
  const tab = activeSessionTab();
  if (tab && tab.id === state.selectedSessionId && tab.sidePanel !== state.sessionSidePanel) {
    // 只在工具选择发生变化时保存，不依赖手机浏览器触发 beforeunload。
    tab.sidePanel = state.sessionSidePanel;
    persistSessionTabs();
  }
  renderSessionListCollapseState();
  syncWorkspaceGitPanel();
  renderSessionDrawer();
  renderSessionFilePane();
  syncSessionInspectorState();
}

function renderSessionWorkbench(options = {}) {
  // 空标签页就是本地新建页；打开草稿会再次渲染，但此时已有标签，不会递归创建。
  if (state.token && state.view === "sessions" && state.sessionTabs.order.length === 0) {
    openSessionCreatePanel();
    return;
  }
  renderSessionListSearchState();
  renderSessionTabsNow();
  renderSessionMessageTools();
  renderSessionShell();
  renderSessionPendingBanner();
  renderSessionPlanPanel();
  renderSessionAgentPanel();
  renderSessionAgentDetail();
  renderSessionMessages(options.messageViewport);
  renderSessionDiffDialog();
  sessionChangesWorkbenchController.restore();
  renderSessionActionDialog();
  renderSessionCreatePanel();
  renderSessionImportPanel();
  renderSessionToolWindows();
  renderSessionInitialRestoreState();
}

function renderSessionListCollapseState() {
  const collapsed = Boolean(state.sessionListCollapsed);
  const compact = isCompactSessionViewport();
  const compactOpen = compact && state.sessionListCompactOpen;
  const listVisible = compact ? compactOpen : !collapsed;
  elements.sessionWorkbench?.classList.toggle("session-layout-compact", compact);
  elements.sessionWorkbench?.classList.toggle("session-list-compact-open", compactOpen);
  elements.sessionWorkbench?.classList.toggle("session-list-collapsed", collapsed);
  elements.sessionListPane?.setAttribute("aria-hidden", listVisible ? "false" : "true");
  elements.sessionListCollapseButton?.setAttribute(
    "aria-expanded",
    listVisible ? "true" : "false",
  );
  elements.sessionListExpandButton?.setAttribute(
    "aria-expanded",
    listVisible ? "true" : "false",
  );
}

function setSessionListCollapsed(collapsed) {
  state.sessionListCollapsed = Boolean(collapsed);
  setStorageValue(
    globalThis.localStorage,
    SESSION_LIST_COLLAPSED_KEY,
    state.sessionListCollapsed ? "true" : "false",
  );
  if (state.sessionListCollapsed) {
    closeSessionActionMenu();
  }
  renderSessionWorkbench();
}

function renderSessionListSearchState() {
  const open = Boolean(state.sessionSearchOpen);
  elements.sessionListToolbar?.classList.toggle("search-open", open);
  elements.sessionListSearchPanel?.classList.toggle("hidden", !open);
  elements.sessionListSearchToggle?.setAttribute("aria-expanded", open ? "true" : "false");
  if (elements.sessionSearchInput && elements.sessionSearchInput.value !== state.sessionSearch) {
    elements.sessionSearchInput.value = state.sessionSearch;
  }
}

function setSessionListSearchOpen(open, options = {}) {
  state.sessionSearchOpen = Boolean(open);
  if (!state.sessionSearchOpen && options.clear) {
    state.sessionSearch = "";
    window.clearTimeout(state.sessionSearchTimer);
    state.sessionSearchTimer = 0;
    resetConsoleSessionPagination(state.sessionPagination, "");
  }
  renderSessionListSearchState();
  if (options.clear) {
    renderSessionList();
    void loadSessions({ listOnly: true, skipAutoSelect: true });
  }
  if (state.sessionSearchOpen && options.focus) {
    requestAnimationFrame(() => elements.sessionSearchInput?.focus());
  } else if (!state.sessionSearchOpen && options.restoreFocus) {
    elements.sessionListSearchToggle?.focus({ preventScroll: true });
  }
}

function consoleSessionTabSnapshots() {
  return state.sessionTabs.order
    .map((sessionId) => state.sessionTabs.byId.get(sessionId)?.session)
    .filter(Boolean);
}

function projectConsoleSessionPages() {
  // 首批分页无法证明历史标签已删除，保留所有打开标签的轻量元信息。
  state.sessions = projectConsolePaginatedSessions(
    state.sessionPagination,
    consoleSessionTabSnapshots(),
  );
  return state.sessions;
}

const loadAllConsoleSessionPages = createConsoleSessionListLoader({
  pagination: state.sessionPagination,
  loadPage: loadConsoleSessionPage,
  isEnabled: () => Boolean(state.token),
  onError: (visibility) => {
    const error = new Error(t("会话分页响应无效"));
    state.sessionPagination[visibility].error = error.message;
    renderSessionList();
    return { error };
  },
});

async function loadConsoleSessionPage(visibility, options = {}) {
  const request = beginConsoleSessionPageRequest(
    state.sessionPagination,
    visibility,
    options,
  );
  if (!request) {
    return { skipped: true };
  }
  if (!state.sessionPagination[visibility].refresh) renderSessionList();
  try {
    const payload = await requestJson(consoleSessionPageUrl(request));
    if (!Array.isArray(payload?.items)) {
      throw new Error(t("会话分页响应无效"));
    }
    const applied = applyConsoleSessionPage(
      state.sessionPagination,
      request,
      payload,
    );
    if (applied && !state.sessionPagination[visibility].refresh) {
      projectConsoleSessionPages();
      renderSessionList();
    }
    return { applied, payload };
  } catch (error) {
    const applied = failConsoleSessionPage(
      state.sessionPagination,
      request,
      error,
    );
    if (applied) {
      projectConsoleSessionPages();
      renderSessionList();
    }
    return { applied, error: applied ? error : null, stale: !applied };
  }
}

function synchronizeConsoleSessionTabs() {
  const sessionsById = new Map(state.sessions.map((session) => [session.id, session]));
  for (const sessionId of state.sessionTabs.order) {
    const session = sessionsById.get(sessionId);
    const tab = state.sessionTabs.byId.get(sessionId);
    if (session && tab) {
      tab.session = reconcileConsoleSessionSnapshot(tab.session, session);
    }
  }
}

function scheduleSessionPageReconcile() {
  // revision 跳号和未知实体共用一个防抖刷新，避免连续增量触发重复首批请求。
  window.clearTimeout(state.sessionReconcileTimer);
  state.sessionReconcileTimer = window.setTimeout(() => {
    state.sessionReconcileTimer = 0;
    if (state.sessionLoading) {
      scheduleSessionPageReconcile();
      return;
    }
    void loadSessions({ listOnly: true, skipAutoSelect: true });
  }, SESSION_PAGE_RECONCILE_DELAY_MS);
}

async function loadSessions(options = {}) {
  if (!state.token) {
    return;
  }
  const loadId = state.sessionListLoadId + 1;
  state.sessionListLoadId = loadId;
  state.sessionLoading = true;
  try {
    const pageResults = await Promise.all([
      loadAllConsoleSessionPages("active", { reset: true }),
      loadAllConsoleSessionPages("hidden", { reset: true }),
    ]);
    if (state.sessionListLoadId !== loadId) return;
    const failed = pageResults.find((result) => result?.error);
    if (failed?.error) {
      showSessionNotice(
        failed.error instanceof Error ? failed.error.message : t("会话加载失败"),
        "risk",
      );
    }
    projectConsoleSessionPages();
    synchronizeConsoleSessionTabs();
    const activeTab = activeSessionTab();
    if (activeTab) {
      if (state.selectedSessionId !== activeTab.id) {
        restoreSessionTab(activeTab);
      }
      persistSessionTabs();
    }
    renderSessionList();
    if (state.selectedSessionId && (!options.listOnly || !activeTab?.loaded)) {
      await loadSelectedSession({ silent: true });
    } else {
      renderSessionWorkbench();
    }
    showSessionNotice.controller?.dismissByTag?.("network-error");
    for (const sessionId of state.sessionTabs.order) {
      const tab = state.sessionTabs.byId.get(sessionId);
      if (!tab || isCreateDraftTab(tab) || tab.id === state.selectedSessionId) {
        continue;
      }
      // 恢复标签只保留元信息；用户首次选中才加载历史，避免随标签数批量请求。
      if (tab.loaded) openSessionSocket(tab.id);
    }
  } catch (error) {
    showSessionNotice(error instanceof Error ? t(error.message) : t("会话加载失败"), "risk", {
      isNetworkError: Boolean(error?.isNetworkError),
      silent: Boolean(options.listOnly || options.silent),
      ...(error?.isNetworkError ? { tag: "network-error", durationMs: 6_000 } : {}),
    });
  } finally {
    if (state.sessionListLoadId === loadId) {
      state.sessionLoading = false;
    }
  }
}

async function selectSession(sessionId, options = {}) {
  if (sessionId === CREATE_DRAFT_TAB_ID) { openSessionCreatePanel(); return; }
  if (state.selectedSessionId === sessionId) {
    if (isCompactSessionViewport() && state.sessionListCompactOpen) {
      state.sessionListCompactOpen = false;
      renderSessionWorkbench();
    }
    return;
  }
  const session = options.session || state.sessions.find((item) => item.id === sessionId);
  if (!session || (session.hiddenAt && !options.allowHidden)) {
    return;
  }
  if (isCompactSessionViewport()) {
    state.sessionListCompactOpen = false;
  }
  closeSessionAgentDetail({ restoreFocus: false });
  captureActiveSessionTab();
  const opened = openSessionTab(state.sessionTabs, session, Date.now(), options);
  if (!opened.ok) {
    return;
  }
  if (opened.evictedTab) {
    disposeSessionTab(opened.evictedTab);
  }
  projectConsoleSessionPages();
  restoreSessionTab(opened.tab);
  persistSessionTabs();
  // 已加载的标签在首次渲染时就定位到离开时的阅读位置（贴底或可视消息锚点），
  // 不再先按当前滚动位置渲染、下一帧再跳回，避免切换标签时列表闪跳。
  const entryViewport = opened.tab.loaded ? sessionMessageScrollController.entryViewport() : undefined;
  renderSessionWorkbench({ messageViewport: entryViewport });
  renderSessionList();
  if (opened.tab.loaded) {
    openSessionSocket(sessionId);
    requestAnimationFrame(() => resizeSessionPromptInput());
  } else {
    // 分支已创建后先完成导航，历史页单独加载，避免网络慢时一直锁住分支按钮。
    if (options.backgroundLoad) void loadSelectedSession();
    else await loadSelectedSession();
  }
}

async function loadSelectedSession(options = {}) {
  const sessionId = state.selectedSessionId;
  if (!sessionId) {
    renderSessionWorkbench();
    return;
  }
  const requestId = beginSessionDetailRequest(state);
  const scrollRequest = captureSessionMessageViewport();
  try {
    await loadSessionTabData(sessionId, options);
    if (!isCurrentSessionDetailRequest(state, sessionId, requestId)) {
      return;
    }
    if (!options.silent) {
      scrollSessionMessagesToBottom(scrollRequest);
    }
    showSessionNotice.controller?.dismissByTag?.("network-error");
  } catch (error) {
    if (!isCurrentSessionDetailRequest(state, sessionId, requestId)) {
      return;
    }
    showSessionNotice(error instanceof Error ? t(error.message) : t("会话详情加载失败"), "risk", {
      isNetworkError: Boolean(error?.isNetworkError),
      silent: Boolean(options.silent),
      ...(error?.isNetworkError ? { tag: "network-error", durationMs: 6_000 } : {}),
    });
  }
}

async function loadOlderSessionEvents() {
  const tab = activeSessionTab();
  if (
    !tab?.loaded
    || tab.id !== state.selectedSessionId
    || tab.loadingOlderEvents
    || !tab.hasMoreOlderEvents
    || !hasOlderSessionCursor(tab)
  ) {
    return;
  }
  tab.loadingOlderEvents = true;
  tab.olderEventsError = "";
  projectSessionTabRefreshState(tab);
  renderSessionHistoryControl();
  try {
    for (
      let loadedPages = 0;
      loadedPages < SESSION_HISTORY_AUTO_CHAIN_PAGE_LIMIT;
      loadedPages += 1
    ) {
      const legacyCursor = String(tab.nextBefore || "").trim();
      const timelineCursor = tab.agentTimeline?.hasMore
        ? String(tab.agentTimeline.nextCursor || "").trim()
        : "";
      if (!legacyCursor && !timelineCursor) {
        break;
      }

      // 每页请求返回后才读取当前滚动位置，避免请求期间的用户滚动被旧快照覆盖。
      const [legacyPayload, timelinePage] = await Promise.all([
        legacyCursor
          ? requestJson(
              `/sessions/${encodeURIComponent(tab.id)}/events?before=${encodeURIComponent(legacyCursor)}&limit=${SESSION_OLDER_EVENT_FETCH_LIMIT}`,
            )
          : Promise.resolve(null),
        timelineCursor
          ? requestAgentTimelinePage(tab.id, timelineCursor)
          : Promise.resolve(null),
      ]);
      if (!state.sessionTabs.byId.has(tab.id)) {
        return;
      }
      const currentLegacyEvents = stripAgentTimelineEntries(tab.events);
      const mergedLegacy = legacyPayload
        ? mergeOlderSessionEvents(
            currentLegacyEvents,
            stripAgentTimelineEntries(legacyPayload.events || []),
          )
        : { events: currentLegacyEvents, trimmedLatest: false };
      const pageState = legacyPayload
        ? olderSessionPageState(legacyCursor, legacyPayload)
        : { hasMore: false, nextBefore: "" };
      Object.assign(
        tab.turnFileCounts,
        legacyPayload?.turnFileCounts || {},
      );
      Object.assign(
        tab.turnFileChanges,
        legacyPayload?.turnFileChanges || {},
      );
      if (timelinePage) {
        prependAgentTimelinePage(
          tab.agentTimeline,
          timelinePage,
          { preserveCurrentWindow: true },
        );
        Object.assign(tab.turnFileCounts, timelinePage.turnFileCounts || {});
        Object.assign(tab.turnFileChanges, timelinePage.turnFileChanges || {});
      }
      const combined = mergeAgentTimelineEntries(mergedLegacy.events, tab.agentTimeline);
      tab.events = mergeOlderSessionEvents([], combined).events;
      retainAgentTimelineEntries(tab.agentTimeline, tab.events);
      tab.hasMoreOlderEvents = pageState.hasMore || tab.agentTimeline.hasMore;
      tab.nextBefore = pageState.nextBefore;
      tab.historyMode = tab.historyMode
        || Boolean(legacyPayload?.events?.length)
        || Boolean(timelinePage?.items?.length);
      tab.trimmedLatestEvents = false;

      const active = state.sessionTabs.activeId === tab.id;
      if (active) {
        // 批次内始终保留同一个 loading 控件，前后高度一致，滚动补偿只包含新增历史。
        projectSessionTabRefreshState(tab);
        renderSessionHistoryControl();
        const viewport = captureSessionMessageViewport({ preservePrependAnchor: true });
        renderSessionMessages(viewport);
        // 冷却：历史补偿产生的程序性滚动不能触发顶部再次加载。
        tab._olderEventsCooldown = Date.now();
      }

      const shouldContinue = shouldContinueSessionHistoryBatch({
        loadedPages: loadedPages + 1,
        hasMore: tab.hasMoreOlderEvents,
        hasCursor: hasOlderSessionCursor(tab),
        scrollTop: elements.sessionMessages?.scrollTop || 0,
        active,
      });
      if (!shouldContinue) {
        break;
      }
      // 让当前页的 DOM 和 spinner 至少完成一帧，再开始下一页网络请求。
      await new Promise((resolve) => window.requestAnimationFrame(() => resolve()));
    }
  } catch (error) {
    tab.olderEventsError = error instanceof Error ? error.message : t("加载更早内容失败");
    if (error?.code === "session_timeline_cursor_invalid") {
      tab.historyMode = true;
    }
  } finally {
    tab.loadingOlderEvents = false;
    if (state.sessionTabs.activeId === tab.id) {
      projectSessionTabRefreshState(tab);
      renderSessionHistoryControl();
    }
  }
}

function handleSessionHistoryButton() {
  void loadOlderSessionEvents();
}

function handleSessionMessagesScroll() {
  const tab = activeSessionTab();
  sessionMessageScrollController.observeScroll();
  const currentScrollTop = elements.sessionMessages.scrollTop;
  if (tab?.id === state.selectedSessionId) {
    tab.scrollTop = currentScrollTop;
    tab.scrollHeight = elements.sessionMessages.scrollHeight;
  }
  if (
    currentScrollTop <= SESSION_HISTORY_TOP_THRESHOLD_PX
    && tab?.hasMoreOlderEvents
    && !tab.loadingOlderEvents
    && Date.now() - (tab?._olderEventsCooldown || 0) > SESSION_HISTORY_SCROLL_COOLDOWN_MS
  ) {
    void loadOlderSessionEvents();
  }
}

async function requestAgentTimelinePage(sessionId, cursor = "") {
  const params = new URLSearchParams({
    limit: String(AGENT_TIMELINE_FETCH_LIMIT),
  });
  if (cursor) {
    if (/^before:\d+$/.test(cursor)) params.set("beforeSequence", cursor.slice(7));
    else params.set("cursor", cursor);
  }
  return requestJson(
    `/sessions/${encodeURIComponent(sessionId)}/timeline?${params.toString()}`,
  );
}

async function loadSessionTabData(sessionId, options = {}) {
  const tab = state.sessionTabs.byId.get(sessionId);
  if (isCreateDraftTab(tab)) return;
  if (!tab || tab.loading) {
    return;
  }
  const restoringInitialSession = state.sessionInitialRestorePending
    && state.sessionTabs.activeId === sessionId;
  tab.loading = true;
  tab.requestGeneration += 1;
  const requestGeneration = tab.requestGeneration;
  try {
    const encoded = encodeURIComponent(sessionId);
    const [workbench, timelinePage] = await Promise.all([
      requestJson(`/sessions/${encoded}/workbench?limit=${SESSION_EVENT_FETCH_LIMIT}`),
      requestAgentTimelinePage(sessionId),
    ]);
    if (!state.sessionTabs.byId.has(sessionId) || tab.requestGeneration !== requestGeneration) {
      return;
    }
    // 查询期间用户可能继续阅读；只在响应完成、改变 DOM 前捕获当前阅读锚点。
    const messageViewport = state.sessionTabs.activeId === sessionId
      ? captureSessionMessageViewport()
      : null;
    if (workbench.session) {
      tab.session = reconcileConsoleSessionSnapshot(tab.session, workbench.session);
    }
    const initializeEvents = !tab.loaded;
    if (initializeEvents) {
      tab.turnFileCounts = Object.create(null);
      tab.turnFileChanges = Object.create(null);
    }
    Object.assign(
      tab.turnFileCounts,
      workbench.events?.turnFileCounts || {},
    );
    Object.assign(
      tab.turnFileChanges,
      workbench.events?.turnFileChanges || {},
    );
    if (timelinePage) {
      if (initializeEvents || !tab.agentTimeline.loaded) {
        resetAgentTimelinePage(tab.agentTimeline, timelinePage);
      } else {
        mergeLatestAgentTimelinePage(tab.agentTimeline, timelinePage, { keepOlder: tab.historyMode });
      }
      Object.assign(tab.turnFileCounts, timelinePage.turnFileCounts || {});
      Object.assign(tab.turnFileChanges, timelinePage.turnFileChanges || {});
    }
    const latestLegacyEvents = mergeSessionSnapshotWithOptimisticInputs(
      timelinePage ? stripAgentTimelineEntries(tab.events) : tab.events,
      timelinePage
        ? stripAgentTimelineEntries(workbench.events?.events || [])
        : (workbench.events?.events || []),
    );
    const latestEvents = timelinePage
      ? mergeAgentTimelineEntries(latestLegacyEvents, tab.agentTimeline)
      : latestLegacyEvents;
    if (initializeEvents) {
      const pageState = olderSessionPageState("", workbench.events || {});
      tab.events = latestEvents;
      tab.hasMoreOlderEvents = pageState.hasMore || tab.agentTimeline.hasMore;
      tab.nextBefore = pageState.nextBefore;
      tab.loadingOlderEvents = false;
      tab.olderEventsError = "";
      tab.trimmedLatestEvents = false;
      tab.historyMode = false;
    } else {
      if (tab.historyMode) {
        // 历史模式保留已加载工作集，同时合并后台快照中的新增和更新。
        // 回到底部只恢复跟随，不释放已加载历史；关闭或淘汰 Tab 后由 GC 回收。
        tab.events = mergeHistorySessionEvents(tab.events, latestEvents).events;
      } else {
        // 正常实时窗口必须保留最新一侧，避免窗口满载时裁掉终态回答。
        const merged = mergeLatestSessionEvents(tab.events, latestEvents);
        tab.events = merged.events;
        if (merged.trimmedOlder) {
          const firstTimestamp = String(tab.events[0]?.message?.timestamp || "").trim();
          if (firstTimestamp) {
            tab.hasMoreOlderEvents = true;
            tab.nextBefore = firstTimestamp;
          }
        }
      }
    }
    retainAgentTimelineEntries(tab.agentTimeline, tab.events);
    tab.hasMoreOlderEvents = Boolean(String(tab.nextBefore || "").trim())
      || Boolean(
        tab.agentTimeline?.hasMore
        && String(tab.agentTimeline.nextCursor || "").trim(),
      );
    tab.planSnapshot = sessionPlanSnapshotFromEvents(tab.events);
    tab.subagentSnapshot = sessionSubagentSnapshotFromEvents(tab.events);
    tab.tokenUsage = normalizeTokenUsage(workbench.tokenUsage) || tokenUsageFromEvents(tab.events);
    tab.summary = workbench.summary || null;
    tab.overview = workbench.overview || null;
    tab.changes = workbench.changes || null;
    tab.approvals = workbench.approvals || [];
    tab.inputRequests = workbench.inputRequests || [];
    tab.loaded = true;
    projectConsoleSessionPages();
    if (state.sessionTabs.activeId === sessionId) {
      projectSessionTabRefreshState(tab);
      renderSessionWorkbench({ messageViewport });
      if (tab.filePaneOpen) {
        await loadSessionFiles(tab.filePath || "");
      }
    } else {
      scheduleSessionTabsRender();
    }
    openSessionSocket(sessionId);
    showSessionNotice.controller?.dismissByTag?.("network-error");
  } catch (error) {
    if (error?.status === 404) {
      closeConsoleSessionTab(sessionId);
      return;
    }
    tab.connectionStatus = "error";
    if (state.sessionTabs.activeId === sessionId) {
      showSessionNotice(error instanceof Error ? t(error.message) : t("会话详情加载失败"), "risk", {
        isNetworkError: Boolean(error?.isNetworkError),
        silent: Boolean(options.silent),
        ...(error?.isNetworkError ? { tag: "network-error", durationMs: 6_000 } : {}),
      });
    }
  } finally {
    tab.loading = false;
    if (restoringInitialSession) {
      await settleSessionInitialRestore(sessionId, tab);
    } else {
      renderSessionInitialRestoreState();
    }
  }
}

function cancelSessionRealtimeRender() {
  if (state.sessionRealtimeRenderFrame) {
    cancelAnimationFrame(state.sessionRealtimeRenderFrame);
    state.sessionRealtimeRenderFrame = 0;
  }
  state.sessionRealtimeListDirty = false;
  state.sessionRealtimeMessagesDirty = false;
}

function renderSessionRealtimeUpdate(viewport, options = {}) {
  if (options.refreshList) {
    renderSessionList();
  }
  renderSessionDetailShell();
  renderSessionPendingBanner();
  renderSessionPlanPanel();
  renderSessionAgentPanel();
  renderSessionAgentDetail();
  if (options.refreshMessages) {
    renderSessionMessages(viewport);
  }
  renderSessionDrawer();
}

function scheduleSessionRealtimeRender(sessionId, options = {}) {
  state.sessionRealtimeListDirty ||= options.refreshList === true;
  state.sessionRealtimeMessagesDirty ||= options.refreshMessages !== false;
  if (state.sessionRealtimeRenderFrame) {
    return;
  }
  state.sessionRealtimeRenderFrame = requestAnimationFrame(() => {
    const refreshList = state.sessionRealtimeListDirty;
    const refreshMessages = state.sessionRealtimeMessagesDirty;
    state.sessionRealtimeRenderFrame = 0;
    state.sessionRealtimeListDirty = false;
    state.sessionRealtimeMessagesDirty = false;
    if (state.selectedSessionId !== sessionId) {
      if (refreshList) {
        renderSessionList();
      }
      return;
    }
    // 延迟帧执行前读取当前位置，不能恢复实时事件刚到达时的旧滚动快照。
    const viewport = refreshMessages ? captureSessionMessageViewport() : null;
    renderSessionRealtimeUpdate(viewport, { refreshList, refreshMessages });
  });
}

function closeSessionSocket(sessionId = state.selectedSessionId, options = {}) {
  const tab = state.sessionTabs.byId.get(sessionId);
  if (!tab) {
    return;
  }
  window.clearTimeout(tab.refreshTimer);
  tab.refreshTimer = 0;
  window.clearTimeout(tab.overviewRefreshTimer);
  tab.overviewRefreshTimer = 0;
  tab.overviewRequestGeneration += 1;
  if (options.permanent !== false) {
    if (!tab.reconnect) {
      tab.reconnect = createReconnectState();
    }
    invalidateReconnectState(tab.reconnect, window.clearTimeout.bind(window));
  }
  if (tab.socket) {
    const socket = tab.socket;
    tab.socket = null;
    socket.close();
  }
  tab.connectionStatus = options.permanent === false ? "disconnected" : "closed";
  if (state.selectedSessionId === sessionId) {
    cancelSessionRealtimeRender();
  }
}

function scheduleSessionSocketReconnect(tab) {
  if (!tab || !state.token || !state.sessionTabs.byId.has(tab.id)) {
    return;
  }
  if (!tab.reconnect) {
    tab.reconnect = createReconnectState();
  }
  if (tab.reconnect.intentionalClose || tab.reconnect.timer) {
    return;
  }
  if (globalThis.navigator?.onLine === false) {
    if (!isCreateDraftTab(tab)) tab.connectionStatus = "offline";
    scheduleSessionTabsRender();
    return;
  }
  const delay = reconnectDelayMs(tab.reconnect.attempt);
  tab.reconnect.attempt += 1;
  tab.connectionStatus = "reconnecting";
  tab.reconnect.timer = window.setTimeout(() => {
    tab.reconnect.timer = 0;
    openSessionSocket(tab.id);
  }, delay);
  scheduleSessionTabsRender();
}

function syncRealtimeTabToProjection(tab) {
  if (state.sessionTabs.activeId !== tab.id) {
    return;
  }
  state.sessionEvents = tab.events;
  state.sessionPlanSnapshot = tab.planSnapshot;
  state.sessionSubagentSnapshot = tab.subagentSnapshot;
  state.sessionTokenUsage = tab.tokenUsage;
  state.sessionOverview = tab.overview;
  state.sessionChanges = tab.changes;
  state.sessionApprovals = tab.approvals;
  state.sessionInputRequests = tab.inputRequests;
}

function isSessionCockpitMessage(message) {
  if ([
    "session-user-input",
    "session-status",
    "session-finished",
    "session-plan-updated",
    "session-subagents-updated",
    "session-generated-image",
    "approval-requested",
    "approval-resolved",
    "input-requested",
    "input-resolved",
    "error",
  ].includes(message?.type)) {
    return true;
  }
  if (message?.type !== "session-output") {
    return false;
  }
  return ["item/completed", "turn/diff/updated"].includes(
    String(message.payload?.eventType || ""),
  );
}

async function refreshSessionCockpit(tab) {
  if (!tab || !state.token || !state.sessionTabs.byId.has(tab.id)) {
    return;
  }
  tab.overviewRequestGeneration += 1;
  const generation = tab.overviewRequestGeneration;
  try {
    const payload = await requestJson(
      `/sessions/${encodeURIComponent(tab.id)}/overview`,
    );
    if (
      !state.sessionTabs.byId.has(tab.id)
      || generation !== tab.overviewRequestGeneration
    ) {
      return;
    }
    const viewport = state.sessionTabs.activeId === tab.id
      ? captureSessionMessageViewport({ preserveVisibleMessageAnchor: true })
      : null;
    tab.overview = payload.overview || tab.overview;
    tab.changes = payload.changes || tab.changes;
    Object.assign(tab.turnFileCounts, payload.turnFileCounts || {});
    Object.assign(tab.turnFileChanges, payload.turnFileChanges || {});
    tab.tokenUsage = normalizeTokenUsage(payload.tokenUsage) || tab.tokenUsage;
    if (state.sessionTabs.activeId === tab.id) {
      syncRealtimeTabToProjection(tab);
      renderSessionDrawer();
      renderSessionMessages(viewport);
    }
  } catch (error) {
    if (error?.status === 404) {
      return;
    }
    // 概览刷新失败不影响消息实时流；下一条关键事件会自动重试。
  }
}

function scheduleSessionCockpitRefresh(tab) {
  if (!tab || tab.overviewRefreshTimer) {
    return;
  }
  tab.overviewRefreshTimer = window.setTimeout(() => {
    tab.overviewRefreshTimer = 0;
    void refreshSessionCockpit(tab);
  }, 800);
}

function applyLatestSessionEventWindow(tab, entries) {
  const bounded = limitLatestSessionEvents(entries);
  tab.events = bounded.events;
  retainAgentTimelineEntries(tab.agentTimeline, tab.events);
  if (!bounded.trimmedOlder) {
    return;
  }
  const firstTimestamp = String(tab.events[0]?.message?.timestamp || "").trim();
  if (firstTimestamp) {
    tab.hasMoreOlderEvents = true;
    tab.nextBefore = firstTimestamp;
  }
}

function applySessionSocketMessage(tab, message) {
  if (message.type === "session-subagent-output") {
    appendSessionAgentDetailLiveEvent(message);
    return;
  }
  if (message.type === "session-timeline") {
    const trimRevision = tab.agentTimeline.trimRevision;
    const timelineUpdate = applyAgentTimelineMessage(tab.agentTimeline, message, { keepOlder: tab.historyMode });
    if (!timelineUpdate.changed) {
      return;
    }
    if (timelineUpdate.created > 0 || trimRevision !== tab.agentTimeline.trimRevision) {
      if (tab.historyMode) {
        // 时间线 reducer 已按 itemId 去重；历史模式只合并，不裁掉当前工作集。
        tab.events = mergeHistorySessionEvents(
          tab.events,
          mergeAgentTimelineEntries(
            stripAgentTimelineEntries(tab.events),
            tab.agentTimeline,
          ),
        ).events;
        retainAgentTimelineEntries(tab.agentTimeline, tab.events);
      } else {
        // 正常模式：重建事件窗口以包含新 item。
        applyLatestSessionEventWindow(
          tab,
          mergeAgentTimelineEntries(
            stripAgentTimelineEntries(tab.events),
            tab.agentTimeline,
          ),
        );
      }
    }
    const nextTimelinePlanSnapshot = sessionPlanSnapshotFromMessage(message);
    if (nextTimelinePlanSnapshot) {
      tab.planSnapshot = nextTimelinePlanSnapshot;
    }
    if (state.sessionTabs.activeId === tab.id) {
      syncRealtimeTabToProjection(tab);
      scheduleSessionRealtimeRender(tab.id, { refreshMessages: true });
    } else {
      scheduleSessionTabsRender();
    }
    return;
  }
  void playConsoleEventSound(message);
  const reconciledInput = reconcileOptimisticSessionInput(
    tab.events,
    message,
  );
  if (tab.historyMode) {
    if (reconciledInput.matched) {
      // 乐观消息确认是低频替换，完整归一化可确保临时项不会残留。
      tab.events = mergeHistorySessionEvents([], reconciledInput.entries).events;
    } else {
      // 高频实时事件只检查有界尾窗并原地追加，避免反复扫描完整历史工作集。
      appendHistorySessionEvent(tab.events, { message });
    }
  } else {
    const nextEntries = reconciledInput.matched
      ? reconciledInput.entries
      : mergeSessionEventEntries(tab.events, [{ message }]);
    applyLatestSessionEventWindow(
      tab,
      nextEntries,
    );
  }
  const nextPlanSnapshot = sessionPlanSnapshotFromMessage(message);
  if (nextPlanSnapshot) {
    tab.planSnapshot = nextPlanSnapshot;
  }
  const agentOrigins = (snapshot) => JSON.stringify((snapshot?.agents || []).map((agent) =>
    [agent.id, agent.threadId, agent.parentTurnId, agent.originToolCallId, agent.turnId]));
  const previousAgentOrigins = message.type === "session-subagents-updated" ? agentOrigins(tab.subagentSnapshot) : "";
  // Gateway 下发完整快照；只与现有快照合并，按 revision 防乱序且不扫描整个事件窗口。
  tab.subagentSnapshot = message.type === "session-subagents-updated"
    ? mergeSessionSubagentMessage(tab.subagentSnapshot, message)
    : sessionSubagentSnapshotFromEvents(tab.events);
  tab.tokenUsage = mergeTokenUsage(tab.tokenUsage, tokenUsageFromMessage(message));
  if (message.payload?.session) {
    tab.session = reconcileConsoleSessionSnapshot(tab.session, message.payload.session);
    projectConsoleSessionPages();
  }
  if (message.type === "approval-requested" && message.payload?.approval) {
    tab.approvals = [message.payload.approval, ...tab.approvals.filter((item) => item.id !== message.payload.approval.id)];
  }
  if (message.type === "approval-resolved" && message.payload?.approval) {
    tab.approvals = tab.approvals.map((item) => item.id === message.payload.approval.id ? message.payload.approval : item);
  }
  if (message.type === "input-requested" && message.payload?.request) {
    tab.inputRequests = [message.payload.request, ...tab.inputRequests.filter((item) => item.id !== message.payload.request.id)];
  }
  if (message.type === "input-resolved" && message.payload?.request) {
    tab.inputRequests = [message.payload.request, ...tab.inputRequests.filter((item) => item.id !== message.payload.request.id)];
  }
  if (isSessionCockpitMessage(message)) {
    scheduleSessionCockpitRefresh(tab);
  }
  if (state.sessionTabs.activeId === tab.id) {
    syncRealtimeTabToProjection(tab);
    scheduleSessionRealtimeRender(tab.id, {
      refreshList: Boolean(message.payload?.session),
      // 只有任务身份/锚点变化才重新分段，纯进度更新仍只刷新卡片。
      refreshMessages: message.type !== "session-subagents-updated"
        || previousAgentOrigins !== agentOrigins(tab.subagentSnapshot),
    });
  } else {
    if (["session-finished", "approval-requested", "input-requested", "error"].includes(message.type)) {
      tab.unreadCount = Math.min(99, tab.unreadCount + 1);
    }
    scheduleSessionTabsRender();
  }
}

function openSessionSocket(sessionId) {
  if (sessionId === CREATE_DRAFT_TAB_ID) return;
  const tab = state.sessionTabs.byId.get(sessionId);
  if (!tab || !tab.loaded || !state.token) {
    return;
  }
  if (tab.socket?.readyState === WebSocket.OPEN || tab.socket?.readyState === WebSocket.CONNECTING) {
    return;
  }
  if (globalThis.navigator?.onLine === false) {
    if (!isCreateDraftTab(tab)) tab.connectionStatus = "offline";
    return;
  }
  if (!tab.reconnect) {
    tab.reconnect = createReconnectState();
  }
  const reconnecting = tab.reconnect.attempt > 0 || tab.connectionStatus === "reconnecting";
  const generation = beginConnectionGeneration(tab.reconnect);
  const params = new URLSearchParams({
    sessionId,
    token: state.token,
    clientType: "console",
    clientInstanceId: state.consoleClientInstanceId,
    viewId: state.consoleViewId,
  });
  const socket = consoleE2eeTransport.createWebSocket(buildConsoleWebSocketUrl(
    `/ws?${params.toString()}`,
    window.location,
    CONSOLE_BASE_PATH,
  ));
  socket.sessionId = sessionId;
  tab.socket = socket;
  tab.connectionStatus = "connecting";
  socket.addEventListener("open", () => {
    if (tab.socket !== socket || !isCurrentConnectionGeneration(tab.reconnect, generation)) {
      return;
    }
    resetReconnectState(tab.reconnect);
    tab.connectionStatus = "connected";
    scheduleSessionTabsRender();
    if (reconnecting && tab.loaded) {
      void state.sessionReconcileQueue.add(() => loadSessionTabData(tab.id, { silent: true }));
    }
  });
  socket.addEventListener("message", (event) => {
    if (tab.socket !== socket || !isCurrentConnectionGeneration(tab.reconnect, generation)) {
      return;
    }
    let message;
    try {
      message = JSON.parse(event.data);
    } catch {
      return;
    }
    if (message.sessionId !== sessionId) {
      return;
    }
    if (message.type === "gateway-ready" || message.type === "pong") {
      return;
    }
    applySessionSocketMessage(tab, message);
    if (shouldRefreshSelectedSessionSnapshot(message)) {
      scheduleSessionRefresh(sessionId);
    }
  });
  socket.addEventListener("close", () => {
    if (tab.socket !== socket || !isCurrentConnectionGeneration(tab.reconnect, generation)) {
      return;
    }
    tab.socket = null;
    tab.connectionStatus = "disconnected";
    scheduleSessionSocketReconnect(tab);
  });
  socket.addEventListener("error", () => {
    socket.close();
  });
}

function shouldRefreshSelectedSessionSnapshot(message) {
  if (message.type === "session-finished" || message.type === "error") {
    return true;
  }
  if (message.type === "session-status") {
    const status = message.payload?.status;
    return status === "completed" || status === "failed" || status === "cancelled";
  }
  return false;
}

function scheduleSessionRefresh(sessionId) {
  const tab = state.sessionTabs.byId.get(sessionId);
  if (!tab) {
    return;
  }
  window.clearTimeout(tab.refreshTimer);
  tab.refreshTimer = window.setTimeout(() => {
    tab.refreshTimer = 0;
    void state.sessionReconcileQueue.add(() => loadSessionTabData(sessionId, { silent: true }));
  }, 600);
}

async function submitSessionInput(event) {
  event.preventDefault();
  const session = selectedSession();
  if (state.sessionImageFeedback?.sessionId && state.sessionImageFeedback.sessionId !== session?.id) return;
  const submission = imageFeedbackSubmission(elements.sessionPromptInput.value, state.sessionImageFeedback, session?.id);
  const prompt = submission.prompt;
  const composer = sessionComposerAction({
    sessionStatus: session?.status || "",
    prompt,
    canContinue: canContinueSession(session),
    capabilities: sessionProviderCapabilities(session),
    loading: state.sessionActionLoading,
    runtimeConfigSaving: state.sessionRuntimeConfigSaving,
  });
  if (!session || composer.buttonDisabled) {
    return;
  }
  closeSessionContextMenu();
  if (composer.action === "interrupt") {
    await interruptSelectedSession();
    return;
  }
  const submittedSessionId = session.id;
  const submittedTab = sessionTabFor(submittedSessionId);
  const pendingAttachments = [...state.sessionPendingAttachments, ...submission.files];
  const assistant = isAssistantSession(session);
  const pendingWorkspaceFileRefs = assistant
    ? []
    : state.sessionPendingWorkspaceFileRefs.slice();
  const endpoint = session.status === "running" || session.status === "starting" ? "steer" : "turns";
  state.sessionActionLoading = true;
  state.sessionAttachmentUploading = pendingAttachments.length > 0;
  const optimisticInputId = globalThis.crypto?.randomUUID?.()
    || `session-input-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  if (submittedTab) {
    const optimisticEntry = createOptimisticSessionInputEntry({
      id: optimisticInputId,
      sessionId: submittedSessionId,
      prompt,
      workspaceFileRefs: pendingWorkspaceFileRefs,
    });
    if (submittedTab.historyMode) {
      submittedTab.events = mergeHistorySessionEvents(
        submittedTab.events,
        [optimisticEntry],
      ).events;
    } else {
      applyLatestSessionEventWindow(
        submittedTab,
        mergeSessionEventEntries(submittedTab.events, [optimisticEntry]),
      );
    }
    if (state.sessionTabs.activeId === submittedSessionId) {
      syncRealtimeTabToProjection(submittedTab);
      scheduleSessionRealtimeRender(submittedSessionId);
    }
  }
  renderSessionShell();
  try {
    // 附件先落到会话工作区，再把轻量元数据随本轮请求提交。
    const uploadedAttachments = await uploadConsoleSessionAttachments({
      token: state.token,
      sessionId: submittedSessionId,
      files: pendingAttachments,
      fetchImpl: consoleE2eeTransport.fetch,
      onUnauthorized: () => showLogin(t("登录已失效，请重新登录。")),
      resolvePath: (path) => withConsoleBasePath(path, CONSOLE_BASE_PATH),
    });
    if (submittedTab) {
      submittedTab.events = updateOptimisticSessionInputAttachments(
        submittedTab.events,
        optimisticInputId,
        uploadedAttachments,
      );
      if (state.sessionTabs.activeId === submittedSessionId) {
        syncRealtimeTabToProjection(submittedTab);
        scheduleSessionRealtimeRender(submittedSessionId);
      }
    }
    await requestJson(`/sessions/${encodeURIComponent(submittedSessionId)}/${endpoint}`, {
      method: "POST",
      body: JSON.stringify({
        prompt,
        ...(endpoint === "steer" ? { clientUserMessageId: optimisticInputId,
          ...(session.provider === "pi-agent" ? { deliveryMode: "steer" } : {}) } : {}),
        ...(uploadedAttachments.length > 0 ? { attachments: uploadedAttachments } : {}),
        ...(pendingWorkspaceFileRefs.length > 0
          ? { workspaceFileRefs: pendingWorkspaceFileRefs }
          : {}),
      }),
    });
    if (submittedTab) {
      submittedTab.draft = "";
      submittedTab.pendingAttachments = [];
      submittedTab.imageFeedback = null;
      submittedTab.pendingWorkspaceFileRefs = [];
    }
    if (state.selectedSessionId === submittedSessionId) {
      elements.sessionPromptInput.value = "";
      resetSessionPendingContext();
      resizeSessionPromptInput();
    }
    await loadSessions({ listOnly: true });
    await loadSelectedSession();
  } catch (error) {
    if (submittedTab) {
      submittedTab.events = removeOptimisticSessionInput(
        submittedTab.events,
        optimisticInputId,
      );
      if (state.sessionTabs.activeId === submittedSessionId) {
        syncRealtimeTabToProjection(submittedTab);
        scheduleSessionRealtimeRender(submittedSessionId);
      }
    }
    if (!(error instanceof Error) || error.message !== "unauthorized") {
      showSessionNotice(error instanceof Error ? error.message : t("提交失败"), "risk");
    }
  } finally {
    state.sessionActionLoading = false;
    state.sessionAttachmentUploading = false;
    renderSessionWorkbench();
  }
}

async function interruptSelectedSession() {
  const session = selectedSession();
  if (
    !session
    || !sessionProviderCapabilities(session).actions.interrupt
    || state.sessionActionLoading
  ) {
    return;
  }
  closeSessionContextMenu();
  state.sessionActionLoading = true;
  renderSessionShell();
  try {
    await requestJson(`/sessions/${encodeURIComponent(session.id)}/interrupt`, { method: "POST" });
    await loadSessions({ listOnly: true });
    await loadSelectedSession();
  } catch (error) {
    showSessionNotice(error instanceof Error ? error.message : t("中断失败"), "risk");
  } finally {
    state.sessionActionLoading = false;
    renderSessionWorkbench();
  }
}

async function resolveApproval(approvalId, decision) {
  const session = selectedSession();
  const approval = state.sessionApprovals.find((item) => item.id === approvalId);
  if (!session || !allowedApprovalDecisions(approval).includes(decision)) {
    return;
  }
  try {
    const payload = await requestJson(`/sessions/${encodeURIComponent(session.id)}/approvals/${encodeURIComponent(approvalId)}/resolve`, {
      method: "POST",
      body: JSON.stringify({ decision }),
    });
    state.sessionApprovals = state.sessionApprovals.map((item) => item.id === approvalId ? payload.approval : item);
    renderSessionWorkbench();
  } catch (error) {
    showSessionNotice(error instanceof Error ? error.message : t("授权处理失败"), "risk");
  }
}

async function resolveInputRequest(requestId, answers, options = {}) {
  const sessionId = options.sessionId || selectedSession()?.id;
  if (!sessionId) throw new Error(t("会话已关闭"));
  const payload = await requestJson('/sessions/' + encodeURIComponent(sessionId) + '/input-requests/' + encodeURIComponent(requestId) + '/resolve', {
    method: "POST",
    body: JSON.stringify({ answers, submissionId: options.submissionId,
      skippedQuestionIds: options.skippedQuestionIds, continueAfterTurn: options.continueAfterTurn, cancel: options.cancel }),
  });
  const tab = state.sessionTabs.byId.get(sessionId);
  if (tab) tab.inputRequests = [payload.request, ...tab.inputRequests.filter((item) => item.id !== requestId)];
  if (state.selectedSessionId === sessionId) {
    state.sessionInputRequests = [payload.request, ...state.sessionInputRequests.filter((item) => item.id !== requestId)];
    renderSessionWorkbench();
  }
  return payload.request;
}

function renderAll() {
  renderAllWithOptions();
}

function renderLocaleToggleButtons() {
  const isEnglish = getConsoleLocale() === "en";
  const label = isEnglish ? "EN" : "中";
  const actionLabel = t(isEnglish ? "切换到中文" : "切换到英文");
  for (const button of [elements.localeToggleButton, elements.loginLocaleToggleButton]) {
    if (!button) continue;
    button.title = actionLabel;
    button.setAttribute("aria-label", actionLabel);
    const labelNode = button.querySelector(".locale-toggle-label");
    if (labelNode) labelNode.textContent = label;
  }
}

function renderLocaleSensitiveView() {
  applyStaticConsoleTranslations(document);
  renderLocaleToggleButtons();
  renderSoundToggle();
  renderSessionSendShortcut();
  applyTheme();
  if (!state.token) return;
  renderProviderCards(state.providers);
  modelReasoningController.syncProviders();
  if (state.summary) renderAllWithOptions({ skipAnimation: true });
  if (state.view === "sessions") renderSessionWorkbench();
  extensionFeatureLoader.peek()?.render?.();
  scheduleFeatureLoader.peek()?.render?.();
  memoryFeatureLoader.peek()?.render?.();
  notificationChannelFeatureLoader.peek()?.render?.();
  renderRelayAccess();
}

function toggleLocale() {
  toggleConsoleLocale();
}

function renderAllWithOptions(options = {}) {
  const summary = state.summary;
  if (!summary) {
    return;
  }
  renderMetricSummary(summary);
  renderWorkspaces(summary);
  extensionFeatureLoader.peek()?.syncWorkspaces();
  workspaceSuggestionsController.sync(summary.workspaces);
  // 目录更新统一经过表单渲染，异步默认值才能与草稿基准一并更新。
  renderSessionCreatePanel();
  if (state.view === "providers" && providerPageTabs.current() === "usage") renderUsage(summary);
  refreshSelectedProviderModelUsage();
  syncApprovalDetails(summary);
  renderDiagnostics(summary);
  renderServerHealth();
  if (state.view === "providers" && providerPageTabs.current() === "usage") {
    void loadUsageAnalytics();
  }
  if (options.refreshSessions && state.view === "sessions") {
    void loadSessions({ listOnly: true, skipAutoSelect: true });
  }
  if (options.skipAnimation) {
    return;
  }
  if (!state.hasPlayedIntro) {
    state.hasPlayedIntro = true;
    runIntroAnimation();
  } else {
    runRefreshAnimation();
  }
}

function renderUsageAnalyticsStatus() {
  if (!elements.usageAnalyticsMessage) return;
  elements.usageAnalyticsMessage.textContent = state.usageAnalyticsLoading
    ? t("正在读取本地用量…")
    : state.usageAnalyticsError;
  elements.usageAnalyticsMessage.hidden = !elements.usageAnalyticsMessage.textContent;
}

async function loadUsageAnalytics(options = {}) {
  if (!state.token) return state.usageAnalytics;
  const period = state.usagePeriod;
  const cached = state.usageAnalyticsByPeriod.get(period);
  if (!options.refresh && cached && Date.now() - cached.loadedAt < 15_000) {
    state.usageAnalytics = cached.value;
    state.usageAnalyticsError = "";
    renderUsageAnalytics(cached.value);
    renderUsageAnalyticsStatus();
    return cached.value;
  }

  const requestId = ++state.usageAnalyticsRequestId;
  state.usageAnalyticsLoading = true;
  state.usageAnalyticsError = "";
  state.usageAnalytics = cached?.value ?? null;
  if (state.usageAnalytics) renderUsageAnalytics(state.usageAnalytics);
  renderUsageAnalyticsStatus();
  try {
    const analytics = await requestJson(
      `/console-api/usage-analytics?period=${encodeURIComponent(period)}&view=console`,
    );
    if (
      requestId !== state.usageAnalyticsRequestId
      || state.usagePeriod !== period
      || !state.token
    ) {
      return state.usageAnalytics;
    }
    state.usageAnalytics = analytics;
    state.usageAnalyticsByPeriod.set(period, {
      value: analytics,
      loadedAt: Date.now(),
    });
    renderUsageAnalytics(analytics);
    return analytics;
  } catch (error) {
    if (requestId !== state.usageAnalyticsRequestId) {
      return state.usageAnalytics;
    }
    if (!(error instanceof Error && error.message === "unauthorized")) {
      state.usageAnalyticsError = state.usageAnalytics
        ? t("刷新失败，显示上次结果")
        : t("暂时无法读取本地用量，请稍后重试");
    }
    return state.usageAnalytics;
  } finally {
    if (requestId === state.usageAnalyticsRequestId) {
      state.usageAnalyticsLoading = false;
      renderUsageAnalyticsStatus();
    }
  }
}

function consoleWebSocketUrl() {
  const params = new URLSearchParams({
    token: state.token,
    clientType: "console",
    clientInstanceId: state.consoleClientInstanceId,
    viewId: state.consoleViewId,
    sessionListMode: "paginated",
    view: "console",
  });
  return buildConsoleWebSocketUrl(
    `/console-ws?${params.toString()}`,
    window.location,
    CONSOLE_BASE_PATH,
  );
}

function closeConsoleSocket(options = {}) {
  window.clearTimeout(state.consoleReconnect.timer);
  window.clearTimeout(state.consoleSummaryRefreshTimer);
  state.consoleReconnect.timer = 0;
  state.consoleSummaryRefreshTimer = 0;
  if (options.permanent !== false) {
    invalidateReconnectState(state.consoleReconnect, window.clearTimeout.bind(window));
  }
  if (state.consoleSocket) {
    const socket = state.consoleSocket;
    state.consoleSocket = null;
    socket.close();
  }
  state.consoleSocketReady = false;
}

function scheduleConsoleReconnect() {
  window.clearTimeout(state.consoleReconnect.timer);
  state.consoleReconnect.timer = 0;
  if (
    !state.token
    || state.consoleReconnect.intentionalClose
    || elements.dashboardView.classList.contains("hidden")
  ) {
    return;
  }
  if (globalThis.navigator?.onLine === false) {
    return;
  }
  const delay = reconnectDelayMs(state.consoleReconnect.attempt);
  state.consoleReconnect.attempt += 1;
  state.consoleReconnect.timer = window.setTimeout(() => {
    state.consoleReconnect.timer = 0;
    openConsoleSocket();
  }, delay);
}

function applyConsoleSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== "object") {
    return;
  }
  state.summary = snapshot.summary || state.summary;
  state.serverHealth = snapshot.serverHealth || state.serverHealth;
  state.clients = snapshot.clients || state.clients;
  state.consoleRevision = Math.max(0, Math.trunc(snapshot.revision || 0));
  state.consoleSummaryDirty = false;
  state.consoleSummaryLastRefreshAt = Date.now();
  if (Array.isArray(snapshot.sessions)) {
    const paginationInitialized = state.sessionPagination.active.initialized
      || state.sessionPagination.hidden.initialized;
    if (!paginationInitialized) {
      state.sessions = snapshot.sessions;
    }
  }
  renderAllWithOptions({ refreshSessions: false });
  if (state.view === "sessions") {
    renderSessionWorkbench();
  }
}

function scheduleConsoleSummaryRefresh(force = false) {
  window.clearTimeout(state.consoleSummaryRefreshTimer);
  state.consoleSummaryRefreshTimer = 0;
  const delay = consoleSummaryRefreshDelay({
    dirty: state.consoleSummaryDirty,
    view: state.view,
    now: Date.now(),
    lastRefreshAt: state.consoleSummaryLastRefreshAt,
    force,
  });
  if (delay === null) {
    return;
  }
  state.consoleSummaryRefreshTimer = window.setTimeout(async () => {
    state.consoleSummaryRefreshTimer = 0;
    await refreshDashboard({ refreshSessions: false });
  }, delay);
}

function applyConsoleSessionUpdates(payload) {
  const result = applyConsoleSessionsUpdate({
    sessions: state.sessions,
    revision: state.consoleRevision,
    seenEventKeys: state.consoleSeenEventKeys,
  }, payload);
  state.consoleRevision = result.revision;
  state.consoleSummaryDirty = true;
  for (const event of result.events) {
    void playConsoleEventSound(event);
  }

  const sessionUpdates = payload?.sessions || [];
  const paginationUpdate = applyConsolePaginatedSessionUpdates(
    state.sessionPagination,
    sessionUpdates,
  );
  for (const session of sessionUpdates) {
    const tab = state.sessionTabs.byId.get(session?.id);
    if (tab) {
      const previousSession = tab.session;
      tab.session = reconcileConsoleSessionSnapshot(tab.session, session);
      if (tab.loaded && shouldReconcileTerminalSession(previousSession, tab.session)) {
        // 状态与详情走不同连接；终态只触发一次防抖快照，补齐仍在详情通道排队的长回答。
        scheduleSessionRefresh(tab.id);
      }
    }
  }
  projectConsoleSessionPages();
  renderSessionList();
  scheduleSessionTabsRender();
  if (state.selectedSessionId && (payload?.sessions || []).some((session) => session?.id === state.selectedSessionId)) {
    renderSessionDetailShell();
  }
  if (result.requiresReconcile || paginationUpdate?.requiresRefresh) {
    scheduleSessionPageReconcile();
  }
  scheduleConsoleSummaryRefresh();
}

function openConsoleSocket() {
  if (!state.token || state.consoleSocket?.readyState === WebSocket.OPEN || state.consoleSocket?.readyState === WebSocket.CONNECTING) {
    return;
  }
  if (globalThis.navigator?.onLine === false) {
    return;
  }
  const generation = beginConnectionGeneration(state.consoleReconnect);
  const socket = consoleE2eeTransport.createWebSocket(consoleWebSocketUrl());
  state.consoleSocket = socket;

  socket.addEventListener("open", () => {
    if (
      state.consoleSocket !== socket
      || !isCurrentConnectionGeneration(state.consoleReconnect, generation)
    ) {
      return;
    }
    resetReconnectState(state.consoleReconnect);
    state.consoleSocketReady = true;
    stopRefreshLoop();
  });
  socket.addEventListener("message", (event) => {
    if (
      state.consoleSocket !== socket
      || !isCurrentConnectionGeneration(state.consoleReconnect, generation)
    ) {
      return;
    }
    let message;
    try {
      message = JSON.parse(event.data);
    } catch {
      return;
    }
    if (message.type === "console-ready") {
      state.consoleSocketReady = true;
      stopRefreshLoop();
      return;
    }
    if (message.type === "console-snapshot") {
      state.consoleSocketReady = true;
      stopRefreshLoop();
      applyConsoleSnapshot(message.payload);
      return;
    }
    if (message.type === "console-sessions-update") {
      state.consoleSocketReady = true;
      stopRefreshLoop();
      applyConsoleSessionUpdates(message.payload);
      return;
    }
    if (message.type === "console-clients-update") {
      state.clients = message.payload || state.clients;
      renderTopbarHealth();
      if (state.view === "system") {
        renderServerHealth();
      }
      return;
    }
    if (message.type === "console-error") {
      console.warn("[Console] 实时同步异常", message.payload || message);
    }
  });
  socket.addEventListener("close", () => {
    if (
      state.consoleSocket !== socket
      || !isCurrentConnectionGeneration(state.consoleReconnect, generation)
    ) {
      return;
    }
    state.consoleSocket = null;
    state.consoleSocketReady = false;
    startRefreshLoop();
    scheduleConsoleReconnect();
  });
  socket.addEventListener("error", () => {
    socket.close();
  });
}

async function refreshDashboard(options = {}) {
  if (!state.token) {
    return null;
  }
  if (state.dashboardRefreshPromise) {
    return state.dashboardRefreshPromise;
  }
  state.loading = true;

  state.dashboardRefreshPromise = (async () => {
    const [summaryResult, healthResult, protocolResult] = await Promise.allSettled([
      requestJson("/console-api/summary?view=console"),
      requestJson("/console-api/server-health"),
      requestJson("/protocol"),
    ]);
    if (summaryResult.status === "rejected") {
      throw summaryResult.reason;
    }
    state.summary = summaryResult.value;
    state.consoleSummaryDirty = false;
    state.consoleSummaryLastRefreshAt = Date.now();
    if (healthResult.status === "fulfilled") {
      state.serverHealth = healthResult.value;
    } else if (!(healthResult.reason instanceof Error && healthResult.reason.message === "unauthorized")) {
      state.serverHealth = null;
    }
    state.protocolCapabilities = protocolResult.status === "fulfilled"
      ? protocolResult.value?.capabilities || null
      : null;
    state.protocolCapabilitiesLoaded = true;
    if (
      state.sessionCreateType === "assistant"
      && !assistantSessionCapability(state.protocolCapabilities).supported
    ) {
      state.sessionCreateType = "development";
    }
    renderAllWithOptions({ refreshSessions: options.refreshSessions !== false });
    void refreshGatewayUpdateStatus();
    return state.summary;
  })();

  try {
    return await state.dashboardRefreshPromise;
  } catch (error) {
    if (!(error instanceof Error && error.message === "unauthorized")) {
      console.warn("[Console] 刷新失败", error);
    }
  } finally {
    state.loading = false;
    state.dashboardRefreshPromise = null;
  }
}

function startRefreshLoop() {
  if (state.consoleSocketReady) {
    stopRefreshLoop();
    return;
  }
  clearInterval(state.refreshTimer);
  state.refreshTimer = window.setInterval(() => {
    void refreshDashboard({ refreshSessions: false });
  }, 60000);
}

function stopRefreshLoop() {
  clearInterval(state.refreshTimer);
  state.refreshTimer = 0;
}

elements.loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  elements.loginError.textContent = "";
  elements.loginSubmitButton.disabled = true;
  elements.loginSubmitButton.classList.add("is-loading");
  elements.loginSubmitButton.setAttribute("aria-busy", "true");
  try {
    await login(elements.usernameInput.value.trim(), elements.passwordInput.value);
    elements.passwordInput.value = "";
    elements.captchaInput.value = "";
    showDashboard();
    await refreshDashboard({ refreshSessions: true });
    openConsoleSocket();
  } catch (error) {
    elements.captchaInput.value = "";
    void refreshCaptcha();
    elements.loginError.textContent = error instanceof Error ? error.message : t("登录失败");
  } finally {
    elements.loginSubmitButton.disabled = false;
    elements.loginSubmitButton.classList.remove("is-loading");
    elements.loginSubmitButton.removeAttribute("aria-busy");
  }
});

elements.themeToggleButton?.addEventListener("click", toggleTheme);
elements.soundToggleButton?.addEventListener("click", () => {
  void toggleConsoleSound();
});
elements.localeToggleButton.addEventListener("click", toggleLocale);
elements.loginThemeToggleButton?.addEventListener("click", toggleTheme);
elements.loginLocaleToggleButton.addEventListener("click", toggleLocale);
elements.logoutButton.addEventListener("click", () => showLogin());
elements.topbarLogoutButton?.addEventListener("click", async () => {
  const confirmed = await confirmDialogController.confirmAction({
    title: t("退出登录"),
    message: t("退出后需要重新输入用户名和密码登录工作台。"),
    confirmLabel: t("退出"),
    returnFocus: elements.topbarLogoutButton,
  });
  if (confirmed) showLogin();
});
elements.sessionPlanToggle.addEventListener("click", () => {
  state.sessionPlanCollapsed = !state.sessionPlanCollapsed;
  renderSessionPlanPanel();
});
elements.sessionPlanPanel.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || state.sessionPlanCollapsed) return;
  event.preventDefault();
  event.stopPropagation();
  state.sessionPlanCollapsed = true;
  renderSessionPlanPanel();
  elements.sessionPlanToggle.focus({ preventScroll: true });
});
elements.sessionPlanPanel.addEventListener("focusout", (event) => {
  if (!event.relatedTarget || elements.sessionPlanPanel.contains(event.relatedTarget)) return;
  state.sessionPlanCollapsed = true;
  renderSessionPlanPanel();
});
elements.sessionAgentToggle.addEventListener("click", () => {
  const hidden = elements.sessionAgentBody.classList.toggle("hidden");
  elements.sessionAgentToggle.setAttribute("aria-expanded", String(!hidden));
});
elements.sessionAgentPanel.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  elements.sessionAgentBody.classList.add("hidden");
  elements.sessionAgentToggle.setAttribute("aria-expanded", "false");
  elements.sessionAgentToggle.focus();
});
elements.sessionAgentBody.addEventListener("click", (event) => {
  if (!event.target.closest(".agent-relationship-history-entry")) return;
  elements.sessionAgentBody.classList.add("hidden");
  elements.sessionAgentToggle.setAttribute("aria-expanded", "false");
});
for (const button of [elements.gatewayVersion, elements.systemGatewayVersion]) {
  button.addEventListener("click", () => {
    if (!button.disabled) void runGatewayUpdateAction(button.dataset.action);
  });
}
elements.captchaRefreshButton.addEventListener("click", () => {
  elements.captchaInput.value = "";
  void refreshCaptcha();
});
elements.connectionRefreshButton?.addEventListener("click", () => {
  void loadConnection({ force: true });
  void loadRelayAccess({ force: true });
});
elements.connectionDetailsButton?.addEventListener("click", () => {
  toggleConnectionDetails();
});
elements.relayAccessToggleSwitch?.addEventListener("change", () => {
  void toggleRelayAccess(elements.relayAccessToggleSwitch.checked);
});
elements.relayAccessDetailsButton?.addEventListener("click", () => {
  toggleRelayAccessDetails();
});
elements.connectionCopyButton?.addEventListener("click", () => {
  copyConnectionValue(state.connection?.urls?.primary || state.connection?.urls?.current, t("已复制地址"));
});
elements.connectionCopyUriButton?.addEventListener("click", () => {
  copyConnectionValue(state.connection?.qr?.gatewayConnectUri, t("已复制连接码"));
});

for (const button of elements.tabButtons) {
  button.addEventListener("click", () => applyView(button.dataset.view || "sessions"));
  button.addEventListener("keydown", (event) => handleTabKeydown(event, button));
}

for (const link of elements.storyLinks) {
  link.addEventListener("click", () => {
    const view = (link.getAttribute("href") || "").replace("#view-", "");
    if (view) {
      state.view = view;
      setStorageValue(globalThis.sessionStorage, VIEW_KEY, view);
      if (view === "sessions") {
        void loadSessions({ listOnly: true, skipAutoSelect: true });
      }
    }
  });
}

for (const button of elements.periodButtons) {
  button.addEventListener("click", () => {
    state.usagePeriod = button.dataset.period || "today";
    setActivePeriodButton();
    void loadUsageAnalytics();
  });
}

elements.workspaceSearchInput?.addEventListener("input", () => {
  window.clearTimeout(elements.workspaceSearchInput.renderTimer);
  elements.workspaceSearchInput.renderTimer = window.setTimeout(() => {
    state.workspaceSearch = elements.workspaceSearchInput.value;
    renderWorkspaces(state.summary || {});
  }, 120);
});

elements.workspaceList?.addEventListener("click", (event) => {
  const button = event.target instanceof Element
    ? event.target.closest("[data-workspace-action]")
    : null;
  if (!button) {
    return;
  }
  if (button.dataset.workspaceAction === "sessions") {
    openWorkspaceSessions(button.dataset.workspaceId || "");
    return;
  }
  if (button.dataset.workspaceAction === "files") {
    void openWorkspaceFiles(button.dataset.sessionId || "");
  }
});

elements.sessionCreateToggle.addEventListener("click", () => openSessionCreatePanel());
elements.sessionCreatePanel.addEventListener("submit", createSession);
elements.sessionCreateType.addEventListener("click", (event) => {
  const button = event.target instanceof Element
    ? event.target.closest("[data-session-type]")
    : null;
  if (button && elements.sessionCreateType.contains(button)) {
    setSessionCreateType(button.dataset.sessionType);
  }
});
elements.sessionCreatePanel.addEventListener("input", captureCreateDraft);
elements.sessionCreatePanel.addEventListener("change", captureCreateDraft);
elements.sessionCreatePrompt.addEventListener("keydown", (event) => {
  if (shouldSubmitPromptOnKeydown(event, state.sendShortcut) && elements.sessionCreatePrompt.value.trim()) {
    event.preventDefault();
    elements.sessionCreatePanel.requestSubmit();
  }
});
elements.sessionImportClose.addEventListener("click", () => closeSessionImportPanel());
elements.sessionImportDialog.addEventListener("click", (event) => {
  if (event.target === elements.sessionImportDialog) {
    closeSessionImportPanel();
  }
});
elements.sessionImportToggle.addEventListener("click", () => {
  if (state.sessionImportOpen) {
    closeSessionImportPanel();
  } else {
    openSessionImportPanel();
  }
});
elements.sessionImportRefreshButton.addEventListener("click", loadImportableThreads);
elements.sessionImportSelectAllButton.addEventListener("click", importPanelController.togglePageSelection);
elements.sessionImportSubmitButton.addEventListener("click", () => void importSelectedThreads());
elements.sessionImportSearchInput.addEventListener("input", () => {
  importPanelController.changeSearch(elements.sessionImportSearchInput.value);
});
function setSessionDockExpanded(open) {
  elements.sessionToolDockToggle.setAttribute("aria-expanded", String(open));
}
function dismissSessionDock(restoreFocus = false) {
  if (elements.sessionToolDockToggle.getAttribute("aria-expanded") !== "true") return false;
  if (state.sessionMessageFilterMenuOpen) setSessionMessageFilterMenuOpen(false);
  if (state.sessionMessageSearchOpen) closeSessionMessageSearch({ restoreFocus: false });
  setSessionDockExpanded(false);
  if (restoreFocus) elements.sessionToolDockToggle.focus({ preventScroll: true });
  return true;
}
elements.sessionToolDockToggle.addEventListener("click", () => {
  if (!dismissSessionDock(true)) setSessionDockExpanded(true);
});
compactDockQuery.addEventListener("change", () => setSessionDockExpanded(false));
function openSessionSidePanel(panel) {
  if (!selectedSession() || (panel === "git" && !selectedSession().workspacePath)) return;
  if (state.sessionMessageSearchOpen) closeSessionMessageSearch({ restoreFocus: false });
  if (state.sessionMessageFilterMenuOpen) setSessionMessageFilterMenuOpen(false);
  if (panel === "files") {
    void openSessionFilePane();
    return;
  }
  if (state.sessionSidePanel === "files") resetSessionFilePane();
  closeSessionAgentDetail({ restoreFocus: false });
  state.sessionSidePanel = panel;
  state.sessionListCompactOpen = false;
  renderSessionToolWindows();
  elements.sessionDrawerClose?.focus({ preventScroll: true });
}
function toggleSessionSidePanel(panel) {
  const next = nextSessionSidePanel(state.sessionSidePanel, panel);
  if (next) openSessionSidePanel(next);
  else closeSessionSidePanel();
}
elements.sessionDrawerToggle.addEventListener("click", () => toggleSessionSidePanel("details"));
elements.sessionUsageToggle.addEventListener("click", () => toggleSessionSidePanel("usage"));
elements.sessionPendingToggle.addEventListener("click", () => toggleSessionSidePanel("pending"));
elements.sessionGitToggle.addEventListener("click", () => toggleSessionSidePanel("git"));
elements.sessionFilesToggle.addEventListener("click", () => toggleSessionSidePanel("files"));
function closeSessionSidePanel({ restoreFocus = true } = {}) {
  const panel = state.sessionSidePanel;
  if (!panel) return;
  if (panel === "files") return closeSessionFilePane({ restoreFocus });
  state.sessionSidePanel = null;
  renderSessionToolWindows();
  if (restoreFocus) {
    const trigger = {git: elements.sessionGitToggle, usage: elements.sessionUsageToggle,
      pending: elements.sessionPendingToggle, details: elements.sessionDrawerToggle}[panel];
    const fallback = compactDockQuery.matches ? elements.sessionToolDockToggle : elements.sessionDrawerToggle;
    (trigger?.getClientRects().length ? trigger : fallback).focus({ preventScroll: true });
  }
}
elements.sessionDrawerClose.addEventListener("click", () => closeSessionSidePanel());
elements.sessionFileRefresh.addEventListener("click", () => void refreshSessionFileTree());
elements.sessionFileClose.addEventListener("click", closeSessionFilePane);
elements.sessionFileReaderClose.addEventListener("click", () => filePaneController.closeSessionFileReader());
elements.sessionFileSearchInput.addEventListener("input", () => {
  filePaneController.updateFileSearch(elements.sessionFileSearchInput.value);
});

elements.sessionFileSearchCode.addEventListener("click", () => filePaneController.openFileCodeSearch());
elements.sessionFileWrapToggle.addEventListener("click", () => {
  state.sessionFileLineWrapping = !state.sessionFileLineWrapping;
  filePaneController.setFileCodeLineWrapping(state.sessionFileLineWrapping);
  renderSessionFileReaderToolbar();
});
elements.sessionFileMarkdownToggle?.addEventListener("click", () => void filePaneController.toggleSessionFileMarkdownView());
elements.sessionFileCopy.addEventListener("click", copySessionFileContent);
elements.sessionFilePreviewReference.addEventListener("click", addCurrentWorkspaceFileReference);
elements.sessionFileDownload.addEventListener("click", () => void downloadSelectedSessionFile());
bindConsoleSessionListMenu(elements.sessionList, openSessionActionMenu);
elements.sessionList.addEventListener("click", (event) => {
  const target = event.target instanceof Element ? event.target : null;
  const loadMoreButton = target?.closest("[data-session-load-more]");
  if (loadMoreButton) {
    const visibility = loadMoreButton.dataset.sessionLoadMore;
    if (visibility === "active" || visibility === "hidden") {
      void loadAllConsoleSessionPages(visibility);
    }
    return;
  }
  const menuButton = target?.closest("[data-session-menu-id]");
  if (menuButton) {
    openSessionActionMenu(menuButton.dataset.sessionMenuId || "", menuButton);
    return;
  }
  const hiddenToggle = target?.closest("[data-hidden-sessions-toggle]");
  if (hiddenToggle) {
    state.hiddenSessionsExpanded = !state.hiddenSessionsExpanded;
    renderSessionList();
    return;
  }
  const sessionButton = target?.closest("[data-session-id]");
  if (sessionButton) {
    void selectSession(sessionButton.dataset.sessionId || "");
  }
});
elements.sessionListCollapseButton.addEventListener("click", () => {
  if (isCompactSessionViewport()) {
    state.sessionListCompactOpen = false;
    closeSessionActionMenu();
    renderSessionWorkbench();
    return;
  }
  setSessionListCollapsed(true);
});
elements.sessionListExpandButton.addEventListener("click", () => {
  if (isCompactSessionViewport()) {
    state.sessionListCompactOpen = true;
    renderSessionWorkbench();
    return;
  }
  setSessionListCollapsed(false);
});
elements.sessionTabs?.addEventListener("click", (event) => {
  const target = event.target instanceof Element ? event.target : null;
  const closeButton = target?.closest("[data-session-tab-close]");
  if (closeButton) {
    closeConsoleSessionTab(closeButton.dataset.sessionTabClose || "");
    return;
  }
  const activateButton = target?.closest("[data-session-tab-id]");
  if (activateButton) {
    void selectSession(activateButton.dataset.sessionTabId || "");
  }
});
elements.sessionActionMenu.addEventListener("click", (event) => {
  const target = event.target instanceof Element
    ? event.target.closest("[data-session-action]")
    : null;
  if (!target || target.disabled || state.sessionMutationLoading) {
    return;
  }
  const session = state.sessions.find(
    (item) => item.id === target.dataset.sessionId,
  );
  if (!session) {
    closeSessionActionMenu();
    return;
  }
  if (target.dataset.sessionAction === "branch") {
    closeSessionActionMenu(true);
    void sessionBranchController.choose(session);
    return;
  }
  if (target.dataset.sessionAction === "unhide") {
    closeSessionActionMenu();
    void unhideConsoleSession(session);
    return;
  }
  if (target.dataset.sessionAction === "pin" || target.dataset.sessionAction === "unpin") {
    const pinned = target.dataset.sessionAction === "pin";
    closeSessionActionMenu();
    void setConsoleSessionPinned(session, pinned);
    return;
  }
  if (
    target.dataset.sessionAction === "hide"
    || target.dataset.sessionAction === "delete"
    || target.dataset.sessionAction === "rename"
  ) {
    openSessionActionDialog(target.dataset.sessionAction, session);
  }
});
elements.sessionActionDialogClose.addEventListener("click", closeSessionActionDialog);
elements.sessionActionDialogCancel.addEventListener("click", closeSessionActionDialog);
elements.sessionActionDialogConfirm.addEventListener("click", () => {
  void confirmSessionAction();
});
elements.sessionActionNameInput.addEventListener("input", () => {
  state.sessionActionDialog.displayName = elements.sessionActionNameInput.value;
});
elements.sessionActionNameInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    void confirmSessionAction();
  }
});
elements.sessionActionNameClear.addEventListener("click", () => {
  state.sessionActionDialog.displayName = "";
  elements.sessionActionNameInput.value = "";
  elements.sessionActionNameInput.focus();
});
elements.sessionActionDialog.addEventListener("click", (event) => {
  if (event.target === elements.sessionActionDialog) {
    closeSessionActionDialog();
  }
});
elements.sessionListSearchToggle.addEventListener("click", () => {
  setSessionListSearchOpen(true, { focus: true });
});
elements.sessionListSearchClose.addEventListener("click", () => {
  setSessionListSearchOpen(false, { clear: true, restoreFocus: true });
});
elements.sessionSearchInput.addEventListener("input", () => {
  state.sessionSearch = elements.sessionSearchInput.value;
  renderSessionList();
  window.clearTimeout(state.sessionSearchTimer);
  state.sessionSearchTimer = window.setTimeout(() => {
    state.sessionSearchTimer = 0;
    resetConsoleSessionPagination(
      state.sessionPagination,
      state.sessionSearch,
    );
    void loadSessions({ listOnly: true, skipAutoSelect: true });
  }, 200);
});
elements.sessionSearchInput.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") {
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  setSessionListSearchOpen(false, { clear: true, restoreFocus: true });
});
elements.sessionMessageFilterToggle.addEventListener("click", () => {
  setSessionMessageFilterMenuOpen(!state.sessionMessageFilterMenuOpen);
});
elements.sessionMessageFilterMenu.addEventListener("click", (event) => {
  const button = event.target instanceof Element
    ? event.target.closest("[data-message-filter]")
    : null;
  if (!button) {
    return;
  }
  state.sessionMessageFilter = button.dataset.messageFilter || "all";
  state.sessionMessageSearchCurrentKey = "";
  state.sessionMessageFilterMenuOpen = false;
  syncActiveSessionMessageToolState();
  renderSessionMessages();
  if (state.sessionMessageSearch) {
    scrollToCurrentSessionMessageSearchResult();
  }
});
elements.sessionMessageSearchToggle.addEventListener("click", openSessionMessageSearch);
elements.sessionMessageSearchInput.addEventListener("input", handleSessionMessageSearchInput);
elements.sessionMessageSearchInput.addEventListener("keydown", handleSessionMessageSearchKeydown);
elements.sessionMessageSearchPrevious.addEventListener("click", () => {
  selectSessionMessageSearchResult(-1);
});
elements.sessionMessageSearchNext.addEventListener("click", () => {
  selectSessionMessageSearchResult(1);
});
elements.sessionMessageSearchClose.addEventListener("click", () => {
  closeSessionMessageSearch();
});
elements.sessionHistoryButton.addEventListener("click", handleSessionHistoryButton);
elements.sessionMessages.addEventListener("scroll", handleSessionMessagesScroll, { passive: true });
sessionMessageScrollController.attach();
elements.sessionAgentDetailClose.addEventListener("click", () => closeSessionAgentDetail());
elements.sessionAgentDetailLoadOlder.addEventListener("click", () => {
  void loadOlderSessionAgentDetailEvents();
});
elements.sessionAgentDetailLatest.addEventListener("click", () => {
  void loadLatestSessionAgentDetailEvents();
});
elements.sessionAgentDetailBody.addEventListener("scroll", () => {
  if (
    elements.sessionAgentDetailBody.scrollTop <= SESSION_HISTORY_TOP_THRESHOLD_PX
    && state.sessionAgentDetailHasMore
    && !state.sessionAgentDetailLoadingOlder
  ) {
    void loadOlderSessionAgentDetailEvents();
  }
}, { passive: true });
elements.sessionInputForm.addEventListener("submit", submitSessionInput);
elements.preferencesSendShortcutSelect?.addEventListener("change", () => {
  selectSessionSendShortcut(elements.preferencesSendShortcutSelect.value);
});
elements.sessionPromptInput.addEventListener("input", handleSessionPromptInput);
elements.sessionPromptInput.addEventListener("keydown", handleSessionPromptKeydown);
elements.sessionPromptInput.addEventListener("paste", handleSessionPromptPaste);
elements.sessionContextMenuButton.addEventListener("click", toggleSessionContextMenu);
elements.sessionAttachmentButton.addEventListener("click", () => {
  closeSessionContextMenu();
  elements.sessionAttachmentInput.click();
});
elements.sessionAttachmentInput.addEventListener("change", () => {
  addSessionAttachments(elements.sessionAttachmentInput.files);
  elements.sessionAttachmentInput.value = "";
});
elements.sessionReferenceButton.addEventListener("click", () => {
  closeSessionContextMenu();
  openSessionReferenceBrowser();
});
elements.sessionPendingContext.addEventListener("click", handleSessionPendingContextClick);
elements.sessionInputBox.addEventListener("dragover", handleSessionInputDragOver);
elements.sessionInputBox.addEventListener("dragleave", handleSessionInputDragLeave);
elements.sessionInputBox.addEventListener("drop", handleSessionInputDrop);
elements.sessionCreateProvider.addEventListener("change", handleSessionCreateProviderChange);
elements.sessionCreateModel.addEventListener("change", handleSessionCreateModelChange);
elements.sessionQuickPrompts.addEventListener("click", handleSessionQuickPromptsClick);
elements.sessionQuickPromptInput.addEventListener("keydown", handleQuickPromptInputKeydown);
elements.sessionQuickPromptSave.addEventListener("click", addCustomQuickPrompt);
elements.sessionQuickPromptCancel.addEventListener("click", closeQuickPromptForm);
elements.sessionDiffClose.addEventListener("click", closeSessionDiff);
elements.sessionDiffDialog?.addEventListener("click", (event) => {
  if (event.target === elements.sessionDiffDialog) {
    closeSessionDiff();
  }
});
elements.sessionDiffLoadMore.addEventListener("click", loadSessionDiffChunk);
document.addEventListener("pointerdown", (event) => {
  // 工具浮窗由用户显式关闭，点击消息或输入区时保留当前项目和阅读位置。
  if (!state.sessionPlanCollapsed && !elements.sessionPlanPanel.contains(event.target)) {
    state.sessionPlanCollapsed = true;
    renderSessionPlanPanel();
  }
  if (
    state.sessionMessageFilterMenuOpen
    && !elements.sessionMessageFilterMenu.contains(event.target)
    && !elements.sessionMessageFilterToggle.contains(event.target)
  ) {
    setSessionMessageFilterMenuOpen(false);
  }
  if (
    isSessionContextMenuOpen()
    && !elements.sessionContextMenu.contains(event.target)
    && !elements.sessionContextMenuButton.contains(event.target)
  ) {
    closeSessionContextMenu();
  }
  sessionCreateControls.handlePointerDown(event);
  sessionRuntimeConfigController.handlePointerDown(event);
  sessionPermissionController.handlePointerDown(event);
  if (
    !elements.sessionActionMenu.classList.contains("hidden")
    && !elements.sessionActionMenu.contains(event.target)
    && !sessionActionMenuAnchor?.contains(event.target)
  ) {
    closeSessionActionMenu();
  }
});
document.addEventListener("keydown", (event) => {
  // 代码查找等内部控件已消费 Escape 时，不再关闭外层抽屉。
  if (event.key !== "Escape" || event.defaultPrevented) {
    return;
  }
  // 导入弹窗覆盖窄屏会话列表，退出时保留底层列表和入口焦点。
  if (state.sessionImportOpen) {
    event.preventDefault();
    closeSessionImportPanel();
    return;
  }
  if (state.sessionMessageFilterMenuOpen) {
    setSessionMessageFilterMenuOpen(false);
    elements.sessionMessageFilterToggle.focus();
    return;
  }
  if (sessionCreateControls.handleEscape(event)) return;
  if (sessionRuntimeConfigController.handleEscape(event)) {
    return;
  }
  if (sessionPermissionController.handleEscape(event)) {
    return;
  }
  if (state.sessionMessageSearchOpen) {
    closeSessionMessageSearch();
    return;
  }
  if (state.sessionSearchOpen) {
    setSessionListSearchOpen(false, { clear: true, restoreFocus: true });
    return;
  }
  if (!elements.sessionActionMenu.classList.contains("hidden")) {
    closeSessionActionMenu(true);
    return;
  }
  if (isCompactSessionViewport() && state.sessionListCompactOpen) {
    state.sessionListCompactOpen = false;
    renderSessionWorkbench();
    elements.sessionListExpandButton?.focus();
    return;
  }
  if (state.sessionAgentDetailOpen) {
    closeSessionAgentDetail();
    return;
  }
  if (isSessionContextMenuOpen()) {
    closeSessionContextMenu();
    elements.sessionContextMenuButton.focus();
    return;
  }
  if (workspacePickerController.isOpen()) {
    workspacePickerController.close();
    return;
  }
  if (state.sessionChangesWorkbench.open) {
    sessionChangesWorkbenchController.close();
    return;
  }
  if (state.sessionDiffDialog.open) {
    closeSessionDiff();
    return;
  }
  if (state.sessionActionDialog.open) {
    closeSessionActionDialog();
    return;
  }
  if (state.view === "sessions" && state.sessionSidePanel) {
    event.preventDefault();
    if (state.sessionSidePanel === "files" && state.sessionFilePreview) filePaneController.closeSessionFileReader();
    else closeSessionSidePanel();
    return;
  }
  if (dismissSessionDock(true)) return;
  closeSessionActionMenu(true);
});
document.addEventListener("scroll", (event) => {
  closeSessionActionMenu();
  sessionCreateControls.handleScroll(event);
  sessionRuntimeConfigController.handleScroll(event);
  sessionPermissionController.handleScroll(event);
}, true);
window.addEventListener("resize", () => {
  closeSessionActionMenu();
  sessionCreateControls.close();
  sessionRuntimeConfigController.close();
  sessionPermissionController.close();
});
compactSessionMediaQuery?.addEventListener?.("change", (event) => {
  syncConsoleRailOrientation();
  syncCompactSessionLayout(event.matches);
});
window.addEventListener("online", () => {
  openConsoleSocket();
  for (const sessionId of state.sessionTabs.order) {
    const tab = state.sessionTabs.byId.get(sessionId);
    if (tab?.reconnect?.timer) {
      window.clearTimeout(tab.reconnect.timer);
      tab.reconnect.timer = 0;
    }
    openSessionSocket(sessionId);
  }
});
window.addEventListener("offline", () => {
  for (const tab of state.sessionTabs.byId.values()) {
    if (!isCreateDraftTab(tab)) tab.connectionStatus = "offline";
  }
  scheduleSessionTabsRender();
});
window.matchMedia?.("(prefers-color-scheme: dark)").addEventListener?.("change", () => {
  if (state.themeMode === "system") {
    applyTheme();
  }
});
document.addEventListener("visibilitychange", syncLoginAnimationVisibility);
document.addEventListener("visibilitychange", syncConnectionQrCountdown);
window.addEventListener("load", syncLoginAnimationVisibility);
window.addEventListener("beforeunload", () => {
  workspaceGitController.clear();
  stopLoginAnimations();
  stopGatewayUpdatePolling();
  stopConnectionQrCountdown();
  stopRelayAccessPolling();
  sessionStageClockController.destroy();
  sessionMessageScrollController.destroy();
  captureActiveSessionTab();
  persistSessionTabs();
  sessionChangesWorkbenchController.destroy();
  for (const sessionId of state.sessionTabs.order) {
    closeSessionSocket(sessionId, { permanent: true });
  }
  closeConsoleSocket();
});

installAutoHideScrollbars(document);
enhanceSelects(document.querySelectorAll("select"));
subscribeConsoleLocale(() => renderLocaleSensitiveView());
applyStaticConsoleTranslations(document);
renderLocaleToggleButtons();
renderSessionCreateModelOptions();
renderSessionCreateReasoningOptions();
renderSessionQuickPrompts();
applyTheme();
renderSoundToggle();
renderSessionSendShortcut();
if (state.token) {
  showDashboard();
  refreshDashboard({ refreshSessions: true }).finally(() => openConsoleSocket());
} else {
  showLogin();
}
// Electron Desktop 只在完整 ES Module 图执行到这里后提交缓存版本。
// 原生表单校验遇到折叠的必填字段时先展开，保证错误能被看到并聚焦。
document.addEventListener("invalid", (event) => {
  let disclosure = event.target?.closest?.("details");
  while (disclosure) { disclosure.open = true; disclosure = disclosure.parentElement?.closest("details"); }
}, true);

document.documentElement.dataset.rcodexConsoleReady = "true";
