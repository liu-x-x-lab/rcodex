import type dgram from "node:dgram";
import net from "node:net";
import { markTunneledLoopbackSocket } from "./gateway-loopback-origin.js";
import { closeDgramSafely, type P2pCandidateFamily, type P2pProbeCandidate } from "./p2p-probe.js";
import {
  decodeTunnelFrame,
  encodeTunnelFrame,
  nowTsMs32,
  openTunnelPacket,
  P2P_TUNNEL_FLAG_C2G,
  P2P_TUNNEL_FLAG_G2C,
  P2P_TUNNEL_MAX_STREAM_DATA_BYTES,
  P2pGoawayReason,
  P2pStreamRstReason,
  type P2pTunnelFrame,
  P2pTunnelFrameType,
  parseTunnelPacketHeader,
  popcount32,
  ReplayWindow256,
  rttFromEchoTsMs32,
  sealTunnelPacket,
  type TunnelSessionKeys,
} from "./p2p-tunnel-protocol.js";

export type P2pTunnelSessionState = "punching" | "connected" | "closed";

export const P2P_TUNNEL_DEFAULT_KEEPALIVE_INTERVAL_MS = 15_000;
export const P2P_TUNNEL_DEFAULT_MAX_MISSED_KEEPALIVES = 3;
export const P2P_TUNNEL_DEFAULT_IDLE_TIMEOUT_MS = 120_000;
export const P2P_TUNNEL_DEFAULT_MAX_LIFETIME_MS = 4 * 60 * 60 * 1000;
export const P2P_TUNNEL_DEFAULT_PUNCH_INTERVAL_MS = 200;
export const P2P_TUNNEL_MAX_STREAMS_PER_SESSION = 64;
export const P2P_TUNNEL_RECV_WINDOW_MAX_BYTES = 64 * P2P_TUNNEL_MAX_STREAM_DATA_BYTES; // 72,960 B
export const P2P_TUNNEL_RECV_OOO_MAX_FRAMES = 64;
export const P2P_TUNNEL_INITIAL_RTO_MS = 250;
export const P2P_TUNNEL_MIN_RTO_MS = 80;
export const P2P_TUNNEL_MAX_RTO_MS = 2_000;
export const P2P_TUNNEL_MAX_RETRANSMITS = 8;

const ARQ_TICK_MS = 25;
const DELAYED_ACK_MS = 10;
const DELAYED_ACK_PACKETS = 2;
const CLOSED_STREAM_HISTORY_LIMIT = 512;
const ZERO_WINDOW_PROBE_INTERVAL_MS = 500;

export interface P2pTunnelSessionOptions {
  timeoutMs: number;
  targetPort: number;
  keepaliveIntervalMs?: number;
  maxMissedKeepalives?: number;
  idleTimeoutMs?: number;
  maxLifetimeMs?: number;
  punchIntervalMs?: number;
  maxStreams?: number;
  initialRtoMs?: number;
  minRtoMs?: number;
  maxRtoMs?: number;
  maxRetransmits?: number;
  recvWindowMaxBytes?: number;
  recvOooMaxFrames?: number;
  onClosed?: (sessionId: string, reason: string) => void;
}

export interface P2pTunnelSessionMetrics {
  sessionId: string;
  state: P2pTunnelSessionState;
  peerFamily: P2pCandidateFamily | null;
  activeStreams: number;
  rttMs: number | null;
  bytesIn: number;
  bytesOut: number;
  createdAt: number;
  lastActivityAt: number;
}

interface SendFrameEntry {
  seq: number;
  type: "data" | "fin";
  data?: Buffer;
  sentAt: number;
  lastSentAt: number;
  retransmitCount: number;
  fastRetransmitted: boolean;
  nextRetryAt: number;
}

interface OooRecvEntry {
  type: "data" | "fin";
  data?: Buffer;
}

interface TunnelStreamState {
  streamId: number;
  tcpSocket: net.Socket;
  closed: boolean;
  // 接收方向（Client -> Gateway -> 本地 TCP）
  recvNextSeq: number;
  recvOoo: Map<number, OooRecvEntry>;
  recvOooBytes: number;
  remoteFinSeq: number | undefined;
  remoteFinDelivered: boolean;
  inOrderSinceAck: number;
  delayedAckTimer: NodeJS.Timeout | undefined;
  lastAdvertisedZeroWindow: boolean;
  // 发送方向（本地 TCP -> Gateway -> Client）
  sendNextSeq: number;
  sendUnacked: Map<number, SendFrameEntry>;
  sendInFlightBytes: number;
  pendingChunks: Buffer[];
  pendingBytes: number;
  pendingFin: boolean;
  localFinQueued: boolean;
  tcpPaused: boolean;
  remoteRecvWindowBytes: number;
  lastZeroWindowProbeAt: number;
}

export class P2pTunnelSession {
  readonly createdAt = Date.now();
  readonly expiresAt: number;
  lastActivityAt = this.createdAt;
  state: P2pTunnelSessionState = "punching";
  peerFamily: P2pCandidateFamily | undefined;
  rttMs: number | undefined;
  bytesIn = 0;
  bytesOut = 0;

