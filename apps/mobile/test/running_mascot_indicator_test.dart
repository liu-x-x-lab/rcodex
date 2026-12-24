import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/widgets/app_brand_mark.dart';
import 'package:remote_vibecoding_mobile/widgets/running_mascot_indicator.dart';

void main() {
  test('状态指示器与加载态彻底移除拟人小人与眼睛', () {
    final source = File(
      'lib/widgets/running_mascot_indicator.dart',
    ).readAsStringSync();

    expect(source, isNot(contains("import 'session_mascot_face.dart';")));
    expect(source, isNot(contains('SessionMascotEyes(')));
    expect(source, isNot(contains('_MascotEye')));
    expect(source, isNot(contains('_MascotBody')));
    expect(source, contains('AppBrandMark('));
  });

  testWidgets('状态点渲染极简脉冲圆点与细环容器', (tester) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(
          body: SessionMascotIndicator(
            state: SessionMascotState.working,
            size: 24,
          ),
        ),
      ),
    );

    final indicator = find.byType(SessionMascotIndicator);
    expect(
      find.descendant(of: indicator, matching: find.byType(AnimatedBuilder)),
      findsOneWidget,
    );
    expect(
      find.descendant(
        of: indicator,
        matching: find.byKey(const ValueKey('session-mascot-repaint-boundary')),
      ),
      findsOneWidget,
    );
    expect(
      find.descendant(of: indicator, matching: find.byType(CustomPaint)),
      findsNothing,
    );
  });

  testWidgets('加载指示器改为轻呼吸 AppBrandMark 且不包含眼睛小人', (tester) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(
          body: RunningMascotIndicator(size: 48, showBadge: true),
        ),
      ),
    );

    final runningIndicator = find.byType(RunningMascotIndicator);
    expect(
      find.descendant(
        of: runningIndicator,
        matching: find.byType(AppBrandMark),
      ),
      findsOneWidget,
    );
    expect(
      find.descendant(
        of: runningIndicator,
        matching: find.byType(SessionMascotIndicator),
      ),
      findsNothing,
    );
  });

  testWidgets('系统关闭动画时状态提示与加载品牌标停止帧变化', (tester) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: MediaQuery(
          data: MediaQueryData(disableAnimations: true),
          child: Scaffold(
            body: Column(
              children: [
                SessionMascotIndicator(
                  state: SessionMascotState.working,
                  size: 32,
                ),
                RunningMascotIndicator(size: 48),
              ],
            ),
          ),
        ),
      ),
    );

    final indicator = find.byType(SessionMascotIndicator);
    List<List<double>> transforms() => tester
        .widgetList<Transform>(
          find.descendant(of: indicator, matching: find.byType(Transform)),
        )
        .map((widget) => widget.transform.storage.toList(growable: false))
        .toList(growable: false);

    final before = transforms();
    await tester.pump(const Duration(milliseconds: 450));

    expect(transforms(), before);
    expect(find.byType(AppBrandMark), findsOneWidget);
  });
}
