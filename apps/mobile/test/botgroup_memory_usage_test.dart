import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/botgroup.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_memory_widgets.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_workflow_cards.dart';

void main() {
  const config = AuthConfig(
    baseUrl: 'http://127.0.0.1:8787',
    username: 'tester',
    token: 'test-token',
  );

  tearDown(() {
    AppText.setLocalePreset(AppLocalePreset.system);
    AppText.setResolvedLocale(const Locale('zh'));
  });

  test('BotGroupMessageModel.fromJson 完整解析 memoryTrace 与 memoryCapture', () {
    final msg = BotGroupMessageModel.fromJson({
      'seq': 12,
      'id': 'msg-12',
      'groupId': 'g-1',
      'senderType': 'bot',
      'senderBotId': 'dev-1',
      'senderName': '前端开发',
      'senderRole': 'dev',
      'kind': 'chat',
      'content': '已完成记忆展示修复',
      'meta': {
        'memoryTrace': {
          'mode': 'openviking',
          'repoMapIncluded': true,
          'estimatedTokens': 320,
          'latencyMs': 42,
          'recalledEntries': [
            {
              'id': 'mem-1',
              'uri': 'viking://resources/projects/demo/rules/1.md',
              'title': '群聊不回退已有改动',
              'scope': 'project',
              'status': 'active',
              'pinned': true,
              'abstract': '协作群并行开发禁止回退他人未提交文件',
            },
          ],
          'toolCalls': [
            {
              'tool': 'memory_search',
              'query': 'botgroup memoryTrace',
              'hitCount': 3,
              'latencyMs': 18,
              'status': 'ok',
            },
          ],
        },
        'memoryCapture': {
          'turnId': 'msg-12',
          'capturedEntries': [
            {
              'id': 'cap-1',
              'uri': 'viking://resources/groups/g-1/digest.md',
              'version': 2,
              'title': '三端记忆记录对齐约定',
              'scope': 'group',
              'abstract': '群消息同时支持 recalledEntries、toolCalls 与 memoryCapture',
              'relatedPathsCount': 2,
              'pinned': false,
            },
          ],
          'pendingProposals': [
            {
              'id': 'prop-1',
              'targetType': 'constitution',
              'title': '新增群记忆规范提案',
            },
          ],
          'redactedSecretCount': 1,
        },
      },
    });

    expect(msg.memoryTrace, isNotNull);
    expect(msg.memoryTrace!.hasActivity, isTrue);
    expect(msg.memoryTrace!.repoMapIncluded, isTrue);
    expect(msg.memoryTrace!.recalledEntries, hasLength(1));
    expect(msg.memoryTrace!.recalledEntries.first.title, '群聊不回退已有改动');
    expect(msg.memoryTrace!.recalledEntries.first.pinned, isTrue);
    expect(msg.memoryTrace!.toolCalls, hasLength(1));
    expect(
      msg.memoryTrace!.toolCalls.first.targetLabel,
      'botgroup memoryTrace',
    );
    expect(msg.memoryTrace!.toolCalls.first.count, 3);

    expect(msg.memoryCapture, isNotNull);
    expect(msg.memoryCapture!.hasActivity, isTrue);
    expect(msg.memoryCapture!.capturedEntries, hasLength(1));
    expect(msg.memoryCapture!.capturedEntries.first.title, '三端记忆记录对齐约定');
    expect(msg.memoryCapture!.pendingProposals, hasLength(1));
    expect(msg.memoryCapture!.redactedSecretCount, 1);
  });

  testWidgets('仅主动调用记忆工具时展示工具条并支持展开查看明细', (tester) async {
    AppText.setLocalePreset(AppLocalePreset.zh);
    final message = BotGroupMessageModel.fromJson({
      'seq': 20,
      'id': 'msg-20',
      'groupId': 'g-1',
      'senderType': 'bot',
      'senderBotId': 'dev-1',
      'senderName': '前端开发',
      'kind': 'chat',
      'content': '已检索历史经验。',
      'meta': {
        'memoryTrace': {
          'mode': 'openviking',
          'repoMapIncluded': false,
          'estimatedTokens': 0,
          'latencyMs': 0,
          'recalledEntries': const [],
          'toolCalls': [
            {
              'tool': 'mcp_rcodex_memory_memory_search',
              'query': 'Android APK 打包铁律',
              'count': 2,
              'status': 'ok',
            },
          ],
        },
      },
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmCharcoal(),
        home: Scaffold(
          body: SingleChildScrollView(
            child: BotGroupMessageCard(message: message, gatewayConfig: config),
          ),
        ),
      ),
    );
    await tester.pump();

    expect(find.text('调用 1 次记忆工具'), findsOneWidget);
    expect(find.text('Android APK 打包铁律'), findsNothing);

    await tester.tap(find.text('调用 1 次记忆工具'));
    await tester.pumpAndSettle();

    expect(find.text('检索记忆'), findsOneWidget);
    expect(find.text('Android APK 打包铁律'), findsOneWidget);
    expect(find.text('命中 2 条'), findsOneWidget);
    expect(find.text('记忆中心'), findsOneWidget);
  });

  testWidgets('同时存在召回、工具调用与本轮沉淀时完整展示且无记忆消息保持空白', (tester) async {
    AppText.setLocalePreset(AppLocalePreset.zh);
    final richMessage = BotGroupMessageModel.fromJson({
      'seq': 21,
      'id': 'msg-21',
      'groupId': 'g-1',
      'senderType': 'bot',
      'senderBotId': 'dev-1',
      'senderName': '前端开发',
      'kind': 'chat',
      'content': '完成三端开发。',
      'meta': {
        'memoryTrace': {
          'mode': 'fallback',
          'repoMapIncluded': true,
          'estimatedTokens': 500,
          'latencyMs': 66,
          'recalledEntries': [
            {
              'id': 'r-1',
              'uri': 'viking://resources/projects/demo/r1.md',
              'title': '控制台 i18n 审计规范',
              'scope': 'project',
              'status': 'active',
              'pinned': false,
              'abstract': '新增中文文案需同步更新 i18n-en.ts',
            },
          ],
          'toolCalls': [
            {
              'tool': 'memory_read',
              'title': 'MemoryCenterScreen 结构',
              'status': 'ok',
            },
          ],
        },
        'memoryCapture': {
          'turnId': 'msg-21',
          'capturedEntries': [
            {
              'id': 'c-1',
              'uri': 'viking://resources/groups/g-1/c1.md',
              'version': 1,
              'title': '移动端记忆卡片对齐结论',
              'scope': 'group',
              'abstract': '移动端支持展示 memoryTrace 与 memoryCapture',
              'relatedPathsCount': 1,
              'pinned': true,
            },
          ],
          'pendingProposals': const [],
          'redactedSecretCount': 2,
        },
      },
    });

    final emptyMessage = BotGroupMessageModel.fromJson({
      'seq': 22,
      'id': 'msg-22',
      'groupId': 'g-1',
      'senderType': 'bot',
      'senderBotId': 'dev-2',
      'senderName': '后端开发',
      'kind': 'chat',
      'content': '收到',
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: Column(
            children: [
              BotGroupMessageCard(message: richMessage, gatewayConfig: config),
              BotGroupMessageCard(message: emptyMessage, gatewayConfig: config),
            ],
          ),
        ),
      ),
    );
    await tester.pump();

    expect(find.text('已参考 1 条记忆'), findsOneWidget);
    expect(find.text('主动调用 1 次'), findsOneWidget);
    expect(find.text('项目结构地图'), findsOneWidget);
    expect(find.text('关键词降级'), findsOneWidget);
    expect(find.text('本轮沉淀 1 条：移动端记忆卡片对齐结论'), findsOneWidget);
    expect(find.text('已自动脱敏 2 处敏感信息'), findsOneWidget);

    await tester.tap(find.text('本轮沉淀 1 条：移动端记忆卡片对齐结论'));
    await tester.pumpAndSettle();

    expect(find.text('移动端记忆卡片对齐结论'), findsOneWidget);
    expect(find.text('移动端支持展示 memoryTrace 与 memoryCapture'), findsOneWidget);
  });

  testWidgets('英文模式下记忆使用与沉淀文案完整翻译', (tester) async {
    AppText.setLocalePreset(AppLocalePreset.en);
    final message = BotGroupMessageModel.fromJson({
      'seq': 30,
      'id': 'msg-30',
      'groupId': 'g-1',
      'senderType': 'bot',
      'senderBotId': 'dev-1',
      'senderName': 'Frontend',
      'kind': 'chat',
      'content': 'Done.',
      'meta': {
        'memoryTrace': {
          'mode': 'openviking',
          'repoMapIncluded': false,
          'estimatedTokens': 0,
          'latencyMs': 0,
          'recalledEntries': const [],
          'toolCalls': [
            {'tool': 'memory_search', 'query': 'release flow', 'count': 1},
          ],
        },
        'memoryCapture': {
          'turnId': 'msg-30',
          'capturedEntries': const [],
          'pendingProposals': [
            {'id': 'p1', 'targetType': 'skill', 'title': 'Update guide'},
          ],
          'redactedSecretCount': 0,
        },
      },
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmCharcoal(),
        home: Scaffold(
          body: BotGroupMessageCard(message: message, gatewayConfig: config),
        ),
      ),
    );
    await tester.pump();

    expect(find.text('Used 1 memory tool call'), findsOneWidget);
    expect(find.text('1 new rule proposal pending'), findsOneWidget);

    // 默认折叠态去背景框：不渲染实底 Container 背景
    final traceInkWell = find.ancestor(
      of: find.text('Used 1 memory tool call'),
      matching: find.byType(InkWell),
    );
    expect(
      find.descendant(of: traceInkWell, matching: find.byType(Container)),
      findsNothing,
    );
    final captureInkWell = find.ancestor(
      of: find.text('1 new rule proposal pending'),
      matching: find.byType(InkWell),
    );
    expect(
      find.descendant(of: captureInkWell, matching: find.byType(Container)),
      findsNothing,
    );
    expect(find.byType(BotGroupMemorySection), findsOneWidget);
  });

  for (final count in [1, 6]) {
    testWidgets('窄屏 $count 条记忆，清洗摘要并在同一弹层切换沉淀', (tester) async {
      await tester.binding.setSurfaceSize(const Size(320, 640));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      final trace = BotGroupMemoryTraceModel.tryParse({
        'mode': 'openviking',
        'recalledEntries': List.generate(
          count,
          (i) => {
            'id': 'm$i',
            'uri': 'viking://m/$i',
            'scope': 'project',
            'title': '条目 $i',
            'abstract': '# Summary\n**规则**   $i',
            'pinned': true,
            'status': 'stale',
          },
        ),
      });
      final capture = BotGroupMemoryCaptureModel.tryParse({
        'capturedEntries': [
          {
            'id': 'c',
            'uri': 'viking://c',
            'scope': 'project',
            'title': '新规则',
            'abstract': '摘要：__已保存__',
          },
        ],
        'pendingProposals': [
          {'id': 'p', 'targetType': 'skill', 'title': '建议一'},
        ],
      });
      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmCharcoal(),
          home: Scaffold(
            body: BotGroupMemorySection(
              memoryTrace: trace,
              memoryCapture: capture,
              gatewayConfig: config,
            ),
          ),
        ),
      );
      final trigger = find.text('已参考 $count 条记忆');
      final pos = tester.getTopLeft(trigger);
      await tester.tap(trigger);
      await tester.pumpAndSettle();
      expect(find.text('规则 0'), findsOneWidget);
      final list = find.byType(ListView);
      expect(tester.getSize(list).height, lessThan(448));
      final footer = find.text('记忆中心');
      final bottom = tester.getTopLeft(footer);
      if (count == 6) {
        await tester.drag(list, const Offset(0, -600));
        await tester.pumpAndSettle();
        expect(find.text('规则 5'), findsOneWidget);
        expect(tester.getTopLeft(footer), bottom);
      }
      await tester.tap(find.text('已沉淀 (1)'));
      await tester.pumpAndSettle();
      expect(find.text('已保存'), findsOneWidget);
      expect(
        tester.getTopLeft(find.text('建议一')).dy,
        lessThan(tester.getTopLeft(find.text('新规则')).dy),
      );
      await tester.tap(find.byIcon(Icons.close));
      await tester.pumpAndSettle();
      expect(tester.getTopLeft(trigger), pos);
    });
  }
  testWidgets('仅结构地图且无网关配置时隐藏记忆中心', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmCharcoal(),
        home: const Scaffold(
          body: BotGroupMemorySection(
            memoryTrace: BotGroupMemoryTraceModel(
              mode: 'openviking',
              repoMapIncluded: true,
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('已加载项目结构地图'));
    await tester.pumpAndSettle();
    expect(find.text('本轮已载入项目结构地图（Repo Map）'), findsOneWidget);
    expect(find.text('记忆中心'), findsNothing);
  });
}
