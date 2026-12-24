import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/runtime_model_catalog.dart';
import '../models/session_provider_model_selection.dart';
import '../theme/app_theme_tokens.dart';
import 'session_runtime_config_sheet.dart';
import 'session_runtime_control_panel.dart';
import 'session_runtime_panel_surface.dart';
import 'session_runtime_reasoning_slider.dart';
import 'session_selection_label.dart';

export '../models/session_provider_model_selection.dart';

String sessionModelProviderKey(RuntimeModelProviderModel provider) =>
    provider.providerConfigId ?? provider.provider;

/// 新建和已有会话共用分组列表；调用方决定可选 Provider，组件不迁移会话。
class SessionProviderModelPicker extends StatefulWidget {
  const SessionProviderModelPicker({
    super.key,
    required this.providers,
    required this.onSelected,
    this.selectedProviderConfigId,
    this.selectedModel,
    this.enabled = true,
    this.selectReasoning = true,
    this.editInline = false,
    this.maxHeight = 420,
    this.onCancel,
  });

  final List<RuntimeModelProviderModel> providers;
  final String? selectedProviderConfigId;
  final String? selectedModel;
  final bool enabled;
  final bool selectReasoning;
  // 内联编辑时由外层统一管理即时保存，点选不启动延迟提交。
  final bool editInline;
  final double maxHeight;
  final VoidCallback? onCancel;
  final ValueChanged<SessionProviderModelSelection> onSelected;

  @override
  State<SessionProviderModelPicker> createState() =>
      _SessionProviderModelPickerState();
}

