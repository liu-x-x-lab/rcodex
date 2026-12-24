import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../di/app_scope.dart';
import '../l10n/app_text.dart';
import '../models/runtime_model_catalog.dart';
import '../theme/app_theme_tokens.dart';
import 'session_runtime_control_panel.dart';
import 'session_runtime_panel_surface.dart';
import 'session_selection_label.dart';

/// 与思考强度面板同宽的模型列表，目录和提交仍由快捷选择器管理。
class SessionRuntimeModelPanel extends StatefulWidget {
  const SessionRuntimeModelPanel({
    super.key,
    required this.models,
    required this.selectedModel,
    required this.enabled,
    required this.onBack,
    required this.onSelected,
    this.providerLabel,
    this.maxHeight = 360,
    this.showSurface = true,
    this.onRefresh,
    this.refreshing = false,
  });

  final List<RuntimeModelOptionModel> models;
  final String? selectedModel;
  final bool enabled;
  final VoidCallback onBack;
  final ValueChanged<RuntimeModelOptionModel> onSelected;
  final double maxHeight;
  final String? providerLabel;
  final bool showSurface;
  final VoidCallback? onRefresh;
  final bool refreshing;

  @override
  State<SessionRuntimeModelPanel> createState() =>
      _SessionRuntimeModelPanelState();
}

class _SessionRuntimeModelPanelState extends State<SessionRuntimeModelPanel> {
  static const _rowGap = 8.0;
  static const _headerHeight = 52.0;
  static const _searchThreshold = 12;
  final _searchController = TextEditingController();
  final _scrollController = ScrollController();
  String _query = '';
  bool _positionedSelection = false;

  @override
  void dispose() {
    _searchController.dispose();
    _scrollController.dispose();
    super.dispose();
  }

  void _setQuery(String value) {
    final query = value.trim().toLowerCase();
    if (_query == query) return;
    setState(() => _query = query);
    if (_scrollController.hasClients) _scrollController.jumpTo(0);
  }

  void _positionSelection(List<double> rowExtents) {
    if (_positionedSelection) return;
    _positionedSelection = true;
    final selected = widget.selectedModel?.trim();
    final index = selected == null
        ? 0
        : math.max(
            0,
            widget.models.indexWhere((model) => model.id == selected),
          );
    // 只在首次打开时定位当前模型，避免每次输入关键词或刷新都抢走滚动位置。
    AppScope.read(context).binding.addPostFrameCallback((_) {
      if (mounted && _scrollController.hasClients && _query.isEmpty) {
        _scrollController.jumpTo(
          rowExtents
              .take(index)
              .fold<double>(0, (sum, h) => sum + h)
              .clamp(0.0, _scrollController.position.maxScrollExtent),
        );
      }
    });
  }

  @override
  Widget build(BuildContext context) => LayoutBuilder(builder: _buildPanel);

