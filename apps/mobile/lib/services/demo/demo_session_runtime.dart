part of 'demo_gateway_engine.dart';

extension _SessionRuntime on DemoGatewayEngine {
  List<Map<String, dynamic>> _allSessions() {
    final all = [..._customSessions, ..._seedSessions];
    return all
        .take(DemoGatewayEngine.maxSessions)
        .map((s) {
          final id = s['id']?.toString() ?? '';
          final overrideStatus = _sessionStatusOverrides[id];
          if (overrideStatus == null) return Map<String, dynamic>.from(s);
          return <String, dynamic>{...s, 'status': overrideStatus};
        })
        .toList(growable: false);
  }

  Map<String, dynamic>? _findSession(String sessionId) {
    if (_drafts.containsKey(sessionId)) return _drafts[sessionId];
    for (final s in _allSessions()) {
      if (s['id'] == sessionId) return s;
    }
    return null;
  }

  List<Map<String, dynamic>> _eventsForSession(String sessionId) {
    final combined = <Map<String, dynamic>>[
      ...(_seedEvents[sessionId] ?? const <Map<String, dynamic>>[]),
      ...(_customEvents[sessionId] ?? const <Map<String, dynamic>>[]),
    ];
    if (combined.length <= DemoGatewayEngine.maxEventsPerSession) {
      return combined;
    }
    return combined.sublist(
      combined.length - DemoGatewayEngine.maxEventsPerSession,
    );
  }

  void _appendSessionEvent(String sessionId, GatewayEvent event) {
    final list = _customEvents.putIfAbsent(
      sessionId,
      () => <Map<String, dynamic>>[],
    );
    final seq = ++_sequence;
    list.add({'seq': seq, 'message': event.toJson()});
    final totalAllowed =
        DemoGatewayEngine.maxEventsPerSession -
        (_seedEvents[sessionId]?.length ?? 0);
    if (totalAllowed > 0 && list.length > totalAllowed) {
      list.removeRange(0, list.length - totalAllowed);
    }
    if (!_eventBus.isClosed) {
      _eventBus.add(event);
    }
  }

  Map<String, dynamic> _createDemoSession(
    Map<String, dynamic> body, {
    required bool english,
  }) {
    final prompt = body['prompt']?.toString().trim() ?? '';
    final sessionType = body['sessionType']?.toString() == 'assistant'
        ? 'assistant'
        : 'development';
    final provider = body['provider']?.toString().trim().isNotEmpty == true
        ? body['provider'].toString().trim()
        : 'codex';
    final model = body['model']?.toString().trim().isNotEmpty == true
        ? body['model'].toString().trim()
        : 'gpt-5.4';
    final deferred = body['deferFirstTurn'] == true;
    final existing = deferred && body['clientRequestId'] != null
        ? _drafts.values
              .where((d) => d['clientRequestId'] == body['clientRequestId'])
              .firstOrNull
        : null;
    final id = existing?['id'] as String? ?? 'demo-sess-${++_sequence}';
    final now = DateTime.now().toUtc().toIso8601String();
    final title = prompt.length > 42
        ? '${prompt.substring(0, 42)}…'
        : (prompt.isNotEmpty ? prompt : (english ? 'Demo Session' : '新演示会话'));

    final session = <String, dynamic>{
      'id': id,
      'provider': provider,
      'providerConfigId': body['providerConfigId'] ?? 'prov-openai',
      'providerDisplayName': provider == 'claude-code' ? 'Anthropic' : 'OpenAI',
      'sessionType': sessionType,
      'title': title,
      'latestPrompt': prompt,
      'workspacePath': sessionType == 'assistant'
          ? ''
          : DemoModeConfig.demoWorkspacePath,
      'status': 'running',
      'command': provider,
      'args': const <String>[],
      'prompt': prompt,
      'modelLabel': model,
      'modelProvider': provider == 'claude-code' ? 'anthropic' : 'openai',
      if (sessionType == 'development')
        'permissionMode': body['permissionMode'] ?? 'auto',
      'createdAt': now,
      'lastUpdatedAt': now,
      'canResume': true,
      'resumeStatus': 'resumable',
      'startedAt': now,
    };

    if (deferred) {
      _drafts[id] = {
        ...session,
        'status': 'idle',
        'pendingFirstTurn': true,
        'clientRequestId': body['clientRequestId'],
      };
      if (_drafts.length > 20) _drafts.remove(_drafts.keys.first);
      return _drafts[id]!;
    }
    _customSessions.insert(0, session);
    if (_customSessions.length > DemoGatewayEngine.maxSessions) {
      _customSessions.removeRange(
        DemoGatewayEngine.maxSessions,
        _customSessions.length,
      );
    }
    _sessionStatusOverrides[id] = 'running';

    _appendSessionEvent(
      id,
      GatewayEvent(
        type: 'session-output',
        timestamp: now,
        sessionId: id,
        payload: {'eventType': 'userMessage', 'text': prompt},
      ),
    );
    _scheduleStreamingReply(sessionId: id, prompt: prompt, english: english);
    return {...session, 'status': 'running'};
  }

