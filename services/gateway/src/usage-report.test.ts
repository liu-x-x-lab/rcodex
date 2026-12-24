import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AppUsageRegistry, APP_USAGE_MAX_ENTRIES } from "./app-usage-registry.js";
import { describeGatewayDevice, memoryTier, simplifyCpuModel } from "./gateway-device-info.js";
import { deriveUsageReportUrl } from "./usage-report-client.js";
import { handleUsageReportRoute } from "./usage-report-route.js";
import { UsageReportScheduler } from "./usage-report-scheduler.js";

const GiB = 1024 ** 3;
const APP_ID = `ai-${"a".repeat(32)}`;

async function withTempDir<T>(run: (directory: string) => Promise<T>): Promise<T> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-usage-"));
  try {
    return await run(directory);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}

test("设备信息只输出粗粒度系统、硬件与运行环境", () => {
  const linux = describeGatewayDevice({
    platform: "linux",
    release: "5.15.167.4-microsoft-standard-WSL2",
    arch: "x64",
    cpuModel: "13th Gen Intel(R) Core(TM) i7-13700K",
    totalMemoryBytes: 31.2 * GiB,
    nodeVersion: "22.22.0",
    osReleaseText: 'NAME="Ubuntu"\nVERSION_ID="24.04"\n',
    dockerEnv: false,
  });
  assert.deepEqual(linux, {
    platform: "linux",
    osVersion: "Ubuntu 24.04",
    arch: "x64",
    cpuModel: "13th Gen Intel Core i7-13700K",
    memoryTier: "32G",
    nodeMajor: "22",
    runtimeEnv: "wsl",
  });
  const mac = describeGatewayDevice({
    platform: "darwin",
    release: "25.1.0",
    arch: "arm64",
    cpuModel: "Apple M4 Pro",
    totalMemoryBytes: 48 * GiB,
    nodeVersion: "24.1.0",
    dockerEnv: false,
  });
  assert.equal(mac.osVersion, "macOS 26.1");
  assert.equal(mac.memoryTier, "64G+");
  assert.equal(describeGatewayDevice({
    platform: "darwin", release: "24.5.0", arch: "arm64", cpuModel: "", totalMemoryBytes: 8 * GiB,
    nodeVersion: "22.0.0", dockerEnv: false,
  }).osVersion, "macOS 15.5");
  assert.equal(describeGatewayDevice({
    platform: "win32", release: "10.0.26100", arch: "x64", cpuModel: "", totalMemoryBytes: 16 * GiB,
    nodeVersion: "22.0.0", dockerEnv: false,
  }).osVersion, "Windows 11");
  assert.equal(describeGatewayDevice({
    platform: "linux", release: "6.8.0", arch: "x64", cpuModel: "", totalMemoryBytes: 2 * GiB,
    nodeVersion: "22.0.0", dockerEnv: true,
  }).runtimeEnv, "docker");
  assert.equal(simplifyCpuModel("AMD Ryzen 9 7950X 16-Core Processor"), "AMD Ryzen 9 7950X");
  assert.equal(memoryTier(3.8 * GiB), "<8G");
  assert.equal(memoryTier(7.7 * GiB), "8G");
  const openharmony = describeGatewayDevice({
    platform: "openharmony",
    release: "HongMeng Kernel 1.13.0",
    arch: "arm64",
    cpuModel: "",
    totalMemoryBytes: 16 * GiB,
    nodeVersion: "24.18.1",
    dockerEnv: false,
  });
  assert.equal(openharmony.platform, "openharmony");
  assert.equal(openharmony.osVersion, "OpenHarmony");
  assert.equal(openharmony.arch, "arm64");
  assert.equal(openharmony.memoryTier, "16G");
  assert.equal(openharmony.nodeMajor, "24");
  assert.equal(openharmony.runtimeEnv, "native");
});

test("App 信息缓存去重、按天记录、保留 30 天且最多 20 个", async () => {
  await withTempDir(async (directory) => {
    const filePath = path.join(directory, "apps.json");
    const registry = new AppUsageRegistry(filePath);
    const old = new Date("2026-09-01T00:00:00Z");
    const now = new Date("2026-11-06T08:00:00Z");
    await registry.record({ installId: `ai-${"b".repeat(32)}`, version: "1.5.0", platform: "ios" }, old);
    await registry.record({ installId: APP_ID, version: "1.5.0", platform: "android", model: "Pixel" }, now);
    await registry.record({ installId: APP_ID, version: "1.6.0", platform: "android", model: "Pixel" }, now);
    const listed = await registry.list(now);
    assert.equal(listed.length, 1);
    assert.equal(listed[0].version, "1.6.0");
    assert.equal(listed[0].lastSeenDay, "2026-11-06");
    // 重新加载文件结果一致，且不保存任何额外字段。
    const reloaded = await new AppUsageRegistry(filePath).list(now);
    assert.deepEqual(reloaded, listed);
    await assert.rejects(registry.record({ installId: "bad", version: "1", platform: "android" }, now));
    await assert.rejects(registry.record({ installId: APP_ID, version: "1", platform: "web" }, now));
    for (let index = 0; index < 30; index += 1) {
      await registry.record({
        installId: `ai-${index.toString(16).padStart(32, "0")}`,
        version: "1.6.0",
        platform: "ios",
      }, now);
    }
    assert.equal((await registry.list(now)).length, APP_USAGE_MAX_ENTRIES);
  });
});

