import assert from "node:assert/strict";
import test from "node:test";
import {
  buildServerHealthSnapshot,
  buildServerSlowHealthSnapshot,
  SystemCpuUsageSampler,
  type BuildServerHealthInput,
} from "./server-health.js";

const baseGateway: BuildServerHealthInput["gateway"] = {
  host: "0.0.0.0",
  port: 8787,
  dataDir: process.cwd(),
  appReleaseDirectory: process.cwd(),
  allowedFilesystemRoots: [process.cwd()],
};

test("server health snapshot exposes safe runtime data", async () => {
  const snapshot = await buildServerHealthSnapshot({
    gateway: baseGateway,
    diskPaths: [process.cwd()],
  });

  assert.ok(snapshot.sampledAt);
  assert.ok(snapshot.cpu.coreCount >= 1);
  assert.ok(snapshot.memory.totalBytes > 0);
  assert.ok(snapshot.runtime.pid > 0);
  assert.ok(snapshot.disks.length >= 1);
  assert.equal(JSON.stringify(snapshot).includes("GATEWAY_AUTH_PASSWORD"), false);
  assert.equal(JSON.stringify(snapshot).toLowerCase().includes("mac"), false);
});

test("server health snapshot degrades when a disk path cannot be read", async () => {
  const snapshot = await buildServerHealthSnapshot({
    gateway: baseGateway,
    diskPaths: ["/rcodex-missing-disk"],
    system: {
      cpus: () => [
        {
          model: "Test CPU",
          speed: 3000,
          times: { user: 10, nice: 0, sys: 5, idle: 85, irq: 0 },
        },
      ],
      loadavg: () => [0.2, 0.2, 0.2],
      totalmem: () => 8 * 1024 ** 3,
      freemem: () => 5 * 1024 ** 3,
    },
    statfs: async () => {
      throw new Error("statfs failed");
    },
  });

  assert.equal(snapshot.degraded, true);
  assert.equal(snapshot.status, "attention");
  assert.equal(snapshot.disks[0]?.available, false);
  assert.equal(snapshot.risks.some((risk) => risk.id === "disk-unavailable"), true);
});

test("server health snapshot marks low disk and memory pressure as risks", async () => {
  const snapshot = await buildServerHealthSnapshot({
    gateway: baseGateway,
    diskPaths: ["/data"],
    system: {
      cpus: () => [
        {
          model: "Test CPU",
          speed: 3000,
          times: { user: 10, nice: 0, sys: 10, idle: 80, irq: 0 },
        },
      ],
      loadavg: () => [2.5, 2, 1.5],
      totalmem: () => 1_000,
      freemem: () => 50,
      uptime: () => 3600,
      networkInterfaces: () => ({
        eth0: [
          {
            address: "192.168.1.10",
            netmask: "255.255.255.0",
            family: "IPv4",
            internal: false,
            cidr: "192.168.1.10/24",
            mac: "00:11:22:33:44:55",
          },
        ],
      }),
    },
    processInfo: {
      pid: 1234,
      version: "v22.0.0",
      platform: "linux",
      arch: "x64",
      uptime: () => 120,
      memoryUsage: () => ({
        rss: 900,
        heapTotal: 700,
        heapUsed: 600,
        external: 0,
        arrayBuffers: 0,
      }),
    },
    statfs: async () => ({
      type: 0,
      bsize: 1,
      blocks: 1_000,
      bfree: 40,
      bavail: 40,
      files: 1_000,
      ffree: 100,
    }),
  });

  assert.equal(snapshot.status, "risk");
  assert.equal(snapshot.memory.usedPercent >= 95, true);
  assert.equal(snapshot.disks[0]?.usedPercent, 96);
  assert.equal(snapshot.risks.some((risk) => risk.id === "memory-critical"), true);
  assert.equal(snapshot.risks.some((risk) => risk.id === "disk-critical"), true);
  assert.equal(JSON.stringify(snapshot).includes("00:11:22:33:44:55"), false);
});

const vmPageSize = 16_384;
const vmStat = [
  `Mach Virtual Memory Statistics: (page size of ${vmPageSize} bytes)`,
  "Pages free: 1.",
  "File-backed pages: 20.",
  "Anonymous pages:    62.",
  "Pages purgeable:\t2",
  "Pages wired down:  24.",
  "Pages occupied by compressor:   12.  ",
].join("\r\n");

function createMemoryHealthInput(platform: string): BuildServerHealthInput {
  return {
    gateway: baseGateway,
    diskPaths: ["/data"],
    system: {
      cpus: () => [{
        model: "Test CPU",
        speed: 3000,
        times: { user: 10, nice: 0, sys: 5, idle: 85, irq: 0 },
      }],
      loadavg: () => [0.2, 0.2, 0.2],
      totalmem: () => 100 * vmPageSize,
      freemem: () => vmPageSize,
      networkInterfaces: () => ({}),
    },
    processInfo: { platform },
    statfs: async () => ({ type: 0, bsize: 1, blocks: 100, bfree: 50, bavail: 50 }),
    readTextFile: async () => "",
    readDirectory: async () => [],
  };
}

