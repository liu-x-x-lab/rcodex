import 'dart:async';

import 'package:flutter/material.dart';

import '../features/auth/state/connection_access.dart';
import '../l10n/app_text.dart';
import '../theme/app_theme_tokens.dart';
import 'app_modal_bottom_sheet.dart';
import 'motion/gateway_heartbeat_widgets.dart';
import 'settings_ui.dart';

export '../features/sessions/state/relay_notice_policy.dart';

String gatewayConnectionPathLabel(GatewayConnectionPathKind kind) {
  return switch (kind) {
    GatewayConnectionPathKind.unknown => AppText.current('等待确认'),
    GatewayConnectionPathKind.lanDirect => AppText.current('局域网直连'),
    GatewayConnectionPathKind.p2pDirect => AppText.current('P2P 加密直连'),
    GatewayConnectionPathKind.relay => AppText.current('中继连接'),
    GatewayConnectionPathKind.primaryDirect => AppText.current('主地址直连'),
  };
}

class GatewayConnectionPathBadge extends StatefulWidget {
  const GatewayConnectionPathBadge({
    super.key,
    required this.snapshot,
    required this.namespaceName,
    required this.onOpenDiagnostics,
    this.onRetryDirect,
    this.p2pTunnel,
    this.iconOnly = false,
  });

  final GatewayConnectionPathSnapshot snapshot;
  final String namespaceName;
  final VoidCallback onOpenDiagnostics;
  final VoidCallback? onRetryDirect;
  final P2pTunnelSnapshot? p2pTunnel;
  final bool iconOnly;

  @override
  State<GatewayConnectionPathBadge> createState() =>
      _GatewayConnectionPathBadgeState();
}

