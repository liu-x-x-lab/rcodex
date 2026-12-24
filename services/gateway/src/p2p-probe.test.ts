import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import dgram from "node:dgram";
import { EventEmitter } from "node:events";
import type http from "node:http";
import test from "node:test";
import {
  buildSignedP2pPacket,
  classifyNatType,
  DEFAULT_P2P_STUN_SERVERS,
  P2P_DNS_CACHE_MAX_ENTRIES,
  P2P_PROBE_DEFAULT_WINDOW_MS,
  P2P_PROBE_MAX_WINDOW_MS,
  P2P_PROBE_MIN_WINDOW_MS,
  P2pProbeCoordinator,
  P2pProbeError,
  clearP2pDnsCache,
  defaultP2pProbeCoordinator,
  getP2pDnsCacheSize,
  parseP2pProbeRequest,
  parseStunBindingResponse,
  queryStunServersOnSocket,
  resolveStunHostWithCache,
  verifySignedP2pPacket,
} from "./p2p-probe.js";
import { handleConsoleApiRoutes } from "./routes/console-api-routes.js";

function createTestStunServer(options?: {
  mappedIp?: string;
  mappedPort?: number;
  ignore?: boolean;
}): Promise<{
  port: number;
  close: () => Promise<void>;
}> {
  const sock = dgram.createSocket("udp4");
  const magic = Buffer.from([0x21, 0x12, 0xa4, 0x42]);
  sock.on("message", (msg, rinfo) => {
    if (options?.ignore) {
      return;
    }
    if (msg.length < 20 || msg.readUInt16BE(0) !== 0x0001 || msg.readUInt32BE(4) !== 0x2112a442) {
      return;
    }
    const mappedIp = options?.mappedIp ?? rinfo.address;
    const mappedPort = options?.mappedPort ?? rinfo.port;
    const res = Buffer.alloc(32);
    res.writeUInt16BE(0x0101, 0);
    res.writeUInt16BE(12, 2);
    magic.copy(res, 4);
    msg.subarray(8, 20).copy(res, 8);
    res.writeUInt16BE(0x0020, 20);
    res.writeUInt16BE(8, 22);
    res[25] = 0x01;
    res.writeUInt16BE((mappedPort & 0xffff) ^ 0x2112, 26);
    const octets = mappedIp.split(".").map((n) => Number.parseInt(n, 10));
    for (let i = 0; i < 4; i += 1) {
      res[28 + i] = octets[i]! ^ magic[i]!;
    }
    sock.send(res, rinfo.port, rinfo.address);
  });
  return new Promise((resolve, reject) => {
    sock.once("error", reject);
    sock.bind(0, "127.0.0.1", () => {
      resolve({
        port: sock.address().port,
        close: () => new Promise<void>((r) => sock.close(() => r())),
      });
    });
  });
}

