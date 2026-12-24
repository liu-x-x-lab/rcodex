import '../../../di/app_scope.dart';
import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../../../l10n/app_text.dart';
import '../../../l10n/domains/usage_text.dart';
import '../../../models/runtime_model_catalog.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/provider_icon.dart';
import '../../../widgets/session_runtime_control_panel.dart';
import '../../../widgets/session_runtime_panel_surface.dart';
import '../../../widgets/session_runtime_reasoning_slider.dart';

part 'session_runtime_panel_options.dart';

/// 单层一体化模型与推理等级选择面板（对齐 Console 新版设计：品牌小图标 + 模型单列 + 蓝紫星光右飘滑轨 + Fast 胶囊）。
class SessionRuntimeUnifiedPanel extends StatefulWidget {
  const SessionRuntimeUnifiedPanel({
    super.key,
    required this.models,
    required this.selectedModel,
    required this.modelLabel,
    required this.reasoningEffort,
    required this.reasoningOptions,
    required this.supportsModel,
    required this.supportsFast,
    required this.fastEnabled,
    required this.enabled,
    required this.onModelSelected,
    required this.onReasoningChanged,
    required this.onFastChanged,
    this.onReasoningReselected,
    this.providerHint,
    this.providerLabel,
    this.maxHeight = 440,
    this.showSurface = true,
    this.onRefresh,
    this.refreshing = false,
  });

  static const List<Color> standardGradient = [
    Color(0xFF4B61E8),
    Color(0xFF7D5CF6),
    Color(0xFFB56DF5),
  ];

  static const List<Color> ultraGradient = [
    Color(0xFF5B45E0),
    Color(0xFF9333EA),
    Color(0xFFD946EF),
  ];

  final List<RuntimeModelOptionModel> models;
  final String? selectedModel;
  final String modelLabel;
  final String? reasoningEffort;
  final List<SessionRuntimeReasoningOption> reasoningOptions;
  final bool supportsModel;
  final bool supportsFast;
  final bool fastEnabled;
  final bool enabled;
  final ValueChanged<RuntimeModelOptionModel> onModelSelected;
  final ValueChanged<String?> onReasoningChanged;
  final ValueChanged<bool> onFastChanged;
  final VoidCallback? onReasoningReselected;
  final String? providerHint;
  final String? providerLabel;
  final double maxHeight;
  final bool showSurface;
  final VoidCallback? onRefresh;
  final bool refreshing;

  @override
  State<SessionRuntimeUnifiedPanel> createState() =>
      _SessionRuntimeUnifiedPanelState();
}

