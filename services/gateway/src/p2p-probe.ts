import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import dgram from "node:dgram";
import dns from "node:dns/promises";
import net from "node:net";
import os from "node:os";

const STUN_BINDING_REQUEST = 0x0001;
const STUN_BINDING_SUCCESS_RESPONSE = 0x0101;
const STUN_ATTR_MAPPED_ADDRESS = 0x0001;
const STUN_ATTR_XOR_MAPPED_ADDRESS = 0x0020;
const STUN_MAGIC_COOKIE = 0x2112a442;
const STUN_MAGIC_COOKIE_BYTES = Buffer.from([0x21, 0x12, 0xa4, 0x42]);

export const P2P_PROBE_MAX_CONCURRENT = 2;
export const P2P_PROBE_MAX_CLIENT_CANDIDATES = 8;
export const P2P_PROBE_MAX_STUN_SERVERS = 6;
export const P2P_PROBE_DEFAULT_STUN_PORT = 3_478;
export const P2P_PROBE_DEFAULT_WINDOW_MS = 3_500;
export const P2P_PROBE_MIN_WINDOW_MS = 1_500;
export const P2P_PROBE_MAX_WINDOW_MS = 5_000;
export const P2P_PROBE_STUN_TIMEOUT_MS = 1_200;
export const P2P_PROBE_STUN_GRACE_MS = 250;
export const P2P_PROBE_PUNCH_INTERVAL_MS = 120;
export const P2P_DNS_CACHE_TTL_MS = 10 * 60 * 1000;
export const P2P_DNS_CACHE_MAX_ENTRIES = 64;
export const P2P_DNS_LOOKUP_TIMEOUT_MS = 600;

export interface StunServerEndpoint {
  host: string;
  port: number;
}

export const DEFAULT_P2P_STUN_SERVERS: readonly StunServerEndpoint[] = [
  { host: "stun.miwifi.com", port: P2P_PROBE_DEFAULT_STUN_PORT },
  { host: "stun.chat.bilibili.com", port: P2P_PROBE_DEFAULT_STUN_PORT },
  { host: "stun.hitv.com", port: P2P_PROBE_DEFAULT_STUN_PORT },
  { host: "stun.rcodex.org", port: P2P_PROBE_DEFAULT_STUN_PORT },
];

export type P2pCandidateFamily = "ipv4" | "ipv6";
export type P2pCandidateType = "srflx" | "host";
export type P2pNatType = "cone" | "symmetric" | "unknown";

export interface P2pProbeCandidate {
  ip: string;
  port: number;
  family: P2pCandidateFamily;
  type: P2pCandidateType;
}

export interface P2pProbeRequest {
  stunHost: string;
  stunPort: number;
  stunServers?: StunServerEndpoint[];
  clientCandidates: P2pProbeCandidate[];
  timeoutMs: number;
}

export interface P2pProbeResponse {
  ok: true;
  probeId: string;
  hmacKey: string;
  punchWindowMs: number;
  stunHost: string;
  stunPort: number;
  stunOk: boolean;
  stunError?: string;
  natType: P2pNatType;
  gatewayCandidates: P2pProbeCandidate[];
}

export interface StunServersQueryResult {
  ok: boolean;
  candidates: P2pProbeCandidate[];
  natType: P2pNatType;
  responsesCount: number;
  firstServer?: StunServerEndpoint;
  error?: string;
}