test("darwin memory uses Activity Monitor counts from the reusable slow snapshot", async () => {
  let reads = 0;
  let rss = 100;
  const input: BuildServerHealthInput = {
    ...createMemoryHealthInput("darwin"),
    processInfo: {
      platform: "darwin",
      memoryUsage: () => ({ rss, heapTotal: 70, heapUsed: 60, external: 0, arrayBuffers: 0 }),
    },
    readDarwinVmStat: async () => {
      reads++;
      return vmStat;
    },
  };
  const slowHealth = await buildServerSlowHealthSnapshot(input);
  const snapshot = await buildServerHealthSnapshot({ ...input, slowHealth });
  rss = 200;
  const next = await buildServerHealthSnapshot({ ...input, slowHealth });

  assert.equal(reads, 1);
  assert.deepEqual(slowHealth.darwinMemory, {
    totalBytes: 100 * vmPageSize,
    usedBytes: 96 * vmPageSize,
    freeBytes: 4 * vmPageSize,
    usedPercent: 96,
  });
  assert.deepEqual(snapshot.memory, {
    ...slowHealth.darwinMemory,
    process: { rssBytes: 100, heapTotalBytes: 70, heapUsedBytes: 60, externalBytes: 0, arrayBuffersBytes: 0 },
  });
  assert.equal(next.memory.usedPercent, 96);
  assert.equal(next.memory.process.rssBytes, 200);
  assert.equal(snapshot.status, "ok");
  assert.deepEqual(snapshot.risks, []);
  const serialized = JSON.stringify(snapshot).toLowerCase();
  assert.equal(serialized.includes("mac"), false);
  assert.equal(serialized.includes("darwinmemory"), false);
});

test("darwin memory clamps page counts and handles absent purgeable pages", async () => {
  const input = createMemoryHealthInput("darwin");
  const cases = [
    [vmStat.replace("Pages purgeable:\t2", ""), 98],
    [vmStat.replace("Pages purgeable:\t2", "Pages purgeable: 90."), 36],
    [vmStat.replace("62.", "100."), 100],
  ] as const;
  for (const [output, usedPercent] of cases) {
    const snapshot = await buildServerHealthSnapshot({ ...input, readDarwinVmStat: async () => output });
    assert.equal(snapshot.memory.usedPercent, usedPercent);
    assert.equal(snapshot.memory.freeBytes, (100 - usedPercent) * vmPageSize);
    assert.deepEqual(snapshot.risks, []);
  }
});

test("darwin memory falls back without reporting probe degradation or a memory risk", async () => {
  const failingReaders = [
    async () => { throw new Error("vm_stat timed out"); },
    async () => undefined,
    async () => "",
    async () => vmStat.replace("Pages occupied by compressor:", "Missing compressor field:"),
    async () => vmStat.replace(`page size of ${vmPageSize}`, "page size of 0"),
  ];
  for (const readDarwinVmStat of failingReaders) {
    const snapshot = await buildServerHealthSnapshot({ ...createMemoryHealthInput("darwin"), readDarwinVmStat });
    assert.equal(snapshot.memory.usedPercent, 99);
    assert.equal(snapshot.memory.freeBytes, vmPageSize);
    assert.equal(snapshot.degraded, false);
    assert.equal(snapshot.status, "ok");
    assert.deepEqual(snapshot.risks, []);
  }
});

test("darwin still reports CPU and disk risks when memory usage is high", async () => {
  const input = createMemoryHealthInput("darwin");
  const snapshot = await buildServerHealthSnapshot({
    ...input,
    system: { ...input.system, loadavg: () => [3, 3, 3] },
    statfs: async () => ({ type: 0, bsize: 1, blocks: 100, bfree: 10, bavail: 10 }),
    readDarwinVmStat: async () => vmStat,
  });
  assert.equal(snapshot.memory.usedPercent, 96);
  assert.equal(snapshot.status, "risk");
  assert.deepEqual(snapshot.risks.map(({ id }) => id), ["cpu-critical", "disk-low"]);
});

test("other platforms retain both memory thresholds without running vm_stat", async () => {
  for (const platform of ["linux", "openharmony", "win32"]) {
    const input = createMemoryHealthInput(platform);
    let reads = 0;
    for (const [usedPercent, id, tone] of [[90, "memory-high", "attention"], [95, "memory-critical", "risk"]] as const) {
      const snapshot = await buildServerHealthSnapshot({
        ...input,
        system: { ...input.system, freemem: () => (100 - usedPercent) * vmPageSize },
        readDarwinVmStat: async () => {
          reads++;
          return vmStat;
        },
      });
      assert.equal(snapshot.memory.usedPercent, usedPercent, platform);
      assert.equal(snapshot.status, tone, platform);
      assert.deepEqual(snapshot.risks.map((risk) => risk.id), [id], platform);
    }
    assert.equal(reads, 0, platform);
  }
});

