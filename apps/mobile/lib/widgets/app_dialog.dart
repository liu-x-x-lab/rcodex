import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../l10n/app_text.dart';
import '../l10n/domains/session_text.dart';
import '../theme/app_modal_style.dart';
import '../theme/app_theme_tokens.dart';

/// 复用 Material 的滚动、按钮换行和无障碍语义，统一中心弹窗的视觉层级。
class AppDialog extends StatelessWidget {
  const AppDialog({
    super.key,
    required this.title,
    this.icon,
    this.destructive = false,
    this.submitting = false,
    this.preserveContentInsets = false,
    this.content,
    this.actions = const [],
  });

  final Widget title;
  final IconData? icon;
  final bool destructive;
  final bool submitting;
  final bool preserveContentInsets;
  final Widget? content;
  final List<Widget> actions;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final baseTheme = AppModalStyle.contentTheme(Theme.of(context), tokens);
    final dialogTheme = baseTheme.copyWith(
      textButtonTheme: TextButtonThemeData(
        style: AppModalStyle.dialogCancelButtonStyle(tokens),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: destructive
            ? AppModalStyle.dialogDangerButtonStyle(tokens)
            : (baseTheme.filledButtonTheme.style ?? const ButtonStyle())
                  .copyWith(
                    minimumSize: const WidgetStatePropertyAll(Size(88, 46)),
                  ),
      ),
    );
    const titleInsets = EdgeInsets.fromLTRB(20, 20, 20, 0);
    const contentInsets = EdgeInsets.fromLTRB(20, 10, 20, 8);
    // AlertDialog 会随大字号收缩内边距；表单需保持安全距离，由子级实际留白。
    Widget inset(Widget child, EdgeInsets padding) =>
        preserveContentInsets ? Padding(padding: padding, child: child) : child;

    final List<Widget> resolvedActions;
    if (actions.length == 2) {
      resolvedActions = [
        _AppDialogActionPair(
          cancelAction: actions[0],
          confirmAction: actions[1],
        ),
      ];
    } else {
      resolvedActions = actions;
    }

    return PopScope(
      canPop: !submitting,
      child: Theme(
        data: dialogTheme,
        child: AlertDialog(
          scrollable: true,
          insetPadding: EdgeInsets.symmetric(
            horizontal: MediaQuery.sizeOf(context).width < 360 ? 12 : 16,
            vertical: 16,
          ),
          constraints: const BoxConstraints(minWidth: 280, maxWidth: 380),
          titlePadding: preserveContentInsets ? EdgeInsets.zero : titleInsets,
          contentPadding: preserveContentInsets
              ? EdgeInsets.zero
              : contentInsets,
          actionsPadding: const EdgeInsets.fromLTRB(18, 10, 18, 16),
          buttonPadding: const EdgeInsets.symmetric(horizontal: 4),
          actionsOverflowButtonSpacing: 8,
          title: inset(
            Row(
              children: [
                if (icon != null) ...[
                  Container(
                    width: 40,
                    height: 40,
                    decoration: BoxDecoration(
                      color: destructive
                          ? tokens.dangerSoft
                          : tokens.surfaceSoft,
                      shape: BoxShape.circle,
                    ),
                    child: Icon(
                      icon,
                      size: 20,
                      color: destructive ? tokens.danger : tokens.textSecondary,
                    ),
                  ),
                  const SizedBox(width: 12),
                ],
                Flexible(child: title),
              ],
            ),
            titleInsets,
          ),
          content: content == null ? null : inset(content!, contentInsets),
          actions: resolvedActions,
        ),
      ),
    );
  }
}

/// 等宽双胶囊底部操作栏；系统大字号（>1.2x）或极窄容器自动纵向堆叠（主操作居上）。
class _AppDialogActionPair extends StatelessWidget {
  const _AppDialogActionPair({
    required this.cancelAction,
    required this.confirmAction,
  });

  final Widget cancelAction;
  final Widget confirmAction;

  @override
  Widget build(BuildContext context) {
    final textScale = MediaQuery.textScalerOf(context).scale(14) / 14;
    final availableWidth =
        MediaQuery.sizeOf(context).width -
        AppModalStyle.dialogHorizontalInset * 2;
    final stackVertically = textScale > 1.2 || availableWidth < 260;
    if (stackVertically) {
      return Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [confirmAction, const SizedBox(height: 8), cancelAction],
      );
    }
    return Row(
      children: [
        Expanded(child: cancelAction),
        const SizedBox(width: 10),
        Expanded(child: confirmAction),
      ],
    );
  }
}