  Map<String, dynamic> _continueDemoSession(
    String sessionId, {
    required String prompt,
    List attachments = const [],
    required bool english,
  }) {
    final draft = _drafts.remove(sessionId);
    if (draft != null) {
      draft.remove('pendingFirstTurn');
      draft.remove('clientRequestId');
      draft['prompt'] = draft['latestPrompt'] = prompt;
      final imagesOnly = attachments.every(
        (a) => a is Map && a['kind'] == 'image',
      );
      draft['title'] = prompt.isNotEmpty
          ? prompt
          : imagesOnly
          ? (english ? 'Image conversation' : '图片对话')
          : (english ? 'File conversation' : '文件对话');
      _customSessions.insert(0, draft);
      if (_customSessions.length > DemoGatewayEngine.maxSessions) {
        _customSessions.removeLast();
      }
    }
    final existing = _findSession(sessionId);
    final now = DateTime.now().toUtc().toIso8601String();
    _sessionStatusOverrides[sessionId] = 'running';

    _appendSessionEvent(
      sessionId,
      GatewayEvent(
        type: 'session-output',
        timestamp: now,
        sessionId: sessionId,
        payload: {
          'eventType': 'userMessage',
          'text': prompt,
          if (attachments.isNotEmpty) 'attachments': attachments,
        },
      ),
    );
    _scheduleStreamingReply(
      sessionId: sessionId,
      prompt: prompt,
      english: english,
    );
    return {
      ...?existing,
      'id': sessionId,
      'status': 'running',
      'latestPrompt': prompt,
      'lastUpdatedAt': now,
    };
  }

  void _scheduleStreamingReply({
    required String sessionId,
    required String prompt,
    required bool english,
  }) {
    _cancelTimersForSession(sessionId);
    final turnId = 'turn-demo-${++_sequence}';
    final itemId = 'msg-demo-$_sequence';
    final reply = DemoSeedData.generateAssistantReply(
      prompt: prompt,
      english: english,
    );
    final chunks = _splitChunks(reply, 5);

    _emitStatus(sessionId, 'running');
    _appendSessionEvent(
      sessionId,
      GatewayEvent(
        type: 'session-output',
        timestamp: DateTime.now().toUtc().toIso8601String(),
        sessionId: sessionId,
        payload: {
          'eventType': 'turn/started',
          'jsonPayload': {'turnId': turnId},
        },
      ),
    );

    var delayMs = 120;
    for (var i = 0; i < chunks.length; i += 1) {
      final chunk = chunks[i];
      _registerTimer(
        sessionId,
        Timer(Duration(milliseconds: delayMs), () {
          _appendSessionEvent(
            sessionId,
            GatewayEvent(
              type: 'session-output',
              timestamp: DateTime.now().toUtc().toIso8601String(),
              sessionId: sessionId,
              payload: {
                'eventType': 'item/agentMessage/delta',
                'jsonPayload': {
                  'turnId': turnId,
                  'itemId': itemId,
                  'delta': chunk,
                },
              },
            ),
          );
        }),
      );
      delayMs += 95;
    }

    _registerTimer(
      sessionId,
      Timer(Duration(milliseconds: delayMs + 40), () {
        final doneAt = DateTime.now().toUtc().toIso8601String();
        _appendSessionEvent(
          sessionId,
          GatewayEvent(
            type: 'session-output',
            timestamp: doneAt,
            sessionId: sessionId,
            payload: {
              'eventType': 'item/completed',
              'jsonPayload': {
                'turnId': turnId,
                'item': {
                  'id': itemId,
                  'type': 'agentMessage',
                  'phase': 'final_answer',
                  'text': reply,
                },
              },
            },
          ),
        );
        _appendSessionEvent(
          sessionId,
          GatewayEvent(
            type: 'session-output',
            timestamp: doneAt,
            sessionId: sessionId,
            payload: {
              'eventType': 'turn/completed',
              'jsonPayload': {
                'turnId': turnId,
                'turn': {'id': turnId, 'status': 'completed'},
              },
            },
          ),
        );
        _sessionStatusOverrides[sessionId] = 'completed';
        _emitStatus(sessionId, 'completed');
      }),
    );
  }

