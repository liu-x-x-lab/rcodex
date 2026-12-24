import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:http/http.dart' as http;
import 'package:stream_channel/stream_channel.dart';
import 'package:web_socket_channel/io.dart';
import 'package:web_socket_channel/web_socket_channel.dart';

import 'relay_e2ee_crypto.dart';
import 'relay_e2ee_http_client.dart';
import 'relay_e2ee_session.dart';

WebSocketChannel connectRelayE2eeWebSocket(
  Uri uri, {
  Map<String, dynamic>? headers,
  Duration? pingInterval,
  Duration? connectTimeout,
  RelayE2eeSessionManager? sessionManager,
  http.Client? rawHttpClient,
}) {
  final target = parseRelayE2eeTarget(uri);
  if (target == null) {
    return IOWebSocketChannel.connect(
      uri,
      headers: headers,
      pingInterval: pingInterval,
      connectTimeout: connectTimeout,
    );
  }
  if (sessionManager == null) {
    // 未配置身份校验时拒绝 Relay；不能走明文直连暴露凭据。
    throw RelayE2eeException('relay_e2ee_required', 'Relay requires E2EE.');
  }
  return _RelayE2eeWebSocketChannel(
    target: target,
    wsScheme: uri.scheme == 'wss' ? 'wss' : 'ws',
    innerHeaders: headers,
    pingInterval: pingInterval,
    connectTimeout: connectTimeout,
    sessionManager: sessionManager,
    rawHttpClient: rawHttpClient ?? sharedRawGatewayHttpClient,
  );
}

