import { BlockList, isIP } from "node:net";
import { hostname, networkInterfaces } from "node:os";

export const baseline = ["127.0.0.1", "localhost", "::1", "0.0.0.0", "*.local", "127.0.0.0/8", "*.localhost", "::"];
export const privateRanges = ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "169.254.0.0/16", "fc00::/7", "fe80::/10"];
export const fields = ["httpProxy","httpsProxy","allProxy"] as const;
export const defaults = {
  mode: "off" as "off"|"manual"|"env", httpProxy: "", httpsProxy: "", allProxy: "",
  username: "", password: "", noProxy: [] as string[], bypassPrivateNetworks: true, proxyRelayWs: false, updatedAt: "",
};
export type ProxySettings = typeof defaults;
export class ProxyInputError extends Error {}
export function invalid(code = "invalid_proxy_url"): never { throw new ProxyInputError(code); }
export const hostOf = (v: string) => v.toLowerCase().replace(/^\[|\]$/g,"").replace(/\.+$/, "");
export const portOf = (u: URL) => Number(u.port || (/^socks/.test(u.protocol) ? 1080 : /^(https|wss):/.test(u.protocol) ? 443 : 80));
function clean(v: unknown) {
  if (typeof v !== "string" || /[\x00-\x1f\x7f]/.test(v) || v.length > 2048) invalid();
  return v;
}
function matchRule(input: string) {
  const bad = () => invalid("invalid_no_proxy_entry");
  if (typeof input !== "string" || input.length > 256 || !input || /[\s,]/.test(input)) return bad();
  const raw = input.toLowerCase();
  const m = !isIP(raw) && raw.match(/^(\[[^\]]+\]|[^:]+):(\d+)$/);
  const host = hostOf(m ? m[1] : raw);
  const port = m ? Number(m[2]) : undefined;
  if (!host || (port !== undefined && (!port || port > 65535))) return bad();
  const parts = host.split("/");
  const family = isIP(parts[0]);
  let matches: (h:string)=>boolean;
  if (family) {
    const bits = family === 4 ? 32 : 128;
    const mask = Number(parts[1] ?? bits);
    if (parts.length > 2 || !/^\d+$/.test(parts[1] ?? "0") || mask > bits) return bad();
    const block = new BlockList();
    block.addSubnet(parts[0], mask, family === 4 ? "ipv4" : "ipv6");
    matches = h => Boolean(isIP(h)) && block.check(h, isIP(h) === 4 ? "ipv4" : "ipv6");
  } else if (host === "*") matches = () => true;
  else {
    if (!/^(?:\*?\.)?[a-z0-9_-]+(?:\.[a-z0-9_-]+)*$/.test(host)) return bad();
    const suffix = host.replace(/^\*?\./,"");
    matches = h => h === suffix || (host !== suffix && h.endsWith("." + suffix));
  }
  return (h:string,p:number) => (!port || p === port) && matches(h);
}
const localRules = baseline.map(matchRule);
function local(h:string) { return localRules.some(rule => rule(h,0)); }

