import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import { isIP, type Socket } from "node:net";
import { Agent, Dispatcher, ProxyAgent, setGlobalDispatcher } from "undici";
import { hostOf, portOf, router, type ProxySettings } from "./network-proxy-types.js";
import { openTunnel } from "./network-proxy-tunnel.js";

// 无代理直连采用 IPv4 优先（规避 Cloudflare IPv6 TLS ECONNRESET 不回退），同时保留 autoSelectFamily 兼容纯 IPv6 内网。
const direct: Agent.Options = {
  connect: {
    autoSelectFamily: true,
    autoSelectFamilyAttemptTimeout: 250,
    lookup: (hostname, options, callback) => {
      dns.lookup(hostname, { ...options, order: "ipv4first" }, callback);
    },
  },
};
export function tunnelAgent(proxy:URL,pinned?:string) {
  return new Agent({ connect(options,callback) {
    const tls = options.protocol === "https:";
    openTunnel(proxy,hostOf(options.hostname),Number(options.port || (tls ? 443 : 80)),tls,pinned)
      .then(socket=>callback(null,socket),error=>callback(error,null));
  } });
}

export class GatewayProxyDispatcher extends Dispatcher {
  readonly select;
  private readonly directAgent = new Agent(direct);
  private readonly pools = new Map<string,Dispatcher>();
  constructor(readonly settings:ProxySettings) {
    super();
    this.select = router(settings);
  }
  forUrl(url:URL) {
    const address = this.select(url);
    if (!address) return this.directAgent;
    let pool = this.pools.get(address);
    if (!pool) {
      pool = address.startsWith("http") ? new ProxyAgent({uri:address,proxyTunnel:true}) : tunnelAgent(new URL(address));
      this.pools.set(address,pool);
    }
    return pool;
  }
  override dispatch(opts:Dispatcher.DispatchOptions,handler:Dispatcher.DispatchHandler) {
    return this.forUrl(new URL(String(opts.origin))).dispatch(opts,handler);
  }
  async drain() {
    const pools = [this.directAgent,...this.pools.values()];
    const timer = setTimeout(()=>void Promise.allSettled(pools.map(p=>p.destroy())),30000);
    timer.unref();
    try { await Promise.all(pools.map(p=>p.close())); }
    catch { await Promise.allSettled(pools.map(p=>p.destroy())); }
    finally { clearTimeout(timer); }
  }
}

let active:GatewayProxyDispatcher | undefined;
const listeners = new Set<() => void>();
export function onRelayProxyChange(fn:()=>void) {
  listeners.add(fn);
  return ()=>listeners.delete(fn);
}
export function installDispatcher(next:GatewayProxyDispatcher) {
  const previous = active;
  active = next;
  setGlobalDispatcher(next);
  if (previous) {
    void previous.drain();
    if (previous.settings.proxyRelayWs || next.settings.proxyRelayWs) {
      // 先让当前远程配置请求通过原 Relay 返回。
      setTimeout(()=>{ if (active === next) for (const fn of listeners) fn(); },500).unref();
    }
  }
}

export function createWebSocketProxyAgent(raw:string|URL,opts:{forRelay?:boolean}={}) {
  const url = new URL(raw);
  if (opts.forRelay && !active?.settings.proxyRelayWs) return undefined;
  const address = active?.select(url);
  if (!address) return undefined;
  const secure = url.protocol === "wss:";
  const agent = secure ? new https.Agent() : new http.Agent();
  return Object.assign(agent,{
    createConnection(_options:unknown,cb:(err:Error|null,socket?:Socket)=>void) {
      openTunnel(new URL(address),hostOf(url.hostname),portOf(url),secure)
        .then(socket=>cb(null,socket),err=>cb(err));
    },
  });
}

// 受 SSRF 约束的请求只向已验证的 IP 建隧道，TLS 证书仍按原始域名验证。
export function guardedProxyAgent(url:URL,pinned?:string,dispatcher=active) {
  const address = dispatcher?.select(url);
  if (!address) return undefined;
  if (!pinned && !isIP(hostOf(url.hostname))) throw new Error("DNS validation missing");
  if (pinned) {
    const literal = new URL(url);
    literal.hostname = pinned.includes(":") ? "["+pinned+"]" : pinned;
    if (!dispatcher?.select(literal)) return undefined;
  }
  return tunnelAgent(new URL(address),pinned);
}
