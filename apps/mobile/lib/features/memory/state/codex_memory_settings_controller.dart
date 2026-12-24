import 'dart:async';
import '../../../l10n/app_text.dart';
import '../../../models/auth_config.dart';
import '../../../models/codex_memory_settings.dart';
import '../../../services/gateway_api.dart';
import '../../shared/state/target_controller.dart';
export '../../../services/gateway_api.dart' show GatewayApi;

class CodexMemorySettingsController extends TargetController {
  CodexMemorySettingsController({
    required this.config,
    required this.gatewayApi,
    required this.providerId,
  });
  final AuthConfig config;
  final GatewayApi gatewayApi;
  final String? providerId;
  GatewayApi get _api => gatewayApi.forProvider(providerId);
  CodexMemorySettingsModel? settings;
  bool loading = false;
  bool saving = false;
  bool resetting = false;
  String? message;
  bool messageIsError = false;
  @override
  void onStart() {
    load();
  }

  Future<void> load() async {
    if (!active || loading || saving || resetting) return;
    change(() => loading = true);
    try {
      final settings = await _api.fetchCodexMemorySettings(config);
      if (!active) return;
      change(() {
        this.settings = settings;
        loading = false;
        message = null;
      });
    } catch (error) {
      if (!active) return;
      change(() {
        loading = false;
        messageIsError = true;
        message = error.toString().replaceFirst('Exception: ', '');
      });
    }
  }

  Future<void> save(CodexMemorySettingsModel next) async {
    if (!active || loading || resetting || saving || !next.supported) return;
    final previous = settings;
    change(() {
      settings = next;
      saving = true;
      message = null;
    });
    try {
      final saved = await _api.saveCodexMemorySettings(config, next);
      if (!active) return;
      change(() {
        settings = saved;
        messageIsError = false;
        message = AppText.current('记忆设置已保存。');
      });
    } catch (error) {
      if (!active) return;
      change(() {
        settings = previous;
        messageIsError = true;
        message = error.toString().replaceFirst('Exception: ', '');
      });
    } finally {
      if (active) change(() => saving = false);
    }
  }

  Future<void> reset() async {
    if (!active || saving || resetting || loading) return;
    change(() {
      resetting = true;
      message = null;
    });
    try {
      await _api.resetCodexMemory(config);
      if (!active) return;
      change(() {
        messageIsError = false;
        message = AppText.current('会话记忆已清空。');
      });
    } catch (error) {
      if (!active) return;
      change(() {
        messageIsError = true;
        message = error.toString().replaceFirst('Exception: ', '');
      });
    } finally {
      if (active) change(() => resetting = false);
    }
  }
}
