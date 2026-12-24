import 'dart:async';
import 'dart:collection';
import 'dart:convert';

import 'package:crypto/crypto.dart';
import 'package:flutter/foundation.dart';

import 'package:rcodex_protocol/contracts/gateway_transport.dart';

import '../models/auth_config.dart';

const _safeErrorCodes = {
  'http_error',
  'network_error',
  'not_found',
  'unauthorized',
  'forbidden',
  'bad_request',
  'session_not_found',
  'provider_not_found',
  'provider_in_use',
  'invalid_workspace_path',
  'workspace_not_allowed',
  'workspace_git_busy',
  'workspace_git_timeout',
  'runtime_start_failed',
  'upstream_error',
};

String safeDiagnosticErrorCode(Object? value) =>
    value is String && _safeErrorCodes.contains(value) ? value : 'http_error';

String? safeDiagnosticRequestId(Object? value, {String? secret}) {
  if (value is! String || value.length > 104 || value == secret) return null;
  if (RegExp(
        r'^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$',
      ).hasMatch(value) ||
      RegExp(r'^req_[0-9a-fA-F]{8,64}$').hasMatch(value) ||
      RegExp(r'^\d{14,40}[A-Za-z0-9]{0,64}$').hasMatch(value)) {
    return value;
  }
  return null;
}

class DiagnosticHttpError {
  const DiagnosticHttpError({
    required this.at,
    required this.code,
    this.statusCode,
    this.requestId,
  });
  final DateTime at;
  final String code;
  final int? statusCode;
  final String? requestId;
}

enum QualityEventKind {
  httpSuccess,
  httpError,
  networkError,
  socketConnected,
  socketDisconnected,
  socketReconnected,
  socketAttemptFailed,
}

class ConnectionQualityEvent {
  const ConnectionQualityEvent(this.at, this.kind);
  final DateTime at;
  final QualityEventKind kind;
}

class ConnectionQualitySnapshot {
  const ConnectionQualitySnapshot({
    this.lastSuccessAt,
    this.lastResponseAt,
    this.latestLatencyMs,
    this.averageLatencyMs,
    this.reachable,
    this.socketConnected,
    this.disconnects = 0,
    this.reconnects = 0,
    this.events = const [],
    this.errors = const [],
    this.socketsTruncated = false,
  });
  final DateTime? lastSuccessAt;
  final DateTime? lastResponseAt;
  final int? latestLatencyMs;
  final double? averageLatencyMs;
  final bool? reachable;
  final bool? socketConnected;
  final int disconnects;
  final int reconnects;
  final bool socketsTruncated;
  final List<ConnectionQualityEvent> events;
  final List<DiagnosticHttpError> errors;
}

class _SocketState {
  bool connected = false;
  bool waitingReconnect = false;
}

class _QualityState {
  DateTime? lastSuccessAt;
  DateTime? lastResponseAt;
  bool? reachable;
  int disconnects = 0;
  int reconnects = 0;
  bool socketsTruncated = false;
  final latencies = <int>[];
  final events = <ConnectionQualityEvent>[];
  final errors = <DiagnosticHttpError>[];
  final sockets = <String, _SocketState>{};
}