test("parseP2pProbeRequest 校验候选数量、禁播/未指定 IP 与 timeoutMs 钳制", () => {
  const valid = parseP2pProbeRequest(
    {
      clientCandidates: [
        { ip: "192.168.1.20", port: 50001, family: "ipv4", type: "host" },
        { ip: "2001:db8::1", port: 50002, family: "ipv6", type: "srflx" },
      ],
      timeoutMs: 99999,
    },
    "relay.example.com",
  );
  assert.equal(valid.stunHost, "relay.example.com");
  assert.equal(valid.stunPort, 3478);
  assert.equal(valid.timeoutMs, P2P_PROBE_MAX_WINDOW_MS);

  const clampedLow = parseP2pProbeRequest(
    { stunHost: "127.0.0.1", clientCandidates: [], timeoutMs: 200 },
  );
  assert.equal(clampedLow.timeoutMs, P2P_PROBE_MIN_WINDOW_MS);
  assert.equal(
    parseP2pProbeRequest({ stunHost: "127.0.0.1", clientCandidates: [] }).timeoutMs,
    P2P_PROBE_DEFAULT_WINDOW_MS,
  );

  // 超过 8 个候选拒绝
  assert.throws(
    () => parseP2pProbeRequest({
      stunHost: "127.0.0.1",
      clientCandidates: Array.from({ length: 9 }, (_, i) => ({
        ip: `10.0.0.${i + 1}`,
        port: 40000 + i,
        family: "ipv4",
        type: "host",
      })),
    }),
    (err: unknown) => err instanceof P2pProbeError && err.statusCode === 400,
  );

  // 拒绝 0.0.0.0、::、组播与广播地址
  for (const [ip, family] of [
    ["0.0.0.0", "ipv4"],
    ["224.0.0.1", "ipv4"],
    ["255.255.255.255", "ipv4"],
    ["::", "ipv6"],
    ["ff02::1", "ipv6"],
    ["192.168.1.1", "ipv6"],
  ] as const) {
    assert.throws(
      () => parseP2pProbeRequest({
        stunHost: "127.0.0.1",
        clientCandidates: [{ ip, port: 5000, family, type: "host" }],
      }),
      (err: unknown) => err instanceof P2pProbeError && err.statusCode === 400,
      `${ip} (${family}) 应被拒绝`,
    );
  }

  // stunServers 优先级、默认国内 STUN 列表、去重与超限校验
  const defaultFallback = parseP2pProbeRequest({ clientCandidates: [] });
  assert.deepEqual(defaultFallback.stunServers, DEFAULT_P2P_STUN_SERVERS);
  assert.equal(defaultFallback.stunHost, "stun.miwifi.com");
  assert.equal(defaultFallback.stunPort, 3478);

  const singleHostOverride = parseP2pProbeRequest(
    { stunHost: "stun.custom.example", stunPort: 5349, clientCandidates: [] },
    "ignored.default.example",
  );
  assert.deepEqual(singleHostOverride.stunServers, [{ host: "stun.custom.example", port: 5349 }]);

  const multiOverride = parseP2pProbeRequest({
    stunHost: "ignored.single.example",
    stunServers: [
      { host: "stun.a.example" },
      { host: "stun.a.example", port: 3478 },
      { host: "stun.b.example", port: 3479 },
    ],
    clientCandidates: [],
  });
  assert.deepEqual(multiOverride.stunServers, [
    { host: "stun.a.example", port: 3478 },
    { host: "stun.b.example", port: 3479 },
  ]);

  assert.throws(
    () => parseP2pProbeRequest({ stunServers: [], clientCandidates: [] }),
    (err: unknown) => err instanceof P2pProbeError && err.statusCode === 400,
  );
  assert.throws(
    () =>
      parseP2pProbeRequest({
        stunServers: Array.from({ length: 7 }, (_, i) => ({ host: `stun-${i}.example`, port: 3478 })),
        clientCandidates: [],
      }),
    (err: unknown) => err instanceof P2pProbeError && err.statusCode === 400,
  );
});

test("多 STUN 并发探测支持提前收尾、srflx 去重与 NAT 类型交叉判定", async () => {
  assert.equal(classifyNatType([]), "unknown");
  assert.equal(classifyNatType([{ ip: "1.2.3.4", port: 4000, family: "ipv4" }]), "unknown");
  assert.equal(
    classifyNatType([
      { ip: "1.2.3.4", port: 4000, family: "ipv4" },
      { ip: "1.2.3.4", port: 4000, family: "ipv4" },
    ]),
    "cone",
  );
  assert.equal(
    classifyNatType([
      { ip: "1.2.3.4", port: 4000, family: "ipv4" },
      { ip: "1.2.3.4", port: 4001, family: "ipv4" },
    ]),
    "symmetric",
  );

  // 1) 2 个快响应同映射 IP:Port + 1 个丢包超时 -> 在宽限期内提前结束并判 cone，srflx 去重为 1 条
  const stunCone1 = await createTestStunServer({ mappedIp: "203.0.113.10", mappedPort: 41000 });
  const stunCone2 = await createTestStunServer({ mappedIp: "203.0.113.10", mappedPort: 41000 });
  const stunSilent = await createTestStunServer({ ignore: true });
  const sock1 = dgram.createSocket("udp4");
  await new Promise<void>((resolve) => sock1.bind(0, "127.0.0.1", () => resolve()));

  try {
    const startAt = Date.now();
    const coneRes = await queryStunServersOnSocket(
      sock1,
      [
        { host: "127.0.0.1", port: stunCone1.port },
        { host: "127.0.0.1", port: stunCone2.port },
        { host: "127.0.0.1", port: stunSilent.port },
      ],
      "ipv4",
      1_200,
      200,
    );
    const elapsed = Date.now() - startAt;
    assert.equal(coneRes.ok, true);
    assert.equal(coneRes.natType, "cone");
    assert.equal(coneRes.responsesCount, 2);
    assert.equal(coneRes.candidates.length, 1);
    assert.deepEqual(coneRes.candidates[0], {
      ip: "203.0.113.10",
      port: 41000,
      family: "ipv4",
      type: "srflx",
    });
    assert.ok(elapsed < 800, `期望提前收尾 (<800ms)，实际 ${elapsed}ms`);
  } finally {
    await new Promise<void>((resolve) => sock1.close(() => resolve()));
    await stunCone1.close();
    await stunCone2.close();
    await stunSilent.close();
  }

  // 2) 2 个 STUN 返回不同外网端口 -> 判 symmetric 并保留 2 条 srflx
  const stunSym1 = await createTestStunServer({ mappedIp: "203.0.113.10", mappedPort: 42001 });
  const stunSym2 = await createTestStunServer({ mappedIp: "203.0.113.10", mappedPort: 42002 });
  const sock2 = dgram.createSocket("udp4");
  await new Promise<void>((resolve) => sock2.bind(0, "127.0.0.1", () => resolve()));

  try {
    const symRes = await queryStunServersOnSocket(
      sock2,
      [
        { host: "127.0.0.1", port: stunSym1.port },
        { host: "127.0.0.1", port: stunSym2.port },
      ],
      "ipv4",
      1_200,
      200,
    );
    assert.equal(symRes.ok, true);
    assert.equal(symRes.natType, "symmetric");
    assert.equal(symRes.responsesCount, 2);
    assert.equal(symRes.candidates.length, 2);
  } finally {
    await new Promise<void>((resolve) => sock2.close(() => resolve()));
    await stunSym1.close();
    await stunSym2.close();
  }
});

