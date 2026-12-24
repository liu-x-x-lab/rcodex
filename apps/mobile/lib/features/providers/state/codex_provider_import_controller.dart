import '../../../l10n/app_text.dart';
import '../../../models/agent_provider_config.dart';
import '../../../models/auth_config.dart';
import '../../../services/gateway_api.dart';
import '../../../services/gateway_api_exception.dart';
import '../../shared/state/target_controller.dart';
import 'package:flutter/widgets.dart';
export '../../../services/gateway_api.dart' show GatewayApi;

class CodexProviderImportController extends TargetController {
  CodexProviderImportController({
    required this.config,
    required this.api,
    required this.imported,
  });
  final AuthConfig config;
  final GatewayApi api;
  final text = TextEditingController();
  bool paste = false, busy = false, saving = false;
  List<Map<String, dynamic>> rows = [];
  Map<String, dynamic>? selected;
  String? message;

  final ValueChanged<AgentProviderConfigModel> imported;
  @override
  void onStart() {
    request();
  }

  @override
  void dispose() {
    if (!active) return;
    text.dispose();
    super.dispose();
  }

  void reset() {
    rows = [];
    selected = null;
    message = null;
  }

  Future<void> request({bool confirm = false}) async {
    if (!active || busy || (confirm && selected == null)) return;
    change(() {
      busy = true;
      saving = confirm;
      message = null;
    });
    try {
      final result = await api.codexProviderImport(
        config,
        toml: paste ? text.text : null,
        key: confirm ? selected!['key'] as String : null,
        revision: confirm ? selected!['revision'] as String : null,
      );
      if (!active) return;
      if (confirm) {
        imported(
          AgentProviderConfigModel.fromJson(
            result['config'] as Map<String, dynamic>,
          ),
        );
        return;
      }
      change(() {
        rows = (result['candidates'] as List).cast<Map<String, dynamic>>();
        selected = rows.where((r) => r['reason'] == '').firstOrNull;
        if (rows.isEmpty) message = '未发现自定义 Provider';
      });
    } catch (e) {
      if (active) {
        change(() {
          reset();
          message = e is GatewayApiException
              ? e.message
              : AppText.current('导入 Provider 失败');
        });
      }
    } finally {
      if (active) {
        change(() {
          busy = false;
          saving = false;
        });
      }
    }
  }
}
