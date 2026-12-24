import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/widgets/chat_message_region.dart';

void main() {
  Widget page({Widget? child, int target = 1, bool reduced = false}) =>
      MaterialApp(
        theme: ThemeData.dark(),
        home: MediaQuery(
          data: MediaQueryData(disableAnimations: reduced),
          child: Center(
            child: SizedBox(
              width: 300,
              height: 165,
              child: ChatMessageRegion(
                key: ValueKey(target),
                topPadding: 24,
                child: child,
              ),
            ),
          ),
        ),
      );

  double opacity(WidgetTester tester) => tester
      .widget<FadeTransition>(
        find
            .descendant(
              of: find.byType(ChatMessageRegion),
              matching: find.byType(FadeTransition),
            )
            .last,
      )
      .opacity
      .value;

  testWidgets('快速返回与缓存命中直接展示，旧计时器不再触发', (tester) async {
    await tester.pumpWidget(page());
    await tester.pump(const Duration(milliseconds: 199));
    expect(find.byType(ChatSkeleton), findsNothing);
    await tester.pumpWidget(page(child: const Text('正文')));
    expect(opacity(tester), 1);
    await tester.pump(const Duration(milliseconds: 300));
    expect(find.text('正文'), findsOneWidget);
    await tester.pumpWidget(page(target: 2, child: const Text('缓存')));
    expect(opacity(tester), 1);
  });

  testWidgets('切换对象重新计时，慢加载左右交错，正文仅淡入一次', (tester) async {
    await tester.pumpWidget(page());
    await tester.pump(const Duration(milliseconds: 170));
    await tester.pumpWidget(page(target: 2));
    await tester.pump(const Duration(milliseconds: 100));
    expect(find.byType(ChatSkeleton), findsNothing);
    await tester.pump(const Duration(milliseconds: 101));
    final bars = find.byType(SkeletonBar);
    expect(bars, findsNWidgets(9));
    expect(
      tester.getTopLeft(bars.at(3)).dx,
      greaterThan(tester.getTopLeft(bars.first).dx),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 1200));
    expect(opacity(tester), closeTo(0.92, 0.01));
    await tester.pumpWidget(page(target: 2, child: const Text('正文')));
    expect(opacity(tester), 0);
    await tester.pump(const Duration(milliseconds: 100));
    expect(opacity(tester), inExclusiveRange(0, 1));
    await tester.pump(const Duration(milliseconds: 100));
    expect(opacity(tester), 1);
    await tester.pumpWidget(page(target: 2, child: const Text('新消息')));
    expect(opacity(tester), 1);
  });

  testWidgets('减弱动效时骨架静止，重试后直接切换正文', (tester) async {
    await tester.pumpWidget(page(reduced: true, child: const Text('重试')));
    await tester.pumpWidget(page(reduced: true));
    await tester.pump(const Duration(milliseconds: 201));
    final initial = opacity(tester);
    await tester.pump(const Duration(milliseconds: 600));
    expect(opacity(tester), initial);
    expect(tester.binding.hasScheduledFrame, isFalse);
    await tester.pumpWidget(page(reduced: true, child: const Text('正文')));
    expect(opacity(tester), 1);
  });
}
