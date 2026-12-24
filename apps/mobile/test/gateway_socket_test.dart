import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/gateway_event.dart';
import 'package:remote_vibecoding_mobile/services/gateway_connection_path_tracker.dart';
import 'package:remote_vibecoding_mobile/services/gateway_connection_quality.dart';
import 'package:remote_vibecoding_mobile/services/gateway_socket.dart';
import 'package:remote_vibecoding_mobile/services/local_storage_service.dart';
import 'package:web_socket_channel/web_socket_channel.dart';

void main() {
  AuthConfig config() {
    return const AuthConfig(
      baseUrl: 'https://gateway.example.com',
      username: 'admin',
      token: 'token',
      connectionMode: GatewayConnectionMode.primaryOnly,
    );
  }

  test('列表摘要订阅在自动和显式重连后保持，详情默认完整订阅', () async {
    final first = _FakeWebSocketChannel();
    final channels = [
      first,
      _FakeWebSocketChannel(),
      _FakeWebSocketChannel(),
      _FakeWebSocketChannel(),
    ];
    final uris = <Uri>[];
    final socket = GatewaySocket(
      connector: (uri, {headers, pingInterval, connectTimeout}) {
        uris.add(uri);
        return channels.removeAt(0);
      },
      localStorageService: _FakeLocalStorageService(),
      reconnectDelay: (_) => Duration.zero,
    );
    final subscription = socket
        .connect(config(), summaryOnly: true)
        .listen((_) {});
    await _pumpEventQueue();
    await first.closeFromServer();
    await _pumpEventQueue(times: 4);
    await socket.reconnect();
    await _pumpEventQueue();
    expect(uris, hasLength(3));
    for (final uri in uris) {
      expect(uri.queryParameters['subscription'], 'summary');
      expect(uri.queryParameters.containsKey('sessionId'), isFalse);
    }
    final detail = socket.connect(config(), sessionId: 's').listen((_) {});
    await _pumpEventQueue();
    expect(uris.last.queryParameters['sessionId'], 's');
    expect(uris.last.queryParameters.containsKey('subscription'), isFalse);
    await socket.dispose();
    await subscription.cancel();
    await detail.cancel();
  });

  test('握手完成前不发布在线状态', () async {
    final ready = Completer<void>();
    final channel = _FakeWebSocketChannel(ready: ready.future);
    final states = <bool>[];
    final socket = GatewaySocket(
      connector: _queuedConnector([channel]),
      localStorageService: _FakeLocalStorageService(),
      reconnectDelay: (_) => const Duration(days: 1),
    );
    final stateSubscription = socket.connectionState.listen(states.add);

    final eventSubscription = socket.connect(config()).listen((_) {});
    await _pumpEventQueue();

    expect(socket.isConnected, isFalse);
    expect(states, isEmpty);

    ready.complete();
    await _pumpEventQueue();

    expect(socket.isConnected, isTrue);
    expect(states, [true]);

    await socket.dispose();
    await eventSubscription.cancel();
    await stateSubscription.cancel();
  });

  test('Relay WebSocket 仅在握手完成后记录中继路径', () async {
    final ready = Completer<void>();
    final channel = _FakeWebSocketChannel(ready: ready.future);
    final tracker = GatewayConnectionPathTracker();
    final socket = GatewaySocket(
      connector: _queuedConnector([channel]),
      localStorageService: _FakeLocalStorageService(),
      connectionPathTracker: tracker,
      reconnectDelay: (_) => const Duration(days: 1),
    );
    const relayConfig = AuthConfig(
      baseUrl: 'https://relay.rcodex.org/gw-1234567890abcdef',
      username: 'admin',
      token: 'token',
      connectionMode: GatewayConnectionMode.primaryOnly,
    );

    final subscription = socket.connect(relayConfig).listen((_) {});
    await _pumpEventQueue();
    expect(tracker.value.kind, GatewayConnectionPathKind.unknown);

    ready.complete();
    await _pumpEventQueue();
    expect(tracker.value.kind, GatewayConnectionPathKind.relay);
    expect(tracker.value.gatewayId, 'gw-1234567890abcdef');

    await socket.dispose();
    await subscription.cancel();
  });

  test('握手失败不会标记在线并会安排重连', () async {
    final retryRequested = Completer<void>();
    final ready = Completer<void>();
    final channel = _FakeWebSocketChannel(ready: ready.future);
    final tracker = GatewayConnectionPathTracker();
    final socket = GatewaySocket(
      connector: _queuedConnector([channel]),
      localStorageService: _FakeLocalStorageService(),
      connectionPathTracker: tracker,
      reconnectDelay: (_) {
        if (!retryRequested.isCompleted) {
          retryRequested.complete();
        }
        return const Duration(days: 1);
      },
    );

    final eventSubscription = socket.connect(config()).listen((_) {});
    await _pumpEventQueue();
    ready.completeError(StateError('handshake failed'));
    await retryRequested.future;

    expect(socket.isConnected, isFalse);
    expect(channel.sinkClosed, isTrue);
    expect(tracker.value.kind, GatewayConnectionPathKind.unknown);

    await socket.dispose();
    await eventSubscription.cancel();
  });

  test('服务端关闭后自动重连且原订阅继续接收事件', () async {
    final quality = GatewayConnectionQuality();
    addTearDown(quality.dispose);
    final first = _FakeWebSocketChannel();
    final second = _FakeWebSocketChannel();
    final channels = [first, second];
    final socket = GatewaySocket(
      connector: _queuedConnector(channels),
      localStorageService: _FakeLocalStorageService(),
      connectionQuality: quality,
      reconnectDelay: (_) => Duration.zero,
    );
    final events = <GatewayEvent>[];
    var streamDone = false;
    final subscription = socket
        .connect(config())
        .listen(events.add, onDone: () => streamDone = true);
    await _pumpEventQueue();
    expect(socket.isConnected, isTrue);

    await first.closeFromServer();
    await _pumpEventQueue(times: 4);

    expect(channels, isEmpty);
    expect(socket.isConnected, isTrue);
    expect(streamDone, isFalse);
    expect(quality.snapshot(config()).disconnects, 1);
    expect(quality.snapshot(config()).reconnects, 1);

    second.addServerEvent(
      const GatewayEvent(
        type: 'session-output',
        sessionId: 's1',
        timestamp: '2026-07-14T08:00:00.000Z',
        payload: {'chunk': 'latest'},
      ),
    );
    await _pumpEventQueue();

    expect(events, hasLength(1));
    expect(events.single.payload?['chunk'], 'latest');

    await socket.dispose();
    await subscription.cancel();
    expect(quality.snapshot(config()).disconnects, 1);
  });

  test('reconnect 会替换传输但保持原事件流', () async {
    final first = _FakeWebSocketChannel();
    final second = _FakeWebSocketChannel();
    final channels = [first, second];
    final socket = GatewaySocket(
      connector: _queuedConnector(channels),
      localStorageService: _FakeLocalStorageService(),
      reconnectDelay: (_) => const Duration(days: 1),
    );
    final events = <GatewayEvent>[];
    final subscription = socket.connect(config()).listen(events.add);
    await _pumpEventQueue();

    await socket.reconnect();
    await _pumpEventQueue();

    expect(channels, isEmpty);
    expect(first.sinkClosed, isTrue);
    second.addServerEvent(
      const GatewayEvent(
        type: 'session-output',
        sessionId: 's1',
        timestamp: '2026-07-14T08:00:01.000Z',
        payload: {'chunk': 'reconnected'},
      ),
    );
    await _pumpEventQueue();
    expect(events.single.payload?['chunk'], 'reconnected');

    await socket.dispose();
    await subscription.cancel();
  });

  test('切换 sessionId 时先关闭旧传输再建立新连接', () async {
    final first = _FakeWebSocketChannel();
    final second = _FakeWebSocketChannel();
    final channels = [first, second];
    final openedSessionIds = <String>[];
    final socket = GatewaySocket(
      connector:
          (
            Uri uri, {
            Map<String, dynamic>? headers,
            Duration? pingInterval,
            Duration? connectTimeout,
          }) {
            expect(first.sinkClosed || openedSessionIds.isEmpty, isTrue);
            openedSessionIds.add(uri.queryParameters['sessionId'] ?? '');
            return channels.removeAt(0);
          },
      localStorageService: _FakeLocalStorageService(),
      reconnectDelay: (_) => const Duration(days: 1),
    );

    final firstSubscription = socket
        .connect(config(), sessionId: 'session-a')
        .listen((_) {});
    await _pumpEventQueue(times: 4);
    expect(socket.isConnected, isTrue);

    final secondSubscription = socket
        .connect(config(), sessionId: 'session-b')
        .listen((_) {});
    await _pumpEventQueue(times: 4);

    expect(first.sinkClosed, isTrue);
    expect(second.sinkClosed, isFalse);
    expect(openedSessionIds, ['session-a', 'session-b']);

    await socket.dispose();
    await firstSubscription.cancel();
    await secondSubscription.cancel();
  });

  test('详情释放只能断开自己绑定的 sessionId', () async {
    final channel = _FakeWebSocketChannel();
    final socket = GatewaySocket(
      connector:
          (
            Uri uri, {
            Map<String, dynamic>? headers,
            Duration? pingInterval,
            Duration? connectTimeout,
          }) => channel,
      localStorageService: _FakeLocalStorageService(),
      reconnectDelay: (_) => const Duration(days: 1),
    );

    final subscription = socket
        .connect(config(), sessionId: 'session-a')
        .listen((_) {});
    await _pumpEventQueue(times: 4);

    await socket.disconnectSession('session-b');
    expect(channel.sinkClosed, isFalse);
    expect(socket.isConnected, isTrue);

    await socket.disconnectSession('session-a');
    expect(channel.sinkClosed, isTrue);
    expect(socket.isConnected, isFalse);

    await socket.dispose();
    await subscription.cancel();
  });

  test('单条非法消息不会打断健康连接', () async {
    final channel = _FakeWebSocketChannel();
    final socket = GatewaySocket(
      connector: _queuedConnector([channel]),
      localStorageService: _FakeLocalStorageService(),
      reconnectDelay: (_) => const Duration(days: 1),
    );
    final events = <GatewayEvent>[];
    final subscription = socket.connect(config()).listen(events.add);
    await _pumpEventQueue();

    channel.addRawServerEvent('{invalid-json');
    channel.addServerEvent(
      const GatewayEvent(
        type: 'session-output',
        sessionId: 's1',
        timestamp: '2026-07-14T08:00:02.000Z',
        payload: {'chunk': 'valid'},
      ),
    );
    await _pumpEventQueue();

    expect(socket.isConnected, isTrue);
    expect(events.single.payload?['chunk'], 'valid');

    await socket.dispose();
    await subscription.cancel();
  });

  test('disconnect 只断开传输且连接状态流仍可继续使用', () async {
    final socket = GatewaySocket();
    var streamDone = false;
    final states = <bool>[];
    final subscription = socket.connectionState.listen(
      states.add,
      onDone: () => streamDone = true,
    );

    await socket.disconnect();
    await Future<void>.delayed(Duration.zero);

    expect(streamDone, isFalse);
    expect(states, [false]);
    expect(socket.hasActiveTarget, isFalse);

    final sub = socket.connect(config()).listen((_) {});
    expect(socket.hasActiveTarget, isTrue);
    await socket.disconnect();
    expect(socket.hasActiveTarget, isFalse);
    await sub.cancel();

    await socket.dispose();
    await Future<void>.delayed(Duration.zero);
    expect(streamDone, isTrue);
    await subscription.cancel();
  });

  test('disconnect 后不得执行已安排的重连', () async {
    var connectCount = 0;
    final retryScheduled = Completer<void>();
    final socket = GatewaySocket(
      connector:
          (
            Uri uri, {
            Map<String, dynamic>? headers,
            Duration? pingInterval,
            Duration? connectTimeout,
          }) {
            connectCount += 1;
            return _FakeWebSocketChannel(
              ready: Future<void>.error(StateError('offline')),
            );
          },
      localStorageService: _FakeLocalStorageService(),
      reconnectDelay: (_) {
        if (!retryScheduled.isCompleted) {
          retryScheduled.complete();
        }
        return const Duration(milliseconds: 20);
      },
    );

    final eventSubscription = socket.connect(config()).listen((_) {});
    await retryScheduled.future;
    await socket.disconnect();
    await Future<void>.delayed(const Duration(milliseconds: 40));

    expect(connectCount, 1);
    await socket.dispose();
    await eventSubscription.cancel();
  });

  test('disconnect 可重复调用且不会抛出异常', () async {
    final socket = GatewaySocket();

    await socket.disconnect();
    await socket.disconnect();
    await socket.dispose();
  });
}

