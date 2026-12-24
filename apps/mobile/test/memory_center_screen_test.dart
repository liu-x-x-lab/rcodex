import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/l10n/domains/bot_memory_text.dart';
import 'support/settings_review.dart';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/memory_center.dart';
import 'package:remote_vibecoding_mobile/screens/memory_center_screen.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';

class _MemoryTestGateway {
  _MemoryTestGateway(this.server, {this.disabled = false});

  final HttpServer server;
  final bool disabled;
  String projectName = 'rCodex';
  String lastScopeQuery = 'all';
  String lastQueryText = '';
  bool pinned = false;
  int entryVersion = 1;
  String entryTitle = 'Gateway 发布规范';
  String entryContent = '正文：必须从 origin/main 构建正式版本。';
  int forgetCount = 0;
  int distillCount = 0;
  int openVikingTestCount = 0;

  static Future<_MemoryTestGateway> start({bool disabled = false}) async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    final fixture = _MemoryTestGateway(server, disabled: disabled);
    unawaited(fixture._serve());
    return fixture;
  }

  AuthConfig get config => AuthConfig(
    baseUrl: 'http://${server.address.address}:${server.port}',
    username: 'tester',
    token: 'test-token',
  );

  Map<String, dynamic> _entryJson() => {
    'id': 'mem-1',
    'uri': 'viking://resources/projects/demo/convention/mem-1.md',
    'version': entryVersion,
    'title': entryTitle,
    'scope': 'project',
    'kind': 'convention',
    'tier': 'L2_EXPERIENCE',
    'status': 'active',
    'pinned': pinned,
    'abstract': '发布规范摘要',
    'relatedPaths': ['scripts/build.sh'],
    'projectId': 'proj-1',
    'hitCount': 5,
    'readCount': 2,
    'createdAt': '2026-12-01T00:00:00.000Z',
    'updatedAt': '2026-12-04T09:00:00.000Z',
  };

  Future<void> _serve() async {
    await for (final req in server) {
      final path = req.uri.path;
      if (path == '/memory/v2/status' && req.method == 'GET') {
        await _json(req, HttpStatus.ok, {
          'mode': disabled ? 'disabled' : 'openviking',
          'health': disabled ? 'disabled' : 'healthy',
          'engineVersion': disabled ? null : 'ov-1.4.2',
          'circuitState': 'closed',
          'counts': {
            'active': disabled ? 0 : 12,
            'pinned': pinned ? 3 : 2,
            'pendingApprovals': 1,
            'stale': 2,
            'conflicts': 0,
            'trash': 0,
            'totalHits': 20,
            'totalReads': 10,
          },
          'facets': {
            'projects': [
              {
                'projectId': 'proj-1',
                'name': projectName,
                'canonicalRepoRoot': '/repo',
                'activeCount': 12,
                'staleCount': 2,
              },
            ],
            'groups': const [],
            'bots': const [],
          },
        });
      } else if (path == '/memory/v2/entries' && req.method == 'GET') {
        lastScopeQuery = req.uri.queryParameters['scope'] ?? 'all';
        lastQueryText = req.uri.queryParameters['query'] ?? '';
        final items = disabled || forgetCount > 0
            ? const <Map<String, dynamic>>[]
            : [_entryJson()];
        await _json(req, HttpStatus.ok, {
          'items': items,
          'nextCursor': null,
          'totalEstimate': items.length,
          'effectiveSearchMode': 'keyword',
        });
      } else if (path == '/memory/v2/entries/mem-1/content' &&
          req.method == 'GET') {
        await _json(req, HttpStatus.ok, {
          'id': 'mem-1',
          'uri': 'viking://resources/projects/demo/convention/mem-1.md',
          'version': entryVersion,
          'level': 'full',
          'content': entryContent,
          'estimatedTokens': 24,
          'truncated': false,
          'source': 'openviking',
        });
      } else if (path == '/memory/v2/entries/mem-1/pin' &&
          req.method == 'POST') {
        final decoded =
            jsonDecode(await utf8.decodeStream(req)) as Map<String, dynamic>;
        pinned = decoded['pinned'] == true;
        entryVersion += 1;
        await _json(req, HttpStatus.ok, {'entry': _entryJson()});
      } else if (path == '/memory/v2/entries/mem-1' && req.method == 'PATCH') {
        final decoded =
            jsonDecode(await utf8.decodeStream(req)) as Map<String, dynamic>;
        entryTitle = decoded['title']?.toString() ?? entryTitle;
        entryContent = decoded['content']?.toString() ?? entryContent;
        entryVersion += 1;
        await _json(req, HttpStatus.ok, {'entry': _entryJson()});
      } else if (path == '/memory/v2/entries/mem-1/forget' &&
          req.method == 'POST') {
        forgetCount += 1;
        await _json(req, HttpStatus.ok, {'entry': _entryJson()});
      } else if (path == '/memory/distill' && req.method == 'POST') {
        distillCount += 1;
        await _json(req, HttpStatus.ok, {'ok': true});
      } else if (path == '/console-api/system/components' &&
          req.method == 'GET') {
        await _json(req, HttpStatus.ok, {
          'ok': true,
          'components': {
            'openViking': {
              'config': {
                'enabled': !disabled,
                'baseUrl': 'http://127.0.0.1:1933',
                'hasApiKey': false,
              },
              'runtime': {
                'status': disabled ? 'disabled' : 'healthy',
                'circuitState': 'closed',
                'version': disabled ? null : 'ov-1.4.2',
              },
            },
          },
        });
      } else if (path == '/console-api/system/components/openviking/test' &&
          req.method == 'POST') {
        openVikingTestCount += 1;
        await _json(req, HttpStatus.ok, {
          'ok': true,
          'healthy': !disabled,
          'latencyMs': 18,
          'version': 'ov-1.4.2',
          'message': disabled ? '未启用' : '连接健康',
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

  setUpAll(loadSettingsReviewFonts);
  for (final english in [false, true]) {
    testWidgets('记忆中心 320dp 项目筛选与条目菜单 en=$english', (tester) async {
      tester.view.physicalSize = const Size(320, 760);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      AppText.setResolvedLocale(Locale(english ? 'en' : 'zh'));
      addTearDown(() => AppText.setResolvedLocale(const Locale('zh')));
      expect(
        [
          'preference',
          'decision',
          'experience',
          'rule',
          'digest',
          'fact',
          'other',
        ].map(BotMemoryText.memoryKind),
        english
            ? [
                'Preference',
                'Decision',
                'Experience',
                'Rule',
                'Digest',
                'Fact',
                'Note',
              ]
            : ['偏好', '决策', '经验', '规则', '摘要', '事实', '记录'],
      );
      final gateway = (await tester.runAsync(
        () => _MemoryTestGateway.start(),
      ))!;
      addTearDown(() => tester.runAsync(gateway.close));
      gateway.pinned = true;
      gateway.projectName = 'rCodex long project name with spaces 123456789';
      final key = GlobalKey();
      await tester.pumpWidget(
        RepaintBoundary(
          key: key,
          child: MaterialApp(
            debugShowCheckedModeBanner: false,
            theme: english
                ? AppThemeFactory.warmCharcoal()
                : AppThemeFactory.warmPaper(),
            home: MemoryCenterScreen(config: gateway.config),
          ),
        ),
      );
      final more = find.byKey(const ValueKey('memory-entry-more-mem-1'));
      await _waitFor(tester, more);
      await tester.pumpAndSettle();
      expect(tester.getSize(more), const Size.square(44));
      expect(find.textContaining(english ? '· Note' : '· 记录'), findsOneWidget);
      expect(find.byIcon(Icons.delete_outline_rounded), findsNothing);
      await captureSettingsReview(tester, key, 'memory-320-$english');
      await tester.tap(find.byKey(const ValueKey('memory-project-filter')));
      await tester.pumpAndSettle();
      gateway.entryTitle = 'Filtered entry';
      await tester.tap(find.text(gateway.projectName));
      await tester.pumpAndSettle();
      await _waitFor(tester, find.text('Filtered entry'));
      expect(find.text('Filtered entry'), findsOneWidget);
      expect(find.text(gateway.projectName), findsOneWidget);
      await tester.tap(more);
      await tester.pumpAndSettle();
      expect(find.text(english ? 'Unpin' : '取消置顶'), findsOneWidget);
      expect(find.text(english ? 'View and edit' : '查看与编辑'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  }

  test('MemoryGovernanceStatusModel 与 OpenVikingComponentSnapshotModel 解析', () {
    final status = MemoryGovernanceStatusModel.fromJson({
      'mode': 'openviking',
      'health': 'healthy',
      'engineVersion': 'ov-1.4.2',
      'counts': {'active': 10, 'pinned': 2, 'pendingApprovals': 1, 'stale': 3},
    });
    expect(status.isDisabled, isFalse);
    expect(status.counts.active, 10);
    expect(status.counts.stale, 3);

    final comp = OpenVikingComponentSnapshotModel.fromJson({
      'config': {'enabled': true, 'baseUrl': 'http://127.0.0.1:1933'},
      'runtime': {'status': 'healthy', 'circuitState': 'closed'},
    });
    expect(comp.isHealthy, isTrue);
  });

  testWidgets('MemoryCenterScreen 支持摘要、搜索筛选、置顶、编辑、提炼、删除与组件检测', (tester) async {
    final gateway = await tester.runAsync(() => _MemoryTestGateway.start());
    addTearDown(() => tester.runAsync(gateway!.close));

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: MemoryCenterScreen(
          config: gateway!.config,
          gatewayApi: const GatewayApi(requestTimeout: Duration(seconds: 2)),
        ),
      ),
    );
    await _waitFor(tester, find.text('Gateway 发布规范'));
    await tester.pumpAndSettle();

    // 顶部轻摘要
    expect(find.text('12'), findsOneWidget);
    expect(find.text('2'), findsOneWidget);
    expect(find.text('3'), findsOneWidget);

    // 筛选域 + 搜索
    await tester.tap(find.byKey(const ValueKey('memory-scope-project')));
    for (var i = 0; i < 40 && gateway.lastScopeQuery != 'project'; i++) {
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 20)),
      );
      await tester.pump(const Duration(milliseconds: 16));
    }
    expect(gateway.lastScopeQuery, 'project');

    await tester.enterText(
      find.byKey(const ValueKey('memory-search-input')),
      '发布',
    );
    await tester.testTextInput.receiveAction(TextInputAction.done);
    for (var i = 0; i < 40 && gateway.lastQueryText != '发布'; i++) {
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 20)),
      );
      await tester.pump(const Duration(milliseconds: 16));
    }
    expect(gateway.lastQueryText, '发布');

    // 置顶切换
    await tester.tap(find.byKey(const ValueKey('memory-entry-more-mem-1')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('memory-entry-pin-mem-1')));
    for (var i = 0; i < 40 && !gateway.pinned; i++) {
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 20)),
      );
      await tester.pump(const Duration(milliseconds: 16));
    }
    await tester.pumpAndSettle();
    expect(gateway.pinned, isTrue);

    // 打开全文详情并编辑保存
    await tester.tap(find.text('Gateway 发布规范'));
    await _waitFor(tester, find.text('正文：必须从 origin/main 构建正式版本。'));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('memory-detail-edit-button')));
    await tester.pumpAndSettle();
    await tester.enterText(
      find.byKey(const ValueKey('memory-edit-title-input')),
      'Gateway 正式发布规范',
    );
    final saveEditBtn = find.byKey(const ValueKey('memory-edit-save-button'));
    await tester.ensureVisible(saveEditBtn);
    await tester.tap(saveEditBtn);
    for (var i = 0; i < 60 && gateway.entryTitle != 'Gateway 正式发布规范'; i++) {
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 20)),
      );
      await tester.pump(const Duration(milliseconds: 16));
    }
    expect(gateway.entryTitle, 'Gateway 正式发布规范');
    await _waitFor(tester, find.text('Gateway 正式发布规范'));
    await tester.pumpAndSettle();

    // 手动提炼
    await tester.tap(find.byKey(const ValueKey('memory-distill-button')));
    for (var i = 0; i < 40 && gateway.distillCount == 0; i++) {
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 20)),
      );
      await tester.pump(const Duration(milliseconds: 16));
    }
    await tester.pumpAndSettle();
    expect(gateway.distillCount, 1);

    // OpenViking 状态检测
    await tester.tap(find.byKey(const ValueKey('memory-components-button')));
    await _waitFor(
      tester,
      find.byKey(const ValueKey('openviking-test-button')),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('openviking-test-button')));
    for (var i = 0; i < 40 && gateway.openVikingTestCount == 0; i++) {
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 20)),
      );
      await tester.pump(const Duration(milliseconds: 16));
    }
    await tester.pumpAndSettle();
    expect(gateway.openVikingTestCount, 1);
    expect(find.byType(BottomSheet), findsNothing);
    expect(find.textContaining('OpenViking'), findsNothing);
    await tester.tap(find.byKey(const ValueKey('memory-components-button')));
    await tester.pumpAndSettle();

    // 删除条目确认
    await tester.tap(find.byKey(const ValueKey('memory-entry-more-mem-1')));
    await tester.pumpAndSettle();
    final delete = find.byKey(const ValueKey('memory-entry-delete-mem-1'));
    await tester.ensureVisible(delete);
    await tester.pumpAndSettle();
    await tester.tap(delete);
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, '删除'));
    for (var i = 0; i < 40 && gateway.forgetCount == 0; i++) {
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 20)),
      );
      await tester.pump(const Duration(milliseconds: 16));
    }
    await tester.pumpAndSettle();
    expect(gateway.forgetCount, 1);
    await _waitFor(tester, find.text('当前筛选下暂无记忆'));
    await tester.pumpAndSettle();
    expect(find.text('当前筛选下暂无记忆'), findsOneWidget);

    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(seconds: 11));
  });

  testWidgets('未启用 OpenViking 时展示清晰空态引导且不报错', (tester) async {
    final gateway = await tester.runAsync(
      () => _MemoryTestGateway.start(disabled: true),
    );
    addTearDown(() => tester.runAsync(gateway!.close));

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: MemoryCenterScreen(
          config: gateway!.config,
          gatewayApi: const GatewayApi(requestTimeout: Duration(seconds: 2)),
        ),
      ),
    );
    await _waitFor(tester, find.text('长期记忆服务未启用，当前为本地模式'));
    await tester.pumpAndSettle();
    expect(find.text('当前筛选下暂无记忆'), findsOneWidget);

    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(seconds: 11));
  });
}
