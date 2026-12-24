import '../../../features/session_detail/ui/session_input_status_line.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import '../../../l10n/app_text.dart';
import '../../../l10n/domains/session_text.dart';
import '../../../models/session_attachment.dart';
import '../../../models/workspace_file_reference.dart';
import '../../../theme/app_floating_style.dart';
import '../../../theme/app_layout_tokens.dart';
import '../../../theme/app_settings_style.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/app_modal_bottom_sheet.dart';
import '../../../widgets/app_toast.dart';
import '../../../widgets/session_input_mode_aura.dart';
import '../../../widgets/running_mascot_indicator.dart';
import '../../../widgets/unified_chat_composer_shell.dart';

import '../../../di/app_scope.dart';
import '../state/quick_prompt_controller.dart';
part 'quick_prompt_manager_sheet.dart';

class SessionInputBar extends StatefulWidget {
  const SessionInputBar({
    super.key,
    required this.controller,
    required this.enabled,
    required this.submitting,
    this.canInterrupt = false,
    this.interrupting = false,
    this.statusText,
    this.elapsedText,
    this.turnElapsed,
    this.elapsedClock,
    this.elapsedTextAt,
    this.runtimeConfigControl,
    this.permissionControl,
    this.fastModeActive = false,
    this.ultraModeActive = false,
    this.showWorkingIndicator = false,
    this.mascotState,
    required this.actionLabel,
    required this.onSubmit,
    this.onInterrupt,
    this.pendingAttachments = const [],
    this.pickingAttachment = false,
    this.onOpenAddMenu,
    this.onOpenAddMenuWithContext,
    this.onRemoveAttachment,
    this.pendingWorkspaceFileRefs = const [],
    this.onRemoveWorkspaceFileRef,
    this.storageService,
    this.onDockHeightChanged,
    this.applyBottomSafeInset = true,
  });

  final TextEditingController controller;
  final bool enabled;
  final bool submitting;
  final bool canInterrupt;
  final bool interrupting;
  final String? statusText;
  final String? elapsedText;

  /// 运行计时由时钟驱动时只重建状态行，避免每秒重建整个输入栏和会话页。
  final ValueListenable<Duration?>? turnElapsed;
  final ValueListenable<DateTime>? elapsedClock;
  final String? Function(DateTime now)? elapsedTextAt;
  final Widget? runtimeConfigControl;
  final Widget? permissionControl;
  final bool fastModeActive;
  final bool ultraModeActive;
  final bool showWorkingIndicator;
  final SessionMascotState? mascotState;
  final String actionLabel;
  final VoidCallback onSubmit;
  final VoidCallback? onInterrupt;
  final List<PendingSessionAttachmentModel> pendingAttachments;
  final bool pickingAttachment;
  final VoidCallback? onOpenAddMenu;
  final ValueChanged<BuildContext>? onOpenAddMenuWithContext;
  final ValueChanged<int>? onRemoveAttachment;
  final List<WorkspaceFileReferenceModel> pendingWorkspaceFileRefs;
  final ValueChanged<int>? onRemoveWorkspaceFileRef;
  final PromptStorage? storageService;
  final ValueChanged<double>? onDockHeightChanged;
  final bool applyBottomSafeInset;

  @override
  State<SessionInputBar> createState() => _SessionInputBarState();
}

class _SessionInputBarState extends State<SessionInputBar> {
  final FocusNode _inputFocusNode = FocusNode();
  late QuickPromptController _prompts;
  void _bind() {
    _prompts = QuickPromptController(widget.storageService ?? PromptStorage())
      ..load();
  }

  late final ValueNotifier<bool> _hasTextNotifier;
  @override
  void initState() {
    super.initState();
    _bind();
    _hasTextNotifier = ValueNotifier<bool>(
      widget.controller.text.trim().isNotEmpty,
    );
    widget.controller.addListener(_handleControllerTextChanged);
  }

