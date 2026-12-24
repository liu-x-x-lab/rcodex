import 'package:rcodex_protocol/models/remote_session.dart';
import 'package:rcodex_protocol/models/session_page.dart';
import '../services/remote_session_snapshot_reconciler.dart';

typedef SessionPageLoader =
    Future<SessionPage> Function({
      required SessionVisibility visibility,
      required int limit,
      String? cursor,
    });

class SessionListLoadResult {
  const SessionListLoadResult({
    required this.applied,
    required this.successCount,
    this.error,
  });

  final bool applied;
  final int successCount;
  final Object? error;
}

class SessionListController {
  static const int defaultPageSize = 200;
  // 最大翻页保护，防止服务端异常返回循环 cursor 导致无限请求（200 * 100 = 20000 条）。
  static const int maxPagesPerLoad = 100;

  SessionListController({
    required this.loadPage,
    this.pageSize = defaultPageSize,
  });

  final SessionPageLoader loadPage;
  final int pageSize;

  int _generation = 0;
  List<RemoteSessionModel> _activeItems = const [];
  List<RemoteSessionModel> _hiddenItems = const [];
  String? _activeCursor;
  String? _hiddenCursor;
  bool _activeHasMore = true;
  bool _hiddenHasMore = true;
  bool _loadingInitial = false;
  bool _loadingActiveMore = false;
  bool _loadingHiddenMore = false;
  bool _activeLoadedFromNetwork = false;
  bool _hiddenLoadedFromNetwork = false;
  Object? _activeLoadMoreError;
  Object? _hiddenLoadMoreError;
  SessionPageSummary? _activeSummary;

  List<RemoteSessionModel> get items =>
      List.unmodifiable([..._activeItems, ..._hiddenItems]);
  List<RemoteSessionModel> get activeItems => List.unmodifiable(_activeItems);
  List<RemoteSessionModel> get hiddenItems => List.unmodifiable(_hiddenItems);
  bool get loadingInitial => _loadingInitial;
  bool get activeHasMore => _activeHasMore;
  bool get hiddenHasMore => _hiddenHasMore;
  bool get hiddenLoadedFromNetwork => _hiddenLoadedFromNetwork;
  bool get loadingActiveMore => _loadingActiveMore;
  bool get loadingHiddenMore => _loadingHiddenMore;
  Object? get activeLoadMoreError => _activeLoadMoreError;
  Object? get hiddenLoadMoreError => _hiddenLoadMoreError;
  SessionPageSummary? get activeSummary => _activeSummary;

  void reset() {
    _generation += 1;
    _activeItems = const [];
    _hiddenItems = const [];
    _activeCursor = null;
    _hiddenCursor = null;
    _activeHasMore = true;
    _hiddenHasMore = true;
    _loadingInitial = false;
    _loadingActiveMore = false;
    _loadingHiddenMore = false;
    _activeLoadedFromNetwork = false;
    _hiddenLoadedFromNetwork = false;
    _activeLoadMoreError = null;
    _hiddenLoadMoreError = null;
    _activeSummary = null;
  }

  void seed(Iterable<RemoteSessionModel> sessions) {
    sessions = sessions.where((s) => !s.isInternalManaged);
    _activeItems = _sortSessions(
      sessions.where((session) => !session.isHidden),
    );
    _hiddenItems = _sortSessions(sessions.where((session) => session.isHidden));
    _activeSummary = SessionPageSummary.fromSessions(_activeItems);
  }

