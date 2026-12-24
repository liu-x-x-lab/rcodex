import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/session_attachment.dart';
import 'package:remote_vibecoding_mobile/models/taskbot.dart';
import 'package:remote_vibecoding_mobile/screens/taskbot_files_screen.dart';
import 'package:remote_vibecoding_mobile/screens/taskbot_worklogs_screen.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/taskbots/taskbot_attachment_cards.dart';
import 'package:remote_vibecoding_mobile/widgets/taskbots/taskbot_avatar_picker_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/taskbots/taskbot_composer_bar.dart';
import 'package:remote_vibecoding_mobile/widgets/taskbots/taskbot_detail_sheets.dart';

class _TaskBotFeatureGateway {
  _TaskBotFeatureGateway(this.server);

  final HttpServer server;
  String? lastSourceFilter;
  String? lastDateQuery;
  Map<String, dynamic>? savedAvatarPayload;
  String? uploadedBase64;
  String? lastChatContent;
  List<dynamic>? lastChatAttachments;
  int uploadedMultipartBytes = 0;

  static Future<_TaskBotFeatureGateway> start() async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    final fixture = _TaskBotFeatureGateway(server);
    unawaited(fixture._serve());
    return fixture;
  }

  AuthConfig get config => AuthConfig(
    baseUrl: 'http://${server.address.address}:${server.port}',
    username: 'tester',
    token: 'test-token',
  );

  Future<void> _serve() async {
    await for (final req in server) {
      final path = req.uri.path;
      if (path == '/taskbots/bot-1/worklogs' && req.method == 'GET') {
        lastSourceFilter = req.uri.queryParameters['source'];
        lastDateQuery = req.uri.queryParameters['date'];
        await _json(req, HttpStatus.ok, {
          'ok': true,
          'date': lastDateQuery ?? '2026-12-04',
          'summary': {
            'todayDate': '2026-12-04',
            'todayTotal': 3,
            'todayFailed': 1,
            'todayDurationMs': 4200,
            'bySource': {'group': 2, 'chat': 1, 'task': 0, 'heartbeat': 0},
            'loadLevel': 'normal',
          },
          'entries': [
            if (lastSourceFilter == null || lastSourceFilter == 'all' || lastSourceFilter == 'group')
              {
                'id': 'wl-1',
                'botId': 'bot-1',
                'source': 'group',
                'sourceTitle': '核心研发群',
                'summary': lastDateQuery == '2026-12-03'
                    ? '完成前一日联调'
                    : '完成接口联调与测试验证',
                'status': 'succeeded',
                'durationMs': 1800,
                'createdAt': '2026-12-04T09:30:00.000Z',
              },
            if (lastSourceFilter == null || lastSourceFilter == 'all' || lastSourceFilter == 'chat')
              {
                'id': 'wl-2',
                'botId': 'bot-1',
                'source': 'chat',
                'sourceTitle': '单聊调试',
                'summary': '排查异常报错栈',
                'status': 'failed',
                'durationMs': 2400,
                'createdAt': '2026-12-04T10:15:00.000Z',
              },
          ],
          'totalCount': lastSourceFilter == 'group' ? 1 : 2,
          'availableDates': ['2026-12-04', '2026-12-03'],
          'report': null,
        });
      } else if (path == '/taskbots/bot-1/workspace-files' &&
          req.method == 'GET') {
        final scope = req.uri.queryParameters['scope'] ?? 'workspace';
        final subPath = req.uri.queryParameters['path'] ?? '';
        if (scope == 'workspace' && subPath.isEmpty) {
          await _json(req, HttpStatus.ok, {
            'ok': true,
            'listing': {
              'botId': 'bot-1',
              'scope': 'workspace',
              'workspaceKind': 'bound',
              'path': '',
              'parentPath': null,
              'entries': [
                {'name': 'lib', 'type': 'directory', 'path': 'lib'},
                {
                  'name': 'README.md',
                  'type': 'file',
                  'path': 'README.md',
                  'size': 128,
                  'previewKind': 'text',
                },
              ],
              'totalCount': 2,
              'truncated': false,
            },
          });
        } else if (scope == 'workspace' && subPath == 'lib') {
          await _json(req, HttpStatus.ok, {
            'ok': true,
            'listing': {
              'botId': 'bot-1',
              'scope': 'workspace',
              'workspaceKind': 'bound',
              'path': 'lib',
              'parentPath': '',
              'entries': [
                {
                  'name': 'main.dart',
                  'type': 'file',
                  'path': 'lib/main.dart',
                  'size': 512,
                  'previewKind': 'text',
                },
              ],
              'totalCount': 1,
              'truncated': false,
            },
          });
        } else {
          await _json(req, HttpStatus.ok, {
            'ok': true,
            'listing': {
              'botId': 'bot-1',
              'scope': 'home',
              'workspaceKind': 'managed',
              'path': '',
              'parentPath': null,
              'entries': [
                {
                  'name': 'MEMORY.md',
                  'kind': 'file',
                  'path': 'MEMORY.md',
                  'size': 256,
                  'previewKind': 'text',
                },
              ],
              'totalCount': 1,
              'truncated': false,
            },
          });
        }
      } else if (path == '/taskbots/bot-1/workspace-files/content' &&
          req.method == 'GET') {
        req.response.statusCode = HttpStatus.ok;
        req.response.headers.contentType = ContentType.text;
        req.response.headers.set(HttpHeaders.connectionHeader, 'close');
        req.response.write('# 工作区说明\n\n小助手工作区正常可读。');
        await req.response.close();
      } else if (path == '/taskbots/preset-avatars' && req.method == 'GET') {
        await _json(req, HttpStatus.ok, {
          'ok': true,
          'avatars': [
            {
              'id': 'pm',
              'name': '产品经理',
              'role': '产品定义',
              'mediaUrl': '/taskbots/avatars/preset-pm.webp',
              'mediaKind': 'image',
              'mascot': 'orca',
              'accessory': 'visor',
              'palette': 'ocean',
            },
            {
              'id': 'frontend',
              'name': '前端主程',
              'role': '界面开发',
              'mediaUrl': '/taskbots/avatars/preset-frontend.webp',
              'mediaKind': 'image',
              'mascot': 'coral',
              'accessory': 'spark',
              'palette': 'coral',
            },
          ],
        });
      } else if (path == '/taskbots/avatar-media' && req.method == 'POST') {
        final decoded = jsonDecode(await utf8.decodeStream(req)) as Map<String, dynamic>;
        uploadedBase64 = decoded['dataBase64']?.toString();
        await _json(req, HttpStatus.created, {
          'ok': true,
          'mediaUrl': '/taskbots/avatars/av-custom1234.png',
          'mediaKind': 'image',
          'mimeType': 'image/png',
          'byteSize': 16,
        });
      } else if (path == '/taskbots/bot-1/attachments' && req.method == 'POST') {
        final bytes = await req.fold<List<int>>(<int>[], (acc, chunk) => acc..addAll(chunk));
        uploadedMultipartBytes = bytes.length;
        await _json(req, HttpStatus.created, {
          'ok': true,
          'attachments': [
            {
              'id': 'att_tb_1',
              'originalName': 'design-spec.md',
              'mimeType': 'text/markdown',
              'size': 2048,
              'kind': 'file',
              'relativePath': '.rcodex/attachments/taskbot-bot-1/att_tb_1-design-spec.md',
              'absolutePath': '/tmp/att_tb_1-design-spec.md',
            },
          ],
        });
      } else if (path == '/taskbots/bot-1/attachments/att_tb_1' && req.method == 'GET') {
        req.response.statusCode = HttpStatus.ok;
        req.response.headers.contentType = ContentType.text;
        req.response.headers.set(HttpHeaders.connectionHeader, 'close');
        req.response.write('# Design Spec');
        await req.response.close();
      } else if (path == '/taskbots/bot-1/chat/messages' && req.method == 'POST') {
        final decoded = jsonDecode(await utf8.decodeStream(req)) as Map<String, dynamic>;
        lastChatContent = decoded['content']?.toString();
        lastChatAttachments = decoded['attachments'] as List<dynamic>?;
        await _json(req, HttpStatus.accepted, {
          'ok': true,
          'thread': {
            'id': 'thread-1',
            'botId': 'bot-1',
            'title': '设计助手',
            'status': 'running',
            'messages': [
              {
                'id': 'msg-user-1',
                'role': 'user',
                'content': lastChatContent ?? '',
                'attachments': lastChatAttachments ?? const [],
              },
            ],
          },
        });
      } else if (path == '/taskbots/bot-1' && req.method == 'PUT') {
        final decoded = jsonDecode(await utf8.decodeStream(req)) as Map<String, dynamic>;
        savedAvatarPayload = (decoded['avatar'] as Map?)?.cast<String, dynamic>();
        await _json(req, HttpStatus.ok, {
          'ok': true,
          'bot': {
            'id': 'bot-1',
            'name': '研发搭档',
            'provider': 'codex',
            'avatar': savedAvatarPayload ?? const {},
          },
        });
      } else {
        await _json(req, HttpStatus.notFound, {'error': 'not_found'});
      }
    }
  }

  Future<void> _json(
    HttpRequest req,
    int status,
    Map<String, dynamic> body,
  ) async {
    req.response.statusCode = status;
    req.response.headers.contentType = ContentType.json;
    req.response.headers.set(HttpHeaders.connectionHeader, 'close');
    req.response.write(jsonEncode(body));
    await req.response.close();
  }

  Future<void> close() => server.close(force: true);
}

