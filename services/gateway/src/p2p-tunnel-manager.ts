import { randomBytes } from "node:crypto";
import dgram from "node:dgram";
import net from "node:net";
import {
  bindDgramZero,
  closeDgramSafely,
  collectLocalHostCandidates,
  type P2pCandidateFamily,
  type P2pNatType,
  type P2pProbeCandidate,
  parseClientCandidatesList,
  parseStunServersList,
  queryStunServersOnSocket,
  type StunServerEndpoint,
  type StunServersQueryResult,
  summarizeCandidatesForLog,
} from "./p2p-probe.js";
import {
  deriveTunnelSessionKeys,
  deriveX25519SharedSecret,
  generateX25519KeyPair,
  P2P_TUNNEL_SESSION_ID_BYTES,
  P2pGoawayReason,
  parseX25519PublicKeyB64,
} from "./p2p-tunnel-protocol.js";
import {
  P2P_TUNNEL_DEFAULT_IDLE_TIMEOUT_MS,
  P2P_TUNNEL_DEFAULT_KEEPALIVE_INTERVAL_MS,
  P2P_TUNNEL_DEFAULT_MAX_LIFETIME_MS,
  P2pTunnelSession,
  type P2pTunnelSessionMetrics,
  type P2pTunnelSessionOptions,
} from "./p2p-tunnel-session.js";

export const P2P_TUNNEL_MAX_CONCURRENT_SESSIONS = 4;
export const P2P_TUNNEL_DEFAULT_OFFER_TIMEOUT_MS = 6_000;
export const P2P_TUNNEL_MIN_OFFER_TIMEOUT_MS = 1_500;
export const P2P_TUNNEL_MAX_OFFER_TIMEOUT_MS = 15_000;
export const P2P_TUNNEL_STUN_TIMEOUT_MS = 1_200;
export const P2P_TUNNEL_STUN_GRACE_MS = 250;

export class P2pTunnelError extends Error {
  constructor(
    public readonly statusCode: 400 | 429 | 502,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const SESSION_ID_HEX_RE = /^[0-9a-f]{16}$/;

export interface P2pTunnelOfferRequest {
  clientPublicKeyRaw: Buffer;
  stunServers: StunServerEndpoint[];
  clientCandidates: P2pProbeCandidate[];
  timeoutMs: number;
  replaceSessionId?: string;
}

export interface P2pTunnelOfferResponse {
  sessionId: string;
  gatewayPublicKeyB64: string;
  expiresAt: number;
  keepaliveIntervalMs: number;
  idleTimeoutMs: number;
  natType: P2pNatType;
  gatewayCandidates: P2pProbeCandidate[];
}

export interface P2pTunnelStatusResponse {
  activeCount: number;
  maxSessions: number;
  sessions: P2pTunnelSessionMetrics[];
}

export interface P2pTunnelManagerOptions {
  maxSessions?: number;
  stunTimeoutMs?: number;
  stunGraceMs?: number;
  collectHostCandidates?: (ipv4Port: number, ipv6Port?: number) => P2pProbeCandidate[];
  sessionDefaults?: Omit<Partial<P2pTunnelSessionOptions>, "targetPort" | "timeoutMs" | "onClosed">;
}

export function parseP2pTunnelOfferRequest(body: unknown): P2pTunnelOfferRequest {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new P2pTunnelError(400, "p2p_tunnel_invalid_request", "请求体必须为 JSON 对象。");
  }
  const record = body as Record<string, unknown>;

  if (typeof record.clientPublicKeyB64 !== "string") {
    throw new P2pTunnelError(
      400,
      "p2p_tunnel_invalid_request",
      "clientPublicKeyB64 必须为 Base64 字符串。",
    );
  }
  let clientPublicKeyRaw: Buffer;
  try {
    clientPublicKeyRaw = parseX25519PublicKeyB64(record.clientPublicKeyB64);
  } catch (err) {
    throw new P2pTunnelError(
      400,
      "p2p_tunnel_invalid_request",
      err instanceof Error ? err.message : "clientPublicKeyB64 格式无效。",
    );
  }

  const createBadRequest = (code: string, message: string) =>
    new P2pTunnelError(400, code, message);

  const stunServers = parseStunServersList(record, {
    errorCode: "p2p_tunnel_invalid_request",
    createError: createBadRequest,
  });

  const clientCandidates = parseClientCandidatesList(record.clientCandidates, {
    errorCode: "p2p_tunnel_invalid_request",
    createError: createBadRequest,
  });

  let timeoutMs = P2P_TUNNEL_DEFAULT_OFFER_TIMEOUT_MS;
  if (record.timeoutMs !== undefined) {
    if (typeof record.timeoutMs !== "number" || !Number.isFinite(record.timeoutMs)) {
      throw new P2pTunnelError(400, "p2p_tunnel_invalid_request", "timeoutMs 必须为有限数字。");
    }
    timeoutMs = Math.min(
      P2P_TUNNEL_MAX_OFFER_TIMEOUT_MS,
      Math.max(P2P_TUNNEL_MIN_OFFER_TIMEOUT_MS, Math.trunc(record.timeoutMs)),
    );
  }

  let replaceSessionId: string | undefined;
  if (record.replaceSessionId !== undefined && record.replaceSessionId !== null) {
    if (typeof record.replaceSessionId !== "string") {
      throw new P2pTunnelError(
        400,
        "p2p_tunnel_invalid_request",
        "replaceSessionId 必须为字符串。",
      );
    }
    const trimmed = record.replaceSessionId.trim();
    if (trimmed.length > 0) {
      if (!SESSION_ID_HEX_RE.test(trimmed)) {
        throw new P2pTunnelError(
          400,
          "p2p_tunnel_invalid_request",
          "replaceSessionId 必须为 16 位小写十六进制字符串。",
        );
      }
      replaceSessionId = trimmed;
    }
  }

  return {
    clientPublicKeyRaw,
    stunServers,
    clientCandidates,
    timeoutMs,
    ...(replaceSessionId ? { replaceSessionId } : {}),
  };
}

export class P2pTunnelManager {
  private readonly sessions = new Map<string, P2pTunnelSession>();
  private readonly pendingReservations = new Set<string>();
  private readonly maxSessions: number;
  private readonly stunTimeoutMs: number;
  private readonly stunGraceMs: number;
  private readonly collectHostCandidates: (
    ipv4Port: number,
    ipv6Port?: number,
  ) => P2pProbeCandidate[];
  private readonly sessionDefaults: P2pTunnelManagerOptions["sessionDefaults"];