test("server health CPU uses the delta between adjacent system samples", async () => {
  const sampler = new SystemCpuUsageSampler([{
    model: "Test CPU",
    speed: 3000,
    times: { user: 100, nice: 0, sys: 0, idle: 900, irq: 0 },
  }]);
  const snapshot = await buildServerHealthSnapshot({
    gateway: baseGateway,
    diskPaths: ["/data"],
    cpuUsageSampler: sampler,
    system: {
      cpus: () => [{
        model: "Test CPU",
        speed: 3000,
        times: { user: 150, nice: 0, sys: 50, idle: 1_000, irq: 0 },
      }],
      loadavg: () => [0.2, 0.1, 0.1],
    },
    statfs: async () => ({
      type: 1,
      bsize: 1,
      blocks: 1_000,
      bfree: 500,
      bavail: 500,
      files: 1_000,
      ffree: 500,
    }),
  });

  assert.equal(snapshot.cpu.usagePercent, 50);
});

test("server health deduplicates paths on the same filesystem", async () => {
  const snapshot = await buildServerHealthSnapshot({
    gateway: baseGateway,
    diskPaths: ["/data/project", "/data/releases"],
    statfs: async () => ({
      type: 0xEF53,
      bsize: 4096,
      blocks: 1_000,
      bfree: 400,
      bavail: 350,
      files: 10_000,
      ffree: 8_000,
    }),
  });

  assert.equal(snapshot.disks.length, 1);
  assert.equal(snapshot.disks[0]?.path, "/data/project");
});

// OpenHarmony 与 Linux 同内核，slow 快照也应采集 /proc 下的 swap 与压力指标
test("server slow health collects linux metrics on openharmony", async () => {
  const meminfoText = "MemTotal:       1000 kB\nSwapTotal:       500 kB\nSwapFree:       250 kB\n";
  const buildSnapshot = (platform: string) => buildServerSlowHealthSnapshot({
    gateway: baseGateway,
    diskPaths: [process.cwd()],
    statfs: async () => ({
      type: 0xEF53,
      bsize: 4096,
      blocks: 1_000,
      bfree: 400,
      bavail: 350,
    }),
    processInfo: {
      pid: 1234,
      version: "v24.18.1",
      platform,
      arch: "arm64",
      uptime: () => 120,
      memoryUsage: () => ({
        rss: 900,
        heapTotal: 700,
        heapUsed: 600,
        external: 0,
        arrayBuffers: 0,
      }),
    },
    readTextFile: async (targetPath: string) => {
      if (targetPath === "/proc/meminfo") {
        return meminfoText;
      }
      throw new Error("not readable");
    },
    readDirectory: async () => [],
  });

  const snapshot = await buildSnapshot("openharmony");
  assert.ok(snapshot.linux);
  assert.equal(snapshot.linux?.swap?.totalBytes, 500 * 1024);
  assert.equal(snapshot.linux?.swap?.freeBytes, 250 * 1024);

  // 非 Linux 内核平台（如 win32）不采集这些指标
  const other = await buildSnapshot("win32");
  assert.equal(other.linux, undefined);
});

test("server health does not probe appReleaseDirectory even when missing", async () => {
  const probedPaths: string[] = [];
  const snapshot = await buildServerHealthSnapshot({
    gateway: {
      ...baseGateway,
      dataDir: "/data",
      appReleaseDirectory: "/rcodex-missing-release-dir",
      allowedFilesystemRoots: [],
    },
    system: {
      cpus: () => [{
        model: "Test CPU",
        speed: 3000,
        times: { user: 10, nice: 0, sys: 5, idle: 85, irq: 0 },
      }],
      loadavg: () => [0.2, 0.2, 0.2],
      totalmem: () => 8 * 1024 ** 3,
      freemem: () => 5 * 1024 ** 3,
    },
    statfs: async (targetPath) => {
      probedPaths.push(targetPath);
      if (targetPath.includes("rcodex-missing-release-dir")) {
        throw new Error("ENOENT: no such file or directory");
      }
      return {
        type: 0xEF53,
        bsize: 4096,
        blocks: 1_000,
        bfree: 500,
        bavail: 500,
        files: 1_000,
        ffree: 500,
      };
    },
  });

  assert.deepEqual(probedPaths, ["/data"]);
  assert.equal(snapshot.degraded, false);
  assert.equal(snapshot.status, "ok");
  assert.equal(snapshot.risks.some((risk) => risk.id === "disk-unavailable"), false);
});
