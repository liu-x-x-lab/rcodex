import fs from "node:fs";
import { writeJsonFileAtomic } from "./atomic-json-file.js";
import { tokenDate, type TokenDay } from "./token-telemetry.js";
import type { UsageReportScheduler } from "./usage-report-scheduler.js";

import { BoardTransport, RelayBoardError } from "./leaderboard-transport.js";
import { BoardProfile, type PublicState } from "./leaderboard-profile.js";
import { boundedAvatar, type AccountSource, type inspectAvatar } from "./leaderboard-avatar.js";
export { RelayBoardError } from "./leaderboard-transport.js";

interface Options {
  account?: AccountSource;
  reportUrl?: string;
  preference: Pick<UsageReportScheduler, "getStatus" | "setEnabled"> &
    Partial<Pick<UsageReportScheduler, "onPreferenceChange">>;
  identity: () => Promise<{ installationId: string; installationSecret: string }>;
  collect: (now: number) => TokenDay[];
  statePath?: string;
  request?: typeof fetch;
}
interface SyncResult {
  reportedDays: Pick<TokenDay, "dayKey" | "totalTokens">[];
  ok: true;
  syncedAt: string | null;
  newlyUnlockedBadges: unknown[];
  lostCrowns: unknown[];
}
interface State extends PublicState {
  day: string;
  total: number;
  syncedAt: string | null;
  sealed?: string;
  sealedTotal?: number;
  cooldown?: number;
}

export class TokenTelemetryScheduler {
  private state: State = { day: "", total: 0, syncedAt: null };
  private timer?: NodeJS.Timeout;
  private running?: Promise<SyncResult>;
  private transport: BoardTransport;
  readonly profile: BoardProfile;
  private started = false;