  constructor(options?: P2pTunnelManagerOptions) {
    this.maxSessions = options?.maxSessions ?? P2P_TUNNEL_MAX_CONCURRENT_SESSIONS;
    this.stunTimeoutMs = options?.stunTimeoutMs ?? P2P_TUNNEL_STUN_TIMEOUT_MS;
    this.stunGraceMs = options?.stunGraceMs ?? P2P_TUNNEL_STUN_GRACE_MS;
    this.collectHostCandidates = options?.collectHostCandidates ?? collectLocalHostCandidates;
    this.sessionDefaults = options?.sessionDefaults;
  }

  get activeCount(): number {
    this.pruneExpiredOrClosed();
    return this.sessions.size;
  }

  getSession(sessionId: string): P2pTunnelSession | undefined {
    return this.sessions.get(sessionId);
  }

  async createOffer(
    request: P2pTunnelOfferRequest,
    targetPort: number,
  ): Promise<P2pTunnelOfferResponse> {
    if (!Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65_535) {
      throw new P2pTunnelError(400, "p2p_tunnel_invalid_request", "Gateway 本地端口无效。");
    }

    const startedAt = Date.now();
    this.pruneExpiredOrClosed();
    let replacedOldSession = false;
    if (request.replaceSessionId) {
      replacedOldSession = this.closeSession(request.replaceSessionId);
    }
    if (this.sessions.size + this.pendingReservations.size >= this.maxSessions) {
      throw new P2pTunnelError(
        429,
        "p2p_tunnel_busy",
        "P2P 隧道并发已达上限，请稍后再试。",
      );
    }

    const sessionIdBuf = randomBytes(P2P_TUNNEL_SESSION_ID_BYTES);
    const sessionId = sessionIdBuf.toString("hex");
    // 在任何异步 STUN I/O 前占用并发槽位，避免并发请求穿透上限。
    this.pendingReservations.add(sessionId);

    let udp4: dgram.Socket | undefined;
    let udp6: dgram.Socket | undefined;
    let handedOff = false;

    try {
      const keyPair = generateX25519KeyPair();
      const sharedSecret = deriveX25519SharedSecret(
        keyPair.privateKey,
        request.clientPublicKeyRaw,
      );
      const sessionKeys = deriveTunnelSessionKeys(sharedSecret, sessionId);

      udp4 = dgram.createSocket("udp4");
      await bindDgramZero(udp4, "0.0.0.0");

      const candidateUdp6 = dgram.createSocket({ type: "udp6", ipv6Only: true });
      try {
        await bindDgramZero(candidateUdp6, "::");
        udp6 = candidateUdp6;
      } catch {
        closeDgramSafely(candidateUdp6);
      }

      const v4Port = udp4.address().port;
      const v6Port = udp6?.address().port;
      const localHostCandidates = this.collectHostCandidates(v4Port, v6Port);

      const gatewayCandidates: P2pProbeCandidate[] = [];
      const seen = new Set<string>();
      const pushCandidate = (candidate: P2pProbeCandidate) => {
        const key = `${candidate.family}:${candidate.ip}:${candidate.port}`;
        if (!seen.has(key)) {
          seen.add(key);
          gatewayCandidates.push(candidate);
        }
      };

      const skipStunForDualPublicIpv6 =
        hasPublicIpv6Candidate(request.clientCandidates)
        && hasPublicIpv6Candidate(localHostCandidates);

      let stunOk = false;
      let stunSkipped = false;
      let natType: P2pNatType = "unknown";

      if (skipStunForDualPublicIpv6) {
        // 双端均具备公网 IPv6 直连条件时跳过 STUN，消除冷启动拖尾。
        stunSkipped = true;
      } else {
        const hasClientCandidates = request.clientCandidates.length > 0;
        const clientHasIpv4 =
          !hasClientCandidates || request.clientCandidates.some((c) => c.family === "ipv4");
        const clientHasIpv6 =
          !hasClientCandidates || request.clientCandidates.some((c) => c.family === "ipv6");

        const stunQueries: Array<{
          family: P2pCandidateFamily;
          promise: Promise<StunServersQueryResult>;
        }> = [];
        const v4Servers = request.stunServers.filter((s) => net.isIP(s.host) !== 6);
        const v6Servers = request.stunServers.filter((s) => net.isIP(s.host) !== 4);

        if (clientHasIpv4 && v4Servers.length > 0) {
          stunQueries.push({
            family: "ipv4",
            promise: queryStunServersOnSocket(
              udp4,
              v4Servers,
              "ipv4",
              this.stunTimeoutMs,
              this.stunGraceMs,
            ),
          });
        }
        if (clientHasIpv6 && udp6 && v6Servers.length > 0) {
          stunQueries.push({
            family: "ipv6",
            promise: queryStunServersOnSocket(
              udp6,
              v6Servers,
              "ipv6",
              this.stunTimeoutMs,
              this.stunGraceMs,
            ),
          });
        }

        const settledStun = await Promise.all(
          stunQueries.map(async (q) => ({ family: q.family, result: await q.promise })),
        );

        for (const { family, result } of settledStun) {
          if (result.ok) {
            stunOk = true;
            for (const candidate of result.candidates) {
              pushCandidate(candidate);
            }
            if (natType === "unknown" && result.natType !== "unknown") {
              natType = result.natType;
            } else if (family === "ipv4" && result.natType !== "unknown") {
              natType = result.natType;
            }
          }
        }
      }

      for (const hostCandidate of localHostCandidates) {
        pushCandidate(hostCandidate);
      }

      if (!stunOk && !hasPublicCandidate(gatewayCandidates)) {
        throw new P2pTunnelError(
          502,
          "p2p_tunnel_stun_failed",
          "STUN 探测失败且未检测到可用公网候选地址。",
        );
      }

      const keepaliveIntervalMs =
        this.sessionDefaults?.keepaliveIntervalMs ?? P2P_TUNNEL_DEFAULT_KEEPALIVE_INTERVAL_MS;
      const idleTimeoutMs =
        this.sessionDefaults?.idleTimeoutMs ?? P2P_TUNNEL_DEFAULT_IDLE_TIMEOUT_MS;
      const maxLifetimeMs =
        this.sessionDefaults?.maxLifetimeMs ?? P2P_TUNNEL_DEFAULT_MAX_LIFETIME_MS;

      const session = new P2pTunnelSession(
        sessionId,
        sessionIdBuf,
        sessionKeys,
        { udp4, udp6 },
        request.clientCandidates,
        {
          ...this.sessionDefaults,
          targetPort,
          timeoutMs: request.timeoutMs,
          keepaliveIntervalMs,
          idleTimeoutMs,
          maxLifetimeMs,
          onClosed: (closedId) => {
            if (this.sessions.get(closedId) === session) {
              this.sessions.delete(closedId);
            }
          },
        },
      );

      handedOff = true;
      this.pendingReservations.delete(sessionId);
      this.sessions.set(sessionId, session);
      session.startPunching();

      console.info(
        "[p2p-tunnel]",
        JSON.stringify({
          event: "offer_created",
          sessionId,
          replacedOldSession,
          natType,
          stunOk,
          stunSkipped,
          gatewayCandidates: summarizeCandidatesForLog(gatewayCandidates),
          clientCandidates: summarizeCandidatesForLog(request.clientCandidates),
          timeoutMs: request.timeoutMs,
          elapsedMs: Date.now() - startedAt,
        }),
      );

      return {
        sessionId,
        gatewayPublicKeyB64: keyPair.publicKeyB64,
        expiresAt: session.expiresAt,
        keepaliveIntervalMs,
        idleTimeoutMs,
        natType,
        gatewayCandidates,
      };
    } catch (error) {
      this.pendingReservations.delete(sessionId);
      if (!handedOff) {
        closeDgramSafely(udp4);
        closeDgramSafely(udp6);
      }
      if (error instanceof P2pTunnelError) {
        throw error;
      }
      throw new P2pTunnelError(
        400,
        "p2p_tunnel_invalid_request",
        error instanceof Error ? error.message : "创建 P2P 隧道失败。",
      );
    }
  }

