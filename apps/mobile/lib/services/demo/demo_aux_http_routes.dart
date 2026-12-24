part of 'demo_gateway_engine.dart';

extension _AuxHttpRoutes on DemoGatewayEngine {
  http.StreamedResponse? _baseRoute(
    http.BaseRequest request,
    String method,
    String path,
    Map<String, String> query,
    bool english,
  ) {
    // 2. 基础健康与能力接口
    if (method == 'GET' && path == '/healthz') {
      return demoJsonResponse({'ok': true, 'mode': 'demo'}, request: request);
    }
    if (method == 'GET' && path == '/protocol') {
      return demoJsonResponse({
        'capabilities': {
          'assistantSessions': {'supported': true, 'codexVersion': '0.177.4'},
        },
      }, request: request);
    }
    if (method == 'GET' && path == '/models') {
      return demoJsonResponse(
        DemoSeedData.buildSeedModels(english: english),
        request: request,
      );
    }
    if (method == 'GET' && path == '/providers') {
      return demoJsonResponse({
        'providers': DemoSeedData.buildSeedProviders(english: english),
      }, request: request);
    }
    if (method == 'GET' && path == '/providers/usage-summary') {
      return demoJsonResponse(
        DemoSeedData.buildQuotaSummary(english: english),
        request: request,
      );
    }
    if (method == 'GET' && path == '/account/profile') {
      return demoJsonResponse({
        'profile': {'displayName': english ? 'Demo Explorer' : '体验者'},
      }, request: request);
    }
    if (method == 'GET' && path == '/diagnostics') {
      return demoJsonResponse(
        DemoSeedData.buildDiagnostics(english: english),
        request: request,
      );
    }
    if (method == 'GET' &&
        (path == '/console-api/server-health' || path == '/server-health')) {
      return demoJsonResponse({
        'ok': true,
        'status': 'healthy',
        'gatewayVersion': '2.1.0',
      }, request: request);
    }
    if (method == 'GET' &&
        (path == '/api/usage/summary' ||
            path == '/console-api/usage-analytics')) {
      final period = query['period']?.trim();
      if (path == '/api/usage/summary' &&
          !TokenUsagePeriod.values.any((item) => item.apiValue == period)) {
        return demoJsonResponse(
          {
            'error': 'invalid_usage_period',
            'message': english ? 'Unsupported period' : '不支持的周期',
          },
          request: request,
          statusCode: 400,
        );
      }
      final date = query['date'];
      if (period == 'date') {
        final parsed = DateTime.tryParse(date ?? '');
        if (parsed == null ||
            parsed.toIso8601String().split('T').first != date ||
            parsed.year < 100 ||
            parsed.isAfter(DateTime.now())) {
          return demoJsonResponse(
            {
              'error': 'invalid_usage_date',
              'message': english
                  ? 'Choose a valid date up to today'
                  : '请选择不晚于今日的有效日期',
            },
            request: request,
            statusCode: 400,
          );
        }
      }
      return demoJsonResponse(
        DemoSeedData.buildUsageSummary(
          selectedDate: period == 'date' ? date : null,
          period: (period != null && period.isNotEmpty) ? period : '7d',
          english: english,
        ),
        request: request,
      );
    }

    return null;
  }