test("上报地址由 Relay WebSocket 地址推导", () => {
  assert.equal(
    deriveUsageReportUrl("wss://relay.rcodex.org/relay/gateway"),
    "https://relay.rcodex.org/relay/reports",
  );
  assert.equal(
    deriveUsageReportUrl("ws://127.0.0.1:8790/relay/gateway"),
    "http://127.0.0.1:8790/relay/reports",
  );
});

function createScheduler(directory: string, overrides: Partial<ConstructorParameters<typeof UsageReportScheduler>[0]> = {}) {
  const sent: Array<{ url: string; payload: Record<string, unknown> }> = [];
  const timers: Array<{ callback: () => void; delayMs: number; cleared: boolean }> = [];
  const scheduler = new UsageReportScheduler({
    disabledByEnv: false,
    reportUrl: "https://relay.example/relay/reports",
    gatewayVersion: "1.6.0",
    preferenceFilePath: path.join(directory, "usage-report.json"),
    loadIdentity: async () => ({ installationId: `ri-${"c".repeat(32)}`, installationSecret: "s".repeat(43) }),
    describeDevice: () => ({
      platform: "linux", osVersion: "Ubuntu 24.04", arch: "x64", cpuModel: "AMD Ryzen 9 7950X",
      memoryTier: "32G", nodeMajor: "22", runtimeEnv: "native",
    }),
    listApps: async () => [],
    isRelayEnabled: () => true,
    wasUsedRecently: () => true,
    send: async (url, payload) => {
      sent.push({ url, payload: payload as Record<string, unknown> });
      return 202;
    },
    random: () => 0.5,
    setTimer: (callback, delayMs) => {
      const timer = { callback, delayMs, cleared: false };
      timers.push(timer);
      return timer as unknown as NodeJS.Timeout;
    },
    clearTimer: (timer) => {
      (timer as unknown as { cleared: boolean }).cleared = true;
    },
    ...overrides,
  });
  return { scheduler, sent, timers };
}

test("调度器启动后随机延迟上报，之后约 24 小时一次", async () => {
  await withTempDir(async (directory) => {
    const { scheduler, sent, timers } = createScheduler(directory);
    await scheduler.loadPreference();
    scheduler.start();
    assert.equal(timers.length, 1);
    assert.equal(timers[0].delayMs, 5.5 * 60 * 1_000);
    timers[0].callback();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(sent.length, 1);
    const payload = sent[0].payload;
    assert.equal(payload.version, 1);
    assert.deepEqual(Object.keys(payload).sort(), ["apps", "gateway", "installationId", "installationSecret", "version"]);
    assert.deepEqual(payload.gateway, {
      version: "1.6.0", platform: "linux", osVersion: "Ubuntu 24.04", arch: "x64",
      cpuModel: "AMD Ryzen 9 7950X", memoryTier: "32G", nodeMajor: "22", runtimeEnv: "native",
      relayEnabled: true, used: true,
    });
    assert.equal(timers.length, 2);
    assert.equal(timers[1].delayMs, 24 * 60 * 60 * 1_000);
    assert.ok(scheduler.getStatus().lastReportedAt);
    scheduler.stop();
    assert.equal(timers[1].cleared, true);
  });
});

test("关闭开关或环境变量关闭时不上报，失败不重试", async () => {
  await withTempDir(async (directory) => {
    const first = createScheduler(directory);
    first.scheduler.start();
    await first.scheduler.setEnabled(false);
    assert.equal(first.timers[0].cleared, true);
    assert.equal(await first.scheduler.reportNow(), false);
    assert.equal(first.sent.length, 0);
    // 偏好持久化，重新加载后仍为关闭。
    const reloaded = createScheduler(directory);
    await reloaded.scheduler.loadPreference();
    assert.equal(reloaded.scheduler.getStatus().enabled, false);

    const locked = createScheduler(directory, { disabledByEnv: true });
    assert.deepEqual(locked.scheduler.getStatus(), { enabled: false, lockedByEnv: true, tokenReportIntervalMinutes:60 as const });
    locked.scheduler.start();
    assert.equal(locked.timers.length, 0);

    const failing = createScheduler(path.join(directory, "fail"), {
      send: async () => {
        throw new Error("network down");
      },
    });
    assert.equal(await failing.scheduler.reportNow(), false);
    assert.equal(failing.timers.length, 0);
  });
});

