import '../../../di/app_scope.dart';
import 'dart:async';

import 'package:flutter/material.dart';

import '../../../l10n/app_text.dart';
import '../../../models/agent_provider_config.dart';
import '../../../models/auth_config.dart';
import '../../../models/runtime_model_catalog.dart';

import '../../../theme/app_settings_style.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/agent_provider_card.dart';
import '../../../widgets/app_modal_bottom_sheet.dart';
import '../../../widgets/app_sheet_content.dart';
import '../../../widgets/session_provider_model_picker.dart';
import '../../../widgets/session_provider_text_button.dart';

import '../../../models/session_provider_selection.dart';
export '../../../models/session_provider_selection.dart';

import '../state/session_provider_access.dart';

part 'session_provider_items.dart';

class SessionProviderSelector extends StatefulWidget {
  const SessionProviderSelector({
    super.key,
    required this.namespaceId,
    required this.config,
    required this.repository,
    required this.selectedProvider,
    required this.onChanged,
    required this.onReadyChanged,
    this.selectedProviderConfigId,
    this.enabled = true,
    this.compact = false,
    this.textOnly = false,
    this.sessionType = 'development',
    this.selectedModel,
    this.loadModelCatalog,
  });

  final String namespaceId;
  final AuthConfig config;
  final SessionProviderRepository repository;
  final String selectedProvider;
  final String? selectedProviderConfigId;
  final ValueChanged<SessionProviderSelection> onChanged;
  final ValueChanged<bool> onReadyChanged;
  final bool enabled;
  final bool compact;
  final bool textOnly;
  final String sessionType;
  final String? selectedModel;
  final Future<RuntimeModelCatalogModel> Function()? loadModelCatalog;

  @override
  State<SessionProviderSelector> createState() =>
      _SessionProviderSelectorState();
}

class _SessionProviderSelectorState extends State<SessionProviderSelector> {
  List<AgentProviderConfigModel> _providers = const [];
  bool _loading = true;
  String? _error;
  String? _selectedConfigId;
  int _loadGeneration = 0;
  bool _choosingModel = false;
  bool _modelPickerOpen = false;
  bool _modelLoadFailed = false;

  @override
  void initState() {
    super.initState();
    _selectedConfigId = widget.selectedProviderConfigId;
    final cached = widget.repository.peek(
      widget.namespaceId,
      widget.config,
      freshOnly: true,
    );
    if (cached != null) {
      // 先呈现有效缓存，不闪回加载占位；选择与就绪仍由本次 load 确认。
      _providers = _availableProviders(cached);
      _selectedConfigId =
          resolveSessionProvider(
            _providers,
            allProviders: cached,
            selectedProvider: widget.selectedProvider,
            selectedConfigId: _selectedConfigId,
          )?.id ??
          _selectedConfigId;
      _loading = false;
    }
    unawaited(_load(keepVisible: cached != null));
  }

