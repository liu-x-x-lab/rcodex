import 'dart:async';
import 'dart:io';
import 'dart:math';

import 'package:flutter/foundation.dart';

import '../p2p_probe_service.dart';
import '../p2p_tunnel_protocol.dart';
import 'p2p_tunnel_models.dart';
import 'p2p_tunnel_stream.dart';

part 'p2p_tunnel_handshake.dart';

/// 一次连接独享的套接字、序号和定时器，断开时由 dispose 统一释放。
class P2pActiveTunnelSession {
  P2pActiveTunnelSession({
    required this.sessionId,
    required this.sessionIdBytes,
    required this.keys,
    required P2pBoundUdpSocket? bound4,
    required P2pBoundUdpSocket? bound6,
    required this.localServer,
    required this.gatewayCandidates,
    required this.clock,
    required this.offerTimeout,
    required this.helloInterval,
    required this.keepaliveInterval,
    required this.pongTimeout,
    required this.maxMissedPongs,
    required this.arqTickInterval,
    required this.delayedAckInterval,
    required this.initialRtoMs,
    required this.maxRetransmissions,
    required this.onSnapshotMetricsChanged,
    required this.onSessionClosed,
  }) : _rtoMs = initialRtoMs.clamp(80, 2000) {
    _bound4 = bound4;
    _bound6 = bound6;
  }

  final String sessionId;
  final Uint8List sessionIdBytes;
  final P2pTunnelSessionKeys keys;
  P2pBoundUdpSocket? _bound4;
  P2pBoundUdpSocket? _bound6;
  final ServerSocket localServer;
  final List<P2pProbeCandidate> gatewayCandidates;
  final P2pTunnelClock clock;
  final Duration offerTimeout;
  final Duration helloInterval;
  final Duration keepaliveInterval;
  final Duration pongTimeout;
  final int maxMissedPongs;
  final Duration arqTickInterval;
  final Duration delayedAckInterval;
  final int initialRtoMs;
  final int maxRetransmissions;
  final void Function(int? rttMs, int activeStreams) onSnapshotMetricsChanged;
  final void Function(String reason, bool shouldReconnect) onSessionClosed;

  final P2pReplayWindow256 _replayWindow = P2pReplayWindow256();
  final Map<int, P2pTunnelStream> _streams = <int, P2pTunnelStream>{};
  final Set<Timer> _closingGraceTimers = <Timer>{};
  StreamSubscription<Socket>? _serverSubscription;

  P2pBoundUdpSocket? _activeUdp;
  InternetAddress? _peerAddress;
  int? _peerPort;
  P2pCandidateFamily? _peerFamily;
  int _nextPacketSeq = 1;
  int _nextStreamId = 1;
  bool _closed = false;

  Future<void> _sendChain = Future<void>.value();
  Future<void> _recvChain = Future<void>.value();

  Timer? _helloTimer;
  Timer? _handshakeDeadlineTimer;
  Timer? _keepaliveTimer;
  Timer? _pongTimeoutTimer;
  Timer? _arqTimer;

  Completer<void>? _handshakeCompleter;
  Completer<bool>? _fastProbeCompleter;
  int? _fastProbeExpectedTsMs;
  int _probeNonce = 0;
  int? _lastPingSentAtMs;
  int _missedPongs = 0;

  double? _srttMs;
  double _rttVarMs = 0;
  int _rtoMs;
  int? _latestRttMs;

  int get localPort => localServer.port;
  P2pCandidateFamily? get peerFamily => _peerFamily;
  int? get rttMs => _latestRttMs;
  int get activeStreamCount => _streams.length;

  int _nowMs() => clock().millisecondsSinceEpoch;
  int _nowMs32() => _nowMs() & 0xFFFFFFFF;

  void startOperationalLoops() {
    if (_closed) return;
    _serverSubscription = localServer.listen(
      _handleIncomingTcpSocket,
      onError: (_) {
        _triggerClosed('local_proxy_error', shouldReconnect: true);
      },
      onDone: () {
        _triggerClosed('local_proxy_closed', shouldReconnect: true);
      },
    );

    _keepaliveTimer = Timer.periodic(keepaliveInterval, (_) {
      if (_closed) return;
      _sendKeepalivePing();
    });
  }

