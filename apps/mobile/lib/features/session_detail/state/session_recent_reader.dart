import 'dart:async';
import 'session_detail_data.dart';
import 'session_live_sync_controller.dart';
import 'session_detail_cache_coordinator.dart';
import '../../../services/session_sync_scheduler.dart';
import '../../../services/session_recent_pages.dart';
import '../../../services/session_history_page_state.dart';
import '../../../services/session_detail_state_reducer.dart';
import '../../../services/gateway_api.dart';
import '../../../services/session_terminal_snapshot.dart';
import 'package:rcodex_protocol/models/remote_session.dart';
import 'package:rcodex_protocol/models/gateway_event.dart';
import 'package:rcodex_protocol/models/agent_timeline_item.dart';

/// 最近两页的事件与 Timeline 并行读取，共用同一代际校验。
class SessionRecentReader {
  SessionRecentReader(
    this.data,
    this.live,
    this.cache, {
    required this.isCurrent,
    required this.applySnapshot,
    required this.followingLatest,
  });
  final SessionDetailData data;
  final SessionLiveSyncController live;
  final SessionDetailCacheCoordinator cache;
  final bool Function(int) isCurrent;
  final bool Function() followingLatest;
  final void Function(
    RemoteSessionModel, {
    String? timestamp,
    bool playTerminalCue,
  })
  applySnapshot;
  String? _confirmedHttpEventCursor;
  bool get mounted => data.active;
  Future<void> readRecentEvents(
    SessionSyncRequest request,
    int generation,
    int storeGeneration,
  ) async {
    final after = request.initial
        ? null
        : sessionIncrementalAfter(_confirmedHttpEventCursor);
    if (after != null) {
      final delta = await data.gatewayApi.fetchSessionEventPage(
        data.config,
        data.initialSession.id,
        includeRaw: data.showRawEvents,
        limit: 400,
        after: after,
      );
      if (!isCurrent(generation)) return;
      if (!delta.hasMore) {
        // after 的 hasMore 表示增量积压，不是旧历史边界；保留用户现有翻页位置。
        await _applyRecentConversationPage(
          request: request,
          storeGeneration: storeGeneration,
          eventPage: SessionEventPage(
            events: delta.events,
            hasMore: data.hasMoreOlderEvents,
            nextBefore: data.nextEventsBefore,
            nextAfter: delta.nextAfter,
            tokenUsage: delta.tokenUsage,
            turnFileCounts: delta.turnFileCounts,
            turnFileChanges: delta.turnFileChanges,
          ),
        );
        _confirmHttpEventCursor(delta.nextAfter);
        return;
      }
      // 积压超出一页时不推进水位，按已有两页快照恢复并留下手动历史入口。
    }
    // 只读两页，不为离线缺口保存第三组游标。手动历史已经加载时保留其边界；
    // 若新两页与旧尾部完全断开，则从新页边界手动向前补读，避免跳过中间内容。
    final previousLatest = DateTime.tryParse(
      data.conversationState.latestEventCursor ?? '',
    );
    var replaceBoundary = !data.hasLoadedOlderEvents;
    await for (final page in readSessionRecentPages(
      loadPage: (limit, before) => data.gatewayApi.fetchSessionEventPage(
        data.config,
        data.initialSession.id,
        includeRaw: data.showRawEvents,
        limit: limit,
        before: before,
      ),
    )) {
      if (!isCurrent(generation)) return;
      final firstAt = page.events.isEmpty
          ? null
          : DateTime.tryParse(page.events.first.timestamp);
      if (previousLatest != null &&
          firstAt != null &&
          firstAt.isAfter(previousLatest)) {
        replaceBoundary = true;
      }
      await _applyRecentConversationPage(
        request: request,
        storeGeneration: storeGeneration,
        eventPage: page,
        replaceHistoryBoundary: replaceBoundary,
      );
      _confirmHttpEventCursor(page.nextAfter);
    }
  }

  void _confirmHttpEventCursor(String? candidate) {
    final at = DateTime.tryParse(candidate ?? '');
    final previous = DateTime.tryParse(_confirmedHttpEventCursor ?? '');
    if (at != null && (previous == null || at.isAfter(previous))) {
      _confirmedHttpEventCursor = candidate;
    }
  }