test("UDP 打洞报文 HMAC-SHA256 签名与防篡改校验", () => {
  const key = randomBytes(32);
  const probeId = randomBytes(16).toString("hex");
  const packet = buildSignedP2pPacket({
    hmacKey: key,
    type: "ping",
    probeId,
    seq: 7,
    ts: 1733650000000,
  });
  assert.ok(packet.length < 200);
  const verified = verifySignedP2pPacket(packet, probeId, key, "ping");
  assert.deepEqual(verified, {
    v: 1,
    t: "ping",
    id: probeId,
    seq: 7,
    ts: 1733650000000,
    mac: verified?.mac,
  });

  // 篡改 seq 或错误类型被拒绝
  const parsed = JSON.parse(packet.toString("utf8")) as Record<string, unknown>;
  parsed.seq = 8;
  assert.equal(
    verifySignedP2pPacket(Buffer.from(JSON.stringify(parsed)), probeId, key, "ping"),
    undefined,
  );
  assert.equal(verifySignedP2pPacket(packet, probeId, key, "pong"), undefined);
});

test("parseStunBindingResponse 校验 Transaction ID 并解析 IPv4 XOR-MAPPED-ADDRESS", () => {
  const txId = randomBytes(12);
  const packet = Buffer.alloc(32);
  packet.writeUInt16BE(0x0101, 0);
  packet.writeUInt16BE(12, 2);
  packet.writeUInt32BE(0x2112a442, 4);
  txId.copy(packet, 8);
  packet.writeUInt16BE(0x0020, 20);
  packet.writeUInt16BE(8, 22);
  packet[25] = 0x01;
  packet.writeUInt16BE(45678 ^ 0x2112, 26);
  const magic = [0x21, 0x12, 0xa4, 0x42];
  const ipOctets = [198, 51, 100, 9];
  for (let i = 0; i < 4; i += 1) {
    packet[28 + i] = ipOctets[i]! ^ magic[i]!;
  }

  assert.deepEqual(parseStunBindingResponse(packet, txId), {
    ip: "198.51.100.9",
    port: 45678,
    family: "ipv4",
  });
  assert.equal(parseStunBindingResponse(packet, randomBytes(12)), undefined);
});

