import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { AppUsageEntry } from "./app-usage-registry.js";
import type { GatewayDeviceInfo } from "./gateway-device-info.js";

const HOUR_MS = 60 * 60 * 1_000;

export interface UsageReportSchedulerOptions {
  /** 环境变量 GATEWAY_USAGE_REPORT=off 时为 true，优先于用户设置。 */
  disabledByEnv: boolean;
  reportUrl: string | undefined;
  gatewayVersion: string;
  preferenceFilePath: string;
  loadIdentity: () => Promise<{ installationId: string; installationSecret: string }>;
  describeDevice: () => GatewayDeviceInfo;
  listApps: () => Promise<AppUsageEntry[]>;
  isRelayEnabled: () => boolean;
  /** 最近 24 小时内是否有会话活动。 */
  wasUsedRecently: () => boolean;
  send: (url: string, payload: unknown) => Promise<number>;
  random?: () => number;
  setTimer?: (callback: () => void, delayMs: number) => NodeJS.Timeout;
  clearTimer?: (timer: NodeJS.Timeout) => void;
  log?: (message: string) => void;
}

export type TokenReportIntervalMinutes = 60 | 180 | 360 | 1440;

export function validReportInterval(n:unknown): n is TokenReportIntervalMinutes {
  return n===60 || n===180 || n===360 || n===1440;
}

export interface UsageReportStatus {
  tokenReportIntervalMinutes: TokenReportIntervalMinutes;
  enabled: boolean;
  /** 被环境变量强制关闭时，Console 开关只读。 */
  lockedByEnv: boolean;
  lastReportedAt?: string;
}

/**
 * 匿名使用统计调度：启动后随机 1~10 分钟报一次，之后约每 24 小时（±2 小时）一次。
 * 失败不重试，等下一个周期；关闭后立即停止定时器。
 */
export class UsageReportScheduler {
  private enabled = true;
  private interval: TokenReportIntervalMinutes = 60;
  private pendingWrite = Promise.resolve();
  private listener?: (status: UsageReportStatus) => void;

  onPreferenceChange(listener: (status: UsageReportStatus) => void) {
    this.listener = listener;
  }
  private timer: NodeJS.Timeout | undefined;
  private lastReportedAt: string | undefined;
  private started = false;
  private readonly random: () => number;
  private readonly setTimer: (callback: () => void, delayMs: number) => NodeJS.Timeout;
  private readonly clearTimer: (timer: NodeJS.Timeout) => void;

  constructor(private readonly options: UsageReportSchedulerOptions) {
    this.random = options.random ?? Math.random;
    this.setTimer = options.setTimer ?? ((callback, delayMs) => {
      const timer = setTimeout(callback, delayMs);
      timer.unref();
      return timer;
    });
    this.clearTimer = options.clearTimer ?? clearTimeout;
  }

