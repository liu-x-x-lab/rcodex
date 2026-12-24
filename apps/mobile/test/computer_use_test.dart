import 'dart:async';
import 'package:remote_vibecoding_mobile/widgets/session_detail/session_action_sheet.dart';
import 'dart:convert';
import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:web_socket_channel/web_socket_channel.dart';
import 'package:remote_vibecoding_mobile/features/computer_use/data/browser_api.dart';
import 'package:remote_vibecoding_mobile/features/computer_use/data/browser_stream.dart';
import 'package:remote_vibecoding_mobile/features/computer_use/state/browser_controller.dart';
import 'package:remote_vibecoding_mobile/features/computer_use/ui/browser_canvas.dart';
import 'package:remote_vibecoding_mobile/features/computer_use/ui/browser_host.dart';
import 'package:remote_vibecoding_mobile/features/computer_use/ui/browser_view.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';

class _Sink extends Fake implements WebSocketSink {
  bool closed = false;
  int sends = 0;
  @override
  void add(dynamic data) {
    sends++;
  }

  @override
  Future<void> close([int? closeCode, String? closeReason]) async {
    closed = true;
  }
}

class _Channel extends Fake implements WebSocketChannel {
  @override
  final _Sink sink = _Sink();
  final events = StreamController<String>();
  @override
  Stream<String> get stream => events.stream;
  @override
  Future<void> get ready => Future.value();
}

const target = (session: 'chat', bot: null, thread: null);

class _Api extends Fake implements BrowserApi {
  @override
  final config = AuthConfig(
    baseUrl: 'https://test.invalid',
    username: 'test',
    token: '',
  );
  final calls = <String>[];
  final channels = <_Channel>[];
  bool fallback = false;
  Completer<Json>? delay;
  bool available = true;
  @override
  void close() {}
  @override
  Future<WebSocketChannel> connect(String id) async {
    calls.add('connect');
    final ch = _Channel();
    channels.add(ch);
    ch.events.add(
      jsonEncode({
        'sessionId': id,
        'type': 'screen-state',
        'state': 'waiting_user',
        'seq': 1,
      }),
    );
    return ch;
  }

  Json get grant => {
    'sessionId': 'task',
    'status': 'user_control',
    'lease': {
      'leaseId': 'key',
      'expiresAt': DateTime.now()
          .add(const Duration(seconds: 60))
          .toIso8601String(),
    },
  };
  @override
  Future<Json> resolveHumanInputApproval(
    String session,
    String approval,
    String decision,
  ) async {
    calls.add('approve');
    if (delay != null) return delay!.future;
    return fallback ? {} : grant;
  }

  @override
  Future<Json> call(
    String path, {
    Map<String, String>? query,
    Json? body,
    bool delete = false,
    bool active = false,
  }) async {
    calls.add(path);
    if (path.endsWith('/takeover')) return grant;
    if (path.endsWith('renew')) return grant['lease'] as Json;
    return active ? {'session': null} : {'available': available};
  }
}

String packet(int seq, Json event) =>
    jsonEncode({'sessionId': 'task', 'seq': seq, ...event});