  closeSession(sessionId: string): boolean {
    const session = this.sessions.get(sessionId);
    if (!session) {
      return false;
    }
    this.sessions.delete(sessionId);
    session.closeWithGoaway(P2pGoawayReason.CLIENT_CLOSE, "client_close");
    return true;
  }

  getStatus(): P2pTunnelStatusResponse {
    this.pruneExpiredOrClosed();
    return {
      activeCount: this.sessions.size,
      maxSessions: this.maxSessions,
      sessions: [...this.sessions.values()].map((s) => s.getMetrics()),
    };
  }

  disposeAll(): void {
    this.pendingReservations.clear();
    for (const session of [...this.sessions.values()]) {
      session.closeImmediate("server_shutdown", P2pGoawayReason.SERVER_SHUTDOWN);
    }
    this.sessions.clear();
  }

  private pruneExpiredOrClosed(): void {
    const now = Date.now();
    const idleTimeoutMs =
      this.sessionDefaults?.idleTimeoutMs ?? P2P_TUNNEL_DEFAULT_IDLE_TIMEOUT_MS;
    for (const [id, session] of this.sessions.entries()) {
      if (session.state === "closed") {
        this.sessions.delete(id);
      } else if (now >= session.expiresAt) {
        this.sessions.delete(id);
        session.closeWithGoaway(P2pGoawayReason.EXPIRED, "expired");
      } else if (
        session.state === "connected"
        && now - session.lastActivityAt >= idleTimeoutMs
      ) {
        this.sessions.delete(id);
        session.closeWithGoaway(P2pGoawayReason.IDLE_TIMEOUT, "idle_timeout");
      }
    }
  }
}

function isPublicIpv6Address(ip: string): boolean {
  const lower = ip.toLowerCase();
  return (
    lower !== "::1"
    && !lower.startsWith("fe80:")
    && !lower.startsWith("fc")
    && !lower.startsWith("fd")
    && !lower.startsWith("::ffff:")
  );
}

export function hasPublicIpv6Candidate(candidates: readonly P2pProbeCandidate[]): boolean {
  return candidates.some((c) => c.family === "ipv6" && isPublicIpv6Address(c.ip));
}

function hasPublicCandidate(candidates: readonly P2pProbeCandidate[]): boolean {
  for (const c of candidates) {
    if (c.type === "srflx") {
      return true;
    }
    if (c.family === "ipv6") {
      if (isPublicIpv6Address(c.ip)) {
        return true;
      }
    } else if (c.family === "ipv4") {
      const parts = c.ip.split(".").map((n) => Number.parseInt(n, 10));
      const a = parts[0] ?? 0;
      const b = parts[1] ?? 0;
      const isPrivate =
        a === 10
        || a === 127
        || (a === 172 && b >= 16 && b <= 31)
        || (a === 192 && b === 168)
        || (a === 169 && b === 254)
        || (a === 100 && b >= 64 && b <= 127);
      if (!isPrivate) {
        return true;
      }
    }
  }
  return false;
}

export const defaultP2pTunnelManager = new P2pTunnelManager();