/// 仅保存有界内存统计；身份使用摘要，不保留凭据、URL、响应正文或原始异常。
class GatewayConnectionQuality extends ChangeNotifier
    implements GatewayConnectionQualitySink {
  GatewayConnectionQuality({DateTime Function()? clock})
    : _clock = clock ?? DateTime.now;
  final DateTime Function() _clock;
  final _states = <String, _QualityState>{};
  Timer? _notification;
  bool _disposed = false;
  int get identityCount => _states.length;

  String _key(AuthConfig config) => sha256
      .convert(
        utf8.encode(
          jsonEncode([
            config.baseUrl.trim(),
            config.lanBaseUrl?.trim(),
            config.username.trim(),
            config.token,
            config.connectionMode.storageValue,
          ]),
        ),
      )
      .toString();

  _QualityState _state(AuthConfig config) {
    final key = _key(config);
    final state = _states.remove(key) ?? _QualityState();
    _states[key] = state;
    while (_states.length > 8) {
      _states.remove(_states.keys.first);
    }
    return state;
  }

  void _event(_QualityState state, QualityEventKind kind, DateTime at) {
    state.events.insert(0, ConnectionQualityEvent(at, kind));
    if (state.events.length > 20) state.events.removeLast();
  }

  @override
  void recordHttp(
    AuthConfig config, {
    required int statusCode,
    required Duration elapsed,
    bool sampleLatency = true,
    Object? code,
    Object? requestId,
  }) {
    if (_disposed) return;
    final state = _state(config);
    final now = _clock();
    state.reachable = true;
    state.lastResponseAt = now;
    final success = statusCode >= 200 && statusCode < 400;
    if (success) state.lastSuccessAt = now;
    // 只采集普通元数据读取；写请求/流式生成耗时不能冒充网络延迟。
    if (sampleLatency && success) {
      state.latencies.insert(0, elapsed.inMilliseconds.clamp(0, 120000));
      if (state.latencies.length > 20) state.latencies.removeLast();
    }
    _event(
      state,
      success ? QualityEventKind.httpSuccess : QualityEventKind.httpError,
      now,
    );
    if (!success) {
      state.errors.insert(
        0,
        DiagnosticHttpError(
          at: now,
          statusCode: statusCode,
          code: safeDiagnosticErrorCode(code),
          requestId: safeDiagnosticRequestId(requestId, secret: config.token),
        ),
      );
      if (state.errors.length > 10) state.errors.removeLast();
    }
    _changed();
  }

  @override
  void recordTransportFailure(AuthConfig config) {
    if (_disposed) return;
    final state = _state(config);
    final now = _clock();
    state.reachable = false;
    _event(state, QualityEventKind.networkError, now);
    state.errors.insert(0, DiagnosticHttpError(at: now, code: 'network_error'));
    if (state.errors.length > 10) state.errors.removeLast();
    _changed();
  }

  void recordSocket(
    AuthConfig config,
    String socketId,
    bool connected, {
    bool unexpected = false,
  }) {
    if (_disposed) return;
    final state = _state(config);
    var socket = state.sockets[socketId];
    if (socket == null) {
      if (state.sockets.length >= 64) {
        final inactive = state.sockets.entries
            .where((e) => !e.value.connected)
            .firstOrNull;
        if (inactive == null) {
          state.socketsTruncated = true;
          return;
        }
        state.sockets.remove(inactive.key);
      }
      socket = _SocketState();
      state.sockets[socketId] = socket;
    }
    final now = _clock();
    if (connected && !socket.connected) {
      final reconnect = socket.waitingReconnect;
      if (reconnect) state.reconnects++;
      socket.connected = true;
      socket.waitingReconnect = false;
      _event(
        state,
        reconnect
            ? QualityEventKind.socketReconnected
            : QualityEventKind.socketConnected,
        now,
      );
    } else if (!connected) {
      if (unexpected && socket.connected) {
        state.disconnects++;
        socket.waitingReconnect = true;
        _event(state, QualityEventKind.socketDisconnected, now);
      } else if (!unexpected) {
        // 页面主动释放或切换会话不是网络断线，也不计下一次首次连接为重连。
        socket.waitingReconnect = false;
      } else if (!socket.waitingReconnect) {
        _event(state, QualityEventKind.socketAttemptFailed, now);
      }
      socket.connected = false;
    }
    _changed();
  }

  ConnectionQualitySnapshot snapshot(AuthConfig config) {
    final state = _states[_key(config)];
    if (state == null) return const ConnectionQualitySnapshot();
    final connected = state.sockets.isEmpty
        ? null
        : state.sockets.values.any((socket) => socket.connected);
    return ConnectionQualitySnapshot(
      lastSuccessAt: state.lastSuccessAt,
      lastResponseAt: state.lastResponseAt,
      latestLatencyMs: state.latencies.firstOrNull,
      averageLatencyMs: state.latencies.isEmpty
          ? null
          : state.latencies.reduce((a, b) => a + b) / state.latencies.length,
      reachable: connected == true ? true : state.reachable,
      socketConnected: connected,
      disconnects: state.disconnects,
      reconnects: state.reconnects,
      events: List.unmodifiable(state.events),
      errors: List.unmodifiable(state.errors),
      socketsTruncated: state.socketsTruncated,
    );
  }

  void _changed() {
    if (!hasListeners || _notification != null) return;
    _notification = Timer(const Duration(milliseconds: 200), () {
      _notification = null;
      if (!_disposed) notifyListeners();
    });
  }

  @override
  void dispose() {
    _disposed = true;
    _notification?.cancel();
    super.dispose();
  }
}
