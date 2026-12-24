import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:rcodex_protocol/models/taskbot.dart';
import 'package:rcodex_protocol/models/botgroup.dart';
import 'package:rcodex_protocol/models/token_usage_dashboard.dart';

/// 每个空间独立持有，切换时销毁旧实例，使旧请求和后续补刷同时失效。
class SessionsDrawerCatalogController extends ChangeNotifier {
  SessionsDrawerCatalogController({
    required this.namespaceId,
    required this.fetchBots,
    required this.fetchGroups,
    required this.fetchUsage,
    this.peekUsage,
    this.onBots,
    this.onGroups,
    this.onBotsUnavailable,
    this.onGroupsUnavailable,
    this.pinRevision,
    this.syncPins,
  });
  final String namespaceId;
  final Future<List<TaskBotModel>> Function() fetchBots;
  final Future<List<BotGroupModel>> Function() fetchGroups;
  final Future<TokenUsageDashboardModel> Function(bool) fetchUsage;
  final TokenUsageDashboardModel? Function()? peekUsage;
  final VoidCallback? onBotsUnavailable, onGroupsUnavailable;
  final ValueChanged<List<TaskBotModel>>? onBots;
  final ValueChanged<List<BotGroupModel>>? onGroups;
  final int Function()? pinRevision;
  final void Function(List<TaskBotModel>, int)? syncPins;
  final usage = ValueNotifier<TokenUsageDashboardModel?>(null);
  bool _disposed = false;
  bool loadingBots = false, loadingGroups = false, loadingUsage = false;
  bool botsLoaded = false, groupsLoaded = false, pinRefreshQueued = false;
  bool lastBotsLoadFailed = false, lastGroupsLoadFailed = false;
  List<TaskBotModel> _bots = const [];
  List<BotGroupModel> _groups = const [];
  List<TaskBotModel> get bots => _bots;
  List<BotGroupModel> get groups => _groups;
  final _deleted = <String>{};
  final _localBots = <String, TaskBotModel>{};
  final _snapshots = <String, List<TaskBotInteractionSnapshot>>{};

  Future<void> loadUsage({bool forceRefresh = false}) async {
    if (_disposed || loadingUsage) return;
    loadingUsage = true;
    try {
      usage.value = peekUsage?.call() ?? usage.value;
      notifyListeners();
      final data = await fetchUsage(forceRefresh);
      if (!_disposed) usage.value = data;
    } catch (_) {
      // 摘要失败时保留缓存，看板提供重试。
    } finally {
      loadingUsage = false;
      if (!_disposed) notifyListeners();
    }
  }

  Future<void>? _botsRequest;
  // 深链与抽屉共用在途请求，避免深链在列表返回前误判目标不存在。
  Future<void> loadBots() => _botsRequest ??= _loadBots().whenComplete(() {
    _botsRequest = null;
  });

  Future<void> _loadBots() async {
    if (_disposed || loadingBots) return;
    final revision = pinRevision?.call() ?? 0;
    loadingBots = true;
    notifyListeners();
    try {
      final data = await fetchBots();
      if (_disposed) return;
      // 请求期间的详情更新比该次快照新，按目标合并后再排序。
      final merged = _localBots.isEmpty
          ? data
          : [
              ..._localBots.values,
              for (final bot in data)
                if (!_localBots.containsKey(bot.id)) bot,
            ];
      _bots = List.unmodifiable(
        sortTaskBotsLikeConsole([
          for (final bot in merged)
            if (_snapshots[bot.id] case final snapshots?)
              snapshots.fold<TaskBotModel>(bot, updateBot)
            else
              bot,
        ]),
      );
      botsLoaded = true;
      lastBotsLoadFailed = false;
      syncPins?.call(_bots, revision);
      onBots?.call(_bots);
    } catch (_) {
      lastBotsLoadFailed = true;
      if (!_disposed) onBotsUnavailable?.call();
    } finally {
      _snapshots.clear();
      _localBots.clear();
      loadingBots = false;
      if (!_disposed) {
        notifyListeners();
        if (pinRefreshQueued || revision != (pinRevision?.call() ?? 0)) {
          pinRefreshQueued = false;
          if (!_disposed) await _loadBots();
        }
      }
    }
  }

  Future<void>? _groupsRequest;
  // 深链与抽屉共用在途请求，避免深链在列表返回前误判目标不存在。
  Future<void> loadGroups() =>
      _groupsRequest ??= _loadGroups().whenComplete(() {
        _groupsRequest = null;
      });

  Future<void> _loadGroups() async {
    if (_disposed || loadingGroups) return;
    loadingGroups = true;
    notifyListeners();
    try {
      final data = await fetchGroups();
      if (_disposed) return;
      _groups = List.unmodifiable(data.where((g) => !_deleted.contains(g.id)));
      groupsLoaded = true;
      lastGroupsLoadFailed = false;
      onGroups?.call(_groups);
    } catch (_) {
      lastGroupsLoadFailed = true;
      if (!_disposed) onGroupsUnavailable?.call();
    } finally {
      _deleted.clear();
      loadingGroups = false;
      if (!_disposed) notifyListeners();
    }
  }

  Future<BotGroupModel?> findGroup(String id) async {
    return (await findGroupResult(id)).item;
  }

  Future<({BotGroupModel? item, bool loadFailed})> findGroupResult(
    String id,
  ) async {
    final existing = _groups.where((g) => g.id == id).firstOrNull;
    if (existing != null) return (item: existing, loadFailed: false);
    await loadGroups();
    final matched = _groups.where((g) => g.id == id).firstOrNull;
    return (item: matched, loadFailed: matched == null && lastGroupsLoadFailed);
  }

  Future<TaskBotModel?> findBot(String id) async {
    return (await findBotResult(id)).item;
  }

  Future<({TaskBotModel? item, bool loadFailed})> findBotResult(
    String id,
  ) async {
    final existing = _bots.where((b) => b.id == id).firstOrNull;
    if (existing != null) return (item: existing, loadFailed: false);
    await loadBots();
    final matched = _bots.where((b) => b.id == id).firstOrNull;
    return (item: matched, loadFailed: matched == null && lastBotsLoadFailed);
  }

  void removeGroup(String id) {
    if (_disposed) return;
    if (loadingGroups) _deleted.add(id);
    _groups = List.unmodifiable(_groups.where((g) => g.id != id));
    notifyListeners();
  }

  void mergeBots(List<TaskBotModel> updates) {
    if (_disposed) return;
    if (loadingBots) {
      for (final bot in updates) {
        _localBots[bot.id] = bot;
        _snapshots.remove(bot.id);
      }
    }
    final ids = updates.map((b) => b.id).toSet();
    _bots = List.unmodifiable(
      sortTaskBotsLikeConsole([
        ...updates,
        ..._bots.where((b) => !ids.contains(b.id)),
      ]),
    );
    notifyListeners();
  }

  static TaskBotModel updateBot(
    TaskBotModel item,
    TaskBotInteractionSnapshot snapshot,
  ) {
    return snapshot.applyTo(item);
  }

  void applySnapshot(String id, TaskBotInteractionSnapshot snapshot) {
    if (_disposed) return;
    if (loadingBots) (_snapshots[id] ??= []).add(snapshot);
    _bots = List.unmodifiable(
      sortTaskBotsLikeConsole([
        for (final item in _bots)
          item.id == id ? updateBot(item, snapshot) : item,
      ]),
    );
    notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    usage.dispose();
    super.dispose();
  }
}