  Future<SessionListLoadResult> loadInitial({bool includeHidden = true}) async {
    if (_loadingInitial) {
      return const SessionListLoadResult(applied: false, successCount: 0);
    }
    final generation = _generation;
    final activeWasLoadedFromNetwork = _activeLoadedFromNetwork;
    final hiddenWasLoadedFromNetwork = _hiddenLoadedFromNetwork;
    _loadingInitial = true;
    _activeLoadMoreError = null;
    _hiddenLoadMoreError = null;
    final results = await Future.wait([
      _loadAllPagesSafely(SessionVisibility.active, generation: generation),
      if (includeHidden)
        _loadAllPagesSafely(SessionVisibility.hidden, generation: generation),
    ]);
    if (generation != _generation) {
      return const SessionListLoadResult(applied: false, successCount: 0);
    }

    var successCount = 0;
    Object? firstError;
    for (final result in results) {
      final wasLoadedFromNetwork = result.visibility == SessionVisibility.active
          ? activeWasLoadedFromNetwork
          : hiddenWasLoadedFromNetwork;
      final page = result.page;
      if (page == null) {
        firstError ??= result.error;
        _setLoadMoreError(result.visibility, result.error);
        if (!wasLoadedFromNetwork) {
          _setHasMore(result.visibility, true);
          _setLoadedFromNetwork(result.visibility, false);
        }
        continue;
      }
      successCount += 1;
      if (result.error != null) {
        firstError ??= result.error;
      }
      _setLoadMoreError(result.visibility, result.error);
      if (wasLoadedFromNetwork) {
        _refreshFirstPage(result.visibility, page);
      } else {
        _replacePage(result.visibility, page);
      }
    }
    _loadingInitial = false;
    return SessionListLoadResult(
      applied: true,
      successCount: successCount,
      error: firstError,
    );
  }

  Future<bool> loadMore(SessionVisibility visibility) async {
    final loading = visibility == SessionVisibility.active
        ? _loadingActiveMore
        : _loadingHiddenMore;
    final hasMore = visibility == SessionVisibility.active
        ? _activeHasMore
        : _hiddenHasMore;
    if (_loadingInitial || loading || !hasMore) {
      return false;
    }

    final generation = _generation;
    final loadedFromNetwork = visibility == SessionVisibility.active
        ? _activeLoadedFromNetwork
        : _hiddenLoadedFromNetwork;
    final cursor = loadedFromNetwork
        ? visibility == SessionVisibility.active
              ? _activeCursor
              : _hiddenCursor
        : null;
    _setLoadingMore(visibility, true);
    _setLoadMoreError(visibility, null);
    final result = await _loadAllPagesSafely(
      visibility,
      generation: generation,
      startCursor: cursor,
    );
    if (generation != _generation) {
      return false;
    }
    _setLoadingMore(visibility, false);
    if (result.page == null) {
      _setLoadMoreError(visibility, result.error);
      return false;
    }
    _setLoadMoreError(visibility, result.error);
    if (loadedFromNetwork) {
      _mergePage(visibility, result.page!);
    } else {
      _replacePage(visibility, result.page!);
    }
    return result.error == null;
  }

  void upsert(RemoteSessionModel session) {
    if (session.isInternalManaged) return;
    final previousActive = _findById(_activeItems, session.id);
    final previous = previousActive ?? _findById(_hiddenItems, session.id);
    final reconciled = reconcileRemoteSessionSnapshot(previous, session);
    final active = [..._activeItems]
      ..removeWhere((item) => item.id == session.id);
    final hidden = [..._hiddenItems]
      ..removeWhere((item) => item.id == session.id);
    if (reconciled.isHidden) {
      hidden.add(reconciled);
    } else {
      active.add(reconciled);
    }
    _activeItems = _sortSessions(active);
    _hiddenItems = _sortSessions(hidden);
    if (!_activeHasMore || _activeSummary == null) {
      _activeSummary = SessionPageSummary.fromSessions(_activeItems);
    } else {
      var summary = _activeSummary!;
      if (previousActive != null) {
        summary = _adjustSummary(summary, previousActive, -1);
      }
      if (!reconciled.isHidden) {
        summary = _adjustSummary(summary, reconciled, 1);
      }
      _activeSummary = summary;
    }
  }

  void removeAll(Iterable<String> sessionIds) {
    final ids = sessionIds.toSet();
    final removedActive = _activeItems.where(
      (session) => ids.contains(session.id),
    );
    _activeItems = _activeItems
        .where((session) => !ids.contains(session.id))
        .toList(growable: false);
    _hiddenItems = _hiddenItems
        .where((session) => !ids.contains(session.id))
        .toList(growable: false);
    if (!_activeHasMore || _activeSummary == null) {
      _activeSummary = SessionPageSummary.fromSessions(_activeItems);
    } else {
      var summary = _activeSummary!;
      for (final session in removedActive) {
        summary = _adjustSummary(summary, session, -1);
      }
      _activeSummary = summary;
    }
  }