class _SessionProviderModelPickerState
    extends State<SessionProviderModelPicker> {
  final _search = TextEditingController();
  final _scroll = ScrollController();
  final _expanded = <String>{};
  String _query = '';
  SessionProviderModelSelection? _pending;
  String? _previewReasoningEffort;
  SessionProviderModelSelection? _previewSelection;
  Timer? _selectionTimer;

  @override
  void initState() {
    super.initState();
    if (widget.editInline && widget.selectedProviderConfigId != null) {
      _expanded.add(widget.selectedProviderConfigId!);
    }
  }

  @override
  void didUpdateWidget(covariant SessionProviderModelPicker oldWidget) {
    super.didUpdateWidget(oldWidget);
    // 目录或外部选择变化后，旧面板的待提交结果不再有效；纯布局重建不取消。
    if (!listEquals(oldWidget.providers, widget.providers) ||
        oldWidget.selectedProviderConfigId != widget.selectedProviderConfigId ||
        oldWidget.selectedModel != widget.selectedModel ||
        oldWidget.enabled != widget.enabled ||
        oldWidget.selectReasoning != widget.selectReasoning) {
      _cancelSelection();
      _pending = null;
      _previewReasoningEffort = null;
    }
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    // 底部弹层退出动画期间仍 mounted，不能等 dispose 才阻止迟到回调。
    if (ModalRoute.of(context)?.isCurrent == false) _cancelSelection();
  }

  void _cancelSelection() {
    _selectionTimer?.cancel();
    _selectionTimer = null;
    _previewSelection = null;
  }

  void _scheduleSelection(SessionProviderModelSelection selection) {
    _cancelSelection();
    setState(() {
      _previewSelection = selection;
      _previewReasoningEffort = selection.reasoningEffort;
    });
    // 最终选择停留 600ms；连续点选只保留一个计时器，提交最后一次选择。
    _selectionTimer = Timer(const Duration(milliseconds: 600), () {
      _selectionTimer = null;
      if (!mounted ||
          !widget.enabled ||
          ModalRoute.of(context)?.isCurrent == false) {
        return;
      }
      widget.onSelected(selection);
    });
  }

  void _goBack() {
    _cancelSelection();
    if (_pending != null) {
      setState(() {
        _pending = null;
        _previewReasoningEffort = null;
      });
    } else {
      setState(() => _previewReasoningEffort = null);
      widget.onCancel?.call();
    }
  }

  @override
  void dispose() {
    _cancelSelection();
    _search.dispose();
    _scroll.dispose();
    super.dispose();
  }

  void _chooseModel(
    RuntimeModelProviderModel provider,
    RuntimeModelOptionModel model,
  ) {
    if (!widget.enabled) return;
    _cancelSelection();
    final selection = SessionProviderModelSelection(
      provider: provider,
      model: model,
    );
    if (widget.editInline) {
      FocusScope.of(context).unfocus();
      widget.onSelected(selection);
      return;
    }
    if (widget.selectReasoning &&
        provider.capabilities.runtimeConfig.reasoningEffort &&
        reasoningEffortsForModel(model).isNotEmpty) {
      FocusScope.of(context).unfocus();
      setState(() {
        _pending = selection;
        _previewReasoningEffort = null;
      });
    } else {
      _scheduleSelection(selection);
    }
  }

  List<_ModelPickerRow> _rows(List<RuntimeModelProviderModel> providers) {
    final result = <_ModelPickerRow>[];
    final terms = _query.split(RegExp(r'\s+')).where((term) => term.isNotEmpty);
    for (final provider in providers) {
      final key = sessionModelProviderKey(provider);
      final searching = _query.isNotEmpty;
      final expanded =
          searching || providers.length == 1 || _expanded.contains(key);
      // 目录已有 65 x 256 的解析上限；折叠时不遍历型号，展开和搜索不发额外请求。
      // CLI 目录暂不可用时仍可选用其默认模型，不伪造具体型号。
      final sourceModels =
          provider.models.isEmpty &&
              provider.defaultModelSource == 'runtime-default'
          ? [
              RuntimeModelOptionModel(
                id: '',
                label: context.tr('由 Provider 决定'),
                source: 'config',
              ),
            ]
          : provider.models;
      final models = !expanded
          ? const <RuntimeModelOptionModel>[]
          : sourceModels
                .where((model) {
                  final text =
                      '${provider.label} $key ${model.id} ${model.label}'
                          .toLowerCase();
                  return terms.every(text.contains);
                })
                .toList(growable: false);
      if (searching && models.isEmpty) continue;
      result.add(_ModelPickerRow(provider, expanded: expanded));
      if (expanded) {
        for (final model in models) {
          result.add(_ModelPickerRow(provider, model: model));
        }
      }
    }
    return result;
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final providers = widget.providers
        .where((item) => item.enabled)
        .toList(growable: false);
    final pending = _pending;
    final rows = pending == null ? _rows(providers) : const <_ModelPickerRow>[];
    final efforts = reasoningEffortsForModel(pending?.model);
    final showSearch =
        pending == null &&
        (providers.length > 4 ||
            providers.fold<int>(
                  0,
                  (count, item) => count + item.models.length,
                ) >=
                12);
    return SizedBox(
      key: const ValueKey('session-provider-model-picker'),
      height: widget.maxHeight,
      child: SessionRuntimePanelSurface(
        decorate: !widget.editInline,
        child: Material(
          type: MaterialType.transparency,
          child: SessionSelectionTransition(
            stage: pending == null ? 'models' : 'reasoning',
            child: Column(
              children: [
                Row(
                  children: [
                    if (pending != null || widget.onCancel != null)
                      IconButton(
                        key: const ValueKey('session-model-picker-back'),
                        tooltip: context.tr('返回'),
                        onPressed: _goBack,
                        icon: const Icon(Icons.arrow_back_rounded),
                      ),
                    Expanded(
                      child: Padding(
                        padding: const EdgeInsets.symmetric(
                          vertical: 12,
                          horizontal: 8,
                        ),
                        child: Text(
                          context.tr(pending == null ? '选择模型' : '选择推理强度'),
                          style: Theme.of(context).textTheme.titleSmall,
                        ),
                      ),
                    ),
                  ],
                ),
                if (showSearch)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: TextField(
                      key: const ValueKey('session-model-picker-search'),
                      controller: _search,
                      decoration: InputDecoration(
                        hintText: context.tr('搜索 Provider 或模型'),
                        prefixIcon: const Icon(Icons.search_rounded),
                        isDense: true,
                      ),
                      onChanged: (value) {
                        _cancelSelection();
                        setState(() => _query = value.trim().toLowerCase());
                        if (_scroll.hasClients) _scroll.jumpTo(0);
                      },
                    ),
                  ),
                if (pending != null)
                  Padding(
                    padding: const EdgeInsets.fromLTRB(8, 0, 8, 8),
                    child: Align(
                      alignment: AlignmentDirectional.centerStart,
                      child: Text(
                        '${pending.provider.label} / ${pending.model.label}',
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: Theme.of(context).textTheme.bodySmall?.copyWith(
                          color: tokens.textSecondary,
                        ),
                      ),
                    ),
                  ),
                Expanded(
                  child: pending != null
                      // 窄屏、大字号及键盘压缩高度时，推理档位仍可滚动触达。
                      ? SingleChildScrollView(
                          key: const ValueKey('session-model-picker-reasoning'),
                          padding: const EdgeInsets.fromLTRB(8, 0, 8, 8),
                          child: Column(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              AnimatedDefaultTextStyle(
                                duration: sessionSelectionMotionDuration(
                                  context,
                                ),
                                style: Theme.of(context).textTheme.titleSmall!
                                    .copyWith(
                                      color: _previewReasoningEffort == 'ultra'
                                          ? SessionRuntimeControlPanel
                                                .ultraAccent
                                          : SessionRuntimeControlPanel
                                                .standardAccent,
                                      fontWeight: FontWeight.w800,
                                    ),
                                child: Text(
                                  _previewReasoningEffort == null
                                      ? context.tr('选择推理强度')
                                      : reasoningEffortLabelForModel(
                                          pending.model,
                                          _previewReasoningEffort,
                                        ),
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                ),
                              ),
                              const SizedBox(height: 4),
                              SessionRuntimeReasoningSlider(
                                options: [
                                  for (final effort in efforts)
                                    SessionRuntimeReasoningOption(
                                      value: effort,
                                      label: reasoningEffortLabelForModel(
                                        pending.model,
                                        effort,
                                      ),
                                    ),
                                ],
                                selectedEffort: _previewReasoningEffort,
                                activeColor: _previewReasoningEffort == 'ultra'
                                    ? SessionRuntimeControlPanel.ultraAccent
                                    : SessionRuntimeControlPanel.standardAccent,
                                fastEnabled: false,
                                enabled: widget.enabled,
                                onPreviewIndex: (index) {
                                  if (!mounted || !widget.enabled) return;
                                  // 开始拖动即撤销上一档待提交值，松手后重新计时。
                                  _cancelSelection();
                                  setState(() {
                                    _previewReasoningEffort = index == null
                                        ? null
                                        : efforts[index];
                                  });
                                },
                                onChanged: (effort) {
                                  if (!widget.enabled || effort == null) return;
                                  _scheduleSelection(
                                    SessionProviderModelSelection(
                                      provider: pending.provider,
                                      model: pending.model,
                                      reasoningEffort: effort,
                                    ),
                                  );
                                },
                              ),
                            ],
                          ),
                        )
                      : rows.isEmpty
                      ? Center(child: Text(context.tr('没有匹配的模型')))
                      : ListView.builder(
                          key: const ValueKey('session-model-picker-models'),
                          controller: _scroll,
                          itemCount: rows.length,
                          itemBuilder: (context, index) {
                            final row = rows[index];
                            final key = sessionModelProviderKey(row.provider);
                            final model = row.model;
                            if (model == null) {
                              return ListTile(
                                key: ValueKey(
                                  'session-model-picker-provider-$key',
                                ),
                                title: Text(row.provider.label),
                                subtitle:
                                    row.expanded &&
                                        row.provider.models.isEmpty &&
                                        row.provider.defaultModelSource !=
                                            'runtime-default'
                                    ? Text(context.tr('没有可用的模型'))
                                    : null,
                                trailing: Row(
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    Text(
                                      '${row.provider.models.length}',
                                      style: Theme.of(
                                        context,
                                      ).textTheme.bodySmall,
                                    ),
                                    if (providers.length > 1)
                                      Icon(
                                        row.expanded
                                            ? Icons.expand_more
                                            : Icons.chevron_right,
                                      ),
                                  ],
                                ),
                                onTap:
                                    !widget.enabled ||
                                        providers.length == 1 ||
                                        _query.isNotEmpty
                                    ? null
                                    : () {
                                        _cancelSelection();
                                        setState(() {
                                          if (!_expanded.remove(key)) {
                                            _expanded.add(key);
                                          }
                                        });
                                      },
                              );
                            }
                            final preview = _previewSelection;
                            final selected = preview != null
                                ? key ==
                                          sessionModelProviderKey(
                                            preview.provider,
                                          ) &&
                                      model.id == preview.model.id
                                : key == widget.selectedProviderConfigId &&
                                      model.id == widget.selectedModel;
                            return Material(
                              animationDuration: sessionSelectionMotionDuration(
                                context,
                              ),
                              color: tokens.accent.withValues(
                                alpha: selected ? 0.08 : 0,
                              ),
                              borderRadius: BorderRadius.circular(8),
                              child: ListTile(
                                key: ValueKey((
                                  'session-model-picker-model',
                                  key,
                                  model.id,
                                )),
                                selected: selected,
                                title: SessionSelectionLabel(
                                  label: model.label,
                                  selected: selected,
                                ),
                                onTap: !widget.enabled
                                    ? null
                                    : () => _chooseModel(row.provider, model),
                              ),
                            );
                          },
                        ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _ModelPickerRow {
  const _ModelPickerRow(this.provider, {this.model, this.expanded = false});
  final RuntimeModelProviderModel provider;
  final RuntimeModelOptionModel? model;
  final bool expanded;
}
