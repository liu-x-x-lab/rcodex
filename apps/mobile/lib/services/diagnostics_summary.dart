import 'dart:convert';

import '../l10n/app_text.dart';
import '../models/diagnostics_info.dart';
import 'gateway_connection_path_tracker.dart';
import 'gateway_connection_quality.dart';
import 'p2p_probe_service.dart';
import 'p2p_tunnel_service.dart';

String _version(String? value) =>
    value != null &&
        value.length <= 48 &&
        RegExp(r'^\d{1,5}\.\d{1,5}\.\d{1,5}(?:\+\d{1,8})?$').hasMatch(value)
    ? value
    : AppText.current('未提供');

/// 摘要从允许字段重新构建，不对原始日志做字符串替换后复制。
String buildDiagnosticsSummary({
  String? appVersion,
  DiagnosticsInfoModel? diagnostics,
  required ConnectionQualitySnapshot quality,
  GatewayConnectionPathKind pathKind = GatewayConnectionPathKind.unknown,
  P2pProbeResult? p2pProbe,
  P2pTunnelSnapshot? p2pTunnel,
}) {
  final lines = <String>[
    'rCodex ${AppText.current('诊断摘要')}',
    'App: ${_version(appVersion)}',
    'Gateway: ${_version(diagnostics?.gatewayVersion)}',
    '${AppText.current('连接方式')}: ${AppText.current(switch (pathKind) {
      GatewayConnectionPathKind.lanDirect => '局域网直连',
      GatewayConnectionPathKind.p2pDirect => 'P2P 加密直连',
      GatewayConnectionPathKind.primaryDirect => '直接连接',
      GatewayConnectionPathKind.relay => '中继连接',
      GatewayConnectionPathKind.unknown => '未提供',
    })}',
    '${AppText.current('最近网络状态')}: ${AppText.current(switch (quality.reachable) {
      true => '可达',
      false => '最近请求失败',
      null => '尚无记录',
    })}',
    '${AppText.current('最近成功请求')}: ${quality.lastSuccessAt?.toUtc().toIso8601String() ?? AppText.current('未提供')}',
    '${AppText.current('异常断线 / 自动重连')}: ${quality.disconnects} / ${quality.reconnects}',
  ];
  if (p2pProbe != null) {
    final pathLabel = switch (p2pProbe.hitPath) {
      P2pHitPath.ipv6Direct => AppText.current('IPv6 直连'),
      P2pHitPath.ipv4HolePunch => AppText.current('IPv4 打洞'),
      P2pHitPath.lanDirect => AppText.current('局域网直连'),
      P2pHitPath.unknown => AppText.current('未知路径'),
    };
    final detail = p2pProbe.success
        ? pathLabel
        : (p2pProbe.failureCode ?? 'unknown');
    lines.add(
      '${AppText.current('P2P 直连探测')}: ${AppText.current(p2pProbe.success ? '打洞成功' : '未穿透')} ($detail)',
    );
    String natLabel(P2pNatType type) => switch (type) {
      P2pNatType.cone => AppText.current('锥形 NAT'),
      P2pNatType.symmetric => AppText.current('对称 NAT'),
      P2pNatType.unknown => AppText.current('未知'),
    };
    lines.add(
      '${AppText.current('NAT 类型')}: ${AppText.current('手机')} ${natLabel(p2pProbe.clientNatType)} · ${AppText.current('网关')} ${natLabel(p2pProbe.gatewayNatType)}',
    );
    if (p2pProbe.directRttMs != null || p2pProbe.relayRttMs != null) {
      final directStr =
          p2pProbe.directRttMs != null ? '${p2pProbe.directRttMs} ms' : '-';
      final relayStr =
          p2pProbe.relayRttMs != null ? '${p2pProbe.relayRttMs} ms' : '-';
      lines.add(
        '${AppText.current('直连 RTT / 控制面 RTT')}: $directStr / $relayStr',
      );
    }
  }
  if (p2pTunnel != null && p2pTunnel.state != P2pTunnelState.disconnected) {
    final stateStr = AppText.current(switch (p2pTunnel.state) {
      P2pTunnelState.connected => '已连接',
      P2pTunnelState.connecting => '连接中',
      P2pTunnelState.reconnecting => '重连中',
      P2pTunnelState.disconnected => '未连接',
    });
    final rttStr = p2pTunnel.rttMs != null ? '${p2pTunnel.rttMs} ms' : '-';
    final familyStr = p2pTunnel.peerFamily == null
        ? null
        : (p2pTunnel.peerFamily == P2pCandidateFamily.ipv6 ? 'IPv6' : 'IPv4');
    final tunnelParts = <String>[
      stateStr,
      ?familyStr,
      'RTT $rttStr',
      '${AppText.current('活跃流数')} ${p2pTunnel.activeStreamCount}',
    ];
    lines.add('${AppText.current('P2P 加密隧道')}: ${tunnelParts.join(' · ')}');
  }
  const types = {
    'codex': 'Codex 官方',
    'openai-compatible': 'OpenAI 兼容',
    'claude-code': 'Claude Code',
    'pi-agent': 'PI Agent',
    'deepseek-harness': 'DeepSeek Harness',
  };
  final providers = diagnostics?.agentProviders.items.take(65).toList() ?? [];
  for (var i = 0; i < providers.length; i++) {
    final provider = providers[i];
    final type = provider.type.length > 64 ? null : types[provider.type];
    lines.add(
      'Provider ${i + 1} (${AppText.current(type ?? '其他类型')}): ${AppText.current(!provider.enabled
          ? '未启用'
          : provider.configured
          ? '配置完整'
          : '需要配置')}',
    );
  }
  for (final error in quality.errors.take(10)) {
    final status = error.statusCode;
    final id = safeDiagnosticRequestId(error.requestId);
    lines.add(
      '${error.at.toUtc().toIso8601String()} ${safeDiagnosticErrorCode(error.code)}${status != null && status >= 100 && status <= 599 ? ' HTTP $status' : ''}${id == null ? '' : ' requestId=$id'}',
    );
  }
  final buffer = StringBuffer();
  var bytes = 0;
  for (final line in lines) {
    final size = utf8.encode(line).length + 1;
    if (bytes + size > 8192 - 100) {
      buffer.writeln(AppText.current('摘要已截断'));
      break;
    }
    bytes += size;
    buffer.writeln(line);
  }
  return buffer.toString();
}
