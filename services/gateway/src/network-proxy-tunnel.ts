import net from "node:net";
import tls from "node:tls";
import { once } from "node:events";
import { hostOf, portOf } from "./network-proxy-types.js";

function address(host:string) {
  if (net.isIPv4(host)) return Buffer.from([1,...host.split(".").map(Number)]);
  if (net.isIPv6(host)) {
    const [left,right] = hostOf(new URL("http://[" + host + "]").hostname).split("::");
    const a = left ? left.split(":") : [];
    const b = right ? right.split(":") : [];
    const words = [...a,...Array(8-a.length-b.length).fill("0"),...b];
    return Buffer.concat([Buffer.from([4]),Buffer.from(words.map(x=>x.padStart(4,"0")).join(""),"hex")]);
  }
  const bytes = Buffer.from(host);
  if (!bytes.length || bytes.length>255) throw new Error("proxy_protocol_error");
  return Buffer.concat([Buffer.from([3,bytes.length]),bytes]);
}

// 精确读取握手字节，代理分片回复或目标提前发送首包时均不丢数据。
async function read(socket:net.Socket,n:number) {
  const result = Buffer.allocUnsafe(n);
  let offset = 0;
  while (offset < n) {
    // 分片到达时先消费已有数据，否则 readable 可能因缓冲区非空持续触发。
    const data = socket.read(Math.min(n-offset,socket.readableLength || 1)) as Buffer|null;
    if (data) {
      offset += data.copy(result,offset);
      continue;
    }
    if (socket.destroyed || socket.readableEnded) throw new Error("proxy_protocol_error");
    await once(socket,"readable");
  }
  return result;
}

async function socks(socket:net.Socket, proxy:URL, host:string, port:number) {
  const auth = Boolean(proxy.username);
  socket.write(Buffer.from([5,1,auth ? 2 : 0]));
  const hello = await read(socket,2);
  if (hello[0] !== 5) throw new Error("proxy_protocol_error");
  if (hello[1] !== (auth ? 2 : 0)) throw new Error("proxy_auth_failed");
  if (auth) {
    const user = Buffer.from(decodeURIComponent(proxy.username));
    const pass = Buffer.from(decodeURIComponent(proxy.password));
    socket.write(Buffer.concat([Buffer.from([1,user.length]),user,Buffer.from([pass.length]),pass]));
    const reply = await read(socket,2);
    if (reply[0] !== 1 || reply[1]) throw new Error("proxy_auth_failed");
  }
  socket.write(Buffer.concat([Buffer.from([5,1,0]),address(host),Buffer.from([port>>8,port&255])]));
  const reply = await read(socket,4);
  if (reply[0] !== 5 || reply[2]) throw new Error("proxy_protocol_error");
  if (reply[1]) throw new Error(reply[1] === 5 ? "proxy_refused" : "proxy_protocol_error");
  const length = reply[3] === 1 ? 4 : reply[3] === 4 ? 16 : reply[3] === 3 ? (await read(socket,1))[0] : 0;
  if (!length) throw new Error("proxy_protocol_error");
  await read(socket,length+2);
}

async function httpConnect(socket:net.Socket,proxy:URL,host:string,port:number) {
  const target = (net.isIPv6(host) ? "["+host+"]" : host) + ":" + port;
  const credentials = decodeURIComponent(proxy.username)+":"+decodeURIComponent(proxy.password);
  const auth = proxy.username ? "Proxy-Authorization: Basic "+Buffer.from(credentials).toString("base64")+"\r\n" : "";
  socket.write("CONNECT "+target+" HTTP/1.1\r\nHost: "+target+"\r\n"+auth+"\r\n");
  let header = "";
  while (!header.endsWith("\r\n\r\n")) {
    if (header.length >= 16384) throw new Error("proxy_protocol_error");
    header += (await read(socket,1)).toString("latin1");
  }
  if (/^HTTP\/1\.[01] 407\b/.test(header)) throw new Error("proxy_auth_failed");
  if (!/^HTTP\/1\.[01] 200\b/.test(header)) throw new Error("proxy_protocol_error");
}

function secure(socket:net.Socket,host:string) {
  return tls.connect({socket, host, servername: net.isIP(host) ? undefined : host,
    ALPNProtocols:["http/1.1"],rejectUnauthorized:true});
}

export async function openTunnel(proxy:URL,host:string,port:number,encrypted:boolean,pinned?:string) {
  const peer = hostOf(proxy.hostname);
  let socket:net.Socket = net.connect({host:peer,port:portOf(proxy)});
  let timer!: NodeJS.Timeout;
  const closed = new Promise<never>((_,reject)=>{
    // TLS 包装后原始 socket 的 close 可能先于 TLS 错误到达，先确定超时结果再清理。
    timer = setTimeout(()=>reject(new Error("proxy_timeout")),8000);
    socket.once("close",()=>reject(new Error("proxy_protocol_error")));
  });
  async function connect() {
    await once(socket,"connect");
    if (proxy.protocol === "https:") {
      socket = secure(socket,peer);
      await once(socket,"secureConnect");
    }
    const handshake = proxy.protocol.startsWith("socks") ? socks : httpConnect;
    await handshake(socket,proxy,pinned || host,port);
    if (encrypted) {
      socket = secure(socket,host);
      await once(socket,"secureConnect");
    }
    return socket;
  }
  try { return await Promise.race([connect(),closed]); }
  catch (error) { socket.destroy(); throw error; }
  finally { clearTimeout(timer); }
}
