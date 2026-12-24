import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/pi_model_metadata.dart';
import 'dart:convert';
import 'settings_ui.dart';
import 'app_floating_app_bar.dart';
import 'settings_scaffold.dart';
import 'pi_model_catalog_panel.dart';
import 'pi_model_settings.dart';

/// 单模型草稿仅在“应用”后交还父表单；取消不会污染 Provider。
class PiModelEditDialog extends StatefulWidget {
  const PiModelEditDialog({
    super.key,
    required this.id,
    this.definition = const {},
    this.onTest,
    this.onLookup,
  });
  final String id;
  final Map<String, dynamic> definition;
  final Future<String> Function(Map<String, dynamic>)? onTest;
  final Future<PiModelMetadata> Function()? onLookup;

  @override
  State<PiModelEditDialog> createState() => _PiModelEditDialogState();
}

class _PiModelEditDialogState extends State<PiModelEditDialog> {
  late final String _initial;
  String _snapshot() => jsonEncode([
    _api,
    _reasoning,
    _images,
    _compat,
    for (final field in _fields.values) field.text,
  ]);
  final _form = GlobalKey<FormState>();
  final _fields = <String, TextEditingController>{};
  String _api = '';
  String _reasoning = '';
  String _images = '';
  Map<String, dynamic> _compat = {};
  bool _testing = false;
  int _catalogRevision = 0;
  String? _message;
  static const _levels = [
    'off',
    'minimal',
    'low',
    'medium',
    'high',
    'xhigh',
    'max',
  ];

  @override
  void initState() {
    super.initState();
    _load(widget.definition);
    _initial = _snapshot();
  }

  void _load(Map<String, dynamic> model) {
    _api = model['api'] as String? ?? '';
    _reasoning = model['reasoning']?.toString() ?? '';
    _images = model['input'] is List
        ? (model['input'] as List).contains('image').toString()
        : '';
    _compat = Map<String, dynamic>.from(model['compat'] as Map? ?? {});
    final values = <String, Object?>{
      'name': model['name'],
      'contextWindow': model['contextWindow'],
      'maxTokens': model['maxTokens'],
    };
    for (final key in ['input', 'output', 'cacheRead', 'cacheWrite']) {
      values['cost.$key'] = (model['cost'] as Map?)?[key];
    }
    final mapping = model['thinkingLevelMap'] as Map? ?? {};
    for (final level in _levels) {
      values['thinking.$level'] =
          mapping.containsKey(level) && mapping[level] == null
          ? '-'
          : mapping[level];
    }
    for (final entry in values.entries) {
      final controller = _fields.putIfAbsent(
        entry.key,
        TextEditingController.new,
      );
      controller.text = entry.value?.toString() ?? '';
    }
  }

  @override
  void dispose() {
    for (final controller in _fields.values) {
      controller.dispose();
    }
    super.dispose();
  }

