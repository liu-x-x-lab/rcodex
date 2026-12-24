import type { LookupAddress } from "node:dns";
import { lookup as dnsLookupDefault } from "node:dns/promises";
import net from "node:net";

export type NetworkGuardDnsLookup = (
  hostname: string,
  options: { all: true },
) => Promise<LookupAddress[]>;

export interface NetworkGuardOptions {
  /** 仅管理员配置的独立 MCP 探测可启用。 */
  allowLoopback?: boolean;
  allowPrivateNetwork?: boolean;
  allowHttp?: boolean;
  allowedHosts?: string[];
  blockedPorts?: number[];
  dnsLookup?: NetworkGuardDnsLookup;
  skipDnsOnUnresolvedWhenMocked?: boolean;
}

export class PluginNetworkGuardError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly statusCode = 403,
  ) {
    super(message);
    this.name = "PluginNetworkGuardError";
  }
}

const CLOUD_METADATA_HOSTNAMES = new Set([
  "metadata.google.internal",
  "metadata",
  "169.254.169.254",
]);

const ALWAYS_BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  ...CLOUD_METADATA_HOSTNAMES,
]);

/**
 * 判断 hostname 是否为云元数据或链路本地不可信地址（任何场景均严禁放行）。
 */
export function isCloudMetadataOrLinkLocalHost(hostname: string): boolean {
  const cleaned = hostname.trim().replace(/^\[|\]$/g, "").split("%")[0]!.replace(/\.+$/, "").toLowerCase();
  if (!cleaned) return false;
  if (CLOUD_METADATA_HOSTNAMES.has(cleaned)) return true;
  if (net.isIPv4(cleaned)) {
    const [a, b] = cleaned.split(".").map((n) => Number.parseInt(n, 10));
    return a === 169 && b === 254;
  }
  if (net.isIPv6(cleaned)) {
    const words = expandIpv6ToWords(cleaned);
    if (!words) return false;
    const isIpv4Mapped = words.slice(0, 5).every((w) => w === 0) && words[5] === 0xffff;
    if (isIpv4Mapped) {
      const a = words[6]! >> 8;
      const b = words[6]! & 0xff;
      return a === 169 && b === 254;
    }
    return (words[0]! & 0xffc0) === 0xfe80;
  }
  return false;
}

/**
 * 判断主机名或 IP 是否属于内网私有网段、本地回环或内网后缀（严格排除 169.254.0.0/16、fe80::/10 与云元数据）。
 * 仅供 Git 仓库地址校验按需放行局域网 http:// 源，绝不用于放松 Webhook / RPC 的默认 SSRF 拦截。
 */