export class P2pProbeError extends Error {
  constructor(
    public readonly statusCode: 400 | 429,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface P2pProbePacket {
  v: 1;
  t: "ping" | "pong";
  id: string;
  seq: number;
  ts: number;
  mac: string;
}

export function buildStunBindingRequest(txId = randomBytes(12)): {
  packet: Buffer;
  txId: Buffer;
} {
  const packet = Buffer.alloc(20);
  packet.writeUInt16BE(STUN_BINDING_REQUEST, 0);
  packet.writeUInt16BE(0, 2);
  packet.writeUInt32BE(STUN_MAGIC_COOKIE, 4);
  txId.copy(packet, 8);
  return { packet, txId };
}

export function parseStunBindingResponse(
  packet: Buffer,
  expectedTxId: Buffer,
): { ip: string; port: number; family: P2pCandidateFamily } | undefined {
  if (packet.length < 20 || expectedTxId.length !== 12) {
    return undefined;
  }
  if (packet.readUInt16BE(0) !== STUN_BINDING_SUCCESS_RESPONSE) {
    return undefined;
  }
  if (packet.readUInt32BE(4) !== STUN_MAGIC_COOKIE) {
    return undefined;
  }
  if (!packet.subarray(8, 20).equals(expectedTxId)) {
    return undefined;
  }
  const msgLength = packet.readUInt16BE(2);
  const end = Math.min(packet.length, 20 + msgLength);
  let offset = 20;
  let fallbackMapped: { ip: string; port: number; family: P2pCandidateFamily } | undefined;

  while (offset + 4 <= end) {
    const attrType = packet.readUInt16BE(offset);
    const attrLen = packet.readUInt16BE(offset + 2);
    const valueStart = offset + 4;
    if (valueStart + attrLen > end) {
      break;
    }
    if (attrType === STUN_ATTR_XOR_MAPPED_ADDRESS) {
      const decoded = decodeMappedAttribute(
        packet.subarray(valueStart, valueStart + attrLen),
        true,
        expectedTxId,
      );
      if (decoded) {
        return decoded;
      }
    } else if (attrType === STUN_ATTR_MAPPED_ADDRESS && !fallbackMapped) {
      fallbackMapped = decodeMappedAttribute(
        packet.subarray(valueStart, valueStart + attrLen),
        false,
        expectedTxId,
      );
    }
    offset = valueStart + Math.ceil(attrLen / 4) * 4;
  }
  return fallbackMapped;
}

function decodeMappedAttribute(
  value: Buffer,
  xor: boolean,
  txId: Buffer,
): { ip: string; port: number; family: P2pCandidateFamily } | undefined {
  if (value.length < 8) {
    return undefined;
  }
  const familyByte = value[1];
  const rawPort = value.readUInt16BE(2);
  const port = xor ? rawPort ^ 0x2112 : rawPort;
  if (port < 1 || port > 65_535) {
    return undefined;
  }
  if (familyByte === 0x01 && value.length >= 8) {
    const octets = Array.from({ length: 4 }, (_, i) => (
      xor ? value[4 + i]! ^ STUN_MAGIC_COOKIE_BYTES[i]! : value[4 + i]!
    ));
    return { ip: octets.join("."), port, family: "ipv4" };
  }
  if (familyByte === 0x02 && value.length >= 20) {
    const mask = Buffer.concat([STUN_MAGIC_COOKIE_BYTES, txId]);
    const bytes = Buffer.from(
      Array.from({ length: 16 }, (_, i) => (xor ? value[4 + i]! ^ mask[i]! : value[4 + i]!)),
    );
    return { ip: formatIpv6Bytes(bytes), port, family: "ipv6" };
  }
  return undefined;
}

function formatIpv6Bytes(bytes: Buffer): string {
  const groups = Array.from({ length: 8 }, (_, i) => bytes.readUInt16BE(i * 2).toString(16));
  return groups.join(":");
}

export function classifyNatType(
  mapped: readonly Pick<P2pProbeCandidate, "ip" | "port">[],
): P2pNatType {
  if (mapped.length < 2) {
    return "unknown";
  }
  const uniqueIps = new Set(mapped.map((item) => item.ip));
  const uniquePorts = new Set(mapped.map((item) => item.port));
  if (uniqueIps.size === 1 && uniquePorts.size === 1) {
    return "cone";
  }
  return "symmetric";
}

interface P2pDnsCacheEntry {
  address: string;
  expiresAt: number;
}

const p2pDnsCache = new Map<string, P2pDnsCacheEntry>();

export function clearP2pDnsCache(): void {
  p2pDnsCache.clear();
}

export function getP2pDnsCacheSize(): number {
  return p2pDnsCache.size;
}

export type P2pDnsLookupFn = (
  hostname: string,
  options: { family: 4 | 6 },
) => Promise<{ address: string }>;

/**
 * 解析 STUN 主机名并缓存 10 分钟（按 host+family 建键，最多 64 条 LRU 淘汰），
 * 单次 dns.lookup 受 600ms 硬超时保护，避免冷启动 DNS 拖尾。
 */
export async function resolveStunHostWithCache(
  host: string,
  expectedIpVersion: 4 | 6,
  options?: {
    lookupFn?: P2pDnsLookupFn;
    timeoutMs?: number;
    ttlMs?: number;
    nowMs?: () => number;
  },
): Promise<string> {
  const now = options?.nowMs ? options.nowMs() : Date.now();
  const ttlMs = options?.ttlMs ?? P2P_DNS_CACHE_TTL_MS;
  const timeoutMs = options?.timeoutMs ?? P2P_DNS_LOOKUP_TIMEOUT_MS;
  const lookupFn: P2pDnsLookupFn =
    options?.lookupFn ?? ((hostname, opts) => dns.lookup(hostname, opts));

  const cacheKey = `${host.trim().toLowerCase()}:${expectedIpVersion}`;
  const cached = p2pDnsCache.get(cacheKey);
  if (cached) {
    if (cached.expiresAt > now) {
      // 命中后刷新 LRU 顺序
      p2pDnsCache.delete(cacheKey);
      p2pDnsCache.set(cacheKey, cached);
      return cached.address;
    }
    p2pDnsCache.delete(cacheKey);
  }

  let timeoutTimer: NodeJS.Timeout | undefined;
  try {
    const resolved = await Promise.race([
      lookupFn(host, { family: expectedIpVersion }),
      new Promise<never>((_, reject) => {
        timeoutTimer = setTimeout(() => {
          reject(new Error("stun_dns_timeout"));
        }, timeoutMs);
      }),
    ]);

    if (!net.isIP(resolved.address)) {
      throw new Error("stun_dns_invalid");
    }

    if (p2pDnsCache.size >= P2P_DNS_CACHE_MAX_ENTRIES) {
      const oldestKey = p2pDnsCache.keys().next().value;
      if (oldestKey !== undefined) {
        p2pDnsCache.delete(oldestKey);
      }
    }
    p2pDnsCache.set(cacheKey, {
      address: resolved.address,
      expiresAt: now + ttlMs,
    });
    return resolved.address;
  } finally {
    if (timeoutTimer) {
      clearTimeout(timeoutTimer);
    }
  }
}

/**
 * 在同一个 UDP socket 上并发探测多个 STUN 服务器（单监听器 + txId Map 路由）：
 * - 首次命中后进入 graceMs（默认 250ms）宽限期收集其余响应即提前结束，避免被慢节点/不可达节点拖满超时；
 * - 对同一服务器重传只计 1 次有效映射，防止重复包误判 NAT 类型。
 */
export async function queryStunServersOnSocket(
  socket: dgram.Socket,
  servers: readonly StunServerEndpoint[],
  family: P2pCandidateFamily,
  timeoutMs = P2P_PROBE_STUN_TIMEOUT_MS,
  graceMs = P2P_PROBE_STUN_GRACE_MS,
): Promise<StunServersQueryResult> {
  if (servers.length === 0) {
    return {
      ok: false,
      candidates: [],
      natType: "unknown",
      responsesCount: 0,
      error: "stun_servers_empty",
    };
  }

  const expectedIpVersion = family === "ipv4" ? 4 : 6;
  interface PendingStunTarget {
    server: StunServerEndpoint;
    targetIp: string;
    txId: Buffer;
    packet: Buffer;
  }

  const resolvedTargets: PendingStunTarget[] = [];
  let lastResolveError: string | undefined;

  await Promise.all(
    servers.map(async (server) => {
      let targetIp: string;
      const literalVersion = net.isIP(server.host);
      if (literalVersion) {
        if (literalVersion !== expectedIpVersion) {
          lastResolveError = lastResolveError ?? "stun_family_mismatch";
          return;
        }
        targetIp = server.host;
      } else {
        try {
          targetIp = await resolveStunHostWithCache(server.host, expectedIpVersion);
        } catch (err) {
          const code = err instanceof Error && err.message === "stun_dns_timeout"
            ? "stun_dns_timeout"
            : "stun_dns_failed";
          lastResolveError = lastResolveError ?? code;
          return;
        }
      }
      const { packet, txId } = buildStunBindingRequest();
      resolvedTargets.push({ server, targetIp, txId, packet });
    }),
  );

  if (resolvedTargets.length === 0) {
    return {
      ok: false,
      candidates: [],
      natType: "unknown",
      responsesCount: 0,
      error: lastResolveError ?? "stun_dns_failed",
    };
  }

  const pendingByTxHex = new Map<string, PendingStunTarget>(
    resolvedTargets.map((target) => [target.txId.toString("hex"), target]),
  );

  return new Promise((resolve) => {
    let done = false;
    let retryTimer: NodeJS.Timeout | undefined;
    let graceTimer: NodeJS.Timeout | undefined;
    let timeoutTimer: NodeJS.Timeout | undefined;
    let lastSendError: string | undefined;
    const deadlineAt = Date.now() + timeoutMs;
    const responses: Array<{ server: StunServerEndpoint; candidate: P2pProbeCandidate }> = [];

    const finish = () => {
      if (done) return;
      done = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (graceTimer) clearTimeout(graceTimer);
      if (timeoutTimer) clearTimeout(timeoutTimer);
      socket.off("message", onMessage);

      const deduped: P2pProbeCandidate[] = [];
      const seen = new Set<string>();
      for (const item of responses) {
        const key = `${item.candidate.family}:${item.candidate.ip}:${item.candidate.port}`;
        if (!seen.has(key)) {
          seen.add(key);
          deduped.push(item.candidate);
        }
      }

      const natType = classifyNatType(responses.map((item) => item.candidate));
      resolve({
        ok: deduped.length > 0,
        candidates: deduped,
        natType,
        responsesCount: responses.length,
        ...(responses[0] ? { firstServer: responses[0].server } : {}),
        ...(deduped.length > 0 ? {} : { error: lastSendError ?? "stun_timeout" }),
      });
    };

    const onMessage = (msg: Buffer) => {
      if (done || msg.length < 20) return;
      const txHex = msg.subarray(8, 20).toString("hex");
      const entry = pendingByTxHex.get(txHex);
      if (!entry) return;
      const parsed = parseStunBindingResponse(msg, entry.txId);
      if (!parsed) return;

      pendingByTxHex.delete(txHex);
      responses.push({
        server: entry.server,
        candidate: {
          ip: parsed.ip,
          port: parsed.port,
          family: parsed.family,
          type: "srflx",
        },
      });

      if (pendingByTxHex.size === 0) {
        finish();
        return;
      }
      if (responses.length === 1 && !graceTimer) {
        const remainingMs = Math.max(0, deadlineAt - Date.now());
        const effectiveGrace = Math.min(graceMs, remainingMs);
        if (effectiveGrace === 0) {
          finish();
          return;
        }
        graceTimer = setTimeout(finish, effectiveGrace);
        graceTimer.unref?.();
      }
    };

    socket.on("message", onMessage);

    const sendPending = () => {
      if (done) return;
      for (const [txHex, target] of pendingByTxHex.entries()) {
        try {
          socket.send(target.packet, target.server.port, target.targetIp, (err) => {
            if (err) {
              lastSendError = lastSendError ?? "stun_send_failed";
              pendingByTxHex.delete(txHex);
              if (pendingByTxHex.size === 0) {
                finish();
              }
            }
          });
        } catch {
          lastSendError = lastSendError ?? "stun_send_failed";
          pendingByTxHex.delete(txHex);
          if (pendingByTxHex.size === 0) {
            finish();
          }
        }
      }
    };

    sendPending();
    if (!done) {
      const retryDelayMs = Math.max(100, Math.floor(timeoutMs * 0.38));
      retryTimer = setTimeout(sendPending, retryDelayMs);
      retryTimer.unref?.();

      timeoutTimer = setTimeout(finish, timeoutMs);
      timeoutTimer.unref?.();
    }
  });
}

export async function queryStunMappedAddress(input: {
  socket: dgram.Socket;
  stunHost: string;
  stunPort: number;
  family: P2pCandidateFamily;
  timeoutMs?: number;
}): Promise<
  | { ok: true; candidate: P2pProbeCandidate }
  | { ok: false; error: string }
> {
  const result = await queryStunServersOnSocket(
    input.socket,
    [{ host: input.stunHost, port: input.stunPort }],
    input.family,
    input.timeoutMs ?? P2P_PROBE_STUN_TIMEOUT_MS,
    0,
  );
  if (result.ok && result.candidates[0]) {
    return { ok: true, candidate: result.candidates[0] };
  }
  return { ok: false, error: result.error ?? "stun_timeout" };
}

export function computeP2pProbeMac(
  hmacKey: Buffer,
  v: number,
  t: "ping" | "pong",
  id: string,
  seq: number,
  ts: number,
): string {
  return createHmac("sha256", hmacKey)
    .update(`${v}|${t}|${id}|${seq}|${ts}`)
    .digest("hex")
    .slice(0, 32);
}

export function buildSignedP2pPacket(input: {
  hmacKey: Buffer;
  type: "ping" | "pong";
  probeId: string;
  seq: number;
  ts: number;
}): Buffer {
  const mac = computeP2pProbeMac(
    input.hmacKey,
    1,
    input.type,
    input.probeId,
    input.seq,
    input.ts,
  );
  const frame: P2pProbePacket = {
    v: 1,
    t: input.type,
    id: input.probeId,
    seq: input.seq,
    ts: input.ts,
    mac,
  };
  return Buffer.from(JSON.stringify(frame), "utf8");
}

export function verifySignedP2pPacket(
  raw: Buffer,
  expectedProbeId: string,
  hmacKey: Buffer,
  expectedType?: "ping" | "pong",
): P2pProbePacket | undefined {
  if (raw.length === 0 || raw.length > 512) {
    return undefined;
  }
  let decoded: unknown;
  try {
    decoded = JSON.parse(raw.toString("utf8"));
  } catch {
    return undefined;
  }
  if (!decoded || typeof decoded !== "object" || Array.isArray(decoded)) {
    return undefined;
  }
  const obj = decoded as Record<string, unknown>;
  const type = obj.t;
  if (
    obj.v !== 1
    || (type !== "ping" && type !== "pong")
    || (expectedType && type !== expectedType)
    || obj.id !== expectedProbeId
    || typeof obj.seq !== "number"
    || !Number.isSafeInteger(obj.seq)
    || obj.seq < 0
    || typeof obj.ts !== "number"
    || !Number.isSafeInteger(obj.ts)
    || obj.ts < 0
    || typeof obj.mac !== "string"
    || !/^[a-f0-9]{32}$/.test(obj.mac)
  ) {
    return undefined;
  }
  const expectedMac = computeP2pProbeMac(hmacKey, 1, type, expectedProbeId, obj.seq, obj.ts);
  const actualBuf = Buffer.from(obj.mac, "hex");
  const expectedBuf = Buffer.from(expectedMac, "hex");
  if (actualBuf.length !== expectedBuf.length || !timingSafeEqual(actualBuf, expectedBuf)) {
    return undefined;
  }
  return {
    v: 1,
    t: type,
    id: expectedProbeId,
    seq: obj.seq,
    ts: obj.ts,
    mac: obj.mac,
  };
}

function parseValidStunHost(
  raw: unknown,
  createError: (code: string, message: string) => Error = (code, msg) =>
    new P2pProbeError(400, code, msg),
  errorCode = "p2p_probe_invalid_request",
): string {
  if (typeof raw !== "string") {
    throw createError(errorCode, "stunHost 必须为字符串。");
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 253 || /[\s/\\]/.test(trimmed)) {
    throw createError(errorCode, "stunHost 格式无效。");
  }
  return trimmed;
}

function parseValidStunPort(
  raw: unknown,
  createError: (code: string, message: string) => Error = (code, msg) =>
    new P2pProbeError(400, code, msg),
  errorCode = "p2p_probe_invalid_request",
): number {
  if (raw === undefined) {
    return P2P_PROBE_DEFAULT_STUN_PORT;
  }
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 1 || raw > 65_535) {
    throw createError(errorCode, "stunPort 必须为 1~65535 的整数。");
  }
  return raw;
}

/**
 * 解析并去重 STUN 服务器列表，供 P2P 探测与 P2P 隧道复用。
 */
export function parseStunServersList(
  record: Record<string, unknown>,
  options?: {
    defaultStunHost?: string;
    errorCode?: string;
    createError?: (code: string, message: string) => Error;
  },
): StunServerEndpoint[] {
  const errorCode = options?.errorCode ?? "p2p_probe_invalid_request";
  const createError =
    options?.createError ?? ((code, msg) => new P2pProbeError(400, code, msg));

  if (record.stunServers !== undefined) {
    if (!Array.isArray(record.stunServers) || record.stunServers.length === 0) {
      throw createError(errorCode, "stunServers 必须为非空数组。");
    }
    if (record.stunServers.length > P2P_PROBE_MAX_STUN_SERVERS) {
      throw createError(errorCode, `stunServers 最多允许 ${P2P_PROBE_MAX_STUN_SERVERS} 项。`);
    }
    const deduped: StunServerEndpoint[] = [];
    const seen = new Set<string>();
    for (const item of record.stunServers) {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        throw createError(errorCode, "stunServers 项格式无效。");
      }
      const entry = item as Record<string, unknown>;
      const host = parseValidStunHost(entry.host, createError, errorCode);
      const port = parseValidStunPort(entry.port, createError, errorCode);
      const key = `${host.toLowerCase()}:${port}`;
      if (!seen.has(key)) {
        seen.add(key);
        deduped.push({ host, port });
      }
    }
    return deduped;
  }
  if (record.stunHost !== undefined) {
    const host = parseValidStunHost(record.stunHost, createError, errorCode);
    const port = parseValidStunPort(record.stunPort, createError, errorCode);
    return [{ host, port }];
  }
  if (options?.defaultStunHost?.trim()) {
    const host = parseValidStunHost(options.defaultStunHost, createError, errorCode);
    const port = parseValidStunPort(record.stunPort, createError, errorCode);
    return [{ host, port }];
  }
  return DEFAULT_P2P_STUN_SERVERS.map((s) => ({ ...s }));
}

