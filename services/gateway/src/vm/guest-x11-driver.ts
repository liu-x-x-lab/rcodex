import { spawn, type ChildProcess } from "node:child_process";
import { constants as fsConstants } from "node:fs";
import { access, chmod, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { ComputerAction } from "../computer-use/computer-action.js";
import { ComputerUseError } from "../computer-use/computer-use-errors.js";
import type { GuestActionDriver } from "./agent-server.js";
import { resolveGuestBrowserBinary, type GuestBrowserBinary } from "./guest-browser-driver.js";
import {
  buildX11ChildEnv,
  GuestX11Capture,
  resolveX11Display,
  X11_DISPLAY_HEIGHT,
  X11_DISPLAY_WIDTH,
  type SpawnProcess,
} from "./guest-x11-capture.js";
import { GuestX11Input } from "./guest-x11-input.js";

const WMCTRL_BINARY = "/usr/bin/wmctrl";
const WINDOW_READY_TIMEOUT_MS = 10_000;
const WINDOW_CLASS_FALLBACK_AFTER_MS = 2000;
const CHILD_KILL_GRACE_MS = 1500;
const PERSISTENT_STOP_GRACE_MS = 3500;
const PERSISTENT_PROFILES_ROOT = "/var/lib/rcodex/browser-profiles";
const PERSISTENT_SPACE_ID_RE = /^bot-[A-Za-z0-9][A-Za-z0-9_-]{1,96}$/;
const CHROME_LOCK_FILES = ["SingletonLock", "SingletonCookie", "SingletonSocket", "DevToolsActivePort"] as const;

export interface GuestX11BrowserDriverOptions {
  preferredBinary?: GuestBrowserBinary;
  env?: NodeJS.ProcessEnv;
  profilesRoot?: string;
  hasRunningBrowserForDir?: (profileDir: string) => Promise<boolean>;
  canExecute?: (candidate: string) => Promise<boolean>;
  spawnProcess?: SpawnProcess;
  now?: () => number;
  mkdtempFn?: (prefix: string) => Promise<string>;
  rmFn?: (target: string, options: { recursive: boolean; force: boolean }) => Promise<void>;
  killProcessGroupFn?: (pgid: number, signal: NodeJS.Signals) => void;
}

const defaultCanExecute = async (candidate: string): Promise<boolean> => {
  try {
    await access(candidate, fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
};

const defaultHasRunningBrowserForDir = async (profileDir: string): Promise<boolean> => {
  try {
    const entries = await readdir("/proc");
    const targetFlag = `--user-data-dir=${profileDir}`;
    for (const entry of entries) {
      if (!/^\d+$/.test(entry)) continue;
      try {
        const raw = await readFile(`/proc/${entry}/cmdline`, "utf8");
        if (raw.split("\0").includes(targetFlag)) return true;
      } catch {
        // 进程已退出或无权限读取
      }
    }
    return false;
  } catch {
    return false;
  }
};

function validInitialUrl(url: string): boolean {
  if (url === "about:blank") return true;
  return url.length <= 2048 && /^https?:\/\/[A-Za-z0-9.-]{1,253}(?::\d{1,5})?(?:[/?#][^\r\n]*)?$/.test(url);
}

function parseWindowIds(raw: string): string[] {
  return raw
    .split(/\s+/)
    .map((item) => item.trim())
    .filter((item) => /^[0-9]+$/.test(item));
}

function parseDisplayGeometry(raw: string): { width: number; height: number } | undefined {
  const match = /^\s*(\d+)\s+(\d+)\s*$/.exec(raw);
  if (!match) return undefined;
  return { width: Number(match[1]), height: Number(match[2]) };
}

const defaultKillProcessGroup = (pgid: number, signal: NodeJS.Signals): void => {
  process.kill(-pgid, signal);
};

async function terminateChild(
  child: ChildProcess,
  graceMs = CHILD_KILL_GRACE_MS,
  processGroupKill?: (pgid: number, signal: NodeJS.Signals) => void,
): Promise<void> {
  const pid = child.pid;
  const signalProcess = (signal: NodeJS.Signals) => {
    if (pid && processGroupKill) {
      try {
        processGroupKill(pid, signal);
        return;
      } catch {
        // 进程组不存在或为单测模拟 PID 时回退直接向子进程发信号
      }
    }
    try {
      if (child.exitCode === null && child.signalCode === null) child.kill(signal);
    } catch {
      // 进程已退出时忽略
    }
  };

  if (!pid || child.exitCode !== null || child.signalCode !== null) {
    if (pid && processGroupKill) {
      try { processGroupKill(pid, "SIGKILL"); } catch { /* 进程组已清空 */ }
    }
    return;
  }

  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (pid && processGroupKill) {
        try { processGroupKill(pid, "SIGKILL"); } catch { /* 清扫残留子进程组 */ }
      }
      resolve();
    };
    const timer = setTimeout(() => {
      signalProcess("SIGKILL");
      finish();
    }, graceMs);
    timer.unref();
    child.once("exit", finish);
    signalProcess("SIGTERM");
  });
}

/**
 * 来宾 X11 完整 UI 浏览器驱动：无 CDP 端口启动 Chrome/Chromium 并最大化至 1280x900，
 * 通过 x11grab/maim stdout 抓帧与 xdotool XTest 键鼠通道执行操作。
 */
export class GuestX11BrowserDriver implements GuestActionDriver {
  private readonly envSource: NodeJS.ProcessEnv;
  private readonly canExecute: (candidate: string) => Promise<boolean>;
  private readonly spawnProcess: SpawnProcess;
  private readonly now: () => number;
  private readonly mkdtempFn: (prefix: string) => Promise<string>;
  private readonly rmFn: (target: string, options: { recursive: boolean; force: boolean }) => Promise<void>;
  private readonly killProcessGroupFn: (pgid: number, signal: NodeJS.Signals) => void;
  private readonly display: string;
  private readonly childEnv: NodeJS.ProcessEnv;
  private readonly capture: GuestX11Capture;
  private readonly input: GuestX11Input;
  private readonly activeChildren = new Set<ChildProcess>();
  private readonly sleepWaiters = new Set<() => void>();

  private readonly profilesRoot: string;
  private readonly hasRunningBrowserForDir: (profileDir: string) => Promise<boolean>;
  private browser?: ChildProcess;
  private browserBinary?: GuestBrowserBinary;
  private profile?: string;
  private persistentProfile = false;
  private stopped = false;

  constructor(private readonly options: GuestX11BrowserDriverOptions = {}) {
    this.envSource = options.env ?? process.env;
    this.profilesRoot = options.profilesRoot ?? PERSISTENT_PROFILES_ROOT;
    this.hasRunningBrowserForDir = options.hasRunningBrowserForDir ?? defaultHasRunningBrowserForDir;
    this.canExecute = options.canExecute ?? defaultCanExecute;
    this.spawnProcess = options.spawnProcess ?? spawn;
    this.now = options.now ?? Date.now;
    this.mkdtempFn = options.mkdtempFn ?? ((prefix) => mkdtemp(prefix));
    this.rmFn = options.rmFn ?? ((target, opts) => rm(target, opts));
    this.killProcessGroupFn = options.killProcessGroupFn ?? defaultKillProcessGroup;
    this.display = resolveX11Display(this.envSource);
    this.childEnv = buildX11ChildEnv(this.display, this.envSource);

    const trackChild = (child: ChildProcess) => {
      this.activeChildren.add(child);
      return () => {
        this.activeChildren.delete(child);
      };
    };
    const sleep = (ms: number) => this.sleep(ms);

    this.capture = new GuestX11Capture({
      display: this.display,
      env: this.childEnv,
      canExecute: this.canExecute,
      spawnProcess: this.spawnProcess,
      now: this.now,
      sleep,
      trackChild,
    });
    this.input = new GuestX11Input({
      env: this.childEnv,
      canExecute: this.canExecute,
      spawnProcess: this.spawnProcess,
      sleep,
      trackChild,
    });
  }

  private sleep(ms: number): Promise<void> {
    if (ms <= 0) return Promise.resolve();
    if (this.stopped) return Promise.reject(new ComputerUseError("COMPUTER_USE_VM_FAILED"));
    return new Promise<void>((resolve, reject) => {
      const cancel = () => {
        clearTimeout(timer);
        this.sleepWaiters.delete(cancel);
        reject(new ComputerUseError("COMPUTER_USE_VM_FAILED"));
      };
      const timer = setTimeout(() => {
        this.sleepWaiters.delete(cancel);
        resolve();
      }, ms);
      this.sleepWaiters.add(cancel);
    });
  }

  async start(): Promise<void> {
    this.stopped = false;
    this.browserBinary = await resolveGuestBrowserBinary(this.options.preferredBinary, this.canExecute);
    await this.capture.verifyAvailable();
    await this.input.verifyAvailable();
    const geometryRaw = await this.input.runXdotool(["getdisplaygeometry"]);
    const geometry = parseDisplayGeometry(geometryRaw);
    if (!geometry || geometry.width < X11_DISPLAY_WIDTH || geometry.height < X11_DISPLAY_HEIGHT) {
      throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
    }
  }

  private async preparePersistentProfileDir(spaceId: string): Promise<string> {
    if (!PERSISTENT_SPACE_ID_RE.test(spaceId)) {
      throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
    }
    const rootResolved = path.resolve(this.profilesRoot);
    await mkdir(rootResolved, { recursive: true, mode: 0o700 }).catch(() => undefined);
    const rootStat = await lstat(rootResolved).catch(() => undefined);
    if (!rootStat || !rootStat.isDirectory() || rootStat.isSymbolicLink()) {
      throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
    }
    const rootReal = await realpath(rootResolved);
    const target = path.resolve(rootResolved, spaceId);
    if (!target.startsWith(rootResolved + path.sep)) {
      throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
    }
    await mkdir(target, { recursive: true, mode: 0o700 });
    await chmod(target, 0o700);
    const targetStat = await lstat(target);
    if (!targetStat.isDirectory() || targetStat.isSymbolicLink()) {
      throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
    }
    const targetReal = await realpath(target);
    if (targetReal !== path.join(rootReal, spaceId)) {
      throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
    }
    if (await this.hasRunningBrowserForDir(targetReal)) {
      throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
    }
    // 仅清理 Chrome 崩溃残留的固定锁文件，防止下次启动 Failed to create SingletonLock。
    for (const lockName of CHROME_LOCK_FILES) {
      await this.rmFn(path.join(targetReal, lockName), { recursive: false, force: true }).catch(() => undefined);
    }
    return targetReal;
  }

  async clearProfile(spaceId: string): Promise<void> {
    if (!PERSISTENT_SPACE_ID_RE.test(spaceId)) {
      throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
    }
    const rootResolved = path.resolve(this.profilesRoot);
    let rootStat;
    try {
      rootStat = await lstat(rootResolved);
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return;
      throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
    }
    if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
      throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
    }
    const rootReal = await realpath(rootResolved);
    const target = path.resolve(rootResolved, spaceId);
    if (!target.startsWith(rootResolved + path.sep)) {
      throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
    }
    let targetStat;
    try {
      targetStat = await lstat(target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return;
      throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
    }
    if (targetStat.isSymbolicLink() || !targetStat.isDirectory()) {
      throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
    }
    const targetReal = await realpath(target);
    if (targetReal !== path.join(rootReal, spaceId)) {
      throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
    }
    if (await this.hasRunningBrowserForDir(targetReal)) {
      throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
    }
    await this.rmFn(targetReal, { recursive: true, force: true });
  }

  async initialize(
    initialUrl: string,
    initOptions?: { persistentBrowserSpaceId?: string; incognito?: boolean },
  ): Promise<void> {
    if (this.stopped || !validInitialUrl(initialUrl)) {
      throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
    }
    const binary = this.browserBinary ?? await resolveGuestBrowserBinary(this.options.preferredBinary, this.canExecute);
    this.browserBinary = binary;
    const incognito = initOptions?.incognito === true;
    const spaceId = !incognito ? initOptions?.persistentBrowserSpaceId : undefined;
    if (spaceId) {
      this.persistentProfile = true;
      this.profile = await this.preparePersistentProfileDir(spaceId);
    } else {
      this.persistentProfile = false;
      this.profile = await this.mkdtempFn(path.join(os.tmpdir(), "rcodex-guest-browser-"));
    }

    // 完整 UI 启动：严禁 --remote-debugging-port / --remote-debugging-address 与无头参数。
    const child = this.spawnProcess(
      binary,
      [
        `--user-data-dir=${this.profile}`,
        ...(incognito ? ["--incognito"] : []),
        "--window-position=0,0",
        `--window-size=${X11_DISPLAY_WIDTH},${X11_DISPLAY_HEIGHT}`,
        "--start-maximized",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-sync",
        "--password-store=basic",
        "--use-mock-keychain",
        "--disable-blink-features=AutomationControlled",
        initialUrl,
      ],
      { stdio: "ignore", shell: false, env: this.childEnv, detached: true },
    );
    this.browser = child;
    await new Promise<void>((resolve, reject) => {
      child.once("spawn", resolve);
      child.once("error", () => reject(new ComputerUseError("COMPUTER_USE_VM_FAILED")));
    });

    const startedAt = this.now();
    const deadline = startedAt + WINDOW_READY_TIMEOUT_MS;
    let windowId: string | undefined;
    while (this.now() < deadline && !this.stopped) {
      if (child.exitCode !== null || child.signalCode !== null) {
        throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
      }
      const allowClassFallback = this.now() - startedAt >= WINDOW_CLASS_FALLBACK_AFTER_MS;
      windowId = await this.findVisibleWindowId(child.pid, allowClassFallback);
      if (windowId) break;
      await this.sleep(100);
    }
    if (!windowId || this.stopped) {
      throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
    }

    await this.maximizeAndFocusWindow(windowId);
  }

  async health(): Promise<boolean> {
    if (this.stopped || !this.browser || this.browser.exitCode !== null || this.browser.signalCode !== null) {
      return false;
    }
    try {
      const geometry = parseDisplayGeometry(await this.input.runXdotool(["getdisplaygeometry"]));
      if (!geometry || geometry.width !== X11_DISPLAY_WIDTH || geometry.height !== X11_DISPLAY_HEIGHT) {
        return false;
      }
      const windowId = await this.findVisibleWindowId(this.browser.pid, true);
      return Boolean(windowId);
    } catch {
      return false;
    }
  }

  async execute(action: ComputerAction): Promise<unknown> {
    if (this.stopped) throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
    if (action.type === "screenshot") {
      return await this.capture.capture();
    }
    if (action.type === "zoom") {
      return await this.capture.capture(action.region);
    }
    await this.input.execute(action);
    return null;
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.capture.stop();
    this.input.stop();
    for (const cancel of [...this.sleepWaiters]) cancel();
    this.sleepWaiters.clear();

    const transientChildren = [...this.activeChildren];
    this.activeChildren.clear();
    const browser = this.browser;
    this.browser = undefined;

    const graceMs = this.persistentProfile ? PERSISTENT_STOP_GRACE_MS : CHILD_KILL_GRACE_MS;
    await Promise.allSettled([
      ...transientChildren.map((child) => terminateChild(child)),
      ...(browser ? [terminateChild(browser, graceMs, this.killProcessGroupFn)] : []),
    ]);

    const keepProfile = this.persistentProfile;
    this.persistentProfile = false;
    if (this.profile) {
      const profile = this.profile;
      this.profile = undefined;
      if (!keepProfile) {
        await this.rmFn(profile, { recursive: true, force: true });
      }
    }
  }

  private async findVisibleWindowId(pid: number | undefined, allowClassFallback: boolean): Promise<string | undefined> {
    if (pid) {
      try {
        const ids = parseWindowIds(await this.input.runXdotool(["search", "--onlyvisible", "--pid", String(pid)], 1000));
        if (ids.length) return ids[ids.length - 1];
      } catch {
        // 窗口尚未映射时返回空
      }
    }
    if (!allowClassFallback) return undefined;
    for (const pattern of ["google-chrome", "chromium"]) {
      try {
        const ids = parseWindowIds(await this.input.runXdotool(["search", "--onlyvisible", "--class", pattern], 1000));
        if (ids.length) return ids[ids.length - 1];
      } catch {
        // 忽略未匹配类名
      }
    }
    return undefined;
  }

  private async maximizeAndFocusWindow(windowId: string): Promise<void> {
    await this.input.runXdotool([
      "windowmove", windowId, "0", "0",
      "windowsize", windowId, String(X11_DISPLAY_WIDTH), String(X11_DISPLAY_HEIGHT),
    ]);
    try {
      await this.input.runXdotool(["windowactivate", windowId], 1500);
    } catch {
      // 无窗口管理器或已聚焦时不阻断启动
    }
    if (await this.canExecute(WMCTRL_BINARY)) {
      await this.runOptionalCommand(WMCTRL_BINARY, ["-i", "-r", windowId, "-b", "add,maximized_vert,maximized_horz"]);
    }
  }

  private async runOptionalCommand(binary: string, args: string[]): Promise<void> {
    await new Promise<void>((resolve) => {
      const child = this.spawnProcess(binary, args, {
        stdio: "ignore",
        shell: false,
        env: this.childEnv,
      });
      this.activeChildren.add(child);
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.activeChildren.delete(child);
        resolve();
      };
      const timer = setTimeout(() => {
        try {
          if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
        } catch {
          // 忽略已退出错误
        }
        done();
      }, 1500);
      timer.unref();
      child.once("error", done);
      child.once("close", done);
    });
  }
}
