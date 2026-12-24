part of '../../../screens/cli_runtime_screen.dart';

class _ManagedRuntimeTile extends StatelessWidget {
  const _ManagedRuntimeTile({
    required this.runtime,
    required this.busy,
    required this.onInstall,
    required this.onUpdate,
  });

  final ManagedRuntimeStatusModel runtime;
  final bool busy;
  final VoidCallback onInstall;
  final VoidCallback onUpdate;

  String _versionSummary(BuildContext context) {
    if (!runtime.installed) {
      final latest = runtime.latestVersion;
      if (latest != null) {
        return UsageText.cliNotInstalledLatest(latest);
      }
      return context.tr('未安装');
    }
    final current = runtime.version ?? context.tr('已安装');
    if (runtime.hasAvailableUpdate) {
      return '$current → ${runtime.latestVersion}';
    }
    return current;
  }

  String _sourceLabel(BuildContext context) {
    return switch (runtime.source.trim().toLowerCase()) {
      'managed' => context.tr('服务托管'),
      'system' => context.tr('系统路径'),
      'builtin' || 'built-in' => context.tr('内置'),
      'missing' => context.tr('未检出'),
      final other => other.isEmpty ? context.tr('未知来源') : other,
    };
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final showUpdate =
        runtime.installed && runtime.canUpdate && runtime.hasAvailableUpdate;
    final showInstall = !runtime.installed && runtime.canInstall;

    return Row(
      key: ValueKey('cli-runtime-row-${runtime.id}'),
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Wrap(
                spacing: 8,
                runSpacing: 4,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  Text(
                    runtime.label.isEmpty ? runtime.id : runtime.label,
                    style: Theme.of(context).textTheme.titleSmall?.copyWith(
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  _StatusBadge(
                    label: runtime.installed
                        ? context.tr('已安装')
                        : context.tr('未安装'),
                    background: runtime.installed
                        ? tokens.success.withValues(alpha: 0.14)
                        : tokens.surfaceSoft,
                    foreground: runtime.installed
                        ? tokens.success
                        : tokens.textMuted,
                  ),
                  _StatusBadge(
                    label: _sourceLabel(context),
                    background: tokens.surfaceSoft,
                    foreground: tokens.textSecondary,
                  ),
                ],
              ),
              const SizedBox(height: 4),
              Text(
                _versionSummary(context),
                style: Theme.of(context).textTheme.bodySmall?.copyWith(
                  color: runtime.hasAvailableUpdate
                      ? tokens.primary
                      : tokens.textSecondary,
                  fontWeight: runtime.hasAvailableUpdate
                      ? FontWeight.w600
                      : FontWeight.w400,
                ),
              ),
              if (runtime.note != null) ...[
                const SizedBox(height: 4),
                Text(
                  runtime.note!,
                  style: Theme.of(
                    context,
                  ).textTheme.labelSmall?.copyWith(color: tokens.textMuted),
                ),
              ],
            ],
          ),
        ),
        const SizedBox(width: 10),
        if (busy)
          const Padding(
            padding: EdgeInsets.only(top: 6, right: 6),
            child: SizedBox.square(
              dimension: 18,
              child: CircularProgressIndicator(strokeWidth: 2),
            ),
          )
        else if (showUpdate)
          FilledButton.tonal(
            style: AppButtonStyle.compact,
            key: ValueKey('cli-runtime-update-${runtime.id}'),
            onPressed: onUpdate,
            child: Text(context.tr('更新')),
          )
        else if (showInstall)
          FilledButton.tonal(
            style: AppButtonStyle.compact,
            key: ValueKey('cli-runtime-install-${runtime.id}'),
            onPressed: onInstall,
            child: Text(context.tr('安装')),
          ),
      ],
    );
  }
}

class _StatusBadge extends StatelessWidget {
  const _StatusBadge({
    required this.label,
    required this.background,
    required this.foreground,
  });

  final String label;
  final Color background;
  final Color foreground;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
      decoration: BoxDecoration(
        color: background,
        borderRadius: BorderRadius.circular(6),
      ),
      child: Text(
        label,
        style: Theme.of(context).textTheme.labelSmall?.copyWith(
          color: foreground,
          fontWeight: FontWeight.w600,
        ),
      ),
    );
  }
}
