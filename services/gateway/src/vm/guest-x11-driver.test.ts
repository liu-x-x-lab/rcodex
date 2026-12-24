import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import type { ChildProcess } from "node:child_process";
import { GuestX11BrowserDriver } from "./guest-x11-driver.js";
import { resolveX11Display, X11_MAX_STDOUT_BYTES } from "./guest-x11-capture.js";
import { mapKeysToXdotoolCombo, resolveAdaptiveTypeDelayMs } from "./guest-x11-input.js";

interface SpawnCall {
  command: string;
  args: string[];
  options: Record<string, unknown>;
  stdinText: string;
  kills: string[];
}

class FakeChild extends EventEmitter {
  pid = 4242;
  exitCode: number | null = null;
  signalCode: NodeJS.Signals | null = null;
  stdout = new PassThrough();
  stderr = new PassThrough();
  stdin = new PassThrough();
  constructor(private readonly record: SpawnCall) {
    super();
    const chunks: Buffer[] = [];
    this.stdin.on("data", (chunk: Buffer | string) => {
      chunks.push(Buffer.isBuffer(chunk) ? Buffer.from(chunk) : Buffer.from(chunk));
    });
    this.stdin.on("end", () => {
      this.record.stdinText = Buffer.concat(chunks).toString("utf8");
    });
  }
  kill(signal: NodeJS.Signals = "SIGTERM"): boolean {
    this.record.kills.push(signal);
    if (this.exitCode === null && this.signalCode === null) {
      this.signalCode = signal;
      queueMicrotask(() => this.emit("close", null, signal));
      queueMicrotask(() => this.emit("exit", null, signal));
    }
    return true;
  }
}

const VALID_JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(1024, 0x11)]);

test("resolveX11Display 仅允许本机 X11 DISPLAY 并拦截远程注入", () => {
  assert.equal(resolveX11Display({}), ":0");
  assert.equal(resolveX11Display({ DISPLAY: ":99" }), ":99");
  assert.equal(resolveX11Display({ DISPLAY: ":0.0" }), ":0.0");
  assert.throws(() => resolveX11Display({ DISPLAY: "10.0.0.2:0" }), { code: "COMPUTER_USE_VM_FAILED" });
  assert.throws(() => resolveX11Display({ DISPLAY: ":0;id" }), { code: "COMPUTER_USE_VM_FAILED" });
});

test("按键映射与自适应打字节拍符合契约", () => {
  assert.equal(mapKeysToXdotoolCombo(["Control", "Shift", "c"]), "ctrl+shift+c");
  assert.equal(mapKeysToXdotoolCombo(["PageUp"]), "Prior");
  assert.equal(mapKeysToXdotoolCombo(["Space"]), "space");
  assert.equal(resolveAdaptiveTypeDelayMs(16), 12);
  assert.equal(resolveAdaptiveTypeDelayMs(120), 4);
  assert.equal(resolveAdaptiveTypeDelayMs(500), 1);
  assert.equal(resolveAdaptiveTypeDelayMs(2000), 0);
});

