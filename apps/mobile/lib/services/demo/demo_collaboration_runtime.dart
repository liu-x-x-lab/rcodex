part of 'demo_gateway_engine.dart';

extension _CollaborationRuntime on DemoGatewayEngine {
  Map<String, dynamic> _currentBotGroup() {
    final total = _seedBotGroupMessages.length + _customBotGroupMessages.length;
    return {
      ..._seedBotGroup,
      'stats': {
        'messageCount': total,
        'lastMessageAt': _allBotGroupMessages().last['createdAt'],
      },
    };
  }

  List<Map<String, dynamic>> _allBotGroupMessages() {
    final all = [..._seedBotGroupMessages, ..._customBotGroupMessages];
    if (all.length <= DemoGatewayEngine.maxGroupMessages) return all;
    return all.sublist(all.length - DemoGatewayEngine.maxGroupMessages);
  }

  Map<String, dynamic> _postBotGroupMessage({
    required String groupId,
    required String content,
    required bool english,
  }) {
    final nextSeq =
        (_allBotGroupMessages().lastOrNull?['seq'] as num?)?.toInt() ?? 4;
    final userMsg = <String, dynamic>{
      'seq': nextSeq + 1,
      'id': 'bg-user-${++_sequence}',
      'groupId': groupId,
      'senderType': 'user',
      'senderName': english ? 'You' : '我',
      'kind': 'chat',
      'content': content,
      'createdAt': DateTime.now().toUtc().toIso8601String(),
    };
    _customBotGroupMessages.add(userMsg);

    final mentioned = _detectMentionedBot(content);
    _registerTimer(
      'botgroup:$groupId',
      Timer(const Duration(milliseconds: 350), () {
        final replySeq =
            (_allBotGroupMessages().lastOrNull?['seq'] as num?)?.toInt() ?? 5;
        final botMsg = <String, dynamic>{
          'seq': replySeq + 1,
          'id': 'bg-bot-${++_sequence}',
          'groupId': groupId,
          'senderType': 'bot',
          'senderBotId': mentioned['id'],
          'senderName': '${mentioned['name']} · ${mentioned['specialty']}',
          'senderRole': mentioned['role'],
          'senderModel': mentioned['defaultModel'],
          'senderAvatar': mentioned['avatar'],
          'kind': 'chat',
          'content': english
              ? 'Received "$content" — confirmed in offline workspace context and ready to proceed.'
              : '收到“$content”——已在当前演示工作区上下文完成核对，可以继续推进。',
          'createdAt': DateTime.now().toUtc().toIso8601String(),
        };
        _customBotGroupMessages.add(botMsg);
        if (!_eventBus.isClosed) {
          _eventBus.add(
            GatewayEvent(
              type: 'botgroup-updated',
              timestamp: DateTime.now().toUtc().toIso8601String(),
              payload: {'groupId': groupId, 'latestSeq': replySeq + 1},
            ),
          );
        }
      }),
    );

    return userMsg;
  }

  Map<String, dynamic> _detectMentionedBot(String content) {
    final lower = content.toLowerCase();
    for (final bot in _seedBots) {
      final handle = bot['handle']?.toString().toLowerCase() ?? '';
      if (handle.isNotEmpty && lower.contains('@$handle')) {
        return {
          ...bot,
          'specialty': bot['role'] == 'dev'
              ? (_lastEnglish ? 'Mobile Engineer' : '客户端研发')
              : bot['role'] == 'ops'
              ? (_lastEnglish ? 'Release & QA' : '质量与发布')
              : (_lastEnglish ? 'Product Lead' : '产品统筹'),
        };
      }
    }
    final lead = _seedBots.first;
    return {...lead, 'specialty': _lastEnglish ? 'Product Lead' : '产品统筹'};
  }

  Map<String, dynamic> _findBot(String botId) {
    for (final bot in _seedBots) {
      if (bot['id'] == botId) return bot;
    }
    return _seedBots.first;
  }

  List<Map<String, dynamic>> _taskBotMessagesFor(
    Map<String, dynamic> bot, {
    required bool english,
  }) {
    final botId = bot['id']?.toString() ?? 'bot-alex';
    final name = bot['name']?.toString() ?? 'Alex';
    final greeting = <String, dynamic>{
      'id': 'tb-seed-$botId',
      'role': 'assistant',
      'content': english
          ? 'Hi, I\'m $name. Ask me about release notes, code checks, or architecture tradeoffs in Demo Workspace.'
          : '你好，我是 $name。有任何发版清单、代码检查或架构问题都可以直接问我。',
      'provider': bot['defaultProvider'],
      'model': bot['defaultModel'],
      'createdAt': DemoSeedData.isoOffset(hours: 1),
    };
    return [greeting, ...?_customTaskBotMessages[botId]];
  }

  Map<String, dynamic> _postTaskBotMessage(
    Map<String, dynamic> bot, {
    required String content,
    required bool english,
  }) {
    final botId = bot['id']?.toString() ?? 'bot-alex';
    final list = _customTaskBotMessages.putIfAbsent(
      botId,
      () => <Map<String, dynamic>>[],
    );
    final now = DateTime.now().toUtc().toIso8601String();
    list.add({
      'id': 'tb-user-${++_sequence}',
      'role': 'user',
      'content': content,
      'createdAt': now,
    });

    final reply = DemoSeedData.generateAssistantReply(
      prompt: content,
      english: english,
    );
    _registerTimer(
      'taskbot:$botId',
      Timer(const Duration(milliseconds: 280), () {
        list.add({
          'id': 'tb-bot-${++_sequence}',
          'role': 'assistant',
          'content': reply,
          'provider': bot['defaultProvider'],
          'model': bot['defaultModel'],
          'createdAt': DateTime.now().toUtc().toIso8601String(),
        });
        if (!_eventBus.isClosed) {
          _eventBus.add(
            GatewayEvent(
              type: 'taskbot-chat-updated',
              timestamp: DateTime.now().toUtc().toIso8601String(),
              payload: {'botId': botId},
            ),
          );
        }
      }),
    );

    return {
      'thread': {'id': 'tb-thread-$botId', 'botId': botId, 'status': 'idle'},
    };
  }

  List<Map<String, dynamic>> _allSchedules() {
    return _seedSchedules
        .map((s) {
          final id = s['id']?.toString() ?? '';
          final override = _scheduleStatusOverrides[id];
          final bump = _scheduleVersionBumps[id] ?? 0;
          return <String, dynamic>{
            ...s,
            'status': ?override,
            'version': ((s['version'] as num?)?.toInt() ?? 1) + bump,
          };
        })
        .toList(growable: false);
  }

  Map<String, dynamic> _findSchedule(String scheduleId) {
    for (final item in _allSchedules()) {
      if (item['id'] == scheduleId) return item;
    }
    return _allSchedules().first;
  }

  Map<String, dynamic> _updateScheduleStatus(
    String scheduleId,
    String? targetStatus,
  ) {
    final current = _findSchedule(scheduleId);
    final nextStatus = (targetStatus == 'active' || targetStatus == 'paused')
        ? targetStatus!
        : (current['status'] == 'active' ? 'paused' : 'active');
    _scheduleStatusOverrides[scheduleId] = nextStatus;
    _scheduleVersionBumps[scheduleId] =
        (_scheduleVersionBumps[scheduleId] ?? 0) + 1;
    return _findSchedule(scheduleId);
  }
}