/**
 * 解析并校验客户端 P2P 候选地址列表，拦截非法/未指定/组播/广播 IP。
 */
export function parseClientCandidatesList(
  rawCandidates: unknown,
  options?: {
    errorCode?: string;
    createError?: (code: string, message: string) => Error;
  },
): P2pProbeCandidate[] {
  const errorCode = options?.errorCode ?? "p2p_probe_invalid_request";
  const createError =
    options?.createError ?? ((code, msg) => new P2pProbeError(400, code, msg));

  if (!Array.isArray(rawCandidates)) {
    throw createError(errorCode, "clientCandidates 必须为数组。");
  }
  if (rawCandidates.length > P2P_PROBE_MAX_CLIENT_CANDIDATES) {
    throw createError(
      errorCode,
      `clientCandidates 最多允许 ${P2P_PROBE_MAX_CLIENT_CANDIDATES} 个候选地址。`,
    );
  }

  const clientCandidates: P2pProbeCandidate[] = [];
  for (const item of rawCandidates) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw createError(errorCode, "候选地址格式无效。");
    }
    const c = item as Record<string, unknown>;
    if (c.family !== "ipv4" && c.family !== "ipv6") {
      throw createError(errorCode, "候选地址 family 仅支持 ipv4 或 ipv6。");
    }
    if (c.type !== "srflx" && c.type !== "host") {
      throw createError(errorCode, "候选地址 type 仅支持 srflx 或 host。");
    }
    if (typeof c.port !== "number" || !Number.isInteger(c.port) || c.port < 1 || c.port > 65_535) {
      throw createError(errorCode, "候选地址端口无效。");
    }
    const ip = typeof c.ip === "string" ? c.ip.trim() : "";
    if (!isAllowedCandidateIp(ip, c.family)) {
      throw createError(errorCode, "候选地址包含非法、未指定或组播/广播 IP。");
    }
    clientCandidates.push({
      ip,
      port: c.port,
      family: c.family,
      type: c.type,
    });
  }
  return clientCandidates;
}

