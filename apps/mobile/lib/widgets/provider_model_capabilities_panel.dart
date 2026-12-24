import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/runtime_model_catalog.dart';

/// 单次读取目录，按配置 ID 精确绑定；只展示所选模型，不逐模型探测上游。
class ProviderModelCapabilitiesPanel extends StatefulWidget {
  const ProviderModelCapabilitiesPanel({
    super.key,
    required this.providerConfigId,
    required this.models,
    required this.loadCatalog,
  });
  final String providerConfigId;
  final List<String> models;
  final Future<RuntimeModelCatalogModel> Function() loadCatalog;
  @override
  State<ProviderModelCapabilitiesPanel> createState() => _PanelState();
}

class _PanelState extends State<ProviderModelCapabilitiesPanel> {
  late Future<RuntimeModelCatalogModel> _catalog = widget.loadCatalog();
  String? _selected;

  @override
  Widget build(BuildContext context) {
    final models = widget.models.take(256).toSet().toList();
    final selected = models.contains(_selected)
        ? _selected
        : models.firstOrNull;
    return FutureBuilder<RuntimeModelCatalogModel>(
      future: _catalog,
      builder: (context, snapshot) {
        if (snapshot.connectionState != ConnectionState.done) {
          return const Padding(
            padding: EdgeInsets.all(16),
            child: LinearProgressIndicator(),
          );
        }
        final provider = snapshot.data?.providers
            .where((item) => item.providerConfigId == widget.providerConfigId)
            .firstOrNull;
        final model = provider?.models
            .where((item) => item.id == selected)
            .firstOrNull;
        return Padding(
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Expanded(
                    child: selected != null
                        ? DropdownButtonFormField<String>(
                            key: ValueKey(
                              'provider-capability-model-$selected',
                            ),
                            initialValue: selected,
                            isExpanded: true,
                            itemHeight: null,
                            borderRadius: BorderRadius.circular(24),
                            decoration: InputDecoration(
                              labelText: AppText.current('查看模型'),
                            ),
                            items: [
                              for (final id in models)
                                DropdownMenuItem(
                                  value: id,
                                  child: Text(
                                    id,
                                    overflow: TextOverflow.ellipsis,
                                  ),
                                ),
                            ],
                            onChanged: (value) =>
                                setState(() => _selected = value),
                          )
                        : Text(
                            AppText.current('模型能力'),
                            style: Theme.of(context).textTheme.labelMedium,
                          ),
                  ),
                  const SizedBox(width: 4),
                  IconButton(
                    tooltip: AppText.current('刷新能力'),
                    constraints: const BoxConstraints(
                      minWidth: 44,
                      minHeight: 44,
                    ),
                    onPressed: () =>
                        setState(() => _catalog = widget.loadCatalog()),
                    icon: const Icon(Icons.refresh_rounded),
                  ),
                ],
              ),
              const SizedBox(height: 12),
              if (snapshot.hasError)
                Text(AppText.current('暂时无法读取模型能力'))
              else if (model == null)
                Text(AppText.current('尚未提供这个模型的能力信息'))
              else ...[
                _value('规则来源', switch (model.reasoningSource) {
                  'model-policy' => AppText.current('已收录规则'),
                  'model-fallback' => AppText.current('通用规则'),
                  'runtime-protocol' => AppText.current('运行时限制'),
                  _ => AppText.current('未提供来源'),
                }),
                _value(
                  '推理档位',
                  model.reasoningStatus == 'unsupported'
                      ? AppText.current('不可配置')
                      : model.supportedReasoningEfforts.isEmpty
                      ? AppText.current('未提供')
                      : model.supportedReasoningEfforts
                            .map((id) => model.reasoningEffortLabels[id] ?? id)
                            .join(' / '),
                ),
                _value(
                  '默认档位',
                  model.defaultReasoningEffort == null
                      ? AppText.current('未声明默认档位')
                      : model.reasoningEffortLabels[model
                                .defaultReasoningEffort] ??
                            model.defaultReasoningEffort!,
                ),
                _value(
                  'Fast',
                  model.supportedServiceTiers.contains('fast')
                      ? AppText.current('支持，需主动开启')
                      : AppText.current('当前未提供 Fast'),
                ),
              ],
              Text(
                AppText.current('能力按当前网关规则显示，不代表连接测试结果。'),
                style: Theme.of(context).textTheme.bodySmall,
              ),
            ],
          ),
        );
      },
    );
  }

  Widget _value(String label, String value) => Padding(
    padding: const EdgeInsets.only(bottom: 10),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [Text(AppText.current(label)), Text(value)],
    ),
  );
}
