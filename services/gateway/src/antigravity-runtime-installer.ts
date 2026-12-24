import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile, type ChildProcess, type spawn } from "node:child_process";
import { spawnPlatformCommand, type PlatformSpawn } from "./platform-command.js";
import {
  applyEnvOverridesCaseInsensitive,
  isAntigravityProfilePath,
} from "./antigravity-env-builder.js";
import {
  CodexRuntimeInstallerError,
  parseCliVersionOutput,
  sanitizeCodexInstallerOutput,
} from "./codex-runtime-installer.js";
import {
  classifyQuotaProbeError,
  QuotaProbeGuard,
  type QuotaProbeGuardOptions,
  type QuotaProbeTrigger,
} from "./quota-cache-policy.js";

const DEFAULT_TIMEOUT_MS = 5 * 60 * 1_000;
const VERSION_PROBE_TIMEOUT_MS = 4_000;
const VERSION_CACHE_TTL_MS = 2 * 60 * 1_000;
const LATEST_VERSION_TTL_MS = 10 * 60 * 1_000;
const LATEST_VERSION_TIMEOUT_MS = 4_000;
const QUOTA_PROBE_TIMEOUT_MS = 18_000;
const QUOTA_CACHE_TTL_MS = 120_000;
const MAX_INSTALL_ERROR_TAIL_BYTES = 1024;
const ANTIGRAVITY_MANIFEST_BASE_URL = "https://antigravity-cli-auto-updater-974169037036.us-central1.run.app";

function appendBoundedInstallTail(current: string, chunk: Buffer | string): string {
  const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
  if (!text) return current;
  let combined = current + text;
  if (Buffer.byteLength(combined, "utf8") <= MAX_INSTALL_ERROR_TAIL_BYTES) {
    return combined;
  }
  combined = combined.slice(-MAX_INSTALL_ERROR_TAIL_BYTES);
  while (combined.length > 0 && Buffer.byteLength(combined, "utf8") > MAX_INSTALL_ERROR_TAIL_BYTES) {
    combined = combined.slice(1);
  }
  return combined;
}

function resolveAntigravityHomeDirectory(env: NodeJS.ProcessEnv): string | undefined {
  if ("HOME" in env || "USERPROFILE" in env) {
    const configured = env.HOME?.trim() || env.USERPROFILE?.trim();
    return configured || undefined;
  }
  return os.homedir();
}

export interface AntigravityQuotaBucket {
  id: string;
  name: string;
  window: string;
  remainingPercent: number;
  usedPercent: number;
  resetTime?: string;
  description?: string;
}

export interface AntigravityQuotaGroup {
  name: string;
  description?: string;
  buckets: AntigravityQuotaBucket[];
}

export interface AntigravityQuotaSnapshot {
  groups: AntigravityQuotaGroup[];
  fetchedAt: string;
}

export type AntigravityQuotaProbeStatus = "ok" | "auth_required" | "probe_error";

export interface AntigravityQuotaProbeOutcome {
  status: AntigravityQuotaProbeStatus;
  snapshot?: AntigravityQuotaSnapshot;
  checkedAt: string;
  errorMessage?: string;
}

export class AntigravityQuotaProbeError extends Error {
  constructor(
    readonly kind: "auth_required" | "probe_error",
    message: string,
  ) {
    super(message);
    this.name = "AntigravityQuotaProbeError";
  }
}

export interface AntigravityRuntimeStatus {
  installed: boolean;
  source: "env" | "system" | "none";
  executable?: string;
  version?: string;
  displayCommand: string;
  installing: boolean;
}

export interface AntigravityRuntimeInstallerOptions {
  spawnCommand?: typeof spawn;
  timeoutMs?: number;
  platform?: NodeJS.Platform;
  arch?: string;
  env?: NodeJS.ProcessEnv;
  probeVersion?: (executable: string) => Promise<string | undefined>;
  probeLatestVersion?: () => Promise<string | undefined>;
  probeQuota?: (
    executable: string,
    env?: NodeJS.ProcessEnv,
    accountId?: string,
  ) => Promise<AntigravityQuotaSnapshot | undefined>;
  resolveActiveAccount?: () => { accountId: string; envOverrides?: NodeJS.ProcessEnv } | undefined;
  now?: () => number;
  probeGuardOptions?: QuotaProbeGuardOptions;
}