  @override
  void didUpdateWidget(covariant SessionInputBar oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.storageService != oldWidget.storageService) {
      _prompts.dispose();
      _bind();
    }
    if (oldWidget.controller != widget.controller) {
      oldWidget.controller.removeListener(_handleControllerTextChanged);
      widget.controller.addListener(_handleControllerTextChanged);
      _hasTextNotifier.value = widget.controller.text.trim().isNotEmpty;
    }
  }

  @override
  void dispose() {
    _prompts.dispose();
    widget.controller.removeListener(_handleControllerTextChanged);
    _hasTextNotifier.dispose();
    _inputFocusNode.dispose();
    super.dispose();
  }

  void _handleControllerTextChanged() {
    // 仅在“空 / 非空”状态真正切换时才通知订阅者，避免每次按键都重建快捷指令条。
    final hasText = widget.controller.text.trim().isNotEmpty;
    if (_hasTextNotifier.value != hasText) {
      _hasTextNotifier.value = hasText;
    }
  }

  void _applyQuickPrompt(String prompt) {
    if (!widget.enabled || widget.submitting) {
      return;
    }
    widget.controller.text = prompt;
    widget.controller.selection = TextSelection.collapsed(
      offset: widget.controller.text.length,
    );
    _inputFocusNode.requestFocus();
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: _prompts,
    builder: (context, _) => _body(context),
  );
  Widget _body(BuildContext context) {
    final tokens = context.appThemeTokens;
    final controller = widget.controller;
    final enabled = widget.enabled;
    final submitting = widget.submitting;
    final canInterrupt = widget.canInterrupt;
    final interrupting = widget.interrupting;
    final statusText = widget.statusText;
    final elapsedText = widget.elapsedText;
    final runtimeConfigControl = widget.runtimeConfigControl;
    final permissionControl = widget.permissionControl;
    final showWorkingIndicator = widget.showWorkingIndicator;
    final mascotState = widget.mascotState;
    final actionLabel = widget.actionLabel;
    final onSubmit = widget.onSubmit;
    final pendingAttachments = widget.pendingAttachments;
    final pickingAttachment = widget.pickingAttachment;
    final onOpenAddMenu = widget.onOpenAddMenu;
    final onRemoveAttachment = widget.onRemoveAttachment;
    final pendingWorkspaceFileRefs = widget.pendingWorkspaceFileRefs;
    final onRemoveWorkspaceFileRef = widget.onRemoveWorkspaceFileRef;
    final quickPrompts = _prompts.prompts;
    final effectiveMascotState =
        mascotState ??
        (showWorkingIndicator ? SessionMascotState.working : null);
    final compact = MediaQuery.sizeOf(context).width <= 380;
    final metricText = elapsedText?.trim() ?? '';

    return UnifiedChatComposerShell(
      controller: controller,
      focusNode: _inputFocusNode,
      hasTextListenable: _hasTextNotifier,
      onDockHeightChanged: widget.onDockHeightChanged,
      applyBottomSafeInset: widget.applyBottomSafeInset,
      hintText: context.tr('描述你的需求…'),
      enabled: enabled,
      submitting: submitting,
      canInterrupt: canInterrupt,
      interrupting: interrupting,
      onSubmit: onSubmit,
      onInterrupt: widget.onInterrupt,
      pickingAttachment: pickingAttachment,
      onPickAttachments: onOpenAddMenu,
      onPickAttachmentsWithContext: widget.onOpenAddMenuWithContext,
      pendingAttachments: pendingAttachments,
      onRemoveAttachment: onRemoveAttachment,
      pendingWorkspaceFileRefs: pendingWorkspaceFileRefs,
      onRemoveWorkspaceFileRef: onRemoveWorkspaceFileRef,
      sendTooltip: actionLabel,
      fadeKey: const ValueKey('session-input-bottom-fade'),
      surfaceKey: const ValueKey('session-input-surface'),
      textFieldKey: const ValueKey('session-composer-text-field'),
      actionIconKeyPrefix: 'session-action',
      auraOverlayBuilder: (widget.fastModeActive || widget.ultraModeActive)
          ? (composerRadius) => SessionInputModeAura(
              fastEnabled: widget.fastModeActive,
              ultraEnabled: widget.ultraModeActive,
              borderRadius: composerRadius,
            )
          : null,
      headerWidgets: [
        ValueListenableBuilder<bool>(
          valueListenable: _hasTextNotifier,
          builder: (context, hasText, _) {
            // 已挂载附件或文件引用时收起快捷指令条，避免底部叠加四层压缩阅读区。
            final hasPendingItems =
                pendingAttachments.isNotEmpty ||
                pendingWorkspaceFileRefs.isNotEmpty;
            final visible =
                quickPrompts.isNotEmpty && !hasText && !hasPendingItems;
            return _quickPromptSizeTransition(
              context,
              child: visible
                  ? RepaintBoundary(
                      key: const ValueKey('session-quick-prompt-visible'),
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Container(
                            key: const ValueKey('session-quick-prompt-strip'),
                            width: double.infinity,
                            height: 44,
                            decoration: BoxDecoration(
                              color: Colors.transparent,
                              borderRadius: AppLayoutTokens.controlRadius,
                            ),
                            child: Row(
                              children: [
                                Expanded(
                                  child: ListView.separated(
                                    scrollDirection: Axis.horizontal,
                                    itemCount: quickPrompts.length,
                                    separatorBuilder: (_, _) =>
                                        const SizedBox(width: 8),
                                    itemBuilder: (context, index) {
                                      final prompt = quickPrompts[index];
                                      final displayPrompt =
                                          SessionText.localizeDefaultQuickPrompt(
                                            prompt,
                                          );
                                      return _QuickPromptChip(
                                        prompt: displayPrompt,
                                        enabled: enabled && !submitting,
                                        onTap: () =>
                                            _applyQuickPrompt(displayPrompt),
                                      );
                                    },
                                  ),
                                ),
                                const SizedBox(width: 6),
                                ListenableBuilder(
                                  listenable: AppScope.of(
                                    context,
                                  ).chatBackgroundSettings,
                                  builder: (context, _) => DecoratedBox(
                                    decoration: AppFloatingStyle.floatingChip(
                                      tokens,
                                      circular: true,
                                    ),
                                    child: IconButton(
                                      tooltip: context.tr('管理常用指令'),
                                      onPressed: _openQuickPromptManager,
                                      constraints:
                                          const BoxConstraints.tightFor(
                                            width: 36,
                                            height: 36,
                                          ),
                                      padding: EdgeInsets.zero,
                                      visualDensity: VisualDensity.compact,
                                      style: ButtonStyle(
                                        tapTargetSize:
                                            MaterialTapTargetSize.padded,
                                        foregroundColor:
                                            WidgetStateProperty.resolveWith(
                                              (states) =>
                                                  states.contains(
                                                    WidgetState.disabled,
                                                  )
                                                  ? tokens.textMuted.withValues(
                                                      alpha: 0.42,
                                                    )
                                                  : tokens.textSecondary,
                                            ),
                                        overlayColor: WidgetStatePropertyAll(
                                          tokens.surfaceSoft.withValues(
                                            alpha: 0.72,
                                          ),
                                        ),
                                        shape: const WidgetStatePropertyAll(
                                          CircleBorder(),
                                        ),
                                      ),
                                      icon: const Icon(
                                        Icons.tune_rounded,
                                        size: 18,
                                      ),
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          ),
                          const SizedBox(height: 6),
                        ],
                      ),
                    )
                  : const SizedBox.shrink(
                      key: ValueKey('session-quick-prompt-hidden'),
                    ),
            );
          },
        ),
        Container(
          key: const ValueKey('session-input-status-strip'),
          width: double.infinity,
          margin: const EdgeInsets.only(bottom: AppLayoutTokens.spaceSm),
          decoration: BoxDecoration(
            color: Colors.transparent,
            borderRadius: AppLayoutTokens.controlRadius,
          ),
          child: SessionInputStatusLine(
            statusText: statusText,
            metricText: metricText,
            turnElapsed: widget.turnElapsed,
            elapsedClock: widget.elapsedClock,
            elapsedTextAt: widget.elapsedTextAt,
            mascotState: effectiveMascotState ?? SessionMascotState.idle,
            compact: compact,
            trailing: permissionControl == null
                ? runtimeConfigControl
                : Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      if (runtimeConfigControl != null) ...[
                        Flexible(child: runtimeConfigControl),
                      ],
                      permissionControl,
                    ],
                  ),
          ),
        ),
      ],
    );
  }
}