  Widget _field(
    String key,
    String label, {
    int? max,
    bool price = false,
    int length = 64,
  }) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 5),
    child: TextFormField(
      key: ValueKey('pi-model-$key'),
      controller: _fields[key],
      keyboardType: max == null
          ? TextInputType.text
          : TextInputType.numberWithOptions(decimal: price),
      maxLength: max == null ? length : null,
      decoration: InputDecoration(
        labelText: AppText.current(label),
        hintText: AppText.current('自动'),
        counterText: '',
      ),
      validator: (text) {
        final value = text?.trim() ?? '';
        if (value.isEmpty) return null;
        if (max == null) {
          return value.length > length ? AppText.current('配置值过长') : null;
        }
        final parsed = num.tryParse(value);
        if (parsed == null ||
            !parsed.isFinite ||
            parsed < (price ? 0 : 1) ||
            parsed > max ||
            (!price && parsed != parsed.roundToDouble())) {
          return AppText.current('请输入有效范围内的数字');
        }
        if (key == 'maxTokens') {
          final context = int.tryParse(_fields['contextWindow']!.text.trim());
          if (context != null && parsed > context) {
            return AppText.current('最大输出不能超过上下文窗口');
          }
        }
        return null;
      },
    ),
  );

  Widget _select(
    String label,
    String value,
    Map<String, String> options,
    ValueChanged<String> change,
  ) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 5),
    child: DropdownButtonFormField<String>(
      key: ValueKey('pi-model-$label-$value'),
      initialValue: value,
      isExpanded: true,
      decoration: InputDecoration(labelText: AppText.current(label)),
      items: [
        for (final option in options.entries)
          DropdownMenuItem(
            value: option.key,
            child: Text(
              AppText.current(option.value),
              overflow: TextOverflow.ellipsis,
            ),
          ),
      ],
      onChanged: (next) {
        if (next != null) setState(() => change(next));
      },
    ),
  );

  Map<String, dynamic>? _definition() {
    if (!_form.currentState!.validate()) return null;
    final result = <String, dynamic>{'id': widget.id};
    final name = _fields['name']!.text.trim();
    if (name.isNotEmpty) result['name'] = name;
    if (_api.isNotEmpty) result['api'] = _api;
    if (_reasoning.isNotEmpty) result['reasoning'] = _reasoning == 'true';
    if (_images.isNotEmpty) {
      result['input'] = _images == 'true' ? ['text', 'image'] : ['text'];
    }
    for (final key in ['contextWindow', 'maxTokens']) {
      final value = _fields[key]!.text.trim();
      if (value.isNotEmpty) result[key] = num.parse(value).toInt();
    }
    final costs = {
      for (final key in ['input', 'output', 'cacheRead', 'cacheWrite'])
        key: _fields['cost.$key']!.text.trim(),
    };
    if (costs.values.any((v) => v.isNotEmpty)) {
      result['cost'] = {
        for (final entry in costs.entries.where(
          (item) => item.value.isNotEmpty,
        ))
          entry.key: num.parse(entry.value),
      };
    }
    final levels = <String, dynamic>{};
    for (final level in _levels) {
      final value = _fields['thinking.$level']!.text.trim();
      if (value.isNotEmpty) levels[level] = value == '-' ? null : value;
    }
    if (levels.isNotEmpty) result['thinkingLevelMap'] = levels;
    if (_compat.isNotEmpty) result['compat'] = _compat;
    return result;
  }

  Map<String, dynamic> _metadataDraft() {
    final result = <String, dynamic>{};
    dynamic value(String text) {
      final parsed = num.tryParse(text);
      return parsed != null && parsed.isFinite ? parsed : text;
    }

    for (final key in ['name', 'contextWindow', 'maxTokens']) {
      final text = _fields[key]!.text;
      if (text.isNotEmpty) result[key] = key == 'name' ? text : value(text);
    }
    if (_reasoning.isNotEmpty) result['reasoning'] = _reasoning == 'true';
    if (_images.isNotEmpty) {
      result['input'] = _images == 'true' ? ['text', 'image'] : ['text'];
    }
    final costs = <String, dynamic>{};
    for (final key in ['input', 'output', 'cacheRead', 'cacheWrite']) {
      final text = _fields['cost.$key']!.text;
      if (text.isNotEmpty) costs[key] = value(text);
    }
    if (costs.isNotEmpty) result['cost'] = costs;
    return result;
  }

  void _applyMetadata(Map<String, dynamic> model) => setState(() {
    // 只改资料字段，协议、兼容设置和推理映射仍保留当前草稿。
    for (final key in ['name', 'contextWindow', 'maxTokens']) {
      _fields[key]!.text = model[key]?.toString() ?? '';
    }
    for (final key in ['input', 'output', 'cacheRead', 'cacheWrite']) {
      _fields['cost.$key']!.text =
          (model['cost'] as Map?)?[key]?.toString() ?? '';
    }
    _reasoning = model['reasoning']?.toString() ?? '';
    _images = model['input'] is List
        ? (model['input'] as List).contains('image').toString()
        : '';
  });

  Widget _pair(Widget left, Widget right) => Row(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      Expanded(child: left),
      const SizedBox(width: 10),
      Expanded(child: right),
    ],
  );

  Widget _testAction() => TextButton(
    onPressed: _testing ? null : _test,
    child: Text(AppText.current(_testing ? '测试中...' : '测试模型')),
  );

  Future<void> _test() async {
    final draft = _definition();
    if (draft == null) return;
    setState(() {
      _testing = true;
      _message = null;
    });
    try {
      final message = await widget.onTest!(draft);
      if (mounted) setState(() => _message = message);
    } catch (_) {
      if (mounted) setState(() => _message = AppText.current('连接测试失败。'));
    } finally {
      if (mounted) setState(() => _testing = false);
    }
  }

  @override
  Widget build(BuildContext context) => SettingsDraftGuard(
    dirty: () => _snapshot() != _initial,
    changes: Listenable.merge(_fields.values.toList()),
    busy: _testing,
    child: SettingsScaffold(
      appBar: AppFloatingAppBar(title: Text(AppText.current('模型详情'))),
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(16),
        child: Form(
          key: _form,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              SelectableText(widget.id),
              if (widget.onLookup != null)
                PiModelCatalogPanel(
                  key: ValueKey(_catalogRevision),
                  onLookup: widget.onLookup!,
                  readDraft: _metadataDraft,
                  applyDraft: _applyMetadata,
                  actions: [if (widget.onTest != null) _testAction()],
                )
              else if (widget.onTest != null)
                _testAction(),
              _field('name', '显示名称', length: 160),
              _select('API 协议', _api, {
                '': '继承 Provider',
                for (final api in piModelApis.skip(1)) api: api,
              }, (v) => _api = v),
              _pair(
                _select('推理能力', _reasoning, const {
                  '': '自动',
                  'true': '支持',
                  'false': '不支持',
                }, (v) => _reasoning = v),
                _select('图片输入', _images, const {
                  '': '自动',
                  'true': '支持',
                  'false': '不支持',
                }, (v) => _images = v),
              ),
              _pair(
                _field('contextWindow', '上下文窗口（Token）', max: 10000000),
                _field('maxTokens', '最大输出（Token）', max: 1000000),
              ),
              Text(
                AppText.current('留空使用已知模型规格；未知模型的能力需按上游说明配置。'),
                style: Theme.of(context).textTheme.bodySmall,
              ),
              ExpansionTile(
                title: Text(AppText.current('价格（美元 / 百万 Token）')),
                children: [
                  _pair(
                    _field('cost.input', '输入', max: 1000000, price: true),
                    _field('cost.output', '输出', max: 1000000, price: true),
                  ),
                  _pair(
                    _field('cost.cacheRead', '缓存读取', max: 1000000, price: true),
                    _field(
                      'cost.cacheWrite',
                      '缓存写入',
                      max: 1000000,
                      price: true,
                    ),
                  ),
                  Text(
                    AppText.current('基础参考价格，阶梯和渠道费用以服务商账单为准；未填不代表免费。'),
                    style: Theme.of(context).textTheme.bodySmall,
                  ),
                ],
              ),
              ExpansionTile(
                title: Text(AppText.current('推理档位映射')),
                children: [
                  Text(AppText.current('填 - 表示不支持；留空继承。xhigh/max 需要填写明确的映射值。')),
                  for (final level in _levels) _field('thinking.$level', level),
                ],
              ),
              PiCompatibilityEditor(
                value: _compat,
                onChanged: (v) => setState(() => _compat = v),
              ),
              if (_message != null)
                Padding(
                  padding: const EdgeInsets.all(12),
                  child: Text(_message!),
                ),
            ],
          ),
        ),
      ),
      bottomNavigationBar: SafeArea(
        child: Wrap(
          alignment: WrapAlignment.end,
          children: [
            TextButton(
              onPressed: _testing
                  ? null
                  : () => setState(() {
                      _catalogRevision++;
                      _load({});
                    }),
              child: Text(AppText.current('重置为自动')),
            ),
            TextButton(
              onPressed: _testing ? null : () => Navigator.maybePop(context),
              child: Text(AppText.current('取消')),
            ),
            FilledButton(
              key: const ValueKey('pi-model-apply'),
              onPressed: _testing
                  ? null
                  : () {
                      final draft = _definition();
                      if (draft != null) Navigator.of(context).pop(draft);
                    },
              child: Text(AppText.current('应用')),
            ),
          ],
        ),
      ),
    ),
  );
}
