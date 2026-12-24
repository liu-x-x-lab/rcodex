part of 'settings_panel_rows.dart';

enum SettingsNoticeTone { info, success, warning, danger }

class SettingsNotice extends StatelessWidget {
  const SettingsNotice({
    super.key,
    required this.message,
    this.title,
    this.tone = SettingsNoticeTone.info,
    this.icon,
  });

  final String? title;
  final String message;
  final SettingsNoticeTone tone;
  final IconData? icon;

  @override
  Widget build(BuildContext context) {
    final colors = _noticeColors(context, tone);
    return Container(
      width: double.infinity,
      padding: context.appDensityTokens.noticePadding,
      decoration: BoxDecoration(
        color: colors.background,
        borderRadius: BorderRadius.circular(
          context.appDensityTokens.noticeRadius,
        ),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon ?? _noticeIcon(tone), color: colors.foreground, size: 18),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                if (title != null) ...[
                  Text(
                    title!,
                    style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                      color: colors.foreground,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  const SizedBox(height: 2),
                ],
                Text(
                  message,
                  style: Theme.of(context).textTheme.bodySmall?.copyWith(
                    color: colors.foreground,
                    height: 1.4,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class SettingsErrorState extends StatelessWidget {
  const SettingsErrorState({
    super.key,
    required this.title,
    this.message,
    this.onRetry,
    this.retryLabel,
    this.icon = Icons.error_outline_rounded,
  });

  final String title;
  final String? message;
  final VoidCallback? onRetry;
  final String? retryLabel;
  final IconData icon;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return SafeArea(
      child: Center(
        child: SingleChildScrollView(
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 360),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(icon, size: 40, color: colorScheme.primary),
                  const SizedBox(height: 12),
                  Text(
                    title,
                    textAlign: TextAlign.center,
                    style: Theme.of(context).textTheme.titleMedium?.copyWith(
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  if (message != null) ...[
                    const SizedBox(height: 6),
                    Text(
                      message!,
                      textAlign: TextAlign.center,
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: colorScheme.onSurfaceVariant,
                        height: 1.4,
                      ),
                    ),
                  ],
                  if (onRetry != null) ...[
                    const SizedBox(height: 14),
                    FilledButton.icon(
                      onPressed: onRetry,
                      icon: const Icon(Icons.refresh_rounded),
                      label: Text(retryLabel ?? context.tr('重试')),
                    ),
                  ],
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class SettingsLoadingState extends StatelessWidget {
  const SettingsLoadingState({super.key, this.label});

  final String? label;

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      child: Center(
        child: SingleChildScrollView(
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const CircularProgressIndicator(),
                if (label != null) ...[
                  const SizedBox(height: 12),
                  Text(
                    label!,
                    style: Theme.of(context).textTheme.bodySmall?.copyWith(
                      color: Theme.of(context).colorScheme.onSurfaceVariant,
                    ),
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}

Future<bool> showSettingsConfirmDialog({
  required BuildContext context,
  required String title,
  required String message,
  required String confirmLabel,
  String? cancelLabel,
  bool destructive = false,
  IconData? icon,
}) async {
  final colorScheme = Theme.of(context).colorScheme;
  final confirmed = await showDialog<bool>(
    context: context,
    builder: (dialogContext) => AppDialog(
      icon:
          icon ??
          (destructive
              ? Icons.warning_amber_rounded
              : Icons.help_outline_rounded),
      destructive: destructive,
      title: Text(title),
      content: Text(message),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(dialogContext).pop(false),
          child: Text(cancelLabel ?? dialogContext.tr('取消')),
        ),
        FilledButton(
          style: destructive
              ? FilledButton.styleFrom(
                  backgroundColor: colorScheme.error,
                  foregroundColor: colorScheme.onError,
                )
              : null,
          onPressed: () => Navigator.of(dialogContext).pop(true),
          child: Text(confirmLabel),
        ),
      ],
    ),
  );
  return confirmed ?? false;
}

({Color foreground, Color background}) _noticeColors(
  BuildContext context,
  SettingsNoticeTone tone,
) {
  final colors = context.appThemeTokens;
  return switch (tone) {
    SettingsNoticeTone.success => (
      foreground: colors.success,
      background: colors.successSoft,
    ),
    SettingsNoticeTone.warning => (
      foreground: colors.warning,
      background: colors.warningSoft,
    ),
    SettingsNoticeTone.danger => (
      foreground: colors.danger,
      background: colors.dangerSoft,
    ),
    SettingsNoticeTone.info => (
      foreground: colors.primary,
      background: colors.primarySoft,
    ),
  };
}

IconData _noticeIcon(SettingsNoticeTone tone) {
  return switch (tone) {
    SettingsNoticeTone.success => Icons.check_circle_outline_rounded,
    SettingsNoticeTone.warning => Icons.warning_amber_rounded,
    SettingsNoticeTone.danger => Icons.error_outline_rounded,
    SettingsNoticeTone.info => Icons.info_outline_rounded,
  };
}

class SettingsDemoUnavailableState extends StatelessWidget {
  const SettingsDemoUnavailableState({
    super.key,
    required this.message,
    required this.actionLabel,
    this.onAction,
  });

  final String message;
  final String actionLabel;
  final VoidCallback? onAction;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Center(
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 360),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 32),
          child: Container(
            padding: const EdgeInsets.fromLTRB(20, 24, 20, 20),
            decoration: BoxDecoration(
              color: tokens.surfaceSoft,
              borderRadius: BorderRadius.circular(20),
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(
                  Icons.cloud_off_rounded,
                  size: 32,
                  color: tokens.textSecondary,
                ),
                const SizedBox(height: 12),
                Text(
                  message,
                  textAlign: TextAlign.center,
                  style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                    color: tokens.textSecondary,
                    height: 1.45,
                  ),
                ),
                if (onAction != null) ...[
                  const SizedBox(height: 16),
                  FilledButton.tonal(
                    key: const ValueKey('demo-unavailable-connect-gateway-btn'),
                    onPressed: onAction,
                    style: FilledButton.styleFrom(
                      minimumSize: const Size(0, 44),
                      padding: const EdgeInsets.symmetric(
                        horizontal: 20,
                        vertical: 10,
                      ),
                      shape: const StadiumBorder(),
                    ),
                    child: Text(actionLabel),
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class SettingsDisclosure extends StatelessWidget {
  const SettingsDisclosure({
    super.key,
    required this.title,
    required this.children,
    this.onExpansionChanged,
    this.maintainState = false,
  });
  final Widget title;
  final List<Widget> children;
  final ValueChanged<bool>? onExpansionChanged;
  final bool maintainState;
  @override
  Widget build(BuildContext context) => SettingsSurface(
    padding: EdgeInsets.zero,
    child: ExpansionTile(
      tilePadding: context.appDensityTokens.disclosureTilePadding,
      shape: const Border(),
      collapsedShape: const Border(),
      maintainState: maintainState,
      title: title,
      onExpansionChanged: onExpansionChanged,
      children: children,
    ),
  );
}

Future<bool> confirmDiscardSettings(BuildContext context) =>
    showSettingsConfirmDialog(
      context: context,
      title: context.tr('放弃修改？'),
      message: context.tr('未保存的修改将丢失。'),
      confirmLabel: context.tr('放弃修改'),
      cancelLabel: context.tr('继续编辑'),
      destructive: true,
    );

/// 只在草稿发生变化时拦截返回，干净页面仍支持系统返回手势。
class SettingsDraftGuard extends StatelessWidget {
  const SettingsDraftGuard({
    super.key,
    required this.dirty,
    required this.child,
    this.busy = false,
    this.changes,
  });
  final bool Function() dirty;
  final bool busy;
  final Widget child;
  final Listenable? changes;
  @override
  Widget build(BuildContext context) {
    Widget scope() => PopScope<Object?>(
      canPop: !busy && !dirty(),
      onPopInvokedWithResult: (didPop, _) async {
        if (didPop || busy) return;
        if (await confirmDiscardSettings(context) && context.mounted) {
          Navigator.pop(context);
        }
      },
      child: child,
    );
    return changes == null
        ? scope()
        : ListenableBuilder(listenable: changes!, builder: (_, _) => scope());
  }
}
