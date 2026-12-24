import dgram from "node:dgram";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import {
  bindDgramZero,
  closeDgramSafely,
  DEFAULT_P2P_STUN_SERVERS,
  gatherDesktopP2pCandidates,
  isPublicIpv6Address,
} from "./p2p-stun.js";
import {
  decodeTunnelFrame,
  deriveTunnelSessionKeys,
  deriveX25519SharedSecret,
  encodeTunnelFrame,
  generateX25519KeyPair,
  nowTsMs32,
  openTunnelPacket,
  P2P_TUNNEL_FLAG_C2G,
  P2P_TUNNEL_FLAG_G2C,
  P2P_TUNNEL_MAX_STREAM_DATA_BYTES,
  P2pGoawayReason,
  P2pStreamRstReason,
  P2pTunnelFrameType,
  parseTunnelPacketHeader,
  parseX25519PublicKeyB64,
  popcount32,
  ReplayWindow256,
  rttFromEchoTsMs32,
  sealTunnelPacket,
} from "./p2p-tunnel-protocol.js";
import { RelayE2eeClient } from "./relay-e2ee-client.js";

export const DESKTOP_P2P_RECONNECT_DELAYS_MS = Object.freeze([3000, 10000, 30000, 60000]);
export const DESKTOP_P2P_MAX_STREAMS = 64;
export const DESKTOP_P2P_RECV_WINDOW_MAX_BYTES = 64 * P2P_TUNNEL_MAX_STREAM_DATA_BYTES; // 72,960 B
export const DESKTOP_P2P_RECV_OOO_MAX_FRAMES = 64;
export const DESKTOP_P2P_INITIAL_RTO_MS = 250;
export const DESKTOP_P2P_MIN_RTO_MS = 80;
export const DESKTOP_P2P_MAX_RTO_MS = 2000;
export const DESKTOP_P2P_MAX_RETRANSMITS = 8;

const ARQ_TICK_MS = 25;
const DELAYED_ACK_MS = 10;
const DELAYED_ACK_PACKETS = 2;
const ZERO_WINDOW_PROBE_INTERVAL_MS = 500;
const CLOSED_STREAM_HISTORY_LIMIT = 512;

function defaultControlJsonFetch(urlStr, { method, headers, body, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(urlStr);
    const transport = parsed.protocol === "https:" ? https : http;
    const req = transport.request(
      parsed,
      {
        method,
        headers,
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let json;
          try {
            json = text ? JSON.parse(text) : undefined;
          } catch {
            json = undefined;
          }
          resolve({ status: res.statusCode ?? 0, json });
        });
      },
    );
    req.on("timeout", () => {
      req.destroy(new Error("control_request_timeout"));
    });
    req.on("error", reject);
    if (body !== undefined) {
      req.write(body);
    }
    req.end();
  });
}

export class P2pTunnelClient {
  #gatewayId;
  #relayOrigin;
  #onStateChange;
  #stunServers;
  #stunTimeoutMs;
  #stunGraceMs;
  #offerTimeoutMs;
  #punchIntervalMs;
  #keepaliveIntervalMs;
  #maxMissedPongs;
  #fastProbeTimeoutMs;
  #reconnectDelaysMs;
  #initialRtoMs;
  #minRtoMs;
  #maxRtoMs;
  #maxRetransmits;
  #networkInterfacesFn;
  #dnsOptions;
  #relayE2eeClient;
  #controlFetch;

  #authToken = "";
  #disposed = false;
  #generation = 0;
  #reconnectAttempt = 0;
  #state = "disconnected";
  #peerFamily = null;
  #rttMs = null;
  #lastError = null;
  #lastSessionId = "";

  #connectInFlight = null;
  #fastProbeInFlight = null;
  #reconnectTimer = null;

  // 当前活动会话状态
  #session = null;

