import 'package:rcodex_protocol/services/gateway_api.dart';

import 'session_history_page_state.dart';

typedef SessionRecentPageLoader =
    Future<SessionEventPage> Function(int limit, String? before);

/// 回退一毫秒覆盖时间戳边界；WebSocket 观测不能充当 HTTP 完整性水位。
String? sessionIncrementalAfter(String? confirmedCursor) => DateTime.tryParse(
  confirmedCursor ?? '',
)?.toUtc().subtract(const Duration(milliseconds: 1)).toIso8601String();

/// 最近校准只有两页，逐页交付；不建立缺口或自动回填完整历史。
///
/// limit 是请求规模，不截断服务端返回的同毫秒事件组。第二页失败时，
/// 调用者已经收到并提交的第一页不会被撤回。
Stream<SessionEventPage> readSessionRecentPages({
  required SessionRecentPageLoader loadPage,
}) async* {
  String? before;
  for (var index = 0; index < 2; index += 1) {
    final page = await loadPage(400, before);
    final state = SessionHistoryPageState.fromResponse(
      requestedBefore: before,
      hasMore: page.hasMore,
      nextBefore: page.nextBefore,
    );
    final nextAt = DateTime.tryParse(state.cursor ?? '');
    final requestedAt = DateTime.tryParse(before ?? '');
    final canLoad =
        state.canLoad &&
        nextAt != null &&
        (requestedAt == null || nextAt.isBefore(requestedAt));
    // 内容与已校验的游标一起交付，避免第二页重复/回退边界进入 Store。
    // 不复制或裁剪事件列表，服务端同毫秒事件组仍完整保留。
    yield SessionEventPage(
      events: page.events,
      hasMore: canLoad,
      nextBefore: canLoad ? state.cursor : null,
      nextAfter: page.nextAfter,
      tokenUsage: page.tokenUsage,
      turnFileCounts: page.turnFileCounts,
      turnFileChanges: page.turnFileChanges,
    );
    if (!canLoad) return;
    before = state.cursor;
  }
}