Future<void> _waitFor(WidgetTester tester, Finder finder) async {
  for (var i = 0; i < 60; i++) {
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 20)),
    );
    await tester.pump(const Duration(milliseconds: 16));
    if (finder.evaluate().isNotEmpty) return;
  }
}

void main() {
  final previousOverrides = HttpOverrides.current;
  setUpAll(() {
    TestWidgetsFlutterBinding.ensureInitialized();
    HttpOverrides.global = null;
  });
  tearDownAll(() {
    HttpOverrides.global = previousOverrides;
  });

  final bot = TaskBotModel.fromJson({
    'id': 'bot-1',
    'name': '研发搭档',
    'provider': 'codex',
  });

  test('TaskBot 工作流水、目录列表与自定义头像 API 解析及上传', () async {
    final gateway = await _TaskBotFeatureGateway.start();
    addTearDown(gateway.close);

    const api = GatewayApi(requestTimeout: Duration(seconds: 2));
    final uploaded = await api.uploadTaskBotAvatarMedia(
      gateway.config,
      bytes: Uint8List.fromList([0x89, 0x50, 0x4E, 0x47, 1, 2, 3, 4, 5, 6, 7, 8]),
    );
    expect(gateway.uploadedBase64, isNotEmpty);
    expect(uploaded.mediaUrl, '/taskbots/avatars/av-custom1234.png');

    final listing = await api.fetchTaskBotWorkspaceFiles(
      gateway.config,
      'bot-1',
    );
    expect(listing.entries.length, 2);
  });

  testWidgets('TaskBotWorklogsScreen 保留统计与来源筛选，不提供日报生成入口', (tester) async {
    final gateway = await tester.runAsync(_TaskBotFeatureGateway.start);
    addTearDown(() => tester.runAsync(gateway!.close));

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: TaskBotWorklogsScreen(
          config: gateway!.config,
          bot: bot,
          gatewayApi: const GatewayApi(requestTimeout: Duration(seconds: 2)),
        ),
      ),
    );
    await _waitFor(tester, find.text('完成接口联调与测试验证'));
    await tester.pumpAndSettle();

    expect(find.text('总计 3 次'), findsOneWidget);
    expect(find.text('失败 1'), findsOneWidget);
    expect(find.text('排查异常报错栈'), findsOneWidget);

    await tester.tap(find.byKey(const ValueKey('taskbot-worklog-source-group')));
    for (var i = 0; i < 40 && gateway.lastSourceFilter != 'group'; i++) {
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 20)),
      );
      await tester.pump(const Duration(milliseconds: 16));
    }
    await tester.pumpAndSettle();
    expect(find.text('完成接口联调与测试验证'), findsOneWidget);
    expect(find.text('排查异常报错栈'), findsNothing);

    expect(find.text('工作流水'), findsOneWidget);
    expect(find.text('工作流水 (1)'), findsOneWidget);
    expect(
      find.byKey(const ValueKey('taskbot-generate-report-button')),
      findsNothing,
    );

    await tester.tap(find.text('2026-12-03'));
    await _waitFor(tester, find.text('完成前一日联调'));
    await tester.pumpAndSettle();
    expect(gateway.lastDateQuery, '2026-12-03');
    expect(gateway.lastSourceFilter, 'group');

    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(seconds: 11));
  });

  testWidgets('TaskBotFilesScreen 支持目录钻取、作用域切换与 Markdown 预览', (tester) async {
    final gateway = await tester.runAsync(_TaskBotFeatureGateway.start);
    addTearDown(() => tester.runAsync(gateway!.close));

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: TaskBotFilesScreen(
          config: gateway!.config,
          bot: bot,
          gatewayApi: const GatewayApi(requestTimeout: Duration(seconds: 2)),
        ),
      ),
    );
    await _waitFor(tester, find.text('README.md'));
    await tester.pumpAndSettle();

    expect(find.byKey(const ValueKey('taskbot-file-download-lib')), findsNothing);
    expect(
      find.byKey(const ValueKey('taskbot-file-download-README.md')),
      findsOneWidget,
    );

    await tester.tap(find.text('lib'));
    await _waitFor(tester, find.text('main.dart'));
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const ValueKey('taskbot-files-up-button')));
    await _waitFor(tester, find.text('README.md'));
    await tester.pumpAndSettle();

    await tester.tap(find.text('个人目录'));
    await _waitFor(tester, find.text('MEMORY.md'));
    expect(find.byTooltip('上传文件'), findsNothing);
    expect(find.text('当前目录只读'), findsOneWidget);
    await tester.pumpAndSettle();

    await tester.tap(find.text('工作区'));
    await _waitFor(tester, find.text('README.md'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('README.md'));
    await _waitFor(tester, find.textContaining('小助手工作区正常可读'));
    await tester.pumpAndSettle();
    expect(find.textContaining('小助手工作区正常可读'), findsOneWidget);

    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(seconds: 11));
  });

  testWidgets('TaskBotAvatarPickerSheet 支持选择预设头像并保存更新', (tester) async {
    final gateway = await tester.runAsync(_TaskBotFeatureGateway.start);
    addTearDown(() => tester.runAsync(gateway!.close));

    TaskBotModel? saved;
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Builder(
          builder: (context) => Scaffold(
            body: Center(
              child: FilledButton(
                onPressed: () async {
                  saved = await showTaskBotAvatarPickerSheet(
                    context,
                    config: gateway!.config,
                    bot: bot,
                    gatewayApi: const GatewayApi(requestTimeout: Duration(seconds: 2)),
                  );
                },
                child: const Text('打开头像选择'),
              ),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('打开头像选择'));
    await _waitFor(tester, find.byKey(const ValueKey('taskbot-preset-avatar-pm')));
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const ValueKey('taskbot-preset-avatar-pm')));
    await tester.pump();
    await tester.tap(find.byKey(const ValueKey('taskbot-avatar-save-button')));
    for (var i = 0; i < 40 && saved == null; i++) {
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 20)),
      );
      await tester.pump(const Duration(milliseconds: 16));
    }
    await tester.pumpAndSettle();

    expect(gateway!.savedAvatarPayload?['mediaUrl'], '/taskbots/avatars/preset-pm.webp');
    expect(saved?.avatar.mediaUrl, '/taskbots/avatars/preset-pm.webp');

    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(seconds: 11));
  });

  testWidgets('智能体操作面板的三个设置入口各显示一次并触发对应回调', (tester) async {
    final bot = TaskBotModel.fromJson({'id': 'bot-actions', 'name': '助手'});
    final opened = <String>[];
    const actions = ['settings', 'avatar-states', 'webhook'];
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: const Scaffold(body: SizedBox.expand()),
      ),
    );
    final context = tester.element(find.byType(Scaffold));
    for (final action in actions) {
      final closed = showTaskBotActionsSheet(
        context,
        bot: bot,
        heartbeatEnabled: false,
        canClearChat: false,
        onOpenBrain: () {},
        onOpenHeartbeat: () {},
        onOpenSchedules: () {},
        onOpenFiles: () {},
        onOpenAvatarPicker: () {},
        onOpenSettings: () => opened.add('settings'),
        onOpenAvatarStates: () => opened.add('avatar-states'),
        onOpenWebhook: () => opened.add('webhook'),
        onClearChat: () {},
      );
      await tester.pumpAndSettle();
      final row = find.byKey(ValueKey('taskbot-action-$action'));
      expect(row, findsOneWidget);
      await tester.ensureVisible(row);
      await tester.pumpAndSettle();
      await tester.tap(row);
      await tester.pumpAndSettle();
      expect(row, findsNothing);
      await closed;
      expect(opened, [action]);
      opened.clear();
    }
  });

  testWidgets('TaskBotDetailAppBar 采用轴对称三段悬浮胶囊并收拢次级操作到底部面板', (tester) async {
    var avatarTapped = false;
    var worklogsTapped = false;
    var filesTapped = false;
    var clearTapped = false;

    final sampleBot = TaskBotModel.fromJson({
      'id': 'bot-floating',
      'name': '设计助手机器人',
      'model': 'gpt-5.4',
      'workspacePath': '/workspace/rcodex',
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          extendBodyBehindAppBar: true,
          appBar: TaskBotDetailAppBar(
            bot: sampleBot,
            avatarStateKey: 'idle',
            heartbeatEnabled: true,
            canClearChat: true,
            onOpenSessionList: () {},
            onScrollToTop: () {},
            onAvatarTap: () => avatarTapped = true,
            onOpenWorklogs: () => worklogsTapped = true,
            onOpenBrain: () {},
            onOpenHeartbeat: () {},
            onOpenSchedules: () {},
            onOpenFiles: () => filesTapped = true,
            onOpenAvatarPicker: () {},
            onClearChat: () => clearTapped = true,
          ),
          body: const SizedBox.expand(),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const ValueKey('taskbot-app-bar-fade')), findsOneWidget);
    expect(find.byKey(const ValueKey('taskbot-open-drawer-button')), findsOneWidget);
    expect(find.byKey(const ValueKey('taskbot-floating-title-surface')), findsOneWidget);

    final actionSurface = find.byKey(
      const ValueKey('taskbot-floating-actions-surface'),
    );
    expect(actionSurface, findsOneWidget);
    expect(
      find.descendant(of: actionSurface, matching: find.byType(IconButton)),
      findsNWidgets(2),
    );
    expect(find.byType(PopupMenuButton<String>), findsNothing);

    await tester.tap(find.byKey(const ValueKey('taskbot-floating-title-surface')));
    await tester.pump();
    expect(avatarTapped, isTrue);

    await tester.tap(find.byKey(const ValueKey('taskbot-worklogs-button')));
    expect(worklogsTapped, isTrue);

    await tester.tap(find.byKey(const ValueKey('taskbot-more-menu-button')));
    await tester.pumpAndSettle();

    expect(find.byKey(const ValueKey('taskbot-action-brain')), findsOneWidget);
    expect(find.byKey(const ValueKey('taskbot-action-heartbeat')), findsOneWidget);
    expect(find.text('已开启'), findsOneWidget);
    expect(find.byKey(const ValueKey('taskbot-action-schedules')), findsOneWidget);
    expect(find.byKey(const ValueKey('taskbot-action-files')), findsOneWidget);
    expect(find.byKey(const ValueKey('taskbot-action-avatar')), findsOneWidget);
    expect(find.byKey(const ValueKey('taskbot-action-clear')), findsOneWidget);

    await tester.tap(find.byKey(const ValueKey('taskbot-action-files')));
    await tester.pumpAndSettle();
    expect(filesTapped, isTrue);
    expect(clearTapped, isFalse);
  });

  testWidgets('TaskBot 支持附件上传、纯附件发送、失败重试及零描边消息附件渲染', (tester) async {
    final gateway = await tester.runAsync(_TaskBotFeatureGateway.start);
    addTearDown(() => tester.runAsync(gateway!.close));

    final tempDir = await tester.runAsync(
      () => Directory.systemTemp.createTemp('rcodex_taskbot_att_test_'),
    );
    addTearDown(() => tester.runAsync(() => tempDir!.delete(recursive: true)));
    final sampleFile = File('${tempDir!.path}/design-spec.md');
    await tester.runAsync(() => sampleFile.writeAsString('# Spec Body'));

    const api = GatewayApi(requestTimeout: Duration(seconds: 2));
    final uploaded = (await tester.runAsync(
      () => api.uploadTaskBotAttachments(
        gateway!.config,
        botId: 'bot-1',
        files: [
          PendingSessionAttachmentModel(
            name: 'design-spec.md',
            path: sampleFile.path,
            size: 11,
          ),
        ],
      ),
    ))!;
    expect(gateway!.uploadedMultipartBytes, greaterThan(0));
    expect(uploaded, hasLength(1));
    expect(uploaded.first.id, 'att_tb_1');

    final thread = (await tester.runAsync(
      () => api.sendTaskBotChatMessage(
        gateway.config,
        'bot-1',
        content: '',
        attachments: uploaded,
      ),
    ))!;
    expect(gateway.lastChatContent, '');
    expect(gateway.lastChatAttachments, hasLength(1));
    expect(thread.messages.first.attachments, hasLength(1));
    expect(thread.messages.first.attachments.first.originalName, 'design-spec.md');

    final downloaded = (await tester.runAsync(
      () => api.downloadTaskBotAttachment(
        gateway.config,
        botId: 'bot-1',
        attachmentId: 'att_tb_1',
        fileName: 'design-spec.md',
      ),
    ))!;
    expect(await tester.runAsync(() => downloaded.file.readAsString()), '# Design Spec');
    await tester.runAsync(
      () async => downloaded.temporaryDirectory?.delete(recursive: true),
    );

    final controller = TextEditingController();
    addTearDown(controller.dispose);
    var attachTapped = false;
    var removedIdx = -1;
    var submitted = false;
    var retried = false;

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: Column(
            children: [
              Expanded(
                child: ListView(
                  children: [
                    TaskBotMessageAttachments(
                      botId: 'bot-1',
                      attachments: uploaded,
                      gatewayConfig: gateway.config,
                      gatewayApi: api,
                    ),
                    TaskBotPendingUserMessageCard(
                      localId: 'local-1',
                      content: '补发方案',
                      attachmentNames: const ['design-spec.md'],
                      failed: true,
                      errorMessage: '网络超时',
                      onRetry: () => retried = true,
                    ),
                  ],
                ),
              ),
              TaskBotComposerBar(
                controller: controller,
                hintText: '给助手发消息',
                enabled: true,
                submitting: false,
                canInterrupt: false,
                pendingAttachments: [
                  PendingSessionAttachmentModel(
                    name: 'design-spec.md',
                    path: sampleFile.path,
                    size: 2048,
                  ),
                ],
                onPickAttachments: () => attachTapped = true,
                onRemoveAttachment: (i) => removedIdx = i,
                onSubmit: () => submitted = true,
                onInterrupt: () {},
                providerSelector: const SizedBox.shrink(),
                runtimeSelector: const SizedBox.shrink(),
              ),
            ],
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const ValueKey('taskbot-msg-attachment-att_tb_1')), findsOneWidget);
    expect(find.text('design-spec.md · 2 KB'), findsOneWidget);
    expect(find.text('2 KB · 点击预览'), findsOneWidget);
    expect(find.byKey(const ValueKey('taskbot-pending-attachments-strip')), findsOneWidget);

    // 验证附件芯片与消息附件卡均遵循 Zero-Border-Default（无 Border.all）
    final chipBox =
        tester
                .widget<Container>(
                  find.byKey(const ValueKey('taskbot-pending-attachment-0')),
                )
                .decoration!
            as BoxDecoration;
    expect(chipBox.border, isNull);

    await tester.tap(find.byKey(const ValueKey('taskbot-attach-button')));
    expect(attachTapped, isTrue);

    // 文本为空但存在待上传附件时允许直接发送
    await tester.tap(find.byKey(const ValueKey('taskbot-composer-action')));
    expect(submitted, isTrue);

    await tester.tap(find.byKey(const ValueKey('taskbot-pending-attachment-remove-0')));
    expect(removedIdx, 0);

    await tester.tap(find.byKey(const ValueKey('taskbot-pending-retry-local-1')));
    expect(retried, isTrue);
  });
}
