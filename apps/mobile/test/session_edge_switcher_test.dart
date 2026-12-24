import 'dart:io';

import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/models/session_edge_switcher.dart';
import 'package:remote_vibecoding_mobile/widgets/session_edge_switcher.dart';
import 'package:remote_vibecoding_mobile/widgets/session_console_pixel_status.dart';
import 'session_screen_sources.dart';

void main() {
  tearDown(() => AppText.setLocalePreset(AppLocalePreset.zh));

  test('SessionsScreen 保持接入边缘切换条和位置持久化', () {
    final source = sessionsSourceCode();

    expect(source, contains('SessionEdgeSwitcherOverlay('));
    expect(source, contains('buildSessionEdgeCandidates('));
    expect(source, contains('loadSessionEdgePlacement()'));
    expect(
      File(
        'lib/features/sessions/state/session_preferences_controller.dart',
      ).readAsStringSync(),
      contains('saveSessionEdgePlacement('),
    );
    expect(
      File(
        'lib/features/sessions/state/session_preferences_controller.dart',
      ).readAsStringSync(),
      contains('SessionResultSeenStore'),
    );
    expect(source, contains('refreshSessionResultUnread()'));
    expect(source, contains('unreadSessionIds: _shell.prefs.unreadSessionIds'));
    expect(source, contains('requestedSessionId'));
    expect(source, contains('_applyRequestedSessionOpen'));
    expect(source, isNot(contains('SessionConclusionTracker')));
  });

  testWidgets('胶囊使用与系统悬浮一致的紧凑尺寸和边缘留白', (tester) async {
    await tester.binding.setSurfaceSize(const Size(360, 720));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.pumpWidget(
      _host(
        candidates: List.generate(3, _candidate),
        selectedSessionId: 'session-0',
      ),
    );

    final surface = tester.widget<Material>(
      find.byKey(const Key('session-edge-capsule-surface')),
    );
    expect(surface.elevation, 8);
    expect(surface.borderRadius, BorderRadius.circular(24));
    expect(surface.color, const Color(0xFFF8FAFC).withValues(alpha: 238 / 255));
    expect(
      find.byKey(const Key('session-edge-circle-session-0')),
      findsOneWidget,
    );
    final selectedMaterial = tester.widget<Material>(
      find.byKey(const Key('session-edge-circle-material-session-0')),
    );
    expect(
      selectedMaterial.color,
      _expectedSeedColor('session-0').withValues(alpha: 58 / 255),
    );
    final selectedDecoration =
        tester
                .widget<DecoratedBox>(
                  find.byKey(
                    const Key('session-edge-circle-decoration-session-0'),
                  ),
                )
                .decoration
            as BoxDecoration;
    expect(selectedDecoration.boxShadow, isNull);
    expect(
      tester.getSize(find.byKey(const Key('session-edge-capsule-hit-area'))),
      const Size(64, 152),
    );
    expect(
      tester
          .getTopLeft(find.byKey(const Key('session-edge-capsule-surface')))
          .dx,
      296,
    );
    expect(
      tester
          .getTopRight(find.byKey(const Key('session-edge-capsule-surface')))
          .dx,
      352,
    );
    expect(find.byKey(const Key('session-edge-drag-handle-top')), findsNothing);
    expect(
      find.byKey(const Key('session-edge-drag-handle-bottom')),
      findsNothing,
    );
  });

  testWidgets('气泡复用会话像素头像且仅运行会话旋转', (tester) async {
    await tester.pumpWidget(
      _host(
        candidates: List.generate(3, _candidate),
        selectedSessionId: 'session-0',
      ),
    );
    final avatars = tester
        .widgetList<SessionConsolePixelStatusIndicator>(
          find.byType(SessionConsolePixelStatusIndicator),
        )
        .toList();
    expect(avatars.map((avatar) => avatar.seed), [
      'session-0',
      'session-1',
      'session-2',
    ]);
    expect(avatars.every((avatar) => avatar.showCompletedAvatar), isTrue);
    expect(
      find.byKey(const Key('session-console-pixel-status')),
      findsNWidgets(3),
    );
    expect(find.byType(Text), findsNothing);
    final running = find.descendant(
      of: find.byKey(const Key('session-edge-circle-session-1')),
      matching: find.byType(RotationTransition),
    );
    expect(running, findsOneWidget);
    await tester.pump(const Duration(milliseconds: 350));
    expect(tester.widget<RotationTransition>(running).turns.value, 0.25);
  });

  testWidgets('边缘切换条英文无障碍语义跟随语言', (tester) async {
    final semantics = tester.ensureSemantics();
    AppText.setLocalePreset(AppLocalePreset.en);
    await tester.pumpWidget(
      _host(
        candidates: List.generate(2, _candidate),
        selectedSessionId: 'session-0',
      ),
    );

    expect(find.bySemanticsLabel('Move session switcher'), findsOneWidget);
    semantics.dispose();
  });

  testWidgets('最多露出六个会话并可在内部滚动', (tester) async {
    await tester.binding.setSurfaceSize(const Size(360, 720));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final candidates = List.generate(12, _candidate);

    await tester.pumpWidget(
      _host(candidates: candidates, selectedSessionId: 'session-0'),
    );

    final viewport = find.byKey(const Key('session-edge-viewport'));
    expect(viewport, findsOneWidget);
    expect(
      find.descendant(of: viewport, matching: find.byType(Scrollbar)),
      findsNothing,
    );
    expect(
      tester.getSize(viewport).height,
      lessThanOrEqualTo(SessionEdgeSwitcherOverlay.itemExtent * 6),
    );
    expect(
      find.byKey(const Key('session-edge-item-session-0')),
      findsOneWidget,
    );

    await tester.drag(viewport, const Offset(0, -260));
    await tester.pump();

    expect(
      find.byKey(const Key('session-edge-item-session-11')),
      findsOneWidget,
    );
  });

  testWidgets('点击正圆直接切换会话并保持固定条目尺寸', (tester) async {
    String? selected;
    await tester.pumpWidget(
      _host(
        candidates: List.generate(3, _candidate),
        selectedSessionId: 'session-0',
        onSelectSession: (session) => selected = session.id,
      ),
    );

    final item = find.byKey(const Key('session-edge-item-session-1'));
    expect(tester.getSize(item), const Size(44, 44));

    await tester.tap(item);
    await tester.pump();

    expect(selected, 'session-1');
  });

  testWidgets('整条长按后可以拖动并吸附左右边缘', (tester) async {
    await tester.binding.setSurfaceSize(const Size(360, 720));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final changes = <SessionEdgePlacement>[];
    await tester.pumpWidget(
      _host(
        candidates: List.generate(3, _candidate),
        selectedSessionId: 'session-0',
        onPlacementChanged: changes.add,
      ),
    );

    final surface = find.byKey(const Key('session-edge-capsule-surface'));
    final gesture = await tester.startGesture(tester.getCenter(surface));
    await tester.pump(kLongPressTimeout + const Duration(milliseconds: 50));
    await gesture.moveBy(const Offset(-300, 100));
    await tester.pump();
    await gesture.up();
    await tester.pump();
    expect(changes.last.side, SessionEdgeSide.left);
    expect(tester.getTopLeft(surface).dx, 8);

    final returnGesture = await tester.startGesture(tester.getCenter(surface));
    await tester.pump(kLongPressTimeout + const Duration(milliseconds: 50));
    await returnGesture.moveBy(const Offset(300, -60));
    await tester.pump();
    await returnGesture.up();
    await tester.pump();
    expect(changes.last.side, SessionEdgeSide.right);
    expect(tester.getTopRight(surface).dx, 352);
  });

  testWidgets('右侧状态点移除且保留新结果提醒点', (tester) async {
    await tester.pumpWidget(
      _host(
        candidates: [_candidate(1)],
        selectedSessionId: 'session-0',
        unreadSessionIds: const {'session-1'},
      ),
    );

    final material = tester.widget<Material>(
      find.byKey(const Key('session-edge-circle-material-session-1')),
    );
    expect(material.shape, isA<RoundedRectangleBorder>());
    final shape = material.shape! as RoundedRectangleBorder;
    expect(shape.side, BorderSide.none);
    expect(shape.borderRadius, BorderRadius.circular(12));
    expect(
      material.color,
      _expectedSeedColor('session-1').withValues(alpha: 42 / 255),
    );
    expect(
      find.byKey(const Key('session-edge-unread-session-1')),
      findsOneWidget,
    );
    expect(
      find.byKey(const Key('session-edge-status-session-1')),
      findsNothing,
    );
    final icon = find.byKey(const Key('session-edge-circle-session-1'));
    final unread = find.byKey(const Key('session-edge-unread-session-1'));
    expect(
      tester.getTopLeft(unread).dx,
      lessThan(tester.getTopLeft(icon).dx + 8),
    );
    final source = File(
      'lib/widgets/session_edge_switcher.dart',
    ).readAsStringSync();
    expect(source, isNot(contains('_statusColor(')));
  });
}