  constructor(options) {
    this.#gatewayId = options.gatewayId;
    this.#relayOrigin = String(options.relayOrigin).replace(/\/+$/, "");
    this.#onStateChange = options.onStateChange ?? (() => {});
    this.#stunServers = options.stunServers ?? DEFAULT_P2P_STUN_SERVERS;
    this.#stunTimeoutMs = options.stunTimeoutMs ?? 1200;
    this.#stunGraceMs = options.stunGraceMs ?? 250;
    this.#offerTimeoutMs = options.offerTimeoutMs ?? 6000;
    this.#punchIntervalMs = options.punchIntervalMs ?? 200;
    this.#keepaliveIntervalMs = options.keepaliveIntervalMs ?? 15_000;
    this.#maxMissedPongs = options.maxMissedPongs ?? 3;
    this.#fastProbeTimeoutMs = options.fastProbeTimeoutMs ?? 1500;
    this.#reconnectDelaysMs = options.reconnectDelaysMs ?? DESKTOP_P2P_RECONNECT_DELAYS_MS;
    this.#initialRtoMs = options.initialRtoMs ?? DESKTOP_P2P_INITIAL_RTO_MS;
    this.#minRtoMs = options.minRtoMs ?? DESKTOP_P2P_MIN_RTO_MS;
    this.#maxRtoMs = options.maxRtoMs ?? DESKTOP_P2P_MAX_RTO_MS;
    this.#maxRetransmits = options.maxRetransmits ?? DESKTOP_P2P_MAX_RETRANSMITS;
    this.#networkInterfacesFn = options.networkInterfacesFn;
    this.#dnsOptions = options.dnsOptions;
    const rawControlFetch = options.controlFetch ?? defaultControlJsonFetch;
    this.#relayE2eeClient = options.relayE2eeClient ?? new RelayE2eeClient({
      gatewayId: this.#gatewayId,
      relayOrigin: this.#relayOrigin,
      jsonFetchFn: rawControlFetch,
    });
    this.#controlFetch = (url, reqOpts) => this.#relayE2eeClient.fetchJson(url, reqOpts);
  }

  get tunnelPort() {
    return this.#state === "connected" ? (this.#session?.localPort ?? null) : null;
  }

  getSnapshot() {
    return {
      gatewayId: this.#gatewayId,
      state: this.#state,
      peerFamily: this.#peerFamily,
      rttMs: this.#rttMs,
      activeStreams: this.#session ? this.#session.streams.size : 0,
      hasAuthToken: this.#authToken.length > 0,
      lastError: this.#lastError,
    };
  }

  setAuthToken(token) {
    if (this.#disposed) return;
    const normalized = String(token ?? "").trim();
    if (!normalized) return;
    const changed = normalized !== this.#authToken;
    this.#authToken = normalized;
    if (changed || this.#state === "disconnected") {
      this.#emitState();
      if (this.#state === "disconnected" && !this.#connectInFlight) {
        this.#reconnectAttempt = 0;
        void this.ensureConnected();
      }
    }
  }

  clearAuthToken() {
    this.#authToken = "";
    this.#generation += 1;
    this.#clearReconnectTimer();
    void this.#teardownSession("auth_cleared", { notifyServer: true });
    this.#updateState({
      state: "disconnected",
      peerFamily: null,
      rttMs: null,
      lastError: null,
    });
  }

  async ensureConnected() {
    if (this.#disposed || !this.#authToken) return;
    if (this.#state === "connected" && this.#session) return;
    if (this.#connectInFlight) {
      return this.#connectInFlight;
    }
    const gen = this.#generation;
    this.#connectInFlight = this.#connectLoopStep(gen).finally(() => {
      this.#connectInFlight = null;
    });
    return this.#connectInFlight;
  }

  async reconnectNow() {
    if (this.#disposed || !this.#authToken) return;
    this.#generation += 1;
    this.#reconnectAttempt = 0;
    this.#clearReconnectTimer();
    await this.#teardownSession("manual_retry", { notifyServer: false });
    this.#updateState({
      state: "connecting",
      peerFamily: null,
      rttMs: null,
      lastError: null,
    });
    return this.ensureConnected();
  }

  async fastProbe() {
    if (this.#disposed || this.#state !== "connected" || !this.#session) {
      return false;
    }
    if (this.#fastProbeInFlight) {
      return this.#fastProbeInFlight;
    }
    const sess = this.#session;
    const probePromise = new Promise((resolve) => {
      const waiter = {
        resolve: (ok) => {
          clearTimeout(timer);
          sess.fastProbeWaiters.delete(waiter);
          resolve(ok);
        },
      };
      const timer = setTimeout(() => {
        waiter.resolve(false);
      }, this.#fastProbeTimeoutMs);
      timer.unref?.();
      sess.fastProbeWaiters.add(waiter);
      this.#sendSessionFrame(sess, {
        type: P2pTunnelFrameType.PING,
        tsMs: nowTsMs32(),
      });
    }).then(async (ok) => {
      if (!ok && this.#session === sess && !this.#disposed) {
        await this.#handleSessionLost(sess, "fast_probe_timeout");
      }
      return ok;
    });

    this.#fastProbeInFlight = probePromise.finally(() => {
      this.#fastProbeInFlight = null;
    });
    return this.#fastProbeInFlight;
  }

  async close(reason = "client_close") {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#generation += 1;
    this.#clearReconnectTimer();
    await this.#teardownSession(reason, { notifyServer: true });
    this.#authToken = "";
    this.#updateState({
      state: "disconnected",
      peerFamily: null,
      rttMs: null,
      lastError: reason,
    });
  }

  async #connectLoopStep(generation) {
    if (this.#disposed || generation !== this.#generation || !this.#authToken) {
      return;
    }

    this.#updateState({
      state: this.#reconnectAttempt > 0 ? "reconnecting" : "connecting",
      lastError: null,
    });

    let udp4;
    let udp6;
    let localServer;
    try {
      udp4 = dgram.createSocket("udp4");
      await bindDgramZero(udp4, "0.0.0.0");

      const candidateUdp6 = dgram.createSocket({ type: "udp6", ipv6Only: true });
      try {
        await bindDgramZero(candidateUdp6, "::");
        udp6 = candidateUdp6;
      } catch {
        closeDgramSafely(candidateUdp6);
      }

      if (this.#disposed || generation !== this.#generation) {
        closeDgramSafely(udp4);
        closeDgramSafely(udp6);
        return;
      }

      const gathered = await gatherDesktopP2pCandidates({
        udp4,
        udp6,
        servers: this.#stunServers,
        stunTimeoutMs: this.#stunTimeoutMs,
        stunGraceMs: this.#stunGraceMs,
        networkInterfacesFn: this.#networkInterfacesFn,
        dnsOptions: this.#dnsOptions,
      });

      if (this.#disposed || generation !== this.#generation) {
        closeDgramSafely(udp4);
        closeDgramSafely(udp6);
        return;
      }

      const keyPair = generateX25519KeyPair();
      const replaceSessionId = this.#lastSessionId || undefined;
      const offerPayload = JSON.stringify({
        clientPublicKeyB64: keyPair.publicKeyB64,
        stunServers: this.#stunServers,
        clientCandidates: gathered.clientCandidates,
        timeoutMs: this.#offerTimeoutMs,
        ...(replaceSessionId ? { replaceSessionId } : {}),
      });

      const offerResp = await this.#controlFetch(`${this.#relayOrigin}/p2p/tunnel/offer`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${this.#authToken}`,
        },
        body: offerPayload,
        timeoutMs: Math.max(8000, this.#offerTimeoutMs + 2000),
      });

      if (offerResp.status === 401 || offerResp.status === 403) {
        closeDgramSafely(udp4);
        closeDgramSafely(udp6);
        this.#updateState({
          state: "disconnected",
          peerFamily: null,
          rttMs: null,
          lastError: `offer_http_${offerResp.status}`,
        });
        return;
      }
      if (offerResp.status < 200 || offerResp.status >= 300 || !offerResp.json) {
        throw new Error(offerResp.json?.error || `offer_http_${offerResp.status}`);
      }

      const body = offerResp.json;
      const sessionId = String(body.sessionId ?? "").trim();
      if (!/^[0-9a-f]{16}$/.test(sessionId)) {
        throw new Error("invalid_session_id");
      }
      const gatewayPubRaw = parseX25519PublicKeyB64(body.gatewayPublicKeyB64);
      const sharedSecret = deriveX25519SharedSecret(keyPair.privateKey, gatewayPubRaw);
      const keys = deriveTunnelSessionKeys(sharedSecret, sessionId);
      const gatewayCandidates = Array.isArray(body.gatewayCandidates) ? body.gatewayCandidates : [];
      if (gatewayCandidates.length === 0) {
        throw new Error("empty_gateway_candidates");
      }

      // 优先排序：公网 IPv6 host > IPv6 srflx > IPv4 srflx > IPv4 host
      const sortedCandidates = [...gatewayCandidates].sort((a, b) => {
        const rank = (c) => {
          if (c.family === "ipv6" && c.type === "host" && isPublicIpv6Address(c.ip)) return 0;
          if (c.family === "ipv6") return 1;
          if (c.type === "srflx") return 2;
          return 3;
        };
        return rank(a) - rank(b);
      });

      localServer = net.createServer((tcpSocket) => {
        this.#handleLocalTcpConnection(sess, tcpSocket);
      });
      await new Promise((resolve, reject) => {
        localServer.once("error", reject);
        localServer.listen(0, "127.0.0.1", () => {
          localServer.off("error", reject);
          resolve();
        });
      });

      const localPort = localServer.address().port;
      const sess = {
        generation,
        sessionId,
        sessionIdBuf: Buffer.from(sessionId, "hex"),
        keys,
        udp4,
        udp6,
        activeSocket: null,
        peerFamily: null,
        peerIp: null,
        peerPort: null,
        localServer,
        localPort,
        nextPacketSeq: 1n,
        replayWindow: new ReplayWindow256(),
        streams: new Map(),
        recentlyClosedStreams: new Set(),
        nextStreamId: 1,
        rtoMs: this.#initialRtoMs,
        srttMs: undefined,
        rttvarMs: undefined,
        unansweredPongs: 0,
        fastProbeWaiters: new Set(),
        controlRetransmitTimers: new Set(),
        punchTimer: null,
        punchTimeoutTimer: null,
        keepaliveTimer: null,
        arqTimer: null,
        closed: false,
      };

      if (this.#disposed || generation !== this.#generation) {
        await this.#disposeSessionObject(sess, { notifyServer: true });
        return;
      }

      this.#lastSessionId = sessionId;
      this.#session = sess;
      this.#wireSessionUdp(sess);

      const connected = await this.#runPunchHandshake(sess, sortedCandidates);
      if (!connected || this.#disposed || generation !== this.#generation || sess.closed) {
        if (this.#session === sess) {
          await this.#teardownSession("punch_failed", { notifyServer: true });
          this.#scheduleReconnect("punch_failed");
        }
        return;
      }

      this.#reconnectAttempt = 0;
      this.#startKeepaliveTimer(sess);
      this.#updateState({
        state: "connected",
        peerFamily: sess.peerFamily,
        rttMs: this.#rttMs,
        lastError: null,
      });
    } catch (err) {
      closeDgramSafely(udp4);
      closeDgramSafely(udp6);
      if (localServer) {
        try {
          localServer.close();
        } catch {}
      }
      if (!this.#disposed && generation === this.#generation) {
        this.#scheduleReconnect(err instanceof Error ? err.message : "connect_failed");
      }
    }
  }

  #wireSessionUdp(sess) {
    const attach = (socket, family) => {
      if (!socket) return;
      socket.on("message", (msg, rinfo) => {
        this.#handleUdpMessage(sess, socket, family, msg, rinfo);
      });
      socket.on("error", () => {});
    };
    attach(sess.udp4, "ipv4");
    attach(sess.udp6, "ipv6");
  }

  #runPunchHandshake(sess, candidates) {
    return new Promise((resolve) => {
      let settled = false;
      const done = (ok) => {
        if (settled) return;
        settled = true;
        if (sess.punchTimer) {
          clearInterval(sess.punchTimer);
          sess.punchTimer = null;
        }
        if (sess.punchTimeoutTimer) {
          clearTimeout(sess.punchTimeoutTimer);
          sess.punchTimeoutTimer = null;
        }
        sess.onPunchConfirmed = null;
        resolve(ok);
      };
      sess.onPunchConfirmed = () => done(true);

      const sendBurst = () => {
        if (sess.closed || settled) return;
        const tsMs = nowTsMs32();
        for (const c of candidates) {
          const sock = c.family === "ipv4" ? sess.udp4 : sess.udp6;
          if (!sock) continue;
          this.#sendPacketOnSocket(sock, c.ip, c.port, sess, {
            type: P2pTunnelFrameType.HELLO,
            tsMs,
          });
        }
      };

      sendBurst();
      sess.punchTimer = setInterval(sendBurst, this.#punchIntervalMs);
      sess.punchTimer.unref?.();

      sess.punchTimeoutTimer = setTimeout(() => {
        done(false);
      }, this.#offerTimeoutMs);
      sess.punchTimeoutTimer.unref?.();
    });
  }

  #handleUdpMessage(sess, socket, family, raw, rinfo) {
    if (sess.closed || this.#disposed) return;
    const parsed = parseTunnelPacketHeader(raw);
    if (!parsed) return;
    if (parsed.flags !== P2P_TUNNEL_FLAG_G2C || parsed.sessionIdHex !== sess.sessionId) {
      return;
    }
    if (!sess.replayWindow.check(parsed.packetSeq)) {
      return;
    }
    const plaintext = openTunnelPacket({
      key: sess.keys.g2cKey,
      ivSalt: sess.keys.g2cIvSalt,
      parsed,
    });
    if (!plaintext) return;
    sess.replayWindow.commit(parsed.packetSeq);

    const frame = decodeTunnelFrame(plaintext);
    if (!frame) return;

    if (!sess.activeSocket) {
      if (frame.type === P2pTunnelFrameType.HELLO) {
        // 先回 HELLO_ACK 再补发 PING 防半开；锁定首选族并确认连通。
        this.#lockSessionPath(sess, socket, family, rinfo.address, rinfo.port);
        this.#sendSessionFrame(sess, {
          type: P2pTunnelFrameType.HELLO_ACK,
          echoTsMs: frame.tsMs,
        });
        this.#sendSessionFrame(sess, {
          type: P2pTunnelFrameType.PING,
          tsMs: nowTsMs32(),
        });
        sess.onPunchConfirmed?.();
        return;
      }
      if (frame.type === P2pTunnelFrameType.HELLO_ACK) {
        this.#lockSessionPath(sess, socket, family, rinfo.address, rinfo.port);
        const sample = rttFromEchoTsMs32(frame.echoTsMs);
        if (sample !== undefined) {
          this.#updateRttSample(sess, sample);
        }
        this.#sendSessionFrame(sess, {
          type: P2pTunnelFrameType.PING,
          tsMs: nowTsMs32(),
        });
        sess.onPunchConfirmed?.();
        return;
      }
      this.#lockSessionPath(sess, socket, family, rinfo.address, rinfo.port);
      sess.onPunchConfirmed?.();
    } else if (socket === sess.activeSocket) {
      if (rinfo.address !== sess.peerIp || rinfo.port !== sess.peerPort) {
        sess.peerIp = rinfo.address;
        sess.peerPort = rinfo.port;
      }
    } else {
      return;
    }

    this.#dispatchFrame(sess, frame);
  }

  #lockSessionPath(sess, socket, family, address, port) {
    sess.activeSocket = socket;
    sess.peerFamily = family;
    sess.peerIp = address;
    sess.peerPort = port;
    if (socket === sess.udp4 && sess.udp6) {
      closeDgramSafely(sess.udp6);
      sess.udp6 = null;
    } else if (socket === sess.udp6 && sess.udp4) {
      closeDgramSafely(sess.udp4);
      sess.udp4 = null;
    }
  }

  #dispatchFrame(sess, frame) {
    switch (frame.type) {
      case P2pTunnelFrameType.HELLO:
        this.#sendSessionFrame(sess, {
          type: P2pTunnelFrameType.HELLO_ACK,
          echoTsMs: frame.tsMs,
        });
        return;
      case P2pTunnelFrameType.HELLO_ACK: {
        const sample = rttFromEchoTsMs32(frame.echoTsMs);
        if (sample !== undefined) {
          this.#updateRttSample(sess, sample);
        }
        return;
      }
      case P2pTunnelFrameType.PING:
        this.#sendSessionFrame(sess, {
          type: P2pTunnelFrameType.PONG,
          echoTsMs: frame.tsMs,
        });
        return;
      case P2pTunnelFrameType.PONG: {
        sess.unansweredPongs = 0;
        const sample = rttFromEchoTsMs32(frame.echoTsMs);
        if (sample !== undefined) {
          this.#updateRttSample(sess, sample);
        }
        for (const waiter of [...sess.fastProbeWaiters]) {
          waiter.resolve(true);
        }
        return;
      }
      case P2pTunnelFrameType.STREAM_DATA:
        this.#handleStreamData(sess, frame.streamId, frame.streamSeq, frame.data);
        return;
      case P2pTunnelFrameType.STREAM_FIN:
        this.#handleStreamFin(sess, frame.streamId, frame.streamSeq);
        return;
      case P2pTunnelFrameType.STREAM_RST:
        this.#cleanupStream(sess, frame.streamId);
        return;
      case P2pTunnelFrameType.STREAM_ACK:
        this.#handleStreamAck(
          sess,
          frame.streamId,
          frame.ackSeq,
          frame.sackMask,
          frame.recvWindowBytes,
        );
        return;
      case P2pTunnelFrameType.GOAWAY:
        void this.#handleSessionLost(sess, `gateway_goaway_${frame.reasonCode}`);
        return;
    }
  }

  #handleLocalTcpConnection(sess, tcpSocket) {
    if (sess.closed || this.#session !== sess || !sess.activeSocket) {
      tcpSocket.destroy();
      return;
    }
    if (sess.streams.size >= DESKTOP_P2P_MAX_STREAMS) {
      tcpSocket.destroy();
      return;
    }

    const streamId = sess.nextStreamId;
    sess.nextStreamId += 1;
    const now = Date.now();

    const stream = {
      streamId,
      tcpSocket,
      closed: false,
      recvNextSeq: 1,
      recvOoo: new Map(),
      recvOooBytes: 0,
      remoteFinSeq: undefined,
      remoteFinDelivered: false,
      inOrderSinceAck: 0,
      delayedAckTimer: null,
      lastAdvertisedZeroWindow: false,
      sendNextSeq: 1,
      sendUnacked: new Map(),
      sendInFlightBytes: 0,
      pendingChunks: [],
      pendingBytes: 0,
      pendingFin: false,
      localFinQueued: false,
      tcpPaused: false,
      remoteRecvWindowBytes: DESKTOP_P2P_RECV_WINDOW_MAX_BYTES,
      lastZeroWindowProbeAt: 0,
    };

    // seq=0 对应 STREAM_OPEN，由 ARQ 可靠送达对端。
    stream.sendUnacked.set(0, {
      seq: 0,
      type: "open",
      sentAt: now,
      lastSentAt: now,
      retransmitCount: 0,
      fastRetransmitted: false,
      nextRetryAt: now + sess.rtoMs,
    });
    sess.streams.set(streamId, stream);
    this.#wireLocalTcpSocket(sess, stream);
    this.#sendSessionFrame(sess, {
      type: P2pTunnelFrameType.STREAM_OPEN,
      streamId,
      streamSeq: 0,
    });
    this.#syncArqTimer(sess);
    this.#emitState();
  }

  #wireLocalTcpSocket(sess, stream) {
    const { tcpSocket, streamId } = stream;

    tcpSocket.on("data", (chunk) => {
      if (stream.closed || sess.closed) return;
      for (let offset = 0; offset < chunk.length; offset += P2P_TUNNEL_MAX_STREAM_DATA_BYTES) {
        const piece = Buffer.from(
          chunk.subarray(
            offset,
            Math.min(chunk.length, offset + P2P_TUNNEL_MAX_STREAM_DATA_BYTES),
          ),
        );
        stream.pendingChunks.push(piece);
        stream.pendingBytes += piece.length;
      }
      this.#flushStreamSendQueue(sess, stream);
    });

    tcpSocket.on("end", () => {
      if (stream.closed || sess.closed) return;
      stream.pendingFin = true;
      this.#flushStreamSendQueue(sess, stream);
    });

    tcpSocket.on("drain", () => {
      if (stream.closed || sess.closed) return;
      if (stream.lastAdvertisedZeroWindow || this.#computeRecvWindowBytes(stream) > 0) {
        stream.lastAdvertisedZeroWindow = false;
        this.#sendStreamAck(sess, stream);
      }
    });

    tcpSocket.on("error", () => {
      if (stream.closed || sess.closed) return;
      this.#sendStreamRstWithRetry(sess, streamId, P2pStreamRstReason.NORMAL);
      this.#cleanupStream(sess, streamId);
    });

    tcpSocket.on("close", (hadError) => {
      if (stream.closed || sess.closed) return;
      if (!stream.pendingFin && !stream.localFinQueued) {
        this.#sendStreamRstWithRetry(
          sess,
          streamId,
          hadError ? P2pStreamRstReason.UPSTREAM_REFUSED : P2pStreamRstReason.NORMAL,
        );
        this.#cleanupStream(sess, streamId);
        return;
      }
      this.#maybeCompleteStream(sess, stream);
    });
  }

  #handleStreamData(sess, streamId, streamSeq, data) {
    const stream = sess.streams.get(streamId);
    if (!stream || stream.closed) return;

    if (
      streamSeq < stream.recvNextSeq
      || (stream.remoteFinSeq !== undefined && streamSeq >= stream.remoteFinSeq)
    ) {
      this.#sendStreamAck(sess, stream);
      return;
    }

    if (streamSeq === stream.recvNextSeq) {
      if (data.length > 0 && !stream.tcpSocket.destroyed) {
        const ok = stream.tcpSocket.write(data);
        if (!ok && this.#computeRecvWindowBytes(stream) === 0) {
          stream.lastAdvertisedZeroWindow = true;
        }
      }
      stream.recvNextSeq += 1;
      this.#drainRecvOoo(stream);

      stream.inOrderSinceAck += 1;
      if (stream.inOrderSinceAck >= DELAYED_ACK_PACKETS || stream.lastAdvertisedZeroWindow) {
        this.#sendStreamAck(sess, stream);
      } else if (!stream.delayedAckTimer) {
        stream.delayedAckTimer = setTimeout(() => {
          stream.delayedAckTimer = null;
          if (!stream.closed && !sess.closed) {
            this.#sendStreamAck(sess, stream);
          }
        }, DELAYED_ACK_MS);
        stream.delayedAckTimer.unref?.();
      }
      return;
    }

    if (
      !stream.recvOoo.has(streamSeq)
      && stream.recvOoo.size < DESKTOP_P2P_RECV_OOO_MAX_FRAMES
      && streamSeq < stream.recvNextSeq + DESKTOP_P2P_RECV_OOO_MAX_FRAMES
    ) {
      const copy = Buffer.from(data);
      stream.recvOoo.set(streamSeq, { type: "data", data: copy });
      stream.recvOooBytes += copy.length;
    }
    this.#sendStreamAck(sess, stream);
  }

  #handleStreamFin(sess, streamId, streamSeq) {
    const stream = sess.streams.get(streamId);
    if (!stream || stream.closed) return;
    if (stream.remoteFinSeq === undefined) {
      stream.remoteFinSeq = streamSeq;
    }
    if (streamSeq === stream.recvNextSeq) {
      stream.recvNextSeq += 1;
      this.#deliverRemoteFin(stream);
      this.#drainRecvOoo(stream);
    } else if (
      streamSeq > stream.recvNextSeq
      && !stream.recvOoo.has(streamSeq)
      && stream.recvOoo.size < DESKTOP_P2P_RECV_OOO_MAX_FRAMES
      && streamSeq < stream.recvNextSeq + DESKTOP_P2P_RECV_OOO_MAX_FRAMES
    ) {
      stream.recvOoo.set(streamSeq, { type: "fin" });
    }
    this.#sendStreamAck(sess, stream);
    this.#maybeCompleteStream(sess, stream);
  }

  #drainRecvOoo(stream) {
    while (stream.recvOoo.has(stream.recvNextSeq)) {
      const entry = stream.recvOoo.get(stream.recvNextSeq);
      stream.recvOoo.delete(stream.recvNextSeq);
      stream.recvNextSeq += 1;
      if (entry.type === "data" && entry.data) {
        stream.recvOooBytes = Math.max(0, stream.recvOooBytes - entry.data.length);
        if (entry.data.length > 0 && !stream.tcpSocket.destroyed) {
          stream.tcpSocket.write(entry.data);
        }
      } else if (entry.type === "fin") {
        this.#deliverRemoteFin(stream);
        break;
      }
    }
  }

  #deliverRemoteFin(stream) {
    if (stream.remoteFinDelivered) return;
    stream.remoteFinDelivered = true;
    // 优雅 flush+end，避免销毁套接字导致本地代理截断尾部响应字节。
    if (!stream.tcpSocket.destroyed && stream.tcpSocket.writable) {
      stream.tcpSocket.end();
    }
  }

  #handleStreamAck(sess, streamId, ackSeq, sackMask, recvWindowBytes) {
    const stream = sess.streams.get(streamId);
    if (!stream || stream.closed) return;

    const now = Date.now();
    stream.remoteRecvWindowBytes = recvWindowBytes;

    for (const [seq, entry] of stream.sendUnacked.entries()) {
      if (seq < ackSeq) {
        stream.sendUnacked.delete(seq);
        if (entry.data) {
          stream.sendInFlightBytes = Math.max(0, stream.sendInFlightBytes - entry.data.length);
        }
        if (entry.retransmitCount === 0) {
          this.#updateRttSample(sess, now - entry.sentAt);
        }
      }
    }

    if (sackMask !== 0) {
      for (let i = 0; i < 32; i += 1) {
        if (((sackMask >>> i) & 1) === 1) {
          const sackedSeq = ackSeq + 1 + i;
          const entry = stream.sendUnacked.get(sackedSeq);
          if (entry) {
            stream.sendUnacked.delete(sackedSeq);
            if (entry.data) {
              stream.sendInFlightBytes = Math.max(0, stream.sendInFlightBytes - entry.data.length);
            }
            if (entry.retransmitCount === 0) {
              this.#updateRttSample(sess, now - entry.sentAt);
            }
          }
        }
      }

      if (popcount32(sackMask) >= 2) {
        const missing = stream.sendUnacked.get(ackSeq);
        if (missing && (!missing.fastRetransmitted || now - missing.lastSentAt >= 20)) {
          missing.fastRetransmitted = true;
          this.#retransmitSendEntry(sess, stream, missing, now);
        }
      }
    }

    if (stream.closed) return;
    this.#flushStreamSendQueue(sess, stream);
    this.#maybeCompleteStream(sess, stream);
  }

  #flushStreamSendQueue(sess, stream) {
    if (stream.closed || sess.closed) return;

    const now = Date.now();
    const effectiveWin = Math.min(stream.remoteRecvWindowBytes, DESKTOP_P2P_RECV_WINDOW_MAX_BYTES);

    while (stream.pendingChunks.length > 0) {
      const nextChunk = stream.pendingChunks[0];
      if (stream.sendInFlightBytes + nextChunk.length > effectiveWin) {
        if (stream.sendInFlightBytes === 0 && effectiveWin > 0 && nextChunk.length > effectiveWin) {
          const head = Buffer.from(nextChunk.subarray(0, effectiveWin));
          const tail = Buffer.from(nextChunk.subarray(effectiveWin));
          stream.pendingChunks[0] = tail;
          stream.pendingBytes -= head.length;
          this.#enqueueAndSendDataFrame(sess, stream, head, now);
          continue;
        }
        break;
      }
      stream.pendingChunks.shift();
      stream.pendingBytes = Math.max(0, stream.pendingBytes - nextChunk.length);
      this.#enqueueAndSendDataFrame(sess, stream, nextChunk, now);
    }

    if (stream.pendingChunks.length === 0 && stream.pendingFin && !stream.localFinQueued) {
      stream.localFinQueued = true;
      const seq = stream.sendNextSeq;
      stream.sendNextSeq += 1;
      stream.sendUnacked.set(seq, {
        seq,
        type: "fin",
        sentAt: now,
        lastSentAt: now,
        retransmitCount: 0,
        fastRetransmitted: false,
        nextRetryAt: now + sess.rtoMs,
      });
      this.#sendSessionFrame(sess, {
        type: P2pTunnelFrameType.STREAM_FIN,
        streamId: stream.streamId,
        streamSeq: seq,
      });
    }

    const shouldPause =
      stream.pendingChunks.length > 0
      || (effectiveWin > 0 && stream.sendInFlightBytes >= effectiveWin);
    if (shouldPause && !stream.tcpPaused && !stream.tcpSocket.destroyed) {
      stream.tcpPaused = true;
      stream.tcpSocket.pause();
    } else if (!shouldPause && stream.tcpPaused && !stream.tcpSocket.destroyed) {
      stream.tcpPaused = false;
      stream.tcpSocket.resume();
    }

    this.#syncArqTimer(sess);
  }

  #enqueueAndSendDataFrame(sess, stream, data, now) {
    const seq = stream.sendNextSeq;
    stream.sendNextSeq += 1;
    stream.sendUnacked.set(seq, {
      seq,
      type: "data",
      data,
      sentAt: now,
      lastSentAt: now,
      retransmitCount: 0,
      fastRetransmitted: false,
      nextRetryAt: now + sess.rtoMs,
    });
    stream.sendInFlightBytes += data.length;
    this.#sendSessionFrame(sess, {
      type: P2pTunnelFrameType.STREAM_DATA,
      streamId: stream.streamId,
      streamSeq: seq,
      data,
    });
  }

  #retransmitSendEntry(sess, stream, entry, now) {
    entry.retransmitCount += 1;
    if (entry.retransmitCount > this.#maxRetransmits) {
      this.#sendStreamRstWithRetry(sess, stream.streamId, P2pStreamRstReason.TIMEOUT);
      this.#cleanupStream(sess, stream.streamId);
      return;
    }

    const shift = Math.min(entry.retransmitCount, 4);
    const backoffRto = Math.min(this.#maxRtoMs, sess.rtoMs * (1 << shift));
    entry.lastSentAt = now;
    entry.nextRetryAt = now + backoffRto;

    if (entry.type === "open") {
      this.#sendSessionFrame(sess, {
        type: P2pTunnelFrameType.STREAM_OPEN,
        streamId: stream.streamId,
        streamSeq: 0,
      });
    } else if (entry.type === "data" && entry.data) {
      this.#sendSessionFrame(sess, {
        type: P2pTunnelFrameType.STREAM_DATA,
        streamId: stream.streamId,
        streamSeq: entry.seq,
        data: entry.data,
      });
    } else {
      this.#sendSessionFrame(sess, {
        type: P2pTunnelFrameType.STREAM_FIN,
        streamId: stream.streamId,
        streamSeq: entry.seq,
      });
    }
  }

  #runArqTick(sess) {
    if (sess.closed || this.#disposed) return;
    const now = Date.now();
    for (const stream of [...sess.streams.values()]) {
      if (stream.closed) continue;
      for (const entry of [...stream.sendUnacked.values()]) {
        if (stream.closed) break;
        if (now >= entry.nextRetryAt) {
          this.#retransmitSendEntry(sess, stream, entry, now);
        }
      }
      if (
        !stream.closed
        && stream.pendingChunks.length > 0
        && stream.sendUnacked.size === 0
        && stream.remoteRecvWindowBytes === 0
        && now - stream.lastZeroWindowProbeAt >= ZERO_WINDOW_PROBE_INTERVAL_MS
      ) {
        stream.lastZeroWindowProbeAt = now;
        this.#sendStreamAck(sess, stream);
      }
    }
    this.#syncArqTimer(sess);
  }

  #syncArqTimer(sess) {
    let needsTimer = false;
    for (const stream of sess.streams.values()) {
      if (!stream.closed && (stream.sendUnacked.size > 0 || stream.pendingChunks.length > 0)) {
        needsTimer = true;
        break;
      }
    }
    if (needsTimer && !sess.arqTimer) {
      sess.arqTimer = setInterval(() => {
        this.#runArqTick(sess);
      }, ARQ_TICK_MS);
      sess.arqTimer.unref?.();
    } else if (!needsTimer && sess.arqTimer) {
      clearInterval(sess.arqTimer);
      sess.arqTimer = null;
    }
  }

  #computeRecvWindowBytes(stream) {
    const used = stream.tcpSocket.writableLength + stream.recvOooBytes;
    return Math.max(0, DESKTOP_P2P_RECV_WINDOW_MAX_BYTES - used);
  }

  #sendStreamAck(sess, stream) {
    if (stream.closed || sess.closed) return;
    if (stream.delayedAckTimer) {
      clearTimeout(stream.delayedAckTimer);
      stream.delayedAckTimer = null;
    }
    stream.inOrderSinceAck = 0;

    let sackMask = 0;
    for (let i = 0; i < 32; i += 1) {
      if (stream.recvOoo.has(stream.recvNextSeq + 1 + i)) {
        sackMask = (sackMask | (1 << i)) >>> 0;
      }
    }
    const recvWindowBytes = this.#computeRecvWindowBytes(stream);
    stream.lastAdvertisedZeroWindow = recvWindowBytes === 0;

    this.#sendSessionFrame(sess, {
      type: P2pTunnelFrameType.STREAM_ACK,
      streamId: stream.streamId,
      ackSeq: stream.recvNextSeq,
      sackMask,
      recvWindowBytes,
    });
  }

  #sendStreamRstWithRetry(sess, streamId, reasonCode) {
    const frame = {
      type: P2pTunnelFrameType.STREAM_RST,
      streamId,
      reasonCode,
    };
    this.#sendSessionFrame(sess, frame);
    for (const delay of [20, 45]) {
      const t = setTimeout(() => {
        sess.controlRetransmitTimers.delete(t);
        if (!sess.closed) {
          this.#sendSessionFrame(sess, frame);
        }
      }, delay);
      t.unref?.();
      sess.controlRetransmitTimers.add(t);
    }
  }

  #maybeCompleteStream(sess, stream) {
    if (stream.remoteFinDelivered && stream.localFinQueued && stream.sendUnacked.size === 0) {
      this.#cleanupStream(sess, stream.streamId);
    }
  }

  #cleanupStream(sess, streamId) {
    const stream = sess.streams.get(streamId);
    if (!stream) return;
    stream.closed = true;
    if (stream.delayedAckTimer) {
      clearTimeout(stream.delayedAckTimer);
      stream.delayedAckTimer = null;
    }
    stream.recvOoo.clear();
    stream.sendUnacked.clear();
    stream.pendingChunks.length = 0;
    sess.streams.delete(streamId);

    sess.recentlyClosedStreams.add(streamId);
    if (sess.recentlyClosedStreams.size > CLOSED_STREAM_HISTORY_LIMIT) {
      const oldest = sess.recentlyClosedStreams.values().next().value;
      if (oldest !== undefined) {
        sess.recentlyClosedStreams.delete(oldest);
      }
    }
    if (!stream.tcpSocket.destroyed) {
      stream.tcpSocket.destroy();
    }
    this.#syncArqTimer(sess);
    this.#emitState();
  }

  #startKeepaliveTimer(sess) {
    if (sess.keepaliveTimer || sess.closed) return;
    sess.keepaliveTimer = setInterval(() => {
      if (sess.closed || this.#session !== sess) return;
      if (sess.unansweredPongs >= this.#maxMissedPongs) {
        void this.#handleSessionLost(sess, "keepalive_timeout");
        return;
      }
      sess.unansweredPongs += 1;
      this.#sendSessionFrame(sess, {
        type: P2pTunnelFrameType.PING,
        tsMs: nowTsMs32(),
      });
    }, this.#keepaliveIntervalMs);
    sess.keepaliveTimer.unref?.();
  }

  #updateRttSample(sess, sampleMs) {
    const rtt = Math.max(1, sampleMs);
    this.#rttMs = Math.round(rtt);
    if (sess.srttMs === undefined || sess.rttvarMs === undefined) {
      sess.srttMs = rtt;
      sess.rttvarMs = rtt / 2;
    } else {
      sess.rttvarMs = 0.75 * sess.rttvarMs + 0.25 * Math.abs(sess.srttMs - rtt);
      sess.srttMs = 0.875 * sess.srttMs + 0.125 * rtt;
    }
    const rawRto = Math.round(sess.srttMs + Math.max(20, 4 * sess.rttvarMs));
    sess.rtoMs = Math.min(this.#maxRtoMs, Math.max(this.#minRtoMs, rawRto));
    this.#emitState();
  }

  #sendSessionFrame(sess, frame) {
    if (!sess.activeSocket || !sess.peerIp || sess.peerPort === null) {
      return false;
    }
    return this.#sendPacketOnSocket(sess.activeSocket, sess.peerIp, sess.peerPort, sess, frame);
  }

  #sendPacketOnSocket(socket, ip, port, sess, frame) {
    if (sess.closed) return false;
    const packetSeq = sess.nextPacketSeq;
    sess.nextPacketSeq += 1n;
    const packet = sealTunnelPacket({
      key: sess.keys.c2gKey,
      ivSalt: sess.keys.c2gIvSalt,
      flags: P2P_TUNNEL_FLAG_C2G,
      sessionIdBuf: sess.sessionIdBuf,
      packetSeq,
      plaintext: encodeTunnelFrame(frame),
    });
    try {
      socket.send(packet, port, ip, () => {});
      return true;
    } catch {
      return false;
    }
  }

  async #handleSessionLost(sess, reason) {
    if (this.#session !== sess) return;
    await this.#teardownSession(reason, { notifyServer: false });
    if (!this.#disposed && this.#authToken) {
      this.#scheduleReconnect(reason);
    }
  }

  async #teardownSession(reason, { notifyServer }) {
    const sess = this.#session;
    this.#session = null;
    if (!sess) return;
    await this.#disposeSessionObject(sess, { notifyServer, reason });
  }

  async #disposeSessionObject(sess, { notifyServer }) {
    if (sess.closed) return;
    let goawayFlushed = Promise.resolve();
    if (sess.activeSocket && sess.peerIp && sess.peerPort !== null) {
      const packetSeq = sess.nextPacketSeq;
      sess.nextPacketSeq += 1n;
      const packet = sealTunnelPacket({
        key: sess.keys.c2gKey,
        ivSalt: sess.keys.c2gIvSalt,
        flags: P2P_TUNNEL_FLAG_C2G,
        sessionIdBuf: sess.sessionIdBuf,
        packetSeq,
        plaintext: encodeTunnelFrame({
          type: P2pTunnelFrameType.GOAWAY,
          reasonCode: P2pGoawayReason.CLIENT_CLOSE,
        }),
      });
      const sock = sess.activeSocket;
      const ip = sess.peerIp;
      const port = sess.peerPort;
      goawayFlushed = new Promise((resolve) => {
        const timer = setTimeout(resolve, 30);
        try {
          sock.send(packet, port, ip, () => {
            clearTimeout(timer);
            resolve();
          });
        } catch {
          clearTimeout(timer);
          resolve();
        }
      });
    }
    sess.closed = true;

    for (const waiter of [...sess.fastProbeWaiters]) {
      waiter.resolve(false);
    }
    if (sess.punchTimer) clearInterval(sess.punchTimer);
    if (sess.punchTimeoutTimer) clearTimeout(sess.punchTimeoutTimer);
    if (sess.keepaliveTimer) clearInterval(sess.keepaliveTimer);
    if (sess.arqTimer) clearInterval(sess.arqTimer);
    for (const timer of sess.controlRetransmitTimers) {
      clearTimeout(timer);
    }
    sess.controlRetransmitTimers.clear();

    for (const streamId of [...sess.streams.keys()]) {
      this.#cleanupStream(sess, streamId);
    }

    await goawayFlushed;
    closeDgramSafely(sess.udp4);
    closeDgramSafely(sess.udp6);
    if (sess.localServer) {
      await new Promise((resolve) => {
        try {
          sess.localServer.closeAllConnections?.();
          sess.localServer.close(() => resolve());
        } catch {
          resolve();
        }
      });
    }

    if (notifyServer && this.#authToken && sess.sessionId) {
      void this.#controlFetch(`${this.#relayOrigin}/p2p/tunnel/${sess.sessionId}`, {
        method: "DELETE",
        headers: { authorization: `Bearer ${this.#authToken}` },
        timeoutMs: 2500,
      }).catch(() => {});
    }
  }

  #scheduleReconnect(errorReason) {
    if (this.#disposed || !this.#authToken) return;
    this.#clearReconnectTimer();
    const idx = Math.min(this.#reconnectAttempt, this.#reconnectDelaysMs.length - 1);
    const delayMs = this.#reconnectDelaysMs[idx] ?? 3000;
    this.#reconnectAttempt += 1;

    this.#updateState({
      state: "reconnecting",
      peerFamily: null,
      rttMs: null,
      lastError: errorReason,
    });

    const gen = this.#generation;
    this.#reconnectTimer = setTimeout(() => {
      this.#reconnectTimer = null;
      if (!this.#disposed && gen === this.#generation && this.#authToken) {
        void this.ensureConnected();
      }
    }, delayMs);
    this.#reconnectTimer.unref?.();
  }

  #clearReconnectTimer() {
    if (this.#reconnectTimer) {
      clearTimeout(this.#reconnectTimer);
      this.#reconnectTimer = null;
    }
  }

  #updateState(patch) {
    if ("state" in patch) this.#state = patch.state;
    if ("peerFamily" in patch) this.#peerFamily = patch.peerFamily;
    if ("rttMs" in patch) this.#rttMs = patch.rttMs;
    if ("lastError" in patch) this.#lastError = patch.lastError;
    this.#emitState();
  }

  #emitState() {
    this.#onStateChange(this.getSnapshot());
  }
}
