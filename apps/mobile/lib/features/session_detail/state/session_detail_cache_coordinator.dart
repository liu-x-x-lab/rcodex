import 'dart:async';
import 'session_detail_data.dart';
import '../../../services/session_detail_cache_service.dart';
import '../../../services/session_detail_state_reducer.dart';
import '../../../services/remote_session_snapshot_reconciler.dart';
import 'package:rcodex_protocol/models/remote_session.dart';
import 'package:rcodex_protocol/models/schedule_draft.dart';

class SessionDetailCacheCoordinator {
  SessionDetailCacheCoordinator(this.data, this._detailCache);
  final SessionDetailData data;
  final SessionDetailCacheService _detailCache;
  bool _disposed = false;
  Timer? _detailCacheSaveTimer;
  void dispose() {
    if (_disposed) return;
    saveDetailCache(immediate: true);
    _disposed = true;
  }

  void restoreCachedData() {
    if (_disposed) return;
    final cached = _detailCache.get(data.namespaceId, data.initialSession.id);
    if (cached == null) {
      return;
    }

    final cachedSession = cached.session;
    final currentProviderConfigId = data.initialSession.providerConfigId;
    // 详情缓存可能早于 Provider 绑定字段落盘，优先保留列表接口带回的新绑定信息。
    final cachedWithBinding =
        cachedSession.providerConfigId != null ||
            currentProviderConfigId == null
        ? cachedSession
        : RemoteSessionModel.fromJson({
            ...cachedSession.toJson(),
            'providerConfigId': currentProviderConfigId,
            if (data.initialSession.providerDisplayName != null)
              'providerDisplayName': data.initialSession.providerDisplayName,
          });
    data.session = reconcileRemoteSessionSnapshot(
      data.session,
      cachedWithBinding,
    );
    data.pending.syncFromSnapshot(cached.approvals, cached.inputRequests);
    data.pending.inputRequestController.updateSessionStatus(
      data.session.status,
    );
    data.conversationStore.restoreSnapshot(cached.conversation);
    data.tokenUsage = cached.tokenUsage;
    data.planSnapshot = SessionDetailStateReducer.planSnapshotFromEvents(
      cached.conversation.projectionEvents,
      timelineItems: cached.conversation.timeline.items,
      completeIfTerminalSession: data.session.status == 'completed',
    );
    data.subagentSnapshot =
        SessionDetailStateReducer.subagentSnapshotFromEvents(
          cached.conversation.projectionEvents,
        );
    data.showRawEvents = cached.showRawEvents;
    data.loading = data.conversationMessages.isEmpty;
    data.restoredFromCache = true;
  }

  Future<List<ScheduleDraftModel>> fetchPendingScheduleDrafts() async {
    try {
      if (_disposed) return const [];
      return await data.gatewayApi.fetchPendingScheduleDrafts(
        data.config,
        data.initialSession.id,
      );
    } catch (_) {
      // 草稿查询临时失败时保留现有卡片；实时事件仍能补入当前进程中新建的草稿。
      return data.pendingScheduleDrafts;
    }
  }

  void saveDetailCache({bool immediate = false}) {
    if (_disposed) return;
    _detailCacheSaveTimer?.cancel();
    if (!immediate) {
      _detailCacheSaveTimer = Timer(
        const Duration(milliseconds: 500),
        () => _writeDetailCache(),
      );
      return;
    }
    _writeDetailCache();
  }

  void _writeDetailCache() {
    if (data.conversationMessages.isEmpty && data.events.isEmpty) {
      return;
    }

    _detailCache.put(
      data.namespaceId,
      data.initialSession.id,
      SessionDetailCacheEntry(
        session: data.session,
        approvals: data.pending.approvals,
        inputRequests: data.pending.inputRequests,
        conversation: data.conversationStore.snapshotForCache(),
        tokenUsage: data.tokenUsage,
        showRawEvents: data.showRawEvents,
      ),
    );
  }
}