  private readonly targetPort: number;
  private readonly timeoutMs: number;
  private readonly keepaliveIntervalMs: number;
  private readonly maxMissedKeepalives: number;
  private readonly idleTimeoutMs: number;
  private readonly punchIntervalMs: number;
  private readonly maxStreams: number;
  private readonly minRtoMs: number;
  private readonly maxRtoMs: number;
  private readonly maxRetransmits: number;
  private readonly recvWindowMaxBytes: number;
  private readonly recvOooMaxFrames: number;
  private readonly onClosed?: (sessionId: string, reason: string) => void;

  private readonly replayWindow = new ReplayWindow256();
  private readonly streams = new Map<number, TunnelStreamState>();
  private readonly recentlyClosedStreams = new Set<number>();
  private readonly controlRetransmitTimers = new Set<NodeJS.Timeout>();

  private udp4: dgram.Socket | undefined;
  private udp6: dgram.Socket | undefined;
  private activeSocket: dgram.Socket | undefined;
  private peerAddress: string | undefined;
  private peerPort: number | undefined;

  private nextPacketSeq = 1n;
  private srttMs: number | undefined;
  private rttvarMs: number | undefined;
  private rtoMs: number;
  private unansweredPings = 0;
  private closing = false;

  private punchTimer: NodeJS.Timeout | undefined;
  private punchTimeoutTimer: NodeJS.Timeout | undefined;
  private keepaliveTimer: NodeJS.Timeout | undefined;
  private lifetimeTimer: NodeJS.Timeout | undefined;
  private arqTimer: NodeJS.Timeout | undefined;

  constructor(
    readonly sessionId: string,
    private readonly sessionIdBuf: Buffer,
    private readonly keys: TunnelSessionKeys,
    sockets: { udp4?: dgram.Socket; udp6?: dgram.Socket },
    private readonly clientCandidates: readonly P2pProbeCandidate[],
    options: P2pTunnelSessionOptions,
  ) {
    if (!Number.isInteger(options.targetPort) || options.targetPort < 1 || options.targetPort > 65_535) {
      throw new Error("targetPort 必须为 1~65535 的整数。");
    }
    this.targetPort = options.targetPort;
    this.timeoutMs = options.timeoutMs;
    this.keepaliveIntervalMs = options.keepaliveIntervalMs ?? P2P_TUNNEL_DEFAULT_KEEPALIVE_INTERVAL_MS;
    this.maxMissedKeepalives = options.maxMissedKeepalives ?? P2P_TUNNEL_DEFAULT_MAX_MISSED_KEEPALIVES;
    this.idleTimeoutMs = options.idleTimeoutMs ?? P2P_TUNNEL_DEFAULT_IDLE_TIMEOUT_MS;
    const maxLifetimeMs = options.maxLifetimeMs ?? P2P_TUNNEL_DEFAULT_MAX_LIFETIME_MS;
    this.expiresAt = this.createdAt + maxLifetimeMs;
    this.punchIntervalMs = options.punchIntervalMs ?? P2P_TUNNEL_DEFAULT_PUNCH_INTERVAL_MS;
    this.maxStreams = options.maxStreams ?? P2P_TUNNEL_MAX_STREAMS_PER_SESSION;
    this.rtoMs = options.initialRtoMs ?? P2P_TUNNEL_INITIAL_RTO_MS;
    this.minRtoMs = options.minRtoMs ?? P2P_TUNNEL_MIN_RTO_MS;
    this.maxRtoMs = options.maxRtoMs ?? P2P_TUNNEL_MAX_RTO_MS;
    this.maxRetransmits = options.maxRetransmits ?? P2P_TUNNEL_MAX_RETRANSMITS;
    this.recvWindowMaxBytes = options.recvWindowMaxBytes ?? P2P_TUNNEL_RECV_WINDOW_MAX_BYTES;
    this.recvOooMaxFrames = options.recvOooMaxFrames ?? P2P_TUNNEL_RECV_OOO_MAX_FRAMES;
    this.onClosed = options.onClosed;

    this.udp4 = sockets.udp4;
    this.udp6 = sockets.udp6;

    this.attachSocketListeners(this.udp4, "ipv4");
    this.attachSocketListeners(this.udp6, "ipv6");

    this.lifetimeTimer = setTimeout(() => {
      this.closeWithGoaway(P2pGoawayReason.EXPIRED, "expired");
    }, maxLifetimeMs);
    this.lifetimeTimer.unref?.();
  }

  get activeStreams(): number {
    return this.streams.size;
  }

  getMetrics(): P2pTunnelSessionMetrics {
    return {
      sessionId: this.sessionId,
      state: this.state,
      peerFamily: this.peerFamily ?? null,
      activeStreams: this.streams.size,
      rttMs: this.rttMs ?? null,
      bytesIn: this.bytesIn,
      bytesOut: this.bytesOut,
      createdAt: this.createdAt,
      lastActivityAt: this.lastActivityAt,
    };
  }

