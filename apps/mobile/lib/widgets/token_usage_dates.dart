import 'package:flutter/material.dart';

import '../di/app_scope.dart';
import '../l10n/app_text.dart';
import '../models/token_usage_dashboard.dart';
import '../utils/app_haptics.dart';
import '../theme/app_motion.dart';
import '../theme/app_theme_tokens.dart';
import 'app_modal_bottom_sheet.dart';

// UTC 仅作为自然日坐标，避免手机时区或夏令时改变步进结果。
DateTime usageDay(String date) => DateTime.parse('${date}T00:00Z');
String usageDateKey(DateTime day) => day.toIso8601String().substring(0, 10);

String usageLabel(
  BuildContext context,
  TokenUsagePeriod period,
  String? date,
) => switch (period) {
  TokenUsagePeriod.today => context.tr('今日'),
  TokenUsagePeriod.yesterday => context.tr('昨日'),
  TokenUsagePeriod.thisWeek => context.tr('本周'),
  TokenUsagePeriod.thisMonth => context.tr('本月'),
  TokenUsagePeriod.sevenDays => context.tr('近 7 天'),
  TokenUsagePeriod.thirtyDays => context.tr('近 30 天'),
  TokenUsagePeriod.all => context.tr('全部'),
  TokenUsagePeriod.date => date ?? '--',
};

class TokenUsagePeriodRail extends StatefulWidget {
  const TokenUsagePeriodRail({
    super.key,
    required this.period,
    required this.onChanged,
    this.onCalendar,
  });
  final TokenUsagePeriod period;
  final ValueChanged<TokenUsagePeriod> onChanged;
  final VoidCallback? onCalendar;
  @override
  State<TokenUsagePeriodRail> createState() => _RailState();
}

class _RailState extends State<TokenUsagePeriodRail> {
  final keys = {
    for (final p in TokenUsagePeriod.values)
      if (p != TokenUsagePeriod.date) p: GlobalKey(),
  };
  final controller = ScrollController();
  @override
  void initState() {
    super.initState();
    reveal();
  }

  @override
  void didUpdateWidget(TokenUsagePeriodRail oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.period != oldWidget.period) reveal();
  }

  void reveal() {
    AppScope.read(context).binding.addPostFrameCallback((_) {
      if (!mounted) return;
      final item = keys[widget.period]?.currentContext;
      // 仅滚动横轨，避免外层详情列表也跳动。
      if (item != null && controller.hasClients) {
        controller.position.ensureVisible(
          item.findRenderObject()!,
          alignment: .5,
          duration: AppMotion.isReduced(context)
              ? Duration.zero
              : AppMotion.fast,
        );
      }
    });
  }

  @override
  void dispose() {
    controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final t = context.appThemeTokens;
    final calendar = widget.period == TokenUsagePeriod.date;
    return SizedBox(
      height: 48,
      child: Row(
        children: [
          Expanded(
            child: Material(
              color: t.surfaceSoft,
              borderRadius: BorderRadius.circular(14),
              clipBehavior: Clip.antiAlias,
              child: ShaderMask(
                blendMode: BlendMode.dstIn,
                shaderCallback: (rect) => LinearGradient(
                  colors: const [Colors.white, Colors.transparent],
                  stops: [(1 - 16 / rect.width).clamp(0, 1), 1],
                ).createShader(rect),
                child: SingleChildScrollView(
                  controller: controller,
                  scrollDirection: Axis.horizontal,
                  padding: const EdgeInsets.fromLTRB(2, 2, 16, 2),
                  child: Row(
                    children: [
                      for (final p in keys.keys)
                        Semantics(
                          key: keys[p],
                          selected: p == widget.period,
                          button: true,
                          child: InkWell(
                            onTap: () {
                              widget.onChanged(p);
                              if (p == widget.period) reveal();
                            },
                            child: Container(
                              alignment: Alignment.center,
                              constraints: const BoxConstraints(
                                minWidth: 52,
                                minHeight: 44,
                              ),
                              padding: const EdgeInsets.symmetric(
                                horizontal: 7,
                              ),
                              decoration: BoxDecoration(
                                color: p == widget.period
                                    ? t.surfaceRaised
                                    : null,
                                borderRadius: BorderRadius.circular(12),
                              ),
                              child: Text(
                                usageLabel(context, p, null),
                                maxLines: 1,
                                style: TextStyle(
                                  fontSize: 13,
                                  fontWeight: FontWeight.w600,
                                  color: p == widget.period
                                      ? t.primary
                                      : t.textSecondary,
                                ),
                              ),
                            ),
                          ),
                        ),
                    ],
                  ),
                ),
              ),
            ),
          ),
          if (widget.onCalendar != null) ...[
            const SizedBox(width: 8),
            Semantics(
              selected: calendar,
              child: IconButton.filledTonal(
                tooltip: context.tr('选择日期'),
                onPressed: widget.onCalendar,
                style: IconButton.styleFrom(
                  fixedSize: const Size.square(44),
                  tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                  backgroundColor: calendar ? t.primarySoft : t.surfaceSoft,
                  foregroundColor: calendar ? t.primary : t.textPrimary,
                ),
                icon: const Icon(Icons.calendar_today_rounded, size: 18),
              ),
            ),
          ],
        ],
      ),
    );
  }
}