/// 统一 Tier 2 居中弹窗入退场动画（220ms 轻缩放+淡入 / 160ms 淡出，减弱动效降级 120ms）。
Future<T?> showAppDialog<T>({
  required BuildContext context,
  required WidgetBuilder builder,
  bool barrierDismissible = true,
  Color? barrierColor,
  bool useRootNavigator = true,
  RouteSettings? routeSettings,
  Offset? anchorPoint,
}) {
  final reduceMotion = MediaQuery.disableAnimationsOf(context);
  final tokens = context.appThemeTokens;
  return showGeneralDialog<T>(
    context: context,
    useRootNavigator: useRootNavigator,
    routeSettings: routeSettings,
    anchorPoint: anchorPoint,
    barrierDismissible: barrierDismissible,
    barrierLabel: MaterialLocalizations.of(context).modalBarrierDismissLabel,
    barrierColor: barrierColor ?? AppModalStyle.barrier(tokens),
    transitionDuration: reduceMotion
        ? const Duration(milliseconds: 120)
        : const Duration(milliseconds: 220),
    pageBuilder: (dialogCtx, _, _) => Builder(builder: builder),
    transitionBuilder: (dialogCtx, animation, secondaryAnimation, child) {
      final curved = CurvedAnimation(
        parent: animation,
        curve: Curves.easeOutCubic,
        reverseCurve: Curves.easeInCubic,
      );
      if (reduceMotion) {
        return FadeTransition(opacity: curved, child: child);
      }
      final scale = Tween<double>(begin: 0.94, end: 1.0).animate(curved);
      return FadeTransition(
        opacity: curved,
        child: ScaleTransition(scale: scale, child: child),
      );
    },
  );
}

/// 统一二次确认弹窗，支持危险语义高亮与异步提交锁定（失败时保留弹窗并展示行内错误）。
Future<bool> showAppConfirmDialog(
  BuildContext context, {
  required String title,
  Widget? content,
  String? message,
  IconData? icon,
  bool destructive = false,
  String? cancelLabel,
  String? confirmLabel,
  String? confirmingLabel,
  Future<void> Function()? onConfirm,
}) async {
  final result = await showAppDialog<bool>(
    context: context,
    barrierDismissible: !destructive,
    builder: (dialogCtx) => _AppConfirmDialogBody(
      title: title,
      content: content,
      message: message,
      icon: icon,
      destructive: destructive,
      cancelLabel: cancelLabel ?? dialogCtx.tr('取消'),
      confirmLabel:
          confirmLabel ??
          (destructive ? SessionText.deleteActionLabel : dialogCtx.tr('确定')),
      confirmingLabel: confirmingLabel,
      onConfirm: onConfirm,
    ),
  );
  return result == true;
}

class _AppConfirmDialogBody extends StatefulWidget {
  const _AppConfirmDialogBody({
    required this.title,
    this.content,
    this.message,
    this.icon,
    required this.destructive,
    required this.cancelLabel,
    required this.confirmLabel,
    this.confirmingLabel,
    this.onConfirm,
  });

  final String title;
  final Widget? content;
  final String? message;
  final IconData? icon;
  final bool destructive;
  final String cancelLabel;
  final String confirmLabel;
  final String? confirmingLabel;
  final Future<void> Function()? onConfirm;

  @override
  State<_AppConfirmDialogBody> createState() => _AppConfirmDialogBodyState();
}

class _AppConfirmDialogBodyState extends State<_AppConfirmDialogBody> {
  bool _submitting = false;
  String? _errorText;

  Future<void> _handleConfirm() async {
    if (_submitting) return;
    unawaited(
      widget.destructive
          ? HapticFeedback.mediumImpact()
          : HapticFeedback.selectionClick(),
    );
    final onConfirm = widget.onConfirm;
    if (onConfirm == null) {
      if (mounted) Navigator.of(context).pop(true);
      return;
    }
    setState(() {
      _submitting = true;
      _errorText = null;
    });
    try {
      await onConfirm();
      if (mounted) Navigator.of(context).pop(true);
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _submitting = false;
        _errorText = error.toString().replaceFirst('Exception: ', '');
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final bodyWidget =
        widget.content ??
        (widget.message != null ? Text(widget.message!) : null);
    return AppDialog(
      icon: widget.icon,
      destructive: widget.destructive,
      submitting: _submitting,
      title: Text(widget.title),
      content: (bodyWidget == null && _errorText == null)
          ? null
          : Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                ?bodyWidget,
                if (_errorText != null) ...[
                  if (bodyWidget != null) const SizedBox(height: 12),
                  Container(
                    width: double.infinity,
                    padding: const EdgeInsets.symmetric(
                      horizontal: 12,
                      vertical: 10,
                    ),
                    decoration: BoxDecoration(
                      color: tokens.dangerSoft,
                      borderRadius: BorderRadius.circular(12),
                    ),
                    child: Text(
                      _errorText!,
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: tokens.danger,
                        height: 1.4,
                      ),
                    ),
                  ),
                ],
              ],
            ),
      actions: [
        TextButton(
          key: const ValueKey('app-confirm-dialog-cancel'),
          onPressed: _submitting
              ? null
              : () => Navigator.of(context).pop(false),
          child: Text(widget.cancelLabel),
        ),
        FilledButton(
          key: const ValueKey('app-confirm-dialog-confirm'),
          onPressed: _submitting ? null : _handleConfirm,
          child: _submitting
              ? Row(
                  mainAxisSize: MainAxisSize.min,
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    SizedBox(
                      width: 16,
                      height: 16,
                      child: CircularProgressIndicator(
                        strokeWidth: 2,
                        color: widget.destructive
                            ? tokens.motion.stopActionFg
                            : Theme.of(context).colorScheme.onPrimary,
                      ),
                    ),
                    if (widget.confirmingLabel != null) ...[
                      const SizedBox(width: 8),
                      Flexible(
                        child: Text(
                          widget.confirmingLabel!,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                    ],
                  ],
                )
              : Text(widget.confirmLabel),
        ),
      ],
    );
  }
}