export function isPrivateOrLocalHost(hostname: string): boolean {
  const cleaned = hostname.trim().replace(/^\[|\]$/g, "").split("%")[0]!.replace(/\.+$/, "").toLowerCase();
  if (!cleaned || isCloudMetadataOrLinkLocalHost(cleaned)) {
    return false;
  }
  if (
    cleaned === "localhost"
    || cleaned === "localhost.localdomain"
    || cleaned.endsWith(".localhost")
    || cleaned.endsWith(".local")
    || cleaned.endsWith(".lan")
    || cleaned.endsWith(".internal")
  ) {
    return true;
  }
  if (net.isIPv4(cleaned)) {
    const [a, b] = cleaned.split(".").map((n) => Number.parseInt(n, 10));
    if (a === 127) return true;
    if (a === 10) return true;
    if (a === 172 && b !== undefined && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    return false;
  }
  if (net.isIPv6(cleaned)) {
    const words = expandIpv6ToWords(cleaned);
    if (!words) return false;
    const isLoopback = words.slice(0, 7).every((w) => w === 0) && words[7] === 1;
    if (isLoopback) return true;
    const isIpv4Mapped = words.slice(0, 5).every((w) => w === 0) && words[5] === 0xffff;
    if (isIpv4Mapped) {
      const mappedV4 = `${words[6]! >> 8}.${words[6]! & 0xff}.${words[7]! >> 8}.${words[7]! & 0xff}`;
      return isPrivateOrLocalHost(mappedV4);
    }
    // fc00::/7 唯一本地私网地址（ULA）
    return (words[0]! & 0xfe00) === 0xfc00;
  }
  return false;
}

function expandIpv6ToWords(rawIp: string): number[] | null {
  const withoutZone = rawIp.split("%")[0]!.toLowerCase();
  // 处理 ::ffff:127.0.0.1 混合后缀
  let normalized = withoutZone;
  const lastColon = normalized.lastIndexOf(":");
  if (lastColon >= 0 && normalized.slice(lastColon + 1).includes(".")) {
    const ipv4Part = normalized.slice(lastColon + 1);
    if (net.isIPv4(ipv4Part)) {
      const octets = ipv4Part.split(".").map((n) => Number.parseInt(n, 10));
      const hi = ((octets[0]! << 8) | octets[1]!).toString(16);
      const lo = ((octets[2]! << 8) | octets[3]!).toString(16);
      normalized = `${normalized.slice(0, lastColon)}:${hi}:${lo}`;
    } else {
      return null;
    }
  }

  const sides = normalized.split("::");
  if (sides.length > 2) return null;
  const left = sides[0] ? sides[0].split(":").filter(Boolean) : [];
  const right = sides.length === 2 && sides[1] ? sides[1].split(":").filter(Boolean) : [];
  const missing = 8 - (left.length + right.length);
  if (sides.length === 1 && missing !== 0) return null;
  if (sides.length === 2 && missing < 1) return null;

  const fullParts = sides.length === 2
    ? [...left, ...Array.from({ length: missing }, () => "0"), ...right]
    : left;
  if (fullParts.length !== 8) return null;

  const words: number[] = [];
  for (const part of fullParts) {
    if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
    words.push(Number.parseInt(part, 16));
  }
  return words;
}

export function isBlockedIpAddress(rawIp: string, allowPrivateNetwork = false): {
  blocked: boolean;
  reason?: string;
} {
  const ip = rawIp.trim().replace(/^\[|\]$/g, "");
  if (net.isIPv4(ip)) {
    const octets = ip.split(".").map((part) => Number.parseInt(part, 10));
    const [a, b] = octets as [number, number, number, number];
    if (a === 0 || a === 127 || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127) || a >= 224) {
      return { blocked: true, reason: `禁止访问回环、云元数据或保留地址 (${ip})` };
    }
    if (!allowPrivateNetwork) {
      if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) {
        return { blocked: true, reason: `未授权 network:private，禁止访问私网地址 (${ip})` };
      }
    }
    return { blocked: false };
  }

  if (net.isIPv6(ip)) {
    const words = expandIpv6ToWords(ip);
    if (!words) {
      return { blocked: true, reason: `无效 IPv6 地址 (${ip})` };
    }
    const isUnspecified = words.every((w) => w === 0);
    const isLoopback = words.slice(0, 7).every((w) => w === 0) && words[7] === 1;
    if (isUnspecified || isLoopback) {
      return { blocked: true, reason: `禁止访问未指定或回环 IPv6 地址 (${ip})` };
    }
    // ::ffff:0:0/96 IPv4 映射地址（含十六进制写法）提取低 32 位复用 IPv4 校验
    const isIpv4Mapped = words.slice(0, 5).every((w) => w === 0) && words[5] === 0xffff;
    if (isIpv4Mapped) {
      const mappedV4 = `${words[6]! >> 8}.${words[6]! & 0xff}.${words[7]! >> 8}.${words[7]! & 0xff}`;
      return isBlockedIpAddress(mappedV4, allowPrivateNetwork);
    }
    const firstWord = words[0]!;
    // fe80::/10 链路本地（含常见云元数据地址）与 ff00::/8 组播永久封禁
    if ((firstWord & 0xffc0) === 0xfe80 || (firstWord & 0xff00) === 0xff00) {
      return { blocked: true, reason: `禁止访问链路本地或组播 IPv6 地址 (${ip})` };
    }
    // fc00::/7 唯一本地私网地址（ULA）需 network:private
    if (!allowPrivateNetwork && (firstWord & 0xfe00) === 0xfc00) {
      return { blocked: true, reason: `未授权 network:private，禁止访问 IPv6 私网地址 (${ip})` };
    }
    return { blocked: false };
  }

  return { blocked: true, reason: `不支持的 IP 地址格式 (${ip})` };
}

export function parseAllowedPluginHostsFromEnv(env: NodeJS.ProcessEnv = process.env): string[] {
  const raw = env.RCODEX_PLUGIN_ALLOWED_HOSTS?.trim();
  if (!raw) return [];
  return raw
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
}

export function hostMatchesWhitelist(hostname: string, whitelist: string[]): boolean {
  if (whitelist.length === 0) return true;
  const normalized = hostname.trim().toLowerCase();
  return whitelist.some((pattern) => {
    if (pattern.startsWith("*.")) {
      const suffix = pattern.slice(1); // ".example.com"
      return normalized.endsWith(suffix) && normalized.length > suffix.length;
    }
    return normalized === pattern;
  });
}

/**
 * 只校验协议、保留主机名、白名单和字面量 IP。仅代理探测允许由代理解析域名。
 */
