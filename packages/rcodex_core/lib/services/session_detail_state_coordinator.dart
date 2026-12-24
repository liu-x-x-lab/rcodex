import 'package:rcodex_protocol/models/approval_request.dart';
import 'package:rcodex_protocol/models/gateway_event.dart';
import 'package:rcodex_protocol/models/input_request.dart';
import 'package:rcodex_protocol/models/schedule_draft.dart';
import 'session_event_window.dart';

class SessionDetailSyncToken {
  const SessionDetailSyncToken(this.revision);

  final int revision;
}

/// 统一协调 HTTP 快照与 WebSocket 实时状态的应用顺序。
///
/// HTTP 请求无法携带 Gateway 的统一版本号，因此在当前页面生命周期内维护轻量
/// 修订号：请求发出后到达的实时项目拥有更高修订，旧 pending 快照不得覆盖它们。
class SessionDetailStateCoordinator {
  int _revision = 0;
  final Map<String, int> _approvalRevisions = {};
  final Map<String, int> _inputRequestRevisions = {};
  final Map<String, int> _scheduleDraftRevisions = {};
  final Set<String> _resolvedApprovalIds = {};
  final Set<String> _resolvedInputRequestIds = {};
  final Set<String> _resolvedScheduleDraftIds = {};

  SessionDetailSyncToken beginSnapshot() {
    return SessionDetailSyncToken(_revision);
  }

  bool changedSince(SessionDetailSyncToken token) {
    return _revision > token.revision;
  }

  void observeEvent(GatewayEvent event) {
    if (event.type == 'gateway-ready' || event.type == 'pong') {
      return;
    }
    _revision += 1;
    final revision = _revision;

    if (event.type == 'approval-requested' ||
        event.type == 'approval-resolved') {
      final approvalId = _nestedId(event.payload?['approval']);
      if (approvalId.isEmpty) {
        return;
      }
      _approvalRevisions[approvalId] = revision;
      if (event.type == 'approval-resolved') {
        _resolvedApprovalIds.add(approvalId);
      } else {
        _resolvedApprovalIds.remove(approvalId);
      }
      return;
    }

    if (event.type == 'input-requested' || event.type == 'input-resolved') {
      final requestId = _nestedId(event.payload?['request']);
      if (requestId.isEmpty) {
        return;
      }
      _inputRequestRevisions[requestId] = revision;
      if (event.type == 'input-resolved') {
        _resolvedInputRequestIds.add(requestId);
      } else {
        _resolvedInputRequestIds.remove(requestId);
      }
      return;
    }

    if (event.type == 'schedule-draft') {
      final draftId = _nestedId(event.payload?['draft']);
      if (draftId.isEmpty) {
        return;
      }
      _scheduleDraftRevisions[draftId] = revision;
      _resolvedScheduleDraftIds.remove(draftId);
      return;
    }

    if (event.type == 'schedule-draft-updated') {
      final draftId = event.payload?['draftId']?.toString().trim() ?? '';
      if (draftId.isEmpty) {
        return;
      }
      _scheduleDraftRevisions[draftId] = revision;
      final status = event.payload?['status']?.toString().trim() ?? '';
      if (status != 'pending') {
        _resolvedScheduleDraftIds.add(draftId);
      } else {
        _resolvedScheduleDraftIds.remove(draftId);
      }
    }
  }

  List<GatewayEvent> reconcileEvents({
    required SessionDetailSyncToken token,
    required List<GatewayEvent> current,
    required List<GatewayEvent> incoming,
    required bool replaceWhenUnchanged,
  }) {
    if (!changedSince(token) && replaceWhenUnchanged) {
      return mergeSessionEventWindow(const [], incoming);
    }
    if (changedSince(token)) {
      // incoming 是请求开始时刻附近生成的快照，current 中请求期间到达的实时事件
      // 必须拥有覆盖优先级。
      return mergeSessionEventWindow(incoming, current);
    }
    return mergeSessionEventWindow(current, incoming);
  }

  List<ApprovalRequestModel> reconcileApprovals({
    required SessionDetailSyncToken token,
    required List<ApprovalRequestModel> current,
    required List<ApprovalRequestModel> incoming,
  }) {
    final byId = <String, ApprovalRequestModel>{
      for (final item in incoming)
        if (item.isPending && !_resolvedApprovalIds.contains(item.id))
          item.id: item,
    };
    for (final item in current) {
      if (!item.isPending) {
        byId.remove(item.id);
        continue;
      }
      final revision = _approvalRevisions[item.id] ?? 0;
      if (revision > token.revision &&
          !_resolvedApprovalIds.contains(item.id)) {
        byId[item.id] = item;
      }
    }
    return _sortByCreatedAt(byId.values, (item) => item.createdAt);
  }

  List<InputRequestModel> reconcileInputRequests({
    required SessionDetailSyncToken token,
    required List<InputRequestModel> current,
    required List<InputRequestModel> incoming,
  }) {
    final currentById = {for (final item in current) item.id: item};
    final byId = <String, InputRequestModel>{
      for (final item in incoming)
        if (!item.isPending ||
            !_resolvedInputRequestIds.contains(item.id) ||
            item.revision > (currentById[item.id]?.revision ?? 0))
          item.id: item,
    };
    for (final item in current) {
      final revision = _inputRequestRevisions[item.id] ?? 0;
      // 问答包含 sending/uncertain/expired 等可见状态，不能像旧审批列表只留 pending。
      if (item.isSubmitted ||
          revision > token.revision ||
          !byId.containsKey(item.id) && !item.isPending) {
        byId[item.id] = item.latest(byId[item.id] ?? item);
      }
      final incomingItem = byId[item.id];
      if (incomingItem != null) byId[item.id] = item.latest(incomingItem);
    }
    return _sortByCreatedAt(byId.values, (item) => item.createdAt);
  }

  List<ScheduleDraftModel> reconcileScheduleDrafts({
    required SessionDetailSyncToken token,
    required List<ScheduleDraftModel> current,
    required List<ScheduleDraftModel> incoming,
  }) {
    final byId = <String, ScheduleDraftModel>{
      for (final item in incoming)
        if (item.isPending && !_resolvedScheduleDraftIds.contains(item.id))
          item.id: item,
    };
    for (final item in current) {
      if (!item.isPending) {
        byId.remove(item.id);
        continue;
      }
      final revision = _scheduleDraftRevisions[item.id] ?? 0;
      if (revision > token.revision &&
          !_resolvedScheduleDraftIds.contains(item.id)) {
        byId[item.id] = item;
      }
    }
    return _sortByCreatedAt(byId.values, (item) => item.createdAt);
  }
}

List<T> _sortByCreatedAt<T>(
  Iterable<T> items,
  String Function(T item) createdAt,
) {
  final result = items.toList(growable: false);
  result.sort((left, right) {
    final leftTime = DateTime.tryParse(createdAt(left));
    final rightTime = DateTime.tryParse(createdAt(right));
    if (leftTime == null && rightTime == null) {
      return 0;
    }
    if (leftTime == null) {
      return 1;
    }
    if (rightTime == null) {
      return -1;
    }
    return rightTime.compareTo(leftTime);
  });
  return result;
}

String _nestedId(Object? value) {
  if (value is! Map) {
    return '';
  }
  return value['id']?.toString().trim() ?? '';
}
