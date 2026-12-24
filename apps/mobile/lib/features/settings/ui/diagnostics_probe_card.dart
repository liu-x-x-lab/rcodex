part of '../../../screens/diagnostics_screen.dart';

extension on _DiagnosticsScreenState {
  String _hitPathLabel(BuildContext context, P2pHitPath path) {
    return switch (path) {
      P2pHitPath.ipv6Direct => context.tr('IPv6 直连'),
      P2pHitPath.ipv4HolePunch => context.tr('IPv4 打洞'),
      P2pHitPath.lanDirect => context.tr('局域网直连'),
      P2pHitPath.unknown => context.tr('未知路径'),
    };
  }

  String _natTypeLabel(BuildContext context, P2pNatType type) {
    return switch (type) {
      P2pNatType.cone => context.tr('锥形 NAT'),
      P2pNatType.symmetric => context.tr('对称 NAT'),
      P2pNatType.unknown => context.tr('未知'),
    };
  }

  String _failureReasonLabel(BuildContext context, P2pProbeResult result) {
    return switch (result.failureReason) {
      P2pFailureReason.stunBlocked => context.tr('本地 UDP 或 STUN 探测受阻（疑似禁 UDP）'),
      P2pFailureReason.gatewayStunFailed => context.tr('服务端侧 STUN 探测失败'),
      P2pFailureReason.punchTimeout => context.tr('打洞超时，疑似对称 NAT 或防火墙拦截'),
      P2pFailureReason.busy => context.tr('服务端探测并发忙，请稍后重试'),
      P2pFailureReason.signalFailed =>
        (result.errorMessage?.trim().isNotEmpty ?? false)
            ? result.errorMessage!
            : context.tr('信令协商失败，请检查服务端连接'),
      null => context.tr('探测未穿透'),
    };
  }

  Widget _buildP2pProbeCard(BuildContext context) {
    final result = _c.p2pResult;
    final directStr = result?.directRttMs != null
        ? '${result!.directRttMs} ms'
        : '—';
    final relayStr = result?.relayRttMs != null
        ? '${result!.relayRttMs} ms'
        : '—';

    return AnimatedBuilder(
      animation: Listenable.merge(<Listenable>[_c.p2pTunnel, _c.pathTracker]),
      builder: (context, _) {
        final tracker = _c.pathTracker;
        final pathKind = tracker.matches(widget.config)
            ? tracker.value.kind
            : GatewayConnectionPathKind.unknown;
        final isLanDirect = pathKind == GatewayConnectionPathKind.lanDirect;
        final tunnel = _c.p2pTunnel.snapshot;
        final matchesTunnel =
            tunnel.configIdentity == _c.p2pTunnel.identityFor(widget.config);
        final tunnelStateLabel = switch (matchesTunnel
            ? tunnel.state
            : P2pTunnelState.disconnected) {
          P2pTunnelState.connected => context.tr('已连接'),
          P2pTunnelState.connecting => context.tr('连接中'),
          P2pTunnelState.reconnecting => context.tr('重连中'),
          P2pTunnelState.disconnected => context.tr('未连接'),
        };
        final tunnelRttStr = matchesTunnel && tunnel.rttMs != null
            ? '${tunnel.rttMs} ms'
            : '—';
        final tunnelStreams = matchesTunnel ? tunnel.activeStreamCount : 0;
        final tunnelFamilyLabel = matchesTunnel && tunnel.peerFamily != null
            ? (tunnel.peerFamily == P2pCandidateFamily.ipv6 ? 'IPv6' : 'IPv4')
            : null;

        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const SettingsSectionGap(),
            SettingsSectionLabel(context.tr('P2P 直连探测')),
            SettingsPanel(
              children: [
                SettingsInfoRow(
                  icon: Icons.vpn_lock_outlined,
                  title: context.tr('隧道状态'),
                  value: tunnelFamilyLabel == null
                      ? tunnelStateLabel
                      : '$tunnelStateLabel · $tunnelFamilyLabel',
                ),
                SettingsInfoRow(
                  icon: Icons.network_ping_rounded,
                  title: context.tr('隧道 RTT'),
                  value: tunnelRttStr,
                ),
                SettingsInfoRow(
                  icon: Icons.swap_calls_rounded,
                  title: context.tr('活跃流数'),
                  value: '$tunnelStreams',
                ),
                if (result != null) ...[
                  SettingsInfoRow(
                    icon: result.success
                        ? Icons.check_circle_outline_rounded
                        : Icons.info_outline_rounded,
                    title: context.tr('探测结果'),
                    value: context.tr(result.success ? '打洞成功' : '未穿透，当前走中继保底'),
                  ),
                  if (result.success)
                    SettingsInfoRow(
                      icon: Icons.route_rounded,
                      title: context.tr('命中方式'),
                      value: _hitPathLabel(context, result.hitPath),
                    ),
                  SettingsInfoRow(
                    icon: Icons.hub_outlined,
                    title: context.tr('NAT 类型'),
                    value:
                        '${context.tr('手机')} ${_natTypeLabel(context, result.clientNatType)} · ${context.tr('网关')} ${_natTypeLabel(context, result.gatewayNatType)}',
                  ),
                  SettingsInfoRow(
                    icon: Icons.speed_rounded,
                    title: context.tr('直连 RTT / 控制面 RTT'),
                    value: '$directStr / $relayStr',
                  ),
                  if (!result.success)
                    SettingsInfoRow(
                      icon: Icons.warning_amber_rounded,
                      title: context.tr('失败原因'),
                      value: _failureReasonLabel(context, result),
                    ),
                ],
                SettingsFormBlock(
                  child: Wrap(
                    spacing: 10,
                    runSpacing: 10,
                    children: [
                      FilledButton.tonalIcon(
                        key: const ValueKey('diagnostics-p2p-probe-button'),
                        onPressed: (_c.probingP2p || isLanDirect)
                            ? null
                            : _probe,
                        icon: _c.probingP2p
                            ? const SizedBox(
                                width: 16,
                                height: 16,
                                child: CircularProgressIndicator(
                                  strokeWidth: 2,
                                ),
                              )
                            : const Icon(Icons.radar_rounded),
                        label: Text(
                          context.tr(
                            _c.probingP2p
                                ? '正在探测 P2P…'
                                : (result == null ? '测试 P2P 打洞' : '重新探测 P2P'),
                          ),
                        ),
                      ),
                      if (P2pTunnelService.supportsAutoTunnel(widget.config))
                        FilledButton.tonalIcon(
                          key: const ValueKey(
                            'diagnostics-p2p-reconnect-button',
                          ),
                          onPressed:
                              (matchesTunnel &&
                                  tunnel.state == P2pTunnelState.connecting)
                              ? null
                              : () => _c.p2pTunnel.reconnectNow(widget.config),
                          icon: const Icon(Icons.refresh_rounded),
                          label: Text(context.tr('立即重连 P2P')),
                        ),
                    ],
                  ),
                ),
              ],
            ),
          ],
        );
      },
    );
  }
}