export function summarizeCandidatesForLog(candidates: readonly P2pProbeCandidate[]): {
  total: number;
  ipv4: number;
  ipv6: number;
  srflx: number;
  host: number;
} {
  let ipv4 = 0;
  let ipv6 = 0;
  let srflx = 0;
  let host = 0;
  for (const c of candidates) {
    if (c.family === "ipv4") ipv4 += 1;
    else ipv6 += 1;
    if (c.type === "srflx") srflx += 1;
    else host += 1;
  }
  return { total: candidates.length, ipv4, ipv6, srflx, host };
}

export function parseP2pProbeRequest(
  body: unknown,
  defaultStunHost?: string,
): P2pProbeRequest {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new P2pProbeError(400, "p2p_probe_invalid_request", "请求体必须为 JSON 对象。");
  }
  const record = body as Record<string, unknown>;

  const stunServers = parseStunServersList(record, { defaultStunHost });
  const stunHost = stunServers[0]!.host;
  const stunPort = stunServers[0]!.port;

  let timeoutMs = P2P_PROBE_DEFAULT_WINDOW_MS;
  if (record.timeoutMs !== undefined) {
    if (typeof record.timeoutMs !== "number" || !Number.isFinite(record.timeoutMs)) {
      throw new P2pProbeError(400, "p2p_probe_invalid_request", "timeoutMs 必须为有限数字。");
    }
    timeoutMs = Math.min(
      P2P_PROBE_MAX_WINDOW_MS,
      Math.max(P2P_PROBE_MIN_WINDOW_MS, Math.trunc(record.timeoutMs)),
    );
  }

  const clientCandidates = parseClientCandidatesList(record.clientCandidates);

  return { stunHost, stunPort, stunServers, clientCandidates, timeoutMs };
}

