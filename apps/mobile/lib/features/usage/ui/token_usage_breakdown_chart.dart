import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../../l10n/app_text.dart';
import '../../../models/token_usage_dashboard.dart';
import '../../../theme/app_motion.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/settings_segmented_control.dart';
import '../../../widgets/settings_surface.dart';
import '../../../widgets/token_usage_drawer_summary.dart';
part 'token_usage_donut.dart';
part 'token_usage_ring_painter.dart';

/// 兼容旧单测与简版视图的 Token 构成环形图。
class TokenUsageBreakdownChart extends StatelessWidget {
  const TokenUsageBreakdownChart({super.key, required this.data});

  final TokenUsageBreakdownModel data;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final items = [
      _BreakdownItem(
        label: context.tr('输入'),
        value: data.inputTokens,
        color: tokens.primary,
      ),
      _BreakdownItem(
        label: context.tr('缓存输入'),
        value: data.cachedInputTokens,
        color: tokens.success,
      ),
      _BreakdownItem(
        label: context.tr('输出'),
        value: data.outputTokens,
        color: tokens.warning,
      ),
      _BreakdownItem(
        label: context.tr('推理输出'),
        value: data.reasoningOutputTokens,
        color: tokens.accent,
      ),
    ];
    return _DonutWithLegend(
      items: items,
      total: items.fold<int>(0, (sum, item) => sum + item.value),
      selectedIndex: null,
      onToggleIndex: null,
      interactive: false,
    );
  }
}

enum _BreakdownDimension { models, engines, sources }

/// 多维环形占比 Bento 卡（⑤：模型 | 引擎 | 来源，Top 4 + 其他，扇区与图例双向高亮）。
class TokenUsageBreakdownBentoCard extends StatefulWidget {
  const TokenUsageBreakdownBentoCard({super.key, required this.data});

  final TokenUsageDashboardModel data;

  @override
  State<TokenUsageBreakdownBentoCard> createState() =>
      _TokenUsageBreakdownBentoCardState();
}