  Future<bool> probeAlive(Duration timeout) async {
    if (_closed || _activeUdp == null || _peerAddress == null) return false;
    final completer = Completer<bool>();
    _probeNonce = (_probeNonce + 1) & 0xFFF;
    // 高 12 位放置单调递增序号、低 20 位混合毫秒时间戳，避免毫秒跳变导致相邻探活 ts 碰撞。
    final pingTs = ((_probeNonce << 20) | (_nowMs32() & 0xFFFFF)) & 0xFFFFFFFF;
    _fastProbeCompleter = completer;
    _fastProbeExpectedTsMs = pingTs;
    _lastPingSentAtMs = _nowMs();
    _enqueueSend(P2pPingFrame(tsMs: pingTs));

    final timer = Timer(timeout, () {
      if (!completer.isCompleted) {
        completer.complete(false);
      }
    });
    try {
      return await completer.future;
    } finally {
      timer.cancel();
      if (identical(_fastProbeCompleter, completer)) {
        _fastProbeCompleter = null;
        _fastProbeExpectedTsMs = null;
      }
    }
  }

  void _sendKeepalivePing() {
    if (_closed) return;
    final pingTs = _nowMs32();
    _lastPingSentAtMs = _nowMs();
    _enqueueSend(P2pPingFrame(tsMs: pingTs));

    _pongTimeoutTimer?.cancel();
    _pongTimeoutTimer = Timer(pongTimeout, () {
      if (_closed) return;
      _missedPongs += 1;
      if (_missedPongs >= maxMissedPongs) {
        _triggerClosed('keepalive_timeout', shouldReconnect: true);
      }
    });
  }

  void _handleIncomingTcpSocket(Socket tcpSocket) {
    if (_closed) {
      tcpSocket.destroy();
      return;
    }
    if (_streams.length >= kP2pTunnelMaxStreams) {
      tcpSocket.destroy();
      return;
    }

    final streamId = _nextStreamId;
    _nextStreamId += 1;
    final stream = P2pTunnelStream(
      streamId: streamId,
      tcpSocket: tcpSocket,
      delayedAckInterval: delayedAckInterval,
      nowMs: _nowMs,
      currentRtoMs: () => _rtoMs,
      onSendFrame: _enqueueSend,
      onScheduleArqTick: _ensureArqTimer,
      onRecordRttSample: _recordRttSample,
      onStreamFinished: _removeStream,
      onGracefulSocketClose: _gracefullyCloseTcpSocket,
    );
    _streams[streamId] = stream;
    _notifyMetrics();
    stream.start();
  }

  void _gracefullyCloseTcpSocket(Socket tcpSocket) {
    late final Timer forceTimer;
    forceTimer = Timer(const Duration(milliseconds: 1500), () {
      _closingGraceTimers.remove(forceTimer);
      tcpSocket.destroy();
    });
    _closingGraceTimers.add(forceTimer);
    unawaited(() async {
      try {
        await tcpSocket.flush().catchError((_) {});
        await tcpSocket.close().catchError((_) {});
      } catch (_) {
        tcpSocket.destroy();
      } finally {
        if (_closingGraceTimers.remove(forceTimer)) {
          forceTimer.cancel();
        }
      }
    }());
  }

  void _handleStreamFrame(P2pTunnelFrame frame) {
    final nowMs = _nowMs();
    switch (frame) {
      case P2pStreamOpenFrame(:final streamId):
        _streams[streamId]?.onRemoteOpen(streamId);
        return;
      case P2pStreamDataFrame(:final streamId, :final streamSeq, :final data):
        _streams[streamId]?.onRemoteData(streamSeq, data);
        return;
      case P2pStreamFinFrame(:final streamId, :final streamSeq):
        _streams[streamId]?.onRemoteFin(streamSeq);
        return;
      case P2pStreamRstFrame(:final streamId):
        final stream = _streams.remove(streamId);
        stream?.disposeOnRst();
        _notifyMetrics();
        return;
      case P2pStreamAckFrame(
        :final streamId,
        :final ackSeq,
        :final sackMask,
        :final recvWindowBytes,
      ):
        _streams[streamId]?.onRemoteAck(
          ackSeq: ackSeq,
          sackMask: sackMask,
          recvWindowBytes: recvWindowBytes,
          nowMs: nowMs,
          currentRtoMs: _rtoMs,
        );
        return;
      default:
        return;
    }
  }

  void _removeStream(int streamId) {
    if (_streams.remove(streamId) != null) {
      _notifyMetrics();
    }
  }

  void _ensureArqTimer() {
    if (_closed || _arqTimer != null) return;
    _arqTimer = Timer.periodic(arqTickInterval, (_) => _onArqTick());
  }