test("GuestX11BrowserDriver 无 CDP 启动、窗口最大化、全动作覆盖与资源清理", async () => {
  const calls: SpawnCall[] = [];
  const removedProfiles: string[] = [];
  const groupKills: Array<{ pgid: number; signal: string }> = [];
  let browserChild: FakeChild | undefined;
  let visibleWindows = "9001\n";

  const spawnMock = ((command: string, args: string[], options: Record<string, unknown>) => {
    const record: SpawnCall = { command, args: [...args], options, stdinText: "", kills: [] };
    calls.push(record);
    const child = new FakeChild(record);

    if (command === "/usr/bin/google-chrome-stable") {
      browserChild = child;
      queueMicrotask(() => child.emit("spawn"));
      return child as unknown as ChildProcess;
    }

    if (command === "/usr/local/libexec/rcodex-x11-type" || (command === "/usr/bin/xdotool" && args[0] === "type")) {
      child.stdin.once("end", () => {
        child.stdout.end("");
        child.exitCode = 0;
        child.emit("close", 0);
      });
      return child as unknown as ChildProcess;
    }

    queueMicrotask(() => {
      if (command === "/usr/bin/xdotool") {
        if (args[0] === "getdisplaygeometry") child.stdout.end("1280 900\n");
        else if (args[0] === "search") child.stdout.end(visibleWindows);
        else child.stdout.end("");
        child.exitCode = 0;
        child.emit("close", 0);
        return;
      }
      if (command === "/usr/bin/wmctrl") {
        child.exitCode = 0;
        child.emit("close", 0);
        return;
      }
      if (command === "/usr/bin/maim" || command === "/usr/bin/ffmpeg") {
        child.stdout.end(VALID_JPEG);
        child.exitCode = 0;
        child.emit("close", 0);
      }
    });
    return child as unknown as ChildProcess;
  }) as unknown as typeof import("node:child_process").spawn;

  const driver = new GuestX11BrowserDriver({
    env: { DISPLAY: ":99", XAUTHORITY: "/home/browser/.Xauthority", HOME: "/home/browser" },
    canExecute: async (p) => [
      "/usr/bin/google-chrome-stable",
      "/usr/bin/maim",
      "/usr/bin/ffmpeg",
      "/usr/bin/xdotool",
      "/usr/bin/wmctrl",
      "/usr/local/libexec/rcodex-x11-type",
    ].includes(p),
    spawnProcess: spawnMock,
    mkdtempFn: async () => "/tmp/rcodex-guest-browser-test",
    rmFn: async (target) => { removedProfiles.push(target); },
    killProcessGroupFn: (pgid, signal) => {
      groupKills.push({ pgid, signal });
      if (browserChild && pgid === browserChild.pid) browserChild.kill(signal);
    },
  });

  await driver.start();
  await driver.initialize("https://example.com/login");

  const chromeCall = calls.find((c) => c.command === "/usr/bin/google-chrome-stable")!;
  assert.ok(chromeCall);
  assert.equal(chromeCall.options.shell, false);
  assert.equal(chromeCall.options.detached, true);
  assert.ok(!chromeCall.args.some((a) => a.includes("remote-debugging")));
  assert.ok(!chromeCall.args.some((a) => a.includes("headless")));
  assert.ok(chromeCall.args.includes("--window-size=1280,900"));
  assert.ok(chromeCall.args.includes("--start-maximized"));
  assert.equal(chromeCall.args.at(-1), "https://example.com/login");

  assert.ok(calls.some((c) => c.command === "/usr/bin/xdotool" && c.args.join(" ") === "windowmove 9001 0 0 windowsize 9001 1280 900"));
  assert.ok(calls.some((c) => c.command === "/usr/bin/wmctrl" && c.args.includes("add,maximized_vert,maximized_horz")));
  assert.equal(await driver.health(), true);

  visibleWindows = "";
  assert.equal(await driver.health(), false);
  visibleWindows = "9001\n";

  // 优先走 maim 抓帧（--quiet --format=jpg -m 7）与 zoom
  const shot = await driver.execute({ type: "screenshot" }) as { format: string; width: number; height: number; dataBase64: string };
  assert.equal(shot.format, "jpeg");
  assert.equal(shot.width, 1280);
  assert.equal(shot.height, 900);
  assert.ok(shot.dataBase64.length > 0);
  const shotCall = calls.filter((c) => c.command === "/usr/bin/maim").at(-1)!;
  assert.deepEqual(shotCall.args, ["--quiet", "--geometry=1280x900+0+0", "--format=jpg", "-m", "7"]);

  const zoom = await driver.execute({ type: "zoom", region: [100, 120, 400, 300] }) as { width: number; height: number };
  assert.equal(zoom.width, 400);
  assert.equal(zoom.height, 300);
  const zoomCall = calls.filter((c) => c.command === "/usr/bin/maim").at(-1)!;
  assert.deepEqual(zoomCall.args, ["--quiet", "--geometry=400x300+100+120", "--format=jpg", "-m", "7"]);

  // 所有输入动作（含未定位居中滚轮、drag 分步、优先走 /usr/local/libexec/rcodex-x11-type stdin 管道，绝不携带 --sync 阻塞参数）
  await driver.execute({ type: "scroll", direction: "down", amount: 3 });
  const scrollArgs = calls.at(-1)!.args;
  assert.deepEqual(scrollArgs, ["mousemove", "640", "450", "sleep", "0.02", "click", "--repeat", "3", "--delay", "20", "5"]);

  await driver.execute({ type: "left_click", coordinate: [20, 30] });
  const clickArgs = calls.at(-1)!.args;
  assert.deepEqual(clickArgs, ["mousemove", "20", "30", "sleep", "0.02", "click", "1"]);
  await driver.execute({ type: "double_click", coordinate: [40, 50] });
  await driver.execute({ type: "right_click", coordinate: [60, 70] });
  await driver.execute({ type: "drag", start: [10, 10], end: [110, 60] });
  await driver.execute({ type: "keypress", keys: ["Control", "a"] });
  await driver.execute({ type: "type", text: "秘密Password!@#123" });
  assert.ok(!calls.some((c) => c.command === "/usr/bin/xdotool" && c.args.includes("--sync")));

  const helperCall = calls.filter((c) => c.command === "/usr/local/libexec/rcodex-x11-type").at(-1)!;
  assert.deepEqual(helperCall.args, []);
  assert.equal(helperCall.stdinText, "秘密Password!@#123");

  await driver.stop();
  assert.ok(groupKills.some((k) => k.pgid === 4242 && k.signal === "SIGTERM"));
  assert.ok(groupKills.some((k) => k.pgid === 4242 && k.signal === "SIGKILL"));
  assert.deepEqual(removedProfiles, ["/tmp/rcodex-guest-browser-test"]);
  assert.equal(await driver.health(), false);
});

