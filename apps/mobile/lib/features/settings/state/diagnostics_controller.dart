import 'dart:async';
import '../../../utils/view_controller.dart';
import 'package:package_info_plus/package_info_plus.dart';
import '../../../models/auth_config.dart';
import '../../../models/diagnostics_info.dart';
import '../../../services/gateway_api.dart';
import '../../../services/gateway_connection_quality.dart';
import '../../../services/gateway_connection_path_tracker.dart';
import '../../../services/diagnostics_summary.dart';
import '../../../services/p2p_probe_service.dart';
import '../../../services/p2p_tunnel_service.dart';
export '../../../services/gateway_api.dart' show GatewayApi;
export '../../../services/gateway_connection_quality.dart'
    show GatewayConnectionQuality;
export '../../../services/gateway_connection_path_tracker.dart'
    show GatewayConnectionPathKind;
export '../../../services/demo/demo_http_helpers.dart'
    show demoUnavailableMessage;
export '../../../services/p2p_probe_service.dart'
    show
        P2pProbeService,
        P2pProbeResult,
        P2pCandidateFamily,
        P2pHitPath,
        P2pNatType,
        P2pFailureReason;
export '../../../services/p2p_tunnel_service.dart'
    show P2pTunnelService, P2pTunnelState;

class DiagnosticsController extends ViewController {
  DiagnosticsController({
    required this.config,
    required this.gatewayApi,
    required this.quality,
    required this.p2pTunnel,
    required this.p2pService,
    required this.pathTracker,
  });
  final AuthConfig config;
  final GatewayApi gatewayApi;
  final GatewayConnectionQuality quality;
  final P2pTunnelService p2pTunnel;
  final P2pProbeService p2pService;
  final GatewayConnectionPathTracker pathTracker;
  bool loading = true;
  bool _fetching = false;
  bool probingP2p = false;
  String? errorMessage;
  DiagnosticsInfoModel? diagnostics;
  P2pProbeResult? p2pResult;
  String? appVersion;
  Future<void> loadAppVersion() async {
    try {
      final info = await PackageInfo.fromPlatform();
      if (mounted) {
        update(
          () => appVersion =
              info.version +
              (info.buildNumber.isEmpty ? '' : '+${info.buildNumber}'),
        );
      }
    } catch (_) {
      // 平台未提供版本时保持未提供，不从 Gateway 版本猜 App 版本。
    }
  }

  String summary() {
    final tracker = pathTracker;
    return buildDiagnosticsSummary(
      appVersion: appVersion,
      diagnostics: diagnostics,
      quality: quality.snapshot(config),
      pathKind: tracker.matches(config)
          ? tracker.value.kind
          : GatewayConnectionPathKind.unknown,
      p2pProbe: p2pResult,
      p2pTunnel:
          p2pTunnel.snapshot.configIdentity == p2pTunnel.identityFor(config)
          ? p2pTunnel.snapshot
          : null,
    );
  }

  Future<void> loadDiagnostics() async {
    if (_fetching) return;
    _fetching = true;
    update(() {
      loading = true;
      errorMessage = null;
    });

    try {
      final diagnostics = await gatewayApi.fetchDiagnostics(config);

      if (!mounted) {
        return;
      }

      update(() {
        this.diagnostics = diagnostics;
      });
    } catch (error) {
      if (!mounted) {
        return;
      }

      update(() {
        errorMessage = error.toString().replaceFirst('Exception: ', '');
      });
    } finally {
      _fetching = false;
      if (mounted) {
        update(() {
          loading = false;
        });
      }
    }
  }

  Future<void> runP2pProbe() async {
    if (probingP2p) return;
    update(() {
      probingP2p = true;
    });
    try {
      final result = await p2pService.runProbe(config);
      if (!mounted) return;
      update(() {
        p2pResult = result;
      });
    } finally {
      if (mounted) {
        update(() {
          probingP2p = false;
        });
      }
    }
  }
}