  Future<_SessionPageLoad> _loadAllPagesSafely(
    SessionVisibility visibility, {
    required int generation,
    String? startCursor,
  }) async {
    final collectedById = <String, RemoteSessionModel>{};
    final seenCursors = <String>{};
    final initialCursor = startCursor?.trim();
    if (initialCursor != null && initialCursor.isNotEmpty) {
      seenCursors.add(initialCursor);
    }
    var cursor = (initialCursor != null && initialCursor.isNotEmpty)
        ? initialCursor
        : null;
    SessionPage? firstPage;
    SessionPage? lastPage;
    Object? error;
    var pageCount = 0;

    var filteredInternal = false;
    while (pageCount < maxPagesPerLoad) {
      final result = await _loadSafely(visibility, cursor: cursor);
      if (generation != _generation) {
        return _SessionPageLoad(visibility: visibility);
      }
      final page = result.page;
      if (page == null) {
        error = result.error;
        break;
      }
      firstPage ??= page;
      lastPage = page;
      for (final item in page.items) {
        if (item.isInternalManaged) {
          filteredInternal = true;
          continue;
        }
        collectedById[item.id] = reconcileRemoteSessionSnapshot(
          collectedById[item.id],
          item,
        );
      }
      pageCount += 1;

      final nextCursor = page.nextCursor?.trim();
      if (!page.hasMore || nextCursor == null || nextCursor.isEmpty) {
        break;
      }
      // 重复 cursor 保护：发现循环游标立即终止，避免死循环请求。
      if (!seenCursors.add(nextCursor)) {
        break;
      }
      cursor = nextCursor;
    }

    if (firstPage == null) {
      return _SessionPageLoad(visibility: visibility, error: error);
    }
    final hasRemaining =
        error != null &&
        lastPage != null &&
        lastPage.hasMore &&
        (lastPage.nextCursor?.trim().isNotEmpty ?? false);
    return _SessionPageLoad(
      visibility: visibility,
      page: SessionPage(
        items: collectedById.values.toList(growable: false),
        nextCursor: hasRemaining ? lastPage.nextCursor : null,
        hasMore: hasRemaining,
        summary: filteredInternal
            ? SessionPageSummary.fromSessions(collectedById.values.toList())
            : firstPage.summary,
      ),
      error: error,
    );
  }

  Future<_SessionPageLoad> _loadSafely(
    SessionVisibility visibility, {
    required String? cursor,
  }) async {
    try {
      return _SessionPageLoad(
        visibility: visibility,
        page: await loadPage(
          visibility: visibility,
          limit: pageSize,
          cursor: cursor,
        ),
      );
    } catch (error) {
      return _SessionPageLoad(visibility: visibility, error: error);
    }
  }

  void _replacePage(SessionVisibility visibility, SessionPage page) {
    final matchingItems = <RemoteSessionModel>[];
    for (final session in page.items) {
      final reconciled = reconcileRemoteSessionSnapshot(
        _findExistingSession(session.id),
        session,
      );
      if ((visibility == SessionVisibility.hidden) == reconciled.isHidden) {
        matchingItems.add(reconciled);
      }
    }
    _removeIdsFromOtherPartition(
      visibility,
      matchingItems.map((session) => session.id).toSet(),
    );
    if (visibility == SessionVisibility.active) {
      _activeItems = _sortSessions(matchingItems);
      _activeCursor = page.nextCursor;
      _activeHasMore = page.hasMore && page.nextCursor != null;
      _activeSummary = page.summary;
      _activeLoadedFromNetwork = true;
    } else {
      _hiddenItems = _sortSessions(matchingItems);
      _hiddenCursor = page.nextCursor;
      _hiddenHasMore = page.hasMore && page.nextCursor != null;
      _hiddenLoadedFromNetwork = true;
    }
  }