  startPunching(): void {
    if (this.state !== "punching" || this.closing) {
      return;
    }

    const sendPunchBurst = () => {
      if (this.state !== "punching" || this.closing) {
        return;
      }
      const tsMs = nowTsMs32();
      for (const candidate of this.clientCandidates) {
        const socket = candidate.family === "ipv4" ? this.udp4 : this.udp6;
        if (!socket) continue;
        this.sendFrameTo(
          socket,
          candidate.ip,
          candidate.port,
          { type: P2pTunnelFrameType.HELLO, tsMs },
        );
      }
    };

    if (this.clientCandidates.length > 0) {
      sendPunchBurst();
      this.punchTimer = setInterval(sendPunchBurst, this.punchIntervalMs);
      this.punchTimer.unref?.();
    }

    this.punchTimeoutTimer = setTimeout(() => {
      if (this.state === "punching" && !this.closing) {
        this.closeImmediate("punch_timeout");
      }
    }, this.timeoutMs);
    this.punchTimeoutTimer.unref?.();
  }

  closeWithGoaway(reasonCode: number, reasonLabel: string): void {
    if (this.state === "closed" || this.closing) {
      return;
    }
    this.closing = true;
    this.stopPunchTimers();
    this.stopKeepaliveAndLifetimeTimers();
    this.destroyAllStreams();

    const frame: P2pTunnelFrame = { type: P2pTunnelFrameType.GOAWAY, reasonCode };
    const sent = this.sendControlFrame(frame);
    if (!sent) {
      this.finishClose(reasonLabel);
      return;
    }

    // 按规范重发 2 次 GOAWAY 降低丢包概率，随后释放 UDP 套接字。
    let retriesLeft = 2;
    const retryTimer = setInterval(() => {
      if (this.state === "closed" || retriesLeft <= 0) {
        clearInterval(retryTimer);
        this.controlRetransmitTimers.delete(retryTimer);
        this.finishClose(reasonLabel);
        return;
      }
      retriesLeft -= 1;
      this.sendControlFrame(frame);
      if (retriesLeft <= 0) {
        clearInterval(retryTimer);
        this.controlRetransmitTimers.delete(retryTimer);
        this.finishClose(reasonLabel);
      }
    }, 20);
    retryTimer.unref?.();
    this.controlRetransmitTimers.add(retryTimer);
  }

  closeImmediate(reasonLabel: string, sendSingleGoawayReason?: number): void {
    if (this.state === "closed") {
      return;
    }
    this.closing = true;
    if (sendSingleGoawayReason !== undefined) {
      this.sendControlFrame({
        type: P2pTunnelFrameType.GOAWAY,
        reasonCode: sendSingleGoawayReason,
      });
    }
    this.finishClose(reasonLabel);
  }

  private finishClose(reasonLabel: string): void {
    if (this.state === "closed") {
      return;
    }
    this.state = "closed";
    this.closing = true;
    this.stopPunchTimers();
    this.stopKeepaliveAndLifetimeTimers();
    if (this.arqTimer) {
      clearInterval(this.arqTimer);
      this.arqTimer = undefined;
    }
    for (const timer of this.controlRetransmitTimers) {
      clearInterval(timer);
      clearTimeout(timer);
    }
    this.controlRetransmitTimers.clear();
    this.destroyAllStreams();

    closeDgramSafely(this.udp4);
    closeDgramSafely(this.udp6);
    this.udp4 = undefined;
    this.udp6 = undefined;
    this.activeSocket = undefined;

    console.info(
      "[p2p-tunnel]",
      JSON.stringify({
        event: "tunnel_closed",
        sessionId: this.sessionId,
        reason: reasonLabel,
        peerFamily: this.peerFamily ?? null,
        bytesIn: this.bytesIn,
        bytesOut: this.bytesOut,
        elapsedMs: Date.now() - this.createdAt,
      }),
    );

    this.onClosed?.(this.sessionId, reasonLabel);
  }

  private attachSocketListeners(
    socket: dgram.Socket | undefined,
    family: P2pCandidateFamily,
  ): void {
    if (!socket) return;
    socket.on("message", (msg, rinfo) => {
      this.handleIncomingDatagram(socket, family, msg, rinfo);
    });
    socket.on("error", () => {
      // 单次 UDP 错误不直接崩溃进程，交由保活/超时回收。
    });
  }