test("上报路由：App 信息写入、开关读写、环境变量锁定", async () => {
  const recorded: unknown[] = [];
  let status = { enabled: true, lockedByEnv: false, tokenReportIntervalMinutes:60 as const };
  const deps = {
    recordApp: async (value: unknown) => {
      recorded.push(value);
    },
    isEnabled: () => status.enabled,
    getStatus: () => status,
    setEnabled: async (enabled = status.enabled) => {
      status = { ...status, enabled };
      return status;
    },
  };
  const app = { installId: APP_ID, version: "1.6.0", platform: "android" };
  assert.deepEqual(
    await handleUsageReportRoute({ method: "POST", pathname: "/app/usage-report", readBody: async () => app, deps }),
    { statusCode: 202, body: { ok: true, accepted: true } },
  );
  assert.equal(recorded.length, 1);
  assert.equal(
    (await handleUsageReportRoute({ method: "POST", pathname: "/console-api/usage-report", readBody: async () => ({ enabled: false }), deps }))?.statusCode,
    200,
  );
  assert.deepEqual(
    await handleUsageReportRoute({ method: "POST", pathname: "/app/usage-report", readBody: async () => app, deps }),
    { statusCode: 202, body: { ok: true, accepted: false } },
  );
  assert.equal(recorded.length, 1);
  assert.equal(
    (await handleUsageReportRoute({ method: "POST", pathname: "/console-api/usage-report", readBody: async () => ({}), deps }))?.statusCode,
    400,
  );
  status = { enabled: false, lockedByEnv: true, tokenReportIntervalMinutes:60 as const };
  assert.equal(
    (await handleUsageReportRoute({ method: "POST", pathname: "/console-api/usage-report", readBody: async () => ({ enabled: true }), deps }))?.statusCode,
    409,
  );
  assert.equal(
    await handleUsageReportRoute({ method: "GET", pathname: "/sessions", readBody: async () => ({}), deps }),
    undefined,
  );
});

test("统计间隔默认一小时，热更四档、拒绝非法值，关闭同时停表并异步撤回", async t=>{
  const { TokenTelemetryScheduler }=await import("./token-telemetry-scheduler.js");
  await withTempDir(async directory=>{
    const {scheduler,timers}=createScheduler(directory);
    await scheduler.loadPreference();
    scheduler.start();
    const calls:string[]=[];
    const tokens=new TokenTelemetryScheduler({
      preference:scheduler,reportUrl:"https://example.org/relay/reports",
      identity:async()=>({installationId:"ri-test",installationSecret:"fake-token"}),
      collect:()=>[],request:async(_url,init)=>{
        calls.push(String(init?.body));
        return Response.json({ok:true,profile:{publicOptIn:false}});
      }
    });
    const scheduled=t.mock.method(globalThis,"setTimeout");
    const cleared=t.mock.method(globalThis,"clearTimeout");
    tokens.start();
    const deps={recordApp:async()=>{},isEnabled:()=>true,getStatus:()=>scheduler.getStatus(),setEnabled:scheduler.configure.bind(scheduler)};
    const post=(body:unknown)=>handleUsageReportRoute({method:"POST",pathname:"/console-api/usage-report",readBody:async()=>body,deps});
    assert.equal(tokens.status().tokenReportIntervalMinutes,60);
    for(const invalid of [0,15,59,61,90,360.1,"60",null]){
      assert.deepEqual((await post({enabled:false,tokenReportIntervalMinutes:invalid}))?.body,{error:"invalid_report_interval",message:"请选择有效的上报频率。"});
    }
    for(const interval of [60,180,360,1440]) {
      assert.equal((await post({tokenReportIntervalMinutes:interval}))?.statusCode,200);
      const delay=Number(scheduled.mock.calls.at(-1)?.arguments[1]);
      assert.ok(delay>=interval*60000 && delay<=interval*60000+60000);
      assert.equal(tokens.status().tokenReportIntervalMinutes,interval);
    }
    assert.equal(timers.length,1);
    tokens.profile.observe(true);
    assert.equal((await post({enabled:false}))?.statusCode,200);
    assert.ok(timers[0].cleared);
    assert.ok(cleared.mock.calls.some(call=>call.arguments[0]===scheduled.mock.calls.at(-1)?.result));
    assert.deepEqual(calls,['{"publicOptIn":false}']);
    const reload=createScheduler(directory);
    await reload.scheduler.loadPreference();
    assert.equal(reload.scheduler.getStatus().tokenReportIntervalMinutes,1440);
    assert.equal(reload.scheduler.getStatus().enabled,false);
    tokens.stop();
  });
});

test("缺省及旧版非法间隔回落 60 分钟，偏好损坏时停发",async()=>{
  await withTempDir(async dir=>{
    const file=path.join(dir,"usage-report.json");
    for(const data of ['{"enabled":false}','{"enabled":false,"tokenReportIntervalMinutes":15}',"{"]) {
      await fs.writeFile(file,data);
      const {scheduler}=createScheduler(dir);
      await scheduler.loadPreference();
      assert.equal(scheduler.getStatus().enabled,false);
      assert.equal(scheduler.getStatus().tokenReportIntervalMinutes,60);
    }
  });
});
