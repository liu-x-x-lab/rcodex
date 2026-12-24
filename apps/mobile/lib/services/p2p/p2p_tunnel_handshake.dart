part of 'p2p_active_tunnel_session.dart';

/// 握手与后续数据报共用接收队列，避免切换监听时丢失首帧。
extension P2pTunnelHandshake on P2pActiveTunnelSession {
  Future<void> performHandshake() async {
    final completer = Completer<void>();
    _handshakeCompleter = completer;

    _bound4?.onDatagram = (datagram) => _enqueueDatagram(_bound4!, datagram);
    _bound6?.onDatagram = (datagram) => _enqueueDatagram(_bound6!, datagram);

    void sendHelloBurst() {
      if (_closed || completer.isCompleted) return;
      final ts32 = _nowMs32();
      final frame = P2pHelloFrame(tsMs: ts32);
      for (final candidate in gatewayCandidates) {
        final targetAddr = InternetAddress.tryParse(candidate.ip);
        if (targetAddr == null) continue;
        final bound = candidate.family == P2pCandidateFamily.ipv6
            ? _bound6
            : _bound4;
        if (bound == null) continue;
        _enqueueSendTo(bound, targetAddr, candidate.port, frame);
      }
    }

    sendHelloBurst();
    _helloTimer = Timer.periodic(helloInterval, (_) => sendHelloBurst());
    _handshakeDeadlineTimer = Timer(offerTimeout, () {
      if (!completer.isCompleted) {
        completer.completeError(
          TimeoutException('P2P tunnel HELLO/HELLO_ACK handshake timed out'),
        );
      }
    });

    try {
      await completer.future;
    } finally {
      _helloTimer?.cancel();
      _helloTimer = null;
      _handshakeDeadlineTimer?.cancel();
      _handshakeDeadlineTimer = null;
      _handshakeCompleter = null;
    }
  }

  void _enqueueDatagram(P2pBoundUdpSocket bound, Datagram datagram) {
    if (_closed) return;
    // 复制字节切片并串行解密，确保防重放窗口与流状态无并发竞争。
    final copy = Uint8List.fromList(datagram.data);
    final addr = datagram.address;
    final port = datagram.port;
    _recvChain = _recvChain
        .then((_) => _processDatagram(bound, copy, addr, port))
        .catchError((_) {});
  }

  Future<void> _processDatagram(
    P2pBoundUdpSocket bound,
    Uint8List data,
    InternetAddress sourceAddr,
    int sourcePort,
  ) async {
    if (_closed) return;
    final unsealed = await unsealP2pTunnelPacket(
      datagram: data,
      keys: keys,
      expectedDirection: P2pTunnelDirection.gatewayToClient,
      expectedSessionIdBytes: sessionIdBytes,
      replayWindow: _replayWindow,
    );
    if (unsealed == null || _closed) return;

    // NAT 端口漂移：仅在 AEAD 验签通过后才平滑迁移对端目标地址。
    if (_activeUdp != null &&
        identical(bound, _activeUdp) &&
        (_peerAddress?.address != sourceAddr.address ||
            _peerPort != sourcePort)) {
      _peerAddress = sourceAddr;
      _peerPort = sourcePort;
    }

    final frame = unsealed.frame;
    switch (frame) {
      case P2pHelloFrame(:final tsMs):
        _enqueueSendTo(
          bound,
          sourceAddr,
          sourcePort,
          P2pHelloAckFrame(echoTsMs: tsMs),
        );
        return;

      case P2pHelloAckFrame(:final echoTsMs):
        final sampleMs = (_nowMs32() - echoTsMs) & 0xFFFFFFFF;
        if (sampleMs <= 10000) {
          _recordRttSample(sampleMs);
        }
        final handshake = _handshakeCompleter;
        if (handshake != null && !handshake.isCompleted) {
          _lockWinningSocket(bound, sourceAddr, sourcePort);
          // 锁定通道后立即补发 1 帧 PING，防止 Gateway 侧 HELLO 丢包导致对端滞留 punching 至 6s 超时。
          _lastPingSentAtMs = _nowMs();
          _enqueueSend(P2pPingFrame(tsMs: _nowMs32()));
          handshake.complete();
        }
        return;

      case P2pPingFrame(:final tsMs):
        _enqueueSend(P2pPongFrame(echoTsMs: tsMs));
        return;

      case P2pPongFrame(:final echoTsMs):
        _missedPongs = 0;
        _pongTimeoutTimer?.cancel();
        _pongTimeoutTimer = null;
        final fastProbe = _fastProbeCompleter;
        if (fastProbe != null &&
            !fastProbe.isCompleted &&
            _fastProbeExpectedTsMs == echoTsMs) {
          fastProbe.complete(true);
        }
        final now = _nowMs();
        final sampleMs = _lastPingSentAtMs != null
            ? max(0, now - _lastPingSentAtMs!)
            : ((_nowMs32() - echoTsMs) & 0xFFFFFFFF);
        if (sampleMs <= 30000) {
          _recordRttSample(sampleMs);
          _notifyMetrics();
        }
        return;

      case P2pGoawayFrame(:final reasonCode):
        final reason = P2pGoawayReason.fromCode(reasonCode);
        final shouldReconnect =
            reason == P2pGoawayReason.expired ||
            reason == P2pGoawayReason.serverShutdown;
        _triggerClosed(
          'remote_goaway_${reason?.name ?? reasonCode}',
          shouldReconnect: shouldReconnect,
        );
        return;

      case P2pStreamOpenFrame():
      case P2pStreamDataFrame():
      case P2pStreamFinFrame():
      case P2pStreamRstFrame():
      case P2pStreamAckFrame():
        _handleStreamFrame(frame);
        return;
    }
  }

  void _lockWinningSocket(
    P2pBoundUdpSocket winning,
    InternetAddress addr,
    int port,
  ) {
    _activeUdp = winning;
    _peerAddress = addr;
    _peerPort = port;
    _peerFamily = addr.type == InternetAddressType.IPv6
        ? P2pCandidateFamily.ipv6
        : P2pCandidateFamily.ipv4;
    if (identical(winning, _bound4)) {
      final unused = _bound6;
      _bound6 = null;
      if (unused != null) {
        unawaited(unused.dispose());
      }
    } else {
      final unused = _bound4;
      _bound4 = null;
      if (unused != null) {
        unawaited(unused.dispose());
      }
    }
  }
}
