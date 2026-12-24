part of '../p2p_tunnel_service.dart';

/// 建连和重试共用服务的代次与在途请求，避免切换目标后旧回执重启连接。
extension _P2pTunnelConnector on P2pTunnelService {
  Future<void> _startAndConnect(
    AuthConfig config,
    String identity,
    int generation,
  ) async {
    _updateSnapshot(
      _snapshot.copyWith(
        state: _reconnectAttempt > 0
            ? P2pTunnelState.reconnecting
            : P2pTunnelState.connecting,
        localProxyBaseUrl: null,
        localPort: null,
        configIdentity: identity,
        lastError: null,
        lastDisconnectedReason: null,
        exhausted: false,
      ),
    );

    P2pBoundUdpSocket? bound4;
    P2pBoundUdpSocket? bound6;
    ServerSocket? localServer;
    try {
      final udp4 = await _socketBinder(InternetAddress.anyIPv4, 0);
      bound4 = P2pBoundUdpSocket(udp4);
      try {
        final udp6 = await _socketBinder(InternetAddress.anyIPv6, 0);
        bound6 = P2pBoundUdpSocket(udp6);
      } catch (_) {
        bound6 = null;
      }

      if (_disposed || generation != _generation) {
        await bound4.dispose();
        await bound6?.dispose();
        return;
      }

      final stunServers = resolveStunServers(
        config,
        stunServersOverride: stunServersOverride,
      );
      final gathered = await _effectiveProbeService.gatherCandidatesOnSockets(
        bound4: bound4,
        bound6: bound6,
        servers: stunServers,
      );
      if (_disposed || generation != _generation) {
        await bound4.dispose();
        await bound6?.dispose();
        return;
      }

      final keyPair = await P2pTunnelKeyPair.generate();
      if (_disposed || generation != _generation) {
        await bound4.dispose();
        await bound6?.dispose();
        return;
      }

      // 控制面直连主地址/Relay 发起 offer，严禁走本地 P2P 隧道；重连时附带 replaceSessionId 提前释放旧槽位。
      final replaceId = _lastSessionId;
      final offerResp = await _api
          .createP2pTunnelOffer(config, <String, dynamic>{
            'clientPublicKeyB64': keyPair.publicKeyB64,
            'stunServers': stunServers.map((s) => s.toJson()).toList(),
            'clientCandidates': gathered.clientCandidates
                .map((c) => c.toJson())
                .toList(),
            'timeoutMs': offerTimeout.inMilliseconds,
            if (replaceId != null && replaceId.isNotEmpty)
              'replaceSessionId': replaceId,
          });

      if (_disposed || generation != _generation) {
        await bound4.dispose();
        await bound6?.dispose();
        return;
      }

      final sessionId = offerResp['sessionId']?.toString().trim() ?? '';
      final sessionIdBytes = parseP2pTunnelSessionId(sessionId);
      _lastSessionId = sessionId;
      final gatewayPubB64 =
          offerResp['gatewayPublicKeyB64']?.toString().trim() ?? '';
      final natType = P2pNatType.fromWire(offerResp['natType']?.toString());
      final rawCandidates = offerResp['gatewayCandidates'];
      final gatewayCandidates = rawCandidates is List
          ? rawCandidates
                .map(P2pProbeCandidate.fromJson)
                .whereType<P2pProbeCandidate>()
                .toList()
          : <P2pProbeCandidate>[];
      if (gatewayCandidates.isEmpty) {
        throw const FormatException('Gateway returned empty P2P candidates');
      }

      final remoteKeepaliveMs = offerResp['keepaliveIntervalMs'] is int
          ? (offerResp['keepaliveIntervalMs'] as int).clamp(3000, 60000)
          : keepaliveInterval.inMilliseconds;
      final effectiveKeepalive =
          keepaliveInterval < Duration(milliseconds: 3000)
          ? keepaliveInterval
          : Duration(milliseconds: remoteKeepaliveMs);

      final sharedSecret = await keyPair.computeSharedSecret(gatewayPubB64);
      final keys = await deriveP2pTunnelSessionKeys(
        sharedSecret: sharedSecret,
        sessionIdHex: sessionId,
      );

      if (_disposed || generation != _generation) {
        await bound4.dispose();
        await bound6?.dispose();
        return;
      }

      // 绑定本机回环透明代理（127.0.0.1:0），严禁开放公网监听。
      localServer = await _serverBinder(InternetAddress.loopbackIPv4, 0);
      if (_disposed || generation != _generation) {
        await localServer.close();
        await bound4.dispose();
        await bound6?.dispose();
        return;
      }

      final session = P2pActiveTunnelSession(
        sessionId: sessionId,
        sessionIdBytes: sessionIdBytes,
        keys: keys,
        bound4: bound4,
        bound6: bound6,
        localServer: localServer,
        gatewayCandidates: gatewayCandidates,
        clock: _clock,
        offerTimeout: offerTimeout,
        helloInterval: helloInterval,
        keepaliveInterval: effectiveKeepalive,
        pongTimeout: pongTimeout,
        maxMissedPongs: maxMissedPongs,
        arqTickInterval: arqTickInterval,
        delayedAckInterval: delayedAckInterval,
        initialRtoMs: initialRtoMs,
        maxRetransmissions: maxRetransmissions,
        onSnapshotMetricsChanged: (rttMs, activeStreams) {
          if (_disposed || generation != _generation) return;
          if (_snapshot.state != P2pTunnelState.connected) return;
          if (_snapshot.rttMs == rttMs &&
              _snapshot.activeStreamCount == activeStreams) {
            return;
          }
          _updateSnapshot(
            _snapshot.copyWith(rttMs: rttMs, activeStreamCount: activeStreams),
          );
        },
        onSessionClosed: (closeReason, shouldReconnect) {
          if (_disposed || generation != _generation) return;
          unawaited(
            _handleSessionBroken(
              config: config,
              identity: identity,
              generation: generation,
              reason: closeReason,
              scheduleReconnect: shouldReconnect,
            ),
          );
        },
      );
      _session = session;
      // 置空局部变量避免 catch 中重复销毁（由 session 接管所有权）。
      bound4 = null;
      bound6 = null;
      localServer = null;

      await session.performHandshake();
      if (_disposed || generation != _generation) {
        await session.dispose();
        return;
      }

      final proxyBaseUrl = 'http://127.0.0.1:${session.localPort}';
      _recordIssuedProxyUrl(proxyBaseUrl);
      _reconnectAttempt = 0;
      session.startOperationalLoops();

      _updateSnapshot(
        P2pTunnelSnapshot(
          state: P2pTunnelState.connected,
          localProxyBaseUrl: proxyBaseUrl,
          localPort: session.localPort,
          sessionId: sessionId,
          peerFamily: session.peerFamily,
          natType: natType,
          rttMs: session.rttMs,
          activeStreamCount: session.activeStreamCount,
          configIdentity: identity,
          connectedAt: _clock(),
        ),
      );
    } catch (error) {
      await localServer?.close();
      await bound4?.dispose();
      await bound6?.dispose();
      if (_disposed || generation != _generation) return;
      final session = _session;
      _session = null;
      await session?.dispose();

      final msg = error.toString().replaceFirst('Exception: ', '');
      _scheduleReconnectIfNeeded(
        config: config,
        identity: identity,
        generation: generation,
        reason: 'connect_failed',
        lastError: msg,
      );
    }
  }