test("P2pProbeCoordinator 复用同一 UDP socket 完成 STUN + 双向 HMAC 打洞并在并发超限时 429", async (t) => {
  const stun = await createTestStunServer();
  t.after(() => stun.close());

  const appSock = dgram.createSocket("udp4");
  t.after(() => new Promise<void>((r) => appSock.close(() => r())));
  await new Promise<void>((resolve) => appSock.bind(0, "127.0.0.1", resolve));
  const appPort = appSock.address().port;

  const coordinator = new P2pProbeCoordinator(2, 500, 60);
  t.after(() => coordinator.disposeAll());

  const receivedPings: Array<{ seq: number; fromPort: number }> = [];
  const receivedPongs: Array<{ seq: number; ts: number }> = [];
  let probeId = "";
  let keyBuf = Buffer.alloc(0);

  appSock.on("message", (msg, rinfo) => {
    if (!probeId) return;
    const ping = verifySignedP2pPacket(msg, probeId, keyBuf, "ping");
    if (ping) {
      receivedPings.push({ seq: ping.seq, fromPort: rinfo.port });
    }
    const pong = verifySignedP2pPacket(msg, probeId, keyBuf, "pong");
    if (pong) {
      receivedPongs.push({ seq: pong.seq, ts: pong.ts });
    }
  });

  const res = await coordinator.startProbe({
    stunHost: "127.0.0.1",
    stunPort: stun.port,
    clientCandidates: [{ ip: "127.0.0.1", port: appPort, family: "ipv4", type: "host" }],
    timeoutMs: 1_500,
  });

  probeId = res.probeId;
  keyBuf = Buffer.from(res.hmacKey, "hex");
  assert.equal(res.ok, true);
  assert.equal(res.stunOk, true);
  const srflx = res.gatewayCandidates.find((c) => c.type === "srflx");
  assert.ok(srflx, "应返回 Gateway srflx 候选地址");
  assert.equal(srflx.ip, "127.0.0.1");

  // 等待收到 Gateway 主动打洞 ping，且源端口与 STUN 返回的 srflx 端口完全一致（同一 socket）
  await waitFor(() => receivedPings.length >= 1);
  assert.equal(receivedPings[0]?.fromPort, srflx.port);

  // App 向 Gateway srflx 发签名 ping，应收到回显 seq/ts 的签名 pong
  const pingPkt = buildSignedP2pPacket({
    hmacKey: keyBuf,
    type: "ping",
    probeId,
    seq: 42,
    ts: 1733650001234,
  });
  appSock.send(pingPkt, srflx.port, srflx.ip);
  await waitFor(() => receivedPongs.some((p) => p.seq === 42));
  assert.equal(receivedPongs.find((p) => p.seq === 42)?.ts, 1733650001234);

  // 第 2 个并发探测成功，第 3 个并发触发 429 p2p_probe_busy
  await coordinator.startProbe({
    stunHost: "127.0.0.1",
    stunPort: stun.port,
    clientCandidates: [],
    timeoutMs: 1_500,
  });
  assert.equal(coordinator.activeCount, 2);
  await assert.rejects(
    coordinator.startProbe({
      stunHost: "127.0.0.1",
      stunPort: stun.port,
      clientCandidates: [],
      timeoutMs: 1_500,
    }),
    (err: unknown) => err instanceof P2pProbeError && err.statusCode === 429 && err.code === "p2p_probe_busy",
  );

  // STUN 不可达时优雅降级返回 stunOk: false 而不抛 500
  coordinator.disposeAll();
  assert.equal(coordinator.activeCount, 0);
  const stunDown = await coordinator.startProbe({
    stunHost: "127.0.0.1",
    stunPort: 1,
    clientCandidates: [],
    timeoutMs: 1_500,
  });
  assert.equal(stunDown.stunOk, false);
  assert.ok(stunDown.stunError);
});

test("POST /diagnostics/p2p-probe 路由推导 STUN 主机、校验参数并返回 no-store", async (t) => {
  t.after(() => defaultP2pProbeCoordinator.disposeAll());
  const stun = await createTestStunServer();
  t.after(() => stun.close());

  const invokeRoute = async (body: unknown) => {
    const req = new EventEmitter() as http.IncomingMessage;
    req.headers = { host: "127.0.0.1:8787" };
    req.method = "POST";
    req.url = "/diagnostics/p2p-probe";

    let statusCode = 0;
    const headers: Record<string, unknown> = {};
    const chunks: Buffer[] = [];
    const res = {
      get statusCode() { return statusCode; },
      set statusCode(val: number) { statusCode = val; },
      writeHead(code: number, extraHeaders?: Record<string, unknown>) {
        statusCode = code;
        if (extraHeaders) {
          for (const [k, v] of Object.entries(extraHeaders)) {
            headers[k.toLowerCase()] = v;
          }
        }
        return this;
      },
      setHeader(name: string, value: unknown) {
        headers[name.toLowerCase()] = value;
      },
      getHeader(name: string) {
        return headers[name.toLowerCase()];
      },
      end(chunk?: Buffer | string) {
        if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      },
    } as unknown as http.ServerResponse;

    const handledPromise = handleConsoleApiRoutes(
      {
        req,
        res,
        url: "/diagnostics/p2p-probe",
        requestUrl: new URL("http://127.0.0.1:8787/diagnostics/p2p-probe"),
        pathname: "/diagnostics/p2p-probe",
        method: "POST",
        authorizedAsUser: true,
        authorizedAsBoard: false,
      },
      {
        config: { port: 8787, relayServiceUrl: "wss://127.0.0.1/relay/gateway" } as never,
        relayController: {
          getPublicBaseUrlForConnection: () => "https://127.0.0.1/gw-test",
          getStatus: () => ({ publicBaseUrl: "https://127.0.0.1/gw-test" }),
        } as never,
        sessionManager: { listSessions: () => [] } as never,
        unifiedProviderService: { getAllProviders: () => [] } as never,
        consoleDashboard: {} as never,
        filesystemRootsStore: {} as never,
        workspaceGitStatusService: {} as never,
        workspaceGitBrowserService: {} as never,
        workspaceGitHistoryService: {} as never,
        sessionImportJobService: {} as never,
      } as never,
    );

    queueMicrotask(() => {
      req.emit("data", Buffer.from(JSON.stringify(body), "utf8"));
      req.emit("end");
    });

    const handled = await handledPromise;
    assert.equal(handled, true);
    return {
      statusCode,
      headers,
      body: JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>,
    };
  };

  const invalid = await invokeRoute({
    clientCandidates: [{ ip: "0.0.0.0", port: 5000, family: "ipv4", type: "host" }],
  });
  assert.equal(invalid.statusCode, 400);
  assert.equal(invalid.body.error, "p2p_probe_invalid_request");

  const ok = await invokeRoute({
    stunServers: [{ host: "127.0.0.1", port: stun.port }],
    clientCandidates: [],
    timeoutMs: 1_500,
  });
  assert.equal(ok.statusCode, 200);
  assert.equal(ok.headers["cache-control"], "no-store");
  assert.equal(ok.body.stunHost, "127.0.0.1");
  assert.equal(ok.body.stunPort, stun.port);
  assert.equal(ok.body.stunOk, true);
  assert.equal(ok.body.natType, "unknown");
});

