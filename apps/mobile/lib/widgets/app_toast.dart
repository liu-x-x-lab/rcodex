import 'dart:async';

import 'package:flutter/material.dart';

import '../theme/app_floating_style.dart';
import '../theme/app_layout_tokens.dart';
import '../theme/app_theme_tokens.dart';

enum AppToastTone { neutral, success, error }

enum AppToastPresentation { standard, quiet }

class AppToast {
  const AppToast._();

  static const Duration defaultDuration = Duration(seconds: 2);
  static const Duration errorDuration = Duration(seconds: 4);
  static const Duration actionDuration = Duration(seconds: 6);

  static OverlayEntry? _activeEntry;
  static Timer? _dismissTimer;
  static String? _activeNotificationId;

  static void show(
    BuildContext context,
    String message, {
    AppToastTone tone = AppToastTone.neutral,
    Duration? duration,
    String? actionLabel,
    VoidCallback? onAction,
    String? notificationId,
    AppToastPresentation presentation = AppToastPresentation.standard,
    IconData? leadingIcon,
  }) {
    final normalized = message.trim();
    if (normalized.isEmpty) {
      return;
    }
    final normalizedNotificationId = notificationId?.trim();
    if (normalizedNotificationId != null &&
        normalizedNotificationId.isNotEmpty &&
        normalizedNotificationId == _activeNotificationId &&
        _activeEntry?.mounted == true) {
      // 同一状态被多个连接通道重复确认时保留原计时器，避免提示一直续期。
      return;
    }
    final normalizedActionLabel = actionLabel?.trim() ?? '';
    final hasAction = normalizedActionLabel.isNotEmpty && onAction != null;
    final resolvedDuration =
        duration ??
        (hasAction
            ? actionDuration
            : tone == AppToastTone.error
            ? errorDuration
            : defaultDuration);
    final overlay = Overlay.of(context, rootOverlay: true);
    dismiss();

    final entry = OverlayEntry(
      builder: (overlayContext) {
        final tokens = overlayContext.appThemeTokens;
        // Material 第三色不代表成功语义；状态色只用于图标，提示表面遵循 App 主题。
        final (toneIconColor, toneIcon) = switch (tone) {
          AppToastTone.neutral => (tokens.primary, Icons.info_outline_rounded),
          AppToastTone.success => (
            tokens.success,
            Icons.check_circle_outline_rounded,
          ),
          AppToastTone.error => (tokens.danger, Icons.error_outline_rounded),
        };
        final quiet = presentation == AppToastPresentation.quiet;
        final backgroundColor = quiet ? Colors.transparent : tokens.surface;
        final foregroundColor = quiet ? tokens.textSecondary : tokens.textPrimary;
        final icon = leadingIcon ?? toneIcon;
        final shape = quiet
            ? const StadiumBorder()
            : RoundedRectangleBorder(
                borderRadius: AppLayoutTokens.panelRadius,
                side: BorderSide(color: tokens.border.withValues(alpha: 0.6)),
              );
        final toastMaterial = Material(
          key: const ValueKey('app-toast'),
          color: backgroundColor,
          surfaceTintColor: Colors.transparent,
          elevation: quiet ? 0 : 2,
          shadowColor: quiet
              ? Colors.transparent
              : tokens.shadow.withValues(alpha: 0.12),
          shape: shape,
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 520),
            child: Padding(
              padding: quiet
                  ? EdgeInsets.fromLTRB(12, 7, hasAction ? 4 : 12, 7)
                  : EdgeInsets.fromLTRB(14, 10, hasAction ? 6 : 14, 10),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(
                    icon,
                    size: quiet ? 15 : 19,
                    color: quiet ? tokens.primary : toneIconColor,
                  ),
                  SizedBox(width: quiet ? 6 : 9),
                  Flexible(
                    child: Text(
                      normalized,
                      textAlign: TextAlign.start,
                      style: TextStyle(
                        color: foregroundColor,
                        fontSize: quiet ? 12.5 : 14,
                        fontWeight: FontWeight.w600,
                        height: quiet ? 1.25 : 1.3,
                      ),
                    ),
                  ),
                  if (hasAction) ...[
                    const SizedBox(width: 8),
                    TextButton(
                      key: const ValueKey('app-toast-action'),
                      style: TextButton.styleFrom(
                        foregroundColor: quiet
                            ? foregroundColor
                            : tokens.primary,
                        minimumSize: const Size(44, 36),
                        padding: const EdgeInsets.symmetric(horizontal: 10),
                        tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                      ),
                      onPressed: () {
                        dismiss();
                        onAction();
                      },
                      child: Text(normalizedActionLabel),
                    ),
                  ],
                ],
              ),
            ),
          ),
        );
        final toast = Semantics(
          container: true,
          liveRegion: true,
          label: normalized,
          child: quiet
              ? DecoratedBox(
                  key: const ValueKey('app-toast-quiet-surface'),
                  decoration: AppFloatingStyle.floatingChip(tokens),
                  child: toastMaterial,
                )
              : toastMaterial,
        );
        return Positioned.fill(
          child: SafeArea(
            minimum: quiet
                ? const EdgeInsets.fromLTRB(
                    20,
                    AppFloatingStyle.toolbarHeight + 8,
                    20,
                    0,
                  )
                : const EdgeInsets.fromLTRB(24, 12, 24, 0),
            child: Align(
              alignment: Alignment.topCenter,
              child: hasAction ? toast : IgnorePointer(child: toast),
            ),
          ),
        );
      },
    );
    _activeEntry = entry;
    _activeNotificationId = normalizedNotificationId?.isEmpty == true
        ? null
        : normalizedNotificationId;
    overlay.insert(entry);
    final timerNotificationId = _activeNotificationId;
    _dismissTimer = Timer(
      resolvedDuration,
      () => dismiss(notificationId: timerNotificationId),
    );
  }

  static void showSuccess(
    BuildContext context,
    String message, {
    Duration? duration,
  }) {
    show(context, message, tone: AppToastTone.success, duration: duration);
  }

  static void showError(
    BuildContext context,
    String message, {
    Duration? duration,
  }) {
    show(context, message, tone: AppToastTone.error, duration: duration);
  }

  static void dismiss({String? notificationId}) {
    if (notificationId != null && notificationId != _activeNotificationId) {
      return;
    }
    _dismissTimer?.cancel();
    _dismissTimer = null;
    final entry = _activeEntry;
    _activeEntry = null;
    _activeNotificationId = null;
    if (entry?.mounted == true) {
      entry!.remove();
    }
  }
}