  Future<void> readRecentTimeline(
    SessionSyncRequest request,
    int generation,
    int storeGeneration,
  ) async {
    final previousLatestSequence = data.conversationTimeline.latestSequence;
    if (!request.initial && previousLatestSequence > 0) {
      final delta = await data.gatewayApi.fetchSessionTimeline(
        data.config,
        data.initialSession.id,
        afterSequence: previousLatestSequence,
      );
      if (!isCurrent(generation)) return;
      if (!delta.hasMore) {
        if (delta.items.isEmpty &&
            delta.turnFileCounts.isEmpty &&
            delta.turnFileChanges.isEmpty) {
          return;
        }
        await _applyRecentConversationPage(
          request: request,
          storeGeneration: storeGeneration,
          timelinePage: AgentTimelinePage(
            items: delta.items,
            hasMore: data.conversationTimeline.hasMore,
            nextCursor: data.conversationTimeline.nextCursor,
            snapshotSequence: delta.snapshotSequence,
            latestSequence: delta.latestSequence > 0
                ? delta.latestSequence
                : previousLatestSequence,
            turnFileCounts: delta.turnFileCounts,
            turnFileChanges: delta.turnFileChanges,
          ),
          replaceTimelineBoundary: false,
        );
        return;
      }
    }
    String? cursor;
    var replaceBoundary = !data.hasLoadedOlderEvents;
    for (var index = 0; index < 2; index += 1) {
      final page = await data.gatewayApi.fetchSessionTimeline(
        data.config,
        data.initialSession.id,
        cursor: cursor,
      );
      if (!isCurrent(generation)) return;
      if (previousLatestSequence > 0 &&
          page.items.isNotEmpty &&
          page.items.every(
            (item) => item.firstSequence > previousLatestSequence,
          )) {
        replaceBoundary = true;
      }
      final next = page.nextCursor?.trim();
      final canLoad =
          page.hasMore && next != null && next.isNotEmpty && next != cursor;
      await _applyRecentConversationPage(
        request: request,
        storeGeneration: storeGeneration,
        timelinePage: AgentTimelinePage(
          items: page.items,
          hasMore: canLoad,
          nextCursor: canLoad ? next : null,
          snapshotSequence: page.snapshotSequence,
          latestSequence: page.latestSequence,
          turnFileCounts: page.turnFileCounts,
          turnFileChanges: page.turnFileChanges,
        ),
        replaceTimelineBoundary: replaceBoundary,
      );
      if (!canLoad) {
        return;
      }
      cursor = next;
    }
  }

  Future<void> _applyRecentConversationPage({
    required SessionSyncRequest request,
    required int storeGeneration,
    SessionEventPage? eventPage,
    AgentTimelinePage? timelinePage,
    bool replaceHistoryBoundary = false,
    bool replaceTimelineBoundary = false,
  }) async {
    final incoming = eventPage?.events ?? const <GatewayEvent>[];
    for (final event in incoming) {
      final snapshot = sessionSnapshotFromEvent(event);
      if (snapshot != null) {
        applySnapshot(
          snapshot,
          timestamp: event.timestamp,
          playTerminalCue: true,
        );
      }
    }
    final removeMessageIds = <String>{};
    if (data.pendingWorkingMessageId != null &&
        incoming.any(
          (event) =>
              (event.type == 'session-output' ||
                  event.type == 'session-finished') &&
              data.isNewSubmissionEvent(event),
        )) {
      removeMessageIds.add(data.pendingWorkingMessageId!);
    }
    if (incoming.any(data.confirmsPendingPrompt)) {
      removeMessageIds.add(data.pendingPromptMessageId!);
    }
    final pageState = eventPage == null
        ? null
        : SessionHistoryPageState.fromResponse(
            requestedBefore: null,
            hasMore: eventPage.hasMore,
            nextBefore: eventPage.nextBefore,
          );
    final committed = data.conversationStore.commitRemoteBatch(
      generation: storeGeneration,
      session: data.session,
      events: incoming,
      timeline: timelinePage ?? AgentTimelinePage.empty,
      hasMoreOlderEvents: pageState?.canLoad ?? data.hasMoreOlderEvents,
      nextEventsBefore: pageState?.cursor ?? data.nextEventsBefore,
      latestEventCursor: eventPage?.nextAfter,
      replaceHistoryBoundary: eventPage != null && replaceHistoryBoundary,
      replaceTimelineBoundary: timelinePage != null && replaceTimelineBoundary,
      removeMessageIds: removeMessageIds,
      pendingScheduleDrafts: data.pendingScheduleDrafts,
      turnFileCounts: {
        ...?eventPage?.turnFileCounts,
        ...?timelinePage?.turnFileCounts,
      },
      turnFileChanges: {
        ...?eventPage?.turnFileChanges,
        ...?timelinePage?.turnFileChanges,
      },
    );
    if (!committed || !mounted) return;
    for (final event in incoming) {
      live.observeCompleteFinalAgentMessage(event);
    }
    void updateState() {
      data.tokenUsage =
          eventPage?.tokenUsage ??
          SessionDetailStateReducer.tokenUsageFromEvents(data.events) ??
          data.tokenUsage;
      data.planSnapshot = SessionDetailStateReducer.planSnapshotFromEvents(
        data.events,
        timelineItems: data.conversationTimeline.items,
        completeIfTerminalSession: data.session.status == 'completed',
      );
      data.subagentSnapshot =
          SessionDetailStateReducer.subagentSnapshotFromEvents(data.events);
      if (removeMessageIds.contains(data.pendingPromptMessageId)) {
        data.pendingPromptMessageId = null;
        data.pendingPromptText = null;
      }
      if (removeMessageIds.contains(data.pendingWorkingMessageId)) {
        data.pendingWorkingMessageId = null;
      }
      // 另一条读取链可能还没返回；本页为空时继续显示加载态，
      // 避免先闪一下“暂无消息”再跳出正文。两条链都结束后由同步收尾关闭加载态。
      if (data.conversationMessages.isNotEmpty) {
        data.loading = false;
      }
      data.errorMessage = null;
    }

    data.change(updateState);
    if (followingLatest()) {
      data.handleMessageListUpdated(
        forceScrollToBottom: request.initial || request.followLatest,
      );
    }
    cache.saveDetailCache();
  }
}
