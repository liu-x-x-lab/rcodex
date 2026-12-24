import { spawn, type ChildProcess } from "node:child_process";
import { constants as fsConstants } from "node:fs";
import { access } from "node:fs/promises";
import type { ComputerAction } from "../computer-use/computer-action.js";
import { ComputerUseError } from "../computer-use/computer-use-errors.js";
import { X11_DISPLAY_HEIGHT, X11_DISPLAY_WIDTH, type SpawnProcess } from "./guest-x11-capture.js";

export const XDOTOOL_BINARY = "/usr/bin/xdotool";
export const X11_TYPE_HELPER_BINARY = "/usr/local/libexec/rcodex-x11-type";
export const X11_INPUT_TIMEOUT_MS = 2000;
export const X11_TYPE_TIMEOUT_MS = 4200;
const XDOTOOL_FALLBACK_TYPE_DELAY_MS = 35;
const MOUSE_SETTLE_SLEEP_SEC = "0.02";
const DRAG_STEPS = 5;
const DRAG_STEP_DELAY_MS = 15;

const MODIFIER_ORDER = ["Control", "Alt", "Shift", "Meta"] as const;
const MODIFIER_KEYSYM: Record<string, string> = {
  Control: "ctrl",
  Alt: "alt",
  Shift: "shift",
  Meta: "super",
};