export function assertNetworkTargetBeforeDns(
  rawUrl: string,
  options: NetworkGuardOptions = {},
): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new PluginNetworkGuardError("network_url_invalid", `无效请求 URL: ${rawUrl}`, 400);
  }

  const allowHttp = options.allowHttp ?? true;
  if (parsed.protocol !== "https:" && (!allowHttp || parsed.protocol !== "http:")) {
    throw new PluginNetworkGuardError(
      "network_protocol_forbidden",
      `禁止的请求协议: ${parsed.protocol}`,
      403,
    );
  }

  const hostname = parsed.hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!hostname) {
    throw new PluginNetworkGuardError("network_host_missing", "目标 URL 缺少主机名", 400);
  }

  if (options.blockedPorts && options.blockedPorts.length > 0) {
    const effectivePort = parsed.port
      ? Number.parseInt(parsed.port, 10)
      : parsed.protocol === "https:"
        ? 443
        : 80;
    if (
      options.blockedPorts.includes(effectivePort)
      && (hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1")
    ) {
      throw new PluginNetworkGuardError("network_port_blocked", "禁止访问本机 Gateway 服务端口", 403);
    }
  }

  // URL 会规范化整数 IP、缩写和转义主机名，例外必须同时核对原始 authority。
  const literal = options.allowLoopback === true
    && /^https?:\/\/(?:127\.0\.0\.1|\[::1\]|localhost)(?::\d+)?(?:[/?#]|$)/i.test(rawUrl.trim());
  const localName = literal && hostname === "localhost";
  const canonical = hostname.replace(/\.+$/, "");
  if ((!localName && ALWAYS_BLOCKED_HOSTNAMES.has(canonical)) || canonical.endsWith(".local") || canonical.endsWith(".internal")) {
    throw new PluginNetworkGuardError(
      "network_ssrf_blocked",
      `禁止访问本机或内部保留域名: ${hostname}`,
      403,
    );
  }

  const whitelist = options.allowedHosts ?? parseAllowedPluginHostsFromEnv();
  if (whitelist.length > 0 && !hostMatchesWhitelist(hostname, whitelist)) {
    throw new PluginNetworkGuardError(
      "network_host_not_allowed",
      `域名 "${hostname}" 未在实例允许列表 RCODEX_PLUGIN_ALLOWED_HOSTS 中`,
      403,
    );
  }

  if (net.isIP(hostname) !== 0) {
    if (literal && (hostname === "127.0.0.1" || hostname === "::1")) return parsed;
    const check = isBlockedIpAddress(hostname, options.allowPrivateNetwork);
    if (check.blocked) {
      throw new PluginNetworkGuardError("network_ssrf_blocked", check.reason!, 403);
    }
    return parsed;
  }

  return parsed;
}

/** 普通出站请求必须继续校验 DNS 结果，避免通过域名访问受限 IP。 */
export async function assertSafePluginNetworkUrl(
  rawUrl: string,
  options: NetworkGuardOptions = {},
): Promise<URL> {
  const parsed = assertNetworkTargetBeforeDns(rawUrl, options);
  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (net.isIP(hostname)) return parsed;
  // 只有通过上方字面量回环例外的 localhost 才能到这里。
  const localName = hostname === "localhost";
  const lookupFn = options.dnsLookup ?? ((host, opts) => dnsLookupDefault(host, opts));
  let addresses: LookupAddress[];
  try {
    addresses = await lookupFn(hostname, { all: true });
  } catch (error) {
    if (options.skipDnsOnUnresolvedWhenMocked && !options.dnsLookup) {
      return parsed;
    }
    throw new PluginNetworkGuardError(
      "network_dns_failed",
      `域名解析失败 (${hostname}): ${error instanceof Error ? error.message : String(error)}`,
      502,
    );
  }

  if (!addresses || addresses.length === 0) {
    if (options.skipDnsOnUnresolvedWhenMocked && !options.dnsLookup) {
      return parsed;
    }
    throw new PluginNetworkGuardError("network_dns_empty", `域名解析无有效 IP: ${hostname}`, 502);
  }

  for (const addr of addresses) {
    if (localName) {
      if (addr.address === "127.0.0.1" || addr.address === "::1") continue;
      throw new PluginNetworkGuardError("network_ssrf_blocked", "localhost 解析到了非本机地址");
    }
    const check = isBlockedIpAddress(addr.address, options.allowPrivateNetwork);
    if (check.blocked) {
      throw new PluginNetworkGuardError("network_ssrf_blocked", check.reason!, 403);
    }
  }

  return parsed;
}