  void _mergePage(SessionVisibility visibility, SessionPage page) {
    final existing = visibility == SessionVisibility.active
        ? _activeItems
        : _hiddenItems;
    final incomingById = <String, RemoteSessionModel>{};
    for (final session in page.items) {
      final reconciled = reconcileRemoteSessionSnapshot(
        _findExistingSession(session.id),
        session,
      );
      if ((visibility == SessionVisibility.hidden) != reconciled.isHidden) {
        continue;
      }
      incomingById[session.id] = reconciled;
    }
    _removeIdsFromOtherPartition(visibility, incomingById.keys.toSet());
    final incoming = _sortSessions(incomingById.values);
    final incomingIds = incomingById.keys.toSet();
    final remaining = existing
        .where((session) => !incomingIds.contains(session.id))
        .toList(growable: false);
    // 两侧列表都已按同一规则排序，线性合并避免每加载一页都重排全部历史。
    final next = _mergeSortedSessions(remaining, incoming);
    if (visibility == SessionVisibility.active) {
      _activeItems = next;
      _activeCursor = page.nextCursor;
      _activeHasMore = page.hasMore && page.nextCursor != null;
      // 完整集合摘要不会因翻页变化，保留实时 upsert 已经做过的增量修正。
      _activeSummary ??= page.summary;
    } else {
      _hiddenItems = next;
      _hiddenCursor = page.nextCursor;
      _hiddenHasMore = page.hasMore && page.nextCursor != null;
    }
  }

  void _refreshFirstPage(SessionVisibility visibility, SessionPage page) {
    final existing = visibility == SessionVisibility.active
        ? _activeItems
        : _hiddenItems;
    final refreshedById = <String, RemoteSessionModel>{};
    for (final session in page.items) {
      final reconciled = reconcileRemoteSessionSnapshot(
        _findExistingSession(session.id),
        session,
      );
      if ((visibility == SessionVisibility.hidden) != reconciled.isHidden) {
        continue;
      }
      refreshedById[session.id] = reconciled;
    }
    _removeIdsFromOtherPartition(visibility, refreshedById.keys.toSet());

    final refreshed = _sortSessions(refreshedById.values);
    final remaining = existing
        .where((session) => !refreshedById.containsKey(session.id))
        .toList(growable: false);
    // 服务端确认没有后续页时，第一页就是该分区的权威全集；仍有后续页时才保留
    // 已加载尾页，避免用户刷新后列表突然缩回首屏。
    final next = page.hasMore
        ? _mergeSortedSessions(remaining, refreshed)
        : refreshed;
    if (visibility == SessionVisibility.active) {
      _activeItems = next;
      _activeCursor = page.nextCursor;
      _activeHasMore = page.hasMore && page.nextCursor != null;
      _activeSummary = page.summary;
      _activeLoadedFromNetwork = true;
    } else {
      _hiddenItems = next;
      _hiddenCursor = page.nextCursor;
      _hiddenHasMore = page.hasMore && page.nextCursor != null;
      _hiddenLoadedFromNetwork = true;
    }
  }

  RemoteSessionModel? _findExistingSession(String sessionId) {
    return _findById(_activeItems, sessionId) ??
        _findById(_hiddenItems, sessionId);
  }

  void _removeIdsFromOtherPartition(
    SessionVisibility targetVisibility,
    Set<String> sessionIds,
  ) {
    if (sessionIds.isEmpty) {
      return;
    }
    if (targetVisibility == SessionVisibility.active) {
      _hiddenItems = _hiddenItems
          .where((session) => !sessionIds.contains(session.id))
          .toList(growable: false);
      return;
    }

    final removedActive = _activeItems
        .where((session) => sessionIds.contains(session.id))
        .toList(growable: false);
    if (removedActive.isEmpty) {
      return;
    }
    _activeItems = _activeItems
        .where((session) => !sessionIds.contains(session.id))
        .toList(growable: false);
    if (!_activeHasMore || _activeSummary == null) {
      _activeSummary = SessionPageSummary.fromSessions(_activeItems);
      return;
    }
    var summary = _activeSummary!;
    for (final session in removedActive) {
      summary = _adjustSummary(summary, session, -1);
    }
    _activeSummary = summary;
  }

  void _setLoadingMore(SessionVisibility visibility, bool value) {
    if (visibility == SessionVisibility.active) {
      _loadingActiveMore = value;
    } else {
      _loadingHiddenMore = value;
    }
  }