  constructor(private options: Options) {
    if (options.statePath && fs.existsSync(options.statePath)) {
      try {
        const s = JSON.parse(fs.readFileSync(options.statePath, "utf8"));
        if (
          typeof s.day === "string" &&
          Number.isSafeInteger(s.total) &&
          (s.syncedAt === null || typeof s.syncedAt === "string")
        )
          this.state = s;
      } catch {
        console.warn("[token-telemetry] 同步游标不可读，将重新校验日累计");
      }
    }
    this.transport = new BoardTransport(options, () => this.status().telemetryEnabled);
    this.profile = new BoardProfile(
      this.transport,
      options.account,
      this.state,
      () => this.save(),
      () => this.status().telemetryEnabled,
    );
    options.preference.onPreferenceChange?.((status) => {
      this.clearTimer();
      if (!status.enabled)
        void this.profile.withdraw().catch(() => console.warn("[leaderboard] 公开资料待撤回"));
      if (this.started) this.schedule();
    });
  }
  private save() {
    if (this.options.statePath) writeJsonFileAtomic(this.options.statePath, this.state);
  }
  status(now = Date.now()) {
    const { enabled, lockedByEnv, tokenReportIntervalMinutes = 60 } = this.options.preference.getStatus();
    return {
      telemetryEnabled: enabled,
      lockedByEnv,
      tokenReportIntervalMinutes,
      lastSyncedAt: this.state.syncedAt,
      syncCooldownRemainingSec: Math.max(0, Math.ceil(((this.state.cooldown ?? 0) - now) / 1000)),
    };
  }
  start() {
    this.started = true;
    this.schedule();
    if (!this.status().lockedByEnv) this.profile.resume();
  }
  private schedule() {
    if (this.timer || !this.options.reportUrl || !this.status().telemetryEnabled) return;
    this.timer = setTimeout(
      () => {
        this.timer = undefined;
        this.schedule();
        void this.sync(false).catch(() => console.warn("[token-telemetry] 同步未成功，将在下一周期重试"));
      },
      this.status().tokenReportIntervalMinutes * 60000 + Math.floor(Math.random() * 60001),
    );
    this.timer.unref();
  }
  stop() {
    this.started = false;
    this.clearTimer();
  }
  private clearTimer() {
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  relay(path: string, method: string, body?: unknown, identify = true) {
    return this.transport.relay(path, method, body, identify);
  }
  async getAvatar(hash: string) {
    const res = await this.transport.download(hash);
    const image = await boundedAvatar(res.body!, res.headers.get("content-type") ?? "");
    if (image.hash !== hash) throw new RelayBoardError(502, "invalid_avatar");
    return image;
  }
  uploadAvatar(image: ReturnType<typeof inspectAvatar>) {
    return this.profile.upload(image);
  }
  accountChanged() {
    this.profile.changed();
  }

  async patch(body: Record<string, unknown>) {
    const { enableTelemetry, ...profile } = body;
    const { lockedByEnv, telemetryEnabled } = this.status();
    if (enableTelemetry !== undefined && typeof enableTelemetry !== "boolean")
      throw new RelayBoardError(400, "invalid_request");
    if ((lockedByEnv && enableTelemetry) || (profile.publicOptIn && !(enableTelemetry ?? telemetryEnabled)))
      throw new RelayBoardError(409, "telemetry_disabled");
    if (enableTelemetry === false) {
      if (telemetryEnabled) await this.options.preference.setEnabled(false);
      return this.profile.withdraw();
    }
    if (enableTelemetry === true && !telemetryEnabled) await this.options.preference.setEnabled(true);
    if (!Object.keys(profile).length && enableTelemetry === true) return { ok: true, ...this.status() };
    return this.profile.patch(profile);
  }

  async sync(manual: boolean, now = Date.now()): Promise<SyncResult> {
    const status = this.status(now);
    const empty: SyncResult = {
      ok: true,
      syncedAt: this.state.syncedAt,
      reportedDays: [],
      newlyUnlockedBadges: [],
      lostCrowns: [],
    };
    if (!status.telemetryEnabled) {
      if (manual) throw new RelayBoardError(409, "telemetry_disabled");
      return empty;
    }
    if (manual) {
      if (status.syncCooldownRemainingSec)
        throw new RelayBoardError(429, "sync_cooldown", status.syncCooldownRemainingSec);
      this.state.cooldown = now + 60000;
      this.save();
    }
    if (!this.options.reportUrl) throw new RelayBoardError(503, "relay_unavailable");
    await this.profile.retry();
    // 自动任务可以共用在途请求；手动操作必须在它之后重新采样并取得自己的回执。
    if (this.running && !manual) return this.running;
    const previous = this.running;
    const send = () => this.send(now, { ...empty, syncedAt: this.state.syncedAt }, manual);
    const pending = previous ? previous.then(send, send) : send();
    const running = pending.finally(() => {
      if (this.running === running) this.running = undefined;
    });
    this.running = running;
    return this.running;
  }
  private async send(now: number, empty: SyncResult, manual: boolean) {
    const today = tokenDate(now);
    const days = this.options
      .collect(now)
      .filter((d) => manual || (d.dayKey === today
          ? this.state.day !== today || d.totalTokens > this.state.total
          : this.state.sealed !== d.dayKey || d.totalTokens > (this.state.sealedTotal ?? 0)),
      );
    if (!days.length) return empty;
    const result = await this.relay(
      manual ? "/relay/telemetry/tokens" : "/relay/telemetry/tokens?notify=0",
      "POST",
      { days },
    );
    if (
      result.ok !== true ||
      !Array.isArray(result.newlyUnlockedBadges) ||
      !Number.isFinite(Date.parse(result.syncedAt))
    )
      throw new RelayBoardError(502, "invalid_response");
    for (const day of days) {
      if (day.dayKey === today) {
        this.state.total = Math.max(this.state.day === today ? this.state.total : 0, day.totalTokens);
        this.state.day = today;
      } else {
        // 旧游标只有日期，升级时允许补报一次；迟到的昨日用量按日累计继续追平。
        const prior = this.state.sealed === day.dayKey ? this.state.sealedTotal ?? 0 : 0;
        this.state.sealedTotal = Math.max(prior, day.totalTokens);
        this.state.sealed = day.dayKey;
      }
    }
    this.state.syncedAt = result.syncedAt;
    this.save();
    return {
      ok: true as const,
      syncedAt: result.syncedAt,
      reportedDays: days.map(({ dayKey, totalTokens }) => ({ dayKey, totalTokens })),
      newlyUnlockedBadges: result.newlyUnlockedBadges,
      lostCrowns: Array.isArray(result.lostCrowns) ? result.lostCrowns : [],
    };
  }
}