  Map<String, dynamic> _interruptDemoSession(String sessionId) {
    _cancelTimersForSession(sessionId);
    _sessionStatusOverrides[sessionId] = 'cancelled';
    final now = DateTime.now().toUtc().toIso8601String();
    _emitStatus(sessionId, 'cancelled');
    _appendSessionEvent(
      sessionId,
      GatewayEvent(
        type: 'session-output',
        timestamp: now,
        sessionId: sessionId,
        payload: {
          'eventType': 'turn/completed',
          'jsonPayload': {
            'turn': {'status': 'interrupted'},
          },
        },
      ),
    );
    return {
      ...?_findSession(sessionId),
      'id': sessionId,
      'status': 'cancelled',
      'lastUpdatedAt': now,
    };
  }

  void _resolveDemoApproval({
    required String sessionId,
    required String approvalId,
    required String decision,
    required bool english,
  }) {
    final normalized = decision == 'rejected' ? 'rejected' : 'approved';
    _approvalDecisionOverrides[approvalId] = normalized;
    _sessionStatusOverrides[sessionId] = 'completed';

    final now = DateTime.now().toUtc().toIso8601String();
    if (!_eventBus.isClosed) {
      _eventBus.add(
        GatewayEvent(
          type: 'approval-resolved',
          timestamp: now,
          sessionId: sessionId,
          payload: {'approvalId': approvalId, 'decision': normalized},
        ),
      );
    }
    _emitStatus(sessionId, 'completed');

    final followUp = normalized == 'approved'
        ? (english
              ? 'Tests passed (14/14). Ready for final review.'
              : '单元测试全部通过（14/14），可以进入最终验收。')
        : (english
              ? 'Command skipped. Let me know if you want to adjust the command.'
              : '已跳过执行，如需调整命令请直接告诉我。');
    _registerTimer(
      sessionId,
      Timer(const Duration(milliseconds: 140), () {
        final itemId = 'msg-demo-appr-${++_sequence}';
        _appendSessionEvent(
          sessionId,
          GatewayEvent(
            type: 'session-output',
            timestamp: DateTime.now().toUtc().toIso8601String(),
            sessionId: sessionId,
            payload: {
              'eventType': 'item/completed',
              'jsonPayload': {
                'item': {
                  'id': itemId,
                  'type': 'agentMessage',
                  'phase': 'final_answer',
                  'text': followUp,
                },
              },
            },
          ),
        );
      }),
    );
  }

  List<Map<String, dynamic>> _approvalsForSession(String sessionId) {
    if (sessionId != DemoSeedData.devSessionId) {
      return const <Map<String, dynamic>>[];
    }
    return _seedApprovals
        .map((a) {
          final id = a['id']?.toString() ?? '';
          final override = _approvalDecisionOverrides[id];
          if (override == null) return Map<String, dynamic>.from(a);
          return <String, dynamic>{
            ...a,
            'status': override,
            'resolvedAt': DateTime.now().toUtc().toIso8601String(),
          };
        })
        .toList(growable: false);
  }
}