  Future<http.StreamedResponse> _auxRoute(
    http.BaseRequest request,
    String method,
    String path,
    Map<String, String> query,
    bool english,
  ) async {
    // 5. 协作群（BotGroups）
    if (method == 'GET' && path == '/botgroups') {
      return demoJsonResponse({
        'groups': [_currentBotGroup()],
      }, request: request);
    }
    if (path.startsWith('/botgroups/')) {
      final rest = path.substring('/botgroups/'.length);
      final segments = rest.split('/').map(Uri.decodeComponent).toList();
      final groupId = segments.first;
      if (segments.length == 1 && method == 'GET') {
        return demoJsonResponse({
          'group': _currentBotGroup(),
        }, request: request);
      }
      if (segments.length == 2 &&
          segments[1] == 'timeline' &&
          method == 'GET') {
        final messages = _allBotGroupMessages();
        final latestSeq = messages.isEmpty
            ? 0
            : (messages.last['seq'] as num?)?.toInt() ?? messages.length;
        return demoJsonResponse({
          'group': _currentBotGroup(),
          'messages': messages,
          'latestSeq': latestSeq,
          'hasMore': false,
          'liveActivities': const <Map<String, dynamic>>[],
        }, request: request);
      }
      if (segments.length == 2 && segments[1] == 'messages') {
        if (method == 'GET') {
          return demoJsonResponse({
            'messages': _allBotGroupMessages(),
          }, request: request);
        }
        if (method == 'POST') {
          final body = await readDemoRequestJsonBody(request);
          final content = body['content']?.toString().trim() ?? '';
          final userMessage = _postBotGroupMessage(
            groupId: groupId,
            content: content,
            english: english,
          );
          return demoJsonResponse(
            {
              'userMessage': userMessage,
              'routedBotIds': ['bot-alex'],
            },
            request: request,
            statusCode: 201,
          );
        }
      }
      if (segments.length == 2 && segments[1] == 'files' && method == 'GET') {
        return demoJsonResponse({
          'listing': {
            'groupId': groupId,
            'scope': query['scope'] ?? 'deliverables',
            'workspaceKind': query['scope'] ?? 'deliverables',
            'path': '',
            'entries': [
              {
                'name': 'release-checklist.md',
                'type': 'file',
                'path': 'release-checklist.md',
                'size': 368,
                'modifiedAt': DemoSeedData.isoOffset(minutes: 15),
                'displayName': 'release-checklist.md',
                'previewKind': 'markdown',
              },
            ],
            'totalCount': 1,
            'truncated': false,
          },
        }, request: request);
      }
      if (segments.length == 3 &&
          segments[1] == 'files' &&
          segments[2] == 'content' &&
          method == 'GET') {
        return demoTextResponse(
          DemoSeedData.buildReleaseChecklistMarkdown(english: english),
          request: request,
        );
      }
    }

    // 6. 小助手（TaskBots）
    if (method == 'GET' && path == '/taskbots') {
      return demoJsonResponse({'bots': _seedBots}, request: request);
    }
    if (method == 'GET' && path == '/taskbots/skills') {
      return demoJsonResponse({
        'skills': const <Map<String, dynamic>>[],
      }, request: request);
    }
    if (path.startsWith('/taskbots/')) {
      final rest = path.substring('/taskbots/'.length);
      final segments = rest.split('/').map(Uri.decodeComponent).toList();
      final botId = segments.first;
      final bot = _findBot(botId);
      if (segments.length == 1 && method == 'GET') {
        return demoJsonResponse({'bot': bot}, request: request);
      }
      if (segments.length == 2 && segments[1] == 'chat' && method == 'GET') {
        return demoJsonResponse({
          'thread': {
            'id': 'tb-thread-$botId',
            'botId': botId,
            'status': 'idle',
          },
          'activeTasks': const <Map<String, dynamic>>[],
          'messagePage': {
            'messages': _taskBotMessagesFor(bot, english: english),
            'hasMore': false,
          },
        }, request: request);
      }
      if (segments.length == 3 &&
          segments[1] == 'chat' &&
          segments[2] == 'messages' &&
          method == 'POST') {
        final body = await readDemoRequestJsonBody(request);
        final content = body['content']?.toString().trim() ?? '';
        final result = _postTaskBotMessage(
          bot,
          content: content,
          english: english,
        );
        return demoJsonResponse(result, request: request, statusCode: 201);
      }
    }

    // 7. 定时任务（Schedules）
    if (method == 'GET' && path == '/schedules') {
      final items = _allSchedules();
      return demoJsonResponse({
        'items': items,
        'total': items.length,
        'offset': 0,
      }, request: request);
    }
    if (method == 'GET' && path == '/schedule-runs') {
      return demoJsonResponse({
        'items': const <Map<String, dynamic>>[],
        'total': 0,
        'offset': 0,
      }, request: request);
    }
    if (path.startsWith('/schedules/')) {
      final rest = path.substring('/schedules/'.length);
      final segments = rest.split('/').map(Uri.decodeComponent).toList();
      final scheduleId = segments.first;
      if (segments.length == 1 && method == 'GET') {
        return demoJsonResponse({
          'schedule': _findSchedule(scheduleId),
        }, request: request);
      }
      if ((segments.length == 1 && method == 'PATCH') ||
          (segments.length == 2 &&
              (segments[1] == 'pause' || segments[1] == 'resume') &&
              method == 'POST')) {
        final body = await readDemoRequestJsonBody(request);
        final targetStatus = segments.length == 2
            ? (segments[1] == 'pause' ? 'paused' : 'active')
            : body['status']?.toString().trim();
        final updated = _updateScheduleStatus(scheduleId, targetStatus);
        return demoJsonResponse({'schedule': updated}, request: request);
      }
    }

    // 8. 其余只读 GET 安全兜底空响应，严禁 404 触发误导红框
    if (method == 'GET') {
      if (path.endsWith('/codex-account')) {
        return demoJsonResponse({
          'loggedIn': false,
          'accounts': const <Map<String, dynamic>>[],
        }, request: request);
      }
      if (path.endsWith('/antigravity-account')) {
        return demoJsonResponse({
          'installed': true,
          'loggedIn': false,
          'accounts': const <Map<String, dynamic>>[],
        }, request: request);
      }
      if (path == '/approval-rules') {
        return demoJsonResponse({
          'rules': const <Map<String, dynamic>>[],
        }, request: request);
      }
      return demoJsonResponse({
        'items': const <Map<String, dynamic>>[],
        'ok': true,
      }, request: request);
    }

    await readDemoRequestJsonBody(request);
    return demoUnsupportedActionResponse(request, english: english);
  }
}