class UsageDayStepper extends StatelessWidget {
  const UsageDayStepper({
    super.key,
    required this.day,
    required this.today,
    required this.onDay,
    required this.open,
  });
  final DateTime day, today;
  final ValueChanged<DateTime> onDay;
  final VoidCallback open;
  @override
  Widget build(BuildContext context) {
    final key = usageDateKey(day);
    final weekday = MaterialLocalizations.of(
      context,
    ).narrowWeekdays[day.weekday % 7];
    final label = day.year != today.year
        ? key
        : '${key.substring(5)} · ${AppText.isCurrentEnglish ? weekday : context.tr(const ['周一', '周二', '周三', '周四', '周五', '周六', '周日'][day.weekday - 1])}';
    return Material(
      color: context.appThemeTokens.surfaceSoft,
      borderRadius: BorderRadius.circular(12),
      child: SizedBox(
        height: 44,
        child: Row(
          children: [
            _arrow(
              context,
              false,
              day.isAfter(today.subtract(const Duration(days: 365)))
                  ? () => onDay(day.subtract(const Duration(days: 1)))
                  : null,
            ),
            Expanded(
              child: InkWell(
                onTap: open,
                child: Center(
                  child: Text(
                    '$label ▾',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      fontFeatures: [FontFeature.tabularFigures()],
                    ),
                  ),
                ),
              ),
            ),
            _arrow(
              context,
              true,
              day.isBefore(today)
                  ? () => onDay(day.add(const Duration(days: 1)))
                  : null,
            ),
            SizedBox(
              width: 72,
              height: 44,
              child: TextButton(
                onPressed: () => onDay(today),
                child: FittedBox(child: Text(context.tr('回今日'))),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

Widget _arrow(
  BuildContext context,
  bool next,
  VoidCallback? tap, {
  bool month = false,
}) => SizedBox.square(
  dimension: 44,
  child: IconButton(
    tooltip: month
        ? (next ? context.tr('下个月') : context.tr('上个月'))
        : (next ? context.tr('后一天') : context.tr('前一天')),
    onPressed: tap,
    icon: Icon(next ? Icons.chevron_right_rounded : Icons.chevron_left_rounded),
  ),
);

Future<DateTime?> pickUsageDay(
  BuildContext context,
  DateTime today,
  DateTime selected,
) {
  final first = today.subtract(const Duration(days: 365));
  var month = DateTime.utc(selected.year, selected.month);
  return showAppModalBottomSheet<DateTime>(
    context: context,
    isScrollControlled: true,
    maxHeightRatio: .78,
    horizontalInset: 6,
    builder: (context) => StatefulBuilder(
      builder: (context, update) {
        final t = context.appThemeTokens;
        final prev = DateTime.utc(month.year, month.month - 1);
        final next = DateTime.utc(month.year, month.month + 1);
        final offset = month.weekday - 1;
        final count = next.difference(month).inDays;
        void choose(DateTime value) {
          AppHaptics.tick();
          Navigator.pop(context, value);
        }

        Widget cell(DateTime day, String label) {
          final enabled = !day.isAfter(today) && !day.isBefore(first);
          return Expanded(
            child: Semantics(
              selected: day == selected,
              child: TextButton(
                style: TextButton.styleFrom(
                  minimumSize: const Size(44, 44),
                  tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                  padding: EdgeInsets.zero,
                  backgroundColor: day == selected ? t.primarySoft : null,
                  foregroundColor: day == selected ? t.primary : t.textPrimary,
                  disabledForegroundColor: t.textMuted.withValues(alpha: .45),
                ),
                onPressed: enabled ? () => choose(day) : null,
                child: FittedBox(
                  fit: BoxFit.scaleDown,
                  child: Text(
                    label,
                    style: const TextStyle(
                      fontFeatures: [FontFeature.tabularFigures()],
                    ),
                  ),
                ),
              ),
            ),
          );
        }

        return SingleChildScrollView(
          padding: const EdgeInsets.only(bottom: 12),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Row(
                children: [
                  const SizedBox(width: 16),
                  Expanded(
                    child: Text(
                      context.tr('选择日期'),
                      style: Theme.of(context).textTheme.titleMedium,
                    ),
                  ),
                  IconButton(
                    tooltip: context.tr('关闭'),
                    onPressed: () => Navigator.pop(context),
                    icon: const Icon(Icons.close_rounded),
                  ),
                ],
              ),
              Row(
                children: [
                  cell(today, context.tr('今日')),
                  cell(
                    today.subtract(const Duration(days: 1)),
                    context.tr('昨日'),
                  ),
                  cell(
                    today.subtract(const Duration(days: 2)),
                    context.tr('前天'),
                  ),
                ],
              ),
              Row(
                children: [
                  _arrow(
                    context,
                    false,
                    month.isAfter(first)
                        ? () => update(() => month = prev)
                        : null,
                    month: true,
                  ),
                  Expanded(
                    child: Center(
                      child: Text(
                        MaterialLocalizations.of(
                          context,
                        ).formatMonthYear(month),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                  ),
                  _arrow(
                    context,
                    true,
                    next.isAfter(today)
                        ? null
                        : () => update(() => month = next),
                    month: true,
                  ),
                ],
              ),
              Row(
                children: [
                  for (var i = 1; i <= 7; i++)
                    Expanded(
                      child: Center(
                        child: Text(
                          AppText.isCurrentEnglish
                              ? MaterialLocalizations.of(
                                  context,
                                ).narrowWeekdays[i % 7]
                              : '一二三四五六日'[i - 1],
                        ),
                      ),
                    ),
                ],
              ),
              for (var row = 0; row < count + offset; row += 7)
                Row(
                  children: [
                    for (var i = row - offset + 1; i <= row - offset + 7; i++)
                      if (i < 1 || i > count)
                        const Spacer()
                      else
                        cell(DateTime.utc(month.year, month.month, i), '$i'),
                  ],
                ),
            ],
          ),
        );
      },
    ),
  );
}
