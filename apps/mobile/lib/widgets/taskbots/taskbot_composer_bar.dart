import 'package:flutter/material.dart';

import '../../l10n/app_text.dart';
import '../../models/session_attachment.dart';
import '../../theme/app_layout_tokens.dart';
import '../../theme/app_theme_tokens.dart';
import '../session_creation_controls.dart';
import '../session_input_mode_aura.dart';
import '../unified_chat_composer_shell.dart';

/// 小助手底部输入栏：与会话栏共享 UnifiedChatComposerShell，并保留运行控制与二合一停/发圆钮。
class TaskBotComposerBar extends StatefulWidget {
  const TaskBotComposerBar({
    super.key,
    required this.controller,
    required this.hintText,
    required this.enabled,
    required this.submitting,
    required this.canInterrupt,
    required this.onSubmit,
    required this.onInterrupt,
    this.providerSelector,
    required this.runtimeSelector,
    this.interrupting = false,
    this.workspaceLabel,
    this.workspacePath,
    this.ultraModeActive = false,
    this.pendingAttachments = const [],
    this.pickingAttachment = false,
    this.onPickAttachments,
    this.onPickAttachmentsWithContext,
    this.onRemoveAttachment,
    this.liveCapsule,
    this.onDockHeightChanged,
  });

  final TextEditingController controller;
  final String hintText;
  final bool enabled;
  final bool submitting;
  final bool canInterrupt;
  final bool interrupting;
  final VoidCallback onSubmit;
  final VoidCallback onInterrupt;
  final Widget? providerSelector;
  final Widget runtimeSelector;
  final String? workspaceLabel;
  final String? workspacePath;
  final bool ultraModeActive;
  final List<PendingSessionAttachmentModel> pendingAttachments;
  final bool pickingAttachment;
  final VoidCallback? onPickAttachments;
  final ValueChanged<BuildContext>? onPickAttachmentsWithContext;
  final ValueChanged<int>? onRemoveAttachment;
  final Widget? liveCapsule;
  final ValueChanged<double>? onDockHeightChanged;

  @override
  State<TaskBotComposerBar> createState() => _TaskBotComposerBarState();
}

class _TaskBotComposerBarState extends State<TaskBotComposerBar> {
  final FocusNode _focusNode = FocusNode();
  late final ValueNotifier<bool> _hasTextNotifier;

  @override
  void initState() {
    super.initState();
    _hasTextNotifier = ValueNotifier<bool>(
      widget.controller.text.trim().isNotEmpty,
    );
    widget.controller.addListener(_handleTextChanged);
  }

  @override
  void didUpdateWidget(covariant TaskBotComposerBar oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.controller != widget.controller) {
      oldWidget.controller.removeListener(_handleTextChanged);
      widget.controller.addListener(_handleTextChanged);
      _hasTextNotifier.value = widget.controller.text.trim().isNotEmpty;
    }
  }

  @override
  void dispose() {
    widget.controller.removeListener(_handleTextChanged);
    _hasTextNotifier.dispose();
    _focusNode.dispose();
    super.dispose();
  }

  void _handleTextChanged() {
    // 仅在“空 / 非空”状态切换时通知主按钮局部重建，避免每次按键重建整栏。
    final hasText = widget.controller.text.trim().isNotEmpty;
    if (_hasTextNotifier.value != hasText) {
      _hasTextNotifier.value = hasText;
    }
  }

  Widget? _buildWorkspaceBadge(BuildContext context, AppThemeTokens tokens) {
    final label = widget.workspaceLabel?.trim() ?? '';
    if (label.isEmpty) return null;
    final tooltip = (widget.workspacePath?.trim().isNotEmpty ?? false)
        ? widget.workspacePath!.trim()
        : label;
    return Tooltip(
      message: tooltip,
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(
            Icons.folder_outlined,
            size: 14,
            color: tokens.textSecondary,
          ),
          const SizedBox(width: 4),
          Flexible(
            child: Text(
              label,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(context).textTheme.bodySmall?.copyWith(
                color: tokens.textSecondary,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final workspaceBadge = _buildWorkspaceBadge(context, tokens);

    return UnifiedChatComposerShell(
      controller: widget.controller,
      focusNode: _focusNode,
      hasTextListenable: _hasTextNotifier,
      onDockHeightChanged: widget.onDockHeightChanged,
      hintText: widget.hintText,
      enabled: widget.enabled,
      submitting: widget.submitting,
      canInterrupt: widget.canInterrupt,
      interrupting: widget.interrupting,
      onSubmit: widget.onSubmit,
      onInterrupt: widget.onInterrupt,
      showAttachButton:
          widget.onPickAttachments != null ||
          widget.onPickAttachmentsWithContext != null,
      pickingAttachment: widget.pickingAttachment,
      onPickAttachments: widget.onPickAttachments,
      onPickAttachmentsWithContext: widget.onPickAttachmentsWithContext,
      pendingAttachments: widget.pendingAttachments,
      onRemoveAttachment: widget.onRemoveAttachment,
      attachTooltip: context.tr('上传附件或图片'),
      sendTooltip: widget.canInterrupt ? context.tr('插话发送') : context.tr('发送'),
      interruptTooltip: context.tr('停止当前执行'),
      busyTooltip: context.tr('正在停止'),
      fadeKey: const ValueKey('taskbot-composer-bottom-fade'),
      surfaceKey: const ValueKey('taskbot-composer-surface'),
      textFieldKey: const ValueKey('taskbot-composer-text-field'),
      attachButtonKey: const ValueKey('taskbot-attach-button'),
      actionButtonKey: const ValueKey('taskbot-composer-action'),
      stopButtonKey: const ValueKey('taskbot-composer-stop-button'),
      attachmentsStripKey: const ValueKey('taskbot-pending-attachments-strip'),
      attachmentKeyPrefix: 'taskbot-pending-attachment',
      actionIconKeyPrefix: 'taskbot-action',
      auraOverlayBuilder: widget.ultraModeActive
          ? (composerRadius) => SessionInputModeAura(
              fastEnabled: false,
              ultraEnabled: true,
              borderRadius: composerRadius,
            )
          : null,
      headerWidgets: [
        if (widget.liveCapsule != null)
          Padding(
            padding: const EdgeInsets.only(bottom: 6),
            child: Align(
              alignment: Alignment.centerLeft,
              child: widget.liveCapsule!,
            ),
          ),
        Padding(
          padding: const EdgeInsets.only(bottom: AppLayoutTokens.spaceSm),
          child: SessionCreationControls(
            floatingPills: true,
            workspace: workspaceBadge,
            provider: widget.providerSelector,
            runtime: widget.runtimeSelector,
          ),
        ),
      ],
    );
  }
}
