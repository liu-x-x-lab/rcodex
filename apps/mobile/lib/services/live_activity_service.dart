part of 'apns_push_service.dart';

extension LiveActivityService on ApnsPushService {
  bool get supportsLiveUpdates => _live.backend == 'android_live_updates';
  bool get isVivoLive => _live.vendor == 'vivo';
  bool get canPromoteLive => _live.canPromote;

  Future<(bool, bool, bool)> activitySettings() async {
    if (!liveEnabled) return (false, false, false);
    try {
      final info = await _liveChannel.invokeMapMethod<String, Object?>(
        'isSupportedAndEnabled',
      );
      _live.backend = info?['backend'] as String?;
      _live.vendor = info?['vendor'] as String?;
      _live.canPromote = info?['canPostPromoted'] == true;
      final prefs = await SharedPreferences.getInstance();
      return (
        info?['supported'] == true,
        info?['enabled'] == true,
        prefs.getBool(_liveKey) ?? true,
      );
    } on Exception {
      return (false, false, false);
    }
  }

  Future<void> setLiveEnabled(bool value) async {
    if (!liveEnabled) return;
    if (!await (await SharedPreferences.getInstance()).setBool(
      _liveKey,
      value,
    )) {
      throw StateError('未能保存实时进度设置');
    }
    if (!value) await _stopLive();
    await refresh();
  }

  Future<void> openLiveSettings() =>
      _liveChannel.invokeMethod<void>('openSettings');

  Future<void> _configureLive() async {
    final (supported, authorized, selected) = await activitySettings();
    if (!supported) {
      _live.active = false;
      return;
    }
    if (!authorized || !selected) {
      await _stopLive();
      return;
    }
    _live.active = true;
    if (!enabled) return;
    await _liveChannel.invokeMethod<void>('observeActivities');
    await _liveChannel.invokeMethod<void>('observePushToStartToken');
  }

  Future<void> _stopLive() async {
    if (!liveEnabled) return;
    _live.active = false;
    _live.start = null;
    _live.tokens.clear();
    _live.events.clear();
    _live.approvals.clear();
    _live.sent.clear();
    try {
      await _liveChannel.invokeMethod<void>('endAllActivities');
    } on MissingPluginException {
      // 旧宿主没有实时活动桥。
    } on PlatformException {
      _onUnbindFailure?.call();
    }
  }

  // 只向唯一匹配的授权节点交接令牌。持久化目标 ID，重启后仍可清理失效绑定。
  Future<void> _flushLive() async {
    final state = _state;
    if (state == null) return;
    final prefs = await SharedPreferences.getInstance();
    final nodes = state.namespaces
        .where((n) => !n.isDemo && n.config.token.isNotEmpty)
        .toList();
    for (final n in nodes) {
      final config = n.config;
      final binding = _bindings[config.baseUrl];
      if (binding == null || binding.$1 != config.token) continue;
      final storage = 'live_${_boundKey(config)}';
      final saved = (prefs.getStringList(storage) ?? []).toSet();
      final current = <String>{};
      for (final entry in _live.tokens.entries.toList()) {
        final data = entry.value;
        final gw = data['gatewayId'];
        final matches = nodes.where(
          (other) =>
              gw == null ||
              gw == 'local:${other.id}' ||
              GatewayEndpoint.gatewayIdFromBaseUrl(other.config.baseUrl) == gw,
        );
        final sent = _live.sent[entry.key];
        if (matches.isEmpty &&
            gw != null &&
            state.activeId == n.id &&
            GatewayEndpoint.gatewayIdFromBaseUrl(config.baseUrl) == null) {
          // 远程启动携带真实节点编号，直连空间必须先验证身份，禁止猜测归属。
          if (sent?.$1 != config.baseUrl &&
              !await _isDirectGateway(config, gw)) {
            continue;
          }
          if (!identical(_state, state) || _live.tokens[entry.key] != data) {
            return;
          }
        } else if (matches.length != 1 || matches.first.id != n.id) {
          continue;
        }
        final target = data['targetId'] as String;
        final token = data['activityPushToken'] as String;
        current.add(target);
        if (sent == (config.baseUrl, token)) continue;
        await registerLiveActivityToken(
          config: config,
          targetType: data['targetType'] as String,
          targetId: target,
          activityPushToken: token,
          environment: binding.$3,
        );
        if (saved.add(target)) {
          await prefs.setStringList(storage, saved.toList());
        }
        if (_live.tokens[entry.key] == data) {
          _live.sent[entry.key] = (config.baseUrl, token);
        }
      }
      for (final id in saved.difference(current)) {
        await unregisterLiveActivityToken(config, id);
        _live.sent.removeWhere(
          (key, sent) =>
              sent.$1 == config.baseUrl && _live.tokens[key]?['targetId'] == id,
        );
        saved.remove(id);
        await prefs.setStringList(storage, saved.toList());
      }
    }
  }

