import fs from "node:fs";
import path from "node:path";
import { lookup } from "node:dns/promises";
import { once } from "node:events";
import { Agent } from "undici";
import { writeJsonFileAtomic } from "./atomic-json-file.js";
import { assertNetworkTargetBeforeDns, assertSafePluginNetworkUrl } from "./user-plugins/network-guard.js";
import { baseline, defaults, fields, fromEnv, invalid, mergeProxy, privateRanges, proxyUrl, type ProxySettings } from "./network-proxy-types.js";
import { GatewayProxyDispatcher, tunnelAgent, installDispatcher } from "./network-proxy-dispatcher.js";

export const envKeys = ["HTTP_PROXY","HTTPS_PROXY","ALL_PROXY","NO_PROXY"];
let effective:ProxySettings|undefined;
export function applyGatewayProxyEnv(env:NodeJS.ProcessEnv,config=effective) {
  if (!config) return env;
  const all = proxyUrl(config,"allProxy");
  const http = proxyUrl(config,"httpProxy") || all;
  const https = proxyUrl(config,"httpsProxy") || http;
  const bypass = [...new Set([...baseline,...(config.bypassPrivateNetworks ? privateRanges : []),...config.noProxy])].join(",");
  for (const [index,key] of envKeys.entries()) {
    const value = [http,https,all,bypass][index];
    for (const name of [key,key.toLowerCase()]) {
      if (config.mode === "off" || !value) delete env[name];
      else env[name] = value;
    }
  }
  return env;
}

function mask(raw:string) {
  if (!raw) return null;
  const u = new URL(raw);
  return u.protocol+"//"+(u.username || u.password ? "***@" : "")+u.host;
}

function diagnose(error:unknown) {
  const e = error as Error & {cause?: Error & {code?:string}};
  const text = [e.name,e.message,e.cause?.message,e.cause?.code].join(" ");
  if (/407|proxy_auth_failed/.test(text)) return "proxy_auth_failed";
  if (/ECONNREFUSED|proxy_refused/.test(text)) return "proxy_refused";
  if (/TLS|SSL|CERT|self.signed|certificate/i.test(text)) return "proxy_tls_error";
  if (/ENOTFOUND|EAI_AGAIN/.test(text)) return "proxy_dns_error";
  if (/timeout|timedout|abort/i.test(text)) return "proxy_timeout";
  if (/proxy|tunnel|HPE_/i.test(text)) return "proxy_protocol_error";
  return "network_error";
}

let probes = 0;
export class NetworkProxyService {
  private readonly file:string;
  private readonly boot;
  private readonly hasEnv:boolean;
  private config:ProxySettings;
  private installed = false;
  constructor(dir:string,private readonly port:number,env=process.env) {
    this.file = path.resolve(dir,"network-proxy.json");
    this.boot = fromEnv(env,port);
    this.hasEnv = fields.some(k=>this.boot[k]);
    this.config = this.read();
  }

  private read():ProxySettings {
    try {
      const stat = fs.lstatSync(this.file);
      if (!stat.isFile() || stat.size>65536) invalid();
      const stored = JSON.parse(fs.readFileSync(this.file,"utf8"));
      const config = mergeProxy(defaults,stored,this.port);
      config.updatedAt = stored.updatedAt ? new Date(stored.updatedAt).toISOString() : "";
      return config;
    } catch(error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return {...defaults,mode:this.hasEnv ? "env" : "off"};
      console.warn("[proxy] 无效配置，已回退直连");
      return {...defaults};
    }
  }

  private resolve(c:ProxySettings) {
    return c.mode === "env" ? {...this.boot,proxyRelayWs:c.proxyRelayWs,bypassPrivateNetworks:c.bypassPrivateNetworks,
      noProxy:[...this.boot.noProxy,...c.noProxy]} : c;
  }

