import 'dart:async';
import 'package:flutter/foundation.dart';
import '../../../models/taskbot.dart';
import '../../../models/runtime_model_catalog.dart';
import '../../../models/session_provider_model_selection.dart';

class TaskBotModelConfigController extends ChangeNotifier {
  TaskBotModelConfigController({
    required this.bot,
    required this.peek,
    required this.load,
    required this.save,
    required this.onSaved,
    required this.sending,
    required this.menuOpen,
    required this.openMenu,
    required this.closeMenu,
    required this.errorToast,
  });
  final TaskBotModel Function() bot;
  final RuntimeModelCatalogModel? Function() peek;
  final Future<RuntimeModelCatalogModel> Function({bool forceRefresh}) load;
  final Future<TaskBotModel> Function({
    required String provider,
    String? providerConfigId,
    String? model,
    String? reasoningEffort,
  })
  save;
  final ValueChanged<TaskBotModel> onSaved;
  final bool Function() sending;
  final bool Function() menuOpen;
  final VoidCallback openMenu;
  final VoidCallback closeMenu;
  final ValueChanged<String> errorToast;

  bool _disposed = false;
  void _change(VoidCallback update) {
    if (_disposed) return;
    update();
    notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    cancelModelCloseTimer();
    modelSelection.dispose();
    super.dispose();
  }

  int _catalogSerial = 0;
  bool get savingModel => savingSelection != null;
  String? _resolvedProviderConfigId;
  RuntimeModelCatalogModel? modelCatalog;
  RuntimeModelProviderModel? catalogProvider;
  SessionProviderModelSelection? savingSelection;
  bool menuVisible = false;
  void setMenuVisible(bool value) {
    if (!_disposed && value != menuVisible) _change(() => menuVisible = value);
  }

  bool openingPicker = false;
  bool refreshingCatalog = false;
  final ValueNotifier<SessionProviderModelSelection?> modelSelection =
      ValueNotifier<SessionProviderModelSelection?>(null);
  Timer? _modelCloseTimer;
  int _modelSelectionGeneration = 0;
  Future<bool>? activeSaveFuture;
  String? get effectiveProviderConfigId {
    final fromBot = bot().providerConfigId?.trim();
    if (fromBot != null && fromBot.isNotEmpty) return fromBot;
    final resolved = _resolvedProviderConfigId?.trim();
    return (resolved != null && resolved.isNotEmpty) ? resolved : null;
  }

  void seedProviderCatalogFromCache() {
    if (_disposed) return;
    _resolvedProviderConfigId = bot().providerConfigId;
    _resolveCatalog(peek());
  }

  void _resolveCatalog(RuntimeModelCatalogModel? catalog) {
    final id = effectiveProviderConfigId;
    catalogProvider = catalog?.providerConfig(
      id,
      fallbackProvider: id == null ? bot().provider : null,
    );
    _resolvedProviderConfigId = id ?? catalogProvider?.providerConfigId;
  }

  (String, String?, String?, String?) _runtime(TaskBotModel bot) =>
      (bot.provider, bot.providerConfigId, bot.model, bot.reasoningEffort);

  Future<void> warmProviderModelCatalog() async {
    if (_disposed || refreshingCatalog || openingPicker) return;
    final serial = ++_catalogSerial;
    final runtime = _runtime(bot());
    try {
      final catalog = await load();
      if (!_disposed &&
          serial == _catalogSerial &&
          runtime == _runtime(bot()) &&
          !openingPicker &&
          !savingModel) {
        _change(() {
          modelCatalog = catalog;
          _resolveCatalog(catalog);
        });
      }
    } catch (_) {
      // 预热失败后仍可点开重试。
    }
  }

  void cancelModelCloseTimer() {
    _modelCloseTimer?.cancel();
    _modelCloseTimer = null;
    _modelSelectionGeneration += 1;
  }

  bool _hasEnabledProviders(RuntimeModelCatalogModel catalog) =>
      catalog.providers.any(
        (p) =>
            p.enabled &&
            (p.models.isNotEmpty || p.defaultModelSource == 'runtime-default'),
      );

  void _openModelMenu(RuntimeModelCatalogModel catalog) {
    if (_disposed || sending()) return;
    ++_catalogSerial;
    cancelModelCloseTimer();
    _change(() {
      modelCatalog = catalog;
      _resolveCatalog(catalog);
      openingPicker = false;
    });
    modelSelection.value = _confirmedSelection();
    if (!menuOpen()) {
      openMenu();
    }
  }

  Future<void> chooseModel() async {
    if (_disposed || sending()) return;
    if (menuOpen()) {
      closeMenu();
      return;
    }
    if (openingPicker || refreshingCatalog || savingModel) return;

    final cached = modelCatalog;
    if (cached != null && _hasEnabledProviders(cached)) {
      _openModelMenu(cached);
      return;
    }
    _change(() => openingPicker = true);
    try {
      final catalog = await load();
      if (_disposed || sending()) return;
      if (!_hasEnabledProviders(catalog)) {
        errorToast('没有可用的模型');
        return;
      }
      _openModelMenu(catalog);
    } catch (error) {
      if (!_disposed) {
        errorToast(error.toString());
      }
    } finally {
      if (!_disposed && openingPicker) {
        _change(() => openingPicker = false);
      }
    }
  }