  Widget _buildPanel(BuildContext context, BoxConstraints constraints) {
    final tokens = context.appThemeTokens;
    final textStyle = Theme.of(context).textTheme.bodyMedium!;
    final rowHeight = math.max(
      48.0,
      MediaQuery.textScalerOf(context).scale(textStyle.fontSize!) * 1.4 + 20,
    );
    final showSearch = widget.models.length > _searchThreshold;
    final searchHeight = rowHeight;
    // Gateway 目录最多 256 项；搜索只在已加载目录中筛选，不发请求。
    final models = _query.isEmpty
        ? widget.models
        : widget.models
              .where((model) {
                return model.id.toLowerCase().contains(_query) ||
                    model.label.toLowerCase().contains(_query);
              })
              .toList(growable: false);
    // 最多 256 项，按实际宽度测量换行高度；保留懒建和当前项精确定位。
    // 只在面板构建/搜索/字号或宽度变化时测量，不增加请求或轮询。
    final labels = models
        .map((model) => model.label.trim().isEmpty ? model.id : model.label)
        .toList(growable: false);
    final labelStyle = textStyle.copyWith(fontWeight: FontWeight.w500);
    final painter = TextPainter(
      textDirection: Directionality.of(context),
      textScaler: MediaQuery.textScalerOf(context),
      locale: Localizations.maybeLocaleOf(context),
    );
    final labelWidth = math.max(
      1.0,
      constraints.maxWidth - SessionRuntimePanelSurface.padding.horizontal - 32,
    );
    final rowExtents = labels
        .map((label) {
          painter.text = TextSpan(text: label, style: labelStyle);
          painter.layout(maxWidth: labelWidth);
          return math.max(
                rowHeight,
                painter.height.ceilToDouble() +
                    SessionSelectionLabel.verticalPadding,
              ) +
              _rowGap;
        })
        .toList(growable: false);
    painter.dispose();
    final itemCount = models.length;
    final chromeHeight =
        SessionRuntimePanelSurface.padding.vertical +
        _headerHeight +
        (widget.providerLabel == null ? 0 : 32) +
        4 +
        (showSearch ? searchHeight + _rowGap : 0);
    final listHeight = itemCount == 0
        ? rowHeight
        : rowExtents.fold<double>(0, (sum, height) => sum + height);
    final panelHeight = math.max(
      chromeHeight,
      math.min(widget.maxHeight, chromeHeight + listHeight),
    );
    _positionSelection(rowExtents);

    return SizedBox(
      key: const ValueKey('session-runtime-model-panel'),
      height: panelHeight,
      child: SessionRuntimePanelSurface(
        decorate: widget.showSurface,
        child: Column(
          children: [
            SizedBox(
              height: _headerHeight,
              child: Stack(
                fit: StackFit.expand,
                children: [
                  Center(
                    child: Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 48),
                      child: Text(
                        context.tr('选择模型'),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: Theme.of(context).textTheme.titleSmall?.copyWith(
                          color: SessionRuntimeControlPanel.standardAccent,
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                    ),
                  ),
                  Align(
                    alignment: AlignmentDirectional.centerStart,
                    child: IconButton(
                      key: const ValueKey('session-runtime-model-menu-back'),
                      tooltip: context.tr('返回'),
                      onPressed: widget.onBack,
                      icon: Icon(
                        Icons.arrow_back_rounded,
                        color: tokens.textSecondary,
                      ),
                      style: IconButton.styleFrom(
                        minimumSize: const Size(48, 48),
                      ),
                    ),
                  ),
                  Align(
                    alignment: AlignmentDirectional.centerEnd,
                    child: IconButton(
                      key: const ValueKey('session-runtime-refresh-button'),
                      tooltip: context.tr('刷新模型列表'),
                      onPressed: widget.enabled && !widget.refreshing
                          ? widget.onRefresh
                          : null,
                      style: IconButton.styleFrom(
                        minimumSize: const Size(44, 44),
                      ),
                      icon: widget.refreshing
                          ? SizedBox.square(
                              dimension: 16,
                              child: CircularProgressIndicator(
                                strokeWidth: 2,
                                color: tokens.textSecondary,
                              ),
                            )
                          : Icon(
                              Icons.refresh_rounded,
                              size: 19,
                              color: widget.enabled
                                  ? tokens.textSecondary
                                  : tokens.textMuted,
                            ),
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 4),
            if (widget.providerLabel != null)
              SizedBox(
                height: 32,
                child: Align(
                  alignment: AlignmentDirectional.centerStart,
                  child: Text(
                    widget.providerLabel!,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(context).textTheme.bodySmall?.copyWith(
                      color: tokens.textSecondary,
                    ),
                  ),
                ),
              ),
            if (showSearch) ...[
              SizedBox(
                height: searchHeight,
                child: TextField(
                  key: const ValueKey('session-runtime-model-search'),
                  controller: _searchController,
                  enabled: widget.enabled,
                  onChanged: _setQuery,
                  textInputAction: TextInputAction.search,
                  maxLines: 1,
                  style: textStyle,
                  decoration: InputDecoration(
                    hintText: context.tr('搜索模型'),
                    filled: true,
                    fillColor: tokens.surfaceRaised,
                    border: const OutlineInputBorder(
                      borderRadius: BorderRadius.all(Radius.circular(24)),
                      borderSide: BorderSide.none,
                    ),
                    focusedBorder: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(24),
                      borderSide: BorderSide(
                        color: SessionRuntimeControlPanel.standardAccent
                            .withValues(alpha: 0.45),
                      ),
                    ),
                    prefixIcon: const Icon(Icons.search_rounded, size: 20),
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
                            icon: const Icon(Icons.close_rounded, size: 20),
                          ),
                    contentPadding: const EdgeInsets.symmetric(
                      horizontal: 16,
                      vertical: 10,
                    ),
                  ),
                ),
              ),
              const SizedBox(height: _rowGap),
            ],
            Expanded(
              child: itemCount == 0
                  ? Center(
                      child: Text(
                        context.tr('没有匹配的模型'),
                        textAlign: TextAlign.center,
                        style: textStyle.copyWith(color: tokens.textSecondary),
                      ),
                    )
                  : ListView.builder(
                      key: const ValueKey('session-runtime-model-list'),
                      controller: _scrollController,
                      primary: false,
                      padding: EdgeInsets.zero,
                      itemExtentBuilder: (index, _) => rowExtents[index],
                      itemCount: itemCount,
                      itemBuilder: (context, index) {
                        final model = models[index];
                        final label = labels[index];
                        final selected = model.id == widget.selectedModel;
                        return Padding(
                          padding: const EdgeInsets.only(bottom: _rowGap),
                          child: _ModelOption(
                            label: label,
                            selected: selected,
                            enabled: widget.enabled,
                            onTap: () => widget.onSelected(model),
                          ),
                        );
                      },
                    ),
            ),
          ],
        ),
      ),
    );
  }
}

class _ModelOption extends StatelessWidget {
  const _ModelOption({
    required this.label,
    required this.selected,
    required this.enabled,
    required this.onTap,
  });

  final String label;
  final bool selected;
  final bool enabled;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final dark = Theme.of(context).brightness == Brightness.dark;
    const accent = SessionRuntimeControlPanel.standardAccent;
    final selectedText = dark
        ? Color.lerp(accent, Colors.white, 0.45)!
        : accent;
    return Semantics(
      button: true,
      selected: selected,
      enabled: enabled,
      child: Material(
        color: selected
            ? Color.alphaBlend(
                accent.withValues(alpha: dark ? 0.18 : 0.08),
                tokens.surface,
              )
            : tokens.surfaceRaised,
        borderRadius: BorderRadius.circular(8),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: enabled ? onTap : null,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16),
            child: SessionSelectionLabel(
              label: label,
              selected: selected,
              style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                color: selected ? selectedText : tokens.textPrimary,
                fontWeight: FontWeight.w500,
              ),
            ),
          ),
        ),
      ),
    );
  }
}