async function waitFor(predicate: () => boolean, timeoutMs = 1_500): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) {
      throw new Error("waitFor timed out");
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

test("resolveStunHostWithCache 支持 10 分钟 TTL、host+family 隔离、64 条淘汰与 600ms 硬超时", async (t) => {
  clearP2pDnsCache();
  t.after(() => clearP2pDnsCache());

  let now = 1_000_000;
  let lookupCalls = 0;

  const ip1 = await resolveStunHostWithCache("stun.example.com", 4, {
    nowMs: () => now,
    lookupFn: async () => {
      lookupCalls += 1;
      return { address: "203.0.113.10" };
    },
  });
  assert.equal(ip1, "203.0.113.10");
  assert.equal(lookupCalls, 1);

  // TTL 内命中缓存，不触发二次 lookup
  now += 5 * 60 * 1000;
  const ip2 = await resolveStunHostWithCache("STUN.EXAMPLE.COM", 4, {
    nowMs: () => now,
    lookupFn: async () => {
      lookupCalls += 1;
      return { address: "203.0.113.99" };
    },
  });
  assert.equal(ip2, "203.0.113.10");
  assert.equal(lookupCalls, 1);

  // 同 host 不同 family 独立缓存
  const ipV6 = await resolveStunHostWithCache("stun.example.com", 6, {
    nowMs: () => now,
    lookupFn: async () => {
      lookupCalls += 1;
      return { address: "2001:db8::10" };
    },
  });
  assert.equal(ipV6, "2001:db8::10");
  assert.equal(lookupCalls, 2);

  // 超过 10 分钟 TTL 失效重查
  now += 10 * 60 * 1000 + 1;
  const ipExpired = await resolveStunHostWithCache("stun.example.com", 4, {
    nowMs: () => now,
    lookupFn: async () => {
      lookupCalls += 1;
      return { address: "203.0.113.11" };
    },
  });
  assert.equal(ipExpired, "203.0.113.11");
  assert.equal(lookupCalls, 3);

  // 超过 64 条上限时淘汰最旧条目
  clearP2pDnsCache();
  for (let i = 0; i < P2P_DNS_CACHE_MAX_ENTRIES + 5; i += 1) {
    await resolveStunHostWithCache(`stun-${i}.example.com`, 4, {
      nowMs: () => now,
      lookupFn: async () => ({ address: `198.51.100.${(i % 200) + 1}` }),
    });
  }
  assert.equal(getP2pDnsCacheSize(), P2P_DNS_CACHE_MAX_ENTRIES);

  // 超时硬截断且不缓存失败记录
  clearP2pDnsCache();
  await assert.rejects(
    () =>
      resolveStunHostWithCache("slow.stun.example.com", 4, {
        timeoutMs: 30,
        lookupFn: () => new Promise(() => {}),
      }),
    /stun_dns_timeout/,
  );
  assert.equal(getP2pDnsCacheSize(), 0);
});
