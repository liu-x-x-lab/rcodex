import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/importable_thread.dart';
import '../theme/app_theme_tokens.dart';
import 'app_dialog.dart';

/// 来源是创建历史的 Agent，不是模型 Provider 配置；筛选不发起额外请求。
class ImportableThreadSources extends StatelessWidget {
  const ImportableThreadSources({
    super.key,
    required this.providers,
    required this.selectedProvider,
    required this.onSelected,
    this.enabled = true,
  });

  final List<String> providers;
  final String? selectedProvider;
  final ValueChanged<String?> onSelected;
  final bool enabled;

  @override
  Widget build(BuildContext context) => Semantics(
    label: context.tr('按来源筛选'),
    child: SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      child: Row(
        children: [
          _button(context, null, context.tr('全部来源')),
          for (final provider in providers) ...[
            const SizedBox(width: 6),
            _button(context, provider, importableThreadProviderLabel(provider)),
          ],
        ],
      ),
    ),
  );

  Widget _button(BuildContext context, String? provider, String label) {
    final tokens = context.appThemeTokens;
    final selected = selectedProvider == provider;
    return Semantics(
      selected: selected,
      child: TextButton(
        key: ValueKey('import-source-${provider ?? 'all'}'),
        onPressed: enabled ? () => onSelected(provider) : null,
        style: TextButton.styleFrom(
          minimumSize: const Size(48, 48),
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
          backgroundColor: selected ? tokens.primarySoft : tokens.surfaceSoft,
          foregroundColor: selected ? tokens.primary : tokens.textSecondary,
          disabledForegroundColor: tokens.textMuted,
          shape: const StadiumBorder(),
          side: BorderSide.none,
          textStyle: Theme.of(context).textTheme.labelMedium?.copyWith(
            fontWeight: selected ? FontWeight.w600 : FontWeight.w400,
          ),
        ),
        child: Text(label),
      ),
    );
  }
}

Future<void> showImportableThreadSources(
  BuildContext context,
  List<ImportableThreadSourceModel> sources,
) => showDialog<void>(
  context: context,
  builder: (context) => AppDialog(
    title: Text(context.tr('导入说明')),
    content: Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          context.tr('来源是创建历史会话的 Agent，例如 Codex、Claude Code 或 Antigravity CLI。'),
        ),
        const SizedBox(height: 8),
        Text(context.tr('每个目录显示最近 10 条，搜索仅查找当前已加载的会话。')),
        const SizedBox(height: 8),
        Text(context.tr('长按目录可复制完整路径。')),
        if (sources.isNotEmpty) ...[
          const SizedBox(height: 12),
          for (final source in sources) _SourceStatus(source: source),
        ],
      ],
    ),
    actions: [
      TextButton(
        onPressed: () => Navigator.of(context).pop(),
        child: Text(context.tr('关闭')),
      ),
    ],
  ),
);

class _SourceStatus extends StatelessWidget {
  const _SourceStatus({required this.source});
  final ImportableThreadSourceModel source;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    // 不支持的来源即使同时未启用，也不能暗示启用后即可导入。
    final unsupported =
        source.status == ImportableThreadSourceState.unsupported ||
        (!source.supported &&
            (source.provider == 'deepseek-harness' ||
                source.provider == 'pi-agent'));
    // Codex/Claude 的异常协议状态已保守降级为 disabled，不把它误报为能力缺失。
    final label = unsupported
        ? context.tr('暂不支持导入')
        : switch (source.status) {
            ImportableThreadSourceState.available =>
              '${context.tr('可导入')} · ${source.itemCount}',
            ImportableThreadSourceState.empty => context.tr('暂无历史'),
            ImportableThreadSourceState.unsupported => context.tr('暂不支持导入'),
            ImportableThreadSourceState.disabled => context.tr('未启用'),
          };
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 8),
      child: Wrap(
        spacing: 12,
        runSpacing: 2,
        crossAxisAlignment: WrapCrossAlignment.center,
        children: [
          Text(
            source.providerLabel,
            style: Theme.of(context).textTheme.bodyMedium,
          ),
          Text(
            label,
            style: Theme.of(context).textTheme.bodySmall?.copyWith(
              color: source.status == ImportableThreadSourceState.available
                  ? tokens.primary
                  : tokens.textMuted,
            ),
          ),
        ],
      ),
    );
  }
}
