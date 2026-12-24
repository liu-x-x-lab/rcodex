import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/session_drawer_session_actions.dart';
import 'package:remote_vibecoding_mobile/widgets/session_drawer_session_tile.dart';

void main() {
  testWidgets('支持分支的会话长按可分支到新聊天', (tester) async {
    final calls = await _pump(tester);
    await tester.longPress(find.byType(SessionDrawerSessionTile));
    await tester.pumpAndSettle();
    expect(find.text('分支到新聊天'), findsOneWidget);
    await tester.tap(find.text('分支到新聊天'));
    await tester.pumpAndSettle();
    expect(calls.actions, ['branch']);
  });

  testWidgets('单击打开会话，长按只打开操作菜单；关闭菜单不触发动作', (tester) async {
    final calls = await _pump(tester);
    final tile = find.byType(SessionDrawerSessionTile);
    expect(tester.getSize(tile).height, greaterThanOrEqualTo(48));
    await tester.tap(tile);
    expect(calls.opened, 1);
    await tester.longPress(tile);
    await tester.pumpAndSettle();
    expect(calls.opened, 1);
    expect(find.byType(SessionDrawerSessionActions), findsOneWidget);
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(calls.actions, isEmpty);
    expect(find.byType(SessionDrawerSessionTile), findsOneWidget);
  });

  for (final action in [
    'pin',
    'rename',
    'branch',
    'copy',
    'restart',
    'hide',
    'unpin',
  ]) {
    testWidgets('长按菜单正确返回 $action，关闭后保留会话页面', (tester) async {
      final calls = await _pump(tester, pinned: action == 'unpin');
      await tester.longPress(find.byType(SessionDrawerSessionTile));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(ValueKey('session-drawer-action-$action')));
      await tester.pumpAndSettle();
      expect(calls.actions, [action]);
      expect(calls.opened, 0);
      expect(find.byType(SessionDrawerSessionActions), findsNothing);
      expect(find.byType(SessionDrawerSessionTile), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  }

  for (final action in ['unhide', 'delete', 'manage']) {
    testWidgets('隐藏会话菜单保留 $action 操作', (tester) async {
      final calls = await _pump(tester, hidden: true);
      await tester.longPress(find.byType(SessionDrawerSessionTile));
      await tester.pumpAndSettle();
      expect(
        find.byKey(const ValueKey('session-drawer-action-hide')),
        findsNothing,
      );
      await tester.tap(find.byKey(ValueKey('session-drawer-action-$action')));
      await tester.pumpAndSettle();
      // 菜单只返回意图，实际删除继续由页面原有确认流程处理。
      expect(calls.actions, [action]);
      expect(calls.opened, 0);
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets('不支持分支时不显示入口，外部点击关闭菜单', (tester) async {
    final calls = await _pump(tester, canBranch: false);
    await tester.longPress(find.byType(SessionDrawerSessionTile));
    await tester.pumpAndSettle();
    expect(find.text('分支到新聊天'), findsNothing);
    await tester.tapAt(const Offset(500, 500));
    await tester.pumpAndSettle();
    expect(find.byType(SessionDrawerSessionActions), findsNothing);
    expect(calls.actions, isEmpty);
  });

  for (final top in [60.0, 500.0]) {
    testWidgets('长按菜单贴真实行展开并留在安全区 $top', (tester) async {
      await _pump(tester, top: top);
      final anchor = tester.getRect(find.byType(SessionDrawerSessionTile));
      await tester.longPress(find.byType(SessionDrawerSessionTile));
      await tester.pumpAndSettle();
      final menu = tester.getRect(
        find.byKey(const ValueKey('session-drawer-actions-menu')),
      );
      expect(menu.left, anchor.left);
      expect(menu.width, anchor.width);
      if (top < 100) {
        expect(menu.top, closeTo(anchor.bottom + 6, .1));
      } else {
        expect(menu.bottom, closeTo(anchor.top - 6, .1));
      }
      expect(menu.top, greaterThanOrEqualTo(12));
      expect(menu.bottom, lessThanOrEqualTo(588));
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets('忙碌时长按不触发菜单，正常点击仍可进入会话', (tester) async {
    final calls = await _pump(tester, busy: true);
    await tester.longPress(find.byType(SessionDrawerSessionTile));
    await tester.pumpAndSettle();
    expect(find.byType(SessionDrawerSessionActions), findsNothing);
    expect(calls.actions, isEmpty);
    expect(calls.opened, 0);
    await tester.tap(find.byType(SessionDrawerSessionTile));
    expect(calls.opened, 1);
  });

  testWidgets('长按分支图标同样打开会话菜单', (tester) async {
    final calls = await _pump(tester, branch: true);
    await tester.longPress(find.byIcon(Icons.call_split_rounded));
    await tester.pumpAndSettle();
    expect(find.byType(SessionDrawerSessionActions), findsOneWidget);
    expect(calls.opened, 0);
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(calls.actions, isEmpty);
  });

  testWidgets('短屏两倍字号可滚动到最后操作，标题和列表不会溢出', (tester) async {
    tester.view.physicalSize = const Size(320, 360);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final calls = await _pump(tester, scale: 2);
    await tester.longPress(find.byType(SessionDrawerSessionTile));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    final hide = find.byKey(const ValueKey('session-drawer-action-hide'));
    await tester.scrollUntilVisible(hide, 100);
    await tester.pumpAndSettle();
    await tester.tap(hide);
    await tester.pumpAndSettle();
    expect(calls.actions, ['hide']);
    expect(tester.takeException(), isNull);
  });
}

class _Calls {
  var opened = 0;
  final actions = <String>[];
}

Future<_Calls> _pump(
  WidgetTester tester, {
  bool pinned = false,
  bool hidden = false,
  bool busy = false,
  bool branch = false,
  bool canBranch = true,
  double top = 60,
  double scale = 1,
}) async {
  final calls = _Calls();
  final session = RemoteSessionModel.fromJson({
    'id': 'preview',
    'provider': 'codex',
    'title': '优化侧栏会话列表和长按操作菜单',
    'status': 'completed',
    'createdAt': '2026-10-15T00:00:00Z',
    'lastUpdatedAt': '2026-10-15T00:00:00Z',
    if (hidden) 'hiddenAt': '2026-10-15T00:01:00Z',
    if (pinned) 'pinnedAt': '2026-10-15T00:01:00Z',
    if (branch) 'forkedFromTurnId': 'original-turn',
  });
  await tester.pumpWidget(
    MaterialApp(
      theme: AppThemeFactory.warmPaper(),
      builder: (context, child) => MediaQuery(
        data: MediaQuery.of(
          context,
        ).copyWith(textScaler: TextScaler.linear(scale)),
        child: child!,
      ),
      home: Scaffold(
        body: Builder(
          builder: (context) => Stack(
            children: [
              Positioned(
                top: top,
                left: 12,
                width: 290,
                child: SessionDrawerSessionTile(
                  session: session,
                  selected: true,
                  onOpen: () => calls.opened++,
                  onShowActions: busy
                      ? null
                      : (anchor) async {
                          final result = await showSessionDrawerActions(
                            context: anchor,
                            session: session,
                            canBranch: canBranch,
                            canManageHidden: hidden,
                          );
                          if (result != null) calls.actions.add(result);
                        },
                ),
              ),
            ],
          ),
        ),
      ),
    ),
  );
  await tester.pumpAndSettle();
  return calls;
}
