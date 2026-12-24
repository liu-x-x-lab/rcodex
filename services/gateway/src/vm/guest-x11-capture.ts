import { spawn, type ChildProcess } from "node:child_process";
import { constants as fsConstants } from "node:fs";
import { access } from "node:fs/promises";
import { ComputerUseError } from "../computer-use/computer-use-errors.js";

export const X11_DISPLAY_WIDTH = 1280;
export const X11_DISPLAY_HEIGHT = 900;
export const X11_MIN_FRAME_INTERVAL_MS = 200;
export const X11_CAPTURE_TIMEOUT_MS = 2500;
export const X11_SOFT_FRAME_BYTES = 480 * 1024;
export const X11_MAX_FRAME_BYTES = 512 * 1024;
export const X11_MAX_STDOUT_BYTES = 1024 * 1024;

export const ALLOWED_CAPTURE_BINARIES = ["/usr/bin/maim", "/usr/bin/ffmpeg"] as const;
export type CaptureBinary = (typeof ALLOWED_CAPTURE_BINARIES)[number];

export interface CaptureToolSpec {
  kind: "ffmpeg" | "maim";
  binary: CaptureBinary;
}

export interface CaptureRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CapturedFrame {
  format: "jpeg";
  width: number;
  height: number;
  dataBase64: string;
}

export type SpawnProcess = typeof spawn;

export interface GuestX11CaptureOptions {
  display: string;
  env: NodeJS.ProcessEnv;
  canExecute?: (candidate: string) => Promise<boolean>;
  spawnProcess?: SpawnProcess;
  now?: () => number;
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

/** 仅允许本地 X11 DISPLAY（如 :0、:99、:0.0），阻断远程 X11 地址注入。 */
export function resolveX11Display(env: NodeJS.ProcessEnv = process.env): string {
  const raw = env.DISPLAY?.trim();
  if (!raw) return ":0";
  if (!/^:[0-9]{1,3}(?:\.[0-9]{1,2})?$/.test(raw)) {
    throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
  }
  return raw;
}

/** 构造最小受控 X11 子进程环境变量，避免继承无关密钥。 */
export function buildX11ChildEnv(display: string, sourceEnv: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    DISPLAY: display,
    PATH: "/usr/local/bin:/usr/bin:/bin",
    LANG: sourceEnv.LANG || "C.UTF-8",
    LC_NUMERIC: "C",
  };
  if (sourceEnv.XAUTHORITY) env.XAUTHORITY = sourceEnv.XAUTHORITY;
  if (sourceEnv.HOME) env.HOME = sourceEnv.HOME;
  if (sourceEnv.LC_ALL) env.LC_ALL = sourceEnv.LC_ALL;
  return env;
}

/** 在固定路径白名单内探测可用抓帧工具（优先 maim，回退 ffmpeg x11grab）。 */
export async function resolveCaptureTool(
  canExecute: (candidate: string) => Promise<boolean> = defaultCanExecute,
): Promise<CaptureToolSpec> {
  if (await canExecute("/usr/bin/maim")) {
    return { kind: "maim", binary: "/usr/bin/maim" };
  }
  if (await canExecute("/usr/bin/ffmpeg")) {
    return { kind: "ffmpeg", binary: "/usr/bin/ffmpeg" };
  }
  throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
}

function buildCaptureArgs(
  tool: CaptureToolSpec,
  display: string,
  region: CaptureRegion,
  degraded: boolean,
): string[] {
  if (tool.kind === "maim") {
    const quality = degraded ? "4" : "7";
    return [
      "--quiet",
      `--geometry=${region.width}x${region.height}+${region.x}+${region.y}`,
      "--format=jpg",
      "-m",
      quality,
    ];
  }
  const q = degraded ? "14" : "7";
  return [
    "-loglevel", "error",
    "-f", "x11grab",
    "-video_size", `${region.width}x${region.height}`,
    "-i", `${display}+${region.x},${region.y}`,
    "-frames:v", "1",
    "-f", "image2pipe",
    "-vcodec", "mjpeg",
    "-q:v", q,
    "pipe:1",
  ];
}

function validateRegion(region?: [number, number, number, number]): CaptureRegion {
  if (!region) {
    return { x: 0, y: 0, width: X11_DISPLAY_WIDTH, height: X11_DISPLAY_HEIGHT };
  }
  const [x, y, width, height] = region;
  if (
    !Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(width) || !Number.isInteger(height) ||
    x < 0 || y < 0 || width <= 0 || height <= 0 ||
    x + width > X11_DISPLAY_WIDTH || y + height > X11_DISPLAY_HEIGHT
  ) {
    throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
  }
  return { x, y, width, height };
}

/**
 * X11 显示级抓帧器：纯 stdout JPEG 管道输出（零落盘）、200ms 节流、1MB 内存熔断、2500ms 超时与 480KB 自动降质重抓。
 */
export class GuestX11Capture {
  private readonly canExecute: (candidate: string) => Promise<boolean>;
  private readonly spawnProcess: SpawnProcess;
  private readonly now: () => number;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private nextFrameAt = 0;
  private tool?: CaptureToolSpec;
  private stopped = false;

  constructor(private readonly options: GuestX11CaptureOptions) {
    this.canExecute = options.canExecute ?? defaultCanExecute;
    this.spawnProcess = options.spawnProcess ?? spawn;
    this.now = options.now ?? Date.now;
    this.sleepFn = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  async verifyAvailable(): Promise<CaptureToolSpec> {
    this.stopped = false;
    this.tool = await resolveCaptureTool(this.canExecute);
    return this.tool;
  }

  stop(): void {
    this.stopped = true;
  }

  async capture(regionTuple?: [number, number, number, number]): Promise<CapturedFrame> {
    const region = validateRegion(regionTuple);
    const delay = this.nextFrameAt - this.now();
    if (delay > 0) {
      await this.sleepFn(delay);
    }
    if (this.stopped) throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
    this.nextFrameAt = this.now() + X11_MIN_FRAME_INTERVAL_MS;

    const tool = this.tool ?? await this.verifyAvailable();
    let frame = await this.captureOnce(tool, region, false);
    if (frame.byteLength > X11_SOFT_FRAME_BYTES) {
      frame = await this.captureOnce(tool, region, true);
    }
    if (frame.byteLength === 0 || frame.byteLength > X11_MAX_FRAME_BYTES) {
      throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
    }
    return {
      format: "jpeg",
      width: region.width,
      height: region.height,
      dataBase64: frame.toString("base64"),
    };
  }

  private async captureOnce(tool: CaptureToolSpec, region: CaptureRegion, degraded: boolean): Promise<Buffer> {
    if (this.stopped) throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
    const args = buildCaptureArgs(tool, this.options.display, region, degraded);
    return await new Promise<Buffer>((resolve, reject) => {
      const child = this.spawnProcess(tool.binary, args, {
        stdio: ["ignore", "pipe", "pipe"],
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

      const timer = setTimeout(fail, X11_CAPTURE_TIMEOUT_MS);
      timer.unref();

      child.stderr?.resume();
      child.stdout?.on("data", (chunk: Buffer | string) => {
        if (settled || this.stopped) {
          fail();
          return;
        }
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += buf.byteLength;
        if (totalBytes > X11_MAX_STDOUT_BYTES) {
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
        const out = Buffer.concat(chunks);
        if (out.byteLength < 2 || out[0] !== 0xff || out[1] !== 0xd8) {
          reject(new ComputerUseError("COMPUTER_USE_VM_FAILED"));
          return;
        }
        resolve(out);
      });
    });
  }
}
