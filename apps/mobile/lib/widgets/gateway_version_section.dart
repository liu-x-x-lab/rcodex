import 'package:flutter/material.dart';
import '../features/settings/state/space_version_probe.dart';
import '../l10n/app_text.dart';
import '../routing/app_router.dart';
import '../screens/document_viewer_screen.dart';
import '../screens/gateway_update_screen.dart';
import '../theme/app_theme_tokens.dart';
import 'app_toast.dart';
import 'settings_ui.dart';

class GatewayVersionSection extends StatefulWidget {
  const GatewayVersionSection({
    super.key,
    required this.probe,
    this.compact = false,
    this.enabled = true,
  });
  final SpaceVersionProbe probe;
  final bool compact, enabled;

  @override
  State<GatewayVersionSection> createState() => GatewayVersionSectionState();
}

class GatewayVersionSectionState extends State<GatewayVersionSection>
    with AutomaticKeepAliveClientMixin {
  bool _opening = false;
  @override
  bool get wantKeepAlive => true;

  Future<void> refresh() => widget.probe.refresh();

  Future<void> _open({bool guide = false}) async {
    final p = widget.probe;
    if (_opening || !widget.enabled || p.closed) return;
    setState(() => _opening = true);
    try {
      if (guide) {
        final doc = await p.api.fetchRenderedDocument(
          p.space.config,
          url: 'https://dl.rcodex.org/rcodex/deploy.html',
        );
        if (!mounted || p.closed) return;
        await AppRouter.pushPage<void>(
          context,
          (_) => DocumentViewerScreen(document: doc),
        );
      } else {
        await AppRouter.pushPage<void>(
          context,
          (_) => GatewayUpdateScreen(namespace: p.space, api: p.api),
        );
        await p.refresh(supersede: true);
      }
    } catch (_) {
      if (mounted) AppToast.showError(context, context.tr('加载失败，请重试'));
    } finally {
      if (mounted) setState(() => _opening = false);
    }
  }

  String _label(SpaceVersionProbe p) {
    if (p.failed) return '暂未获取到服务端版本';
    if (p.status == null) return '正在检查服务端版本…';
    if (p.status!.canRestart) return '安装完成，等待重启';
    if (p.status!.phase == 'failed' && p.inProgress) return '更新未完成';
    if (p.inProgress) return '正在更新服务端';
    if (p.hasUpdate) return p.status!.supported ? '发现新版本' : '请在部署设备上更新';
    return '已是最新版本';
  }

  Widget _strip(SpaceVersionProbe p) {
    final tokens = context.appThemeTokens;
    final status = p.status;
    if (status == null && !p.failed && !p.checking) {
      return const SizedBox.shrink();
    }
    final warning = p.inProgress || (p.hasUpdate && status?.supported == false);
    var label = context.tr(_label(p));
    if (status != null && !p.inProgress) {
      final current = 'v${status.currentVersion}';
      label = p.hasUpdate
          ? '$current → v${p.target}${warning ? ' · $label' : ''}'
          : '${context.tr("服务端")} $current · $label';
    }
    return Column(
      children: [
        Divider(
          height: 1,
          thickness: 0.5,
          indent: 14,
          endIndent: 14,
          color: tokens.border,
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(14, 8, 10, 10),
          child: Row(
            children: [
              if (p.checking) ...[
                const SizedBox.square(
                  dimension: 12,
                  child: CircularProgressIndicator(strokeWidth: 1.6),
                ),
                const SizedBox(width: 6),
              ] else if (warning || p.hasUpdate) ...[
                Container(
                  width: 6,
                  height: 6,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: warning ? tokens.warning : tokens.primary,
                  ),
                ),
                const SizedBox(width: 6),
              ],
              Expanded(
                child: Text(
                  label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: Theme.of(context).textTheme.bodySmall?.copyWith(
                    color: warning
                        ? tokens.textSecondary
                        : p.hasUpdate
                        ? tokens.textPrimary
                        : tokens.textMuted,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
              ),
              if (p.actionable)
                TextButton(
                  style: TextButton.styleFrom(minimumSize: const Size(44, 44)),
                  onPressed: widget.enabled && !_opening ? _open : null,
                  child: Text('${context.tr(p.inProgress ? "查看" : "更新")} ›'),
                ),
            ],
          ),
        ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final p = widget.probe;
    return ListenableBuilder(
      listenable: p,
      builder: (context, _) {
        if (widget.compact) return _strip(p);
        final manual = p.hasUpdate && p.status?.supported == false;
        final enabled = widget.enabled && !_opening && !p.checking;
        return SettingsPanel(
          children: [
            if (p.status != null)
              SettingsInfoRow(
                icon: Icons.info_outline_rounded,
                title: context.tr('当前版本'),
                value: p.status!.currentVersion,
              ),
            if (p.target.isNotEmpty)
              SettingsInfoRow(
                icon: Icons.new_releases_outlined,
                title: context.tr('目标版本'),
                value: p.target,
              ),
            SettingsActionRow(
              key: const ValueKey('gateway-version-status'),
              icon: Icons.dns_outlined,
              title: context.tr('状态'),
              subtitle: context.tr(_label(p)),
              showChevron: false,
              loading: p.checking,
              onTap: null,
            ),
            if (p.actionable)
              Padding(
                padding: const EdgeInsets.all(8),
                child: FilledButton(
                  onPressed: enabled ? _open : null,
                  child: Text(context.tr(p.inProgress ? '查看更新状态' : '更新服务端')),
                ),
              ),
            if (p.failed)
              SettingsActionRow(
                icon: Icons.refresh_rounded,
                title: context.tr('重新检查'),
                onTap: enabled ? refresh : null,
              ),
            if (manual)
              TextButton(
                onPressed: enabled ? () => _open(guide: true) : null,
                child: Text(context.tr('查看服务端升级指引')),
              ),
          ],
        );
      },
    );
  }
}
