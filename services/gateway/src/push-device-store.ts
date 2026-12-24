import { lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

export type TargetType = "session" | "taskbot" | "botgroup";
type Env = "sandbox" | "production";
export type DetailMode = "summary" | "private";
interface Device {
  detailMode: DetailMode;
  deviceId: string;
  deviceToken: string;
  liveActivityStartToken?: string;
  platform: "ios" | "android";
  environment: Env;
  enabled: boolean;
  updatedAt: number;
  appVersion?: string;
}
interface Activity {
  deviceId: string;
  activityPushToken: string;
  environment: Env;
  targetId: string;
  targetType: TargetType;
  tokenKind: "start" | "update";
  updatedAt: number;
}
export class PushInputError extends Error {}
function requireInput(ok: unknown): asserts ok {
  if (!ok) throw new PushInputError();
}
export const validId = (s: unknown): s is string =>
  typeof s === "string" && /^[a-zA-Z0-9._:-]{1,128}$/.test(s);
function token(s: unknown) {
  requireInput(typeof s === "string" && /^(?:[a-fA-F0-9]{2}){32,128}$/.test(s));
  return s.toLowerCase();
}
function common(v: unknown): asserts v is Record<string, unknown> & { deviceId: string; environment: Env } {
  const r = v as Record<string, unknown>;
  requireInput(r && validId(r.deviceId) && (r.environment === "sandbox" || r.environment === "production"));
}
function device(v: unknown, updatedAt: number, previous?: Device): Device {
  common(v);
  requireInput(v.platform === "ios" || v.platform === "android");
  requireInput(v.detailMode === undefined || v.detailMode === "summary" || v.detailMode === "private");
  requireInput(v.enabled === undefined || typeof v.enabled === "boolean");
  requireInput(
    v.appVersion === undefined || (typeof v.appVersion === "string" && /^[\w.+-]{1,64}$/.test(v.appVersion)),
  );
  const start =
    v.liveActivityStartToken === undefined
      ? v.platform === "ios" && previous?.environment === v.environment
        ? previous.liveActivityStartToken
        : undefined
      : v.liveActivityStartToken === null
        ? undefined
        : token(v.liveActivityStartToken);
  requireInput(!start || v.platform === "ios");
  return {
    detailMode: v.detailMode ?? previous?.detailMode ?? "summary",
    liveActivityStartToken: v.enabled === false ? undefined : start,
    deviceId: v.deviceId,
    deviceToken: token(v.deviceToken),
    environment: v.environment,
    platform: v.platform,
    enabled: v.enabled !== false,
    appVersion: v.appVersion,
    updatedAt,
  };
}

export class PushDeviceStore {
  private readonly file: string;
  private rows: Device[] = [];
  private live: Activity[] = [];
  // 远程启动占位独立于更新令牌。每台最多两条，更新令牌回传后仍占用名额。
  private starts: Activity[] = [];
  constructor(
    dir: string,
    private now = Date.now,
  ) {
    this.file = join(dir, "push-devices.json");
    try {
      const stat = lstatSync(this.file);
      requireInput(stat.isFile() && stat.size <= 32768);
      const rows = JSON.parse(readFileSync(this.file, "utf8"));
      requireInput(Array.isArray(rows) && rows.length <= 20);
      this.rows = rows.map((r) => device(r, r.updatedAt));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new Error("push_store_unavailable");
    }
  }
  // 单进程串行提交，最多20条。原子替换成功后才发布新快照。
  private commit(rows: Device[]) {
    const temp = this.file + "." + randomUUID();
    try {
      writeFileSync(temp, JSON.stringify(rows), { mode: 0o600, flag: "wx" });
      renameSync(temp, this.file);
    } finally {
      rmSync(temp, { force: true });
    }
    this.rows = rows;
    this.starts = this.starts.filter((a) =>
      rows.some(
        (d) =>
          d.deviceId === a.deviceId &&
          d.environment === a.environment &&
          d.enabled &&
          (d.liveActivityStartToken || this.live.includes(a)),
      ),
    );
    this.live = this.live.filter((a) =>
      rows.some(
        (d) =>
          d.deviceId === a.deviceId && d.enabled && d.platform === "ios" && d.environment === a.environment,
      ),
    );
  }
  devices() {
    return this.rows.filter((d) => d.platform === "ios" && d.enabled);
  }
  register(value: unknown) {
    common(value);
    const d = device(
      value,
      this.now(),
      this.rows.find((r) => r.deviceId === value.deviceId),
    );
    this.commit(
      [
        ...this.rows
          .filter((r) => r.deviceId !== d.deviceId && r.deviceToken !== d.deviceToken)
          .map((r) =>
            d.liveActivityStartToken && r.liveActivityStartToken === d.liveActivityStartToken
              ? { ...r, liveActivityStartToken: undefined }
              : r,
          ),
        d,
      ].slice(-20),
    );
  }
  remove(id: string, raw: string | null) {
    requireInput(validId(id));
    const t = raw === null ? undefined : token(raw);
    const next = this.rows.filter((d) => d.deviceId !== id || (t && d.deviceToken !== t));
    if (next.length === this.rows.length) return false;
    this.commit(next);
    return true;
  }
  activities() {
    this.live = this.live.filter((a) => this.now() - a.updatedAt < 8 * 3600000);
    return this.live.slice();
  }
  startsFor(targetType: TargetType, targetId: string) {
    this.starts = this.starts.filter((a) => this.now() - a.updatedAt < 8 * 3600000);
    return this.starts.filter((a) => a.targetType === targetType && a.targetId === targetId);
  }
  reserveStarts(targetType: TargetType, targetId: string, foreground: (id: string) => boolean) {
    this.startsFor(targetType, targetId);
    const bound = this.activities().filter((a) => a.targetType === targetType && a.targetId === targetId);
    const result: Activity[] = [];
    for (const d of this.devices()) {
      const existing = bound.find((a) => a.deviceId === d.deviceId);
      if (existing?.tokenKind === "update" || foreground(d.deviceId)) continue;
      const startToken = existing?.activityPushToken ?? d.liveActivityStartToken;
      if (!startToken) continue;
      const active = this.starts.filter((a) => a.deviceId === d.deviceId);
      if (active.length >= 2 || active.some((a) => a.targetType === targetType && a.targetId === targetId))
        continue;
      const a: Activity = existing ?? {
        deviceId: d.deviceId,
        environment: d.environment,
        activityPushToken: startToken,
        targetType,
        targetId,
        tokenKind: "start",
        updatedAt: this.now(),
      };
      this.starts.push(a);
      result.push(a);
    }
    return result;
  }
  finish(targetType: TargetType, targetId: string) {
    this.starts = this.starts.filter((a) => a.targetType !== targetType || a.targetId !== targetId);
  }
  bind(v: unknown) {
    common(v);
    const d = this.devices().find((d) => d.deviceId === v.deviceId && d.environment === v.environment);
    requireInput(d);
    if (v.tokenKind === "start" && v.targetId === undefined) {
      this.register({ ...d, liveActivityStartToken: token(v.activityPushToken) });
      return;
    }
    requireInput(
      validId(v.targetId) &&
        (v.targetType === "botgroup" || v.targetType === "taskbot" || v.targetType === "session"),
    );
    requireInput(v.tokenKind === undefined || v.tokenKind === "start" || v.tokenKind === "update");
    const a: Activity = {
      targetType: v.targetType,
      targetId: v.targetId,
      deviceId: v.deviceId,
      activityPushToken: token(v.activityPushToken),
      tokenKind: v.tokenKind ?? "update",
      environment: v.environment,
      updatedAt: this.now(),
    };
    // 同一绑定续期保留对象，避免绕过节流或再次触发远程启动。
    const current = this.activities();
    const existing = current.find(
      (r) =>
        r.activityPushToken === a.activityPushToken &&
        r.deviceId === a.deviceId &&
        r.targetId === a.targetId &&
        r.targetType === a.targetType &&
        r.tokenKind === a.tokenKind,
    );
    if (existing) existing.updatedAt = a.updatedAt;
    this.live = [
      ...current.filter(
        (r) =>
          r.activityPushToken !== a.activityPushToken &&
          !(r.deviceId === a.deviceId && r.targetType === a.targetType && r.targetId === a.targetId),
      ),
      existing ?? a,
    ].slice(-32);
    return a;
  }
  unbind(id: string, deviceId?: string) {
    requireInput(validId(id) && (deviceId === undefined || validId(deviceId)));
    this.starts = this.starts.filter((a) => a.targetId !== id || (deviceId && a.deviceId !== deviceId));
    this.live = this.live.filter((a) => a.targetId !== id || (deviceId && a.deviceId !== deviceId));
  }
  invalidate(tokens: Set<string>, live: boolean) {
    if (live) {
      if (this.rows.some((d) => d.liveActivityStartToken && tokens.has(d.liveActivityStartToken))) {
        this.commit(
          this.rows.map((d) =>
            d.liveActivityStartToken && tokens.has(d.liveActivityStartToken)
              ? { ...d, liveActivityStartToken: undefined }
              : d,
          ),
        );
      }
      const invalid = this.live.filter((a) => tokens.has(a.activityPushToken));
      this.starts = this.starts.filter(
        (a) =>
          !invalid.some(
            (b) => a.deviceId === b.deviceId && a.targetType === b.targetType && a.targetId === b.targetId,
          ),
      );
      this.live = this.live.filter((a) => !tokens.has(a.activityPushToken));
      return;
    }
    const rows = this.rows.filter((d) => !tokens.has(d.deviceToken));
    if (rows.length !== this.rows.length) this.commit(rows);
  }
}
