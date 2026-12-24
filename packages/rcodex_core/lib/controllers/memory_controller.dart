import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/memory_center.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';

import 'controller_types.dart';

const int kMaxMemoryPageSize = 50;
const int kMaxMemoryEntries = 500;

class MemoryState {
  const MemoryState({
    this.status,
    this.entries = const [],
    this.nextCursor,
    this.totalEstimate = 0,
    this.scope = 'all',
    this.projectId,
    this.entryStatus = 'active',
    this.query,
    this.loading = false,
    this.loadingMore = false,
    this.error,
  });

  final MemoryGovernanceStatusModel? status;
  final List<MemoryEntrySummaryModel> entries;
  final String? nextCursor;
  final int totalEstimate;
  final String scope;
  final String? projectId;
  final String entryStatus;
  final String? query;
  final bool loading;
  final bool loadingMore;
  final Object? error;

  bool get hasMore => nextCursor != null && nextCursor!.isNotEmpty;

  MemoryState copyWith({
    Object? status = _unchanged,
    List<MemoryEntrySummaryModel>? entries,
    Object? nextCursor = _unchanged,
    int? totalEstimate,
    String? scope,
    Object? projectId = _unchanged,
    String? entryStatus,
    Object? query = _unchanged,
    bool? loading,
    bool? loadingMore,
    Object? error = _unchanged,
  }) {
    return MemoryState(
      status: identical(status, _unchanged)
          ? this.status
          : status as MemoryGovernanceStatusModel?,
      entries: entries ?? this.entries,
      nextCursor: identical(nextCursor, _unchanged)
          ? this.nextCursor
          : nextCursor as String?,
      totalEstimate: totalEstimate ?? this.totalEstimate,
      scope: scope ?? this.scope,
      projectId: identical(projectId, _unchanged)
          ? this.projectId
          : projectId as String?,
      entryStatus: entryStatus ?? this.entryStatus,
      query: identical(query, _unchanged) ? this.query : query as String?,
      loading: loading ?? this.loading,
      loadingMore: loadingMore ?? this.loadingMore,
      error: identical(error, _unchanged) ? this.error : error,
    );
  }
}

final class MemoryController {
  MemoryController({
    required this.api,
    required this.config,
    this.maxEntries = kMaxMemoryEntries,
    this.pageSize = kMaxMemoryPageSize,
    this.onChanged,
  }) : assert(maxEntries > 0 && maxEntries <= kMaxMemoryEntries),
       assert(pageSize > 0 && pageSize <= kMaxMemoryPageSize);

  final GatewayApi api;
  final AuthConfig config;
  final int maxEntries;
  final int pageSize;
  final CoreStateListener<MemoryState>? onChanged;

  MemoryState _state = const MemoryState();
  int _generation = 0;
  bool _disposed = false;

  MemoryState get state => _state;

  Future<MemoryState> load({
    String scope = 'all',
    String? projectId,
    String entryStatus = 'active',
    String? query,
    bool includeStatus = true,
  }) async {
    final generation = ++_generation;
    final normalizedScope = scope.trim().isEmpty ? 'all' : scope.trim();
    final normalizedStatus = entryStatus.trim().isEmpty
        ? 'active'
        : entryStatus.trim();
    final normalizedProject = _optionalText(projectId);
    final normalizedQuery = _optionalText(query);
    _setState(
      _state.copyWith(
        scope: normalizedScope,
        projectId: normalizedProject,
        entryStatus: normalizedStatus,
        query: normalizedQuery,
        entries: const [],
        nextCursor: null,
        totalEstimate: 0,
        loading: true,
        loadingMore: false,
        error: null,
      ),
    );

    try {
      final entriesFuture = api.fetchMemoryEntries(
        config,
        scope: normalizedScope,
        projectId: normalizedProject,
        status: normalizedStatus,
        query: normalizedQuery,
        limit: pageSize,
      );
      final statusFuture = includeStatus
          ? api.fetchMemoryGovernanceStatus(config)
          : Future<MemoryGovernanceStatusModel?>.value(null);
      final results = await Future.wait<Object?>([entriesFuture, statusFuture]);
      final page = results[0] as MemoryEntryListPageModel;
      final status = results[1] as MemoryGovernanceStatusModel?;
      final bounded = List<MemoryEntrySummaryModel>.unmodifiable(
        page.items.take(maxEntries),
      );
      if (_isCurrent(generation)) {
        _setState(
          _state.copyWith(
            status: status,
            entries: bounded,
            nextCursor: bounded.length >= maxEntries ? null : page.nextCursor,
            totalEstimate: page.totalEstimate,
            loading: false,
          ),
        );
      }
      return _state;
    } catch (error) {
      if (_isCurrent(generation)) {
        _setState(_state.copyWith(loading: false, error: error));
      }
      rethrow;
    }
  }