  private handleIncomingDatagram(
    socket: dgram.Socket,
    family: P2pCandidateFamily,
    raw: Buffer,
    rinfo: dgram.RemoteInfo,
  ): void {
    if (this.state === "closed" || this.closing) {
      return;
    }
    const parsed = parseTunnelPacketHeader(raw);
    if (!parsed) {
      return;
    }
    if (
      parsed.flags !== P2P_TUNNEL_FLAG_C2G
      || parsed.sessionIdHex !== this.sessionId
    ) {
      return;
    }
    if (!this.replayWindow.check(parsed.packetSeq)) {
      return;
    }
    const plaintext = openTunnelPacket({
      key: this.keys.c2gKey,
      ivSalt: this.keys.c2gIvSalt,
      parsed,
    });
    if (!plaintext) {
      // AEAD 验签失败静默丢弃，零反射放大。
      return;
    }
    this.replayWindow.commit(parsed.packetSeq);

    const frame = decodeTunnelFrame(plaintext);
    if (!frame) {
      return;
    }

    this.bytesIn += raw.length;
    this.lastActivityAt = Date.now();

    if (this.state === "punching") {
      if (frame.type === P2pTunnelFrameType.HELLO) {
        this.peerAddress = rinfo.address;
        this.peerPort = rinfo.port;
        this.peerFamily = family;
        this.sendFrameTo(
          socket,
          rinfo.address,
          rinfo.port,
          { type: P2pTunnelFrameType.HELLO_ACK, echoTsMs: frame.tsMs },
        );
        // 回打一帧 HELLO，兼容对称/对等反射端口场景。
        this.sendFrameTo(
          socket,
          rinfo.address,
          rinfo.port,
          { type: P2pTunnelFrameType.HELLO, tsMs: nowTsMs32() },
        );
        return;
      }

      this.confirmConnected(socket, family, rinfo);
      if (frame.type === P2pTunnelFrameType.HELLO_ACK) {
        const sample = rttFromEchoTsMs32(frame.echoTsMs);
        if (sample !== undefined) {
          this.updateRttSample(sample);
        }
        return;
      }
      // 若 HELLO_ACK 丢包但对端已发送业务帧/PING，则确认连接并继续处理该帧。
    } else if (socket === this.activeSocket) {
      if (rinfo.address !== this.peerAddress || rinfo.port !== this.peerPort) {
        this.peerAddress = rinfo.address;
        this.peerPort = rinfo.port;
        console.info(
          "[p2p-tunnel]",
          JSON.stringify({
            event: "tunnel_nat_migrated",
            sessionId: this.sessionId,
            peerFamily: family,
            peerPort: rinfo.port,
          }),
        );
      }
    } else {
      return;
    }

    this.dispatchAuthenticatedFrame(frame);
  }

  private confirmConnected(
    socket: dgram.Socket,
    family: P2pCandidateFamily,
    rinfo: dgram.RemoteInfo,
  ): void {
    this.state = "connected";
    this.activeSocket = socket;
    this.peerFamily = family;
    this.peerAddress = rinfo.address;
    this.peerPort = rinfo.port;
    this.stopPunchTimers();

    if (socket === this.udp4 && this.udp6) {
      closeDgramSafely(this.udp6);
      this.udp6 = undefined;
    } else if (socket === this.udp6 && this.udp4) {
      closeDgramSafely(this.udp4);
      this.udp4 = undefined;
    }

    this.keepaliveTimer = setInterval(() => {
      this.handleKeepaliveTick();
    }, this.keepaliveIntervalMs);
    this.keepaliveTimer.unref?.();

    console.info(
      "[p2p-tunnel]",
      JSON.stringify({
        event: "tunnel_connected",
        sessionId: this.sessionId,
        peerFamily: family,
        elapsedMs: Date.now() - this.createdAt,
      }),
    );
  }

  private handleKeepaliveTick(): void {
    if (this.state !== "connected" || this.closing) {
      return;
    }
    const now = Date.now();
    if (now - this.lastActivityAt >= this.idleTimeoutMs) {
      this.closeWithGoaway(P2pGoawayReason.IDLE_TIMEOUT, "idle_timeout");
      return;
    }
    if (this.unansweredPings >= this.maxMissedKeepalives) {
      this.closeImmediate("keepalive_timeout");
      return;
    }
    this.unansweredPings += 1;
    this.sendControlFrame({
      type: P2pTunnelFrameType.PING,
      tsMs: nowTsMs32(now),
    });
  }

  private dispatchAuthenticatedFrame(frame: P2pTunnelFrame): void {
    switch (frame.type) {
      case P2pTunnelFrameType.HELLO:
        this.sendControlFrame({
          type: P2pTunnelFrameType.HELLO_ACK,
          echoTsMs: frame.tsMs,
        });
        return;
      case P2pTunnelFrameType.HELLO_ACK: {
        const sample = rttFromEchoTsMs32(frame.echoTsMs);
        if (sample !== undefined) {
          this.updateRttSample(sample);
        }
        return;
      }
      case P2pTunnelFrameType.PING:
        this.sendControlFrame({
          type: P2pTunnelFrameType.PONG,
          echoTsMs: frame.tsMs,
        });
        return;
      case P2pTunnelFrameType.PONG: {
        this.unansweredPings = 0;
        const sample = rttFromEchoTsMs32(frame.echoTsMs);
        if (sample !== undefined) {
          this.updateRttSample(sample);
        }
        return;
      }
      case P2pTunnelFrameType.STREAM_OPEN:
        this.handleStreamOpen(frame.streamId);
        return;
      case P2pTunnelFrameType.STREAM_DATA:
        this.handleStreamData(frame.streamId, frame.streamSeq, frame.data);
        return;
      case P2pTunnelFrameType.STREAM_FIN:
        this.handleStreamFin(frame.streamId, frame.streamSeq);
        return;
      case P2pTunnelFrameType.STREAM_RST:
        this.handleStreamRst(frame.streamId);
        return;
      case P2pTunnelFrameType.STREAM_ACK:
        this.handleStreamAck(
          frame.streamId,
          frame.ackSeq,
          frame.sackMask,
          frame.recvWindowBytes,
        );
        return;
      case P2pTunnelFrameType.GOAWAY:
        this.closeImmediate(`peer_goaway_${frame.reasonCode}`);
        return;
    }
  }

