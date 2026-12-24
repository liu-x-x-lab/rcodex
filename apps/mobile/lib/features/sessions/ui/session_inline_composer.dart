import 'session_drawer_sections.dart';
import 'dart:async';
import 'package:flutter/material.dart';
import '../state/session_creation_controller.dart';
import './session_draft_input.dart';
import '../../../widgets/session_creation_controls.dart';
import '../../../widgets/session_creation_runtime_selector.dart';
import '../../../widgets/session_type_selector.dart';
import '../../../widgets/session_workspace_text_button.dart';
import '../../../theme/app_window_layout.dart';
import '../../../l10n/app_text.dart';

class SessionInlineComposer extends StatelessWidget {
  const SessionInlineComposer({
    super.key,
    required this.creation,
    required this.providerSelector,
    required this.presetSelector,
    required this.promptController,
    required this.promptFocusNode,
    required this.pickWorkspacePath,
    required this.submit,
    required this.confirm,
  });
  final SessionCreationController creation;
  final Widget providerSelector;
  final Widget? presetSelector;
  final TextEditingController promptController;
  final FocusNode promptFocusNode;
  final Future<void> Function() pickWorkspacePath, submit;
  final VoidCallback confirm;
  Widget _buildNewSessionRuntimeSelector() {
    final runtimeGeneration = creation.newSessionRuntimeGeneration;
    final provider = creation.selectedProvider;
    final providerConfigId = creation.selectedProviderConfigId;
    return SessionCreationRuntimeSelector(
      // 切空间、Provider、会话类型或重开表单时销毁旧菜单及其异步加载。
      key: ValueKey((creation, runtimeGeneration, provider, providerConfigId)),
      unifiedPanel: true,
      providerHint: provider,
      config: creation.newSessionRuntimeConfig,
      providerConfigId: providerConfigId,
      capabilities: creation.selectedProviderCapabilities.runtimeConfig,
      assistantSession: creation.creatingAssistantSession,
      enabled: !creation.creating && creation.providerSelectionReady,
      loadAvailableModels: () => creation.loadRuntimeModelOptions(
        provider,
        providerConfigId: providerConfigId,
      ),
      loadProviderCatalog: () => creation.loadRuntimeModelProvider(
        provider,
        providerConfigId: providerConfigId,
      ),
      onRefreshCatalog: () => creation.loadRuntimeModelProvider(
        provider,
        providerConfigId: providerConfigId,
        forceRefresh: true,
      ),

      onChanged: (config) => creation.setRuntime(config, runtimeGeneration),
    );
  }

  String _workspaceTail(String workspacePath) {
    final normalized = workspacePath.replaceAll('\\', '/');
    final parts = normalized
        .split('/')
        .where((item) => item.isNotEmpty)
        .toList();
    if (parts.isEmpty) {
      return workspacePath;
    }

    if (parts.length == 1) {
      return parts.first;
    }

    return '${parts[parts.length - 2]}/${parts.last}';
  }

  String get _selectedWorkspaceLabel {
    final current = creation.workspace.trim();
    if (current.isEmpty) {
      return AppText.current('默认工作区');
    }

    return _workspaceTail(current);
  }

  Widget _buildWorkspaceRootChips(
    BuildContext context, {
    required bool compact,
  }) => workspaceRootChips(
    context,
    paths: creation.workspaceRoots,
    compact: compact,
    currentWorkspace: creation.workspace,
    label: _workspaceTail,
    creating: creation.creating,

    onSelect: creation.chooseWorkspace,
  );
  @override
  Widget build(BuildContext context) {
    const elevated = false;
    final canSubmit =
        !creation.creating &&
        creation.providerSelectionReady &&
        !creation.attachments.picking &&
        (promptController.text.trim().isNotEmpty ||
            creation.attachments.pendingAttachments.isNotEmpty) &&
        (creation.creatingAssistantSession
            ? creation.assistantSessionCapability.supported
            : creation.workspace.trim().isNotEmpty &&
                  creation.providerSelectionReady);
    final compact = AppPaneMetricsScope.widthOf(context) <= 380;

    final refreshComposer = creation.refresh;
    return Padding(
      padding: EdgeInsets.fromLTRB(
        compact ? 10 : 14,
        compact ? 10 : 14,
        compact ? 10 : 14,
        compact ? 10 : 14,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(height: compact ? 8 : 10),
          Center(
            child: SessionTypeSelector(
              selected: creation.selectedSessionType,
              assistantSupported: creation.assistantSessionCapability.supported,
              assistantUnavailableReason:
                  creation.loadingSessionCreationPreferences
                  ? context.tr('正在确认日常助手能力。')
                  : context.tr(creation.assistantUnavailableReason),
              enabled:
                  !creation.creating &&
                  !creation.loadingSessionCreationPreferences,
              compact: compact,
              onChanged: (value) {
                creation.selectSessionType(value);
              },
            ),
          ),
          SizedBox(height: compact ? 7 : 10),
          SessionCreationControls(
            workspace: creation.creatingAssistantSession
                ? null
                : SessionWorkspaceTextButton(
                    label: _selectedWorkspaceLabel,
                    path: creation.workspace,
                    onPressed: creation.creating
                        ? null
                        : () async {
                            await pickWorkspacePath();
                            refreshComposer();
                          },
                  ),

            provider: providerSelector,
            runtime: _buildNewSessionRuntimeSelector(),
          ),

          if (presetSelector != null) ...[
            SizedBox(height: compact ? 7 : 10),
            presetSelector!,
          ],
          if (!creation.creatingAssistantSession)
            _buildWorkspaceRootChips(context, compact: compact),
          SizedBox(height: compact ? 7 : 10),
          if (creation.progress case final status?)
            Semantics(
              liveRegion: true,
              child: Text(
                status,
                style: Theme.of(context).textTheme.bodySmall?.copyWith(
                  fontFeatures: [const FontFeature.tabularFigures()],
                ),
              ),
            ),
          Builder(
            builder: (context) {
              final fastModeActive =
                  (creation.creatingAssistantSession ||
                      creation
                          .selectedProviderCapabilities
                          .runtimeConfig
                          .serviceTier) &&
                  creation.newSessionRuntimeConfig.serviceTier == 'fast';
              final ultraModeActive =
                  (creation.creatingAssistantSession ||
                      creation
                          .selectedProviderCapabilities
                          .runtimeConfig
                          .reasoningEffort) &&
                  creation.newSessionRuntimeConfig.reasoningEffort
                          ?.trim()
                          .toLowerCase() ==
                      'ultra';
              return sessionDraftInput(
                context,
                compact: compact,
                elevated: elevated,
                creation: creation,
                fastModeActive: fastModeActive,
                ultraModeActive: ultraModeActive,
                canSubmit: canSubmit,
                creating: creation.creating,
                assistant: creation.creatingAssistantSession,
                controller: promptController,
                focus: promptFocusNode,
                refresh: refreshComposer,
                dismiss: promptFocusNode.unfocus,
                submit: () {
                  confirm();
                  unawaited(submit());
                },
              );
            },
          ),
        ],
      ),
    );
  }
}
