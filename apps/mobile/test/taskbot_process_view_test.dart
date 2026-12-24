import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/taskbot.dart';
import 'package:remote_vibecoding_mobile/models/taskbot_process.dart';
import 'package:remote_vibecoding_mobile/theme/app_motion.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/taskbots/taskbot_chat_cards.dart';
import 'package:remote_vibecoding_mobile/widgets/taskbots/taskbot_live_panel.dart';
import 'package:remote_vibecoding_mobile/widgets/taskbots/taskbot_process_view.dart';

void main() {
  const bot = TaskBotModel(id: 'bot-1', name: '前端助手');

  tearDown(() {
    AppText.setLocalePreset(AppLocalePreset.system);
    AppMotion.styleNotifier.value = AppMotionStylePreset.vivid;
  });

  test('TaskBotProcessSummary Top-2 动作去重归纳与纯文本回退', () {
    final mixed = TaskBotProcessSummary.fromItems(const [
      TaskBotProcessItem('t1', 'text', '先检查构建配置', 'commentary'),
      TaskBotProcessItem('s1', 'file', '读取 pubspec.yaml', 'completed'),
      TaskBotProcessItem('s2', 'command', 'flutter analyze', 'completed'),
      TaskBotProcessItem('s3', 'tool', '检索符号', 'failed'),
      TaskBotProcessItem('s4', 'file', '更新视图', 'completed'),
    ]);
    expect(mixed.kinds, ['file', 'command']);
    expect(mixed.stepCount, 5);
    expect(mixed.hasError, isTrue);

    AppText.setLocalePreset(AppLocalePreset.zh);
    expect(
      mixed.buildHeaderTitle(elapsed: const Duration(seconds: 14)),
      '处理文件、执行命令 · 5 步 · 14s',
    );

    AppText.setLocalePreset(AppLocalePreset.en);
    expect(
      mixed.buildHeaderTitle(elapsed: const Duration(seconds: 75)),
      'Edit files, Run commands · 5 steps · 1m15s',
    );

    final textOnly = TaskBotProcessSummary.fromItems(const [
      TaskBotProcessItem('t1', 'text', '正在整理思路', 'commentary'),
    ]);
    expect(textOnly.kinds, ['text']);
    expect(textOnly.hasError, isFalse);
    AppText.setLocalePreset(AppLocalePreset.zh);
    expect(textOnly.buildHeaderTitle(), '阶段播报 · 1 步');
    AppText.setLocalePreset(AppLocalePreset.en);
    expect(textOnly.buildHeaderTitle(), 'Progress notes · 1 step');
  });

  testWidgets('归档首载展示 44dp 骨架，空结果自动消失，失败可原位重试恢复', (tester) async {
    final firstLoad = Completer<Map<String, dynamic>>();
    final turnEmpty = TaskBotProcess('turn-skeleton-empty', (id, after) {
      return firstLoad.future;
    });
    addTearDown(turnEmpty.dispose);

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: TaskBotProcessView(turn: turnEmpty, bot: bot),
        ),
      ),
    );
    await tester.pump();

    final skeleton = find.byKey(
      const ValueKey('taskbot-process-skeleton-turn-skeleton-empty'),
    );
    expect(skeleton, findsOneWidget);
    expect(tester.getSize(skeleton).height, 44);
    expect(find.textContaining('0 步'), findsNothing);

    firstLoad.complete({
      'turnId': 'turn-skeleton-empty',
      'nextCursor': 0,
      'hasMore': false,
      'events': <Map<String, dynamic>>[],
    });
    await tester.pumpAndSettle();
    expect(skeleton, findsNothing);
    expect(
      find.byKey(const ValueKey('taskbot-process-toggle-turn-skeleton-empty')),
      findsNothing,
    );

    // 失败场景：显示执行过程加载失败 + 重试，点击后成功拉出步骤
    var shouldFail = true;
    final turnFail = TaskBotProcess('turn-retry', (id, after) async {
      if (shouldFail) throw StateError('network error');
      return {
        'turnId': id,
        'nextCursor': 1,
        'hasMore': false,
        'events': [
          {
            'seq': 1,
            'kind': 'file',
            'itemId': 'f1',
            'title': '读取配置.json',
            'status': 'completed',
          },
        ],
      };
    });
    addTearDown(turnFail.dispose);

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmCharcoal(),
        home: Scaffold(
          body: TaskBotProcessView(turn: turnFail, bot: bot),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('执行过程加载失败'), findsOneWidget);
    expect(find.text('重试'), findsOneWidget);

    shouldFail = false;
    await tester.tap(find.text('重试'));
    await tester.pumpAndSettle();

    expect(find.text('执行过程加载失败'), findsNothing);
    expect(find.text('处理文件 · 1 步'), findsOneWidget);
  });

  testWidgets('实时卡片单一主标题栏、热区隔离、含失败微胶囊与局部计时', (tester) async {
    final events = <Map<String, dynamic>>[
      {
        'seq': 1,
        'kind': 'text',
        'itemId': 'p1',
        'text': '我先检查脚本并跑一组测试。',
        'phase': 'commentary',
        'op': 'replace',
      },
      {
        'seq': 2,
        'kind': 'command',
        'itemId': 'c1',
        'title': 'flutter test',
        'status': 'failed',
      },
      {
        'seq': 3,
        'kind': 'file',
        'itemId': 'f1',
        'title': 'taskbot_process_view.dart',
        'status': 'running',
      },
    ];
    final turn = TaskBotProcess('turn-live-card', (id, after) async {
      return {
        'turnId': id,
        'nextCursor': events.length,
        'hasMore': false,
        'events': events.skip(after).toList(),
      };
    });
    addTearDown(turn.dispose);
    await turn.refreshLive();

    var detailsTapped = 0;
    final fixedNow = DateTime(2026, 12, 16, 10, 0, 14);
    final startedAt = DateTime(2026, 12, 16, 10, 0, 0);

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: SingleChildScrollView(
            child: TaskBotLiveActivityCard(
              bot: bot,
              activity: const TaskBotLiveActivity(
                kind: 'task',
                status: 'running',
                label: '执行中',
                processTurnId: 'turn-live-card',
              ),
              process: turn,
              startedAt: startedAt,
              nowProvider: () => fixedNow,
              onDetails: () => detailsTapped += 1,
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    // 仅存在单一主标题栏，无双层叠加
    expect(find.byType(TaskBotProcessHeader), findsOneWidget);
    expect(find.text('执行命令、处理文件 · 3 步 · 14s'), findsOneWidget);
    expect(find.text('含失败'), findsOneWidget);
    expect(find.text('我先检查脚本并跑一组测试。'), findsOneWidget);
    expect(find.text('flutter test'), findsOneWidget);
    expect(find.text('taskbot_process_view.dart'), findsOneWidget);

    // 点右侧详情按钮只打开详情，不折叠流水
    await tester.tap(find.byKey(const ValueKey('taskbot-live-details')));
    await tester.pumpAndSettle();
    expect(detailsTapped, 1);
    expect(find.text('flutter test'), findsOneWidget);

    // 点左侧主标题折叠流水，不触发详情
    await tester.tap(
      find.byKey(const ValueKey('taskbot-process-toggle-turn-live-card')),
    );
    await tester.pumpAndSettle();
    expect(detailsTapped, 1);
    expect(find.text('flutter test'), findsNothing);
  });

  testWidgets('Live Sheet 内部去重：showHeader 为 false，无折叠头直接展示同源流水', (
    tester,
  ) async {
    final turn = TaskBotProcess('turn-sheet', (id, after) async {
      return {
        'turnId': id,
        'nextCursor': 2,
        'hasMore': false,
        'events': [
          {
            'seq': 1,
            'kind': 'text',
            'itemId': 't1',
            'text': 'Sheet 播报阶段说明',
            'phase': 'commentary',
            'op': 'replace',
          },
          {
            'seq': 2,
            'kind': 'tool',
            'itemId': 's1',
            'title': '校验交付清单',
            'status': 'running',
          },
        ],
      };
    });
    addTearDown(turn.dispose);
    await turn.refreshLive();

    final snapshot = ValueNotifier(
      TaskBotLiveSheetSnapshot(
        bot: bot,
        activity: const TaskBotLiveActivity(
          kind: 'task',
          status: 'running',
          label: '正在处理',
          taskTitle: '整理发布清单',
          processTurnId: 'turn-sheet',
        ),
        process: turn,
        startedAt: DateTime.now(),
      ),
    );
    addTearDown(snapshot.dispose);

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: Builder(
            builder: (ctx) => FilledButton(
              onPressed: () => showTaskBotLiveSheet(
                ctx,
                snapshotListenable: snapshot,
                onCancelTask: (_) async {},
              ),
              child: const Text('open'),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('open'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 350));

    final sheet = find.byKey(const ValueKey('taskbot-live-sheet'));
    expect(sheet, findsOneWidget);
    expect(
      find.descendant(of: sheet, matching: find.byType(TaskBotProcessHeader)),
      findsNothing,
    );
    expect(
      find.descendant(of: sheet, matching: find.text('Sheet 播报阶段说明')),
      findsOneWidget,
    );
    expect(
      find.descendant(of: sheet, matching: find.text('校验交付清单')),
      findsOneWidget,
    );

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });

  testWidgets('320dp 窄屏 + 1.35x 大字号 + 减弱动效下零溢出且部分失败可底部重试', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(320, 640));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    AppMotion.styleNotifier.value = AppMotionStylePreset.minimal;

    var pageCount = 0;
    final turn = TaskBotProcess('turn-partial', (id, after) async {
      pageCount += 1;
      if (pageCount == 1) {
        return {
          'turnId': id,
          'nextCursor': 1,
          'hasMore': true,
          'events': [
            {
              'seq': 1,
              'kind': 'command',
              'itemId': 'c1',
              'title': 'scripts/build_android_apk.sh --version 2.0.8 --flavor prod',
              'status': 'running',
            },
          ],
        };
      }
      if (pageCount == 2) {
        throw StateError('page 2 failed');
      }
      return {
        'turnId': id,
        'nextCursor': 2,
        'hasMore': false,
        'events': [
          {
            'seq': 2,
            'kind': 'file',
            'itemId': 'f1',
            'title': 'deploy/version/version.json',
            'status': 'completed',
          },
        ],
      };
    });
    addTearDown(turn.dispose);
    await turn.refreshLive();

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmCharcoal(),
        home: MediaQuery(
          data: const MediaQueryData(textScaler: TextScaler.linear(1.35)),
          child: Scaffold(
            body: SingleChildScrollView(
              child: TaskBotProcessView(
                turn: turn,
                bot: bot,
                live: true,
                onDetails: () {},
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('部分步骤加载失败'), findsOneWidget);
    expect(find.textContaining('scripts/build_android_apk.sh'), findsOneWidget);
    // 1.35x 大字号自动放开行数，避免截断挤压
    expect(
      tester
          .widget<Text>(find.textContaining('scripts/build_android_apk.sh'))
          .maxLines,
      isNull,
    );

    await tester.tap(find.text('重试'));
    await tester.pumpAndSettle();
    expect(find.text('部分步骤加载失败'), findsNothing);
    expect(find.text('deploy/version/version.json'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