  private handleStreamOpen(streamId: number): void {
    const existing = this.streams.get(streamId);
    if (existing) {
      this.sendStreamAck(existing);
      return;
    }
    if (this.recentlyClosedStreams.has(streamId)) {
      this.sendStreamRstWithRetry(streamId, P2pStreamRstReason.NORMAL);
      return;
    }
    if (this.streams.size >= this.maxStreams) {
      this.sendStreamRstWithRetry(streamId, P2pStreamRstReason.LIMIT_EXCEEDED);
      return;
    }

    // 仅允许转发至本机 127.0.0.1:<config.port>，严禁任何 SSRF 目标。
    const tcpSocket = net.createConnection({
      host: "127.0.0.1",
      port: this.targetPort,
    });
    markTunneledLoopbackSocket(tcpSocket);

    const stream: TunnelStreamState = {
      streamId,
      tcpSocket,
      closed: false,
      recvNextSeq: 1,
      recvOoo: new Map(),
      recvOooBytes: 0,
      remoteFinSeq: undefined,
      remoteFinDelivered: false,
      inOrderSinceAck: 0,
      delayedAckTimer: undefined,
      lastAdvertisedZeroWindow: false,
      sendNextSeq: 1,
      sendUnacked: new Map(),
      sendInFlightBytes: 0,
      pendingChunks: [],
      pendingBytes: 0,
      pendingFin: false,
      localFinQueued: false,
      tcpPaused: false,
      remoteRecvWindowBytes: this.recvWindowMaxBytes,
      lastZeroWindowProbeAt: 0,
    };

    this.streams.set(streamId, stream);
    this.wireTcpSocket(stream);
    this.sendStreamAck(stream);
  }

  private wireTcpSocket(stream: TunnelStreamState): void {
    const { tcpSocket, streamId } = stream;

    tcpSocket.on("data", (chunk: Buffer) => {
      if (stream.closed || this.state === "closed") return;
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
      this.flushStreamSendQueue(stream);
    });

    tcpSocket.on("end", () => {
      if (stream.closed || this.state === "closed") return;
      stream.pendingFin = true;
      this.flushStreamSendQueue(stream);
    });

    tcpSocket.on("drain", () => {
      if (stream.closed || this.state === "closed") return;
      if (stream.lastAdvertisedZeroWindow || this.computeRecvWindowBytes(stream) > 0) {
        stream.lastAdvertisedZeroWindow = false;
        this.sendStreamAck(stream);
      }
    });

    tcpSocket.on("error", () => {
      if (stream.closed || this.state === "closed") return;
      this.sendStreamRstWithRetry(streamId, P2pStreamRstReason.UPSTREAM_REFUSED);
      this.cleanupStream(streamId);
    });

    tcpSocket.on("close", (hadError) => {
      if (stream.closed || this.state === "closed") return;
      if (!stream.pendingFin && !stream.localFinQueued) {
        this.sendStreamRstWithRetry(
          streamId,
          hadError ? P2pStreamRstReason.UPSTREAM_REFUSED : P2pStreamRstReason.NORMAL,
        );
        this.cleanupStream(streamId);
        return;
      }
      this.maybeCompleteStream(stream);
    });
  }

  private handleStreamData(streamId: number, streamSeq: number, data: Buffer): void {
    const stream = this.streams.get(streamId);
    if (!stream || stream.closed) {
      return;
    }

    if (
      streamSeq < stream.recvNextSeq
      || (stream.remoteFinSeq !== undefined && streamSeq >= stream.remoteFinSeq)
    ) {
      // 重复旧包：立即补回 ACK。
      this.sendStreamAck(stream);
      return;
    }

    if (streamSeq === stream.recvNextSeq) {
      if (data.length > 0 && !stream.tcpSocket.destroyed) {
        const ok = stream.tcpSocket.write(data);
        if (!ok && this.computeRecvWindowBytes(stream) === 0) {
          stream.lastAdvertisedZeroWindow = true;
        }
      }
      stream.recvNextSeq += 1;
      this.drainRecvOoo(stream);

      stream.inOrderSinceAck += 1;
      if (stream.inOrderSinceAck >= DELAYED_ACK_PACKETS || stream.lastAdvertisedZeroWindow) {
        this.sendStreamAck(stream);
      } else if (!stream.delayedAckTimer) {
        stream.delayedAckTimer = setTimeout(() => {
          stream.delayedAckTimer = undefined;
          if (!stream.closed) {
            this.sendStreamAck(stream);
          }
        }, DELAYED_ACK_MS);
        stream.delayedAckTimer.unref?.();
      }
      return;
    }

    // 乱序包：受每流 64 帧上限约束。
    if (
      !stream.recvOoo.has(streamSeq)
      && stream.recvOoo.size < this.recvOooMaxFrames
      && streamSeq < stream.recvNextSeq + this.recvOooMaxFrames
    ) {
      const copy = Buffer.from(data);
      stream.recvOoo.set(streamSeq, { type: "data", data: copy });
      stream.recvOooBytes += copy.length;
    }
    this.sendStreamAck(stream);
  }