  Future<MemoryState> loadMore() async {
    final cursor = _state.nextCursor;
    if (_state.loading ||
        _state.loadingMore ||
        cursor == null ||
        cursor.isEmpty) {
      return _state;
    }
    if (_state.entries.length >= maxEntries) return _state;

    final generation = _generation;
    _setState(_state.copyWith(loadingMore: true, error: null));
    try {
      final page = await api.fetchMemoryEntries(
        config,
        scope: _state.scope,
        projectId: _state.projectId,
        status: _state.entryStatus,
        query: _state.query,
        cursor: cursor,
        limit: pageSize,
      );
      if (!_isCurrent(generation)) return _state;
      final byId = <String, MemoryEntrySummaryModel>{
        for (final entry in _state.entries)
          if (entry.id.isNotEmpty) entry.id: entry,
      };
      for (final entry in page.items) {
        if (entry.id.isNotEmpty) byId[entry.id] = entry;
      }
      final nextEntries = List<MemoryEntrySummaryModel>.unmodifiable(
        byId.values.take(maxEntries),
      );
      _setState(
        _state.copyWith(
          entries: nextEntries,
          nextCursor: nextEntries.length >= maxEntries ? null : page.nextCursor,
          totalEstimate: page.totalEstimate,
          loadingMore: false,
        ),
      );
      return _state;
    } catch (error) {
      if (_isCurrent(generation)) {
        _setState(_state.copyWith(loadingMore: false, error: error));
      }
      rethrow;
    }
  }

  Future<MemoryEntryContentModel> content(String id, {String level = 'full'}) =>
      api.fetchMemoryEntryContent(config, id, level: level);

  Future<MemoryEntrySummaryModel> create({
    required String title,
    required String content,
    required String scope,
    String kind = 'experience',
    String? projectId,
    bool pinned = false,
  }) async {
    final entry = await api.createMemoryEntry(
      config,
      title: title,
      content: content,
      scope: scope,
      kind: kind,
      projectId: projectId,
      pinned: pinned,
    );
    _upsert(entry);
    return entry;
  }

  Future<MemoryEntrySummaryModel> update(
    MemoryEntrySummaryModel entry, {
    String? title,
    String? content,
    bool confirmPinned = true,
  }) async {
    final updated = await api.updateMemoryEntry(
      config,
      entry.id,
      version: entry.version,
      title: title,
      content: content,
      confirmPinned: confirmPinned,
    );
    _upsert(updated);
    return updated;
  }

  Future<MemoryEntrySummaryModel> setPinned(
    MemoryEntrySummaryModel entry,
    bool pinned,
  ) async {
    final updated = await api.pinMemoryEntry(
      config,
      entry.id,
      pinned: pinned,
      version: entry.version,
    );
    _upsert(updated);
    return updated;
  }

  Future<void> forget(
    MemoryEntrySummaryModel entry, {
    bool confirmPinned = true,
  }) async {
    await api.forgetMemoryEntry(
      config,
      entry.id,
      version: entry.version,
      confirmPinned: confirmPinned,
    );
    if (_disposed) return;
    _setState(
      _state.copyWith(
        entries: List<MemoryEntrySummaryModel>.unmodifiable(
          _state.entries.where((item) => item.id != entry.id),
        ),
      ),
    );
  }

  Future<Map<String, dynamic>> distill() => api.triggerMemoryDistill(config);

  Future<MemoryGovernanceStatusModel> refreshStatus() async {
    final status = await api.probeMemoryGovernanceHealth(config);
    if (!_disposed) _setState(_state.copyWith(status: status));
    return status;
  }

  void dispose() {
    _disposed = true;
    _generation += 1;
  }

  void _upsert(MemoryEntrySummaryModel entry) {
    if (_disposed || entry.id.isEmpty) return;
    final items = [
      for (final item in _state.entries)
        if (item.id != entry.id) item,
      entry,
    ];
    _setState(
      _state.copyWith(
        entries: List<MemoryEntrySummaryModel>.unmodifiable(
          items.take(maxEntries),
        ),
      ),
    );
  }

  bool _isCurrent(int generation) => !_disposed && generation == _generation;

  void _setState(MemoryState next) {
    if (_disposed) return;
    _state = next;
    onChanged?.call(next);
  }
}

String? _optionalText(Object? value) {
  final text = value?.toString().trim() ?? '';
  return text.isEmpty ? null : text;
}

const Object _unchanged = Object();
