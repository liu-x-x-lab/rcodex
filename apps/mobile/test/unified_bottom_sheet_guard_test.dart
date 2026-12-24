import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/botgroup.dart';
import 'package:remote_vibecoding_mobile/models/taskbot.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/theme/app_modal_style.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/app_modal_bottom_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_live_panel.dart';
import 'package:remote_vibecoding_mobile/widgets/taskbots/taskbot_heartbeat_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/taskbots/taskbot_live_panel.dart';

void main() {
  test('静态规范防回潮：全仓 lib/ 禁止绕过 showAppModalBottomSheet 直调原生弹窗或 DraggableScrollableSheet', () {
    final libDir = Directory('lib');
    expect(libDir.existsSync(), isTrue);

    final rawSheetViolations = <String>[];
    final draggableViolations = <String>[];

    for (final entity in libDir.listSync(recursive: true)) {
      if (entity is! File || !entity.path.endsWith('.dart')) continue;
      final normalized = entity.path.replaceAll('\\', '/');
      final content = entity.readAsStringSync();

      if (normalized != 'lib/widgets/app_modal_bottom_sheet.dart' &&
          RegExp(r'\bshowModalBottomSheet\s*(?:<|\()').hasMatch(content)) {
        rawSheetViolations.add(normalized);
      }
      if (RegExp(r'\bDraggableScrollableSheet\b').hasMatch(content)) {
        draggableViolations.add(normalized);
      }
    }

    expect(
      rawSheetViolations,
      isEmpty,
      reason: '所有底部弹窗必须统一使用 showAppModalBottomSheet',
    );
    expect(
      draggableViolations,
      isEmpty,
      reason: '禁止使用 DraggableScrollableSheet 制造半屏空白与拉扯档位',
    );
  });

  testWidgets('实时协作弹窗短内容紧贴包裹无半屏死白，且四周保留 12dp 真悬浮外距并支持下滑即关', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final snapshot = ValueNotifier(
      const BotGroupLiveSheetSnapshot(
        activities: [
          BotGroupLiveActivityModel(
            botId: 'b1',
            botName: '前端研发',
            status: 'running',
            label: '正在校验样式',
            steps: [
              BotGroupLiveStepModel(
                id: 's1',
                kind: 'tool',
                title: '读取主题 Token',
                status: 'running',
              ),
            ],
          ),
        ],
        members: [
          BotGroupMemberModel(
            botId: 'b1',
            handle: 'fe',
            name: '前端研发',
            role: 'dev',
          ),
        ],
        tracesBySession: {},
      ),
    );
    addTearDown(snapshot.dispose);

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmCharcoal(),
        home: Scaffold(
          body: Builder(
            builder: (context) => Center(
              child: FilledButton(
                onPressed: () => showBotGroupLiveSheet(
                  context,
                  snapshotListenable: snapshot,
                  onFocusSessionChanged: (_) {},
                  onInterrupt: ({botId}) async {},
                  onResolveApproval: (_, _, _) async {},
                ),
                child: const Text('打开实时协作'),
              ),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('打开实时协作'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 350));

    final surfaceFinder = find.byKey(const ValueKey('app-modal-sheet-surface'));
    expect(surfaceFinder, findsOneWidget);
    final rect = tester.getRect(surfaceFinder);
    expect(rect.left, closeTo(12, 0.5));
    expect(390 - rect.right, closeTo(12, 0.5));
    expect(844 - rect.bottom, closeTo(12, 0.5));
    // 短内容高度显著小于旧版 0.56 (472dp) 强撑半屏
    expect(rect.height, lessThan(340));

    // 从顶部抓手下滑应直接关闭（无半屏吸附拦截）
    await tester.drag(
      find.byKey(const ValueKey('app-bottom-sheet-handle')),
      const Offset(0, 260),
    );
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('botgroup-live-sheet')), findsNothing);
  });

  testWidgets('实时过程与心跳弹窗长内容按 0.78 屏高封顶内滚，三档 maxHeightRatio 生效', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final bot = TaskBotModel.fromJson({
      'id': 'bot-1',
      'name': '助手',
      'provider': 'codex',
    });
    final longSteps = List.generate(
      24,
      (i) => TaskBotLiveStep(
        id: 'st-$i',
        title: '执行第 $i 项长检查步骤并记录输出明细',
        kind: 'command',
        status: i == 23 ? 'running' : 'done',
      ),
    );
    final taskSnap = ValueNotifier(
      TaskBotLiveSheetSnapshot(
        bot: bot,
        activity: TaskBotLiveActivity(
          kind: 'task',
          status: 'running',
          label: '持续检查',
          steps: longSteps,
          reasoning: '长思考摘要 ' * 30,
          preview: '长预览输出 ' * 30,
        ),
      ),
    );
    addTearDown(taskSnap.dispose);

    const auth = AuthConfig(baseUrl: 'http://127.0.0.1:8787', username: 'a', token: 't');

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: Builder(
            builder: (context) => Column(
              children: [
                FilledButton(
                  onPressed: () => showTaskBotLiveSheet(
                    context,
                    snapshotListenable: taskSnap,
                    onCancelTask: (_) async {},
                  ),
                  child: const Text('打开单聊实时'),
                ),
                FilledButton(
                  onPressed: () => showTaskBotHeartbeatSheet(
                    context,
                    config: auth,
                    bot: bot,
                    gatewayApi: const GatewayApi(),
                  ),
                  child: const Text('打开巡检'),
                ),
                FilledButton(
                  onPressed: () => showAppModalBottomSheet<void>(
                    context: context,
                    isScrollControlled: true,
                    maxHeightRatio: AppModalStyle.lightMenuSheetMaxHeightRatio,
                    builder: (_) => const Padding(
                      padding: EdgeInsets.all(16),
                      child: Text('轻量菜单'),
                    ),
                  ),
                  child: const Text('打开轻量'),
                ),
              ],
            ),
          ),
        ),
      ),
    );

    // 1. 长内容 1v1 实时弹窗不超过 0.78 * 844 ≈ 658.32dp
    await tester.tap(find.text('打开单聊实时'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 350));
    final liveRect = tester.getRect(
      find.byKey(const ValueKey('app-modal-sheet-surface')),
    );
    expect(liveRect.height, lessThanOrEqualTo(844 * 0.78 + 0.5));
    expect(liveRect.left, closeTo(12, 0.5));

    await tester.tapAt(const Offset(10, 10));
    await tester.pumpAndSettle();

    // 2. 心跳弹窗走统一悬浮外壳且不超 0.78 * 844
    await tester.tap(find.text('打开巡检'));
    await tester.pumpAndSettle();
    final hbRect = tester.getRect(
      find.byKey(const ValueKey('app-modal-sheet-surface')),
    );
    expect(hbRect.height, lessThanOrEqualTo(844 * 0.78 + 0.5));
    expect(hbRect.left, closeTo(12, 0.5));
    expect(find.byType(DraggableScrollableSheet), findsNothing);

    await tester.tapAt(const Offset(10, 10));
    await tester.pumpAndSettle();

    // 3. 轻量菜单包裹内容无额外空白
    await tester.tap(find.text('打开轻量'));
    await tester.pumpAndSettle();
    final lightRect = tester.getRect(
      find.byKey(const ValueKey('app-modal-sheet-surface')),
    );
    expect(lightRect.height, lessThan(140));
  });
}