export function findAntigravityExecutable(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): { executable: string; source: "env" | "system" } | undefined {
  const configured = env.RCODEX_ANTIGRAVITY_COMMAND?.trim();
  if (configured && configured.toLowerCase() !== "agy") {
    return { executable: configured, source: "env" };
  }

  const separator = platform === "win32" ? ";" : ":";
  const pathApi = platform === "win32" ? path.win32 : path.posix;
  const candidates = platform === "win32"
    ? ["agy.exe", "agy.cmd", "agy.bat", "agy"]
    : ["agy"];

  const searchDirs = (env.PATH ?? env.Path ?? "")
    .split(separator)
    .map((dir) => dir.trim().replace(/^"(.*)"$/, "$1"))
    .filter(Boolean);

  // 补充官方脚本默认安装路径，防止服务进程 PATH 未即时刷新时漏检。
  const home = resolveAntigravityHomeDirectory(env);
  const localAppData = env.LOCALAPPDATA?.trim()
    || (platform === "win32" && home ? pathApi.join(home, "AppData", "Local") : "");
  if (platform === "win32" && localAppData) {
    searchDirs.push(
      pathApi.join(localAppData, "agy", "bin"),
      pathApi.join(localAppData, "Programs", "Antigravity", "bin"),
      pathApi.join(localAppData, "Programs", "Antigravity IDE", "bin"),
    );
  }
  if (home) {
    searchDirs.push(
      pathApi.join(home, ".antigravity", "bin"),
      pathApi.join(home, ".local", "bin"),
    );
    // 仅在鸿蒙补查用户工具目录，保持其他系统原有的命令解析顺序。
    if (String(platform) === "openharmony") {
      searchDirs.push(
        pathApi.join(home, ".gemini", "antigravity-cli", "bin"),
        pathApi.join(home, "opt", "bin"),
        pathApi.join(home, ".harmonybrew", "bin"),
        pathApi.join(home, "npm", "bin"),
        pathApi.join(home, "bin"),
      );
    }
  }

  for (const dir of searchDirs) {
    for (const name of candidates) {
      const candidate = pathApi.join(dir, name);
      try {
        const stat = fs.statSync(candidate);
        if (!stat.isFile()) continue;
        if (platform !== "win32") fs.accessSync(candidate, fs.constants.X_OK);
        return { executable: candidate, source: "system" };
      } catch {
        // 继续尝试下一个候选目录。
      }
    }
  }
  return undefined;
}

function defaultProbeAgyVersion(executable: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile(
      executable,
      ["--version"],
      { timeout: VERSION_PROBE_TIMEOUT_MS, maxBuffer: 64 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        if (error) {
          resolve(undefined);
          return;
        }
        resolve(parseCliVersionOutput(`${stdout}\n${stderr}`));
      },
    );
  });
}

/**
 * 解析官方 `agy -p "/quota" --output-format json` 的标准 JSON 输出。
 * 该命令仅执行内置 `/quota` 斜杠命令（num_turns=0, total_tokens=0），不消耗模型额度也不创建会话。
 */