  void sessionActivity(GatewayNamespace node, GatewayEvent event) {
    if (!trackingLive ||
        node.isDemo ||
        node.id != _state?.activeId ||
        event.isInternalSessionEvent) {
      return;
    }
    final payload = event.payload;
    final session = payload?['session'];
    final approval = payload?['approval'];
    final id =
        event.sessionId ??
        (approval is Map ? approval['sessionId'] : null) ??
        payload?['sessionId'] ??
        (session is Map ? session['id'] : null);
    if (id is! String || !_validId(id)) return;
    final key = '${node.id}:session:$id';
    int? pendingCount, stepCurrent, stepTotal;
    String? status;
    int? progress;
    String? phase;
    String? step;
    switch (event.type) {
      case 'session-started':
        status = 'running';
        phase = '思考规划';
      case 'session-output':
        if (payload?['eventType'] != 'item/started') return;
        final json = payload?['jsonPayload'];
        final item = json is Map ? json['item'] : null;
        if (item is! Map) return;
        phase = switch (item['type']) {
          'commandExecution' =>
            RegExp(
                  r'\b(test|pytest|jest|vitest)\b',
                ).hasMatch(item['command']?.toString() ?? '')
                ? '运行测试'
                : '执行命令',
          'fileChange' => '修改文件',
          'agentMessage' => '生成回复',
          'reasoning' => '思考规划',
          _ => null,
        };
        if (phase == null) return;
        status = 'running';

      case 'session-status':
        if (payload?['status'] == 'running') status = 'running';
      case 'approval-requested':
      case 'approval-resolved':
        // 按审批 ID 去重，避免重放事件或单项通过提前解除等待态。
        final requested = event.type == 'approval-requested';
        final requestId = approval is Map ? approval['id'] : null;
        final ids = _live.approvals[key] ?? <String>{};
        if (requestId is String && requestId.length <= 128) {
          if (requested && ids.length < 99) ids.add(requestId);
          if (!requested) ids.remove(requestId);
        }
        if (ids.isEmpty) {
          _live.approvals.remove(key);
        } else {
          _live.approvals[key] = ids;
        }
        if (!requested && ids.isEmpty) {
          status = 'running';
          break;
        }
        status = 'waiting_approval';
        pendingCount = ids.isEmpty ? 1 : ids.length;
        phase = '等待审批';
        step = '$pendingCount 项待确认';
        if (requested && approval is Map) {
          final method = approval['requestMethod']?.toString() ?? '';
          final category =
              RegExp('file|patch|edit', caseSensitive: false).hasMatch(method)
              ? '修改文件'
              : approval['command'] != null ||
                    RegExp(
                      'command|shell|exec',
                      caseSensitive: false,
                    ).hasMatch(method)
              ? '执行终端命令'
              : '调用工具';
          step = '$step · $category';
        }
      case 'session-finished':
        status = payload?['status'] == 'completed' ? 'completed' : 'failed';
      case 'session-plan-updated':
        final steps = payload?['steps'];
        if (steps is List && steps.isNotEmpty && steps.length <= 512) {
          status = 'running';
          final done = steps
              .where((s) => s is Map && s['status'] == 'completed')
              .length;
          stepCurrent = done;
          stepTotal = steps.length;
          progress = 100 * done ~/ steps.length;
          final current = steps
              .whereType<Map>()
              .where(
                (s) => const {
                  'inProgress',
                  'in_progress',
                  'running',
                }.contains(s['status']),
              )
              .firstOrNull;
          final label = _safeSummary(
            current?['step'] ?? current?['title'],
            limit: 72,
          );
          step = label == null
              ? '$done/${steps.length}'
              : '$done/${steps.length} · $label';
        }
    }
    // 并发工具输出不能遮住仍需用户操作的审批。
    if (status == 'running' &&
        event.type != 'session-started' &&
        _live.approvals.containsKey(key)) {
      return;
    }
    if (status != null) {
      activity(
        node,
        'session',
        id,
        status,
        progress: progress,
        pendingCount: pendingCount,
        stepCurrent: stepCurrent,
        stepTotal: stepTotal,
        title: session is Map ? session['title']?.toString() : null,
        phase: phase,
        step: step,
        restart: event.type == 'session-started',
        startedAt: session is Map ? session['startedAt']?.toString() : null,
        eventTime: event.timestamp,
      );
    }
  }

  bool get trackingLive => liveEnabled && _live.active;