  private handleStreamFin(streamId: number, streamSeq: number): void {
    const stream = this.streams.get(streamId);
    if (!stream || stream.closed) {
      return;
    }
    if (stream.remoteFinSeq === undefined) {
      stream.remoteFinSeq = streamSeq;
    }
    if (streamSeq === stream.recvNextSeq) {
      stream.recvNextSeq += 1;
      this.deliverRemoteFin(stream);
      this.drainRecvOoo(stream);
    } else if (
      streamSeq > stream.recvNextSeq
      && !stream.recvOoo.has(streamSeq)
      && stream.recvOoo.size < this.recvOooMaxFrames
      && streamSeq < stream.recvNextSeq + this.recvOooMaxFrames
    ) {
      stream.recvOoo.set(streamSeq, { type: "fin" });
    }
    this.sendStreamAck(stream);
    this.maybeCompleteStream(stream);
  }

  private drainRecvOoo(stream: TunnelStreamState): void {
    while (stream.recvOoo.has(stream.recvNextSeq)) {
      const entry = stream.recvOoo.get(stream.recvNextSeq)!;
      stream.recvOoo.delete(stream.recvNextSeq);
      stream.recvNextSeq += 1;
      if (entry.type === "data" && entry.data) {
        stream.recvOooBytes = Math.max(0, stream.recvOooBytes - entry.data.length);
        if (entry.data.length > 0 && !stream.tcpSocket.destroyed) {
          stream.tcpSocket.write(entry.data);
        }
      } else if (entry.type === "fin") {
        this.deliverRemoteFin(stream);
        break;
      }
    }
  }

  private deliverRemoteFin(stream: TunnelStreamState): void {
    if (stream.remoteFinDelivered) return;
    stream.remoteFinDelivered = true;
    if (!stream.tcpSocket.destroyed && stream.tcpSocket.writable) {
      stream.tcpSocket.end();
    }
  }

  private handleStreamRst(streamId: number): void {
    if (!this.streams.has(streamId)) {
      return;
    }
    this.cleanupStream(streamId);
  }

  private handleStreamAck(
    streamId: number,
    ackSeq: number,
    sackMask: number,
    recvWindowBytes: number,
  ): void {
    const stream = this.streams.get(streamId);
    if (!stream || stream.closed) {
      return;
    }

    const now = Date.now();
    stream.remoteRecvWindowBytes = recvWindowBytes;

    for (const [seq, entry] of stream.sendUnacked.entries()) {
      if (seq < ackSeq) {
        stream.sendUnacked.delete(seq);
        if (entry.data) {
          stream.sendInFlightBytes = Math.max(0, stream.sendInFlightBytes - entry.data.length);
        }
        if (entry.retransmitCount === 0) {
          this.updateRttSample(now - entry.sentAt);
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
              this.updateRttSample(now - entry.sentAt);
            }
          }
        }
      }