  void _onArqTick() {
    if (_closed) {
      _arqTimer?.cancel();
      _arqTimer = null;
      return;
    }
    final nowMs = _nowMs();
    var hasPending = false;
    final toReset = <int>[];

    for (final stream in _streams.values.toList()) {
      final result = stream.pollRetransmits(
        nowMs: nowMs,
        baseRtoMs: _rtoMs,
        maxRetransmissions: maxRetransmissions,
      );
      if (result.timedOut) {
        toReset.add(stream.streamId);
      } else if (result.hasPending) {
        hasPending = true;
      }
    }

    for (final id in toReset) {
      final stream = _streams.remove(id);
      if (stream != null) {
        final rst = P2pStreamRstFrame(
          streamId: id,
          reasonCode: P2pStreamRstReason.timeout.code,
        );
        _enqueueSend(rst);
        _enqueueSend(rst);
        stream.disposeOnRst();
      }
    }
    if (toReset.isNotEmpty) {
      _notifyMetrics();
    }

    if (!hasPending) {
      _arqTimer?.cancel();
      _arqTimer = null;
    }
  }

  void _recordRttSample(int sampleMs) {
    final bounded = sampleMs.clamp(1, 30000).toDouble();
    if (_srttMs == null) {
      _srttMs = bounded;
      _rttVarMs = bounded / 2.0;
    } else {
      _rttVarMs = 0.75 * _rttVarMs + 0.25 * (_srttMs! - bounded).abs();
      _srttMs = 0.875 * _srttMs! + 0.125 * bounded;
    }
    _rtoMs = (_srttMs! + max(50.0, 4.0 * _rttVarMs)).round().clamp(80, 2000);
    _latestRttMs = _srttMs!.round();
  }

  void _notifyMetrics() {
    onSnapshotMetricsChanged(_latestRttMs, _streams.length);
  }

  void _enqueueSend(P2pTunnelFrame frame) {
    final sock = _activeUdp;
    final addr = _peerAddress;
    final port = _peerPort;
    if (_closed || sock == null || addr == null || port == null) return;
    _enqueueSendTo(sock, addr, port, frame);
  }

  void _enqueueSendTo(
    P2pBoundUdpSocket sock,
    InternetAddress addr,
    int port,
    P2pTunnelFrame frame,
  ) {
    if (_closed) return;
    _sendChain = _sendChain
        .then((_) async {
          if (_closed) return;
          final seq = _nextPacketSeq;
          _nextPacketSeq += 1;
          final datagram = await sealP2pTunnelPacket(
            keys: keys,
            direction: P2pTunnelDirection.clientToGateway,
            sessionIdBytes: sessionIdBytes,
            packetSeq: seq,
            frame: frame,
          );
          if (_closed) return;
          try {
            sock.socket.send(datagram, addr, port);
          } catch (_) {
            // 单次 UDP 发包失败交由 ARQ / 保活探测接管恢复。
          }
        })
        .catchError((_) {});
  }

  void _triggerClosed(String reason, {required bool shouldReconnect}) {
    if (_closed) return;
    onSessionClosed(reason, shouldReconnect);
  }

  Future<void> closeGracefully(P2pGoawayReason reason) async {
    if (!_closed && _activeUdp != null && _peerAddress != null) {
      final goaway = P2pGoawayFrame(reasonCode: reason.code);
      _enqueueSend(goaway);
      _enqueueSend(goaway);
      await _sendChain.timeout(
        const Duration(milliseconds: 120),
        onTimeout: () {},
      );
    }
    await dispose();
  }

  Future<void> dispose() async {
    if (_closed) return;
    _closed = true;
    _helloTimer?.cancel();
    _helloTimer = null;
    _handshakeDeadlineTimer?.cancel();
    _handshakeDeadlineTimer = null;
    _keepaliveTimer?.cancel();
    _keepaliveTimer = null;
    _pongTimeoutTimer?.cancel();
    _pongTimeoutTimer = null;
    _arqTimer?.cancel();
    _arqTimer = null;

    if (_handshakeCompleter != null && !_handshakeCompleter!.isCompleted) {
      _handshakeCompleter!.completeError(StateError('Session disposed'));
    }
    if (_fastProbeCompleter != null && !_fastProbeCompleter!.isCompleted) {
      _fastProbeCompleter!.complete(false);
    }

    final streams = _streams.values.toList();
    _streams.clear();
    for (final stream in streams) {
      stream.disposeOnRst();
    }
    for (final timer in _closingGraceTimers.toList()) {
      timer.cancel();
    }
    _closingGraceTimers.clear();

    await _serverSubscription?.cancel();
    _serverSubscription = null;
    try {
      await localServer.close();
    } catch (_) {}

    final b4 = _bound4;
    final b6 = _bound6;
    _bound4 = null;
    _bound6 = null;
    await b4?.dispose();
    await b6?.dispose();
  }
}
