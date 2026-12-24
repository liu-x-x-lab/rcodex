import 'package:flutter/material.dart';

import '../routing/app_router.dart';
import '../l10n/app_text.dart';
import 'settings_scaffold.dart';
import 'app_floating_app_bar.dart';
import 'app_toast.dart';
import 'settings_ui.dart';

import '../features/providers/state/provider_draft_helpers.dart'
    show maxProviderModels, normalizeProviderModels;
export '../features/providers/state/provider_draft_helpers.dart'
    show maxProviderModels, normalizeProviderModels;

String? validateNewProviderModel(String value, List<String> models) {
  final model = value.trim();
  if (model.isEmpty) return AppText.current('请输入模型名称');
  if (model.length > 256 || RegExp(r'[\r\n,]').hasMatch(model)) {
    return AppText.current('请一次添加一个模型，名称最多 256 个字符');
  }
  if (models.contains(model)) return AppText.current('这个模型已在列表中');
  if (models.length >= maxProviderModels) {
    return AppText.current('最多支持 256 个模型');
  }
  return null;
}

/// 模型名单只有数组草稿这一份来源，列表操作不触发保存或上游请求。
class ProviderModelListEditor extends StatefulWidget {
  const ProviderModelListEditor({
    super.key,
    required this.models,
    required this.onChanged,
    this.defaultModel,
    this.onDefaultChanged,
    this.allowEmptyDefault = false,
    this.enabled = true,
    this.onEdit,
    this.refreshAction,
    this.beforeModels = const [],
  });

  final Widget? refreshAction;
  final List<Widget> beforeModels;
  final List<String> models;
  final ValueChanged<List<String>> onChanged;
  final String? defaultModel;
  final ValueChanged<String>? onDefaultChanged;
  final bool allowEmptyDefault;
  final bool enabled;
  final ValueChanged<String>? onEdit;

  @override
  State<ProviderModelListEditor> createState() =>
      _ProviderModelListEditorState();
}

class _ProviderModelListEditorState extends State<ProviderModelListEditor> {
  bool _expanded = false;
  String _query = '';

