part of '../p2p_probe_service.dart';

// 定时器与套接字归同一次探测所有，统一在 finally 回收。
extension _P2pProbeRunner on P2pProbeService {
  Future<P2pProbeResult> _runProbe(
    AuthConfig config, {
    String? stunHost,
    int stunPort = kP2pDefaultStunPort,
    List<P2pStunServer>? stunServers,
    int? timeoutMsOverride,
  }) async {
    final resolvedServers = resolveStunServers(
      config,
      overrideStunHost: stunHost,
      overrideStunPort: stunPort,
      stunServersOverride: stunServers,
    );
    final primaryStun = resolvedServers.first;
    P2pBoundUdpSocket? bound4;
    P2pBoundUdpSocket? bound6;
    Timer? punchTimer;
    Timer? sampleTimer;
    Timer? deadlineTimer;

    try {
      final udp4 = await _socketBinder(InternetAddress.anyIPv4, 0);
      bound4 = P2pBoundUdpSocket(udp4);
      try {
        final udp6 = await _socketBinder(InternetAddress.anyIPv6, 0);
        bound6 = P2pBoundUdpSocket(udp6);
      } catch (_) {
        bound6 = null;
      }

      // 1. 同一套 UDP socket 并发探测多台 STUN，同时收集本机 host 候选。
      final gathered = await gatherCandidatesOnSockets(
        bound4: bound4,
        bound6: bound6,
        servers: resolvedServers,
      );
      final clientStunOk = gathered.clientStunOk;
      final clientNatType = gathered.clientNatType;
      final clientCandidates = gathered.clientCandidates;

      // 2. 通过既有控制面通道发起信令协商并测量控制面 RTT。
      final relayWatch = Stopwatch()..start();
      final Map<String, dynamic> response;
      try {
        response = await gatewayApi.probeP2p(config, <String, dynamic>{
          'stunHost': primaryStun.host,
          'stunPort': primaryStun.port,
          'stunServers': resolvedServers.map((s) => s.toJson()).toList(),
          'clientCandidates': clientCandidates.map((c) => c.toJson()).toList(),
          'timeoutMs': timeoutMsOverride ?? kP2pDefaultWindowMs,
        });
      } on GatewayApiException catch (error) {
        relayWatch.stop();
        final isBusy =
            error.statusCode == 429 || error.code == 'p2p_probe_busy';
        return P2pProbeResult(
          success: false,
          hitPath: P2pHitPath.unknown,
          relayRttMs: relayWatch.elapsedMilliseconds,
          failureReason: isBusy
              ? P2pFailureReason.busy
              : P2pFailureReason.signalFailed,
          errorMessage: error.message,
          stunHost: primaryStun.host,
          stunPort: primaryStun.port,
          clientStunOk: clientStunOk,
          clientNatType: clientNatType,
          clientCandidateCount: clientCandidates.length,
          testedAt: DateTime.now(),
        );
      } catch (error) {
        relayWatch.stop();
        return P2pProbeResult(
          success: false,
          hitPath: P2pHitPath.unknown,
          relayRttMs: relayWatch.elapsedMilliseconds,
          failureReason: P2pFailureReason.signalFailed,
          errorMessage: error.toString().replaceFirst('Exception: ', ''),
          stunHost: primaryStun.host,
          stunPort: primaryStun.port,
          clientStunOk: clientStunOk,
          clientNatType: clientNatType,
          clientCandidateCount: clientCandidates.length,
          testedAt: DateTime.now(),
        );
      }
      relayWatch.stop();
      final relayRttMs = relayWatch.elapsedMilliseconds;

      final probeId = response['probeId']?.toString() ?? '';
      final hmacKeyHex = response['hmacKey']?.toString() ?? '';
      if (!_hex32Pattern.hasMatch(probeId) ||
          !_hex64Pattern.hasMatch(hmacKeyHex)) {
        return P2pProbeResult(
          success: false,
          hitPath: P2pHitPath.unknown,
          relayRttMs: relayRttMs,
          failureReason: P2pFailureReason.signalFailed,
          errorMessage: '网关返回的 P2P 探测参数格式无效。',
          stunHost: primaryStun.host,
          stunPort: primaryStun.port,
          clientStunOk: clientStunOk,
          clientNatType: clientNatType,
          clientCandidateCount: clientCandidates.length,
          testedAt: DateTime.now(),
        );
      }

      final hmacKeyBytes = _decodeHex(hmacKeyHex);
      final gatewayStunOk = response['stunOk'] == true;
      final gatewayNatType = P2pNatType.fromWire(
        response['natType']?.toString(),
      );
      final effectiveStunHost =
          response['stunHost']?.toString().trim().isNotEmpty == true
          ? response['stunHost'].toString().trim()
          : primaryStun.host;
      final effectiveStunPort = response['stunPort'] is int
          ? response['stunPort'] as int
          : primaryStun.port;
      final punchWindowMs =
          (response['punchWindowMs'] is int
                  ? response['punchWindowMs'] as int
                  : kP2pDefaultWindowMs)
              .clamp(1500, 5000);
      final rawGatewayCandidates = response['gatewayCandidates'];
      final gatewayCandidates = rawGatewayCandidates is List
          ? rawGatewayCandidates
                .map(P2pProbeCandidate.fromJson)
                .whereType<P2pProbeCandidate>()
                .toList()
          : <P2pProbeCandidate>[];

      P2pProbeResult buildResult({
        required bool success,
        required P2pHitPath hitPath,
        int? directRttMs,
        P2pFailureReason? failureReason,
      }) => P2pProbeResult(
        success: success,
        hitPath: hitPath,
        directRttMs: directRttMs,
        relayRttMs: relayRttMs,
        failureReason: failureReason,
        stunHost: effectiveStunHost,
        stunPort: effectiveStunPort,
        clientStunOk: clientStunOk,
        gatewayStunOk: gatewayStunOk,
        clientNatType: clientNatType,
        gatewayNatType: gatewayNatType,
        clientCandidateCount: clientCandidates.length,
        gatewayCandidateCount: gatewayCandidates.length,
        testedAt: DateTime.now(),
      );

      if (gatewayCandidates.isEmpty) {
        return buildResult(
          success: false,
          hitPath: P2pHitPath.unknown,
          failureReason: !clientStunOk
              ? P2pFailureReason.stunBlocked
              : !gatewayStunOk
              ? P2pFailureReason.gatewayStunFailed
              : P2pFailureReason.punchTimeout,
        );
      }

      // 3. 用同一个 socket 向 Gateway 候选持续发 HMAC 签名 ping 并采集最多 4 次 RTT。
      final completer = Completer<P2pProbeResult>();
      final rttSamples = <int>[];
      final sentAtBySeq = <int, int>{};
      var seq = 0;
      P2pHitPath? hitPath;
      InternetAddress? winningAddress;
      int? winningPort;

      void finish(P2pProbeResult result) {
        if (completer.isCompleted) return;
        punchTimer?.cancel();
        sampleTimer?.cancel();
        deadlineTimer?.cancel();
        completer.complete(result);
      }

      void sendPingToCandidate(
        P2pProbeCandidate candidate,
        RawDatagramSocket sock,
      ) {
        final targetAddr = InternetAddress.tryParse(candidate.ip);
        if (targetAddr == null) return;
        seq += 1;
        final nowMs = DateTime.now().millisecondsSinceEpoch;
        sentAtBySeq[seq] = nowMs;
        final packet = buildSignedP2pPacket(
          hmacKeyBytes: hmacKeyBytes,
          type: 'ping',
          probeId: probeId,
          seq: seq,
          ts: nowMs,
        );
        try {
          sock.send(packet, targetAddr, candidate.port);
        } catch (_) {
          // 单个候选不可达时继续尝试其他候选
        }
      }

      void sendBurst() {
        for (final candidate in gatewayCandidates) {
          final targetSock = candidate.family == P2pCandidateFamily.ipv4
              ? bound4?.socket
              : bound6?.socket;
          if (targetSock == null) continue;
          sendPingToCandidate(candidate, targetSock);
        }
      }

      void sendSingleWinnerPing() {
        final addr = winningAddress;
        final port = winningPort;
        if (addr == null || port == null) return;
        final sock = addr.type == InternetAddressType.IPv4
            ? bound4?.socket
            : bound6?.socket;
        if (sock == null) return;
        seq += 1;
        final nowMs = DateTime.now().millisecondsSinceEpoch;
        sentAtBySeq[seq] = nowMs;
        final packet = buildSignedP2pPacket(
          hmacKeyBytes: hmacKeyBytes,
          type: 'ping',
          probeId: probeId,
          seq: seq,
          ts: nowMs,
        );
        try {
          sock.send(packet, addr, port);
        } catch (_) {}
      }

      void onDatagram(RawDatagramSocket sock, Datagram datagram) {
        if (completer.isCompleted) return;
        final parsed = verifySignedP2pPacket(
          datagram.data,
          expectedProbeId: probeId,
          hmacKeyBytes: hmacKeyBytes,
        );
        if (parsed == null) return;

        if (parsed.t == 'ping') {
          // 双向保底：收到 Gateway 合法 ping 立即回 pong；若尚未锁定对端，同步向该源地址反发一次 ping，
          // 确保端口受限/异端口映射场景下本端也能收到对方的 pong 完成 RTT 采样。
          final pong = buildSignedP2pPacket(
            hmacKeyBytes: hmacKeyBytes,
            type: 'pong',
            probeId: probeId,
            seq: parsed.seq,
            ts: parsed.ts,
          );
          try {
            sock.send(pong, datagram.address, datagram.port);
          } catch (_) {}
          if (winningAddress == null) {
            seq += 1;
            final nowMs = DateTime.now().millisecondsSinceEpoch;
            sentAtBySeq[seq] = nowMs;
            final reversePing = buildSignedP2pPacket(
              hmacKeyBytes: hmacKeyBytes,
              type: 'ping',
              probeId: probeId,
              seq: seq,
              ts: nowMs,
            );
            try {
              sock.send(reversePing, datagram.address, datagram.port);
            } catch (_) {}
          }
          return;
        }

        final nowMs = DateTime.now().millisecondsSinceEpoch;
        final originTs = sentAtBySeq[parsed.seq] ?? parsed.ts;
        final rtt = max(0, nowMs - originTs);
        rttSamples.add(rtt);

        if (winningAddress == null) {
          winningAddress = datagram.address;
          winningPort = datagram.port;
          hitPath = _classifyHitPath(
            datagram.address,
            datagram.port,
            gatewayCandidates,
          );
          punchTimer?.cancel();
          var remainingExtra = kP2pExtraSamples;
          sendSingleWinnerPing();
          remainingExtra -= 1;
          sampleTimer = Timer.periodic(
            const Duration(milliseconds: kP2pSampleIntervalMs),
            (timer) {
              if (completer.isCompleted ||
                  rttSamples.length >= 1 + kP2pExtraSamples ||
                  remainingExtra <= 0) {
                timer.cancel();
                finish(
                  buildResult(
                    success: true,
                    hitPath: hitPath ?? P2pHitPath.unknown,
                    directRttMs: computeMedianInt(rttSamples),
                  ),
                );
                return;
              }
              sendSingleWinnerPing();
              remainingExtra -= 1;
            },
          );
        }

        if (rttSamples.length >= 1 + kP2pExtraSamples) {
          finish(
            buildResult(
              success: true,
              hitPath: hitPath ?? P2pHitPath.unknown,
              directRttMs: computeMedianInt(rttSamples),
            ),
          );
        }
      }

      bound4.onDatagram = (datagram) => onDatagram(bound4!.socket, datagram);
      bound6?.onDatagram = (datagram) => onDatagram(bound6!.socket, datagram);

      sendBurst();
      punchTimer = Timer.periodic(
        const Duration(milliseconds: kP2pPunchIntervalMs),
        (_) => sendBurst(),
      );

      deadlineTimer = Timer(Duration(milliseconds: punchWindowMs), () {
        if (rttSamples.isNotEmpty) {
          finish(
            buildResult(
              success: true,
              hitPath: hitPath ?? P2pHitPath.unknown,
              directRttMs: computeMedianInt(rttSamples),
            ),
          );
          return;
        }
        final reason = !clientStunOk
            ? P2pFailureReason.stunBlocked
            : !gatewayStunOk
            ? P2pFailureReason.gatewayStunFailed
            : P2pFailureReason.punchTimeout;
        finish(
          buildResult(
            success: false,
            hitPath: P2pHitPath.unknown,
            failureReason: reason,
          ),
        );
      });

      return await completer.future;
    } catch (error) {
      return P2pProbeResult(
        success: false,
        hitPath: P2pHitPath.unknown,
        failureReason: P2pFailureReason.stunBlocked,
        errorMessage: error.toString().replaceFirst('Exception: ', ''),
        stunHost: primaryStun.host,
        stunPort: primaryStun.port,
        testedAt: DateTime.now(),
      );
    } finally {
      punchTimer?.cancel();
      sampleTimer?.cancel();
      deadlineTimer?.cancel();
      await bound4?.dispose();
      await bound6?.dispose();
    }
  }

  P2pHitPath _classifyHitPath(
    InternetAddress sourceAddr,
    int sourcePort,
    List<P2pProbeCandidate> gatewayCandidates,
  ) {
    if (sourceAddr.type == InternetAddressType.IPv6) {
      return _isPrivateAddress(sourceAddr.address)
          ? P2pHitPath.lanDirect
          : P2pHitPath.ipv6Direct;
    }
    final cleanIp = sourceAddr.address.split('%').first.trim();
    final matchedHost = gatewayCandidates.any(
      (c) =>
          c.type == P2pCandidateType.host &&
          c.ip == cleanIp &&
          c.port == sourcePort,
    );
    if (matchedHost || _isPrivateAddress(cleanIp)) {
      return P2pHitPath.lanDirect;
    }
    return P2pHitPath.ipv4HolePunch;
  }
}