  @override
  void didUpdateWidget(covariant SessionProviderSelector oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.namespaceId != widget.namespaceId ||
        oldWidget.config.baseUrl != widget.config.baseUrl ||
        oldWidget.config.lanBaseUrl != widget.config.lanBaseUrl ||
        oldWidget.config.connectionMode != widget.config.connectionMode ||
        oldWidget.config.username != widget.config.username ||
        oldWidget.config.token != widget.config.token ||
        oldWidget.repository != widget.repository) {
      _selectedConfigId = widget.selectedProviderConfigId;
      _choosingModel = false;
      _modelPickerOpen = false;
      unawaited(_load(forceRefresh: true));
      return;
    }
    if (oldWidget.selectedProviderConfigId != widget.selectedProviderConfigId ||
        oldWidget.selectedProvider != widget.selectedProvider ||
        oldWidget.sessionType != widget.sessionType) {
      // 回填刚发给父级的选择不是一次新选择，避免二次加载和 ready 抖动。
      final selectionEcho =
          !_loading &&
          _error == null &&
          oldWidget.sessionType == widget.sessionType &&
          widget.selectedProviderConfigId == _selectedConfigId &&
          _providers.any(
            (provider) =>
                provider.id == _selectedConfigId &&
                provider.sessionProvider == widget.selectedProvider,
          );
      if (selectionEcho) return;
      _selectedConfigId = widget.selectedProviderConfigId;
      // “重新发起”回填会在当前页面替换选择；复用 30 秒缓存即可，无额外网络放大。
      unawaited(_load());
    }
  }

  List<AgentProviderConfigModel> _availableProviders(
    List<AgentProviderConfigModel> providers,
  ) => providers
      .where(
        (provider) =>
            provider.enabled &&
            provider.capabilities.supportsSessionType(widget.sessionType),
      )
      .toList(growable: false);

  Future<void> _load({
    bool forceRefresh = false,
    bool keepVisible = false,
  }) async {
    final generation = ++_loadGeneration;
    if (mounted) {
      setState(() {
        _loading = !keepVisible;
        _error = null;
      });
      AppScope.read(context).binding.addPostFrameCallback((_) {
        if (mounted && generation == _loadGeneration && _loading) {
          widget.onReadyChanged(false);
        }
      });
    }
    try {
      final providers = await widget.repository.load(
        widget.namespaceId,
        widget.config,
        forceRefresh: forceRefresh,
      );
      // 切换空间/认证/选择后，迟到的旧名单与错误都不能覆盖当前默认。
      if (!mounted || generation != _loadGeneration) {
        return;
      }
      final enabledProviders = _availableProviders(providers);
      final selected = resolveSessionProvider(
        enabledProviders,
        allProviders: providers,
        selectedProvider: widget.selectedProvider,
        selectedConfigId: _selectedConfigId,
      );
      setState(() {
        _providers = enabledProviders;
        _selectedConfigId = selected?.id ?? _selectedConfigId;
        _loading = false;
      });
      if (selected == null) {
        widget.onReadyChanged(false);
      } else {
        _emitProvider(selected);
        widget.onReadyChanged(true);
      }
    } on ProviderRequestException catch (error) {
      if (!mounted || generation != _loadGeneration) {
        return;
      }
      setState(() {
        _loading = false;
        _error = error.message;
      });
      widget.onReadyChanged(false);
    } catch (error) {
      if (!mounted || generation != _loadGeneration) {
        return;
      }
      setState(() {
        _loading = false;
        _error = error.toString().replaceFirst('Exception: ', '');
      });
      widget.onReadyChanged(false);
    }
  }

  Future<void> _chooseProvider() async {
    if (!widget.enabled || _providers.isEmpty || _choosingModel) {
      return;
    }
    if (widget.loadModelCatalog != null) {
      await _chooseProviderModel();
      return;
    }
    final generation = _loadGeneration;
    final selected = await showAppModalBottomSheet<AgentProviderConfigModel>(
      context: context,
      showDragHandle: true,
      builder: (context) => SafeArea(
        child: ListView(
          key: const ValueKey('session-provider-options'),
          shrinkWrap: true,
          padding: const EdgeInsets.fromLTRB(12, 0, 12, 16),
          children: [
            AppSheetHeader(
              title: context.tr('选择 Provider'),
              padding: const EdgeInsets.fromLTRB(8, 0, 8, 16),
            ),
            for (final provider in _providers)
              AppSheetOption(
                key: ValueKey('session-provider-option-${provider.id}'),
                leading: Icon(agentProviderTypeIcon(provider.type)),
                title: Text(provider.displayName),
                subtitle: Text(agentProviderTypeLabel(provider.type)),
                selected: provider.id == _selectedConfigId,
                onTap: () => Navigator.of(context).pop(provider),
              ),
          ],
        ),
      ),
    );
    if (selected == null || !mounted || generation != _loadGeneration) {
      return;
    }
    setState(() => _selectedConfigId = selected.id);
    _emitProvider(selected);
    widget.onReadyChanged(true);
  }

  Future<void> _chooseProviderModel() async {
    final generation = _loadGeneration;
    setState(() {
      _choosingModel = true;
      _modelLoadFailed = false;
    });
    try {
      final catalog = await widget.loadModelCatalog!();
      if (!mounted ||
          generation != _loadGeneration ||
          !widget.enabled ||
          ModalRoute.of(context)?.isCurrent == false) {
        return;
      }
      final availableIds = _providers.map((item) => item.id).toSet();
      final providers = catalog.providers
          .where(
            (item) =>
                item.enabled &&
                availableIds.contains(item.providerConfigId) &&
                item.capabilities.supportsSessionType(widget.sessionType),
          )
          .toList(growable: false);
      // 面板已可操作时停止入口的加载动画，避免被遮挡的进度指示器持续耗电。
      setState(() => _modelPickerOpen = true);
      final picked =
          await showAppModalBottomSheet<SessionProviderModelSelection>(
            context: context,
            isScrollControlled: true,
            showDragHandle: true,
            builder: (context) => SafeArea(
              top: false,
              child: LayoutBuilder(
                // 弹层外壳已经消耗键盘与安全区；用剩余约束避免列表被裁掉却无法滚达。
                builder: (context, constraints) => SessionProviderModelPicker(
                  providers: providers,
                  selectedProviderConfigId: _selectedConfigId,
                  selectedModel: widget.selectedModel,
                  maxHeight: constraints.maxHeight.clamp(0.0, 480.0),
                  onSelected: (selection) =>
                      Navigator.of(context).pop(selection),
                ),
              ),
            ),
          );
      if (picked == null || !mounted || generation != _loadGeneration) return;
      final provider = _providers
          .where((item) => item.id == picked.provider.providerConfigId)
          .firstOrNull;
      if (provider == null) return;
      setState(() => _selectedConfigId = provider.id);
      _emitProvider(provider, modelSelection: picked);
      widget.onReadyChanged(true);
    } catch (_) {
      if (mounted && generation == _loadGeneration) {
        setState(() => _modelLoadFailed = true);
      }
    } finally {
      if (mounted && generation == _loadGeneration) {
        setState(() {
          _choosingModel = false;
          _modelPickerOpen = false;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) => _buildSelector(context);
}