export function parseAntigravityQuotaOutput(rawOutput: string, fetchedAt = new Date().toISOString()): AntigravityQuotaSnapshot | undefined {
  const trimmed = rawOutput.trim();
  if (!trimmed) return undefined;
  const jsonStart = trimmed.indexOf("{");
  const jsonEnd = trimmed.lastIndexOf("}");
  if (jsonStart < 0 || jsonEnd <= jsonStart) return undefined;

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed.slice(jsonStart, jsonEnd + 1));
  } catch {
    return undefined;
  }
  if (!parsed || typeof parsed !== "object") return undefined;

  const command = (parsed as { command?: { data?: { groups?: unknown } } }).command;
  const rawGroups = Array.isArray(command?.data?.groups) ? command.data.groups : [];
  const groups: AntigravityQuotaGroup[] = [];

  for (const rawGroup of rawGroups) {
    if (!rawGroup || typeof rawGroup !== "object") continue;
    const g = rawGroup as { name?: unknown; description?: unknown; buckets?: unknown };
    const groupName = typeof g.name === "string" ? g.name.trim() : "";
    if (!groupName || !Array.isArray(g.buckets)) continue;

    const buckets: AntigravityQuotaBucket[] = [];
    for (const rawBucket of g.buckets) {
      if (!rawBucket || typeof rawBucket !== "object") continue;
      const b = rawBucket as {
        id?: unknown;
        name?: unknown;
        window?: unknown;
        remaining_fraction?: unknown;
        reset_time?: unknown;
        description?: unknown;
      };
      const fraction = typeof b.remaining_fraction === "number" && Number.isFinite(b.remaining_fraction)
        ? Math.max(0, Math.min(1, b.remaining_fraction))
        : undefined;
      if (fraction === undefined) continue;

      const remainingPercent = Math.max(0, Math.min(100, Math.round(fraction * 100)));
      const usedPercent = 100 - remainingPercent;
      const rawReset = typeof b.reset_time === "string" ? b.reset_time.trim() : "";
      const resetMs = rawReset ? Date.parse(rawReset) : Number.NaN;
      // 1970-01-01T00:00:00Z 表示当前满额尚未进入计时窗口，过滤掉避免前端展示虚假重置时间。
      const resetTime = Number.isFinite(resetMs) && resetMs > 86_400_000 ? rawReset : undefined;

      buckets.push({
        id: typeof b.id === "string" && b.id.trim() ? b.id.trim() : `${groupName}-${buckets.length}`,
        name: typeof b.name === "string" && b.name.trim() ? b.name.trim() : (typeof b.window === "string" ? b.window : "Quota"),
        window: typeof b.window === "string" && b.window.trim() ? b.window.trim() : "",
        remainingPercent,
        usedPercent,
        ...(resetTime ? { resetTime } : {}),
        ...(typeof b.description === "string" && b.description.trim() ? { description: b.description.trim() } : {}),
      });
    }

    if (buckets.length > 0) {
      groups.push({
        name: groupName,
        ...(typeof g.description === "string" && g.description.trim() ? { description: g.description.trim() } : {}),
        buckets,
      });
    }
  }

  return groups.length > 0 ? { groups, fetchedAt } : undefined;
}

const AUTH_REQUIRED_OUTPUT_RE =
  /not\s+logged\s+in|unauthenticated|unauthorized|login\s+required|auth(?:entication)?\s+(?:required|failed|expired)|invalid_grant|re-?authenticate|please\s+sign\s+in|请先登录|尚未登录|授权登录/i;

/**
 * 探测 Antigravity 账号额度快照：
 * 宿主机实测 `agy usage --json`（6.34~6.97s）与 `agy -p "/quota" --output-format json`（6.01~6.47s）
 * 返回结构完全等价，后者额外支持 `--print-timeout 15s` 超时控制，因此默认保留 `-p "/quota"` 主路径；
 * `parseAntigravityQuotaOutput` 同步兼容两者输出的 `command.data.groups` 格式。
 */
