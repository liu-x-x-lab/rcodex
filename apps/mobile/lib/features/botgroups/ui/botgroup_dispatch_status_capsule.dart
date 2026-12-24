import 'dart:math' as math;
import 'package:flutter/material.dart';
import '../../../l10n/app_text.dart';
import '../../../theme/app_motion.dart';
import '../../../theme/app_system_ui.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/live_capsule_shell.dart';

/// 群聊底部靠左单行过渡胶囊（与 BotGroupLiveCapsuleBar 共享同一槽位）：
/// 视觉高 36dp（键盘态 32dp），外层补足 44/40dp 热区；唤醒过渡 ≤188dp，超时止转 ≤210dp。
class BotGroupDispatchStatusCapsule extends StatelessWidget {
  const BotGroupDispatchStatusCapsule({
    super.key,
    required this.label,
    required this.spinning,
    this.timedOut = false,
    this.embedded = false,
    this.onTapRefresh,
  });

  final String label;
  final bool spinning;
  final bool timedOut;

  /// 为 true 时嵌入统一底栏外边距内，去除多余外侧 padding。
  final bool embedded;
  final VoidCallback? onTapRefresh;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final keyboardOpen = AppKeyboardVisibilityScope.isVisibleOf(context);
    final reduced = AppMotion.isReduced(context);
    final screenW = MediaQuery.sizeOf(context).width;
    final visualHeight = keyboardOpen ? 32.0 : 36.0;
    final hitHeight = keyboardOpen ? 40.0 : 44.0;
    final minWidth = timedOut ? 148.0 : 132.0;
    final maxWidth = timedOut
        ? math.min(screenW * 0.54, 210.0)
        : math.min(screenW * 0.48, 188.0);
    final accentColor = timedOut ? tokens.warning : tokens.primary;
    final onTap = timedOut ? onTapRefresh : null;

    return FloatingLiveCapsuleShell(
      materialKey: const ValueKey('botgroup-dispatch-capsule'),
      semanticsLabel: label,
      semanticsButton: onTap != null,
      minWidth: minWidth,
      maxWidth: maxWidth,
      visualHeight: visualHeight,
      hitHeight: hitHeight,
      innerPadding: EdgeInsets.fromLTRB(9, 0, keyboardOpen ? 9 : 10, 0),
      embedded: embedded,
      tintAccent: timedOut ? tokens.warning : null,
      tintAlpha: timedOut ? (isDark ? 0.16 : 0.12) : null,
      borderAlpha: timedOut ? (isDark ? 0.50 : 0.45) : null,
      onTap: onTap,
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (spinning)
            reduced
                ? Container(
                    key: const ValueKey('botgroup-dispatch-spinner'),
                    width: 14,
                    height: 14,
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      color: accentColor.withValues(alpha: 0.18),
                      border: Border.all(color: accentColor, width: 1.8),
                    ),
                  )
                : SizedBox.square(
                    key: const ValueKey('botgroup-dispatch-spinner'),
                    dimension: 14,
                    child: CircularProgressIndicator(
                      strokeWidth: 2,
                      color: accentColor,
                    ),
                  )
          else
            Icon(
              timedOut
                  ? Icons.refresh_rounded
                  : Icons.check_circle_outline_rounded,
              size: 15,
              color: accentColor,
            ),
          const SizedBox(width: 7),
          Flexible(
            fit: FlexFit.loose,
            child: Text(
              label,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(context).textTheme.labelSmall?.copyWith(
                fontSize: 12,
                color: timedOut ? tokens.textPrimary : tokens.textSecondary,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
          if (timedOut && onTapRefresh != null) ...[
            const SizedBox(width: 6),
            Text(
              context.tr('刷新'),
              style: Theme.of(context).textTheme.labelSmall?.copyWith(
                fontSize: 11.5,
                color: tokens.primary,
                fontWeight: FontWeight.w700,
              ),
            ),
          ],
        ],
      ),
    );
  }
}
