import 'dart:async';

import 'package:flutter/material.dart';

import '../theme/app_theme_tokens.dart';
import 'botgroup_settings_screen.dart';
import '../l10n/app_text.dart';
import '../models/agent_provider_config.dart';
import '../models/auth_config.dart';
import '../models/provider_presets.dart';
import '../models/runtime_settings.dart';
import '../widgets/agent_provider_card.dart';
import '../widgets/agent_provider_type_sheet.dart';
import '../widgets/app_floating_app_bar.dart';
import '../widgets/app_toast.dart';
import '../widgets/provider_preset_card.dart';
import '../widgets/provider_preset_quick_sheet.dart';
import '../widgets/settings_scaffold.dart';
import '../widgets/settings_ui.dart';
import 'agent_provider_edit_screen.dart';
import 'cli_runtime_screen.dart';
import 'codex_provider_import_screen.dart';
import '../features/providers/state/agent_provider_list_controller.dart';
import '../routing/app_router.dart';
part '../features/providers/ui/agent_provider_sections.dart';

class AgentProviderListScreen extends StatefulWidget {
  const AgentProviderListScreen({
    super.key,
    required this.namespaceId,
    required this.config,
    this.gatewayApi = const GatewayApi(),
    this.repository,
    this.loadRuntimes,
  });

  final String namespaceId;
  final AuthConfig config;
  final GatewayApi gatewayApi;
  final AgentProviderRepository? repository;
  final Future<List<ManagedRuntimeStatusModel>> Function(AuthConfig config)?
  loadRuntimes;

  @override
  State<AgentProviderListScreen> createState() =>
      _AgentProviderListScreenState();
}

class _AgentProviderListScreenState extends State<AgentProviderListScreen> {
  late AgentProviderListController _c;
  void _bind() {
    _c = AgentProviderListController(
      config: widget.config,
      gatewayApi: widget.gatewayApi,
      namespaceId: widget.namespaceId,
      repository:
          widget.repository ?? AgentProviderRepository(api: widget.gatewayApi),
      loadRuntimes: widget.loadRuntimes,
    );
    _c.load();
  }

  @override
  void initState() {
    super.initState();
    _bind();
  }

  @override
  void didUpdateWidget(covariant AgentProviderListScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.config != widget.config ||
        oldWidget.namespaceId != widget.namespaceId ||
        oldWidget.gatewayApi != widget.gatewayApi ||
        oldWidget.repository != widget.repository) {
      _c.dispose();
      _bind();
    }
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  Future<void> _openProvider({
    required AgentProviderType type,
    AgentProviderConfigModel? provider,
  }) async {
    final owner = _c;
    await AppRouter.pushPage<void>(
      context,
      (context) => AgentProviderEditScreen(
        namespaceId: widget.namespaceId,
        config: widget.config,
        repository: _c.repository,
        type: type,
        provider: provider,
      ),
    );
    if (!mounted || owner != _c) {
      return;
    }
    // 详情页可能切号、退出或重新授权，不再复用进入前的本地快照。
    if (type == AgentProviderType.codex) _c.clearQuota();
    final cached = _c.repository.peek(widget.namespaceId, widget.config);
    if (cached != null) {
      _c.applyCached(cached);
      unawaited(_c.loadAuxiliarySummaries(cached));
      unawaited(_c.loadQuota());
    } else {
      await _c.load(forceRefresh: true);
    }
  }

  Future<void> _openCliRuntimes() async {
    final owner = _c;
    await AppRouter.pushPage<void>(
      context,
      (context) => CliRuntimeScreen(
        config: widget.config,
        gatewayApi: widget.gatewayApi,
      ),
    );
    if (!mounted || owner != _c) return;
    unawaited(_c.loadAuxiliarySummaries(_c.providers));
  }

  Future<void> _openQuickPreset(ProviderPreset preset) async {
    final owner = _c;
    final result = await showProviderPresetQuickSheet(
      context,
      preset: preset,
      providers: _c.providers,
      namespaceId: widget.namespaceId,
      config: widget.config,
      repository: _c.repository,
    );
    if (!mounted || owner != _c || result == null) return;
    final cached = _c.repository.peek(widget.namespaceId, widget.config);
    if (cached != null) {
      _c.applyCached(cached);
    } else {
      await _c.load(forceRefresh: true);
    }
    if (!mounted || owner != _c) return;
    if (result.created.isNotEmpty) {
      final first = result.created.first;
      final summary = result.created.length == 1
          ? (first.syncedModelCount != null
                ? '${AppText.current('已启用并同步')} ${first.syncedModelCount} ${AppText.current('个模型')}'
                : AppText.current('已启用并接入'))
          : '${AppText.current('已接入')} ${result.created.length} ${AppText.current('个运行时')}';
      AppToast.show(
        context,
        '${preset.name}: $summary',
        tone: AppToastTone.success,
      );
    }
  }

  Future<void> _addProvider() async {
    final owner = _c;
    var importRequested = false;
    ProviderPreset? selected;
    AgentProviderConfigModel? existing;
    final config = widget.config;
    final namespace = widget.namespaceId;
    final type = await showAgentProviderTypeSheet(
      context,
      onImport: () => importRequested = true,
      catalog: Builder(
        builder: (route) => _buildPresetsSection(
          route,
          (preset) {
            selected = preset;
            Navigator.pop(route);
          },
          (provider) {
            existing = provider;
            Navigator.pop(route);
          },
        ),
      ),
    );
    if (!mounted || owner != _c) return;
    if (config != widget.config || namespace != widget.namespaceId) return;
    if (selected != null) return _openQuickPreset(selected!);
    if (existing != null) {
      return _openProvider(type: existing!.type, provider: existing);
    }
    if (importRequested) {
      final provider = await AppRouter.pushPage<AgentProviderConfigModel>(
        context,
        (_) => CodexProviderImportScreen(
          api: widget.gatewayApi,
          config: widget.config,
        ),
      );
      if (!mounted || owner != _c) return;
      await _c.load(forceRefresh: true);
      if (mounted && owner == _c && provider != null) {
        await _openProvider(type: provider.type, provider: provider);
      }
      return;
    }
    if (type == null || !mounted || owner != _c) {
      return;
    }
    await _openProvider(type: type);
  }

  @override
  Widget build(BuildContext context) =>
      ListenableBuilder(listenable: _c, builder: _content);
  Widget _content(BuildContext context, Widget? child) {
    final updatableCount = _c.runtimesById.values
        .where((r) => r.hasAvailableUpdate)
        .length;
    return SettingsScaffold(
      scrollBodyBehindAppBar: true,
      appBar: AppFloatingAppBar(
        title: Text(AppText.current('模型服务')),
        actions: [
          Stack(
            clipBehavior: Clip.none,
            children: [
              IconButton(
                key: const ValueKey('provider-list-cli-runtime-button'),
                tooltip: AppText.current('运行环境'),
                onPressed: _c.loading
                    ? null
                    : () => unawaited(_openCliRuntimes()),
                icon: const Icon(Icons.terminal_rounded),
              ),
              if (updatableCount > 0)
                Positioned(
                  top: 10,
                  right: 10,
                  child: Container(
                    width: 8,
                    height: 8,
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      color: context.appThemeTokens.warning,
                    ),
                  ),
                ),
            ],
          ),
          IconButton(
            key: const ValueKey('add-agent-provider-button'),
            tooltip: AppText.current('新增模型服务'),
            onPressed: _c.loading ? null : () => unawaited(_addProvider()),
            icon: const Icon(Icons.add_rounded),
          ),
        ],
      ),
      body: _buildBody(),
    );
  }
}
