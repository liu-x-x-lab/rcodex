import assert from "node:assert/strict";
import dgram from "node:dgram";
import test from "node:test";
import {
  DEFAULT_P2P_STUN_SERVERS,
  P2P_STUN_DNS_CACHE_MAX_ENTRIES,
  bindDgramZero,
  clearStunDnsCache,
  closeDgramSafely,
  gatherDesktopP2pCandidates,
  getStunDnsCacheSize,
  queryStunServersOnSocket,
  resolveStunHostWithCache,
} from "../src/p2p-stun.js";

function createTestStunServer(mappedIp = "203.0.113.88", mappedPort = 54321) {
  const socket = dgram.createSocket("udp4");
  socket.on("message", (msg, rinfo) => {
    if (msg.length < 20 || msg.readUInt16BE(0) !== 0x0001) return;
    const txId = msg.subarray(8, 20);
    const resp = Buffer.alloc(32);
    resp.writeUInt16BE(0x0101, 0);
    resp.writeUInt16BE(12, 2);
    resp.writeUInt32BE(0x2112a442, 4);
    txId.copy(resp, 8);
    resp.writeUInt16BE(0x0020, 20);
    resp.writeUInt16BE(8, 22);
    resp[24] = 0x00;
    resp[25] = 0x01;
    resp.writeUInt16BE(mappedPort ^ 0x2112, 26);
    const octets = mappedIp.split(".").map((n) => Number.parseInt(n, 10));
    const cookie = [0x21, 0x12, 0xa4, 0x42];
    for (let i = 0; i < 4; i += 1) {
      resp[28 + i] = (octets[i] ?? 0) ^ cookie[i];
    }
    socket.send(resp, rinfo.port, rinfo.address);
  });
  return new Promise((resolve, reject) => {
    socket.once("error", reject);
    socket.bind(0, "127.0.0.1", () => {
      resolve({
        port: socket.address().port,
        close: () => new Promise((done) => socket.close(() => done())),
      });
    });
  });
}

test("DEFAULT_P2P_STUN_SERVERS 国内直连优先且包含 relay.rcodex.org 兜底", () => {
  assert.deepEqual(
    DEFAULT_P2P_STUN_SERVERS.map((s) => s.host),
    ["stun.hitv.com", "stun.chat.bilibili.com", "stun.miwifi.com", "relay.rcodex.org"],
  );
});

test("resolveStunHostWithCache 支持 10 分钟 TTL、host+family 隔离、64 条淘汰与 600ms 硬超时", async (t) => {
  clearStunDnsCache();
  t.after(() => clearStunDnsCache());

  let now = 1_000_000;
  let calls = 0;

  const ip1 = await resolveStunHostWithCache("stun.hitv.com", 4, {
    nowMs: () => now,
    lookupFn: async () => {
      calls += 1;
      return { address: "203.0.113.10" };
    },
  });
  assert.equal(ip1, "203.0.113.10");
  assert.equal(calls, 1);

  now += 5 * 60 * 1000;
  const ip2 = await resolveStunHostWithCache("STUN.HITV.COM", 4, {
    nowMs: () => now,
    lookupFn: async () => {
      calls += 1;
      return { address: "203.0.113.99" };
    },
  });
  assert.equal(ip2, "203.0.113.10");
  assert.equal(calls, 1);

  const ipV6 = await resolveStunHostWithCache("stun.hitv.com", 6, {
    nowMs: () => now,
    lookupFn: async () => {
      calls += 1;
      return { address: "2409:8a50::1" };
    },
  });
  assert.equal(ipV6, "2409:8a50::1");
  assert.equal(calls, 2);

  now += 10 * 60 * 1000 + 1;
  const expired = await resolveStunHostWithCache("stun.hitv.com", 4, {
    nowMs: () => now,
    lookupFn: async () => {
      calls += 1;
      return { address: "203.0.113.11" };
    },
  });
  assert.equal(expired, "203.0.113.11");
  assert.equal(calls, 3);

  clearStunDnsCache();
  for (let i = 0; i < P2P_STUN_DNS_CACHE_MAX_ENTRIES + 4; i += 1) {
    await resolveStunHostWithCache(`stun-${i}.example.com`, 4, {
      nowMs: () => now,
      lookupFn: async () => ({ address: `198.51.100.${(i % 200) + 1}` }),
    });
  }
  assert.equal(getStunDnsCacheSize(), P2P_STUN_DNS_CACHE_MAX_ENTRIES);

  clearStunDnsCache();
  await assert.rejects(
    () =>
      resolveStunHostWithCache("slow.stun.example.com", 4, {
        timeoutMs: 30,
        lookupFn: () => new Promise(() => {}),
      }),
    /stun_dns_timeout/,
  );
  assert.equal(getStunDnsCacheSize(), 0);
});

test("gatherDesktopP2pCandidates 并发 STUN 探测、NAT 交叉判定与公网 IPv6 host 优先采集", async (t) => {
  const stun1 = await createTestStunServer("203.0.113.88", 54321);
  const stun2 = await createTestStunServer("203.0.113.88", 54321);
  t.after(async () => {
    await stun1.close();
    await stun2.close();
  });

  const udp4 = dgram.createSocket("udp4");
  await bindDgramZero(udp4, "127.0.0.1");
  t.after(() => closeDgramSafely(udp4));

  const res = await queryStunServersOnSocket(
    udp4,
    [
      { host: "127.0.0.1", port: stun1.port },
      { host: "127.0.0.1", port: stun2.port },
    ],
    "ipv4",
    800,
    100,
  );
  assert.equal(res.ok, true);
  assert.equal(res.natType, "cone");
  assert.equal(res.candidates.length, 1);
  assert.equal(res.candidates[0].ip, "203.0.113.88");

  const gathered = await gatherDesktopP2pCandidates({
    udp4,
    udp6: { address: () => ({ port: 51234 }) },
    servers: [{ host: "127.0.0.1", port: stun1.port }],
    stunTimeoutMs: 500,
    stunGraceMs: 50,
    networkInterfacesFn: () => ({
      eth0: [
        { address: "fe80::1", family: "IPv6", internal: false },
        { address: "2409:8a50:4a4:1234::2", family: "IPv6", internal: false },
        { address: "192.168.2.50", family: "IPv4", internal: false },
      ],
    }),
  });
  assert.equal(gathered.localHasPublicIpv6, true);
  assert.equal(gathered.clientCandidates[0].ip, "2409:8a50:4a4:1234::2");
  assert.ok(gathered.clientCandidates.some((c) => c.type === "srflx" && c.ip === "203.0.113.88"));
});
