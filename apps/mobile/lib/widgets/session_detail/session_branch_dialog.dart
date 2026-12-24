import 'package:flutter/material.dart';

import '../../features/sessions/state/branch_access.dart';
import '../../l10n/app_text.dart';
import '../../models/auth_config.dart';
import '../../models/remote_session.dart';
import '../../models/runtime_model_catalog.dart';

/// 详情、消息和侧栏使用同一份选择及降级确认；关闭任一弹窗都不发起请求。
Future<RemoteSessionModel?> branchWithProviderChoice({
  required BuildContext context,
  required RemoteSessionModel source,
  required String namespaceId,
  required AuthConfig config,
  required SessionDrawerBranchController controller,
  required bool allowNative,
  required bool allowHandoff,
  required Future<RuntimeModelCatalogModel> Function() loadCatalog,
  required bool Function() isCurrent,
  String? lastTurnId,
}) async {
  Future<RemoteSessionModel?> create(
    String? turn, {
    String? target,
    String? model,
    bool excerpt = false,
  }) => controller.branch(
    namespaceId: namespaceId,
    config: config,
    sessionId: source.id,
    lastTurnId: turn,
    targetProviderConfigId: target,
    model: model,
    useExcerpt: excerpt,
  );
  if (!allowHandoff) return allowNative ? create(lastTurnId) : null;
  final catalog = await loadCatalog();
  if (!context.mounted || !isCurrent()) return null;
  final targets = catalog.providers
      .where(
        (p) =>
            p.enabled &&
            p.providerConfigId != null &&
            p.providerConfigId != source.providerConfigId &&
            p.capabilities.actions.canHandoff &&
            p.capabilities.supportsSessionType('development') &&
            p.models.isNotEmpty,
      )
      .toList(growable: false);
  if (targets.isEmpty && allowNative) return create(lastTurnId);
  if (targets.isEmpty) {
    throw Exception(context.tr('没有可接手的 Provider，请先配置并启用模型。'));
  }
  final chosen = await showDialog<({String? id, String? model})>(
    context: context,
    builder: (_) => _BranchDialog(targets: targets, allowNative: allowNative),
  );
  if (chosen == null || !context.mounted || !isCurrent()) return null;
  if (chosen.id == null) return create(lastTurnId);
  final cutoff = lastTurnId ?? source.lastCompletedTurnId;
  try {
    return await create(cutoff, target: chosen.id, model: chosen.model);
  } on GatewayApiException catch (e) {
    final fixed = e.lastTurnId ?? cutoff;
    if (e.code != 'handoff_summary_unavailable' || fixed == null) rethrow;
    if (!context.mounted || !isCurrent()) return null;
    final approved = await showDialog<bool>(
      context: context,
      builder: (dialog) => AlertDialog(
        title: Text(dialog.tr('使用对话摘录？')),
        content: Text(dialog.tr('原 Provider 未能整理上下文。可以把截至这条回复的对话摘录交给所选模型。')),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialog, false),
            child: Text(dialog.tr('取消')),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(dialog, true),
            child: Text(dialog.tr('使用对话摘录')),
          ),
        ],
      ),
    );
    if (approved != true || !context.mounted || !isCurrent()) return null;
    return create(fixed, target: chosen.id, model: chosen.model, excerpt: true);
  }
}

class _BranchDialog extends StatefulWidget {
  const _BranchDialog({required this.targets, required this.allowNative});
  final List<RuntimeModelProviderModel> targets;
  final bool allowNative;
  @override
  State<_BranchDialog> createState() => _BranchDialogState();
}

class _BranchDialogState extends State<_BranchDialog> {
  RuntimeModelProviderModel? provider;
  String? model;

  void select(RuntimeModelProviderModel? p) {
    provider = p;
    model = p?.defaultModelOption?.id ?? p?.models.first.id;
  }

  @override
  void initState() {
    super.initState();
    select(widget.allowNative ? null : widget.targets.first);
  }

  @override
  Widget build(BuildContext context) {
    DropdownMenuItem<String> option(String id, String label) =>
        DropdownMenuItem(
          value: id,
          child: Text(label, maxLines: 1, overflow: TextOverflow.ellipsis),
        );
    return AlertDialog(
      scrollable: true,
      title: Text(context.tr('分支到新聊天')),
      content: SizedBox(
        width: 360,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            DropdownButtonFormField<String>(
              initialValue: provider?.providerConfigId ?? '',
              decoration: InputDecoration(labelText: context.tr('Provider')),
              isExpanded: true,
              menuMaxHeight: 320,
              items: [
                if (widget.allowNative) option('', context.tr('沿用当前 Provider')),
                for (final p in widget.targets)
                  option(p.providerConfigId!, p.label),
              ],
              onChanged: (id) => setState(
                () => select(
                  widget.targets
                      .where((p) => p.providerConfigId == id)
                      .firstOrNull,
                ),
              ),
            ),
            if (provider != null) ...[
              const SizedBox(height: 12),
              DropdownButtonFormField<String>(
                key: ValueKey(provider!.providerConfigId),
                initialValue: model,
                decoration: InputDecoration(labelText: context.tr('模型')),
                isExpanded: true,
                menuMaxHeight: 320,
                items: [
                  for (final m in provider!.models) option(m.id, m.label),
                ],
                onChanged: (value) => setState(() => model = value),
              ),
              const SizedBox(height: 12),
              Text(context.tr('新聊天会带上截至这条回复的摘要，等你发言再继续。')),
            ],
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: Text(context.tr('取消')),
        ),
        FilledButton(
          onPressed: () => Navigator.pop(context, (
            id: provider?.providerConfigId,
            model: model,
          )),
          child: Text(context.tr('创建分支')),
        ),
      ],
    );
  }
}
