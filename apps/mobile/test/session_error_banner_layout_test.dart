import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/session_plan_snapshot.dart';
import 'package:remote_vibecoding_mobile/models/session_conversation_entry_key.dart';
import 'package:remote_vibecoding_mobile/services/session_conversation_position_controller.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/session_detail/session_connection_error_view.dart';
import 'package:remote_vibecoding_mobile/widgets/session_detail/session_conversation_viewport.dart';
import 'package:remote_vibecoding_mobile/widgets/session_plan_floating_panel.dart';

import 'support/session_error_banner_fixture.dart';

void main() {
  setUp(() => AppText.setLocalePreset(AppLocalePreset.zh));
  tearDown(() => AppText.setLocalePreset(AppLocalePreset.zh));

  for (final safeTop in [0.0, 24.0, 59.0]) {
    testWidgets('错误条避开透明导航与 ${safeTop}dp 安全区，消息不重复留白', (tester) async {
      _setView(tester, safeTop: safeTop);
      await _pumpPage(tester);

      final bar = tester.getRect(find.byType(AppBar));
      final banner = tester.getRect(find.byType(CompactSessionErrorBanner));
      expect(banner.top, closeTo(bar.bottom + 10, 0.01));
      final viewport = tester.getRect(find.byType(SessionConversationViewport));
      expect(viewport.top, closeTo(banner.bottom + 4, 0.01));
      expect(_messagePadding(tester), _expectedPadding(tester));
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets('错误条的重试按钮可以真实点击，不被导航拦截', (tester) async {
    _setView(tester, safeTop: 24);
    var retried = 0;
    await _pumpPage(tester, onRetry: () => retried++);
    await tester.tap(find.text('重试'), warnIfMissed: false);
    expect(retried, 1);
  });

  for (final theme in [
    ('暖纸浅色', AppThemeFactory.warmPaper()),
    ('专业浅色', AppThemeFactory.professionalLight()),
    ('开发者深色', AppThemeFactory.developerDark()),
  ]) {
    testWidgets('${theme.$1} 错误条背景实色且正文清晰', (tester) async {
      _setView(tester, safeTop: 59);
      await _pumpPage(tester, theme: theme.$2);
      final container = tester.widget<Container>(
        find
            .descendant(
              of: find.byType(CompactSessionErrorBanner),
              matching: find.byType(Container),
            )
            .first,
      );
      final background = (container.decoration! as BoxDecoration).color!;
      final text = tester.widget<Text>(find.text(sessionErrorMessage));
      final foreground = text.style!.color!;
      expect(background.a, 1, reason: '常驻错误条不能透出背后的内容');
      final lighter = math.max(
        background.computeLuminance(),
        foreground.computeLuminance(),
      );
      final darker = math.min(
        background.computeLuminance(),
        foreground.computeLuminance(),
      );
      expect((lighter + 0.05) / (darker + 0.05), greaterThanOrEqualTo(4.5));
    });
  }

  for (final dark in [false, true]) {
    testWidgets('窄屏大字号长错误和键盘下仍能重试 ${dark ? '深色' : '浅色'}', (tester) async {
      _setView(tester, safeTop: 24, size: const Size(320, 640), keyboard: 220);
      AppText.setLocalePreset(AppLocalePreset.en);
      var retried = 0;
      final message = List.filled(
        200,
        'Connection interrupted; please retry. ',
      ).join();
      await _pumpPage(
        tester,
        theme: dark
            ? AppThemeFactory.developerDark()
            : AppThemeFactory.warmPaper(),
        textScale: 2,
        errorMessage: message,
        onRetry: () => retried++,
      );
      final banner = tester.getRect(find.byType(CompactSessionErrorBanner));
      final text = tester.getRect(find.text(message));
      final retry = find.widgetWithIcon(TextButton, Icons.refresh_rounded);
      final button = tester.getRect(retry);
      expect(banner.contains(text.topLeft), isTrue);
      expect(banner.contains(text.bottomRight), isTrue);
      expect(banner.contains(button.center), isTrue);
      expect(banner.height, lessThan(120));
      await tester.tap(retry);
      expect(retried, 1);
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets('无 AppBar 的嵌入视图不额外增加工具栏高度', (tester) async {
    _setView(tester);
    await _pumpPage(tester, showAppBar: false);
    expect(find.byType(AppBar), findsNothing);
    expect(tester.getTopLeft(find.byType(CompactSessionErrorBanner)).dy, 10);
    expect(_messagePadding(tester), _expectedPadding(tester));
  });

  testWidgets('没有错误时消息仍能延伸到透明导航后方', (tester) async {
    _setView(tester, safeTop: 24);
    await _pumpPage(tester, errorMessage: null);
    final bar = tester.getRect(find.byType(AppBar));
    expect(find.byType(CompactSessionErrorBanner), findsNothing);
    expect(tester.getTopLeft(find.byType(SessionConversationViewport)).dy, 0);
    expect((_messagePadding(tester)).top, bar.bottom + 12);
  });

  testWidgets('无消息的连接失败页也完整避开导航', (tester) async {
    _setView(tester, safeTop: 59);
    var retried = 0;
    await _pumpPage(tester, rowCount: 0, onRetry: () => retried++);
    expect(
      tester.getTopLeft(find.byType(SessionConnectionErrorView)).dy,
      tester.getBottomLeft(find.byType(AppBar)).dy,
    );
    await tester.tap(find.text('重试'));
    expect(retried, 1);
  });

  testWidgets('错误条下的任务清单只保留自身间距', (tester) async {
    _setView(tester, safeTop: 24);
    await _pumpPage(
      tester,
      planSnapshot: const SessionPlanSnapshotModel(
        sessionId: 'error-layout-session',
        threadId: 'thread',
        turnId: 'turn',
        updatedAt: '2026-10-14T07:00:00.000Z',
        steps: [
          SessionPlanStepModel(
            step: '检查任务',
            status: SessionPlanStepModel.inProgress,
          ),
        ],
      ),
    );
    final viewport = tester.getRect(find.byType(SessionConversationViewport));
    expect(
      tester.getTopLeft(find.byType(SessionPlanFloatingPanel)).dy,
      closeTo(viewport.top + 10, 0.01),
    );
  });

  testWidgets('万条消息切换错误态保留草稿、滚动状态和懒构建', (tester) async {
    _setView(tester, safeTop: 24);
    final input = TextEditingController(text: '尚未发送的草稿');
    final position = SessionConversationPositionController();
    addTearDown(input.dispose);
    addTearDown(position.dispose);
    final rows = errorBannerRows(count: 10000);
    String? error;
    late StateSetter rebuild;
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: StatefulBuilder(
          builder: (context, setState) {
            rebuild = setState;
            return errorBannerScaffold(
              inputController: input,
              positionController: position,
              rows: rows,
              errorMessage: error,
            );
          },
        ),
      ),
    );
    await tester.pump();
    position.scrollToTop();
    await tester.pump();
    position.scrollController.jumpTo(
      position.scrollController.position.minScrollExtent + 500,
    );
    await tester.pump();
    final anchor = _readingAnchor(tester);
    final readingTop =
        tester.getTopLeft(anchor).dy -
        tester.getTopLeft(find.byType(SessionConversationViewport)).dy;
    final start = Stopwatch()..start();
    for (final next in [sessionErrorMessage, null, sessionErrorMessage]) {
      rebuild(() => error = next);
      await tester.pump();
      await tester.pump();
      expect(
        tester.getTopLeft(anchor).dy -
            tester.getTopLeft(find.byType(SessionConversationViewport)).dy,
        closeTo(readingTop, 0.01),
      );
      expect(input.text, '尚未发送的草稿');
      final mountedMessages = find
          .byWidgetPredicate(
            (widget) =>
                widget is KeyedSubtree &&
                widget.key is HistoryConversationEntryKey,
          )
          .evaluate()
          .length;
      expect(mountedMessages, lessThan(35));
      expect(tester.takeException(), isNull);
    }
    start.stop();
    debugPrint(
      'error_banner_scale: rows=10000 transitions=3 elapsedMs=${start.elapsedMilliseconds} mountedMessages<35',
    );
  });
}

CustomScrollView _messageList(WidgetTester tester) =>
    tester.widget<CustomScrollView>(
      find
          .descendant(
            of: find.byType(SessionConversationViewport),
            matching: find.bySubtype<CustomScrollView>(),
          )
          .first,
    );

void _setView(
  WidgetTester tester, {
  double safeTop = 0,
  Size size = const Size(390, 800),
  double keyboard = 0,
}) {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1;
  tester.view.padding = FakeViewPadding(top: safeTop);
  tester.view.viewPadding = FakeViewPadding(top: safeTop);
  tester.view.viewInsets = FakeViewPadding(bottom: keyboard);
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  addTearDown(tester.view.resetPadding);
  addTearDown(tester.view.resetViewPadding);
  addTearDown(tester.view.resetViewInsets);
}

Future<void> _pumpPage(
  WidgetTester tester, {
  ThemeData? theme,
  String? errorMessage = sessionErrorMessage,
  bool showAppBar = true,
  double textScale = 1,
  int rowCount = 3,
  VoidCallback? onRetry,
  SessionPlanSnapshotModel? planSnapshot,
}) async {
  final input = TextEditingController();
  final position = SessionConversationPositionController();
  addTearDown(input.dispose);
  addTearDown(position.dispose);
  await tester.pumpWidget(
    MaterialApp(
      theme: theme ?? AppThemeFactory.warmPaper(),
      builder: (context, child) => MediaQuery(
        data: MediaQuery.of(
          context,
        ).copyWith(textScaler: TextScaler.linear(textScale)),
        child: child!,
      ),
      home: errorBannerScaffold(
        inputController: input,
        positionController: position,
        rows: errorBannerRows(count: rowCount),
        errorMessage: errorMessage,
        showAppBar: showAppBar,
        onRetry: onRetry,
        planSnapshot: planSnapshot,
      ),
    ),
  );
  await tester.pump();
}

EdgeInsets _expectedPadding(WidgetTester tester) {
  // 浮动输入栏实际高度随内容变化，消息末尾应在其上方保留 12dp。
  final viewport = tester.widget<SessionConversationViewport>(
    find.byType(SessionConversationViewport),
  );
  return EdgeInsets.fromLTRB(
    20,
    12,
    20,
    viewport.bottomDockHeightListenable!.value + 12,
  );
}

EdgeInsets _messagePadding(WidgetTester tester) {
  final list = _messageList(tester);
  final before = (list.slivers.first as SliverPadding).padding as EdgeInsets;
  final after = (list.slivers.last as SliverPadding).padding as EdgeInsets;
  return EdgeInsets.fromLTRB(
    before.left,
    before.top,
    before.right,
    after.bottom,
  );
}

Finder _readingAnchor(WidgetTester tester) {
  final bounds = tester.getRect(find.byType(SessionConversationViewport));
  final rows = find.byWidgetPredicate(
    (w) => w is KeyedSubtree && w.key is HistoryConversationEntryKey,
  );
  for (final element in rows.evaluate()) {
    final finder = find.byKey(element.widget.key!);
    final rect = tester.getRect(finder);
    if (rect.bottom > bounds.top + 1 && rect.top < bounds.bottom - 1) {
      return finder;
    }
  }
  throw StateError('没有可见消息');
}
