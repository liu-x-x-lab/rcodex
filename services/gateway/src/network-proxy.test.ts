import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import fs from "node:fs";
import path from "node:path";
import { once } from "node:events";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { Readable } from "node:stream";
import WebSocket from "ws";
import { getGlobalDispatcher } from "undici";
import { defaults, mergeProxy, router, fromEnv } from "./network-proxy-types.js";
import { applyGatewayProxyEnv, NetworkProxyService } from "./network-proxy-service.js";
import { createWebSocketProxyAgent, GatewayProxyDispatcher, installDispatcher } from "./network-proxy-dispatcher.js";
import { readWeb } from "./web-tools/web-reader.js";
import { testMcpConnectivity } from "./skill-center/mcp-tester.js";
import { handleNetworkProxy } from "./routes/network-proxy-route.js";

const temp = (t:TestContext) => {
  const dir = fs.mkdtempSync(path.join(process.cwd(),".proxy-test-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return dir;
};
const manual = (allProxy:string) => mergeProxy(defaults,{mode:"manual",allProxy},8787);

test("回环、私网、后缀、端口、CIDR、协议优先级与自环",()=>{
  const config = mergeProxy(manual("socks5h://127.0.0.1:7891"),{
    httpProxy:"http://192.168.1.2:8787",httpsProxy:"https://localhost:7890",
    noProxy:["internal.example",".lan","*.corp","example.net:8080","203.0.113.0/24","2001:db8::/32"],
  },8787);
  const select = router(config);
  for (const h of ["localhost","localhost.","127.2.3.4","[::1]","[::ffff:127.0.0.1]","0.0.0.0","dev.local",
    "10.2.3.4","192.168.4.1","172.31.1.1","169.254.1.1","[fd00::5]","[fe80::a]","internal.example","a.lan",
    "b.corp","example.net:8080","203.0.113.2","[2001:db8::3]"]) assert.equal(select(new URL("http://"+h)),"",h);
  assert.equal(select(new URL("ws://example.net")),"http://192.168.1.2:8787/");
  assert.equal(select(new URL("wss://notcorp")),"https://localhost:7890/");
  assert.ok(router({...config,bypassPrivateNetworks:false})(new URL("http://10.0.0.1")));
  assert.equal(router({...config,noProxy:["*"]})(new URL("https://example.com")),"");
  for (const value of ["http://127.0.0.1:8787","socks5://[::1]:8787","ftp://test","http://x\n","http://x:99999","http://x/path","http://u:%0a@x"]) {
    assert.throws(()=>manual(value));
  }
  assert.throws(()=>mergeProxy(config,{noProxy:["1.2.3.4/50"]},8787));
});

test("环境变量双写、关闭清除、启动快照和密码脱敏",t=>{
  const dir = temp(t);
  const env = {https_proxy:"http://name:private-value@localhost:4567",no_proxy:".example"};
  const service = new NetworkProxyService(dir,8787,env);
  assert.equal(service.snapshot().effectiveSource,"env");
  assert.equal(service.snapshot().envPreview.httpsProxyMasked,"http://***@localhost:4567");
  assert.equal(router(fromEnv(env,8787))(new URL("https://api.example")),"");
  const snapshot = service.save({mode:"manual",allProxy:"socks5://name:private-value@localhost:4567"});
  assert.ok(!JSON.stringify(snapshot).includes("private-value"));
  assert.equal(snapshot.auth.username,"name");
  const file = path.join(dir,"network-proxy.json");
  assert.equal(fs.statSync(file).mode & 0o777,0o600);
  const child = applyGatewayProxyEnv({},JSON.parse(fs.readFileSync(file,"utf8")));
  for (const k of ["HTTP_PROXY","HTTPS_PROXY","ALL_PROXY","NO_PROXY"]) {
    assert.ok(child[k]); assert.equal(child[k],child[k.toLowerCase()]);
  }
  assert.match(child.NO_PROXY!,/127.0.0.0\/8/);
  assert.deepEqual(applyGatewayProxyEnv(child,defaults),{});
  assert.equal(service.save({password:""}).auth.hasPassword,true);
  assert.equal(new NetworkProxyService(dir,8787,{}).snapshot().auth.hasPassword,true);
  assert.equal(service.save({clearAuth:true}).auth.hasPassword,false);
});

async function mock(t:TestContext,mode:"http"|"socks"|"auth"|"deny") {
  const sockets = new Set<net.Socket>();
  const log:string[] = [];
  const server = net.createServer(s=>{
    sockets.add(s);
    s.on("close",()=>sockets.delete(s));
    let step = 0;
    s.on("data",buf=>{
      if (mode==="http" || mode==="deny") {
        if (!step++) {
          log.push(buf.toString());
          return s.write(mode==="deny" ? "HTTP/1.1 407 Proxy Authentication Required\r\n\r\n" : "HTTP/1.1 200 OK\r\n\r\n");
        }
      } else {
        if (!step++) {
          log.push(buf.toString("hex"));
          return s.write(Buffer.from([5,mode==="auth"?2:0]));
        }
        if (mode==="auth" && step===2) {
          log.push(buf.toString("hex"));
          return s.write(Buffer.from([1,0]));
        }
        if (buf[0]===5) {
          log.push(buf.toString("hex"));
          s.write(Buffer.from([5,0]));
          return setImmediate(()=>s.write(Buffer.from([0,1,127,0,0,1,0,80])));
        }
      }
      const key = buf.toString().match(/Sec-WebSocket-Key: (.+)\r/i)?.[1];
      if (key) {
        const accept = createHash("sha1").update(key+"258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
        return s.write("HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Accept: "+accept+"\r\n\r\n");
      }
      s.write("HTTP/1.1 204 No Content\r\nConnection: keep-alive\r\n\r\n");
    });
  });
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  t.after(()=>{for(const socket of sockets) socket.destroy(); server.close();});
  return {log,sockets,port:(server.address() as net.AddressInfo).port};
}

for (const mode of ["http","socks","auth"] as const) test("模拟代理 "+mode,async t=>{
  const {port,log} = await mock(t,mode);
  const url = (mode==="http"?"http://u:p@":mode==="auth"?"socks5h://u:p@":"socks5://")+"127.0.0.1:"+port;
  const dispatcher = new GatewayProxyDispatcher(manual(url));
  const target = new URL("http://unresolved.invalid/");
  assert.equal(dispatcher.forUrl(target),dispatcher.forUrl(target));
  const options = {dispatcher,signal:AbortSignal.timeout(3000)};
  assert.equal((await fetch(target,options)).status,204);
  if (mode==="http") {
    assert.match(log[0],/CONNECT unresolved.invalid:80/);
    assert.match(log[0],/proxy-authorization: Basic dTpw/i);
  } else {
    assert.equal(log[0],mode==="auth"?"050102":"050100");
    if(mode==="auth") assert.equal(log[1],"0101750170");
    assert.match(log.at(-1)!,/^0501000312/);
  }
  await dispatcher.drain();
  const service = new NetworkProxyService(temp(t),8787,{});
  const result = await service.test({draft:{mode:"manual",allProxy:url},targetUrl:"http://8.8.8.8/"});
  assert.equal(result.ok,true,JSON.stringify(result));
  assert.equal(service.snapshot().mode,"off");
});

test("代理探测拒绝私网、凭据和认证失败，REST 鉴权及限长",async t=>{
  const {port} = await mock(t,"deny");
  const service = new NetworkProxyService(temp(t),8787,{});
  for (const targetUrl of ["http://127.0.0.1","http://169.254.169.254","http://10.0.0.1","http://a:b@8.8.8.8","file:///tmp"]) {
    await assert.rejects(service.test({targetUrl}),/invalid_test_target/);
  }
  const result = await service.test({targetUrl:"http://8.8.8.8/",draft:{mode:"manual",allProxy:"http://u:hidden@127.0.0.1:"+port}});
  assert.equal(result.errorCode,"proxy_auth_failed");
  assert.ok(!JSON.stringify(result).includes("hidden"));
  const config = {dataDir:temp(t),port:8787};
  const run = async (authorizedAsUser:boolean,method:string,data:string)=>{
    let status = 0;
    await handleNetworkProxy({authorizedAsUser,pathname:"/console-api/system/proxy",method,
      req:Readable.from([data]),res:{writeHead(n:number,h:Record<string,string>){status=n;assert.equal(h["Cache-Control"],"no-store");},end(){}}
    } as never,{config} as never);
    return status;
  };
  assert.equal(await run(false,"GET",""),401);
  assert.equal(await run(true,"DELETE",""),405);
  assert.equal(await run(true,"PUT","x".repeat(16385)),413);
  assert.equal(await run(true,"PUT",'{"mode":"off"}'),200);
  assert.equal(await run(true,"GET",""),200);
});

test("CLI 配置与服务共用文件",t=>{
  const root=temp(t);
  const cli=(...args:string[])=>execFileSync(process.execPath,["--import","tsx","src/cli.ts","config","proxy",...args],{
    encoding:"utf8",env:{PATH:process.env.PATH,HOME:root,GATEWAY_DATA_DIR:root},timeout:15000,
  });
  assert.ok(!cli("set","--url","http://test:hidden@localhost:7890","--proxy-relay-ws").includes("hidden"));
  assert.equal(new NetworkProxyService(root,8787,{}).snapshot().proxyRelayWs,true);
  assert.equal(JSON.parse(cli("off")).enabled,false);
});

test("全局热切换释放旧池、Relay 默认直连按需启用，受保护请求先检查目标",async t=>{
  const {port,sockets} = await mock(t,"http");
  const config = manual("http://127.0.0.1:"+port);
  const first = new GatewayProxyDispatcher(config);
  installDispatcher(first);
  const target = new URL("http://public.invalid");
  const pool = first.forUrl(target);
  assert.equal(getGlobalDispatcher(),first);
  assert.equal((await fetch(target,{signal:AbortSignal.timeout(3000)})).status,204);
  const url = "ws://public.invalid/";
  assert.equal(createWebSocketProxyAgent(url,{forRelay:true}),undefined);
  installDispatcher(new GatewayProxyDispatcher({...config,proxyRelayWs:true}));
  for(let i=0;i<30 && sockets.size;i++) await new Promise(r=>setTimeout(r,10));
  assert.equal(sockets.size,0);
  assert.ok((pool as unknown as {closed:boolean}).closed);
  const ws = new WebSocket(url,{agent:createWebSocketProxyAgent(url,{forRelay:true}),handshakeTimeout:3000});
  await once(ws,"open");
  ws.terminate();
  await assert.rejects(readWeb("http://127.0.0.1"),{code:"network_ssrf_blocked"});
  const result = await testMcpConnectivity({transport:"http",url:"http://169.254.169.254"},{},{gatewayPort:8787});
  assert.equal(result.ok,false);
  installDispatcher(new GatewayProxyDispatcher(defaults));
});

test("受保护请求每跳检查，代理只能连接已校验的公网地址",async t=>{
  const {port,log} = await mock(t,"http");
  installDispatcher(new GatewayProxyDispatcher(manual("http://127.0.0.1:"+port)));
  t.after(()=>installDispatcher(new GatewayProxyDispatcher(defaults)));
  let calls = 0;
  await assert.rejects(readWeb("http://8.8.8.8/",8000,async ()=>{
    calls++;
    return Response.redirect("http://169.254.169.254/",302);
  }),{code:"network_ssrf_blocked"});
  assert.equal(calls,1);
  for (const host of ["metadata.google.internal","test.local","10.0.0.2","[::1]"]) {
    await assert.rejects(readWeb("http://"+host),{code:"network_ssrf_blocked"});
  }
  assert.equal(log.length,0);
  const service = new NetworkProxyService(temp(t),8787,{});
  const result = await service.test({targetUrl:"http://8.8.8.8/",draft:manual("http://127.0.0.1:"+port)});
  assert.equal(result.viaProxy,true);
  assert.match(log[0],/^CONNECT 8\.8\.8\.8:80 /);
});

test("切换账号不复用旧密码，保留同账号空密码语义",()=>{
  const prev = manual("http://alice:secret@localhost:7890");
  for (const change of [{username:"bob"},{username:"bob",password:""},{allProxy:"http://bob@localhost:7890"}]) {
    assert.equal(Boolean(mergeProxy(prev,change,8787).password),false);
  }
  assert.equal(mergeProxy(prev,{username:"alice",password:""},8787).password,prev.password);
  assert.equal(mergeProxy(prev,{username:"bob",password:"new"},8787).password,"new");
});

test("无时间戳的旧配置可读取",t=>{
  const dir = temp(t);
  for (const updatedAt of [undefined,""]) {
    fs.writeFileSync(path.join(dir,"network-proxy.json"),JSON.stringify({...manual("http://localhost:7890"),updatedAt}));
    assert.equal(new NetworkProxyService(dir,8787,{}).snapshot().mode,"manual");
  }
});

for (const mode of ["http","socks"] as const) test(mode+" 代理探测交给远端解析且拦截禁用目标",async t=>{
  const {port,log} = await mock(t,mode);
  const service = new NetworkProxyService(temp(t),8787,{});
  const draft = {...manual((mode==="http"?"http":"socks5h")+"://127.0.0.1:"+port),bypassPrivateNetworks:false};
  for(const host of ["10.0.0.1","[::1]","127.0.0.1","169.254.169.254","metadata","metadata.google.internal","a.local","a.internal.","a.localhost"]) {
    await assert.rejects(service.test({draft,targetUrl:"http://"+host}),/invalid_test_target/);
  }
  assert.equal(log.length,0);
  const host = "unresolved.invalid";
  const result = await service.test({draft,targetUrl:"http://"+host});
  assert.equal(result.ok,true,JSON.stringify(result));
  assert.ok(mode==="http" ? log[0].startsWith("CONNECT "+host+":80 ") : log[1].includes(Buffer.from(host).toString("hex")));
});

test("HTTPS 代理 TLS 握手停滞保留超时错误",async t=>{
  const {openTunnel} = await import("./network-proxy-tunnel.js");
  const server = net.createServer(socket=>socket.resume()).listen(0,"127.0.0.1");
  await once(server,"listening");
  t.after(()=>{server.close();});
  const proxy = new URL("https://127.0.0.1:"+(server.address() as net.AddressInfo).port);
  await assert.rejects(openTunnel(proxy,"example.com",443,true),/proxy_timeout/);
});
