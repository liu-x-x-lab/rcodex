import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/theme/app_floating_style.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_tokens.dart';
import 'package:remote_vibecoding_mobile/widgets/app_toast.dart';

void main() {
  tearDown(AppToast.dismiss);

  testWidgets('顶部 Toast 显示后自动消失', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) => Scaffold(
            body: TextButton(
              onPressed: () => AppToast.show(context, '保存成功'),
              child: const Text('显示'),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('显示'));
    await tester.pump();

    expect(find.byKey(const ValueKey('app-toast')), findsOneWidget);
    expect(find.text('保存成功'), findsOneWidget);
    final topLeft = tester.getTopLeft(find.byKey(const ValueKey('app-toast')));
    expect(topLeft.dy, lessThan(120));

    await tester.pump(const Duration(seconds: 2, milliseconds: 100));
    expect(find.byKey(const ValueKey('app-toast')), findsNothing);
  });

  testWidgets('连续 Toast 只保留最后一条', (tester) async {
    late BuildContext pageContext;
    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) {
            pageContext = context;
            return const Scaffold(body: SizedBox.expand());
          },
        ),
      ),
    );

    AppToast.show(pageContext, '第一条');
    await tester.pump();
    AppToast.show(pageContext, '第二条');
    await tester.pump();

    expect(find.byKey(const ValueKey('app-toast')), findsOneWidget);
    expect(find.text('第一条'), findsNothing);
    expect(find.text('第二条'), findsOneWidget);
    AppToast.dismiss();
    await tester.pump();
  });

  testWidgets('相同通知 ID 重复显示不会重置消失时间', (tester) async {
    late BuildContext pageContext;
    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) {
            pageContext = context;
            return const Scaffold(body: SizedBox.expand());
          },
        ),
      ),
    );

    AppToast.show(
      pageContext,
      '已使用中继连接',
      notificationId: 'relay-connection',
      duration: const Duration(seconds: 2),
    );
    await tester.pump();
    await tester.pump(const Duration(seconds: 1));

    AppToast.show(
      pageContext,
      '已使用中继连接',
      notificationId: 'relay-connection',
      duration: const Duration(seconds: 2),
    );
    await tester.pump(const Duration(seconds: 1, milliseconds: 100));

    expect(find.byKey(const ValueKey('app-toast')), findsNothing);
  });

  testWidgets('定向关闭中继提示不会关闭后来显示的其他提示', (tester) async {
    late BuildContext pageContext;
    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) {
            pageContext = context;
            return const Scaffold(body: SizedBox.expand());
          },
        ),
      ),
    );

    AppToast.show(pageContext, '已使用中继连接', notificationId: 'relay-connection');
    await tester.pump();
    AppToast.show(pageContext, '保存成功');
    await tester.pump();

    AppToast.dismiss(notificationId: 'relay-connection');
    await tester.pump();

    expect(find.text('保存成功'), findsOneWidget);
    expect(find.byKey(const ValueKey('app-toast')), findsOneWidget);
    AppToast.dismiss();
    await tester.pump();
  });

  testWidgets('轻量 Toast 复用暖纸/暖炭悬浮胶囊材质且置于悬浮顶栏下方', (tester) async {
    late BuildContext pageContext;
    final theme = AppThemeFactory.warmPaper();
    final tokens = theme.extension<AppThemeTokens>()!;
    await tester.pumpWidget(
      MaterialApp(
        theme: theme,
        home: Builder(
          builder: (context) {
            pageContext = context;
            return const Scaffold(body: SizedBox.expand());
          },
        ),
      ),
    );

    AppToast.show(
      pageContext,
      '已使用中继连接',
      notificationId: 'relay-connection',
      presentation: AppToastPresentation.quiet,
      leadingIcon: Icons.alt_route_rounded,
    );
    await tester.pump();

    final surface = tester.widget<DecoratedBox>(
      find.byKey(const ValueKey('app-toast-quiet-surface')),
    );
    final decoration = surface.decoration as BoxDecoration;
    expect(decoration.color, AppFloatingStyle.floatingChip(tokens).color);
    expect(decoration.borderRadius, BorderRadius.circular(999));

    final material = tester.widget<Material>(
      find.byKey(const ValueKey('app-toast')),
    );
    expect(material.color, Colors.transparent);
    expect(material.elevation, 0);
    expect(find.byIcon(Icons.alt_route_rounded), findsOneWidget);

    final topLeft = tester.getTopLeft(
      find.byKey(const ValueKey('app-toast-quiet-surface')),
    );
    expect(topLeft.dy, greaterThanOrEqualTo(AppFloatingStyle.toolbarHeight + 8));

    AppToast.dismiss(notificationId: 'relay-connection');
    await tester.pump();
  });

  testWidgets('带操作 Toast 点击后先关闭并执行回调', (tester) async {
    late BuildContext pageContext;
    var actionCount = 0;
    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) {
            pageContext = context;
            return const Scaffold(body: SizedBox.expand());
          },
        ),
      ),
    );

    AppToast.show(
      pageContext,
      '需要处理授权',
      actionLabel: '查看',
      onAction: () => actionCount += 1,
    );
    await tester.pump();

    expect(find.byKey(const ValueKey('app-toast')), findsOneWidget);
    expect(find.text('查看'), findsOneWidget);

    await tester.tap(find.text('查看'));
    await tester.pump();

    expect(actionCount, 1);
    expect(find.byKey(const ValueKey('app-toast')), findsNothing);
  });

  testWidgets('错误 Toast 使用更长的默认显示时间', (tester) async {
    late BuildContext pageContext;
    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) {
            pageContext = context;
            return const Scaffold(body: SizedBox.expand());
          },
        ),
      ),
    );

    AppToast.showError(pageContext, '保存失败');
    await tester.pump();
    await tester.pump(const Duration(seconds: 2, milliseconds: 100));

    expect(find.byKey(const ValueKey('app-toast')), findsOneWidget);

    await tester.pump(const Duration(seconds: 2));
    expect(find.byKey(const ValueKey('app-toast')), findsNothing);
  });
}