class _SessionRuntimeUnifiedPanelState
    extends State<SessionRuntimeUnifiedPanel> {
  static const _searchThreshold = 12;
  static const _rowGap = 2.0;
  final _searchController = TextEditingController();
  final _scrollController = ScrollController();
  String _query = '';
  bool _positionedSelection = false;

  late String? _reasoningEffort = _normalizedEffort(widget.reasoningEffort);
  late bool _fastEnabled = widget.supportsFast && widget.fastEnabled;
  int? _previewReasoningIndex;

  @override
  void dispose() {
    _searchController.dispose();
    _scrollController.dispose();
    super.dispose();
  }

  @override
  void didUpdateWidget(covariant SessionRuntimeUnifiedPanel oldWidget) {
    super.didUpdateWidget(oldWidget);
    final becameEnabled = !oldWidget.enabled && widget.enabled;
    final optionsChanged = !_sameReasoningOptions(
      oldWidget.reasoningOptions,
      widget.reasoningOptions,
    );
    if (oldWidget.reasoningEffort != widget.reasoningEffort ||
        oldWidget.selectedModel != widget.selectedModel ||
        optionsChanged ||
        becameEnabled) {
      _reasoningEffort = _normalizedEffort(widget.reasoningEffort);
      _previewReasoningIndex = null;
    }
    if (oldWidget.fastEnabled != widget.fastEnabled ||
        oldWidget.supportsFast != widget.supportsFast ||
        becameEnabled) {
      _fastEnabled = widget.supportsFast && widget.fastEnabled;
    }
  }

  void _setQuery(String value) {
    final next = value.trim().toLowerCase();
    if (_query == next) return;
    setState(() => _query = next);
    if (_scrollController.hasClients) _scrollController.jumpTo(0);
  }

  void _selectReasoning(String? effort) {
    if (!widget.enabled) return;
    final changed = effort != _reasoningEffort;
    setState(() {
      _previewReasoningIndex = null;
      _reasoningEffort = effort;
    });
    if (!changed) {
      widget.onReasoningReselected?.call();
      return;
    }
    widget.onReasoningChanged(effort);
  }

  void _previewReasoning(int? index) {
    if (!widget.enabled || index == _previewReasoningIndex) return;
    setState(() => _previewReasoningIndex = index);
  }

  void _toggleFast() {
    if (!widget.enabled || !widget.supportsFast) return;
    final next = !_fastEnabled;
    setState(() => _fastEnabled = next);
    widget.onFastChanged(next);
  }

  void _positionSelection(int selectedIndex, double itemExtent) {
    if (_positionedSelection || selectedIndex <= 0) return;
    _positionedSelection = true;
    AppScope.read(context).binding.addPostFrameCallback((_) {
      if (mounted && _scrollController.hasClients && _query.isEmpty) {
        final target = (selectedIndex * itemExtent).clamp(
          0.0,
          _scrollController.position.maxScrollExtent,
        );
        _scrollController.jumpTo(target);
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final textScaler = MediaQuery.textScalerOf(context);
    final bodyStyle = Theme.of(context).textTheme.bodyMedium!;
    final showModels = widget.supportsModel;
    final hasReasoning = widget.reasoningOptions.isNotEmpty;
    final showFooter = hasReasoning || widget.supportsFast;

    final activeEffortValue = _selectedOption?.value ?? _reasoningEffort;
    final showSearch = showModels && widget.models.length > _searchThreshold;
    final filteredModels = !showModels
        ? const <RuntimeModelOptionModel>[]
        : _query.isEmpty
        ? widget.models
        : widget.models
              .where((model) {
                return model.id.toLowerCase().contains(_query) ||
                    model.label.toLowerCase().contains(_query);
              })
              .toList(growable: false);

    final rowHeight = math.max(
      38.0,
      textScaler.scale(Theme.of(context).textTheme.bodySmall?.fontSize ?? 13) *
              1.35 +
          18,
    );
    final itemExtent = rowHeight + _rowGap;
    final selectedIdx = widget.selectedModel == null
        ? 0
        : filteredModels.indexWhere((m) => m.id == widget.selectedModel);
    if (showModels && filteredModels.isNotEmpty) {
      _positionSelection(selectedIdx, itemExtent);
    }

    final headerHeight = 28.0;
    final searchHeight = showSearch ? (rowHeight + 8) : 0.0;
    final footerEstHeight = !showFooter ? 0.0 : (hasReasoning ? 84.0 : 40.0);
    final rawListHeight = !showModels
        ? 0.0
        : (filteredModels.isEmpty
              ? rowHeight + 8
              : filteredModels.length * itemExtent);
    final maxAllowedListHeight = math.max(
      showModels ? rowHeight + 8 : 0.0,
      widget.maxHeight - 22 - headerHeight - searchHeight - footerEstHeight,
    );
    final clampedListHeight = math.min(rawListHeight, maxAllowedListHeight);

    final headerTitle = showModels
        ? (widget.providerLabel?.trim().isNotEmpty == true
              ? widget.providerLabel!.trim()
              : context.tr('选择模型'))
        : widget.modelLabel;

    return SizedBox(
      key: const ValueKey('session-runtime-control-panel'),
      width: double.infinity,
      child: SessionRuntimePanelSurface(
        decorate: widget.showSurface,
        // 外框圆角 24dp 搭配 12dp 四周安全留白与 12dp 行圆角，保持同心圆角与内部呼吸距离。
        contentPadding: const EdgeInsets.fromLTRB(12, 10, 12, 12),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            // 紧凑顶栏：左侧 Provider / 模型标题，右侧手动刷新按钮
            SizedBox(
              height: headerHeight,
              child: Row(
                children: [
                  const SizedBox(width: 6),
                  Expanded(
                    child: Text(
                      headerTitle,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.labelSmall?.copyWith(
                        color: tokens.textMuted,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                  if (widget.onRefresh != null)
                    SizedBox(
                      width: 28,
                      height: 28,
                      child: IconButton(
                        key: const ValueKey('session-runtime-refresh-button'),
                        tooltip: context.tr('刷新模型列表'),
                        onPressed: widget.enabled && !widget.refreshing
                            ? widget.onRefresh
                            : null,
                        padding: EdgeInsets.zero,
                        iconSize: 15,
                        icon: widget.refreshing
                            ? SizedBox.square(
                                dimension: 13,
                                child: CircularProgressIndicator(
                                  strokeWidth: 1.8,
                                  color: tokens.textSecondary,
                                ),
                              )
                            : Icon(
                                Icons.refresh_rounded,
                                size: 15,
                                color: widget.enabled
                                    ? tokens.textSecondary
                                    : tokens.textMuted,
                              ),
                      ),
                    ),
                ],
              ),
            ),
            if (showSearch) ...[
              const SizedBox(height: 4),
              SizedBox(
                height: rowHeight,
                child: TextField(
                  key: const ValueKey('session-runtime-model-search'),
                  controller: _searchController,
                  enabled: widget.enabled,
                  onChanged: _setQuery,
                  textInputAction: TextInputAction.search,
                  maxLines: 1,
                  style: bodyStyle,
                  decoration: InputDecoration(
                    hintText: context.tr('搜索模型'),
                    filled: true,
                    fillColor: tokens.surfaceRaised,
                    isDense: true,
                    border: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(12),
                      borderSide: BorderSide.none,
                    ),
                    prefixIcon: const Icon(Icons.search_rounded, size: 18),
                    suffixIcon: _query.isEmpty
                        ? null
                        : IconButton(
                            tooltip: context.tr('清空搜索'),
                            onPressed: widget.enabled
                                ? () {
                                    _searchController.clear();
                                    _setQuery('');
                                  }
                                : null,
                            icon: const Icon(Icons.close_rounded, size: 18),
                          ),
                    contentPadding: const EdgeInsets.symmetric(
                      horizontal: 12,
                      vertical: 8,
                    ),
                  ),
                ),
              ),
              const SizedBox(height: 6),
            ],
            if (showModels)
              SizedBox(
                key: const ValueKey('session-runtime-model-panel'),
                height: clampedListHeight,
                child: filteredModels.isEmpty
                    ? Center(
                        child: Text(
                          context.tr('没有匹配的模型'),
                          textAlign: TextAlign.center,
                          style: bodyStyle.copyWith(
                            color: tokens.textSecondary,
                          ),
                        ),
                      )
                    : ListView.builder(
                        key: const ValueKey('session-runtime-model-list'),
                        controller: _scrollController,
                        primary: false,
                        padding: EdgeInsets.zero,
                        itemExtent: itemExtent,
                        itemCount: filteredModels.length,
                        itemBuilder: (context, index) {
                          final model = filteredModels[index];
                          final selected = model.id == widget.selectedModel;
                          final label = model.label.trim().isEmpty
                              ? model.id
                              : model.label;
                          final brandKey = ProviderIcon.resolveProviderKey(
                            provider: widget.providerHint ?? model.source,
                            modelLabel: '${model.id} $label',
                          );
                          final modelSupportsReasoning =
                              model.supportedReasoningEfforts.isNotEmpty;
                          final rowEffort = selected
                              ? (activeEffortValue ??
                                    model.defaultReasoningEffort)
                              : model.defaultReasoningEffort;
                          final effortBadge =
                              modelSupportsReasoning &&
                                  (rowEffort?.trim().isNotEmpty ?? false)
                              ? UsageText.reasoningEffortToken(rowEffort)
                              : null;
                          final modelSupportsFast = model.supportedServiceTiers
                              .contains('fast');
                          return Padding(
                            padding: const EdgeInsets.only(bottom: _rowGap),
                            child: _UnifiedModelRow(
                              label: label,
                              brandKey: brandKey,
                              effortBadge: effortBadge,
                              isUltra:
                                  selected &&
                                  rowEffort?.toLowerCase() == 'ultra',
                              supportsFast:
                                  widget.supportsFast && modelSupportsFast,
                              fastActive: selected && _fastEnabled,
                              selected: selected,
                              enabled: widget.enabled,
                              onTap: () => widget.onModelSelected(model),
                            ),
                          );
                        },
                      ),
              ),
            if (showFooter)
              ..._footer(context, showModels, hasReasoning, isDark),
          ],
        ),
      ),
    );
  }
}