function defaultProbeAgyQuota(executable: string, env: NodeJS.ProcessEnv): Promise<AntigravityQuotaSnapshot | undefined> {
  return new Promise((resolve, reject) => {
    execFile(
      executable,
      ["-p", "/quota", "--output-format", "json", "--print-timeout", "15s"],
      { env, timeout: QUOTA_PROBE_TIMEOUT_MS, maxBuffer: 256 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        const combined = `${stderr ?? ""}\n${stdout ?? ""}\n${error?.message ?? ""}`;
        if (error) {
          const kind = AUTH_REQUIRED_OUTPUT_RE.test(combined) ? "auth_required" : "probe_error";
          reject(new AntigravityQuotaProbeError(kind, error.message || "agy quota probe failed"));
          return;
        }
        const parsed = parseAntigravityQuotaOutput(stdout);
        if (!parsed) {
          const kind = AUTH_REQUIRED_OUTPUT_RE.test(combined) ? "auth_required" : "probe_error";
          reject(new AntigravityQuotaProbeError(kind, "agy quota output missing groups"));
          return;
        }
        resolve(parsed);
      },
    );
  });
}

function buildQuotaProbeEnv(
  baseEnv: NodeJS.ProcessEnv,
  envOverrides?: NodeJS.ProcessEnv,
  accountId = "default",
): NodeJS.ProcessEnv {
  if (!envOverrides) return baseEnv;
  const env: NodeJS.ProcessEnv = { ...baseEnv };
  const isIsolated =
    accountId !== "default"
    || isAntigravityProfilePath(envOverrides.XDG_RUNTIME_DIR)
    || isAntigravityProfilePath(envOverrides.HOME);
  if (isIsolated) {
    // 多账号或隔离 runtime 探测时屏蔽宿主机 D-Bus、Keyring 与桌面会话变量，防止 Linux 密钥环把主账号凭据串入子槽位。
    for (const existingKey of Object.keys(env)) {
      if (/^(DBUS_|GNOME_KEYRING_|KEYRING_|DISPLAY$|WAYLAND_DISPLAY$)/i.test(existingKey)) {
        delete env[existingKey];
      }
    }
  }
  return applyEnvOverridesCaseInsensitive(env, envOverrides);
}

function resolveAntigravityManifestPlatform(
  platform: NodeJS.Platform,
  arch: string,
): string | undefined {
  if (platform === "win32") {
    return arch === "arm64" ? "windows_arm64" : "windows_amd64";
  }
  if (platform === "darwin") {
    return arch === "arm64" ? "darwin_arm64" : "darwin_amd64";
  }
  if (platform === "linux") {
    return arch === "arm64" ? "linux_arm64" : "linux_amd64";
  }
  return undefined;
}

const VALID_ANTIGRAVITY_VERSION = (value: unknown): value is string =>
  typeof value === "string" && /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(value);