  void _setLoadMoreError(SessionVisibility visibility, Object? value) {
    if (visibility == SessionVisibility.active) {
      _activeLoadMoreError = value;
    } else {
      _hiddenLoadMoreError = value;
    }
  }

  void _setHasMore(SessionVisibility visibility, bool value) {
    if (visibility == SessionVisibility.active) {
      _activeHasMore = value;
    } else {
      _hiddenHasMore = value;
    }
  }

  void _setLoadedFromNetwork(SessionVisibility visibility, bool value) {
    if (visibility == SessionVisibility.active) {
      _activeLoadedFromNetwork = value;
    } else {
      _hiddenLoadedFromNetwork = value;
    }
  }
}

RemoteSessionModel? _findById(
  Iterable<RemoteSessionModel> sessions,
  String sessionId,
) {
  for (final session in sessions) {
    if (session.id == sessionId) return session;
  }
  return null;
}

SessionPageSummary _adjustSummary(
  SessionPageSummary summary,
  RemoteSessionModel session,
  int delta,
) {
  var waiting = summary.waitingApprovalCount;
  var running = summary.runningCount;
  var resumable = summary.resumableCount;
  var history = summary.historyOnlyCount;
  if (session.status == 'waiting-approval') {
    waiting += delta;
  } else if (session.status == 'running' || session.status == 'starting') {
    running += delta;
  } else if (session.isResumable) {
    resumable += delta;
  } else {
    history += delta;
  }
  return SessionPageSummary(
    totalCount: summary.totalCount + delta,
    waitingApprovalCount: waiting,
    runningCount: running,
    resumableCount: resumable,
    historyOnlyCount: history,
  );
}

class _SessionPageLoad {
  const _SessionPageLoad({required this.visibility, this.page, this.error});

  final SessionVisibility visibility;
  final SessionPage? page;
  final Object? error;
}

List<RemoteSessionModel> _sortSessions(Iterable<RemoteSessionModel> sessions) {
  final next = sessions.toList(growable: false);
  next.sort(_compareSessions);
  return next;
}

List<RemoteSessionModel> _mergeSortedSessions(
  List<RemoteSessionModel> left,
  List<RemoteSessionModel> right,
) {
  final merged = <RemoteSessionModel>[];
  var leftIndex = 0;
  var rightIndex = 0;
  while (leftIndex < left.length && rightIndex < right.length) {
    if (_compareSessions(left[leftIndex], right[rightIndex]) <= 0) {
      merged.add(left[leftIndex]);
      leftIndex += 1;
    } else {
      merged.add(right[rightIndex]);
      rightIndex += 1;
    }
  }
  if (leftIndex < left.length) {
    merged.addAll(left.getRange(leftIndex, left.length));
  }
  if (rightIndex < right.length) {
    merged.addAll(right.getRange(rightIndex, right.length));
  }
  return merged;
}

int _compareSessions(RemoteSessionModel left, RemoteSessionModel right) {
  final pinnedCompare = (right.isPinned ? 1 : 0).compareTo(
    left.isPinned ? 1 : 0,
  );
  if (pinnedCompare != 0) return pinnedCompare;
  if (left.isPinned && right.isPinned) {
    final pinnedAtCompare = _parseTime(
      right.pinnedAt,
    ).compareTo(_parseTime(left.pinnedAt));
    if (pinnedAtCompare != 0) return pinnedAtCompare;
  }
  final priorityCompare = _sessionPriority(
    right,
  ).compareTo(_sessionPriority(left));
  if (priorityCompare != 0) return priorityCompare;
  final activityCompare = _parseTime(
    right.effectiveActivityAt,
  ).compareTo(_parseTime(left.effectiveActivityAt));
  if (activityCompare != 0) return activityCompare;
  return left.id.compareTo(right.id);
}

int _sessionPriority(RemoteSessionModel session) {
  if (session.status == 'waiting-approval') return 4;
  if (session.status == 'running' || session.status == 'starting') return 3;
  if (session.isResumable) return 2;
  return 1;
}

DateTime _parseTime(String? value) {
  return DateTime.tryParse(value ?? '') ??
      DateTime.fromMillisecondsSinceEpoch(0);
}