export function isAllowedCandidateIp(ip: string, family: P2pCandidateFamily): boolean {
  if (!ip) return false;
  if (family === "ipv4") {
    if (!net.isIPv4(ip)) return false;
    const octets = ip.split(".").map((n) => Number.parseInt(n, 10));
    const first = octets[0]!;
    // 拒绝 0.0.0.0/8（未指定）、224.0.0.0/4（组播）及 240.0.0.0/4（含 255.255.255.255 广播）
    if (first === 0 || first >= 224) {
      return false;
    }
    return true;
  }

  const clean = ip.split("%")[0]?.trim() ?? "";
  if (!net.isIPv6(clean)) return false;
  const lower = clean.toLowerCase();
  if (lower.startsWith("::ffff:")) {
    const mappedV4 = lower.slice(7);
    if (net.isIPv4(mappedV4)) {
      return isAllowedCandidateIp(mappedV4, "ipv4");
    }
  }
  const bytes = parseIpv6ToBytes(clean);
  if (!bytes) return false;
  // 拒绝 ::（全 0 未指定）与 ff00::/8（组播）
  if (bytes.every((b) => b === 0) || bytes[0] === 0xff) {
    return false;
  }
  return true;
}

function parseIpv6ToBytes(ip: string): Buffer | undefined {
  const clean = ip.split("%")[0]?.trim() ?? "";
  if (!net.isIPv6(clean)) return undefined;
  let work = clean;
  let tailGroups: number[] = [];
  const lastColon = work.lastIndexOf(":");
  if (lastColon >= 0 && work.slice(lastColon + 1).includes(".")) {
    const v4Parts = work.slice(lastColon + 1).split(".").map((n) => Number.parseInt(n, 10));
    if (v4Parts.length !== 4) return undefined;
    tailGroups = [(v4Parts[0]! << 8) | v4Parts[1]!, (v4Parts[2]! << 8) | v4Parts[3]!];
    work = `${work.slice(0, lastColon)}${work.slice(0, lastColon).endsWith(":") ? ":" : ""}`;
    if (work === ":") work = "::";
  }
  const dblIndex = work.indexOf("::");
  let head: string[] = [];
  let tail: string[] = [];
  if (dblIndex >= 0) {
    const left = work.slice(0, dblIndex);
    const right = work.slice(dblIndex + 2);
    head = left ? left.split(":") : [];
    tail = right ? right.split(":") : [];
  } else {
    head = work.split(":");
  }
  const totalProvided = head.length + tail.length + tailGroups.length;
  if ((dblIndex < 0 && totalProvided !== 8) || totalProvided > 8) return undefined;
  const zeroFill = dblIndex >= 0 ? 8 - totalProvided : 0;
  const groups = [
    ...head.map((g) => Number.parseInt(g, 16)),
    ...Array<number>(zeroFill).fill(0),
    ...tail.map((g) => Number.parseInt(g, 16)),
    ...tailGroups,
  ];
  if (groups.length !== 8 || groups.some((g) => !Number.isInteger(g) || g < 0 || g > 0xffff)) {
    return undefined;
  }
  const buf = Buffer.alloc(16);
  for (let i = 0; i < 8; i += 1) {
    buf.writeUInt16BE(groups[i]!, i * 2);
  }
  return buf;
}