const KEYSYM_MAP: Record<string, string> = {
  Enter: "Return",
  Tab: "Tab",
  Escape: "Escape",
  Backspace: "BackSpace",
  Delete: "Delete",
  Space: "space",
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  Home: "Home",
  End: "End",
  PageUp: "Prior",
  PageDown: "Next",
  ...Object.fromEntries(
    [..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"].map((ch) => [ch, ch]),
  ),
};

const SCROLL_BUTTON: Record<"up" | "down" | "left" | "right", string> = {
  up: "4",
  down: "5",
  left: "6",
  right: "7",
};

export interface GuestX11InputOptions {
  env: NodeJS.ProcessEnv;
  canExecute?: (candidate: string) => Promise<boolean>;
  spawnProcess?: SpawnProcess;
  sleep?: (ms: number) => Promise<void>;
  trackChild?: (child: ChildProcess) => () => void;
}

const defaultCanExecute = async (candidate: string): Promise<boolean> => {
  try {
    await access(candidate, fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
};

/** 将白名单键盘动作转换为 xdotool KeySym 组合键。 */
export function mapKeysToXdotoolCombo(keys: string[]): string {
  const activeModifiers: string[] = [];
  let mainKey: string | undefined;
  for (const mod of MODIFIER_ORDER) {
    if (keys.includes(mod)) activeModifiers.push(MODIFIER_KEYSYM[mod]);
  }
  for (const key of keys) {
    if (MODIFIER_KEYSYM[key]) continue;
    const mapped = KEYSYM_MAP[key];
    if (!mapped || mainKey !== undefined) {
      throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
    }
    mainKey = mapped;
  }
  if (!mainKey) throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
  return [...activeModifiers, mainKey].join("+");
}

/** 根据文本长度选择自适应打字间隔（ms），避免长文本触发 5s WS ACK 超时。 */
export function resolveAdaptiveTypeDelayMs(textLength: number): number {
  if (textLength <= 64) return 12;
  if (textLength <= 300) return 4;
  if (textLength <= 1000) return 1;
  return 0;
}

/**
 * X11 / XTest 键鼠输入执行器：通过 /usr/bin/xdotool（shell:false）执行，
 * type 严格经 stdin 管道一次性传输后清零缓冲区，禁止剪贴板与命令行泄露。
 */
export class GuestX11Input {
  private readonly canExecute: (candidate: string) => Promise<boolean>;
  private readonly spawnProcess: SpawnProcess;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private pointerPositioned = false;
  private stopped = false;
  private hasTypeHelper?: boolean;

  constructor(private readonly options: GuestX11InputOptions) {
    this.canExecute = options.canExecute ?? defaultCanExecute;
    this.spawnProcess = options.spawnProcess ?? spawn;
    this.sleepFn = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  async verifyAvailable(): Promise<void> {
    this.stopped = false;
    this.pointerPositioned = false;
    if (!await this.canExecute(XDOTOOL_BINARY)) {
      throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
    }
    this.hasTypeHelper = await this.canExecute(X11_TYPE_HELPER_BINARY);
  }

  stop(): void {
    this.stopped = true;
  }

  async execute(action: Exclude<ComputerAction, { type: "screenshot" | "zoom" }>): Promise<void> {
    if (this.stopped) throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
    switch (action.type) {
      case "left_click": {
        const [x, y] = action.coordinate;
        await this.runXdotool(["mousemove", String(x), String(y), "sleep", MOUSE_SETTLE_SLEEP_SEC, "click", "1"]);
        this.pointerPositioned = true;
        return;
      }
      case "double_click": {
        const [x, y] = action.coordinate;
        await this.runXdotool(["mousemove", String(x), String(y), "sleep", MOUSE_SETTLE_SLEEP_SEC, "click", "--repeat", "2", "--delay", "60", "1"]);
        this.pointerPositioned = true;
        return;
      }
      case "right_click": {
        const [x, y] = action.coordinate;
        await this.runXdotool(["mousemove", String(x), String(y), "sleep", MOUSE_SETTLE_SLEEP_SEC, "click", "3"]);
        this.pointerPositioned = true;
        return;
      }
      case "drag": {
        const [sx, sy] = action.start;
        const [ex, ey] = action.end;
        await this.runXdotool(["mousemove", String(sx), String(sy), "sleep", MOUSE_SETTLE_SLEEP_SEC, "mousedown", "1"]);
        this.pointerPositioned = true;
        for (let step = 1; step <= DRAG_STEPS; step++) {
          if (this.stopped) throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
          const ix = Math.round(sx + ((ex - sx) * step) / DRAG_STEPS);
          const iy = Math.round(sy + ((ey - sy) * step) / DRAG_STEPS);
          await this.runXdotool(["mousemove", String(ix), String(iy)]);
          if (step < DRAG_STEPS) await this.sleepFn(DRAG_STEP_DELAY_MS);
        }
        await this.runXdotool(["mousemove", String(ex), String(ey), "sleep", MOUSE_SETTLE_SLEEP_SEC, "mouseup", "1"]);
        return;
      }
      case "scroll": {
        const button = SCROLL_BUTTON[action.direction];
        const prefix = this.pointerPositioned
          ? []
          : ["mousemove", String(Math.floor(X11_DISPLAY_WIDTH / 2)), String(Math.floor(X11_DISPLAY_HEIGHT / 2)), "sleep", MOUSE_SETTLE_SLEEP_SEC];
        await this.runXdotool([...prefix, "click", "--repeat", String(action.amount), "--delay", "20", button]);
        this.pointerPositioned = true;
        return;
      }
      case "keypress": {
        const combo = mapKeysToXdotoolCombo(action.keys);
        await this.runXdotool(["key", "--clearmodifiers", combo]);
        return;
      }
      case "type": {
        if (!action.text.length) return;
        const useHelper = this.hasTypeHelper ?? (this.hasTypeHelper = await this.canExecute(X11_TYPE_HELPER_BINARY));
        const payload = Buffer.from(action.text, "utf8");
        try {
          if (useHelper) {
            await this.runCommand(X11_TYPE_HELPER_BINARY, [], X11_TYPE_TIMEOUT_MS, payload);
          } else {
            await this.runXdotool(
              ["type", "--clearmodifiers", "--delay", String(XDOTOOL_FALLBACK_TYPE_DELAY_MS), "--file", "-"],
              X11_TYPE_TIMEOUT_MS,
              payload,
            );
          }
        } finally {
          // 立即清零敏感文本内存缓冲，不留明文副本。
          payload.fill(0);
        }
        return;
      }
      case "wait":
        await this.sleepFn(action.milliseconds);
        return;
    }
  }

  async runXdotool(args: string[], timeoutMs = X11_INPUT_TIMEOUT_MS, stdinPayload?: Buffer): Promise<string> {
    return await this.runCommand(XDOTOOL_BINARY, args, timeoutMs, stdinPayload);
  }

  private async runCommand(binary: string, args: string[], timeoutMs = X11_INPUT_TIMEOUT_MS, stdinPayload?: Buffer): Promise<string> {
    if (this.stopped) throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
    return await new Promise<string>((resolve, reject) => {
      const child = this.spawnProcess(binary, args, {
        stdio: [stdinPayload ? "pipe" : "ignore", "pipe", "pipe"],
        shell: false,
        env: this.options.env,
      });
      const untrack = this.options.trackChild?.(child);
      const chunks: Buffer[] = [];
      let totalBytes = 0;
      let settled = false;

      const fail = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        untrack?.();
        if (child.exitCode === null && child.signalCode === null) {
          child.kill("SIGKILL");
        }
        reject(new ComputerUseError("COMPUTER_USE_VM_FAILED"));
      };

      const timer = setTimeout(fail, timeoutMs);
      timer.unref();

      child.stderr?.resume();
      child.stdout?.on("data", (chunk: Buffer | string) => {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += buf.byteLength;
        if (totalBytes > 64 * 1024) {
          fail();
          return;
        }
        chunks.push(buf);
      });

      child.once("error", fail);
      child.once("close", (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        untrack?.();
        if (this.stopped || code !== 0) {
          reject(new ComputerUseError("COMPUTER_USE_VM_FAILED"));
          return;
        }
        resolve(Buffer.concat(chunks).toString("utf8"));
      });

      if (stdinPayload) {
        child.stdin?.on("error", fail);
        child.stdin?.end(stdinPayload);
      }
    });
  }
}