test("抓帧超 480KB 自动降质重抓，超 512KB/1MB 熔断，ffmpeg 备选及 xdotool 回退生效", async () => {
  let now = 10_000;
  const qualities: string[] = [];
  const calls: SpawnCall[] = [];
  let mode: "retry-ok" | "still-too-big" | "over-1mb" | "ffmpeg" = "retry-ok";

  const spawnMock = ((command: string, args: string[], options: Record<string, unknown>) => {
    const record: SpawnCall = { command, args: [...args], options, stdinText: "", kills: [] };
    calls.push(record);
    const child = new FakeChild(record);
    if (command === "/usr/bin/xdotool" && args[0] === "type") {
      child.stdin.once("end", () => {
        child.stdout.end("");
        child.exitCode = 0;
        child.emit("close", 0);
      });
      return child as unknown as ChildProcess;
    }

    queueMicrotask(() => {
      if (command === "/usr/bin/xdotool") {
        child.stdout.end("1280 900\n");
        child.exitCode = 0;
        child.emit("close", 0);
        return;
      }
      if (command === "/usr/bin/maim") {
        const mIdx = args.indexOf("-m");
        const q = args[mIdx + 1];
        qualities.push(q);
        if (mode === "over-1mb") {
          child.stdout.write(Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(X11_MAX_STDOUT_BYTES + 16, 1)]));
          return;
        }
        const size = mode === "retry-ok" ? (q === "7" ? 490 * 1024 : 200 * 1024) : 520 * 1024;
        child.stdout.end(Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(size, 2)]));
        child.exitCode = 0;
        child.emit("close", 0);
        return;
      }
      if (command === "/usr/bin/ffmpeg") {
        const qIdx = args.indexOf("-q:v");
        qualities.push(args[qIdx + 1]);
        child.stdout.end(VALID_JPEG);
        child.exitCode = 0;
        child.emit("close", 0);
      }
    });
    return child as unknown as ChildProcess;
  }) as unknown as typeof import("node:child_process").spawn;

  const driver = new GuestX11BrowserDriver({
    env: { DISPLAY: ":99" },
    canExecute: async (p) => ["/usr/bin/chromium", "/usr/bin/maim", "/usr/bin/xdotool"].includes(p),
    spawnProcess: spawnMock,
    now: () => now,
  });
  await driver.start();

  // maim 首抓 >480KB 自动降质为 -m 4 后成功
  const res = await driver.execute({ type: "screenshot" }) as { dataBase64: string };
  assert.deepEqual(qualities, ["7", "4"]);
  assert.ok(Buffer.from(res.dataBase64, "base64").byteLength <= 512 * 1024);

  // 缺失 rcodex-x11-type 时回退 xdotool --delay 35
  await driver.execute({ type: "type", text: "fallback-secret" });
  const fallbackTypeCall = calls.filter((c) => c.command === "/usr/bin/xdotool" && c.args[0] === "type").at(-1)!;
  assert.deepEqual(fallbackTypeCall.args, ["type", "--clearmodifiers", "--delay", "35", "--file", "-"]);
  assert.equal(fallbackTypeCall.stdinText, "fallback-secret");

  // 降质仍 >512KB 直接失败
  now += 300;
  mode = "still-too-big";
  await assert.rejects(driver.execute({ type: "screenshot" }), { code: "COMPUTER_USE_VM_FAILED" });

  // stdout > 1MB 内存熔断
  now += 300;
  mode = "over-1mb";
  await assert.rejects(driver.execute({ type: "screenshot" }), { code: "COMPUTER_USE_VM_FAILED" });

  // maim 不存在时回退 ffmpeg（不含 -framerate 1）
  const ffmpegDriver = new GuestX11BrowserDriver({
    env: { DISPLAY: ":0" },
    canExecute: async (p) => ["/usr/bin/chromium", "/usr/bin/ffmpeg", "/usr/bin/xdotool"].includes(p),
    spawnProcess: spawnMock,
  });
  await ffmpegDriver.start();
  qualities.length = 0;
  mode = "ffmpeg";
  await ffmpegDriver.execute({ type: "screenshot" });
  assert.deepEqual(qualities, ["7"]);
  const ffmpegCall = calls.filter((c) => c.command === "/usr/bin/ffmpeg").at(-1)!;
  assert.ok(!ffmpegCall.args.includes("-framerate"));
});

test("GuestX11BrowserDriver wait 在 stop 时立即中止并清理所有子进程", async () => {
  const driver = new GuestX11BrowserDriver({ env: { DISPLAY: ":0" } });
  const startedAt = Date.now();
  const waiting = driver.execute({ type: "wait", milliseconds: 10_000 });
  await driver.stop();
  await assert.rejects(waiting, { code: "COMPUTER_USE_VM_FAILED" });
  assert.ok(Date.now() - startedAt < 1000);
});