interface ActiveProbeHandle {
  cleanup: () => void;
}

export class P2pProbeCoordinator {
  private readonly activeProbes = new Map<string, ActiveProbeHandle>();

  constructor(
    private readonly maxConcurrent = P2P_PROBE_MAX_CONCURRENT,
    private readonly stunTimeoutMs = P2P_PROBE_STUN_TIMEOUT_MS,
    private readonly punchIntervalMs = P2P_PROBE_PUNCH_INTERVAL_MS,
    private readonly stunGraceMs = P2P_PROBE_STUN_GRACE_MS,
  ) {}

  get activeCount(): number {
    return this.activeProbes.size;
  }

  async startProbe(request: P2pProbeRequest): Promise<P2pProbeResponse> {
    if (this.activeProbes.size >= this.maxConcurrent) {
      throw new P2pProbeError(429, "p2p_probe_busy", "P2P 探测并发已达上限，请稍后再试。");
    }

    const startedAt = Date.now();
    const probeId = randomBytes(16).toString("hex");
    const hmacKeyBuf = randomBytes(32);
    const hmacKey = hmacKeyBuf.toString("hex");

    let udp4: dgram.Socket | undefined;
    let udp6: dgram.Socket | undefined;
    let punchTimer: NodeJS.Timeout | undefined;
    let windowTimer: NodeJS.Timeout | undefined;
    let cleaned = false;
    let pingsReceived = 0;

    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      this.activeProbes.delete(probeId);
      if (punchTimer) clearInterval(punchTimer);
      if (windowTimer) clearTimeout(windowTimer);
      closeDgramSafely(udp4);
      closeDgramSafely(udp6);
      console.info(
        "[p2p-probe]",
        JSON.stringify({
          event: "probe_closed",
          probeId,
          pingsReceived,
          elapsedMs: Date.now() - startedAt,
        }),
      );
    };