GatewaySocketConnector _queuedConnector(List<_FakeWebSocketChannel> channels) {
  return (
    Uri uri, {
    Map<String, dynamic>? headers,
    Duration? pingInterval,
    Duration? connectTimeout,
  }) {
    if (channels.isEmpty) {
      throw StateError('No fake channel available');
    }
    return channels.removeAt(0);
  };
}

Future<void> _pumpEventQueue({int times = 2}) async {
  for (var index = 0; index < times; index += 1) {
    await Future<void>.delayed(Duration.zero);
  }
}

class _FakeLocalStorageService extends LocalStorageService {
  @override
  Future<String> loadClientInstanceId() async => 'test-client';
}

class _FakeWebSocketChannel implements WebSocketChannel {
  _FakeWebSocketChannel({Future<void>? ready})
    : _ready = ready ?? Future<void>.value();

  final Future<void> _ready;
  final StreamController<Object?> _incoming = StreamController<Object?>();
  late final _FakeWebSocketSink _sink = _FakeWebSocketSink();

  bool get sinkClosed => _sink.isClosed;

  void addRawServerEvent(String event) {
    _incoming.add(event);
  }

  void addServerEvent(GatewayEvent event) {
    _incoming.add(
      jsonEncode({
        'type': event.type,
        'timestamp': event.timestamp,
        if (event.sessionId != null) 'sessionId': event.sessionId,
        'payload': event.payload ?? const <String, dynamic>{},
      }),
    );
  }

  Future<void> closeFromServer() => _incoming.close();

  @override
  int? get closeCode => null;

  @override
  String? get closeReason => null;

  @override
  String? get protocol => null;

  @override
  Future<void> get ready => _ready;

  @override
  WebSocketSink get sink => _sink;

  @override
  Stream<Object?> get stream => _incoming.stream;

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _FakeWebSocketSink implements WebSocketSink {
  final Completer<void> _done = Completer<void>();
  bool isClosed = false;

  @override
  void add(dynamic data) {}

  @override
  void addError(Object error, [StackTrace? stackTrace]) {}

  @override
  Future<void> addStream(Stream<dynamic> stream) => stream.drain<void>();

  @override
  Future<void> close([int? closeCode, String? closeReason]) async {
    if (isClosed) {
      return;
    }
    isClosed = true;
    if (!_done.isCompleted) {
      _done.complete();
    }
  }

  @override
  Future<void> get done => _done.future;
}