class _TokenUsageBreakdownBentoCardState
    extends State<TokenUsageBreakdownBentoCard> {
  _BreakdownDimension _dimension = _BreakdownDimension.models;
  int? _selectedIndex;

  List<_BreakdownDimension> _availableDimensions() {
    final dims = <_BreakdownDimension>[];
    if (widget.data.modelRankings.isNotEmpty ||
        widget.data.breakdownAvailable) {
      dims.add(_BreakdownDimension.models);
    }
    if (widget.data.providerBreakdown.isNotEmpty) {
      dims.add(_BreakdownDimension.engines);
    }
    if (widget.data.sourceBreakdown.isNotEmpty) {
      dims.add(_BreakdownDimension.sources);
    }
    return dims;
  }

  @override
  void didUpdateWidget(covariant TokenUsageBreakdownBentoCard oldWidget) {
    super.didUpdateWidget(oldWidget);
    final dims = _availableDimensions();
    if (dims.isNotEmpty && !dims.contains(_dimension)) {
      _dimension = dims.first;
      _selectedIndex = null;
    } else if (oldWidget.data != widget.data) {
      _selectedIndex = null;
    }
  }

  List<_BreakdownItem> _buildItems(
    BuildContext context,
    _BreakdownDimension dim,
  ) {
    final tokens = context.appThemeTokens;
    final palette = <Color>[
      tokens.primary,
      tokens.success,
      tokens.warning,
      tokens.accent,
      tokens.textMuted,
    ];
    switch (dim) {
      case _BreakdownDimension.models:
        if (widget.data.modelRankings.isNotEmpty) {
          return _topFourPlusOther(
            context,
            widget.data.modelRankings
                .map((m) => (m.label, m.tokens, m.estimatedCostUsd))
                .toList(growable: false),
            palette,
          );
        }
        return <_BreakdownItem>[
          _BreakdownItem(
            label: context.tr('输入'),
            value: widget.data.breakdown.inputTokens,
            color: palette[0],
          ),
          _BreakdownItem(
            label: context.tr('缓存输入'),
            value: widget.data.breakdown.cachedInputTokens,
            color: palette[1],
          ),
          _BreakdownItem(
            label: context.tr('输出'),
            value: widget.data.breakdown.outputTokens,
            color: palette[2],
          ),
          _BreakdownItem(
            label: context.tr('推理输出'),
            value: widget.data.breakdown.reasoningOutputTokens,
            color: palette[3],
          ),
        ];
      case _BreakdownDimension.engines:
        return _topFourPlusOther(
          context,
          widget.data.providerBreakdown
              .map((p) => (p.label, p.tokens, p.estimatedCostUsd))
              .toList(growable: false),
          palette,
        );
      case _BreakdownDimension.sources:
        return _topFourPlusOther(
          context,
          widget.data.sourceBreakdown
              .map(
                (s) => (
                  s.id == 'taskbot' ? context.tr('智能体') : s.label,
                  s.tokens,
                  null as double?,
                ),
              )
              .toList(growable: false),
          palette,
        );
    }
  }

  List<_BreakdownItem> _topFourPlusOther(
    BuildContext context,
    List<(String, int, double?)> rows,
    List<Color> palette,
  ) {
    final sorted = List<(String, int, double?)>.from(rows)
      ..sort((a, b) => b.$2.compareTo(a.$2));
    if (sorted.length <= 4) {
      return [
        for (var i = 0; i < sorted.length; i += 1)
          _BreakdownItem(
            label: sorted[i].$1,
            value: sorted[i].$2,
            costUsd: sorted[i].$3,
            color: palette[i % palette.length],
          ),
      ];
    }
    final top = sorted.take(4).toList(growable: false);
    final rest = sorted.skip(4).toList(growable: false);
    final otherTokens = rest.fold<int>(0, (sum, r) => sum + r.$2);
    final anyCost = rest.any((r) => r.$3 != null);
    final otherCost = anyCost
        ? rest.fold<double>(0, (sum, r) => sum + (r.$3 ?? 0))
        : null;
    return [
      for (var i = 0; i < top.length; i += 1)
        _BreakdownItem(
          label: top[i].$1,
          value: top[i].$2,
          costUsd: top[i].$3,
          color: palette[i],
        ),
      if (otherTokens > 0)
        _BreakdownItem(
          label: context.tr('其他'),
          value: otherTokens,
          costUsd: otherCost,
          color: palette[4],
        ),
    ];
  }

  void _toggleSelection(int? index) {
    HapticFeedback.selectionClick();
    setState(() {
      if (index == null || _selectedIndex == index) {
        _selectedIndex = null;
      } else {
        _selectedIndex = index;
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final textTheme = Theme.of(context).textTheme;
    final dims = _availableDimensions();
    final activeDim = dims.isEmpty
        ? _BreakdownDimension.models
        : (dims.contains(_dimension) ? _dimension : dims.first);
    final items = dims.isEmpty
        ? const <_BreakdownItem>[]
        : _buildItems(context, activeDim);
    final total = items.fold<int>(0, (sum, i) => sum + i.value);
    final validSelected =
        _selectedIndex != null &&
            _selectedIndex! >= 0 &&
            _selectedIndex! < items.length
        ? _selectedIndex
        : null;

    return SettingsSurface(
      key: const ValueKey('token-usage-breakdown-card'),
      borderRadius: BorderRadius.circular(20),
      padding: const EdgeInsets.fromLTRB(14, 13, 14, 13),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  context.tr('Token 构成'),
                  style: textTheme.titleSmall?.copyWith(
                    fontSize: 14,
                    fontWeight: FontWeight.w700,
                    color: tokens.textPrimary,
                  ),
                ),
              ),
              if (validSelected != null)
                Flexible(
                  child: Text(
                    '${items[validSelected].label} · ${formatTokenCount(items[validSelected].value)}',
                    key: const ValueKey('token-usage-breakdown-readout'),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: textTheme.labelSmall?.copyWith(
                      fontSize: 11.5,
                      fontWeight: FontWeight.w700,
                      color: tokens.primary,
                      fontFeatures: const [FontFeature.tabularFigures()],
                    ),
                  ),
                ),
            ],
          ),
          if (dims.length > 1) ...[
            const SizedBox(height: 10),
            SettingsSegmentedControl<_BreakdownDimension>(
              key: const ValueKey('token-usage-breakdown-tabs'),
              compact: true,
              segments: [
                for (final dim in dims)
                  ButtonSegment(
                    value: dim,
                    label: Text(switch (dim) {
                      _BreakdownDimension.models => context.tr('模型'),
                      _BreakdownDimension.engines => context.tr('引擎'),
                      _BreakdownDimension.sources => context.tr('来源'),
                    }),
                  ),
              ],
              selected: {activeDim},
              onSelectionChanged: (value) {
                setState(() {
                  _dimension = value.first;
                  _selectedIndex = null;
                });
              },
            ),
          ],
          const SizedBox(height: 12),
          if (items.isEmpty && !widget.data.breakdownAvailable)
            Text(
              context.tr('升级前的历史数据仅保留总量，新的消耗会逐步补全构成。'),
              style: textTheme.bodyMedium?.copyWith(color: tokens.textMuted),
            )
          else
            _DonutWithLegend(
              items: items,
              total: total,
              selectedIndex: validSelected,
              onToggleIndex: _toggleSelection,
              interactive: true,
            ),
        ],
      ),
    );
  }
}
