import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import '../../theme/app_window_layout.dart';
import '../../l10n/app_text.dart';
import '../../models/session_attachment.dart';
import '../../models/workspace_file_reference.dart';
import '../../utils/app_haptics.dart';
import '../../theme/app_composer_theme.dart';
import '../../theme/app_floating_style.dart';
import '../../theme/app_layout_tokens.dart';
import '../../theme/app_motion.dart';
import '../../theme/app_system_ui.dart';
import '../../theme/app_theme_tokens.dart';
import '../../widgets/message_reedit.dart';
import '../../widgets/motion/rcodex_pressable.dart';
import '../../widgets/pending_image_strip.dart';
import '../../di/app_scope.dart';

part 'unified_composer_layout.dart';
part 'unified_composer_dock_and_chips.dart';
part 'unified_composer_action_button.dart';

/// 三端（研发会话 / 智能体 / 协作群）共享的底部悬浮胶囊输入栏底座：
/// - 统一动态字号单行高度、胶囊圆角、底栏渐隐安全区与 16dp 水平边距；
/// - 统一胶囊内嵌无边附件条、左 `+` 添加入口、聚焦态收起键盘按钮、多行贴底与右侧主圆钮。
class UnifiedChatComposerShell extends StatefulWidget {
  const UnifiedChatComposerShell({
    super.key,
    required this.controller,
    this.embeddedHeader,
    required this.focusNode,
    required this.hasTextListenable,
    required this.hintText,
    required this.enabled,
    required this.submitting,
    required this.onSubmit,
    this.canInterrupt = false,
    this.interrupting = false,
    this.onInterrupt,
    this.showAttachButton = true,
    this.pickingAttachment = false,
    this.onPickAttachments,
    this.onPickAttachmentsWithContext,
    this.pendingAttachments = const [],
    this.onRemoveAttachment,
    this.pendingWorkspaceFileRefs = const [],
    this.onRemoveWorkspaceFileRef,
    this.headerWidgets = const [],
    this.transientOverlayWidgets = const [],
    this.onDockHeightChanged,
    this.applyBottomSafeInset = true,
    this.auraOverlayBuilder,
    this.onKeyboardDismissed,
    this.attachTooltip,
    this.sendTooltip,
    this.interruptTooltip,
    this.busyTooltip,
    this.fadeKey,
    this.surfaceKey,
    this.textFieldKey,
    this.attachButtonKey,
    this.actionButtonKey,
    this.stopButtonKey,
    this.attachmentsStripKey,
    this.attachmentKeyPrefix,
    this.actionIconKeyPrefix = 'composer-action',
    this.submitErrorCount = 0,
  });

  final TextEditingController controller;
  final Widget? embeddedHeader;
  final FocusNode focusNode;
  final ValueListenable<bool> hasTextListenable;
  final String hintText;
  final bool enabled;
  final bool submitting;
  final VoidCallback onSubmit;
  final bool canInterrupt;
  final bool interrupting;
  final VoidCallback? onInterrupt;
  final bool showAttachButton;
  final bool pickingAttachment;
  final VoidCallback? onPickAttachments;
  final ValueChanged<BuildContext>? onPickAttachmentsWithContext;
  final List<PendingSessionAttachmentModel> pendingAttachments;
  final ValueChanged<int>? onRemoveAttachment;
  final List<WorkspaceFileReferenceModel> pendingWorkspaceFileRefs;
  final ValueChanged<int>? onRemoveWorkspaceFileRef;

  /// 胶囊上方扩展槽（计入底栏实测高度：快捷指令条、状态模型行、投递回执、Steer 预告条等）。
  final List<Widget> headerWidgets;

  /// 紧邻底栏上方浮起的瞬态浮层（不计入底栏实测避让高度，例如群聊 `@` 成员候选弹窗）。
  final List<Widget> transientOverlayWidgets;

