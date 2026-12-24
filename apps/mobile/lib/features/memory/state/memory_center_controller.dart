import 'dart:async';

import 'package:flutter/material.dart';
import '../../../models/auth_config.dart';
import '../../../models/memory_center.dart';
import '../../../services/gateway_api.dart';

class MemoryCenterController extends ChangeNotifier {
  MemoryCenterController(this.config, this.gatewayApi);
  final AuthConfig config;
  final GatewayApi gatewayApi;
  // 筛选切换和搜索输入立即淘汰旧页，包括防抖窗口内返回的请求。
  int _generation = 0;
  final _pending = <String>{};

  bool _disposed = false;
  void _update(VoidCallback change) {
    if (_disposed) return;
    change();
    notifyListeners();
  }

  final TextEditingController searchController = TextEditingController();
  Timer? _searchDebounce;

  bool loading = true;
  bool loadingMore = false;
  bool distilling = false;
  String? error;

  MemoryGovernanceStatusModel? status;
  OpenVikingComponentSnapshotModel? component;
  List<MemoryEntrySummaryModel> entries = const [];
  String? nextCursor;

  String scope = 'all';
  String statusFilter = 'active';
  String projectId = 'all';
  @override
  void dispose() {
    _disposed = true;
    _searchDebounce?.cancel();
    searchController.dispose();
    super.dispose();
  }

  Future<void> refreshAll() async {
    if (_disposed) return;
    _searchDebounce?.cancel();
    final generation = ++_generation;
    loadingMore = false;
    _update(() {
      loading = true;
      error = null;
    });
    try {
      final results = await Future.wait([
        gatewayApi.fetchMemoryGovernanceStatus(config),
        gatewayApi.fetchMemoryEntries(
          config,
          scope: scope,
          projectId: projectId,
          status: statusFilter,
          query: searchController.text,
        ),
        gatewayApi
            .fetchOpenVikingComponent(config, probe: false)
            .then<OpenVikingComponentSnapshotModel?>((v) => v)
            .catchError((_) => null),
      ]);
      if (_disposed || generation != _generation) return;
      final gov = results[0] as MemoryGovernanceStatusModel;
      final page = results[1] as MemoryEntryListPageModel;
      final comp = results[2] as OpenVikingComponentSnapshotModel?;
      _update(() {
        status = gov;
        entries = page.items;
        nextCursor = page.nextCursor;
        component = comp;
        loading = false;
      });
    } catch (exception) {
      if (_disposed || generation != _generation) return;
      _update(() {
        error = exception.toString().replaceFirst('Exception: ', '');
        loading = false;
      });
    }
  }

  Future<void> reloadEntries({bool reset = true}) async {
    if (_disposed ||
        (!reset && (loading || loadingMore || nextCursor == null))) {
      return;
    }
    _searchDebounce?.cancel();
    final generation = ++_generation;
    if (!reset) {
      _update(() {
        loadingMore = true;
        error = null;
      });
    }
    if (reset) {
      loadingMore = false;
      _update(() {
        loading = true;
        error = null;
      });
    }
    try {
      final page = await gatewayApi.fetchMemoryEntries(
        config,
        scope: scope,
        projectId: projectId,
        status: statusFilter,
        query: searchController.text,
        cursor: reset ? null : nextCursor,
      );
      if (_disposed || generation != _generation) return;
      _update(() {
        entries = reset ? page.items : [...entries, ...page.items];
        nextCursor = page.nextCursor;
        loading = false;
        loadingMore = false;
      });
    } catch (exception) {
      if (_disposed || generation != _generation) return;
      _update(() {
        error = exception.toString().replaceFirst('Exception: ', '');
        loading = false;
        loadingMore = false;
      });
    }
  }

  void onSearchChanged(String _) {
    ++_generation;
    loading = true;
    loadingMore = false;
    notifyListeners();
    _searchDebounce?.cancel();
    _searchDebounce = Timer(
      const Duration(milliseconds: 300),
      () => unawaited(reloadEntries(reset: true)),
    );
  }

  Future<void> togglePin(
    MemoryEntrySummaryModel entry,
    ValueChanged<String> success,
    ValueChanged<Object> failure,
  ) async {
    if (_disposed || !_pending.add(entry.id)) return;
    try {
      final updated = await gatewayApi.pinMemoryEntry(
        config,
        entry.id,
        pinned: !entry.pinned,
        version: entry.version,
      );
      if (_disposed) return;
      _update(() {
        entries = entries
            .map((e) => e.id == updated.id ? updated : e)
            .toList(growable: false);
      });
      unawaited(
        gatewayApi
            .fetchMemoryGovernanceStatus(config)
            .then((s) {
              if (!_disposed) _update(() => status = s);
            })
            .catchError((_) {}),
      );

      success(updated.pinned ? '已置顶记忆条目' : '已取消置顶');
    } catch (e) {
      if (!_disposed) failure(e);
    } finally {
      _pending.remove(entry.id);
    }
  }

  Future<void> deleteEntry(
    MemoryEntrySummaryModel entry,
    ValueChanged<String> success,
    ValueChanged<Object> failure,
  ) async {
    if (_disposed || !_pending.add(entry.id)) return;
    try {
      await gatewayApi.forgetMemoryEntry(
        config,
        entry.id,
        version: entry.version,
      );
      if (_disposed) return;
      success('已移入回收站');
      await refreshAll();
    } catch (e) {
      if (!_disposed) failure(e);
    } finally {
      _pending.remove(entry.id);
    }
  }

  Future<void> distill(
    ValueChanged<String> success,
    ValueChanged<Object> failure,
  ) async {
    if (_disposed) return;
    if (distilling) return;
    _update(() => distilling = true);
    try {
      await gatewayApi.triggerMemoryDistill(config);
      if (_disposed) return;
      success('记忆提炼完成');
      await refreshAll();
    } catch (e) {
      if (!_disposed) failure(e);
    } finally {
      if (!_disposed) _update(() => distilling = false);
    }
  }
}
