import 'package:flutter/material.dart';
import '../../../l10n/domains/usage_text.dart';
import '../../../theme/app_system_ui.dart';
import 'dart:async';
import '../../../widgets/session_detail/session_add_sheet.dart';
import '../../../models/taskbot.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/provider_icon.dart';
import '../../../widgets/session_runtime_control_panel.dart';
import '../../../widgets/taskbots/taskbot_composer_bar.dart';
import '../../../widgets/taskbots/taskbot_model_sheet.dart';
import '../../../widgets/plan/live_taskbot_plan_bar.dart';
import '../state/taskbot_action_controller.dart';
import '../state/taskbot_model_config_controller.dart';
import '../state/taskbot_outbound_controller.dart';

Widget taskBotDetailComposer({
  required TaskBotModel Function() readBot,
  required TaskBotPrimaryChatView? view,
  required bool isWaitingInput,
  required TaskBotActionController actions,
  required TaskBotModelConfigController models,
  required TaskBotOutboundController outbound,
  required TextEditingController inputController,
  required String composerHint,
  required bool canInterrupt,
  required ValueChanged<double> heightChanged,
  required VoidCallback openLiveSheet,
  required String? workspaceLabel,
  required MenuController menuController,
}) {
  final activeLive = view?.liveActivity;
  final hasPendingApproval =
      (view?.thread.status == 'waiting_approval') ||
      (view?.thread.pendingApproval != null) ||
      isWaitingInput ||
      (view?.activeTasks.any(
            (t) =>
                t.status == 'waiting_approval' ||
                t.status == 'waiting_input' ||
                t.status == 'awaiting_confirmation' ||
                t.pendingApproval != null ||
                t.pendingInput?.isPending == true,
          ) ==
          true);
  final activePlan = activeLive?.plan;
  final usePlanFloatingBar =
      activeLive != null &&
      !hasPendingApproval &&
      activePlan != null &&
      !activePlan.isEmpty;

  return ListenableBuilder(
    listenable: Listenable.merge([models, actions, outbound]),
    builder: (context, _) {
      final bot = readBot();
      final draft = models.savingSelection;
      final source = draft?.provider ?? models.catalogProvider;
      final option =
          draft?.model ??
          source?.models.where((m) => m.id == bot.model).firstOrNull;
      final effort = draft == null
          ? bot.reasoningEffort
          : draft.reasoningEffort;
      final ultraModeActive = effort?.toLowerCase() == 'ultra';
      final modelTitle = (option != null || bot.model?.isNotEmpty == true)
          ? (option?.label ?? bot.model!)
          : (source?.label ?? bot.provider);
      final brandKey = ProviderIcon.resolveProviderKey(
        provider: source?.provider ?? bot.provider,
        modelLabel: '${option?.id ?? bot.model ?? ''} ${option?.label ?? ''}',
        providerLabel: source?.label,
      );
      final effortToken = (effort?.trim().isNotEmpty == true)
          ? UsageText.reasoningEffortToken(effort)
          : null;
      final isDarkTheme =
          ThemeData.estimateBrightnessForColor(
            context.appThemeTokens.pageBackground,
          ) ==
          Brightness.dark;
      final effortColor = ultraModeActive
          ? (isDarkTheme
                ? const Color(0xFFC084FC)
                : SessionRuntimeControlPanel.ultraAccent)
          : (isDarkTheme
                ? const Color(0xFF93A4FF)
                : SessionRuntimeControlPanel.standardAccent);
      return TaskBotComposerBar(
        controller: inputController,
        hintText: composerHint,
        enabled: !outbound.sending && !models.savingModel,
        submitting: outbound.sending,
        canInterrupt: canInterrupt,
        interrupting: actions.interrupting,
        onDockHeightChanged: heightChanged,
        liveCapsule: usePlanFloatingBar
            ? LiveTaskBotPlanBar(
                plan: activePlan,
                keyboardOpen: AppKeyboardVisibilityScope.isVisibleOf(context),
                hasPendingApproval: hasPendingApproval,
                onOpenLiveSheet: openLiveSheet,
              )
            : null,
        onSubmit: () => unawaited(outbound.sendMessage()),
        onInterrupt: () => unawaited(actions.interruptChat()),
        workspaceLabel: workspaceLabel,
        workspacePath: bot.workspacePath,
        ultraModeActive: ultraModeActive,
        pendingAttachments: outbound.pendingAttachments,
        pickingAttachment: outbound.pickingAttachment,
        onPickAttachmentsWithContext: (anchor) async {
          final action = await showAttachmentMenu(
            anchor,
            remaining: 5 - outbound.pendingAttachments.length,
          );
          if (anchor.mounted && action != null) {
            await outbound.pickAttachments(action);
          }
        },
        onRemoveAttachment: outbound.removeAttachment,
        runtimeSelector: TaskBotModelSelector(
          menuKey: ValueKey('taskbot-model-menu-${bot.id}'),
          menuController: menuController,
          catalog: models.modelCatalog,
          selection: models.modelSelection,
          providerKey: models.effectiveProviderConfigId ?? bot.provider,
          initialEffort: bot.reasoningEffort,
          modelTitle: modelTitle,
          brandKey: brandKey,
          effortToken: effortToken,
          effortColor: effortColor,
          enabled:
              !outbound.sending &&
              (models.menuVisible ||
                  (!models.savingModel && !models.openingPicker)),
          busy: models.openingPicker || models.savingModel,
          refreshing: models.refreshingCatalog,
          onTriggerTap: () => unawaited(models.chooseModel()),
          onSelected: models.handleModelSelection,
          onRefresh: () => unawaited(models.refreshModelCatalog()),
          onMenuOpenChanged: models.setMenuVisible,
          onMenuClosed: models.cancelModelCloseTimer,
        ),
      );
    },
  );
}
