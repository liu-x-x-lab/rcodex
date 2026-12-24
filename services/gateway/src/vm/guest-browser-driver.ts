import { spawn, type ChildProcess } from "node:child_process";
import { constants as fsConstants } from "node:fs";
import { access, mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import WebSocket from "ws";
import type { GuestActionDriver } from "./agent-server.js";
import type { ComputerAction } from "../computer-use/computer-action.js";
import { ComputerUseError } from "../computer-use/computer-use-errors.js";

export const GUEST_BROWSER_BINARIES = ["/usr/bin/google-chrome-stable", "/usr/bin/chromium"] as const;
export type GuestBrowserBinary = (typeof GUEST_BROWSER_BINARIES)[number];

const defaultCanExecute = async (candidate: string): Promise<boolean> => {
  try {
    await access(candidate, fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
};

/** 在受控固定枚举内按可执行性探测来宾浏览器路径，禁止外部传入任意可执行文件路径。 */
export async function resolveGuestBrowserBinary(
  preferred?: GuestBrowserBinary,
  canExecute: (candidate: string) => Promise<boolean> = defaultCanExecute,
): Promise<GuestBrowserBinary> {
  const candidates = preferred && GUEST_BROWSER_BINARIES.includes(preferred)
    ? [preferred, ...GUEST_BROWSER_BINARIES.filter(item => item !== preferred)]
    : [...GUEST_BROWSER_BINARIES];
  for (const candidate of candidates) {
    if (await canExecute(candidate)) return candidate;
  }
  throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
}

export class GuestBrowserDriver implements GuestActionDriver {
  constructor(
    private readonly preferredBinary?: GuestBrowserBinary,
    private readonly canExecute?: (candidate: string) => Promise<boolean>,
  ) {}
  private browser?: ChildProcess;
  private profile?: string;
  private socket?: WebSocket;
  private seq = 0;
  private nextFrameAt = 0;
  private stopped = false;
  private stopAbort = new AbortController();
  private readonly sleepWaiters = new Set<() => void>();
  private readonly pending = new Map<number, { resolve: (v: any) => void; reject: () => void; timer: NodeJS.Timeout }>();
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
    // 此进程只在来宾内部启动，Profile和CDP均不可从宿主/Relay直接访问。
    this.stopped = false;
    this.stopAbort = new AbortController();
    const binary = await resolveGuestBrowserBinary(this.preferredBinary, this.canExecute);
    this.profile = await mkdtemp(path.join(os.tmpdir(), "rcodex-guest-browser-"));
    const child = spawn(binary, ["--remote-debugging-address=127.0.0.1", "--remote-debugging-port=0",
      `--user-data-dir=${this.profile}`, "--no-first-run", "--no-default-browser-check", "--disable-sync", "--window-size=1280,900", "about:blank"],
      { stdio: "ignore", shell: false });
    this.browser = child;
    await new Promise<void>((resolve, reject) => { child.once("spawn", resolve); child.once("error", reject); });
    const deadline = Date.now() + 15000;
    let port = 0;
    while (Date.now() < deadline && !this.stopped) {
      if (child.exitCode !== null || child.signalCode !== null) throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
      try { port = Number((await readFile(path.join(this.profile, "DevToolsActivePort"), "utf8")).split("\n")[0]); if (port > 0 && port <= 65535) break; }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
      await this.sleep(100);
    }
    if (!port || this.stopped) throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
    const response = await fetch(`http://127.0.0.1:${port}/json/list`, {
      signal: AbortSignal.any([AbortSignal.timeout(3000), this.stopAbort.signal]),
    });
    const pages = await response.json() as { type: string; webSocketDebuggerUrl: string }[];
    const endpoint = pages.find(p => p.type === "page")?.webSocketDebuggerUrl;
    if (!endpoint || !endpoint.startsWith(`ws://127.0.0.1:${port}/`)) throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
    const socket = new WebSocket(endpoint, { maxPayload: 2 * 1024 * 1024, perMessageDeflate: false }); this.socket = socket;
    socket.on("message", data => {
      try {
        const response = JSON.parse(data.toString()), pending = this.pending.get(response.id);
        if (!pending) return;
        this.pending.delete(response.id); clearTimeout(pending.timer);
        if (response.error) pending.reject(); else pending.resolve(response.result);
      } catch { socket.terminate(); }
    });
    socket.on("close", () => { for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(); } this.pending.clear(); });
    await new Promise<void>((resolve, reject) => { socket.once("open", resolve); socket.once("error", reject); });
    await this.call("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  }
  private call(method: string, params: Record<string, unknown> = {}): Promise<any> {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN || this.pending.size >= 2) return Promise.reject(new ComputerUseError("COMPUTER_USE_VM_FAILED"));
    return new Promise((resolve, reject) => {
      const id = ++this.seq, fail = () => reject(new ComputerUseError("COMPUTER_USE_VM_FAILED"));
      const timer = setTimeout(() => { this.pending.delete(id); fail(); void this.stop(); }, 15000);
      this.pending.set(id, { resolve, reject: fail, timer });
      this.socket!.send(JSON.stringify({ id, method, params }), error => { if (error) { clearTimeout(timer); this.pending.delete(id); fail(); } });
    });
  }
  async initialize(initialUrl: string): Promise<void> {
    if (initialUrl === "about:blank") return;
    const result = await this.call("Page.navigate", { url: initialUrl });
    if (result?.errorText) throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
  }
  async health(): Promise<boolean> {
    const layout = await this.call("Page.getLayoutMetrics");
    return !!layout.cssVisualViewport && layout.cssVisualViewport.clientWidth > 0;
  }
  async execute(action: ComputerAction): Promise<unknown> {
    const mouse = (type: string, x: number, y: number, button = "left", clickCount = 1) => this.call("Input.dispatchMouseEvent", { type, x, y, button, clickCount });
    switch (action.type) {
      case "screenshot": case "zoom": {
        const delay = this.nextFrameAt - Date.now();
        if (delay > 0) await this.sleep(delay);
        this.nextFrameAt = Date.now() + 200;
        const clip = action.type === "zoom" ? { x: action.region[0], y: action.region[1], width: action.region[2], height: action.region[3], scale: 1 } : undefined;
        const data = await this.call("Page.captureScreenshot", { format: "jpeg", quality: 60, captureBeyondViewport: false, ...(clip ? { clip } : {}) });
        if (typeof data.data !== "string" || Buffer.byteLength(data.data, "base64") > 1024 * 1024) throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
        return { format: "jpeg", width: clip?.width ?? 1280, height: clip?.height ?? 900, dataBase64: data.data };
      }
      case "left_click": case "double_click": case "right_click": {
        const [x, y] = action.coordinate, button = action.type === "right_click" ? "right" : "left";
        await mouse("mousePressed", x, y, button, action.type === "double_click" ? 2 : 1);
        await mouse("mouseReleased", x, y, button, action.type === "double_click" ? 2 : 1); break;
      }
      case "drag":
        await mouse("mousePressed", ...action.start); await mouse("mouseMoved", ...action.end); await mouse("mouseReleased", ...action.end); break;
      case "scroll":
        await this.call("Input.dispatchMouseEvent", { type: "mouseWheel", x: 640, y: 450,
          deltaX: (action.direction === "left" ? -1 : action.direction === "right" ? 1 : 0) * action.amount * 80,
          deltaY: (action.direction === "up" ? -1 : action.direction === "down" ? 1 : 0) * action.amount * 80 }); break;
      case "type": await this.call("Input.insertText", { text: action.text }); break;
      case "keypress": {
        const modifiers = action.keys.reduce((n, key) => n | ({ Alt: 1, Control: 2, Meta: 4, Shift: 8 }[key as "Alt"] ?? 0), 0);
        const key = action.keys.find(key => !["Alt", "Control", "Meta", "Shift"].includes(key))!;
        await this.call("Input.dispatchKeyEvent", { type: "keyDown", key: key === "Space" ? " " : key, modifiers });
        await this.call("Input.dispatchKeyEvent", { type: "keyUp", key: key === "Space" ? " " : key, modifiers }); break;
      }
      case "wait": await this.sleep(action.milliseconds); break;
    }
    return null;
  }
  async stop(): Promise<void> {
    this.stopped = true;
    this.stopAbort.abort();
    for (const cancel of [...this.sleepWaiters]) cancel();
    this.sleepWaiters.clear();
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(); }
    this.pending.clear();
    this.socket?.terminate(); this.socket = undefined;
    const child = this.browser; this.browser = undefined;
    if (child?.pid && child.exitCode === null && child.signalCode === null) await new Promise<void>(resolve => {
      const timer = setTimeout(() => child.kill("SIGKILL"), 2000);
      child.once("exit", () => { clearTimeout(timer); resolve(); }); child.kill("SIGTERM");
    });
    if (this.profile) { await rm(this.profile, { recursive: true, force: true }); this.profile = undefined; }
  }
}