  Future<void> refreshModelCatalog() async {
    if (_disposed ||
        refreshingCatalog ||
        openingPicker ||
        savingModel ||
        sending()) {
      return;
    }

    ++_catalogSerial;
    _change(() => refreshingCatalog = true);
    try {
      final catalog = await load(forceRefresh: true);
      if (_disposed) return;
      _change(() {
        modelCatalog = catalog;
        _resolveCatalog(catalog);
        refreshingCatalog = false;
      });
      if (!savingModel) {
        modelSelection.value = _confirmedSelection();
      }
    } catch (error) {
      if (!_disposed) {
        _change(() => refreshingCatalog = false);
        errorToast(error.toString());
      }
    }
  }

  void _scheduleModelAutoClose() {
    cancelModelCloseTimer();
    final generation = _modelSelectionGeneration;
    var feedbackElapsed = false;
    final pendingSave = activeSaveFuture;
    var saveFinished = pendingSave == null;
    var saveSucceeded = pendingSave == null;

    void tryClose() {
      if (_disposed || generation != _modelSelectionGeneration) {
        return;
      }
      if (feedbackElapsed && saveFinished && saveSucceeded && menuOpen()) {
        closeMenu();
      }
    }

    // 无推理档位模型保留约 120ms 选中高亮反馈，再交由 MenuAnchor 平滑收起。
    _modelCloseTimer = Timer(const Duration(milliseconds: 120), () {
      _modelCloseTimer = null;
      feedbackElapsed = true;
      tryClose();
    });

    if (pendingSave != null) {
      pendingSave.then((succeeded) {
        saveFinished = true;
        saveSucceeded = succeeded;
        tryClose();
      });
    }
  }

  void handleModelSelection(
    SessionProviderModelSelection next, {
    required bool closeAfterSelection,
  }) {
    final catalog = modelCatalog;
    if (_disposed || catalog == null) return;
    final latest = savingSelection;
    if (_selectionKey(next) ==
        (latest == null ? _confirmedKey : _selectionKey(latest))) {
      if (closeAfterSelection && menuOpen()) {
        _scheduleModelAutoClose();
      }
      return;
    }
    cancelModelCloseTimer();
    modelSelection.value = next;
    _change(() => savingSelection = next);
    if (latest == null) {
      activeSaveFuture = _saveSelections(catalog);
    }
    if (closeAfterSelection) {
      _scheduleModelAutoClose();
    }
  }

  SessionProviderModelSelection? _confirmedSelection() {
    final provider = catalogProvider;
    if (provider == null) return null;
    final model = provider.models
        .where((m) => m.id == (bot().model ?? provider.defaultModel))
        .firstOrNull;
    if (model == null) return null;
    return SessionProviderModelSelection(
      provider: provider,
      model: model,
      reasoningEffort: bot().reasoningEffort,
    );
  }

  (String, String?, String?, String?) get _confirmedKey => (
    bot().provider,
    effectiveProviderConfigId,
    bot().model,
    bot().reasoningEffort,
  );

  (String, String?, String?, String?) _selectionKey(
    SessionProviderModelSelection item,
  ) => (
    item.provider.provider,
    item.provider.providerConfigId,
    item.model.id.isEmpty ? null : item.model.id,
    item.reasoningEffort,
  );

  // 面板只负责发出选择。串行保存，等待期间仅保留最新意图，关闭面板不影响队列。
  Future<bool> _saveSelections(RuntimeModelCatalogModel catalog) async {
    var lastSucceeded = true;
    while (!_disposed) {
      final selection = savingSelection!;
      final key = _selectionKey(selection);
      if (key == _confirmedKey) {
        lastSucceeded = true;
        break;
      }
      final (provider, providerConfigId, model, reasoningEffort) = key;
      try {
        final updated = await save(
          provider: provider,
          providerConfigId: providerConfigId,
          model: model,
          reasoningEffort: reasoningEffort,
        );
        if (_disposed) return false;
        onSaved(updated);
        _resolvedProviderConfigId =
            updated.providerConfigId ?? providerConfigId;
        // 刷新可能在保存期间完成，优先使用最新目录解析已确认值。
        _resolveCatalog(modelCatalog ?? catalog);
        lastSucceeded = true;
      } catch (error) {
        if (_disposed) return false;
        lastSucceeded = false;
        errorToast(error.toString());
      }
      // A → B → A 只需第一笔 A；失败也只回退当前选择，不覆盖更新的草稿。
      if (_selectionKey(savingSelection!) == key) break;
    }
    if (_disposed) return false;
    modelSelection.value = _confirmedSelection();
    activeSaveFuture = null;
    _change(() {
      savingSelection = null;
    });
    if (!lastSucceeded) {
      cancelModelCloseTimer();
    }
    return lastSucceeded;
  }
}