  async loadPreference(): Promise<void> {
    try {
      const decoded = JSON.parse(await fs.readFile(this.options.preferenceFilePath, "utf8")) as Record<string, unknown>;
      if (validReportInterval(decoded.tokenReportIntervalMinutes)) this.interval=decoded.tokenReportIntervalMinutes;
      if (typeof decoded.enabled === "boolean") {
        this.enabled = decoded.enabled;
      }
      if (typeof decoded.lastReportedAt === "string") {
        this.lastReportedAt = decoded.lastReportedAt;
      }
    } catch (error) {
      // 首次安装沿用默认值。已有偏好不可读时保守停发，避免绕过用户的关闭选择。
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        this.enabled = false;
        console.warn("[usage-report] 统计偏好不可读，已暂停上报");
      }
    }
  }

  getStatus(): UsageReportStatus {
    return {
      enabled: this.isActive(),
      tokenReportIntervalMinutes: this.interval,
      lockedByEnv: this.options.disabledByEnv,
      ...(this.lastReportedAt ? { lastReportedAt: this.lastReportedAt } : {}),
    };
  }

  setEnabled(enabled: boolean) {
    return this.configure(enabled);
  }

  async configure(enabled?: boolean, interval?: TokenReportIntervalMinutes): Promise<UsageReportStatus> {
    if (this.options.disabledByEnv) return this.getStatus();
    if (interval !== undefined && !validReportInterval(interval)) throw new RangeError("invalid_report_interval");
    const toggled = enabled !== undefined && enabled !== this.enabled;
    const changed = interval !== undefined && interval !== this.interval;
    if (enabled !== undefined) this.enabled = enabled;
    if (interval !== undefined) this.interval = interval;
    // 先停表，再等待落盘；只改 Token 频率时不提前触发每日基础统计。
    if (toggled && this.started) this.reschedule(this.initialDelayMs());
    if (toggled || changed) this.listener?.(this.getStatus());
    await this.persist();
    return this.getStatus();
  }

  start(): void {
    this.started = true;
    this.reschedule(this.initialDelayMs());
  }

  stop(): void {
    this.started = false;
    if (this.timer) {
      this.clearTimer(this.timer);
      this.timer = undefined;
    }
  }

  /** 立即执行一次上报（定时器回调与测试共用）。返回是否成功送达。 */
  async reportNow(now = new Date()): Promise<boolean> {
    if (!this.isActive() || !this.options.reportUrl) {
      return false;
    }
    try {
      const identity = await this.options.loadIdentity();
      const device = this.options.describeDevice();
      const apps = await this.options.listApps();
      if (!this.isActive()) return false;
      const statusCode = await this.options.send(this.options.reportUrl, {
        version: 1,
        installationId: identity.installationId,
        installationSecret: identity.installationSecret,
        gateway: {
          version: this.options.gatewayVersion,
          ...device,
          relayEnabled: this.options.isRelayEnabled(),
          used: this.options.wasUsedRecently(),
        },
        apps,
      });
      if (statusCode >= 200 && statusCode < 300) {
        this.lastReportedAt = now.toISOString();
        await this.persist();
        return true;
      }
      this.options.log?.(`[usage-report] 上报未被接受: ${statusCode}`);
    } catch (error) {
      this.options.log?.(
        `[usage-report] 上报失败: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    return false;
  }

  private isActive(): boolean {
    return this.enabled && !this.options.disabledByEnv;
  }

  private initialDelayMs(): number {
    // 1~10 分钟随机延迟，避免大量 Gateway 同时重启后集中上报。
    return Math.round((1 + this.random() * 9) * 60 * 1_000);
  }

  private nextDelayMs(): number {
    return Math.round((22 + this.random() * 4) * HOUR_MS);
  }

  private reschedule(delayMs: number): void {
    if (this.timer) {
      this.clearTimer(this.timer);
      this.timer = undefined;
    }
    if (!this.started || !this.isActive() || !this.options.reportUrl) {
      return;
    }
    this.timer = this.setTimer(() => {
      this.timer = undefined;
      void this.reportNow().finally(() => this.reschedule(this.nextDelayMs()));
    }, delayMs);
  }

  private persist(): Promise<void> {
    // 上报成功回写与设置更新串行，避免旧文件后落盘重新开启遥测。
    const write = this.pendingWrite.then(() => this.writePreference());
    this.pendingWrite = write.catch(() => console.warn("[usage-report] 保存偏好失败"));
    return write;
  }

  private async writePreference(): Promise<void> {
    const filePath = this.options.preferenceFilePath;
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    const temporaryPath = `${filePath}.${process.pid}-${randomUUID()}.tmp`;
    try {
      await fs.writeFile(
        temporaryPath,
        `${JSON.stringify({
          version: 1,
          enabled: this.enabled,
          tokenReportIntervalMinutes: this.interval,
          ...(this.lastReportedAt ? { lastReportedAt: this.lastReportedAt } : {}),
        }, null, 2)}\n`,
        { encoding: "utf8", mode: 0o600 },
      );
      await fs.rename(temporaryPath, filePath);
    } finally {
      await fs.rm(temporaryPath, { force: true }).catch(() => undefined);
    }
  }
}
