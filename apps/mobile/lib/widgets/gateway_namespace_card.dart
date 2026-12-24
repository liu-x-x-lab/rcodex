import 'package:flutter/material.dart';

import '../di/app_scope.dart';
import '../features/settings/state/space_version_probe.dart';
import '../features/settings/state/gateway_status_access.dart';
import 'gateway_version_section.dart';
import '../routing/app_router.dart';
import '../features/auth/state/connection_access.dart';
import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../models/gateway_namespace.dart';
import '../theme/app_settings_style.dart';
import '../theme/app_theme_tokens.dart';
import 'app_floating_app_bar.dart';
import 'settings_scaffold.dart';
import 'settings_ui.dart';
import 'gateway_connection_sheet.dart';

class GatewayNamespaceCard extends StatefulWidget {
  const GatewayNamespaceCard({
    super.key,
    required this.namespace,
    this.api = const GatewayApi(),
    required this.selected,
    required this.actionsDisabled,
    required this.storageService,
    required this.onSwitch,
    required this.onDelete,
    required this.onSave,
  });

  final GatewayNamespace namespace;
  final GatewayApi api;
  final bool selected;
  final bool actionsDisabled;
  final LocalStorageService storageService;
  final VoidCallback onSwitch;
  final Future<bool> Function() onDelete;
  final Future<GatewayNamespace> Function(String name, AuthConfig config)
  onSave;

  @override
  State<GatewayNamespaceCard> createState() => _CardState();
}

class _CardState extends State<GatewayNamespaceCard> {
  late SpaceVersionProbe probe;
  void _bind() {
    probe = SpaceVersionProbe(widget.namespace, widget.api);
    if (widget.selected) probe.refresh();
  }

  @override
  void initState() {
    super.initState();
    _bind();
  }

  @override
  void didUpdateWidget(GatewayNamespaceCard old) {
    super.didUpdateWidget(old);
    final a = old.namespace, b = widget.namespace;
    if (a.id != b.id ||
        a.config.baseUrl != b.config.baseUrl ||
        a.config.username != b.config.username ||
        a.config.token != b.config.token ||
        a.config.lanBaseUrl != b.config.lanBaseUrl ||
        a.config.connectionMode != b.config.connectionMode ||
        a.config.activeRemoteNodeId != b.config.activeRemoteNodeId ||
        old.api != widget.api) {
      probe.dispose();
      _bind();
    } else if (!old.selected && widget.selected) {
      probe.refresh();
    }
  }

  @override
  void dispose() {
    probe.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final namespace = widget.namespace,
        selected = widget.selected,
        actionsDisabled = widget.actionsDisabled;
    final tokens = context.appThemeTokens;
    return Material(
      color: selected ? tokens.primarySoft : tokens.surface,
      borderRadius: AppSettingsStyle.panelRadius,
      clipBehavior: Clip.antiAlias,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          InkWell(
            key: ValueKey('namespace-header-${namespace.id}'),
            onTap: actionsDisabled || selected ? null : widget.onSwitch,
            child: Padding(
              padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
              child: Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          namespace.name,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: Theme.of(context).textTheme.titleSmall
                              ?.copyWith(fontWeight: FontWeight.w600),
                        ),
                        const SizedBox(height: 3),
                        Text(
                          namespace.config.baseUrl,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: Theme.of(context).textTheme.bodySmall
                              ?.copyWith(color: tokens.textSecondary),
                        ),
                      ],
                    ),
                  ),
                  if (selected) ...[
                    const SizedBox(width: 8),
                    Icon(
                      Icons.check_circle_rounded,
                      color: Theme.of(context).colorScheme.primary,
                      size: 18,
                    ),
                  ],
                  const SizedBox(width: 4),

                  IconButton(
                    key: ValueKey('namespace-edit-${namespace.id}'),
                    tooltip: context.tr('编辑空间'),
                    onPressed: actionsDisabled
                        ? null
                        : () => AppRouter.pushPage<void>(
                            context,
                            (_) => _SpaceEditor(widget, probe),
                          ),
                    icon: Icon(Icons.edit_outlined, color: tokens.textMuted),
                  ),
                ],
              ),
            ),
          ),
          if (!namespace.isDemo)
            GatewayVersionSection(
              probe: probe,
              compact: true,
              enabled: !actionsDisabled,
            ),
        ],
      ),
    );
  }
}

class _SpaceEditor extends StatefulWidget {
  const _SpaceEditor(this.card, this.probe);
  final SpaceVersionProbe probe;
  final GatewayNamespaceCard card;
  @override
  State<_SpaceEditor> createState() => _SpaceEditorState();
}

class _SpaceEditorState extends State<_SpaceEditor> {
  @override
  void initState() {
    super.initState();
    // 详情入场时再检查非活动空间，避免在路由构建期间通知列表。
    AppScope.read(context).binding.addPostFrameCallback((_) {
      if (mounted) widget.probe.refresh();
    });
  }

  late final _name = TextEditingController(text: widget.card.namespace.name);
  bool _saving = false, _deleting = false;
  bool get _busy => _saving || _deleting;
  @override
  void dispose() {
    _name.dispose();
    super.dispose();
  }

  Future<void> _delete() async {
    setState(() => _deleting = true);
    try {
      final removed = await widget.card.onDelete();
      if (removed && mounted) {
        Navigator.pop(context);
      }
    } finally {
      if (mounted) {
        setState(() => _deleting = false);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final card = widget.card;
    return SettingsScaffold(
      key: ValueKey('space-editor-${card.namespace.id}'),
      appBar: AppFloatingAppBar(title: Text(context.tr('编辑空间'))),
      body: SettingsPageBody(
        children: [
          // 固定表单整体挂载，滚动时保留连接草稿和返回拦截。
          Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (!card.namespace.isDemo) ...[
                SettingsSectionLabel(context.tr('服务端版本')),
                GatewayVersionSection(probe: widget.probe, enabled: !_busy),
                const SettingsSectionGap(),
              ],
              Text('@${card.namespace.config.username}'),
              const SettingsSectionGap(),
              TextField(
                key: const ValueKey('namespace-name-field'),
                controller: _name,
                enabled: !_busy,
                maxLength: 40,
                decoration: InputDecoration(
                  labelText: context.tr('空间名称'),
                  counterText: '',
                ),
              ),
              const SettingsItemGap(),
              GatewayConnectionPanel(
                config: card.namespace.config,
                storageService: card.storageService,
                enabled: !_busy,
                showHeader: false,
                popOnSave: false,
                onSave: (config) async {
                  setState(() => _saving = true);
                  try {
                    await card.onSave(_name.text, config);
                  } finally {
                    if (mounted) {
                      setState(() => _saving = false);
                    }
                  }
                },
                onConfigChanged: (_) => Navigator.pop(context),
                guardDraft: true,
                externalDirty: () => _name.text != card.namespace.name,
                externalChanges: _name,
                externalBusy: _busy,
              ),
              const SettingsSectionGap(),
              TextButton.icon(
                onPressed: _busy ? null : _delete,
                style: TextButton.styleFrom(
                  foregroundColor: Theme.of(context).colorScheme.error,
                ),
                icon: const Icon(Icons.delete_outline_rounded),
                label: Text(context.tr(_deleting ? '正在删除...' : '删除空间')),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
