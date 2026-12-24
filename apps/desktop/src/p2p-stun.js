import { randomBytes } from "node:crypto";
import dns from "node:dns/promises";
import net from "node:net";
import os from "node:os";

const STUN_BINDING_REQUEST = 0x0001;
const STUN_BINDING_SUCCESS_RESPONSE = 0x0101;
const STUN_ATTR_MAPPED_ADDRESS = 0x0001;
const STUN_ATTR_XOR_MAPPED_ADDRESS = 0x0020;
const STUN_MAGIC_COOKIE = 0x2112a442;
const STUN_MAGIC_COOKIE_BYTES = Buffer.from([0x21, 0x12, 0xa4, 0x42]);

export const P2P_STUN_DEFAULT_PORT = 3478;
export const P2P_STUN_TIMEOUT_MS = 1200;
export const P2P_STUN_GRACE_MS = 250;
export const P2P_STUN_DNS_CACHE_TTL_MS = 10 * 60 * 1000;
export const P2P_STUN_DNS_CACHE_MAX_ENTRIES = 64;
export const P2P_STUN_DNS_TIMEOUT_MS = 600;
export const P2P_MAX_CLIENT_CANDIDATES = 8;

export const DEFAULT_P2P_STUN_SERVERS = Object.freeze([
  Object.freeze({ host: "stun.hitv.com", port: P2P_STUN_DEFAULT_PORT }),
  Object.freeze({ host: "stun.chat.bilibili.com", port: P2P_STUN_DEFAULT_PORT }),
  Object.freeze({ host: "stun.miwifi.com", port: P2P_STUN_DEFAULT_PORT }),
  Object.freeze({ host: "relay.rcodex.org", port: P2P_STUN_DEFAULT_PORT }),
]);

const stunDnsCache = new Map();

export function clearStunDnsCache() {
  stunDnsCache.clear();
}

export function getStunDnsCacheSize() {
  return stunDnsCache.size;
}

/**
 * 解析 STUN 主机名并按 host+family 缓存 10 分钟（上限 64 条 LRU），单次查询受 600ms 硬超时保护。
 */