  Future<void> _add() async {
    final controller = TextEditingController();
    String? error;
    final model = await AppRouter.pushPage<String>(
      context,
      (context) => StatefulBuilder(
        builder: (context, setDialogState) {
          void submit() {
            final message = validateNewProviderModel(
              controller.text,
              widget.models,
            );
            if (message != null) {
              setDialogState(() => error = message);
            } else {
              Navigator.pop(context, controller.text.trim());
            }
          }

          return SettingsDraftGuard(
            changes: controller,
            dirty: () => controller.text.isNotEmpty,
            child: SettingsScaffold(
              appBar: AppFloatingAppBar(title: Text(AppText.current('添加模型'))),
              body: SingleChildScrollView(
                padding: const EdgeInsets.all(16),
                child: Column(
                  children: [
                    TextField(
                      key: const ValueKey('provider-model-add-field'),
                      controller: controller,
                      autofocus: true,
                      maxLength: 256,
                      maxLines: 1,
                      decoration: InputDecoration(
                        labelText: AppText.current('模型名称'),
                        errorText: error,
                      ),
                      onSubmitted: (_) => submit(),
                    ),
                    Wrap(
                      children: [
                        TextButton(
                          onPressed: () => Navigator.maybePop(context),
                          child: Text(AppText.current('取消')),
                        ),
                        FilledButton(
                          key: const ValueKey('provider-model-add-confirm'),
                          onPressed: submit,
                          child: Text(AppText.current('添加')),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ),
          );
        },
      ),
      onExited: controller.dispose,
    );
    if (!mounted || model == null || !widget.enabled) return;
    final message = validateNewProviderModel(model, widget.models);
    if (message != null) return;
    widget.onChanged([...widget.models, model]);
    if (!widget.allowEmptyDefault &&
        (widget.defaultModel?.trim().isEmpty ?? true)) {
      widget.onDefaultChanged?.call(model);
    }
  }

  Future<void> _remove(String model) async {
    if (widget.defaultModel?.trim() == model &&
        widget.onDefaultChanged != null) {
      AppToast.show(context, AppText.current('请先更改默认模型'));
      return;
    }
    widget.onChanged(widget.models.where((item) => item != model).toList());
  }

  @override
  Widget build(BuildContext context) {
    final models = normalizeProviderModels(widget.models);
    final count = models.length;
    final filtered = _query.isEmpty
        ? models
        : models.where((id) => id.toLowerCase().contains(_query));
    final visible = _expanded || _query.isNotEmpty
        ? filtered
        : filtered.take(6);
    final selectedDefault = widget.defaultModel?.trim() ?? '';
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        MediaQuery.withClampedTextScaling(
          maxScaleFactor: 1.15,
          child: Row(
            children: [
              Expanded(
                child: SettingsSectionLabel(
                  '${AppText.current('模型')} ($count)',
                ),
              ),
              ?widget.refreshAction,
              const SizedBox(width: 4),
              Flexible(
                child: TextButton.icon(
                  key: const ValueKey('provider-model-add'),
                  onPressed: widget.enabled && count < maxProviderModels
                      ? _add
                      : null,
                  style: TextButton.styleFrom(
                    minimumSize: const Size(44, 44),
                    padding: const EdgeInsets.symmetric(horizontal: 6),
                  ),
                  icon: const Icon(Icons.add_rounded, size: 16),
                  label: Text(AppText.current('添加')),
                ),
              ),
            ],
          ),
        ),
        SettingsPanel(
          children: [
            ...widget.beforeModels,
            SettingsFormBlock(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  if (widget.onDefaultChanged != null)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 12),
                      // 默认可能位于折叠区或暂时未被远端返回，始终明确展示已选值。
                      child: Text(
                        selectedDefault.isEmpty
                            ? AppText.current(
                                widget.allowEmptyDefault
                                    ? '默认模型：跟随 CLI 默认'
                                    : '尚未设置默认模型',
                              )
                            : '${AppText.current('默认模型')}: $selectedDefault',
                        maxLines: 3,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                  if (models.isEmpty)
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 14),
                      child: Text(AppText.current('暂无模型，添加模型或刷新模型列表')),
                    ),
                  if (widget.onEdit != null)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 8),
                      child: TextField(
                        key: const ValueKey('provider-model-search'),
                        enabled: widget.enabled,
                        decoration: InputDecoration(
                          labelText: AppText.current('搜索模型'),
                          prefixIcon: const Icon(Icons.search_rounded),
                        ),
                        onChanged: (value) =>
                            setState(() => _query = value.trim().toLowerCase()),
                      ),
                    ),
                  if (_query.isNotEmpty && filtered.isEmpty)
                    Text(AppText.current('没有匹配的模型')),
                  for (final model in visible)
                    Row(
                      children: [
                        Expanded(
                          child: Padding(
                            padding: const EdgeInsets.symmetric(vertical: 10),
                            child: Text(
                              model,
                              maxLines: 2,
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                        ),
                        if (model == selectedDefault)
                          Padding(
                            padding: const EdgeInsets.only(right: 6),
                            child: Text(AppText.current('默认')),
                          ),
                        if (model == selectedDefault &&
                            widget.allowEmptyDefault &&
                            widget.onDefaultChanged != null)
                          IconButton(
                            key: ValueKey(
                              'provider-model-clear-default-$model',
                            ),
                            tooltip: AppText.current('清除默认'),
                            onPressed: widget.enabled
                                ? () => widget.onDefaultChanged!('')
                                : null,
                            icon: const Icon(Icons.star_rounded),
                          ),
                        if (widget.onEdit != null)
                          IconButton(
                            key: ValueKey('provider-model-edit-$model'),
                            tooltip: '${AppText.current('编辑模型')}: $model',
                            onPressed: widget.enabled
                                ? () => widget.onEdit!(model)
                                : null,
                            icon: const Icon(Icons.tune_rounded),
                          ),
                        if (model != selectedDefault &&
                            widget.onDefaultChanged != null)
                          IconButton(
                            key: ValueKey('provider-model-default-$model'),
                            tooltip: '${AppText.current('设为默认')}: $model',
                            onPressed: widget.enabled
                                ? () => widget.onDefaultChanged!(model)
                                : null,
                            icon: const Icon(Icons.star_border_rounded),
                          ),
                        IconButton(
                          key: ValueKey('provider-model-remove-$model'),
                          tooltip: '${AppText.current('删除模型')}: $model',
                          onPressed: widget.enabled
                              ? () => _remove(model)
                              : null,
                          icon: const Icon(Icons.remove_circle_outline_rounded),
                        ),
                      ],
                    ),
                  if (count > 6 && _query.isEmpty)
                    TextButton(
                      key: const ValueKey('provider-model-expand'),
                      onPressed: () => setState(() => _expanded = !_expanded),
                      child: Text(
                        AppText.current(_expanded ? '收起' : '展开全部') +
                            (_expanded ? '' : ' ($count)'),
                      ),
                    ),
                ],
              ),
            ),
          ],
        ),
      ],
    );
  }
}