const picture = {
  'type': 'screen-frame',
  'width': 100,
  'height': 60,
  'format': 'jpeg',
  'dataBase64': 'AQ==',
};
void main() {
  testWidgets('节点能力隔离、智能体专属登录态与跨线程推送过滤', (tester) async {
    final api = _Api();
    const bot = (session: null, bot: 'bot', thread: 'one');
    final c = BrowserController(api, bot);
    final other = BrowserController(_Api()..available = false, bot);
    await tester.pump();
    expect(c.available, isTrue);
    expect(other.available, isFalse);
    await c.open();
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmCharcoal(),
        home: BrowserView(owner: c, split: false),
      ),
    );
    expect(find.text('无痕浏览'), findsOneWidget);
    expect(find.text('清空登录状态'), findsOneWidget);
    c.collapse();
    for (final thread in ['two', 'one']) {
      c.push({
        'taskBotId': 'bot',
        'threadId': thread,
        'snapshot': {'sessionId': 'task', 'status': 'waiting_user'},
      });
      expect(c.showCard, thread == 'one');
    }
    await tester.pumpWidget(const SizedBox());
    c.dispose();
    other.dispose();
  });
  testWidgets('接管续约、收起保活上限与旧流清理', (tester) async {
    final api = _Api();
    final c = BrowserController(api, target);
    await tester.pump();
    final a = c.approve('chat', 'approval', 'task');
    await tester.pump();
    await a;
    c.collapse();
    await tester.pump(const Duration(seconds: 46));
    expect(api.calls.last, endsWith('lease/renew'));
    await tester.pump(const Duration(seconds: 15));
    expect(c.stream, isNull);
    expect(c.control, isFalse);
    c.dispose();
  });
  testWidgets('会话快捷入口按能力显隐，单独显示接管状态', (tester) async {
    for (final enabled in [false, true]) {
      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmCharcoal(),
          home: Scaffold(
            body: SessionActionSheet(
              canConfigureModel: true,
              browser: enabled,
              browserBadge: '待接管',
            ),
          ),
        ),
      );
      expect(find.text('浏览器'), enabled ? findsOneWidget : findsNothing);
      expect(find.text('待接管'), enabled ? findsOneWidget : findsNothing);
    }
  });
  testWidgets('收到撤销后迟到的接管响应不得恢复输入', (tester) async {
    final api = _Api();
    final c = BrowserController(api, target);
    await tester.pump();
    final delayed = Completer<Json>();
    api.delay = delayed;
    final action = c.approve('chat', 'approval', 'task');
    await tester.pump();
    c.stream!.receive(
      packet(2, {'type': 'control-event', 'event': 'lease-revoked'}),
    );
    final result = expectLater(action, throwsA(isA<BrowserFailure>()));
    delayed.complete(api.grant);
    await tester.pump();
    await result;
    expect(c.control, isFalse);
    c.dispose();
  });
  testWidgets('租约到达硬期限时只等过期，不循环续约', (tester) async {
    final api = _Api();
    final c = BrowserController(api, target);
    await tester.pump();
    final action = c.approve('chat', 'approval', 'task');
    await tester.pump();
    await action;
    c.schedule({
      'leaseId': 'key',
      'expiresAt': DateTime.now()
          .add(const Duration(seconds: 4))
          .toIso8601String(),
    });
    await tester.pump(const Duration(seconds: 5));
    expect(c.lease, isNull);
    expect(api.calls.any((s) => s.endsWith('renew')), isFalse);
    c.dispose();
  });
  test('网址校验与画外坐标', () {
    expect(initialUrl('example.org'), 'https://example.org');
    expect(initialUrl(' '), isNull);
    for (final v in [
      'file:///etc',
      'javascript:alert(1)',
      'https://name:pass@test',
      'a b',
    ]) {
      expect(() => initialUrl(v), throwsFormatException);
    }
    final f = (bytes: Uint8List(1), width: 1200, height: 600);
    expect(browserPoint(const Offset(100, 50), const Size(200, 100), f), [
      600,
      300,
    ]);
    expect(
      browserPoint(const Offset(200, 50), const Size(200, 100), f),
      isNull,
    );
    expect(validInput({'type': 'type', 'text': 'a' * 4097}), isFalse);
  });
  test('滑窗限速、帧尺寸与乱序丢弃', () {
    final rate = RateWindow();
    for (int i = 0; i < 10; i++) {
      expect(rate.allow(i, 1, 100, 10), isTrue);
    }
    expect(rate.allow(10, 1, 100, 10), isFalse);
    expect(rate.allow(1000, 100, 100, 10), isFalse);
    final frame = ValueNotifier<PictureFrame?>(null);
    final link = BrowserStream(_Channel(), 'task', frame, (_) {}, () {}, () {});
    link.receive(packet(1, {...picture, 'width': 1921}));
    link.receive(
      packet(2, {...picture, 'dataBase64': base64Encode(Uint8List(1048577))}),
    );
    expect(frame.value, isNull);
    link.receive(packet(4, picture));
    link.receive(packet(3, {...picture, 'width': 22}));
    expect(frame.value?.width, 100);
    link.close();
    expect(frame.value, isNull);
  });
  for (final fallback in [false, true]) {
    testWidgets('审批先开流，缺失凭据才补接管 $fallback，退后台清帧', (tester) async {
      final api = _Api()..fallback = fallback;
      final c = BrowserController(api, target);
      await tester.pump();
      final result = c.approve('chat', 'approval', 'task');
      await tester.pump();
      await result;
      expect(
        api.calls.indexOf('connect'),
        lessThan(api.calls.indexOf('approve')),
      );
      expect(api.calls.any((p) => p.endsWith('/takeover')), fallback);
      expect(c.control, isTrue);
      c.stream!.receive(
        packet(2, {
          'type': 'control-event',
          'event': 'credential_input_started',
        }),
      );
      c.stream!.receive(packet(3, picture));
      expect(c.frame.value, isNotNull);
      c.collapse();
      expect(c.frame.value, isNull);
      expect(c.control, isTrue);
      await c.open();
      c.stream!.receive(
        packet(4, {'type': 'control-event', 'event': 'lease-revoked'}),
      );
      expect(c.control, isFalse);
      c.stream!.receive(
        packet(5, {
          'type': 'control-event',
          'event': 'credential_input_started',
        }),
      );
      c.stream!.receive(packet(6, picture));
      expect(c.frame.value, isNull);
      c.didChangeAppLifecycleState(AppLifecycleState.paused);
      expect(api.channels.single.sink.closed, isTrue);
      c.dispose();
    });
  }
  testWidgets('换租先换连，旧回执无效，单在途及3秒提示5秒断开', (tester) async {
    final api = _Api();
    final c = BrowserController(api, target);
    await tester.pump();
    final a = c.approve('chat', 'approval', 'task');
    await tester.pump();
    await a;
    final old = c.stream!;
    final b = c.takeover();
    await tester.pump();
    await b;
    expect(api.channels.first.sink.closed, isTrue);
    const input = {'type': 'type', 'text': 'abc'};
    expect(c.send(input), isTrue);
    expect(c.send(input), isFalse);
    old.receive(
      packet(2, {'type': 'control-event', 'event': 'input-ack', 'inputSeq': 1}),
    );
    expect(c.locked, isTrue);
    await tester.pump(const Duration(seconds: 3));
    expect(c.locked, isFalse);
    await tester.pump(const Duration(seconds: 2));
    expect(c.stream, isNull);
    c.dispose();
  });
  testWidgets('接管输入默认掩码且发送即清空，失控后移除', (tester) async {
    final api = _Api();
    final c = BrowserController(api, target);
    await tester.pump();
    final a = c.approve('chat', 'approval', 'task');
    await tester.pump();
    await a;
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmCharcoal(),
        home: ListenableBuilder(
          listenable: c,
          builder: (_, _) => BrowserView(owner: c, split: true),
        ),
      ),
    );
    await tester.tap(find.byIcon(Icons.keyboard));
    await tester.pump();
    final input = find.byType(TextField);
    expect(tester.widget<TextField>(input).obscureText, isTrue);
    await tester.enterText(input, '123');
    await tester.tap(find.byIcon(Icons.send));
    await tester.pump();
    expect(tester.widget<TextField>(input).controller!.text, isEmpty);
    c.revoke();
    await tester.pump();
    expect(input, findsNothing);
    await tester.pumpWidget(const SizedBox());
    c.dispose();
  });
  testWidgets('切换目标立即清理旧控制器，宽屏分栏', (tester) async {
    final bridge = BrowserBridge();
    Widget page(String id) => MaterialApp(
      theme: AppThemeFactory.warmCharcoal(),
      home: BrowserHost(
        bridge: bridge,
        session: id,
        config: const AuthConfig(
          baseUrl: 'invalid',
          username: 'test',
          token: '',
        ),
        child: const Scaffold(body: BrowserCard()),
      ),
    );
    await tester.pumpWidget(page('one'));
    final first = bridge.current!..available = true;
    await first.open();
    await tester.pump();
    expect(tester.getSize(find.byType(BrowserView)).width, closeTo(464, 0.1));
    expect(find.text('无痕浏览'), findsNothing);
    await tester.pumpWidget(page('two'));
    expect(first.disposed, isTrue);
    expect(find.byType(BrowserView), findsNothing);
  });
}
