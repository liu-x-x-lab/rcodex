import '../../../models/auth_config.dart';
import '../../../models/botgroup.dart';
import '../../../models/runtime_model_catalog.dart';
import '../../../services/agent_provider_repository.dart';
import '../../../services/gateway_api.dart';
import '../../shared/state/target_controller.dart';
import 'package:flutter/widgets.dart';
export '../../../services/gateway_api.dart' show GatewayApi;
export '../../../services/agent_provider_repository.dart'
    show AgentProviderRepository;

class BotGroupSettingsController extends TargetController {
  BotGroupSettingsController({
    required this.config,
    required this.gatewayApi,
    required this.repo,
    required this.saved,
    required this.failure,
  });
  final AuthConfig config;
  final GatewayApi gatewayApi;
  bool loading = false;
  bool saving = false;
  String? error;
  List<RuntimeModelProviderModel> catalogProviders = const [];
  String? providerConfigId;
  String? model;
  (String?, String?) initial = (null, null);
  final AgentProviderRepository repo;
  final VoidCallback saved;
  final ValueChanged<String> failure;
  @override
  void onStart() {
    load();
  }

  Future<void> load() async {
    if (!active || loading || saving) return;
    change(() {
      loading = true;
      error = null;
    });
    try {
      final results = await Future.wait<Object>([
        repo.loadModelCatalog(config),
        gatewayApi.fetchBotGroupSettings(config),
      ]);
      if (!active) return;
      final catalog = results[0] as RuntimeModelCatalogModel;
      final settings = results[1] as BotGroupGlobalSettingsModel;
      change(() {
        catalogProviders = catalog.providers;
        providerConfigId = settings.autoRouteProviderConfigId;
        model = settings.autoRouteModel;
        initial = (providerConfigId, model);
      });
    } catch (error) {
      if (!active) return;
      change(() {
        this.error = error.toString().replaceFirst('Exception: ', '');
      });
    } finally {
      if (active) change(() => loading = false);
    }
  }

  Future<void> save() async {
    if (!active || loading || saving) return;
    change(() => saving = true);
    try {
      final updated = await gatewayApi.updateBotGroupSettings(
        config,
        autoRouteProviderConfigId: providerConfigId,
        autoRouteModel: model,
      );
      if (!active) return;
      change(() {
        providerConfigId = updated.autoRouteProviderConfigId;
        model = updated.autoRouteModel;
        initial = (providerConfigId, model);
      });
      saved();
    } catch (error) {
      if (active) failure(error.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (active) change(() => saving = false);
    }
  }
}
