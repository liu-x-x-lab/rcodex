import '../../../di/app_scope.dart';
import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';

import '../../../l10n/app_text.dart';
import '../../../models/auth_config.dart';

import '../../../models/gateway_event.dart';
import '../../../models/session_subagent_snapshot.dart';

import '../../../models/session_conversation_render_row.dart';

import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/session_detail/session_thinking_process.dart';
import '../../../widgets/session_floating_panel_chrome.dart';
import '../../../widgets/session_subagent_card_parts.dart';
import '../../../widgets/session_agent_action_icon.dart';

import '../state/subagent_timeline_projection.dart';

part 'session_subagent_timeline.dart';

class SessionSubagentDetailSheet extends StatefulWidget {
  const SessionSubagentDetailSheet({
    super.key,
    required this.config,
    required this.sessionId,
    required this.namespaceId,
    required this.agent,
    this.liveEvents,
    this.gatewayApi = const SubagentDetailApi(),
    this.stopStatus,
    this.onStop,
    this.stopListenable,
  });

  final AuthConfig config;
  final String sessionId;
  final String namespaceId;
  final SessionSubagentModel agent;
  final Stream<GatewayEvent>? liveEvents;
  final SubagentDetailApi gatewayApi;
  final String? Function(String? id)? stopStatus;
  final ValueChanged<List<String>>? onStop;
  final Listenable? stopListenable;

  @override
  State<SessionSubagentDetailSheet> createState() =>
      _SessionSubagentDetailSheetState();
}

