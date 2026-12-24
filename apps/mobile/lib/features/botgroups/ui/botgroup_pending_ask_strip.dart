import 'dart:math' as math;
import 'package:flutter/material.dart';
import '../../../l10n/app_text.dart';
import '../../../theme/app_floating_style.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../di/app_scope.dart';

/// 输入区正上方唯一 1 行「待拍板(N)」定位条（44dp 触控盒 / 36dp 视觉胶囊）：
/// - 单条时保持精简控宽；多条时左侧展示 `待拍板 (N)`、中间展示 `提问人 · 单行问题`、右侧提供 `1/N` + `‹ ›` 切换与「去拍板」。
class BotGroupPendingAskFloatingStrip extends StatelessWidget {
  const BotGroupPendingAskFloatingStrip({
    super.key,
    required this.question,
    required this.onLocate,
    required this.onOpenSheet,
    this.senderName,
    this.totalCount = 1,
    this.currentIndex = 0,
    this.onPrev,
    this.onNext,
  });

  final String question;
  final VoidCallback onLocate;
  final VoidCallback onOpenSheet;
  final String? senderName;
  final int totalCount;
  final int currentIndex;
  final VoidCallback? onPrev;
  final VoidCallback? onNext;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final singleLine = question.trim().replaceAll(RegExp(r'\s+'), ' ');
    final sender = senderName?.trim() ?? '';
    final hasMulti = totalCount >= 2;
    final summaryText = hasMulti
        ? (sender.isNotEmpty
              ? '$sender · ${singleLine.isNotEmpty ? singleLine : context.tr('有待拍板问题，点击查看')}'
              : (singleLine.isNotEmpty
                    ? singleLine
                    : context.tr('有待拍板问题，点击查看')))
        : (singleLine.isNotEmpty
              ? (sender.isNotEmpty
                    ? '$sender · $singleLine'
                    : '待你拍板：$singleLine')
              : context.tr('有待拍板问题，点击查看'));
    final screenWidth = MediaQuery.sizeOf(context).width;
    final maxCapsuleWidth = hasMulti
        ? math.min(screenWidth - 32, 460.0)
        : math.min(screenWidth - 24, 296.0);

    final onWarningAction = isDark ? tokens.onDarkAction : Colors.white;

