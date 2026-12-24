part of 'demo_gateway_engine.dart';

extension _SessionHttpRoutes on DemoGatewayEngine {
  Future<http.StreamedResponse?> _sessionRoute(
    http.BaseRequest request,
    String method,
    String path,
    Map<String, String> query,
    bool english,
  ) async {
    // 3. 文件系统根与安全预览
    if (method == 'GET' && path == '/filesystem/roots') {
      return demoJsonResponse({
        'roots': [DemoModeConfig.demoWorkspacePath],
        'defaultRoot': DemoModeConfig.demoWorkspacePath,
      }, request: request);
    }
    if (method == 'GET' && path == '/filesystem/list') {
      return demoJsonResponse({
        'path': query['path'] ?? DemoModeConfig.demoWorkspacePath,
        'entries': [
          {
            'name': 'src',
            'path': '${DemoModeConfig.demoWorkspacePath}/src',
            'type': 'directory',
            'isDirectory': true,
          },
          {
            'name': 'README.md',
            'path': '${DemoModeConfig.demoWorkspacePath}/README.md',
            'type': 'file',
            'isDirectory': false,
          },
        ],
        'truncated': false,
        'isWithinAllowedRoots': true,
      }, request: request);
    }
    if (method == 'GET' &&
        (path == '/filesystem/read' || path == '/documents/render')) {
      return demoJsonResponse({
        'title': 'README.md',
        'markdown': DemoSeedData.buildReleaseChecklistMarkdown(
          english: english,
        ),
      }, request: request);
    }

    // 4. 会话全闭环
    if (method == 'GET' && path == '/sessions') {
      final visibility = query['visibility'] ?? 'active';
      final items = visibility == 'hidden'
          ? const <Map<String, dynamic>>[]
          : _allSessions();
      return demoJsonResponse({
        'items': items,
        'hasMore': false,
        'nextCursor': null,
      }, request: request);
    }
    if (method == 'POST' && path == '/sessions') {
      final body = await readDemoRequestJsonBody(request);
      final session = _createDemoSession(body, english: english);
      return demoJsonResponse(
        {'session': session},
        request: request,
        statusCode: 201,
      );
    }
    if (path.startsWith('/sessions/')) {
      final rest = path.substring('/sessions/'.length);
      final segments = rest.split('/').map(Uri.decodeComponent).toList();
      final sessionId = segments.first;
      if (segments.length == 1 &&
          method == 'DELETE' &&
          _drafts.remove(sessionId) != null) {
        return demoJsonResponse({'ok': true}, request: request);
      }
      if (segments.length >= 2 &&
          segments[1] == 'attachments' &&
          method == 'POST') {
        // 演示模式仅保留附件元数据，分片入口回退到现有 multipart 上传。
        if (request is! http.MultipartRequest) {
          return demoJsonResponse({}, request: request, statusCode: 404);
        }
        final files = [
          for (final file in request.files)
            {
              'id': 'demo-file-${++_sequence}',
              'originalName': file.filename,
              'size': file.length,
              'kind':
                  RegExp(
                    r'\.(png|jpe?g|gif|webp)$',
                    caseSensitive: false,
                  ).hasMatch(file.filename ?? '')
                  ? 'image'
                  : 'file',
              'mimeType': file.contentType.toString(),
              'relativePath': 'demo/${file.filename}',
              'absolutePath': '/demo/${file.filename}',
            },
        ];
        await request.finalize().drain<void>();
        return demoJsonResponse(
          {'attachments': files},
          request: request,
          statusCode: 201,
        );
      }
      if (segments.length == 1 && method == 'GET') {
        final found = _findSession(sessionId);
        if (found != null) {
          return demoJsonResponse({'session': found}, request: request);
        }
      }
      if (segments.length == 2 && segments[1] == 'summary' && method == 'GET') {
        final found = _findSession(sessionId);
        final pendingCount = _approvalsForSession(
          sessionId,
        ).where((a) => a['status'] == 'pending').length;
        return demoJsonResponse({
          'summary': {
            'session': found,
            'changedFilesCount': sessionId == DemoSeedData.devSessionId ? 2 : 0,
            'pendingApprovalCount': pendingCount,
          },
        }, request: request);
      }
      if (segments.length == 2 && segments[1] == 'events' && method == 'GET') {
        final events = _eventsForSession(sessionId);
        return demoJsonResponse({
          'events': events,
          'hasMore': false,
        }, request: request);
      }
      if (segments.length == 2 &&
          segments[1] == 'approvals' &&
          method == 'GET') {
        final list = _approvalsForSession(sessionId);
        final filtered = query['status'] == 'pending'
            ? list.where((a) => a['status'] == 'pending').toList()
            : list;
        return demoJsonResponse({'approvals': filtered}, request: request);
      }
      if (segments.length == 2 &&
          (segments[1] == 'changes' || segments[1] == 'file-changes') &&
          method == 'GET') {
        final changes = sessionId == DemoSeedData.devSessionId
            ? _seedFileChanges
            : const <String, dynamic>{
                'files': <Map<String, dynamic>>[],
                'changedFilesCount': 0,
                'insertions': 0,
                'deletions': 0,
                'hasLargeDiff': false,
              };
        return demoJsonResponse({'changes': changes}, request: request);
      }
      if (((segments.length == 3 &&
                  segments[1] == 'changes' &&
                  segments[2] == 'diff') ||
              (segments.length == 2 && segments[1] == 'diff')) &&
          method == 'GET') {
        final filePath = query['path'] ?? '';
        final diffText = _seedDiffs[filePath] ?? _seedDiffs.values.first;
        return demoJsonResponse({
          'diff': {
            'path': filePath.isNotEmpty ? filePath : _seedDiffs.keys.first,
            'diff': diffText,
            'cursor': 0,
            'truncated': false,
            'maxLines': 300,
          },
        }, request: request);
      }
      if (segments.length == 2 &&
          (segments[1] == 'continue' || segments[1] == 'turns') &&
          method == 'POST') {
        final body = await readDemoRequestJsonBody(request);
        final prompt = body['prompt']?.toString().trim() ?? '';
        final session = _continueDemoSession(
          sessionId,
          prompt: prompt,
          attachments: body['attachments'] as List? ?? const [],
          english: english,
        );
        return demoJsonResponse({'session': session}, request: request);
      }
      if (segments.length == 2 &&
          segments[1] == 'interrupt' &&
          method == 'POST') {
        await readDemoRequestJsonBody(request);
        final session = _interruptDemoSession(sessionId);
        return demoJsonResponse({'session': session}, request: request);
      }
      if (segments.length == 4 &&
          segments[1] == 'approvals' &&
          segments[3] == 'resolve' &&
          method == 'POST') {
        final body = await readDemoRequestJsonBody(request);
        final decision = body['decision']?.toString().trim() ?? 'approved';
        _resolveDemoApproval(
          sessionId: sessionId,
          approvalId: segments[2],
          decision: decision,
          english: english,
        );
        return demoJsonResponse({'ok': true}, request: request);
      }
    }
    if (method == 'POST' && path.startsWith('/approvals/')) {
      final parts = path.substring('/approvals/'.length).split('/');
      if (parts.length == 2 && parts[1] == 'decision') {
        final body = await readDemoRequestJsonBody(request);
        final decision = body['decision']?.toString().trim() ?? 'approved';
        _resolveDemoApproval(
          sessionId: DemoSeedData.devSessionId,
          approvalId: Uri.decodeComponent(parts[0]),
          decision: decision,
          english: english,
        );
        return demoJsonResponse({'ok': true}, request: request);
      }
    }

    return null;
  }
}