  void activity(
    GatewayNamespace node,
    String type,
    String id,
    String status, {
    int? progress,
    String? title,
    String? phase,
    String? step,
    int? activeWorkers,
    String? actorName,
    int? pendingCount,
    int? stepCurrent,
    int? stepTotal,
    String? startedAt,
    String? eventTime,
    bool restart = false,
  }) {
    if (!trackingLive ||
        node.isDemo ||
        node.id != _state?.activeId ||
        !_validId(id)) {
      return;
    }
    final key = '${node.id}:$type:$id';
    if (restart || const {'idle', 'failed', 'completed'}.contains(status)) {
      _live.approvals.remove(key);
    }
    final previous = restart ? null : _live.events[key];
    final now = DateTime.now();
    if (status == 'idle' && previous == null) return;
    final parsed =
        DateTime.tryParse(startedAt ?? '') ??
        (restart ? DateTime.tryParse(eventTime ?? '') ?? now : null);
    final start =
        parsed != null &&
            parsed.millisecondsSinceEpoch > 0 &&
            !parsed.isAfter(now)
        ? parsed.millisecondsSinceEpoch ~/ 1000
        : type == 'botgroup' && previous?.status != status
        ? null
        : previous?.start;
    final continuing = status == 'running' && previous?.status == status;
    if (continuing) progress ??= previous?.progress;
    final safeTitle = _hideDetails
        ? null
        : _safeSummary(title) ?? previous?.title;
    final rich = !_hideDetails;
    final space = rich ? _safeSummary(node.name, limit: 24) : null;
    final spaceName = space == safeTitle ? null : space;
    int? count(int? n) => rich && n != null && n > 0 ? n.clamp(1, 99) : null;
    final workers = count(activeWorkers);
    final pending = count(pendingCount);
    final actor = rich ? _safeSummary(actorName, limit: 20) : null;
    if (continuing &&
        stepCurrent == null &&
        stepTotal == null &&
        step == null) {
      stepCurrent = previous?.current;
      stepTotal = previous?.total;
    }
    if (!rich ||
        stepTotal == null ||
        stepTotal < 1 ||
        stepTotal > 512 ||
        stepCurrent == null ||
        stepCurrent < 0 ||
        stepCurrent > stepTotal) {
      stepCurrent = stepTotal = null;
    }
    final safeStep = _hideDetails
        ? null
        : _safeSummary(step, limit: 72) ??
              (continuing && type == 'session' && step == null
                  ? previous?.step
                  : null) ??
              (rich && type == 'botgroup' && status == 'waiting_decision'
                  ? '有待拍板选项，点击处理'
                  : null);
    final label =
        (_hideDetails
            ? null
            : _safeSummary(phase, limit: 32) ??
                  (continuing ? previous?.phase : null)) ??
        (rich && type == 'session' && status == 'running' ? '运行中' : null) ??
        _phases[status] ??
        '任务进行中';
    if (previous != null &&
        previous.status == status &&
        previous.progress == progress &&
        previous.start == start &&
        previous.title == safeTitle &&
        previous.spaceName == spaceName &&
        previous.workers == workers &&
        previous.actor == actor &&
        previous.pending == pending &&
        previous.current == stepCurrent &&
        previous.total == stepTotal &&
        previous.step == safeStep &&
        previous.phase == label &&
        now.difference(previous.sent).inSeconds < 8) {
      return;
    }
    final args = {
      'namespaceId': node.id,
      'hideDetails': _hideDetails,
      'targetType': type,
      'targetId': id,
      'gatewayId':
          GatewayEndpoint.gatewayIdFromBaseUrl(node.config.baseUrl) ??
          'local:${node.id}',
      'status': status,
      'phaseLabel': label,
      'title':
          safeTitle ??
          (type == 'session'
              ? '会话任务'
              : type == 'taskbot'
              ? '智能体任务'
              : '协作群任务'),
      'spaceName': ?spaceName,
      'activeWorkers': ?workers,
      'actorName': ?actor,
      'pendingCount': ?pending,
      'stepCurrent': ?stepCurrent,
      'stepTotal': ?stepTotal,
      'stepText': ?safeStep,
      'startedAtEpochSec': ?start,
      'progress': ?progress,
    };
    if (status == 'idle' || status == 'failed' || status == 'completed') {
      _live.events.remove(key);
    } else {
      _live.events.remove(key);
      if (_live.events.length >= 64) {
        _live.approvals.remove(_live.events.keys.first);
        _live.events.remove(_live.events.keys.first);
      }
      _live.events[key] = (
        status: status,
        progress: progress,
        sent: now,
        start: start,
        title: safeTitle,
        phase: label,
        step: safeStep,
        spaceName: spaceName,
        workers: workers,
        actor: actor,
        pending: pending,
        current: stepCurrent,
        total: stepTotal,
      );
    }
    unawaited(
      _liveChannel
          .invokeMethod<void>(
            status == 'idle' ? 'endActivity' : 'startOrUpdateActivity',
            args,
          )
          .catchError((Object _) {
            if (_live.events[key]?.sent == now) {
              _live.events.remove(key);
              _live.approvals.remove(key);
            }
            debugPrint('实时进度暂不可用');
          }),
    );
  }
}
