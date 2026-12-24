import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/gateway_namespace.dart';
import '../theme/app_layout_tokens.dart';
import '../theme/app_theme_tokens.dart';
import 'app_anchored_menu.dart';

typedef GatewayNamespaceActivator =
    Future<GatewayNamespace> Function(String namespaceId);

Future<GatewayNamespace?> showGatewayNamespaceQuickSwitchMenu({
  required BuildContext context,
  required GatewayNamespace currentNamespace,
  required List<GatewayNamespace> namespaces,
  required GatewayNamespaceActivator onActivate,
  required VoidCallback onActivationFailed,
}) => showAppAnchoredMenu<GatewayNamespace>(
  context: context,
  gap: 6,
  menuKey: const ValueKey('gateway-namespace-quick-switch-menu'),
  minWidth: 236,
  builder: (_) => _GatewayNamespaceQuickSwitchPanel(
    currentNamespace: currentNamespace,
    namespaces: namespaces,
    onActivate: onActivate,
    onActivationFailed: onActivationFailed,
  ),
);

class _GatewayNamespaceQuickSwitchPanel extends StatefulWidget {
  const _GatewayNamespaceQuickSwitchPanel({
    required this.currentNamespace,
    required this.namespaces,
    required this.onActivate,
    required this.onActivationFailed,
  });

  final GatewayNamespace currentNamespace;
  final List<GatewayNamespace> namespaces;
  final GatewayNamespaceActivator onActivate;
  final VoidCallback onActivationFailed;

  @override
  State<_GatewayNamespaceQuickSwitchPanel> createState() =>
      _GatewayNamespaceQuickSwitchPanelState();
}

class _GatewayNamespaceQuickSwitchPanelState
    extends State<_GatewayNamespaceQuickSwitchPanel> {
  String? _switchingNamespaceId;

  Future<void> _activate(GatewayNamespace namespace) async {
    if (_switchingNamespaceId != null ||
        namespace.id == widget.currentNamespace.id) {
      return;
    }
    setState(() => _switchingNamespaceId = namespace.id);
    try {
      final active = await widget.onActivate(namespace.id);
      // 浮层可能在异步激活期间已关闭，不能让迟到结果弹出后面的页面。
      if (!mounted || ModalRoute.of(context)?.isCurrent != true) return;
      Navigator.of(context).pop(active);
    } catch (_) {
      if (!mounted || ModalRoute.of(context)?.isCurrent != true) return;
      setState(() => _switchingNamespaceId = null);
      widget.onActivationFailed();
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Padding(
      padding: const EdgeInsets.all(8),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 8, 12, 8),
            child: Text(
              context.tr('切换空间'),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(
                context,
              ).textTheme.labelMedium?.copyWith(color: tokens.textMuted),
            ),
          ),
          Flexible(
            child: ListView.separated(
              key: const ValueKey('gateway-namespace-quick-switch-list'),
              padding: EdgeInsets.zero,
              shrinkWrap: true,
              itemCount: widget.namespaces.length,
              separatorBuilder: (_, _) => const SizedBox(height: 4),
              itemBuilder: (context, index) {
                final namespace = widget.namespaces[index];
                final isCurrent = namespace.id == widget.currentNamespace.id;
                final isSwitching = namespace.id == _switchingNamespaceId;
                final enabled = _switchingNamespaceId == null && !isCurrent;
                return Semantics(
                  selected: isCurrent,
                  child: ListTile(
                    key: ValueKey(
                      'gateway-namespace-quick-switch-option-${namespace.id}',
                    ),
                    contentPadding: const EdgeInsets.symmetric(horizontal: 10),
                    minLeadingWidth: 18,
                    horizontalTitleGap: 10,
                    shape: const RoundedRectangleBorder(
                      borderRadius: AppLayoutTokens.panelRadius,
                    ),
                    tileColor: isCurrent ? tokens.primarySoft : null,
                    enabled: enabled,
                    onTap: enabled ? () => _activate(namespace) : null,
                    leading: Icon(
                      Icons.layers_outlined,
                      size: 18,
                      color: tokens.textMuted,
                    ),
                    title: Text(
                      namespace.name,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                        color: tokens.textPrimary,
                        fontWeight: isCurrent
                            ? FontWeight.w600
                            : FontWeight.w500,
                      ),
                    ),
                    trailing: isSwitching
                        ? const SizedBox.square(
                            dimension: 18,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          )
                        : isCurrent
                        ? Icon(
                            Icons.check_rounded,
                            size: 20,
                            color: tokens.primary,
                          )
                        : null,
                  ),
                );
              },
            ),
          ),
        ],
      ),
    );
  }
}