class _SessionSubagentDetailSheetState
    extends State<SessionSubagentDetailSheet> {
  static const int _pageLimit = 120;
  static const int _maxEvents = 500;
  static const int _maxEventBytes = 2 * 1024 * 1024;

  final ScrollController _scrollController = ScrollController();
  final _timeline = SubagentTimelineProjection();
  StreamSubscription<GatewayEvent>? _liveSubscription;
  List<GatewayEvent> _events = const [];
  final List<GatewayEvent> _pendingLiveEvents = [];
  int _pendingLiveEventBytes = 0;
  bool _loading = true;
  bool _loadingOlder = false;
  bool _hasMore = false;
  bool _atLatest = true;
  String? _nextBefore;
  String? _errorMessage;
  late SessionSubagentModel _agent;
  final Set<String> _collapsedStages = {};
  int _requestId = 0;

  @override
  void initState() {
    super.initState();
    _agent = widget.agent;
    widget.stopListenable?.addListener(_handleStopChanged);
    _scrollController.addListener(_handleScroll);
    _liveSubscription = widget.liveEvents?.listen(_handleLiveEvent);
    unawaited(_loadLatest());
  }

  void _handleStopChanged() {
    if (mounted) setState(() {});
  }

  @override
  void didUpdateWidget(covariant SessionSubagentDetailSheet oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.stopListenable != widget.stopListenable) {
      oldWidget.stopListenable?.removeListener(_handleStopChanged);
      widget.stopListenable?.addListener(_handleStopChanged);
    }
  }

  @override
  void dispose() {
    widget.stopListenable?.removeListener(_handleStopChanged);
    _liveSubscription?.cancel();
    _scrollController.dispose();
    super.dispose();
  }

  Future<void> _loadLatest() async {
    final requestId = ++_requestId;
    _loadingOlder = false;
    if (mounted) {
      setState(() {
        _loading = true;
        _errorMessage = null;
      });
    }
    try {
      final page = await widget.gatewayApi.fetchSessionSubagentEventPage(
        widget.config,
        sessionId: widget.sessionId,
        threadId: widget.agent.threadId!,
        limit: _pageLimit,
      );
      if (!mounted || requestId != _requestId) {
        return;
      }
      final merged = _mergeStable(page.events, _pendingLiveEvents);
      _pendingLiveEvents.clear();
      _pendingLiveEventBytes = 0;
      setState(() {
        _agent = _agent.merge(page.agent);
        _replaceEvents(merged, keepLatest: true);
        _hasMore = page.hasMore;
        _nextBefore = page.nextBefore;
        _atLatest = true;
        _loading = false;
      });
      _scrollToBottom();
    } catch (error) {
      if (!mounted || requestId != _requestId) {
        return;
      }
      setState(() {
        _loading = false;
        _errorMessage = error.toString().replaceFirst('Exception: ', '');
      });
    }
  }

  Future<void> _loadOlder() async {
    final cursor = _nextBefore?.trim() ?? '';
    if (_loading || _loadingOlder || !_hasMore || cursor.isEmpty) {
      return;
    }
    final requestId = ++_requestId;
    final previousExtent = _scrollController.hasClients
        ? _scrollController.position.maxScrollExtent
        : 0.0;
    setState(() => _loadingOlder = true);
    try {
      final page = await widget.gatewayApi.fetchSessionSubagentEventPage(
        widget.config,
        sessionId: widget.sessionId,
        threadId: widget.agent.threadId!,
        limit: _pageLimit,
        before: cursor,
      );
      if (!mounted || requestId != _requestId) {
        return;
      }
      setState(() {
        _agent = _agent.merge(page.agent);
        _replaceEvents(
          _mergeStable(page.events, _events, keepLatest: false),
          keepLatest: false,
        );
        _hasMore = page.hasMore;
        _nextBefore = page.nextBefore;
        _atLatest = false;
        _loadingOlder = false;
      });
      AppScope.read(context).binding.addPostFrameCallback((_) {
        if (!_scrollController.hasClients) {
          return;
        }
        final addedExtent =
            _scrollController.position.maxScrollExtent - previousExtent;
        _scrollController.jumpTo(
          (_scrollController.position.pixels + addedExtent).clamp(
            0.0,
            _scrollController.position.maxScrollExtent,
          ),
        );
      });
    } catch (error) {
      if (!mounted || requestId != _requestId) {
        return;
      }
      setState(() {
        _loadingOlder = false;
        _errorMessage = error.toString().replaceFirst('Exception: ', '');
      });
    }
  }

  void _handleLiveEvent(GatewayEvent event) {
    if (event.sessionId != widget.sessionId) return;
    final snapshot = SessionSubagentSnapshotModel.fromEvent(event);
    if (snapshot != null) {
      for (final agent in snapshot.agents) {
        if (agent.id == _agent.id && agent.threadId == _agent.threadId) {
          setState(() => _agent = _agent.merge(agent));
          break;
        }
      }
      return;
    }
    if (event.type != 'session-subagent-output' ||
        event.sessionId != widget.sessionId ||
        event.payload?['threadId']?.toString() != widget.agent.threadId) {
      return;
    }
    if (_loading || !_atLatest) {
      if (!_containsEvent(_pendingLiveEvents, event)) {
        _appendPendingLiveEvent(event);
      }
      if (mounted && !_loading) {
        setState(() {});
      }
      return;
    }
    if (_containsEvent(_events, event)) {
      return;
    }
    final wasNearBottom =
        !_scrollController.hasClients ||
        _scrollController.position.maxScrollExtent -
                _scrollController.position.pixels <
            80;
    setState(() {
      final next = [..._events, event];
      _replaceEvents(next, keepLatest: true);
    });
    if (wasNearBottom) {
      _scrollToBottom();
    }
  }

  void _appendPendingLiveEvent(GatewayEvent event) {
    _pendingLiveEvents.add(event);
    _pendingLiveEventBytes += _estimateEventBytes(event);
    // 查看旧记录时只暂存一个有界实时窗口，避免长任务持续推高详情页内存。
    while (_pendingLiveEvents.isNotEmpty &&
        (_pendingLiveEvents.length > _maxEvents ||
            _pendingLiveEventBytes > _maxEventBytes)) {
      _pendingLiveEventBytes -= _estimateEventBytes(
        _pendingLiveEvents.removeAt(0),
      );
    }
  }

  void _handleScroll() {
    if (_scrollController.hasClients &&
        _scrollController.position.pixels <= 72) {
      unawaited(_loadOlder());
    }
  }

  List<GatewayEvent> _mergeStable(
    List<GatewayEvent> earlier,
    List<GatewayEvent> later, {
    bool keepLatest = true,
  }) {
    return mergeSessionEventWindow(
      earlier,
      later,
      maxEvents: _maxEvents,
      // 旧页必须从合并入口就保留 earliest，否则游标前进但旧记录先被裁掉。
      retention: keepLatest
          ? SessionEventWindowRetention.latest
          : SessionEventWindowRetention.earliest,
    );
  }

  void _replaceEvents(List<GatewayEvent> source, {required bool keepLatest}) {
    var next = source;
    if (next.length > _maxEvents) {
      next = keepLatest
          ? next.sublist(next.length - _maxEvents)
          : next.sublist(0, _maxEvents);
    }
    final sizes = next.map(_estimateEventBytes).toList(growable: false);
    var totalBytes = sizes.fold<int>(0, (sum, size) => sum + size);
    var start = 0;
    var end = next.length;
    while (end - start > 1 && totalBytes > _maxEventBytes) {
      if (keepLatest) {
        totalBytes -= sizes[start];
        start += 1;
      } else {
        end -= 1;
        totalBytes -= sizes[end];
      }
    }
    _events = next.sublist(start, end);
  }

  int _estimateEventBytes(GatewayEvent event) {
    try {
      return utf8.encode(jsonEncode(event.toJson())).length;
    } catch (_) {
      return 256;
    }
  }

  bool _containsEvent(List<GatewayEvent> events, GatewayEvent target) {
    final identity = sessionEventIdentity(target);
    return events.any((event) => sessionEventIdentity(event) == identity);
  }

  void _scrollToBottom() {
    AppScope.read(context).binding.addPostFrameCallback((_) {
      if (!_scrollController.hasClients) {
        return;
      }
      _scrollController.animateTo(
        _scrollController.position.maxScrollExtent,
        duration: const Duration(milliseconds: 220),
        curve: Curves.easeOutCubic,
      );
    });
  }

  void _toggleStage(String id) => setState(() {
    if (!_collapsedStages.remove(id)) _collapsedStages.add(id);
  });
  @override
  Widget build(BuildContext context) => _buildTimeline(context);
}