  /// 底栏非瞬态区域高度变化回调（不含动态底部安全区；差值 > 0.5dp 时于帧末通知，供列表和回到底部按钮避让）。
  final ValueChanged<double>? onDockHeightChanged;
  final bool applyBottomSafeInset;
  final Widget Function(BorderRadius composerRadius)? auraOverlayBuilder;
  final VoidCallback? onKeyboardDismissed;
  final String? attachTooltip;
  final String? sendTooltip;
  final String? interruptTooltip;
  final String? busyTooltip;
  final Key? fadeKey;
  final Key? surfaceKey;
  final Key? textFieldKey;
  final Key? attachButtonKey;
  final Key? actionButtonKey;
  final Key? stopButtonKey;
  final Key? attachmentsStripKey;
  final String? attachmentKeyPrefix;
  final String actionIconKeyPrefix;
  final int submitErrorCount;

  @override
  State<UnifiedChatComposerShell> createState() =>
      _UnifiedChatComposerShellState();
}

class _UnifiedChatComposerShellState extends State<UnifiedChatComposerShell> {
  double? _cachedSingleLineHeight;
  bool? _cachedCompact;
  TextScaler? _cachedTextScaler;
  TextStyle? _cachedMeasureStyle;
  bool _submitLocked = false;
  Timer? _submitLockTimer;
  Timer? _pickerDelay;
  bool _showPickerProgress = false;

  @override
  void didUpdateWidget(covariant UnifiedChatComposerShell oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.pickingAttachment == widget.pickingAttachment) return;
    _pickerDelay?.cancel();
    _showPickerProgress = false;
    if (widget.pickingAttachment) {
      _pickerDelay = Timer(const Duration(milliseconds: 200), () {
        if (mounted) setState(() => _showPickerProgress = true);
      });
    }
  }

  void _handleKeyboardSubmit(String _) {
    if (!widget.enabled || widget.submitting || widget.interrupting) return;
    final value = widget.controller.value;
    if (value.composing.isValid && !value.composing.isCollapsed) return;
    // 键盘只走发送分支，空输入时绝不转发到右侧的中断操作。
    final hasInput =
        (widget.hasTextListenable.value && value.text.trim().isNotEmpty) ||
        widget.pendingAttachments.isNotEmpty ||
        widget.pendingWorkspaceFileRefs.isNotEmpty;
    if (!hasInput) return;
    _handleGuardedSubmit();
  }

  void _handleGuardedSubmit() {
    if (_submitLocked) return;
    _submitLocked = true;
    _submitLockTimer?.cancel();
    _submitLockTimer = Timer(const Duration(milliseconds: 300), () {
      _submitLocked = false;
    });
    AppHaptics.confirm();
    widget.onSubmit();
  }

  @override
  void dispose() {
    _submitLockTimer?.cancel();
    _pickerDelay?.cancel();
    super.dispose();
  }

  void _dismissKeyboard() {
    if (widget.onKeyboardDismissed != null) {
      widget.onKeyboardDismissed!();
    } else if (widget.focusNode.hasFocus) {
      widget.focusNode.unfocus();
    }
  }

  double _resolveSingleLineHeight(
    BuildContext context, {
    required bool compact,
  }) {
    final theme = Theme.of(context);
    final measureStyle = theme.useMaterial3
        ? theme.textTheme.bodyLarge
        : theme.textTheme.titleMedium;
    final textScaler = MediaQuery.textScalerOf(context);
    if (_cachedSingleLineHeight != null &&
        _cachedCompact == compact &&
        _cachedTextScaler == textScaler &&
        _cachedMeasureStyle == measureStyle) {
      return _cachedSingleLineHeight!;
    }
    final linePainter = TextPainter(
      text: TextSpan(text: '国', style: measureStyle),
      textDirection: Directionality.of(context),
      textScaler: textScaler,
      maxLines: 1,
    )..layout();
    final height = math.max(
      compact ? 50.0 : 54.0,
      linePainter.height + (compact ? 18 : 26),
    );
    linePainter.dispose();
    _cachedSingleLineHeight = height;
    _cachedCompact = compact;
    _cachedTextScaler = textScaler;
    _cachedMeasureStyle = measureStyle;
    return height;
  }

  @override
  Widget build(BuildContext context) {
    final appearance = AppScope.maybeOf(context)?.appearanceSettings;
    return ListenableBuilder(
      listenable: Listenable.merge([appearance]),
      builder: (context, _) =>
          _buildDock(context, appearance?.enterToSend ?? false),
    );
  }
}
