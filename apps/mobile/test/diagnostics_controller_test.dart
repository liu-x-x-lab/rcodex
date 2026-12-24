import 'dart:async';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/di/app_scope.dart';
import 'package:remote_vibecoding_mobile/features/settings/state/diagnostics_controller.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/diagnostics_info.dart';

class _Api extends GatewayApi {
  final calls = <Completer<DiagnosticsInfoModel>>[];
  @override
  Future<DiagnosticsInfoModel> fetchDiagnostics(AuthConfig config) {
    final c = Completer<DiagnosticsInfoModel>();
    calls.add(c);
    return c.future;
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test('诊断刷新防重，失败可重试，释放后不再通知', () async {
    final api = _Api();
    final deps = AppDependencies.live();
    final c = DiagnosticsController(
      config: const AuthConfig(baseUrl: '', username: '', token: ''),
      gatewayApi: api,
      quality: deps.connectionQuality,
      p2pTunnel: deps.p2pTunnel,
      p2pService: P2pProbeService(gatewayApi: api),
      pathTracker: deps.connectionPathTracker,
    );
    final first = c.loadDiagnostics();
    await c.loadDiagnostics();
    expect(api.calls, hasLength(1));
    api.calls.first.completeError(Exception('offline'));
    await first;
    expect(c.errorMessage, 'offline');
    expect(c.loading, isFalse);
    final retry = c.loadDiagnostics();
    expect(api.calls, hasLength(2));
    c.dispose();
    api.calls.last.completeError(Exception('late'));
    await retry;
    expect(c.errorMessage, isNull);
  });
}
