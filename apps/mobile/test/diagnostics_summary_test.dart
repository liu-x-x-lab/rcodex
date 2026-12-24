import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/diagnostics_info.dart';
import 'package:remote_vibecoding_mobile/services/diagnostics_summary.dart';
import 'package:remote_vibecoding_mobile/services/gateway_connection_path_tracker.dart';
import 'package:remote_vibecoding_mobile/services/gateway_connection_quality.dart';
import 'package:remote_vibecoding_mobile/services/p2p_probe_service.dart';
import 'package:remote_vibecoding_mobile/services/p2p_tunnel_service.dart';

void main() {
  test('摘要白名单不包含名称、账号、地址、路径、原始异常与任意错误字符串', () {
    final diagnostics = DiagnosticsInfoModel.fromJson({
      'gatewayName': 'http://private-gateway/secret-key',
      'gatewayVersion': '1.5.10',
      'timestamp': '2026-10-06T10:00:00Z',
      'allowedFilesystemRoots': ['/private/user'],
      'agentProviders': {
        'items': [
          {
            'type': 'openai-compatible',
            'displayName': 'Bearer secret-key /private',
            'configured': true,
            'enabled': true,
            'status': 'ready',
          },
        ],
      },
    });
    final summary = buildDiagnosticsSummary(
      appVersion: '1.5.10+185',
      diagnostics: diagnostics,
      quality: ConnectionQualitySnapshot(
        errors: [
          DiagnosticHttpError(
            at: DateTime.utc(2026),
            code: 'secret-key',
            statusCode: 400,
            requestId: 'http://private-gateway',
          ),
          DiagnosticHttpError(
            at: DateTime.utc(2026),
            code: 'bad_request',
            statusCode: 400,
            requestId: '202610051110099030238458268d9d6QJNvRKLU',
          ),
        ],
      ),
    );
    expect(summary, contains('1.5.10+185'));
    expect(summary, contains('202610051110099030238458268d9d6QJNvRKLU'));
    for (final secret in ['private', 'secret-key', 'Bearer', 'http://']) {
      expect(summary, isNot(contains(secret)));
    }
    expect(utf8.encode(summary).length, lessThanOrEqualTo(8192));
  });
  test('缺少诊断快照仍能生成摘要，超长或恶意版本不回显', () {
    final summary = buildDiagnosticsSummary(
      appVersion: 'sk-secret',
      quality: const ConnectionQualitySnapshot(),
    );
    expect(summary, isNot(contains('sk-secret')));
    expect(summary, contains('未提供'));
  });

  test('摘要包含脱敏后的 P2P 探测结果与 RTT 对比且不回显 IP', () {
    final summarySuccess = buildDiagnosticsSummary(
      quality: const ConnectionQualitySnapshot(),
      p2pProbe: P2pProbeResult(
        success: true,
        hitPath: P2pHitPath.ipv4HolePunch,
        directRttMs: 19,
        relayRttMs: 68,
        stunHost: 'relay.private.local',
        clientNatType: P2pNatType.cone,
        gatewayNatType: P2pNatType.symmetric,
        testedAt: DateTime.utc(2026, 12, 8),
      ),
    );
    expect(summarySuccess, contains('打洞成功'));
    expect(summarySuccess, contains('IPv4 打洞'));
    expect(summarySuccess, contains('19 ms / 68 ms'));
    expect(summarySuccess, contains('NAT 类型: 手机 锥形 NAT · 网关 对称 NAT'));
    expect(summarySuccess, isNot(contains('relay.private.local')));

    final summaryFail = buildDiagnosticsSummary(
      quality: const ConnectionQualitySnapshot(),
      p2pProbe: P2pProbeResult(
        success: false,
        hitPath: P2pHitPath.unknown,
        relayRttMs: 55,
        failureReason: P2pFailureReason.punchTimeout,
        errorMessage: 'http://10.0.0.1:8787 raw',
        testedAt: DateTime.utc(2026, 12, 8),
      ),
    );
    expect(summaryFail, contains('未穿透'));
    expect(summaryFail, contains('punch_timeout'));
    expect(summaryFail, isNot(contains('10.0.0.1')));
  });

  test('摘要支持 P2P 加密直连通道与隧道脱敏状态', () {
    final summary = buildDiagnosticsSummary(
      quality: const ConnectionQualitySnapshot(),
      pathKind: GatewayConnectionPathKind.p2pDirect,
      p2pTunnel: const P2pTunnelSnapshot(
        state: P2pTunnelState.connected,
        localProxyBaseUrl: 'http://127.0.0.1:54321',
        localPort: 54321,
        rttMs: 18,
        activeStreamCount: 3,
      ),
    );
    expect(summary, contains('P2P 加密直连'));
    expect(summary, contains('P2P 加密隧道: 已连接 · RTT 18 ms · 活跃流数 3'));
    expect(summary, isNot(contains('54321')));

    final summaryWithFamily = buildDiagnosticsSummary(
      quality: const ConnectionQualitySnapshot(),
      pathKind: GatewayConnectionPathKind.p2pDirect,
      p2pTunnel: const P2pTunnelSnapshot(
        state: P2pTunnelState.connected,
        localProxyBaseUrl: 'http://127.0.0.1:54321',
        localPort: 54321,
        peerFamily: P2pCandidateFamily.ipv6,
        rttMs: 18,
        activeStreamCount: 3,
      ),
    );
    expect(
      summaryWithFamily,
      contains('P2P 加密隧道: 已连接 · IPv6 · RTT 18 ms · 活跃流数 3'),
    );
  });
}