  Future<void> _handleSessionBroken({
    required AuthConfig config,
    required String identity,
    required int generation,
    required String reason,
    required bool scheduleReconnect,
  }) async {
    if (_disposed || generation != _generation) return;
    final session = _session;
    _session = null;
    await session?.dispose();
    if (_disposed || generation != _generation) return;

    if (scheduleReconnect && _autoReconnectEnabled) {
      _scheduleReconnectIfNeeded(
        config: config,
        identity: identity,
        generation: generation,
        reason: reason,
      );
    } else {
      _updateSnapshot(
        P2pTunnelSnapshot.disconnected(
          configIdentity: identity,
          lastDisconnectedReason: reason,
        ),
      );
    }
  }

  void _scheduleReconnectIfNeeded({
    required AuthConfig config,
    required String identity,
    required int generation,
    required String reason,
    String? lastError,
  }) {
    if (_disposed || generation != _generation || !_autoReconnectEnabled) {
      _updateSnapshot(
        P2pTunnelSnapshot.disconnected(
          configIdentity: identity,
          lastError: lastError,
          lastDisconnectedReason: reason,
        ),
      );
      return;
    }

    if (_reconnectAttempt >= maxAutoReconnectAttempts) {
      _reconnectTimer?.cancel();
      _reconnectTimer = null;
      _autoReconnectEnabled = false;
      final until = _clock().toUtc().add(exhaustedCooldownDuration);
      // 先同步落盘冷却记录避免进程即刻退出丢失，再异步补充网络指纹。
      _recordExhaustedCooldown(identity, until, '');
      unawaited(
        _readNetworkKey().then((netKey) {
          if (_disposed || netKey.isEmpty) return;
          final current = _cooldownRecords[identity];
          if (current == null ||
              current.untilMs != until.toUtc().millisecondsSinceEpoch) {
            return;
          }
          _recordExhaustedCooldown(identity, until, netKey);
        }),
      );
      _updateSnapshot(
        P2pTunnelSnapshot.disconnected(
          configIdentity: identity,
          lastError: lastError,
          lastDisconnectedReason: 'exhausted',
          exhausted: true,
          cooldownUntil: until,
        ),
      );
      return;
    }

    final delayIndex = min(_reconnectAttempt, reconnectDelays.length - 1);
    final delay = reconnectDelays[delayIndex];
    _reconnectAttempt += 1;

    _updateSnapshot(
      P2pTunnelSnapshot(
        state: P2pTunnelState.reconnecting,
        configIdentity: identity,
        lastError: lastError,
        lastDisconnectedReason: reason,
        exhausted: false,
      ),
    );

    _reconnectTimer?.cancel();
    _reconnectTimer = Timer(delay, () {
      _reconnectTimer = null;
      if (_disposed || generation != _generation || !_autoReconnectEnabled) {
        return;
      }
      if (_connectInFlight != null) return;
      final future = _startAndConnect(config, identity, generation);
      _connectInFlight = future;
      unawaited(
        future.whenComplete(() {
          if (identical(_connectInFlight, future)) {
            _connectInFlight = null;
          }
        }),
      );
    });
  }
}