      // 快速重传：sackMask 中存在 >= 2 个更高序号已确认时立即重发 ackSeq。
      if (popcount32(sackMask) >= 2) {
        const missing = stream.sendUnacked.get(ackSeq);
        if (missing && (!missing.fastRetransmitted || now - missing.lastSentAt >= 20)) {
          missing.fastRetransmitted = true;
          this.retransmitSendEntry(stream, missing, now);
        }
      }
    }

    if (stream.closed) {
      return;
    }

    this.flushStreamSendQueue(stream);
    this.maybeCompleteStream(stream);
  }

  private flushStreamSendQueue(stream: TunnelStreamState): void {
    if (stream.closed || this.state !== "connected") {
      return;
    }

    const now = Date.now();
    const effectiveWin = Math.min(stream.remoteRecvWindowBytes, this.recvWindowMaxBytes);

    while (stream.pendingChunks.length > 0) {
      const nextChunk = stream.pendingChunks[0]!;
      if (stream.sendInFlightBytes + nextChunk.length > effectiveWin) {
        if (stream.sendInFlightBytes === 0 && effectiveWin > 0 && nextChunk.length > effectiveWin) {
          const head = Buffer.from(nextChunk.subarray(0, effectiveWin));
          const tail = Buffer.from(nextChunk.subarray(effectiveWin));
          stream.pendingChunks[0] = tail;
          stream.pendingBytes -= head.length;
          this.enqueueAndSendDataFrame(stream, head, now);
          continue;
        }
        break;
      }
      stream.pendingChunks.shift();
      stream.pendingBytes = Math.max(0, stream.pendingBytes - nextChunk.length);
      this.enqueueAndSendDataFrame(stream, nextChunk, now);
    }

    if (
      stream.pendingChunks.length === 0
      && stream.pendingFin
      && !stream.localFinQueued
    ) {
      stream.localFinQueued = true;
      const seq = stream.sendNextSeq;
      stream.sendNextSeq += 1;
      const entry: SendFrameEntry = {
        seq,
        type: "fin",
        sentAt: now,
        lastSentAt: now,
        retransmitCount: 0,
        fastRetransmitted: false,
        nextRetryAt: now + this.rtoMs,
      };
      stream.sendUnacked.set(seq, entry);
      this.sendControlFrame({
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

    this.syncArqTimer();
  }

  private enqueueAndSendDataFrame(
    stream: TunnelStreamState,
    data: Buffer,
    now: number,
  ): void {
    const seq = stream.sendNextSeq;
    stream.sendNextSeq += 1;
    const entry: SendFrameEntry = {
      seq,
      type: "data",
      data,
      sentAt: now,
      lastSentAt: now,
      retransmitCount: 0,
      fastRetransmitted: false,
      nextRetryAt: now + this.rtoMs,
    };
    stream.sendUnacked.set(seq, entry);
    stream.sendInFlightBytes += data.length;
    this.sendControlFrame({
      type: P2pTunnelFrameType.STREAM_DATA,
      streamId: stream.streamId,
      streamSeq: seq,
      data,
    });
  }

  private retransmitSendEntry(
    stream: TunnelStreamState,
    entry: SendFrameEntry,
    now: number,
  ): void {
    entry.retransmitCount += 1;
    if (entry.retransmitCount > this.maxRetransmits) {
      this.sendStreamRstWithRetry(stream.streamId, P2pStreamRstReason.TIMEOUT);
      this.cleanupStream(stream.streamId);
      return;
    }

    const shift = Math.min(entry.retransmitCount, 4);
    const backoffRto = Math.min(this.maxRtoMs, this.rtoMs * (1 << shift));
    entry.lastSentAt = now;
    entry.nextRetryAt = now + backoffRto;

    if (entry.type === "data" && entry.data) {
      this.sendControlFrame({
        type: P2pTunnelFrameType.STREAM_DATA,
        streamId: stream.streamId,
        streamSeq: entry.seq,
        data: entry.data,
      });
    } else {
      this.sendControlFrame({
        type: P2pTunnelFrameType.STREAM_FIN,
        streamId: stream.streamId,
        streamSeq: entry.seq,
      });
    }
  }

  private runArqTick(): void {
    if (this.state !== "connected" || this.closing) {
      return;
    }
    const now = Date.now();
    for (const stream of [...this.streams.values()]) {
      if (stream.closed) continue;

      for (const entry of [...stream.sendUnacked.values()]) {
        if (stream.closed) break;
        if (now >= entry.nextRetryAt) {
          this.retransmitSendEntry(stream, entry, now);
        }
      }

      if (
        !stream.closed
        && stream.pendingChunks.length > 0
        && stream.sendUnacked.size === 0
        && stream.remoteRecvWindowBytes === 0
        && now - stream.lastZeroWindowProbeAt >= ZERO_WINDOW_PROBE_INTERVAL_MS
      ) {
        // 零窗口保活探测：主动重发最小 1 字节或 ACK 探测避免窗口打开通知丢包导致死锁。
        stream.lastZeroWindowProbeAt = now;
        this.sendStreamAck(stream);
      }
    }
    this.syncArqTimer();
  }

  private syncArqTimer(): void {
    let needsTimer = false;
    for (const stream of this.streams.values()) {
      if (!stream.closed && (stream.sendUnacked.size > 0 || stream.pendingChunks.length > 0)) {
        needsTimer = true;
        break;
      }
    }
    if (needsTimer && !this.arqTimer) {
      this.arqTimer = setInterval(() => {
        this.runArqTick();
      }, ARQ_TICK_MS);
      this.arqTimer.unref?.();
    } else if (!needsTimer && this.arqTimer) {
      clearInterval(this.arqTimer);
      this.arqTimer = undefined;
    }
  }

  private computeRecvWindowBytes(stream: TunnelStreamState): number {
    const used = stream.tcpSocket.writableLength + stream.recvOooBytes;
    return Math.max(0, this.recvWindowMaxBytes - used);
  }

  private sendStreamAck(stream: TunnelStreamState): void {
    if (stream.closed || this.state !== "connected") return;
    if (stream.delayedAckTimer) {
      clearTimeout(stream.delayedAckTimer);
      stream.delayedAckTimer = undefined;
    }
    stream.inOrderSinceAck = 0;

    let sackMask = 0;
    for (let i = 0; i < 32; i += 1) {
      if (stream.recvOoo.has(stream.recvNextSeq + 1 + i)) {
        sackMask = (sackMask | (1 << i)) >>> 0;
      }
    }
    const recvWindowBytes = this.computeRecvWindowBytes(stream);
    stream.lastAdvertisedZeroWindow = recvWindowBytes === 0;

    this.sendControlFrame({
      type: P2pTunnelFrameType.STREAM_ACK,
      streamId: stream.streamId,
      ackSeq: stream.recvNextSeq,
      sackMask,
      recvWindowBytes,
    });
  }

  private sendStreamRstWithRetry(streamId: number, reasonCode: number): void {
    const frame: P2pTunnelFrame = {
      type: P2pTunnelFrameType.STREAM_RST,
      streamId,
      reasonCode,
    };
    this.sendControlFrame(frame);
    const t1 = setTimeout(() => {
      this.controlRetransmitTimers.delete(t1);
      if (!this.closing && this.state === "connected") {
        this.sendControlFrame(frame);
      }
    }, 20);
    const t2 = setTimeout(() => {
      this.controlRetransmitTimers.delete(t2);
      if (!this.closing && this.state === "connected") {
        this.sendControlFrame(frame);
      }
    }, 45);
    t1.unref?.();
    t2.unref?.();
    this.controlRetransmitTimers.add(t1);
    this.controlRetransmitTimers.add(t2);
  }

  private maybeCompleteStream(stream: TunnelStreamState): void {
    if (
      stream.remoteFinDelivered
      && stream.localFinQueued
      && stream.sendUnacked.size === 0
    ) {
      this.cleanupStream(stream.streamId);
    }
  }

  private cleanupStream(streamId: number): void {
    const stream = this.streams.get(streamId);
    if (!stream) return;
    stream.closed = true;
    if (stream.delayedAckTimer) {
      clearTimeout(stream.delayedAckTimer);
      stream.delayedAckTimer = undefined;
    }
    stream.recvOoo.clear();
    stream.sendUnacked.clear();
    stream.pendingChunks.length = 0;
    this.streams.delete(streamId);

    this.recentlyClosedStreams.add(streamId);
    if (this.recentlyClosedStreams.size > CLOSED_STREAM_HISTORY_LIMIT) {
      const oldest = this.recentlyClosedStreams.values().next().value;
      if (oldest !== undefined) {
        this.recentlyClosedStreams.delete(oldest);
      }
    }

    if (!stream.tcpSocket.destroyed) {
      stream.tcpSocket.destroy();
    }
    this.syncArqTimer();
  }

  private destroyAllStreams(): void {
    for (const streamId of [...this.streams.keys()]) {
      this.cleanupStream(streamId);
    }
  }

  private updateRttSample(sampleMs: number): void {
    const rtt = Math.max(1, sampleMs);
    this.rttMs = Math.round(rtt);
    if (this.srttMs === undefined || this.rttvarMs === undefined) {
      this.srttMs = rtt;
      this.rttvarMs = rtt / 2;
    } else {
      this.rttvarMs = 0.75 * this.rttvarMs + 0.25 * Math.abs(this.srttMs - rtt);
      this.srttMs = 0.875 * this.srttMs + 0.125 * rtt;
    }
    const rawRto = Math.round(this.srttMs + Math.max(20, 4 * this.rttvarMs));
    this.rtoMs = Math.min(this.maxRtoMs, Math.max(this.minRtoMs, rawRto));
  }

  private sendControlFrame(frame: P2pTunnelFrame): boolean {
    if (!this.activeSocket || !this.peerAddress || this.peerPort === undefined) {
      return false;
    }
    return this.sendFrameTo(this.activeSocket, this.peerAddress, this.peerPort, frame);
  }

  private sendFrameTo(
    socket: dgram.Socket,
    address: string,
    port: number,
    frame: P2pTunnelFrame,
  ): boolean {
    const packetSeq = this.nextPacketSeq;
    this.nextPacketSeq += 1n;
    const plaintext = encodeTunnelFrame(frame);
    const packet = sealTunnelPacket({
      key: this.keys.g2cKey,
      ivSalt: this.keys.g2cIvSalt,
      flags: P2P_TUNNEL_FLAG_G2C,
      sessionIdBuf: this.sessionIdBuf,
      packetSeq,
      plaintext,
    });
    try {
      this.bytesOut += packet.length;
      socket.send(packet, port, address, () => {});
      return true;
    } catch {
      return false;
    }
  }

  private stopPunchTimers(): void {
    if (this.punchTimer) {
      clearInterval(this.punchTimer);
      this.punchTimer = undefined;
    }
    if (this.punchTimeoutTimer) {
      clearTimeout(this.punchTimeoutTimer);
      this.punchTimeoutTimer = undefined;
    }
  }

  private stopKeepaliveAndLifetimeTimers(): void {
    if (this.keepaliveTimer) {
      clearInterval(this.keepaliveTimer);
      this.keepaliveTimer = undefined;
    }
    if (this.lifetimeTimer) {
      clearTimeout(this.lifetimeTimer);
      this.lifetimeTimer = undefined;
    }
  }
}