  start() {
    this.installed = true;
    this.activate();
    // 兼容独立 CLI 原子替换配置，轮询只读文件元数据，不保活进程。
    fs.watchFile(this.file,{persistent:false,interval:1500},()=>{
      const current = this.read();
      if (JSON.stringify(current) === JSON.stringify(this.config)) return;
      this.config = current;
      this.activate();
    });
  }
  private activate() {
    effective = this.resolve(this.config);
    installDispatcher(new GatewayProxyDispatcher(effective));
    applyGatewayProxyEnv(process.env);
  }
  snapshot(activeLongLivedRuntimes:string[] = []) {
    const {password,username,...safe} = this.config;
    const enabled = safe.mode === "manual" || (safe.mode === "env" && this.hasEnv);
    return {...safe,enabled,effectiveSource:enabled ? safe.mode : "none",builtinNoProxy:baseline,
      auth:{username,hasPassword:Boolean(password)},activeLongLivedRuntimes,
      envPreview:{hasEnvProxy:this.hasEnv,httpProxyMasked:mask(this.boot.httpProxy),
        httpsProxyMasked:mask(this.boot.httpsProxy),allProxyMasked:mask(this.boot.allProxy)}};
  }
  save(input:unknown) {
    // CLI 可能刚替换文件，合并部分字段前读取最新版本。
    const next = mergeProxy(this.read(),input,this.port);
    next.updatedAt = new Date().toISOString();
    writeJsonFileAtomic(this.file,next,{writeFileSync:(file,data)=>fs.writeFileSync(file,data,{mode:0o600,flag:"wx"})});
    this.config = next;
    if (this.installed) this.activate();
    return this.snapshot();
  }

  async test(input:unknown = {}) {
    if (!input || typeof input !== "object" || Array.isArray(input)) invalid("invalid_test_target");
    const {targetUrl="https://www.gstatic.com/generate_204",draft} = input as Record<string,unknown>;
    const config = this.resolve(draft === undefined ? this.config : mergeProxy(this.config,draft,this.port));
    if (typeof targetUrl !== "string" || targetUrl.length>2048) invalid("invalid_test_target");
    let target:URL;
    try { target = new URL(targetUrl); } catch { return invalid("invalid_test_target"); }
    if (target.username || target.password || !/^https?:$/.test(target.protocol) ||
      target.hostname.replace(/\.+$/,"").endsWith(".localhost")) invalid("invalid_test_target");
    if (probes>=4) invalid("proxy_test_busy");
    const dispatcher = new GatewayProxyDispatcher(config);
    const start = Date.now();
    const signal = AbortSignal.timeout(8000);
    let agent:Agent|undefined;
    const proxy = dispatcher.select(target);
    const base = { targetUrl:target.origin+target.pathname,viaProxy:Boolean(proxy),
      proxyProtocol:proxy ? new URL(proxy).protocol.slice(0,-1) : null };
    probes++;
    try {
      let ip:string|undefined;
      try {
        // 命中代理时直接发送域名，不让本地 DNS 的错误或污染结果影响探测。
        if (proxy) assertNetworkTargetBeforeDns(target.href);
        else await Promise.race([assertSafePluginNetworkUrl(target.href,{dnsLookup:async(host,opts)=>{
          const records = await lookup(host,opts);
          ip = records[0]?.address;
          return records;
        }}),once(signal,"abort").then(()=>{throw signal.reason;})]);
      } catch(error) {
        if (signal.aborted) throw signal.reason;
        if ((error as {code?:string}).code === "network_dns_failed") throw new Error("ENOTFOUND");
        return invalid("invalid_test_target");
      }
      agent = proxy ? tunnelAgent(new URL(proxy)) : new Agent({connect:{autoSelectFamily:false,
        lookup:(_host,_opts,cb)=>ip ? cb(null,ip,ip.includes(":") ? 6 : 4) : cb(new Error("ENOTFOUND"),"",0)}});
      const options = {signal,dispatcher:agent,redirect:"manual" as const};
      const res = await fetch(target,options);
      await res.body?.cancel();
      const ok = res.status<400;
      const latencyMs = Date.now()-start;
      return {...base,ok,latencyMs,statusCode:res.status,errorCode:ok ? null : res.status===407 ? "proxy_auth_failed" : "target_http_error",
        message:(ok ? "连接正常" : "目标请求失败")+`（HTTP ${res.status}，${latencyMs}ms）`,hint:ok ? null : "请检查目标地址和认证配置"};
    } catch(error) {
      if ((error as Error).message === "invalid_test_target") throw error;
      return {...base,ok:false,statusCode:null,latencyMs:Date.now()-start,errorCode:diagnose(error),
        message:"连接失败",hint:"请检查代理地址、凭据、网络和证书"};
    } finally {
      probes--;
      void agent?.destroy();
      void dispatcher.drain();
    }
  }
}

let instance:NetworkProxyService|undefined;
export function gatewayProxyService(config:{dataDir:string;port:number}) {
  return instance ??= new NetworkProxyService(config.dataDir,config.port);
}