class _GatewayConnectionPathBadgeState
    extends State<GatewayConnectionPathBadge> {
  int _recoverySweepCount = 0;

  bool _isPunchingOf(
    GatewayConnectionPathSnapshot snapshot,
    P2pTunnelSnapshot? tunnel,
  ) {
    final connected =
        snapshot.kind == GatewayConnectionPathKind.p2pDirect ||
        (tunnel?.isConnected ?? false);
    if (connected) return false;
    return tunnel?.state == P2pTunnelState.connecting ||
        tunnel?.state == P2pTunnelState.reconnecting;
  }

  bool _isConnectedOf(
    GatewayConnectionPathSnapshot snapshot,
    P2pTunnelSnapshot? tunnel,
  ) {
    return snapshot.kind == GatewayConnectionPathKind.p2pDirect ||
        (tunnel?.isConnected ?? false);
  }

  @override
  void didUpdateWidget(covariant GatewayConnectionPathBadge oldWidget) {
    super.didUpdateWidget(oldWidget);
    final wasPunching = _isPunchingOf(oldWidget.snapshot, oldWidget.p2pTunnel);
    final nowConnected = _isConnectedOf(widget.snapshot, widget.p2pTunnel);
    if (wasPunching && nowConnected) {
      _recoverySweepCount += 1;
    }
  }

  @override
  Widget build(BuildContext context) {
    final snapshot = widget.snapshot;
    final p2pTunnel = widget.p2pTunnel;
    final iconOnly = widget.iconOnly;
    if (snapshot.kind == GatewayConnectionPathKind.lanDirect) {
      return const SizedBox.shrink();
    }
    final isP2pConnected = _isConnectedOf(snapshot, p2pTunnel);
    final isRelay = snapshot.kind == GatewayConnectionPathKind.relay;
    // 后台自动打洞静默执行，顶栏不再弹出转圈「打洞中」徽章；实时进度可在详情抽屉查看。
    if (!isP2pConnected && !isRelay) {
      return const SizedBox.shrink();
    }

    final colorScheme = Theme.of(context).colorScheme;
    final tokens = context.appThemeTokens;
    void openDetails() {
      unawaited(
        showGatewayConnectionPathDetails(
          context: context,
          snapshot: snapshot,
          p2pTunnel: p2pTunnel,
          namespaceName: widget.namespaceName,
          onOpenDiagnostics: widget.onOpenDiagnostics,
          onRetryDirect: widget.onRetryDirect,
        ),
      );
    }

    if (isP2pConnected) {
      final tooltip = context.tr('P2P 加密直连');
      if (iconOnly) {
        return Tooltip(
          message: tooltip,
          child: Semantics(
            button: true,
            label: tooltip,
            child: Material(
              key: const ValueKey('gateway-p2p-path-badge'),
              color: Colors.transparent,
              shape: const StadiumBorder(),
              child: InkWell(
                customBorder: const StadiumBorder(),
                onTap: openDetails,
                child: Padding(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 8,
                    vertical: 6,
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(Icons.bolt_rounded, size: 14, color: tokens.success),
                      const SizedBox(width: 2),
                      Text(
                        'P2P',
                        style: Theme.of(context).textTheme.labelSmall?.copyWith(
                          color: tokens.success,
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        );
      }
      return GatewayReconnectSweep(
        triggerCount: _recoverySweepCount,
        sweepColor: tokens.motion.sweepLight,
        child: Material(
          key: const ValueKey('gateway-p2p-path-badge'),
          color: tokens.successSoft,
          shape: const StadiumBorder(),
          child: InkWell(
            customBorder: const StadiumBorder(),
            onTap: openDetails,
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(Icons.bolt_rounded, size: 16, color: tokens.success),
                  const SizedBox(width: 4),
                  Text(
                    tooltip,
                    style: Theme.of(context).textTheme.labelMedium?.copyWith(
                      color: tokens.success,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      );
    }

    final label = context.tr('中继连接');

    if (iconOnly) {
      return Tooltip(
        message: label,
        child: Semantics(
          button: true,
          label: label,
          child: Material(
            key: const ValueKey('gateway-relay-path-badge'),
            color: Colors.transparent,
            shape: const CircleBorder(),
            child: InkWell(
              customBorder: const CircleBorder(),
              onTap: openDetails,
              child: ConstrainedBox(
                constraints: const BoxConstraints(minWidth: 48, minHeight: 48),
                child: Center(
                  child: Icon(
                    Icons.alt_route_rounded,
                    size: 18,
                    color: colorScheme.onSurfaceVariant,
                  ),
                ),
              ),
            ),
          ),
        ),
      );
    }

    return Material(
      key: const ValueKey('gateway-relay-path-badge'),
      color: colorScheme.primaryContainer.withValues(alpha: 0.72),
      shape: const StadiumBorder(),
      child: InkWell(
        customBorder: const StadiumBorder(),
        onTap: openDetails,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(
                Icons.alt_route_rounded,
                size: 16,
                color: colorScheme.onPrimaryContainer,
              ),
              const SizedBox(width: 6),
              Text(
                label,
                style: Theme.of(context).textTheme.labelMedium?.copyWith(
                  color: colorScheme.onPrimaryContainer,
                  fontWeight: FontWeight.w800,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

Future<void> showGatewayConnectionPathDetails({
  required BuildContext context,
  required GatewayConnectionPathSnapshot snapshot,
  P2pTunnelSnapshot? p2pTunnel,
  required String namespaceName,
  required VoidCallback onOpenDiagnostics,
  VoidCallback? onRetryDirect,
}) {
  return showAppModalBottomSheet<void>(
    context: context,
    showDragHandle: true,
    isScrollControlled: true,
    builder: (sheetContext) {
      final gatewayId = snapshot.gatewayId?.trim() ?? '';
      final baseUrl = snapshot.baseUrl?.trim() ?? '';
      final confirmedAt = snapshot.confirmedAt;
      return SettingsBottomSheetFrame(
        title: sheetContext.tr('连接详情'),
        subtitle: switch (snapshot.kind) {
          GatewayConnectionPathKind.relay => sheetContext.tr(
            '当前通过 rCodex 中继服务器连接 Gateway。',
          ),
          GatewayConnectionPathKind.p2pDirect => sheetContext.tr(
            '当前已通过端到端加密 P2P 隧道直连 Gateway。',
          ),
          _ => null,
        },
        child: SettingsPanel(
          children: [
            SettingsInfoRow(
              icon: Icons.route_outlined,
              title: sheetContext.tr('当前连接'),
              value: gatewayConnectionPathLabel(snapshot.kind),
            ),
            if (p2pTunnel != null &&
                (p2pTunnel.isConnected ||
                    p2pTunnel.state == P2pTunnelState.connecting ||
                    p2pTunnel.state == P2pTunnelState.reconnecting ||
                    p2pTunnel.exhausted)) ...[
              const SettingsItemGap(),
              SettingsInfoRow(
                icon: Icons.vpn_lock_outlined,
                title: sheetContext.tr('P2P 隧道'),
                value: p2pTunnel.isConnected
                    ? <String>[
                        sheetContext.tr('已连接'),
                        if (p2pTunnel.peerFamily != null)
                          p2pTunnel.peerFamily == P2pCandidateFamily.ipv6
                              ? 'IPv6'
                              : 'IPv4',
                        if (p2pTunnel.rttMs != null) '${p2pTunnel.rttMs} ms',
                      ].join(' · ')
                    : (p2pTunnel.exhausted
                          ? sheetContext.tr('暂不可用（已切中继）')
                          : sheetContext.tr('打洞进行中…')),
              ),
            ],
            const SettingsItemGap(),
            SettingsInfoRow(
              icon: Icons.layers_outlined,
              title: sheetContext.tr('空间'),
              value: namespaceName,
            ),
            if (gatewayId.isNotEmpty) ...[
              const SettingsItemGap(),
              SettingsInfoRow(
                icon: Icons.dns_outlined,
                title: sheetContext.tr('Gateway ID'),
                value: gatewayId,
              ),
            ],
            if (baseUrl.isNotEmpty &&
                snapshot.kind != GatewayConnectionPathKind.p2pDirect) ...[
              const SettingsItemGap(),
              SettingsInfoRow(
                icon: Icons.link_rounded,
                title: sheetContext.tr('实际地址'),
                value: baseUrl,
              ),
            ],
            if (confirmedAt != null) ...[
              const SettingsItemGap(),
              SettingsInfoRow(
                icon: Icons.schedule_rounded,
                title: sheetContext.tr('本次连接时间'),
                value: _formatDateTime(confirmedAt),
              ),
            ],
            if (snapshot.kind == GatewayConnectionPathKind.relay &&
                onRetryDirect != null) ...[
              const SettingsItemGap(),
              SettingsActionRow(
                icon: Icons.refresh_rounded,
                title: sheetContext.tr('重试直连'),
                onTap: () {
                  Navigator.of(sheetContext).pop();
                  onRetryDirect();
                },
              ),
            ],
            const SettingsItemGap(),
            SettingsActionRow(
              icon: Icons.health_and_safety_outlined,
              title: sheetContext.tr('连接诊断'),
              subtitle: sheetContext.tr('检查 Gateway 服务和当前连接状态'),
              onTap: () {
                Navigator.of(sheetContext).pop();
                onOpenDiagnostics();
              },
            ),
          ],
        ),
      );
    },
  );
}

String _formatDateTime(DateTime value) {
  final local = value.toLocal();
  return '${local.year}-${local.month.toString().padLeft(2, '0')}-'
      '${local.day.toString().padLeft(2, '0')} '
      '${local.hour.toString().padLeft(2, '0')}:'
      '${local.minute.toString().padLeft(2, '0')}';
}