export async function resolveStunHostWithCache(host, expectedIpVersion, options = {}) {
  const now = options.nowMs ? options.nowMs() : Date.now();
  const ttlMs = options.ttlMs ?? P2P_STUN_DNS_CACHE_TTL_MS;
  const timeoutMs = options.timeoutMs ?? P2P_STUN_DNS_TIMEOUT_MS;
  const lookupFn = options.lookupFn ?? ((hostname, opts) => dns.lookup(hostname, opts));

  const cacheKey = `${String(host ?? "").trim().toLowerCase()}:${expectedIpVersion}`;
  const cached = stunDnsCache.get(cacheKey);
  if (cached) {
    if (cached.expiresAt > now) {
      stunDnsCache.delete(cacheKey);
      stunDnsCache.set(cacheKey, cached);
      return cached.address;
    }
    stunDnsCache.delete(cacheKey);
  }

  let timeoutTimer;
  try {
    const resolved = await Promise.race([
      lookupFn(host, { family: expectedIpVersion }),
      new Promise((_, reject) => {
        timeoutTimer = setTimeout(() => {
          reject(new Error("stun_dns_timeout"));
        }, timeoutMs);
      }),
    ]);

    if (!resolved || !net.isIP(resolved.address)) {
      throw new Error("stun_dns_invalid");
    }

    if (stunDnsCache.size >= P2P_STUN_DNS_CACHE_MAX_ENTRIES) {
      const oldestKey = stunDnsCache.keys().next().value;
      if (oldestKey !== undefined) {
        stunDnsCache.delete(oldestKey);
      }
    }
    stunDnsCache.set(cacheKey, {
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

export function buildStunBindingRequest(txId = randomBytes(12)) {
  const packet = Buffer.alloc(20);
  packet.writeUInt16BE(STUN_BINDING_REQUEST, 0);
  packet.writeUInt16BE(0, 2);
  packet.writeUInt32BE(STUN_MAGIC_COOKIE, 4);
  txId.copy(packet, 8);
  return { packet, txId };
}

export function parseStunBindingResponse(packet, expectedTxId) {
  if (!Buffer.isBuffer(packet) || packet.length < 20 || expectedTxId.length !== 12) {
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
  let fallbackMapped;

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

function decodeMappedAttribute(value, xor, txId) {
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
      xor ? value[4 + i] ^ STUN_MAGIC_COOKIE_BYTES[i] : value[4 + i]
    ));
    return { ip: octets.join("."), port, family: "ipv4" };
  }
  if (familyByte === 0x02 && value.length >= 20) {
    const mask = Buffer.concat([STUN_MAGIC_COOKIE_BYTES, txId]);
    const bytes = Buffer.from(
      Array.from({ length: 16 }, (_, i) => (xor ? value[4 + i] ^ mask[i] : value[4 + i])),
    );
    const groups = Array.from({ length: 8 }, (_, i) => bytes.readUInt16BE(i * 2).toString(16));
    return { ip: groups.join(":"), port, family: "ipv6" };
  }
  return undefined;
}

export function classifyNatType(mapped) {
  if (!Array.isArray(mapped) || mapped.length < 2) {
    return "unknown";
  }
  const uniqueIps = new Set(mapped.map((item) => item.ip));
  const uniquePorts = new Set(mapped.map((item) => item.port));
  if (uniqueIps.size === 1 && uniquePorts.size === 1) {
    return "cone";
  }
  return "symmetric";
}

export async function queryStunServersOnSocket(
  socket,
  servers,
  family,
  timeoutMs = P2P_STUN_TIMEOUT_MS,
  graceMs = P2P_STUN_GRACE_MS,
  options = {},
) {
  if (!Array.isArray(servers) || servers.length === 0) {
    return {
      ok: false,
      candidates: [],
      natType: "unknown",
      responsesCount: 0,
      error: "stun_servers_empty",
    };
  }

  const expectedIpVersion = family === "ipv4" ? 4 : 6;
  const resolvedTargets = [];
  let lastResolveError;

  await Promise.all(
    servers.map(async (server) => {
      let targetIp;
      const literalVersion = net.isIP(server.host);
      if (literalVersion) {
        if (literalVersion !== expectedIpVersion) {
          lastResolveError = lastResolveError ?? "stun_family_mismatch";
          return;
        }
        targetIp = server.host;
      } else {
        try {
          targetIp = await resolveStunHostWithCache(
            server.host,
            expectedIpVersion,
            options.dnsOptions,
          );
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

  const pendingByTxHex = new Map(
    resolvedTargets.map((target) => [target.txId.toString("hex"), target]),
  );

  return new Promise((resolve) => {
    let done = false;
    let retryTimer;
    let graceTimer;
    let timeoutTimer;
    let lastSendError;
    const deadlineAt = Date.now() + timeoutMs;
    const responses = [];

    const finish = () => {
      if (done) return;
      done = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (graceTimer) clearTimeout(graceTimer);
      if (timeoutTimer) clearTimeout(timeoutTimer);
      socket.off("message", onMessage);

      const deduped = [];
      const seen = new Set();
      for (const item of responses) {
        const key = `${item.candidate.family}:${item.candidate.ip}:${item.candidate.port}`;
        if (!seen.has(key)) {
          seen.add(key);
          deduped.push(item.candidate);
        }
      }

      resolve({
        ok: deduped.length > 0,
        candidates: deduped,
        natType: classifyNatType(responses.map((item) => item.candidate)),
        responsesCount: responses.length,
        ...(responses[0] ? { firstServer: responses[0].server } : {}),
        ...(deduped.length > 0 ? {} : { error: lastSendError ?? "stun_timeout" }),
      });
    };

    const onMessage = (msg) => {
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

export function isPublicIpv6Address(ip) {
  const clean = String(ip ?? "").split("%")[0].trim().toLowerCase();
  if (!net.isIPv6(clean)) return false;
  return (
    clean !== "::"
    && clean !== "::1"
    && !clean.startsWith("fe80:")
    && !clean.startsWith("fc")
    && !clean.startsWith("fd")
    && !clean.startsWith("ff")
    && !clean.startsWith("::ffff:")
  );
}

export function hasPublicIpv6Candidate(candidates) {
  return Array.isArray(candidates)
    && candidates.some((c) => c?.family === "ipv6" && isPublicIpv6Address(c.ip));
}

export function isAllowedCandidateIp(ip, family) {
  if (!ip) return false;
  if (family === "ipv4") {
    if (!net.isIPv4(ip)) return false;
    const first = Number.parseInt(ip.split(".")[0], 10);
    return first !== 0 && first < 224;
  }
  const clean = ip.split("%")[0].trim();
  if (!net.isIPv6(clean)) return false;
  const lower = clean.toLowerCase();
  if (lower.startsWith("::ffff:")) {
    const mappedV4 = lower.slice(7);
    if (net.isIPv4(mappedV4)) {
      return isAllowedCandidateIp(mappedV4, "ipv4");
    }
  }
  return lower !== "::" && !lower.startsWith("ff");
}

export function collectLocalHostCandidates(
  ipv4Port,
  ipv6Port,
  networkInterfacesFn = os.networkInterfaces,
) {
  const results = [];
  const interfaces = networkInterfacesFn();
  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.internal) continue;
      if ((entry.family === "IPv4" || entry.family === 4) && ipv4Port) {
        if (entry.address.startsWith("169.254.") || !isAllowedCandidateIp(entry.address, "ipv4")) {
          continue;
        }
        results.push({ ip: entry.address, port: ipv4Port, family: "ipv4", type: "host" });
      } else if ((entry.family === "IPv6" || entry.family === 6) && ipv6Port) {
        const clean = entry.address.split("%")[0].trim();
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
  // 公网 IPv6 host 优先排列，避免被 8 候选截断。
  results.sort((a, b) => {
    const aPubV6 = a.family === "ipv6" && isPublicIpv6Address(a.ip) ? 0 : 1;
    const bPubV6 = b.family === "ipv6" && isPublicIpv6Address(b.ip) ? 0 : 1;
    return aPubV6 - bPubV6;
  });
  return results;
}

export async function gatherDesktopP2pCandidates({
  udp4,
  udp6,
  servers = DEFAULT_P2P_STUN_SERVERS,
  stunTimeoutMs = P2P_STUN_TIMEOUT_MS,
  stunGraceMs = P2P_STUN_GRACE_MS,
  networkInterfacesFn = os.networkInterfaces,
  dnsOptions,
}) {
  const v4Port = udp4?.address?.().port;
  const v6Port = udp6?.address?.().port;
  const hostCandidates = collectLocalHostCandidates(v4Port, v6Port, networkInterfacesFn);
  const localHasPublicIpv6 = hasPublicIpv6Candidate(hostCandidates);

  const v4Servers = servers.filter((s) => net.isIP(s.host) !== 6);
  const v6Servers = servers.filter((s) => net.isIP(s.host) !== 4);

  const queries = [];
  if (udp4 && v4Servers.length > 0) {
    queries.push(
      queryStunServersOnSocket(udp4, v4Servers, "ipv4", stunTimeoutMs, stunGraceMs, { dnsOptions }),
    );
  }
  // 若本机已具备公网 IPv6 host，无需再浪费 IPv6 STUN 超时。
  if (udp6 && v6Servers.length > 0 && !localHasPublicIpv6) {
    queries.push(
      queryStunServersOnSocket(udp6, v6Servers, "ipv6", stunTimeoutMs, stunGraceMs, { dnsOptions }),
    );
  }

  const settled = await Promise.all(queries);
  const srflxCandidates = [];
  let stunOk = false;
  let natType = "unknown";

  for (const res of settled) {
    if (res.ok) {
      stunOk = true;
      srflxCandidates.push(...res.candidates);
      if (res.natType !== "unknown") {
        natType = res.natType;
      }
    }
  }

  const publicV6Hosts = hostCandidates.filter(
    (c) => c.family === "ipv6" && isPublicIpv6Address(c.ip),
  );
  const otherHosts = hostCandidates.filter(
    (c) => !(c.family === "ipv6" && isPublicIpv6Address(c.ip)),
  );

  const merged = [];
  const seen = new Set();
  for (const c of [...publicV6Hosts, ...srflxCandidates, ...otherHosts]) {
    const key = `${c.family}:${c.ip}:${c.port}`;
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(c);
      if (merged.length >= P2P_MAX_CLIENT_CANDIDATES) break;
    }
  }

  return {
    clientCandidates: merged,
    stunOk,
    natType,
    localHasPublicIpv6,
  };
}

export function bindDgramZero(socket, host) {
  return new Promise((resolve, reject) => {
    const onError = (err) => {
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

export function closeDgramSafely(socket) {
  if (!socket) return;
  try {
    socket.close();
  } catch {
    // 忽略重复关闭
  }
}