export function parseProxy(raw: string, gatewayPort: number) {
  const value = clean(raw).trim();
  if (!/^[a-z0-9]+:\/\//i.test(value) || /[?#\\]/.test(value)) invalid();
  let url: URL;
  try { url = new URL(value); } catch { return invalid(); }
  if (!["http:","https:","socks5:","socks5h:"].includes(url.protocol)) invalid("unsupported_proxy_protocol");
  if (!url.hostname || !portOf(url) || (url.pathname && url.pathname !== "/")) invalid();
  try {
    // SOCKS URL 在 WHATWG 中属于非特殊协议，按 HTTP 主机规则统一 IP 与 IDN。
    const host = new URL("http://" + url.hostname).hostname;
    if (!hostOf(host) || /[%]/.test(url.hostname)) invalid();
    url.hostname = host;
    const h = hostOf(host);
    if (portOf(url) === gatewayPort && (h === "localhost" || h.endsWith(".localhost") ||
      (isIP(h) && local(h)) || h === hostname().toLowerCase() ||
      Object.values(networkInterfaces()).some(list => list?.some(i => i.address === h)))) invalid();
    const username = clean(decodeURIComponent(url.username));
    const password = clean(decodeURIComponent(url.password));
    if ((!username && password) || username.includes(":") || [username,password].some(s => Buffer.byteLength(s)>255)) invalid();
    return url;
  } catch { return invalid(); }
}

export function mergeProxy(prev: ProxySettings, input: unknown, port: number): ProxySettings {
  if (!input || typeof input !== "object" || Array.isArray(input)) invalid("invalid_proxy_mode");
  const body = input as Record<string,unknown>;
  const next = {...prev};
  if (body.mode !== undefined) {
    if (body.mode !== "manual" && body.mode !== "off" && body.mode !== "env") invalid("invalid_proxy_mode");
    next.mode = body.mode;
  }
  for (const k of ["bypassPrivateNetworks","proxyRelayWs"] as const) {
    if (body[k] !== undefined) {
      if (typeof body[k] !== "boolean") invalid();
      next[k] = body[k];
    }
  }
  let user = "", pass = "";
  for (const k of fields) {
    if (body[k] === undefined) continue;
    const value = clean(body[k]).trim();
    next[k] = "";
    if (!value) continue;
    const url = parseProxy(value,port);
    if (url.username || url.password) {
      if (user && user !== decodeURIComponent(url.username)) invalid();
      user = decodeURIComponent(url.username);
      pass = decodeURIComponent(url.password);
    }
    next[k] = url.protocol + "//" + url.host;
  }
  if (next.mode === "manual" && !fields.some(k => next[k])) invalid("proxy_url_required");
  if (body.noProxy !== undefined) {
    if (!Array.isArray(body.noProxy) || body.noProxy.length > 128) invalid("invalid_no_proxy_entry");
    body.noProxy.forEach(matchRule);
    next.noProxy = [...new Set<string>(body.noProxy)];
  }
  if (body.clearAuth !== undefined && typeof body.clearAuth !== "boolean") invalid();
  next.username = body.clearAuth ? "" : user || (body.username === undefined ? prev.username : clean(body.username));
  const retained = next.username === prev.username ? prev.password : "";
  next.password = !next.username ? "" : (body.password === undefined ? "" : clean(body.password)) || pass || retained;
  if (next.username.includes(":") || [next.username,next.password].some(s => Buffer.byteLength(s)>255)) invalid();
  return next;
}

export function fromEnv(env: NodeJS.ProcessEnv, port:number) {
  const config = {...defaults, mode: "env" as const, noProxy: [] as string[]};
  for (const k of fields) {
    const key = k.replace("Proxy","_proxy");
    const raw = env[key] || env[key.toUpperCase()];
    if (!raw) continue;
    try { config[k] = parseProxy(raw,port).href; } catch { console.warn("[proxy] 已忽略无效环境代理"); }
  }
  for (const rule of (env.no_proxy || env.NO_PROXY || "").split(",").slice(0,256)) {
    if (!rule.trim()) continue;
    try { matchRule(rule.trim()); config.noProxy.push(rule.trim()); } catch { console.warn("[proxy] 已忽略无效绕行项"); }
  }
  return config;
}

export function proxyUrl(c:ProxySettings,k:typeof fields[number]) {
  if (c.mode === "off" || !c[k]) return "";
  const url = new URL(c[k]);
  if (c.mode === "manual" && c.username) {
    url.username = encodeURIComponent(c.username);
    url.password = encodeURIComponent(c.password);
  }
  return url.href;
}

export function router(c:ProxySettings) {
  const rules = [...(c.bypassPrivateNetworks ? privateRanges : []), ...c.noProxy].map(matchRule);
  const http = proxyUrl(c,"httpProxy") || proxyUrl(c,"allProxy");
  const https = proxyUrl(c,"httpsProxy") || http;
  return (target:URL) => {
    const h = hostOf(target.hostname);
    if (local(h) || rules.some(r => r(h,portOf(target)))) return "";
    return /^(https|wss):$/.test(target.protocol) ? https : http;
  };
}