async function defaultProbeLatestAntigravityVersion(
  platform: NodeJS.Platform,
  arch: string,
): Promise<string | undefined> {
  const manifestPlatform = resolveAntigravityManifestPlatform(platform, arch);
  if (!manifestPlatform) return undefined;
  try {
    const response = await fetch(`${ANTIGRAVITY_MANIFEST_BASE_URL}/manifests/${manifestPlatform}.json`, {
      signal: AbortSignal.timeout(LATEST_VERSION_TIMEOUT_MS),
    });
    if (!response.ok) return undefined;
    const payload = await response.json() as { version?: unknown };
    const normalized = typeof payload.version === "string"
      ? parseCliVersionOutput(payload.version) ?? payload.version.trim()
      : undefined;
    return VALID_ANTIGRAVITY_VERSION(normalized) ? normalized : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Antigravity CLI（agy）按需安装与更新管理器：
 * 复用官方安装脚本与 `agy update`，并提供带缓存的版本号与按账号槽位隔离的实时额度探测。
 */
export class AntigravityRuntimeInstaller {
  private taskPromise: Promise<AntigravityRuntimeStatus> | undefined;
  private versionCache: { executable: string; version?: string; checkedAt: number } | undefined;
  private latestVersionCache: { version: string; checkedAt: number } | undefined;
  private latestVersionInFlight: Promise<string | undefined> | undefined;
  private readonly quotaCache = new Map<string, {
    executable: string;
    snapshot?: AntigravityQuotaSnapshot;
    checkedAt: number;
  }>();
  private readonly quotaInFlight = new Map<string, Promise<AntigravityQuotaProbeOutcome>>();
  private readonly quotaEpoch = new Map<string, number>();
  private readonly quotaProbeGuard: QuotaProbeGuard;
  private readonly quotaLastFailure = new Map<string, {
    status: "auth_required" | "probe_error";
    checkedAt: string;
    errorMessage?: string;
  }>();

  constructor(private readonly options: AntigravityRuntimeInstallerOptions = {}) {
    this.quotaProbeGuard = new QuotaProbeGuard(options.probeGuardOptions);
  }

  get installing(): boolean {
    return Boolean(this.taskPromise);
  }

  /** 清理指定槽位或全部槽位的额度缓存与探测冷却，避免切号、登出或并发探测写入过期结果。 */
  clearQuotaCache(accountId?: string): void {
    const normalized = accountId?.trim();
    if (normalized) {
      this.quotaCache.delete(normalized);
      this.quotaLastFailure.delete(normalized);
      this.quotaProbeGuard.clear(normalized);
      this.quotaEpoch.set(normalized, (this.quotaEpoch.get(normalized) ?? 0) + 1);
      return;
    }
    for (const key of this.quotaCache.keys()) {
      this.quotaEpoch.set(key, (this.quotaEpoch.get(key) ?? 0) + 1);
    }
    for (const key of this.quotaInFlight.keys()) {
      this.quotaEpoch.set(key, (this.quotaEpoch.get(key) ?? 0) + 1);
    }
    this.quotaCache.clear();
    this.quotaLastFailure.clear();
    this.quotaProbeGuard.clear();
  }

  quotaRetryState(accountId: string): { retryAfterMs?: number; failed: boolean } {
    const suppression = this.quotaProbeGuard.shouldSuppress(accountId, "manual", this.options.now?.() ?? Date.now());
    return { retryAfterMs: suppression.retryAfterMs, failed: this.quotaLastFailure.has(accountId) };
  }

  /** 零阻塞读取指定槽位已缓存的额度快照与检测时间，供 GET 列表直接复用。 */
  getCachedQuota(accountId = "default"): { snapshot?: AntigravityQuotaSnapshot; checkedAt: string } | undefined {
    const normalized = accountId.trim() || "default";
    const entry = this.quotaCache.get(normalized);
    if (!entry) return undefined;
    return {
      ...(entry.snapshot ? { snapshot: entry.snapshot } : {}),
      checkedAt: entry.snapshot?.fetchedAt ?? new Date(entry.checkedAt).toISOString(),
    };
  }

  async getStatus(forceProbe = false): Promise<AntigravityRuntimeStatus> {
    const env = this.options.env ?? process.env;
    const platform = this.options.platform ?? process.platform;
    const found = findAntigravityExecutable(env, platform);
    if (!found) {
      return {
        installed: false,
        source: "none",
        displayCommand: "agy (未安装)",
        installing: this.installing,
      };
    }

    const now = this.options.now?.() ?? Date.now();
    let version = this.versionCache?.executable === found.executable
      && !forceProbe
      && now - this.versionCache.checkedAt < VERSION_CACHE_TTL_MS
      ? this.versionCache.version
      : undefined;
    if (version === undefined && (forceProbe || this.versionCache?.executable !== found.executable || now - this.versionCache.checkedAt >= VERSION_CACHE_TTL_MS)) {
      version = await (this.options.probeVersion ?? defaultProbeAgyVersion)(found.executable);
      this.versionCache = { executable: found.executable, version, checkedAt: now };
    }

    return {
      installed: true,
      source: found.source,
      executable: found.executable,
      ...(version ? { version } : {}),
      displayCommand: version ? `agy ${version}` : found.executable,
      installing: this.installing,
    };
  }

  /**
   * 通过官方 CLI `agy -p "/quota" --output-format json` 按需获取当前激活账号的实时额度。
   * 仅用户主动打开额度浮层或点刷新时调用；自带 120s 缓存与单飞锁，避免并发重复启动子进程。
   */
  async getQuota(
    forceRefresh = false,
    trigger: QuotaProbeTrigger = forceRefresh ? "manual" : "auto",
  ): Promise<AntigravityQuotaSnapshot | undefined> {
    const active = this.options.resolveActiveAccount?.();
    return this.getQuotaForEnv(active?.accountId ?? "default", active?.envOverrides, forceRefresh, trigger);
  }

  /**
   * 按账号槽位与独立环境覆写探测实时额度，区分 auth_required 与 probe_error：
   * 临时超时或 probe_error 绝不清空已缓存的有效额度快照。
   */
  async getQuotaStatusForEnv(
    accountId: string,
    envOverrides?: NodeJS.ProcessEnv,
    forceRefresh = false,
    trigger: QuotaProbeTrigger = forceRefresh ? "manual" : "auto",
  ): Promise<AntigravityQuotaProbeOutcome> {
    const normalizedId = accountId.trim() || "default";
    const baseEnv = this.options.env ?? process.env;
    const platform = this.options.platform ?? process.platform;
    const found = findAntigravityExecutable(baseEnv, platform);
    const now = this.options.now?.() ?? Date.now();
    if (!found) {
      return {
        status: "probe_error",
        checkedAt: new Date(now).toISOString(),
        errorMessage: "antigravity_not_installed",
      };
    }

    const cached = this.quotaCache.get(normalizedId);
    if (
      !forceRefresh
      && cached?.executable === found.executable
      && now - cached.checkedAt < QUOTA_CACHE_TTL_MS
    ) {
      return {
        status: "ok",
        ...(cached.snapshot ? { snapshot: cached.snapshot } : {}),
        checkedAt: cached.snapshot?.fetchedAt ?? new Date(cached.checkedAt).toISOString(),
      };
    }

    const inFlight = this.quotaInFlight.get(normalizedId);
    if (inFlight) {
      return inFlight;
    }

    const suppression = this.quotaProbeGuard.shouldSuppress(normalizedId, trigger, now);
    if (suppression.suppressed) {
      if (suppression.reason === "recent_success" && cached?.executable === found.executable) {
        return {
          status: "ok",
          ...(cached.snapshot ? { snapshot: cached.snapshot } : {}),
          checkedAt: cached.snapshot?.fetchedAt ?? new Date(cached.checkedAt).toISOString(),
        };
      }
      if (suppression.reason === "failure_backoff") {
        const lastFailure = this.quotaLastFailure.get(normalizedId);
        if (lastFailure?.status === "auth_required") {
          return {
            status: "auth_required",
            checkedAt: lastFailure.checkedAt,
            ...(lastFailure.errorMessage ? { errorMessage: lastFailure.errorMessage } : {}),
          };
        }
        const preserved = cached?.executable === found.executable ? cached : undefined;
        return {
          status: "probe_error",
          ...(preserved?.snapshot ? { snapshot: preserved.snapshot } : {}),
          checkedAt: preserved?.snapshot?.fetchedAt ?? lastFailure?.checkedAt ?? new Date(now).toISOString(),
          ...(lastFailure?.errorMessage ? { errorMessage: lastFailure.errorMessage } : {}),
        };
      }
    }

    const probeEnv = buildQuotaProbeEnv(baseEnv, envOverrides, normalizedId);
    const epoch = this.quotaEpoch.get(normalizedId) ?? 0;
    const probe = (
      this.options.probeQuota
        ? this.options.probeQuota(found.executable, probeEnv, normalizedId)
        : defaultProbeAgyQuota(found.executable, probeEnv)
    ).then(
      (snapshot): AntigravityQuotaProbeOutcome => {
        const checkedAtMs = this.options.now?.() ?? Date.now();
        const checkedAt = snapshot?.fetchedAt ?? new Date(checkedAtMs).toISOString();
        if ((this.quotaEpoch.get(normalizedId) ?? 0) === epoch) {
          this.quotaProbeGuard.recordSuccess(normalizedId, checkedAtMs);
          this.quotaLastFailure.delete(normalizedId);
          this.quotaCache.set(normalizedId, {
            executable: found.executable,
            snapshot,
            checkedAt: checkedAtMs,
          });
        }
        return {
          status: "ok",
          ...(snapshot ? { snapshot } : {}),
          checkedAt,
        };
      },
      (error): AntigravityQuotaProbeOutcome => {
        const checkedAtMs = this.options.now?.() ?? Date.now();
        const kind: "auth_required" | "probe_error" =
          error instanceof AntigravityQuotaProbeError && error.kind === "auth_required"
            ? "auth_required"
            : "probe_error";
        const message = error instanceof Error ? error.message : String(error);
        const checkedAtIso = new Date(checkedAtMs).toISOString();
        if ((this.quotaEpoch.get(normalizedId) ?? 0) === epoch) {
          this.quotaProbeGuard.recordFailure(normalizedId, classifyQuotaProbeError(error), checkedAtMs, error);
          this.quotaLastFailure.set(normalizedId, {
            status: kind,
            checkedAt: checkedAtIso,
            errorMessage: message,
          });
        }
        if (kind === "auth_required") {
          if ((this.quotaEpoch.get(normalizedId) ?? 0) === epoch) {
            this.quotaCache.delete(normalizedId);
          }
          return {
            status: "auth_required",
            checkedAt: checkedAtIso,
            errorMessage: message,
          };
        }
        // probe_error（超时/忙/解析失败）：保留上次有效额度快照不被误清。
        const preserved = (this.quotaEpoch.get(normalizedId) ?? 0) === epoch
          ? this.quotaCache.get(normalizedId)
          : undefined;
        return {
          status: "probe_error",
          ...(preserved?.snapshot ? { snapshot: preserved.snapshot } : {}),
          checkedAt: preserved?.snapshot?.fetchedAt ?? checkedAtIso,
          errorMessage: message,
        };
      },
    );

    this.quotaInFlight.set(normalizedId, probe);
    try {
      return await probe;
    } finally {
      if (this.quotaInFlight.get(normalizedId) === probe) {
        this.quotaInFlight.delete(normalizedId);
      }
    }
  }

  /**
   * 按账号槽位与独立环境覆写探测实时额度，缓存与单飞锁均按 accountId 隔离。
   */
  async getQuotaForEnv(
    accountId: string,
    envOverrides?: NodeJS.ProcessEnv,
    forceRefresh = false,
    trigger: QuotaProbeTrigger = forceRefresh ? "manual" : "auto",
  ): Promise<AntigravityQuotaSnapshot | undefined> {
    const outcome = await this.getQuotaStatusForEnv(accountId, envOverrides, forceRefresh, trigger);
    return outcome.snapshot;
  }

  /** 查询官方 Antigravity CLI manifest 获取最新版本号（10 分钟缓存 + 并发单飞）。 */
  async checkLatestVersion(force = false): Promise<string | undefined> {
    const now = this.options.now?.() ?? Date.now();
    if (
      !force
      && this.latestVersionCache
      && now - this.latestVersionCache.checkedAt < LATEST_VERSION_TTL_MS
    ) {
      return this.latestVersionCache.version;
    }
    if (this.latestVersionInFlight) {
      return this.latestVersionInFlight;
    }
    const platform = this.options.platform ?? process.platform;
    const arch = this.options.arch ?? process.arch;
    const probe = (
      this.options.probeLatestVersion
        ? this.options.probeLatestVersion()
        : defaultProbeLatestAntigravityVersion(platform, arch)
    ).then(
      (version) => {
        const normalized = typeof version === "string"
          ? parseCliVersionOutput(version) ?? version.trim()
          : undefined;
        if (VALID_ANTIGRAVITY_VERSION(normalized)) {
          const checkedAt = this.options.now?.() ?? Date.now();
          this.latestVersionCache = { version: normalized, checkedAt };
          return normalized;
        }
        return this.latestVersionCache?.version;
      },
      () => this.latestVersionCache?.version,
    );
    this.latestVersionInFlight = probe;
    try {
      return await probe;
    } finally {
      if (this.latestVersionInFlight === probe) {
        this.latestVersionInFlight = undefined;
      }
    }
  }

  install(): Promise<AntigravityRuntimeStatus> {
    if (this.taskPromise) return this.taskPromise;
    const promise = this.runInstallOrUpdate("install");
    this.taskPromise = promise;
    void promise.then(
      () => { if (this.taskPromise === promise) this.taskPromise = undefined; },
      () => { if (this.taskPromise === promise) this.taskPromise = undefined; },
    );
    return promise;
  }

  update(): Promise<AntigravityRuntimeStatus> {
    if (this.taskPromise) return this.taskPromise;
    const promise = this.runInstallOrUpdate("update");
    this.taskPromise = promise;
    void promise.then(
      () => { if (this.taskPromise === promise) this.taskPromise = undefined; },
      () => { if (this.taskPromise === promise) this.taskPromise = undefined; },
    );
    return promise;
  }

  private async runInstallOrUpdate(mode: "install" | "update"): Promise<AntigravityRuntimeStatus> {
    const platform = this.options.platform ?? process.platform;
    const env = this.options.env ?? process.env;
    const found = findAntigravityExecutable(env, platform);

    if (mode === "update" && found) {
      await this.runCommand(found.executable, ["update"], "antigravity_update_failed");
    } else if (platform === "win32") {
      await this.runCommand(
        "powershell.exe",
        ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", "irm https://antigravity.google/cli/install.ps1 | iex"],
        "antigravity_install_failed",
      );
    } else {
      await this.runCommand(
        "bash",
        ["-lc", "curl -fsSL https://antigravity.google/cli/install.sh | bash"],
        "antigravity_install_failed",
      );
    }

    this.versionCache = undefined;
    this.latestVersionCache = undefined;
    const status = await this.getStatus(true);
    if (!status.installed) {
      throw new CodexRuntimeInstallerError(
        mode === "update" ? "antigravity_update_failed" : "antigravity_install_failed",
        "安装脚本已执行完成，但未检测到 agy 可执行文件",
      );
    }
    return status;
  }

  private async runCommand(command: string, args: string[], errorCode: string): Promise<void> {
    let child: ChildProcess;
    try {
      child = spawnPlatformCommand(
        command,
        args,
        {
          env: this.options.env ?? process.env,
          stdio: ["ignore", "pipe", "pipe"],
        },
        this.options.spawnCommand as PlatformSpawn | undefined,
      );
    } catch (error) {
      throw new CodexRuntimeInstallerError(
        errorCode,
        error instanceof Error ? error.message : String(error),
        { cause: error },
      );
    }
    let stdoutTail = "";
    let stderrTail = "";
    child.stdout?.on("data", (chunk: Buffer | string) => {
      stdoutTail = appendBoundedInstallTail(stdoutTail, chunk);
    });
    child.stderr?.on("data", (chunk: Buffer | string) => {
      stderrTail = appendBoundedInstallTail(stderrTail, chunk);
    });

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const buildFailure = (cause?: unknown, fallbackDetail?: string) => {
        const detail = sanitizeCodexInstallerOutput(stderrTail || stdoutTail || fallbackDetail || "");
        return new CodexRuntimeInstallerError(
          errorCode,
          detail || undefined,
          cause !== undefined ? { cause } : undefined,
        );
      };
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        child.kill();
        reject(buildFailure(undefined, "执行超时"));
      }, this.options.timeoutMs ?? DEFAULT_TIMEOUT_MS);

      child.once("error", (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(buildFailure(error, error.message));
      });
      child.once("exit", (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (code === 0) resolve();
        else reject(buildFailure(undefined, `exit=${code ?? -1}`));
      });
    });
  }
}