Color _expectedSeedColor(String seed) {
  const colors = [
    Color(0xFF2563EB),
    Color(0xFF0891B2),
    Color(0xFF16A34A),
    Color(0xFFD97706),
    Color(0xFFDC2626),
    Color(0xFF475569),
  ];
  var hash = 0;
  for (final codeUnit in seed.codeUnits) {
    hash = (hash * 31 + codeUnit) & 0x7fffffff;
  }
  return colors[hash % colors.length];
}

Widget _host({
  required List<SessionEdgeCandidate> candidates,
  required String selectedSessionId,
  SessionEdgePlacement placement = const SessionEdgePlacement(),
  Set<String> unreadSessionIds = const {},
  ValueChanged<RemoteSessionModel>? onSelectSession,
  ValueChanged<SessionEdgePlacement>? onPlacementChanged,
}) {
  return MaterialApp(
    home: Scaffold(
      body: SessionEdgeSwitcherOverlay(
        candidates: candidates,
        selectedSessionId: selectedSessionId,
        placement: placement,
        unreadSessionIds: unreadSessionIds,
        onSelectSession: onSelectSession ?? (_) {},
        onPlacementChanged: onPlacementChanged ?? (_) {},
      ),
    ),
  );
}

SessionEdgeCandidate _candidate(int index) {
  final session = RemoteSessionModel(
    id: 'session-$index',
    provider: 'codex',
    title: index == 0 ? '主任务' : 'Task $index',
    workspacePath: '/data/project-$index',
    status: index == 1 ? 'running' : 'completed',
    command: 'codex',
    args: const [],
    prompt: '任务 $index',
    createdAt: '2026-07-28T10:00:00Z',
    lastUpdatedAt: '2026-07-28T10:00:00Z',
  );
  return SessionEdgeCandidate(
    session: session,
    label: sessionEdgeLabel(session),
    isActive: isSessionEdgeActive(session),
  );
}