class _RelayE2eeWebSocketChannel extends StreamChannelMixin<dynamic>
    implements WebSocketChannel {
  _RelayE2eeWebSocketChannel({
    required this.target,
    required this.wsScheme,
    required this.innerHeaders,
    required this.pingInterval,
    required this.connectTimeout,
    required this.sessionManager,
    required this.rawHttpClient,
  }) {
    _sink = _RelayE2eeWebSocketSink(this);
    _readyCompleter = Completer<void>();
    unawaited(_connect());
  }

  final RelayE2eeTarget target;
  final String wsScheme;
  final Map<String, dynamic>? innerHeaders;
  final Duration? pingInterval;
  final Duration? connectTimeout;
  final RelayE2eeSessionManager sessionManager;
  final http.Client rawHttpClient;

  final StreamController<dynamic> _incoming = StreamController<dynamic>();
  late final _RelayE2eeWebSocketSink _sink;
  late final Completer<void> _readyCompleter;

  WebSocketChannel? _rawChannel;
  StreamSubscription<dynamic>? _rawSub;
  RelayE2eeSessionKeys? _streamKeys;
  String _sessionId = '';
  String _streamNonce = '';
  int _outSeq = 0;
  int _inSeq = 0;
  bool _ready = false;
  bool _closed = false;
  int? _closeCode;
  String? _closeReason;
  int? _remoteInnerCloseCode;
  String? _remoteInnerCloseReason;

  final List<dynamic> _pendingOutgoing = [];
  Future<void> _sendChain = Future<void>.value();
  Future<void> _recvChain = Future<void>.value();

  @override
  Stream<dynamic> get stream => _incoming.stream;

  @override
  WebSocketSink get sink => _sink;

  @override
  Future<void> get ready => _readyCompleter.future;

  @override
  String? get protocol => _rawChannel?.protocol;

  @override
  int? get closeCode =>
      _remoteInnerCloseCode ?? _closeCode ?? _rawChannel?.closeCode;

  @override
  String? get closeReason =>
      _remoteInnerCloseReason ?? _closeReason ?? _rawChannel?.closeReason;

  Future<void> _connect() async {
    try {
      final httpBaseScheme = wsScheme == 'wss' ? 'https' : 'http';
      final httpTarget = RelayE2eeTarget(
        gatewayId: target.gatewayId,
        relayBaseUri: target.relayBaseUri.replace(scheme: httpBaseScheme),
        innerPathWithQuery: target.innerPathWithQuery,
        innerPathname: target.innerPathname,
      );
      final session = await sessionManager.ensureSession(
        target: httpTarget,
        rawClient: rawHttpClient,
      );
      if (_closed) return;

      _sessionId = session.sessionId;
      final streamNonceBytes = randomSecureBytes(16);
      _streamNonce = encodeBase64UrlNoPad(streamNonceBytes);
      _streamKeys = await deriveRelayE2eeWsKeys(
        sessionKeys: session.keys,
        streamNonceBytes: streamNonceBytes,
        gatewayId: target.gatewayId,
        sessionId: session.sessionId,
      );
      if (_closed) return;

      final outerUri = target.relayBaseUri.replace(
        scheme: wsScheme,
        path: '${target.relayBaseUri.path}$kRelayE2eeWsPath',
        queryParameters: {
          'sessionId': session.sessionId,
          'streamNonce': _streamNonce,
        },
      );
      final channel = IOWebSocketChannel.connect(
        outerUri,
        pingInterval: pingInterval,
        connectTimeout: connectTimeout,
      );
      _rawChannel = channel;
      await channel.ready;
      if (_closed) {
        await channel.sink.close(1000, 'client_closed');
        return;
      }

      _rawSub = channel.stream.listen(
        (rawMessage) {
          _recvChain = _recvChain
              .then((_) => _handleOuterMessage(rawMessage))
              .catchError((Object error, StackTrace stackTrace) {
                if (!_incoming.isClosed) {
                  _incoming.addError(error, stackTrace);
                }
                unawaited(_closeInternal(1008, 'e2ee_ws_decrypt_failed'));
              });
        },
        onError: (Object error, StackTrace stackTrace) {
          if (!_readyCompleter.isCompleted) {
            _readyCompleter.completeError(error, stackTrace);
          }
          if (!_incoming.isClosed) {
            _incoming.addError(error, stackTrace);
          }
        },
        onDone: () {
          if (channel.closeCode == 4401) {
            sessionManager.invalidate(
              httpTarget.relayBaseUri,
              sessionId: _sessionId,
            );
          }
          _closeCode ??= channel.closeCode;
          _closeReason ??= channel.closeReason;
          if (!_readyCompleter.isCompleted) {
            _readyCompleter.completeError(
              WebSocketChannelException(
                'E2EE WebSocket closed before ready (${closeCode ?? 1006})',
              ),
            );
          }
          _finishIncoming();
        },
      );

      final sanitizedInnerHeaders = <String, String>{};
      innerHeaders?.forEach((key, value) {
        if (value != null) {
          sanitizedInnerHeaders[key.toLowerCase()] = value.toString();
        }
      });
      await _enqueueEncryptedSend({
        'type': 'open',
        'path': target.innerPathWithQuery,
        'headers': sanitizedInnerHeaders,
      });
    } catch (error, stackTrace) {
      if (!_readyCompleter.isCompleted) {
        _readyCompleter.completeError(error, stackTrace);
      }
      if (!_incoming.isClosed) {
        _incoming.addError(error, stackTrace);
      }
      _finishIncoming();
    }
  }

  void _handleOutgoing(dynamic data) {
    if (_closed) return;
    if (!_ready) {
      _pendingOutgoing.add(data);
      return;
    }
    unawaited(_sendBusinessPayload(data));
  }

  Future<void> _sendBusinessPayload(dynamic data) async {
    if (data is String) {
      await _enqueueEncryptedSend({
        'type': 'data',
        'binary': false,
        'dataBase64': base64Encode(utf8.encode(data)),
      });
      return;
    }
    if (data is List<int>) {
      await _enqueueEncryptedSend({
        'type': 'data',
        'binary': true,
        'dataBase64': base64Encode(data),
      });
    }
  }

  Future<void> _enqueueEncryptedSend(Map<String, dynamic> payload) {
    _sendChain = _sendChain.then((_) async {
      final channel = _rawChannel;
      final keys = _streamKeys;
      if (channel == null || keys == null) return;
      _outSeq += 1;
      final seq = _outSeq;
      final aad = buildEnvelopeAad(
        kind: 'ws-c2g',
        gatewayId: target.gatewayId,
        sessionId: _sessionId,
        streamNonce: _streamNonce,
        seq: seq,
      );
      final cipher = await encryptRelayE2eeAesGcm(
        key: keys.c2gKey,
        ivSalt: keys.c2gIvSalt,
        seq: seq,
        aad: aad,
        plaintext: Uint8List.fromList(utf8.encode(jsonEncode(payload))),
      );
      channel.sink.add(
        jsonEncode({'seq': seq, 'ciphertextBase64': base64Encode(cipher)}),
      );
    });
    return _sendChain;
  }

  Future<void> _handleOuterMessage(dynamic rawMessage) async {
    if (_closed || _streamKeys == null) return;
    final text = rawMessage is String
        ? rawMessage
        : rawMessage is List<int>
        ? utf8.decode(rawMessage)
        : rawMessage.toString();
    final outer = jsonDecode(text);
    if (outer is! Map<String, dynamic> ||
        outer['seq'] is! int ||
        outer['ciphertextBase64'] is! String) {
      throw const FormatException('Invalid E2EE WS frame');
    }
    final seq = outer['seq'] as int;
    if (seq != _inSeq + 1) {
      throw const FormatException('E2EE WS sequence mismatch');
    }
    final aad = buildEnvelopeAad(
      kind: 'ws-g2c',
      gatewayId: target.gatewayId,
      sessionId: _sessionId,
      streamNonce: _streamNonce,
      seq: seq,
    );
    final plaintext = await decryptRelayE2eeAesGcm(
      key: _streamKeys!.g2cKey,
      ivSalt: _streamKeys!.g2cIvSalt,
      seq: seq,
      aad: aad,
      ciphertextWithTag: Uint8List.fromList(
        base64Decode(outer['ciphertextBase64'] as String),
      ),
    );
    _inSeq = seq;
    final message = jsonDecode(utf8.decode(plaintext));
    if (message is! Map<String, dynamic>) {
      throw const FormatException('Invalid E2EE WS inner payload');
    }
    final type = message['type']?.toString() ?? '';
    if (type == 'ready') {
      if (!_ready) {
        _ready = true;
        if (!_readyCompleter.isCompleted) {
          _readyCompleter.complete();
        }
        final queued = List<dynamic>.from(_pendingOutgoing);
        _pendingOutgoing.clear();
        for (final item in queued) {
          unawaited(_sendBusinessPayload(item));
        }
      }
      return;
    }
    if (type == 'data') {
      final bytes = base64Decode(message['dataBase64']?.toString() ?? '');
      if (!_incoming.isClosed) {
        _incoming.add(message['binary'] == true ? bytes : utf8.decode(bytes));
      }
      return;
    }
    if (type == 'close') {
      _remoteInnerCloseCode = (message['code'] as num?)?.toInt() ?? 1000;
      _remoteInnerCloseReason = message['reason']?.toString() ?? '';
    }
  }

  Future<void> _closeInternal([int? closeCode, String? closeReason]) async {
    if (_closed) return;
    _closed = true;
    _closeCode = closeCode ?? 1000;
    _closeReason = closeReason ?? '';
    final channel = _rawChannel;
    if (channel != null && _streamKeys != null) {
      try {
        await _enqueueEncryptedSend({
          'type': 'close',
          'code': _closeCode,
          'reason': _closeReason,
        });
      } catch (_) {}
      try {
        await channel.sink.close(1000, 'e2ee_stream_closed');
      } catch (_) {}
    }
    await _rawSub?.cancel();
    _finishIncoming();
  }

  void _finishIncoming() {
    if (!_incoming.isClosed) {
      unawaited(_incoming.close());
    }
  }
}

class _RelayE2eeWebSocketSink implements WebSocketSink {
  _RelayE2eeWebSocketSink(this._channel);

  final _RelayE2eeWebSocketChannel _channel;
  final Completer<void> _doneCompleter = Completer<void>();

  @override
  void add(dynamic data) {
    _channel._handleOutgoing(data);
  }

  @override
  void addError(Object error, [StackTrace? stackTrace]) {}

  @override
  Future<dynamic> addStream(Stream<dynamic> stream) async {
    await for (final event in stream) {
      add(event);
    }
  }

  @override
  Future<dynamic> close([int? closeCode, String? closeReason]) async {
    await _channel._closeInternal(closeCode, closeReason);
    if (!_doneCompleter.isCompleted) {
      _doneCompleter.complete();
    }
  }

  @override
  Future<dynamic> get done => _doneCompleter.future;
}