    return Align(
      alignment: Alignment.centerLeft,
      heightFactor: 1.0,
      child: ConstrainedBox(
        constraints: BoxConstraints(minHeight: 44, maxWidth: maxCapsuleWidth),
        child: SizedBox(
          height: 44,
          child: Stack(
            alignment: Alignment.centerLeft,
            children: [
              Positioned(
                left: 0,
                right: 0,
                top: 4,
                bottom: 4,
                child: ListenableBuilder(
                  listenable: AppScope.of(context).chatBackgroundSettings,
                  builder: (context, child) => DecoratedBox(
                    decoration: AppFloatingStyle.floatingChip(
                      tokens,
                      tintAccent: tokens.warning,
                      tintAlpha: isDark ? 0.16 : 0.12,
                      borderAlpha: isDark ? 0.55 : 0.48,
                    ),
                    child: Material(
                      key: const ValueKey('botgroup-pending-ask-strip'),
                      type: MaterialType.transparency,
                      shape: const StadiumBorder(),
                      clipBehavior: Clip.antiAlias,
                    ),
                  ),
                ),
              ),
              Row(
                children: [
                  Expanded(
                    child: Material(
                      type: MaterialType.transparency,
                      child: InkWell(
                        key: const ValueKey('botgroup-pending-ask-locate'),
                        borderRadius: const BorderRadius.horizontal(
                          left: Radius.circular(999),
                        ),
                        onTap: onLocate,
                        child: SizedBox(
                          height: 44,
                          child: Padding(
                            padding: EdgeInsets.only(
                              left: hasMulti ? 8 : 10,
                              right: hasMulti ? 2 : 6,
                            ),
                            child: Row(
                              children: [
                                if (!hasMulti) ...[
                                  Icon(
                                    Icons.help_outline_rounded,
                                    size: 15,
                                    color: tokens.warning,
                                  ),
                                  const SizedBox(width: 6),
                                ] else ...[
                                  Container(
                                    key: const ValueKey(
                                      'botgroup-pending-ask-count-badge',
                                    ),
                                    padding: const EdgeInsets.symmetric(
                                      horizontal: 5,
                                      vertical: 2,
                                    ),
                                    decoration: ShapeDecoration(
                                      color: tokens.warning.withValues(
                                        alpha: isDark ? 0.22 : 0.16,
                                      ),
                                      shape: const StadiumBorder(),
                                    ),
                                    child: Text(
                                      '${context.tr('待拍板')} ($totalCount)',
                                      style: Theme.of(context)
                                          .textTheme
                                          .labelSmall
                                          ?.copyWith(
                                            fontSize: 10,
                                            height: 1.1,
                                            color: tokens.warning,
                                            fontWeight: FontWeight.w700,
                                            fontFeatures: const [
                                              FontFeature.tabularFigures(),
                                            ],
                                          ),
                                    ),
                                  ),
                                  const SizedBox(width: 4),
                                ],
                                Expanded(
                                  child: Text(
                                    summaryText,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: Theme.of(context)
                                        .textTheme
                                        .labelMedium
                                        ?.copyWith(
                                          fontSize: 12,
                                          color: tokens.textPrimary,
                                          fontWeight: FontWeight.w600,
                                        ),
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                  if (hasMulti) ...[
                    Semantics(
                      button: true,
                      label: context.tr('上一条待拍板'),
                      child: InkWell(
                        key: const ValueKey('botgroup-pending-ask-prev'),
                        borderRadius: BorderRadius.circular(999),
                        onTap: onPrev,
                        child: SizedBox(
                          width: 44,
                          height: 44,
                          child: Icon(
                            Icons.chevron_left_rounded,
                            size: 18,
                            color: tokens.textSecondary,
                          ),
                        ),
                      ),
                    ),
                    Text(
                      '${currentIndex + 1}/$totalCount',
                      key: const ValueKey('botgroup-pending-ask-counter'),
                      style: Theme.of(context).textTheme.labelSmall?.copyWith(
                        fontSize: 11,
                        color: tokens.textSecondary,
                        fontWeight: FontWeight.w600,
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                    ),
                    Semantics(
                      button: true,
                      label: context.tr('下一条待拍板'),
                      child: InkWell(
                        key: const ValueKey('botgroup-pending-ask-next'),
                        borderRadius: BorderRadius.circular(999),
                        onTap: onNext,
                        child: SizedBox(
                          width: 44,
                          height: 44,
                          child: Icon(
                            Icons.chevron_right_rounded,
                            size: 18,
                            color: tokens.textSecondary,
                          ),
                        ),
                      ),
                    ),
                  ],
                  FilledButton(
                    key: const ValueKey('botgroup-pending-ask-open-btn'),
                    onPressed: onOpenSheet,
                    style: FilledButton.styleFrom(
                      backgroundColor: Colors.transparent,
                      foregroundColor: onWarningAction,
                      shadowColor: Colors.transparent,
                      surfaceTintColor: Colors.transparent,
                      elevation: 0,
                      minimumSize: const Size(61, 44),
                      tapTargetSize: MaterialTapTargetSize.padded,
                      padding: const EdgeInsets.only(right: 5),
                      shape: const StadiumBorder(),
                    ),
                    child: Container(
                      height: 26,
                      padding: const EdgeInsets.symmetric(horizontal: 10),
                      decoration: ShapeDecoration(
                        color: tokens.warning,
                        shape: const StadiumBorder(),
                      ),
                      alignment: Alignment.center,
                      child: Text(
                        context.tr('去拍板'),
                        style: Theme.of(context).textTheme.labelSmall?.copyWith(
                          fontSize: 11.5,
                          fontWeight: FontWeight.w700,
                          color: onWarningAction,
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}