    // 在进入任何异步步骤前占住并发槽，防止并发请求穿透上限。
    this.activeProbes.set(probeId, { cleanup });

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

      const attachMessageHandler = (socket: dgram.Socket, family: P2pCandidateFamily) => {
        socket.on("message", (msg, rinfo) => {
          const ping = verifySignedP2pPacket(msg, probeId, hmacKeyBuf, "ping");
          if (!ping) {
            return;
          }
          pingsReceived += 1;
          if (pingsReceived === 1) {
            console.info(
              "[p2p-probe]",
              JSON.stringify({
                event: "probe_hit",
                probeId,
                peerFamily: family,
                elapsedMs: Date.now() - startedAt,
              }),
            );
          }
          const pong = buildSignedP2pPacket({
            hmacKey: hmacKeyBuf,
            type: "pong",
            probeId,
            seq: ping.seq,
            ts: ping.ts,
          });
          socket.send(pong, rinfo.port, rinfo.address, () => {});
        });
        socket.on("error", () => {});
      };

      attachMessageHandler(udp4, "ipv4");
      if (udp6) attachMessageHandler(udp6, "ipv6");

      const stunQueries: Array<{
        family: P2pCandidateFamily;
        promise: Promise<StunServersQueryResult>;
      }> = [];
      const servers =
        Array.isArray(request.stunServers) && request.stunServers.length > 0
          ? request.stunServers
          : [{ host: request.stunHost, port: request.stunPort }];
      const v4Servers = servers.filter((s) => net.isIP(s.host) !== 6);
      const v6Servers = servers.filter((s) => net.isIP(s.host) !== 4);

