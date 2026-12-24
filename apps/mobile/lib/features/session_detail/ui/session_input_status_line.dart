import 'package:flutter/material.dart';
import 'package:flutter/foundation.dart';
import '../../../theme/app_floating_style.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../l10n/app_text.dart';
import '../../../di/app_scope.dart';
import '../../../widgets/running_mascot_indicator.dart';

class SessionInputStatusLine extends StatelessWidget {
  const SessionInputStatusLine({
    super.key,
    required this.statusText,
    required this.metricText,
    required this.mascotState,
    required this.compact,
    this.trailing,
    this.turnElapsed,
    this.elapsedClock,
    this.elapsedTextAt,
  });

  final String? statusText;
  final String metricText;
  final ValueListenable<Duration?>? turnElapsed;
  final ValueListenable<DateTime>? elapsedClock;
  final String? Function(DateTime now)? elapsedTextAt;
  final SessionMascotState mascotState;
  final bool compact;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return ListenableBuilder(
      listenable: AppScope.of(context).chatBackgroundSettings,
      builder: (context, _) {
        final leftPill = DecoratedBox(
          decoration: AppFloatingStyle.floatingChip(tokens),
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 30, maxHeight: 36),
            child: Padding(
              padding: EdgeInsets.symmetric(
                horizontal: compact ? 8 : 10,
                vertical: 4,
              ),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  SessionMascotIndicator(
                    state: mascotState,
                    size: compact ? 18 : 20,
                    compact: true,
                  ),
                  SizedBox(width: compact ? 4 : 8),
                  Flexible(
                    flex: 0,
                    child: ConstrainedBox(
                      constraints: BoxConstraints(maxWidth: compact ? 72 : 84),
                      child: Text(
                        statusText ?? context.tr('空闲中'),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: Theme.of(context).textTheme.bodySmall?.copyWith(
                          color: tokens.accent,
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        );

        return Row(
          children: [
            leftPill,
            const SizedBox(width: 8),
            Expanded(
              child: Align(
                alignment: Alignment.centerRight,
                child: _buildMetricRow(context, tokens),
              ),
            ),
          ],
        );
      },
    );
  }

  Widget _buildMetricRow(BuildContext context, AppThemeTokens tokens) {
    final clock = elapsedClock;
    final textAt = elapsedTextAt;
    if (turnElapsed != null && clock != null && textAt != null) {
      // 计时只重绘指标，切换回合时按当前条目的起点计算首帧。
      return ValueListenableBuilder<Duration?>(
        valueListenable: turnElapsed!,
        builder: (context, _, _) =>
            _metricRow(context, tokens, textAt(clock.value)?.trim() ?? ''),
      );
    }
    if (clock == null || textAt == null) {
      return _metricRow(context, tokens, metricText);
    }
    return ValueListenableBuilder<DateTime>(
      valueListenable: clock,
      builder: (context, now, _) =>
          _metricRow(context, tokens, textAt(now)?.trim() ?? ''),
    );
  }

  Widget _metricRow(
    BuildContext context,
    AppThemeTokens tokens,
    String metricText,
  ) {
    if (metricText.isEmpty && trailing == null) {
      return const SizedBox.shrink();
    }
    final content = Row(
      mainAxisSize: MainAxisSize.min,
      mainAxisAlignment: MainAxisAlignment.end,
      children: [
        if (metricText.isNotEmpty)
          Text(
            metricText,
            maxLines: 1,
            softWrap: false,
            overflow: TextOverflow.ellipsis,
            textAlign: TextAlign.right,
            style: Theme.of(context).textTheme.bodySmall?.copyWith(
              color: tokens.accent,
              fontWeight: FontWeight.w700,
              fontFeatures: const [FontFeature.tabularFigures()],
            ),
          ),
        if (metricText.isNotEmpty && trailing != null)
          SizedBox(width: compact ? 3 : 4),
        if (trailing != null) Flexible(fit: FlexFit.loose, child: trailing!),
      ],
    );

    return DecoratedBox(
      decoration: AppFloatingStyle.floatingChip(tokens),
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 30, maxHeight: 44),
        child: Padding(
          padding: EdgeInsets.fromLTRB(
            metricText.isNotEmpty ? 10 : 4,
            0,
            trailing == null ? 10 : 0,
            0,
          ),
          child: content,
        ),
      ),
    );
  }
}