Widget _quickPromptSizeTransition(
  BuildContext context, {
  required Widget child,
}) {
  // 快捷指令显隐直接一步到位，彻底避免 AnimatedSize 跨帧推挤底栏与会话视口产生抖动。
  return child;
}

class _QuickPromptChip extends StatelessWidget {
  const _QuickPromptChip({
    required this.prompt,
    required this.enabled,
    required this.onTap,
  });

  final String prompt;
  final bool enabled;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return ListenableBuilder(
      listenable: AppScope.of(context).chatBackgroundSettings,
      builder: (context, _) => Semantics(
        button: true,
        enabled: enabled,
        child: SizedBox(
          height: AppLayoutTokens.minimumTouchTarget,
          child: Center(
            widthFactor: 1,
            child: DecoratedBox(
              decoration: AppFloatingStyle.floatingChip(tokens),
              child: Material(
                key: ValueKey('session-quick-prompt-chip-$prompt'),
                type: MaterialType.transparency,
                shape: const StadiumBorder(),
                clipBehavior: Clip.antiAlias,
                child: InkWell(
                  onTap: enabled ? onTap : null,
                  customBorder: const StadiumBorder(),
                  overlayColor: WidgetStatePropertyAll(
                    tokens.surfaceSoft.withValues(alpha: 0.72),
                  ),
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(
                      minHeight: 32,
                      maxHeight: 32,
                      maxWidth: 180,
                    ),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 12),
                      // widthFactor 让短话术按内容收缩，长话术仍受 180px 上限保护。
                      child: Align(
                        widthFactor: 1,
                        alignment: Alignment.center,
                        child: Text(
                          prompt,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: Theme.of(context).textTheme.bodySmall
                              ?.copyWith(
                                color: enabled
                                    ? tokens.textSecondary
                                    : tokens.textMuted,
                                fontWeight: FontWeight.w600,
                              ),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
