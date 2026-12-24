import 'dart:async';
import '../../../features/providers/state/provider_quota_controller.dart';
import '../../../features/providers/state/provider_quota_actions.dart';
import '../../../utils/view_controller.dart';
import '../../../models/agent_provider_config.dart';
import '../../../models/antigravity_account.dart';
import '../../../models/auth_config.dart';
import '../../../models/provider_quota_summary.dart';
import '../../../models/runtime_settings.dart';
import '../../../services/agent_provider_repository.dart';
import '../../../services/gateway_api.dart';
import '../../../services/gateway_api_exception.dart';
export '../../../services/gateway_api.dart' show GatewayApi;
export '../../../services/agent_provider_repository.dart'
    show AgentProviderRepository;

class AgentProviderListController extends ViewController {
  AgentProviderListController({
    required this.config,
    required this.gatewayApi,
    required this.namespaceId,
    required this.repository,
    required this.loadRuntimes,
  });
  final AuthConfig config;
  final GatewayApi gatewayApi;
  final String namespaceId;
  final AgentProviderRepository repository;
  final Future<List<ManagedRuntimeStatusModel>> Function(AuthConfig)?
  loadRuntimes;
  List<AgentProviderConfigModel> providers = const [];
  Map<String, ManagedRuntimeStatusModel> runtimesById = const {};
  Map<String, AntigravityAccountState> antigravityByProviderId = const {};
  ProviderQuotaSummaryController? quota;
  Map<String, List<ProviderQuotaSummaryItem>> quotaByProvider = {};
  int _summarySeq = 0;
  int _loadSeq = 0;
  void clearQuota() {
    quota?.dispose();
    quota = null;
    quotaByProvider = {};
  }

  @override
  void dispose() {
    quota?.dispose();
    super.dispose();
  }

  // 所有启用的 Codex 卡片共享一次汇总请求，列表渲染不发网络请求。
  Future<void> loadQuota({bool refresh = false}) async {
    if (!providers.any((p) => p.enabled && p.type == AgentProviderType.codex)) {
      clearQuota();
      return;
    }
    final controller = quota ??= ProviderQuotaSummaryController(
      config: config,
      loader: repository.fetchProviderQuotaSummary,
    )..addListener(_updateQuota);
    await controller.load(refresh: refresh);
  }

  void _updateQuota() {
    final items = quota?.summary?.items ?? const <ProviderQuotaSummaryItem>[];
    final grouped = <String, List<ProviderQuotaSummaryItem>>{};
    for (final item in filterVisibleQuotaItems(items)) {
      if (item.providerType == 'codex' &&
          (item.kind == 'rate-limits' || item.error != null)) {
        (grouped[item.providerId] ??= []).add(item);
      }
    }
    update(() => quotaByProvider = grouped);
  }

  bool loading = true;
  String? error;

  Future<void> load({
    bool forceRefresh = false,
    bool refreshQuota = false,
  }) async {
    final seq = ++_loadSeq;
    if (mounted) {
      update(() {
        loading = providers.isEmpty;
        error = null;
      });
    }
    try {
      final result = await repository.load(
        namespaceId,
        config,
        forceRefresh: forceRefresh,
      );
      if (!mounted || seq != _loadSeq) {
        return;
      }
      update(() {
        providers = result;
        loading = false;
      });
      unawaited(loadAuxiliarySummaries(result));
      await loadQuota(refresh: refreshQuota);
    } on GatewayApiException catch (err) {
      if (!mounted || seq != _loadSeq) {
        return;
      }
      update(() {
        loading = false;
        error = err.message;
      });
    } catch (err) {
      if (!mounted || seq != _loadSeq) {
        return;
      }
      update(() {
        loading = false;
        error = err.toString().replaceFirst('Exception: ', '');
      });
    }
  }

  /// 静默补齐 AGY 多账号摘要与内置工具安装/升级状态；单个探针失败不影响主列表渲染。
  Future<void> loadAuxiliarySummaries(
    List<AgentProviderConfigModel> providers,
  ) async {
    final seq = _loadSeq;
    final summary = ++_summarySeq;
    final runtimesFuture =
        (loadRuntimes != null
                ? loadRuntimes!(config)
                : gatewayApi.fetchRuntimes(config))
            .then<List<ManagedRuntimeStatusModel>>((items) => items)
            .catchError((_) => const <ManagedRuntimeStatusModel>[]);

    final agyProviders = providers
        .where((p) => p.type == AgentProviderType.antigravity && p.enabled)
        .toList(growable: false);
    final agyFutures = agyProviders.map(
      (provider) => repository
          .antigravityAccount(config, provider.id)
          .then<MapEntry<String, AntigravityAccountState>?>(
            (raw) =>
                MapEntry(provider.id, AntigravityAccountState.fromJson(raw)),
          )
          .catchError((_) => null),
    );

    final runtimes = await runtimesFuture;
    final agyEntries = await Future.wait(agyFutures);
    if (!mounted || seq != _loadSeq || summary != _summarySeq) return;

    update(() {
      if (runtimes.isNotEmpty) {
        runtimesById = {for (final rt in runtimes) rt.id: rt};
      }
      final nextAgy = <String, AntigravityAccountState>{};
      for (final entry in agyEntries) {
        if (entry != null) {
          nextAgy[entry.key] = entry.value;
        }
      }
      antigravityByProviderId = nextAgy;
    });
  }

  void applyCached(List<AgentProviderConfigModel> cached) {
    // 编辑完成时使进入详情之前的请求失效。
    _loadSeq++;
    update(() {
      providers = cached;
      loading = false;
      error = null;
    });
  }
}