      if (v4Servers.length > 0) {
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
      if (udp6 && v6Servers.length > 0) {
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

      const gatewayCandidates: P2pProbeCandidate[] = [];
      const seen = new Set<string>();
      const pushCandidate = (candidate: P2pProbeCandidate) => {
        const key = `${candidate.family}:${candidate.ip}:${candidate.port}`;
        if (!seen.has(key)) {
          seen.add(key);
          gatewayCandidates.push(candidate);
        }
      };

      let stunOk = false;
      let firstStunError: string | undefined;
      let firstSuccessServer: StunServerEndpoint | undefined;
      let natType: P2pNatType = "unknown";

      for (const { family, result } of settledStun) {
        if (result.ok) {
          stunOk = true;
          if (!firstSuccessServer && result.firstServer) {
            firstSuccessServer = result.firstServer;
          }
          for (const candidate of result.candidates) {
            pushCandidate(candidate);
          }
          if (natType === "unknown" && result.natType !== "unknown") {
            natType = result.natType;
          } else if (family === "ipv4" && result.natType !== "unknown") {
            natType = result.natType;
          }
        } else if (!firstStunError) {
          firstStunError = result.error;
        }
      }

      const v4Port = udp4.address().port;
      const v6Port = udp6?.address().port;
      for (const hostCandidate of collectLocalHostCandidates(v4Port, v6Port)) {
        pushCandidate(hostCandidate);
      }

      let seq = 0;
      const sendPunchBurst = () => {
        if (cleaned) return;
        const ts = Date.now();
        for (const candidate of request.clientCandidates) {
          const targetSocket = candidate.family === "ipv4" ? udp4 : udp6;
          if (!targetSocket) continue;
          seq += 1;
          const pingPacket = buildSignedP2pPacket({
            hmacKey: hmacKeyBuf,
            type: "ping",
            probeId,
            seq,
            ts,
          });
          try {
            targetSocket.send(pingPacket, candidate.port, candidate.ip, () => {});
          } catch {
            // 单次发包异常不影响其余候选地址
          }
        }
      };

      if (request.clientCandidates.length > 0) {
        sendPunchBurst();
        punchTimer = setInterval(sendPunchBurst, this.punchIntervalMs);
        punchTimer.unref?.();
      }

      windowTimer = setTimeout(cleanup, request.timeoutMs);
      windowTimer.unref?.();

      console.info(
        "[p2p-probe]",
        JSON.stringify({
          event: "probe_started",
          probeId,
          stunOk,
          ...(stunOk ? {} : { stunError: firstStunError ?? "stun_failed" }),
          natType,
          stunHost: firstSuccessServer?.host ?? request.stunHost,
          gatewayCandidates: summarizeCandidatesForLog(gatewayCandidates),
          clientCandidates: summarizeCandidatesForLog(request.clientCandidates),
          punchWindowMs: request.timeoutMs,
          elapsedMs: Date.now() - startedAt,
        }),
      );

      return {
        ok: true,
        probeId,
        hmacKey,
        punchWindowMs: request.timeoutMs,
        stunHost: firstSuccessServer?.host ?? request.stunHost,
        stunPort: firstSuccessServer?.port ?? request.stunPort,
        stunOk,
        ...(stunOk ? {} : { stunError: firstStunError ?? "stun_failed" }),
        natType,
        gatewayCandidates,
      };
    } catch (error) {
      cleanup();
      throw error;
    }
  }

  disposeAll(): void {
    for (const handle of [...this.activeProbes.values()]) {
      handle.cleanup();
    }
  }
}

export const defaultP2pProbeCoordinator = new P2pProbeCoordinator();

export function collectLocalHostCandidates(
  ipv4Port: number,
  ipv6Port?: number,
): P2pProbeCandidate[] {
  const results: P2pProbeCandidate[] = [];
  const interfaces = os.networkInterfaces();
  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.internal) continue;
      if (entry.family === "IPv4") {
        if (entry.address.startsWith("169.254.") || !isAllowedCandidateIp(entry.address, "ipv4")) {
          continue;
        }
        results.push({ ip: entry.address, port: ipv4Port, family: "ipv4", type: "host" });
      } else if (entry.family === "IPv6" && ipv6Port !== undefined) {
        const clean = entry.address.split("%")[0]?.trim() ?? "";
        if (
          !clean
          || clean.toLowerCase().startsWith("fe80:")
          || !isAllowedCandidateIp(clean, "ipv6")
        ) {
          continue;
        }
        results.push({ ip: clean, port: ipv6Port, family: "ipv6", type: "host" });
      }
    }
  }
  return results;
}

export function bindDgramZero(socket: dgram.Socket, host: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (err: Error) => {
      socket.off("listening", onListening);
      reject(err);
    };
    const onListening = () => {
      socket.off("error", onError);
      resolve();
    };
    socket.once("error", onError);
    socket.once("listening", onListening);
    socket.bind(0, host);
  });
}

export function closeDgramSafely(socket: dgram.Socket | undefined): void {
  if (!socket) return;
  try {
    socket.close();
  } catch {
    // ignore already closed
  }
}
