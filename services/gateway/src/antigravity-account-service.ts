import { applyGatewayProxyEnv } from "./network-proxy-service.js";
import type { ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os, { homedir } from "node:os";
import path from "node:path";
import {
  buildFailoverPolicyKey,
  type AccountCooldownView,
  type AccountFailoverCoordinator,
  type FailoverAccountCandidate,
} from "./account-failover-coordinator.js";
import { AcpError } from "./acp/acp-profile.js";
import {
  applyEnvOverridesCaseInsensitive,
  buildDefaultSlotEnv,
  buildIsolatedSlotEnv,
} from "./antigravity-env-builder.js";
import type {
  AntigravityQuotaProbeOutcome,
  AntigravityQuotaSnapshot,
} from "./antigravity-runtime-installer.js";
import type { QuotaProbeTrigger } from "./quota-cache-policy.js";
import { spawnPlatformCommand, type PlatformSpawn } from "./platform-command.js";

const STATUS_CACHE_TTL_MS = 120_000;
const QUOTA_FRESH_TTL_MS = 120_000;
const LOGIN_URL_TIMEOUT_MS = 15_000;
const LOGIN_SESSION_TTL_MS = 5 * 60_000;
const LOGIN_SUBMIT_TIMEOUT_MS = 20_000;
const MAX_OUTPUT_BUFFER_BYTES = 16 * 1024;
const MAX_CODE_INPUT_LENGTH = 4096;
const MAX_ACCOUNT_LABEL_LENGTH = 64;
const MAX_ACCOUNT_SLOTS = 64;
const QUOTA_REFRESH_CONCURRENCY = 4;
const DEFAULT_ACCOUNT_ID = "default";
const ACCOUNT_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;

// 与 AntigravityAcpProcess 保持一致的白名单，避免把 Gateway 密钥透传给登录子进程，
// 同时过滤 D-Bus 环境变量，确保 Linux 宿主机稳定落盘文件凭据。
const LOGIN_ENV_KEYS = new Set(
  "PATH PATHEXT COMSPEC SYSTEMROOT HOME USERPROFILE HOMEDRIVE HOMEPATH APPDATA LOCALAPPDATA XDG_CONFIG_HOME XDG_DATA_HOME XDG_CACHE_HOME XDG_STATE_HOME XDG_RUNTIME_DIR TEMP TMP TMPDIR LANG LC_ALL HTTPS_PROXY HTTP_PROXY ALL_PROXY NO_PROXY SSL_CERT_FILE NODE_EXTRA_CA_CERTS"
    .split(" "),
);

export interface AntigravityPendingLogin {
  loginId: string;
  verificationUrl: string;
  expiresAt: string;
  mode?: "current" | "new";
  accountId?: string;
}

export interface AntigravityAccountSummary {
  id: string;
  label?: string;
  tierName?: string;
  isDefault: boolean;
  isActive: boolean;
  hasCredentials: boolean;
  loggedIn?: boolean;
  quota?: AntigravityQuotaSnapshot;
  quotaCheckedAt?: string;
  stale?: boolean;
  refreshing?: boolean;
  lastUsedAt?: string;
  cooldown?: AccountCooldownView;
  cooldowns?: AccountCooldownView[];
}

export interface AntigravityAccountStatus {
  installed: boolean;
  loggedIn: boolean;
  version?: string;
  tierName?: string;
  accountLabel?: string;
  activeAccountId: string;
  autoFailoverEnabled: boolean;
  checkedAt?: string;
  stale?: boolean;
  refreshing?: boolean;
  accounts: AntigravityAccountSummary[];
  pendingLogin?: AntigravityPendingLogin;
}

export interface AntigravityCachedAccountInfo {
  tierName?: string;
  accountLabel?: string;
}

export interface StartAntigravityLoginOptions {
  mode?: "current" | "active" | "new";
  accountId?: string;
  accountLabel?: string;
}

interface AntigravityAccountSlotMeta {
  id: string;
  label?: string;
  tierName?: string;
  isDefault: boolean;
  hasCredentials: boolean;
  /** default 槽位经新登录流程隔离 XDG_RUNTIME_DIR 时置 true；缺省则向后兼容既有宿主机凭据。 */
  isolatedRuntimeDir?: boolean;
  /**
   * 上次探测时该槽位登录的账号邮箱。default 槽位直接用宿主机登录，用户可能在 rCodex 之外换号，
   * 靠它发现身份变化，避免继续显示旧账号的档位、沿用旧账号的冷却。
   */
  identityEmail?: string;
  quota?: AntigravityQuotaSnapshot;
  quotaCheckedAt?: string;
  createdAt: string;
  lastUsedAt?: string;
  updatedAt: string;
}

interface AntigravityAccountMetadataV2 {
  version: 2;
  activeAccountId: string;
  accounts: AntigravityAccountSlotMeta[];
  updatedAt: string;
}

interface AntigravityAccountInstaller {
  getStatus(forceProbe?: boolean): Promise<{ installed: boolean; executable?: string; version?: string }>;
  clearQuotaCache(accountId?: string): void;
  getQuotaForEnv?(
    accountId: string,
    envOverrides?: NodeJS.ProcessEnv,
    forceRefresh?: boolean,
    trigger?: QuotaProbeTrigger,
  ): Promise<AntigravityQuotaSnapshot | undefined>;
  getQuotaStatusForEnv?(
    accountId: string,
    envOverrides?: NodeJS.ProcessEnv,
    forceRefresh?: boolean,
    trigger?: QuotaProbeTrigger,
  ): Promise<AntigravityQuotaProbeOutcome>;
  quotaRetryState?(accountId: string): { retryAfterMs?: number; failed: boolean };
  getCachedQuota?(accountId?: string): { snapshot?: AntigravityQuotaSnapshot; checkedAt: string } | undefined;
}

interface AntigravityAccountRuntime {
  hasActiveTurn(accountId?: string): boolean;
  probeAuthStatus(
    envOverrides?: NodeJS.ProcessEnv,
    accountId?: string,
  ): Promise<{ loggedIn: boolean; version?: string; tierName?: string }>;
  getCachedAccountTier?(accountId?: string): { name?: string; id?: string } | undefined;
  logout(envOverrides?: NodeJS.ProcessEnv, accountId?: string): Promise<void>;
  resetAuthState(accountId?: string): void;
  disposeAccount?(accountId: string): Promise<void> | void;
}

export interface AntigravityAccountServiceOptions {
  installer: AntigravityAccountInstaller;
  runtimeClient: AntigravityAccountRuntime;
  metadataFilePath?: string;
  profilesDir?: string;
  command?: string;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  /** 仅用于测试覆写真实系统宿主目录。 */
  systemHomeOverride?: string;
  spawn?: PlatformSpawn;
  now?: () => number;
  statusCacheTtlMs?: number;
  quotaFreshTtlMs?: number;
  loginUrlTimeoutMs?: number;
  loginSessionTtlMs?: number;
  loginSubmitTimeoutMs?: number;
  onAuthChanged?: (event: "login" | "logout" | "switch", cacheOnly?: boolean) => void;
  onSlotInitialized?: (accountId: string, profileDir: string) => void;
  failoverCoordinator?: AccountFailoverCoordinator;
}

interface ActiveLoginSession {
  loginId: string;
  verificationUrl: string;
  expiresAtMs: number;
  expiresAt: string;
  mode: "current" | "new";
  targetAccountId: string;
  stagingDir?: string;
  usedDefaultIsolatedRuntimeDir?: boolean;
  initialLabel?: string;
  committed: boolean;
  child: ChildProcess;
  timer: NodeJS.Timeout;
  submitting: boolean;
  outputTail: string;
  exitPromise: Promise<{ code: number | null; signal: NodeJS.Signals | null; error?: Error }>;
}

/**
 * 从 `agy acp --login` 输出中提取并校验 Google OAuth 授权链接。
 * 严格限定协议与域名为 https://accounts.google.com，防止异常输出被客户端直接打开。
 */
export function extractAntigravityLoginUrl(output: string): string | undefined {
  const matches = output.match(/https:\/\/accounts\.google\.com\/[^\s"'<>]+/g);
  if (!matches) return undefined;
  for (const raw of matches) {
    const cleaned = raw.replace(/[),.;]+$/, "");
    try {
      const parsed = new URL(cleaned);
      if (parsed.protocol === "https:" && parsed.hostname === "accounts.google.com") {
        return parsed.href;
      }
    } catch {
      // 继续检查下一条匹配。
    }
  }
  return undefined;
}

function isExplicitAuthError(error: unknown): boolean {
  if (error instanceof AcpError) {
    return error.code === "auth";
  }
  return error instanceof Error && (error as { code?: unknown }).code === "auth";
}

function isBusyProbeError(error: unknown): boolean {
  if (error instanceof AcpError) {
    return error.code === "busy";
  }
  return error instanceof Error && (error as { code?: unknown }).code === "busy";
}

async function runWithConcurrency<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  if (items.length === 0) return;
  const concurrency = Math.max(1, Math.min(limit, items.length));
  let cursor = 0;
  const runWorker = async () => {
    while (cursor < items.length) {
      const item = items[cursor++];
      if (item === undefined) break;
      await worker(item);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, () => runWorker()));
}

function appendBoundedTail(current: string, chunk: Buffer | string): string {
  const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
  const combined = current + text;
  return combined.length > MAX_OUTPUT_BUFFER_BYTES
    ? combined.slice(-MAX_OUTPUT_BUFFER_BYTES)
    : combined;
}

function terminateChildProcess(child: ChildProcess): void {
  if (child.exitCode !== null || child.signalCode !== null) return;
  if (child.pid && process.platform === "win32") {
    const killer = spawnPlatformCommand("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    killer.on("error", () => {
      try { child.kill(); } catch { /* ignore */ }
    });
    killer.on("exit", (code) => {
      if (code) {
        try { child.kill(); } catch { /* ignore */ }
      }
    });
  } else if (child.pid) {
    try { process.kill(-child.pid, "SIGKILL"); } catch {
      try { child.kill("SIGKILL"); } catch { /* ignore */ }
    }
  } else {
    try { child.kill("SIGKILL"); } catch { /* ignore */ }
  }
  child.stdin?.destroy();
}

/**
 * Antigravity CLI（agy）多账号槽位与授权管理器：
 * - `default` 槽位直接沿用宿主机登录态与环境变量，保证老版本升级零掉线；
 * - 新增账号槽位隔离在 `dataDir/antigravity-profiles/<id>/`（0700 权限），通过覆写 HOME/XDG_* 隔离凭据；
 * - 支持一键切换激活槽位、分槽位备注/移除，以及最多 2 并发独立探测全部槽位额度与登录态。
 */
export class AntigravityAccountService {
  private activeLogin?: ActiveLoginSession;
  private statusCache?: {
    expiresAt: number;
    value: { installed: boolean; loggedIn: boolean; version?: string; tierName?: string };
  };
  private lastLoggedInSnapshot?: { version?: string; tierName?: string };
  private statusInFlight?: Promise<{ installed: boolean; loggedIn: boolean; version?: string; tierName?: string }>;
  /** 本进程内已为哪些槽位补探过档位：补探失败不在每次刷新时重试。 */
  private readonly tierProbeAttempted = new Set<string>();
  /** 各槽位已为哪个新邮箱作废过安装器额度缓存（换号确认前只作废一次）。 */
  private readonly cacheInvalidatedFor = new Map<string, string>();
  private readonly slotAuthCache = new Map<string, { loggedIn: boolean; tierName?: string; checkedAt: number }>();
  private readonly slotQuotaCache = new Map<string, { snapshot?: AntigravityQuotaSnapshot; checkedAt: string; checkedAtMs: number }>();
  private readonly quotaProgressListeners = new Set<(id: string) => void>();
  private readonly summaryFlights = new Map<string, Promise<void>>();
  private readonly summaryQueue: Array<() => void> = [];
  private activeSummaryProbes = 0;
  private readonly refreshingSlotIds = new Set<string>();
  private quotaRuntimeStatus?: { installed: boolean; version?: string };
  private backgroundRefreshInFlight?: Promise<void>;
  private accounts: AntigravityAccountSlotMeta[] = [];
  private activeAccountId = DEFAULT_ACCOUNT_ID;
  private autoProfilesDir?: string;
  private stopped = false;

  constructor(private readonly options: AntigravityAccountServiceOptions) {
    this.loadMetadataFromDisk();
  }

  /** 返回当前激活账号上下文（ID 与确定性环境变量覆写），供 ACP 与额度探测统一注入。 */
  getActiveAccountContext(): { accountId: string; envOverrides?: NodeJS.ProcessEnv } {
    return {
      accountId: this.activeAccountId,
      envOverrides: this.getEnvOverrides(this.activeAccountId),
    };
  }

  /** 按账号槽位 ID 解析确定性环境变量（用于按 accountId 池化的 RuntimeClient）。 */
  getEnvOverridesForAccount(rawAccountId: string): NodeJS.ProcessEnv | undefined {
    const accountId = rawAccountId.trim() || DEFAULT_ACCOUNT_ID;
    return this.getEnvOverrides(accountId);
  }

  /** 零阻塞读取当前激活账号的套餐等级与备注，供额度汇总卡片直接复用。 */
  getSlotLabel(accountId = this.activeAccountId): string | undefined {
    return this.findSlot(accountId)?.label;
  }

  getCachedAccountInfo(): AntigravityCachedAccountInfo {
    const activeSlot = this.findSlot(this.activeAccountId);
    const tierName = this.options.runtimeClient.getCachedAccountTier?.(this.activeAccountId)?.name
      ?? this.statusCache?.value.tierName
      ?? activeSlot?.tierName;
    const label = activeSlot?.label;
    return {
      ...(tierName ? { tierName } : {}),
      ...(label ? { accountLabel: label } : {}),
    };
  }

  /** 更新或清空指定槽位（缺省为当前激活账号）的可选备注名称（仅存普通标签，不存凭据）。 */
  setAccountLabel(rawLabel: string, accountId?: string): string | undefined {
    const targetId = accountId !== undefined ? normalizeAccountId(accountId) : this.activeAccountId;
    const slot = this.findSlot(targetId);
    if (!slot) {
      throw new Error("antigravity_account_not_found");
    }
    const normalized = normalizeAccountLabel(rawLabel);
    slot.label = normalized;
    slot.updatedAt = new Date(this.now()).toISOString();
    this.persistMetadata();
    return normalized;
  }

  async getStatus(forceRefresh = false): Promise<AntigravityAccountStatus> {
    this.expireStaleLogin();
    const base = await this.readAuthSnapshot(forceRefresh);
    const activeSlot = this.ensureDefaultSlot();
    const pending = this.currentPendingLogin();
    const tierName = base.loggedIn
      ? (base.tierName ?? this.options.runtimeClient.getCachedAccountTier?.(activeSlot.id)?.name ?? activeSlot.tierName)
      : undefined;

    if (base.installed) {
      const changed = activeSlot.hasCredentials !== base.loggedIn
        || (base.loggedIn && tierName && activeSlot.tierName !== tierName)
        || (!base.loggedIn && activeSlot.tierName !== undefined);
      activeSlot.hasCredentials = base.loggedIn;
      if (base.loggedIn && tierName) {
        activeSlot.tierName = tierName;
      } else if (!base.loggedIn) {
        activeSlot.tierName = undefined;
      }
      this.slotAuthCache.set(activeSlot.id, {
        loggedIn: base.loggedIn,
        ...(tierName ? { tierName } : {}),
        checkedAt: this.now(),
      });
      let metadataChanged = changed;
      if (changed) {
        activeSlot.updatedAt = new Date(this.now()).toISOString();
      }
      if (forceRefresh) {
        const otherSlots = this.accounts.filter((slot) => slot.id !== activeSlot.id);
        await runWithConcurrency(otherSlots, QUOTA_REFRESH_CONCURRENCY, async (slot) => {
          const slotChanged = await this.probeSlotAuthOnly(slot);
          if (slotChanged) metadataChanged = true;
        });
      }
      if (metadataChanged) {
        this.persistMetadata();
      }
    }

    return this.buildStatusPayload({
      installed: base.installed,
      activeLoggedIn: base.installed ? base.loggedIn : false,
      version: base.version,
      tierName,
      activeSlot,
      pending,
    });
  }

  async startLogin(options: StartAntigravityLoginOptions = {}): Promise<AntigravityPendingLogin> {
    if (this.stopped) throw new Error("antigravity_account_closed");
    this.expireStaleLogin();

    const rawMode = options.mode ?? "current";
    if (rawMode !== "current" && rawMode !== "active" && rawMode !== "new") {
      throw new Error("antigravity_login_mode_invalid");
    }
    const mode: "current" | "new" = rawMode === "active" ? "current" : rawMode;
    const initialLabel = options.accountLabel !== undefined
      ? normalizeAccountLabel(options.accountLabel)
      : undefined;

    const runtimeStatus = await this.options.installer.getStatus(false);
    if (!runtimeStatus.installed) {
      throw new Error("antigravity_not_installed");
    }

    let targetAccountId: string;
    let stagingDir: string | undefined;
    let envOverrides: NodeJS.ProcessEnv | undefined;
    let usedDefaultIsolatedRuntimeDir = false;

    if (mode === "new") {
      if (this.accounts.length >= MAX_ACCOUNT_SLOTS) {
        throw new Error("antigravity_account_limit_reached");
      }
      targetAccountId = this.allocateAccountId();
      stagingDir = this.ensureProfileDir(targetAccountId);
      envOverrides = this.buildProfileEnvOverrides(targetAccountId);
    } else {
      targetAccountId = options.accountId !== undefined
        ? normalizeAccountId(options.accountId)
        : this.activeAccountId;
      const targetSlot = this.findSlot(targetAccountId);
      if (!targetSlot) {
        throw new Error("antigravity_account_not_found");
      }
      if (this.options.runtimeClient.hasActiveTurn(targetAccountId)) {
        throw new Error("antigravity_runtime_busy");
      }
      if (targetAccountId === DEFAULT_ACCOUNT_ID) {
        // default 槽位重新授权登录时统一隔离 XDG_RUNTIME_DIR，防止 Linux 写入易锁定的宿主机 GNOME Keyring。
        const defaultRunDir = this.ensureDefaultRunDir();
        envOverrides = this.buildDefaultSlotEnvOverrides(Boolean(defaultRunDir), defaultRunDir);
        usedDefaultIsolatedRuntimeDir = Boolean(defaultRunDir);
      } else {
        envOverrides = this.getEnvOverrides(targetAccountId);
      }
    }

    // 同一时刻仅保留 1 个在途登录会话，发起新会话前清理旧会话与未提交的临时槽位目录。
    this.disposeActiveLogin();

    const executable = this.resolveExecutable(runtimeStatus.executable);
    const env = this.buildLoginEnv(envOverrides);
    const cwd = this.options.cwd ?? homedir();
    const child = spawnPlatformCommand(executable, ["acp", "--login"], {
      cwd,
      env,
      stdio: "pipe",
      detached: process.platform !== "win32",
    }, this.options.spawn);

    let outputTail = "";
    const exitPromise = new Promise<{ code: number | null; signal: NodeJS.Signals | null; error?: Error }>((resolve) => {
      let settled = false;
      const done = (result: { code: number | null; signal: NodeJS.Signals | null; error?: Error }) => {
        if (settled) return;
        settled = true;
        resolve(result);
      };
      child.once("error", (error) => done({ code: null, signal: null, error }));
      child.once("exit", (code, signal) => done({ code, signal }));
    });

    const urlTimeoutMs = this.options.loginUrlTimeoutMs ?? LOGIN_URL_TIMEOUT_MS;
    let verificationUrl: string;
    try {
      verificationUrl = await new Promise<string>((resolve, reject) => {
        let settled = false;
        const finish = (fn: () => void) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          child.stdout?.off("data", onChunk);
          child.stderr?.off("data", onChunk);
          fn();
        };
        const onChunk = (chunk: Buffer | string) => {
          outputTail = appendBoundedTail(outputTail, chunk);
          const url = extractAntigravityLoginUrl(outputTail);
          if (url) {
            finish(() => resolve(url));
          }
        };
        const timer = setTimeout(() => {
          finish(() => {
            terminateChildProcess(child);
            reject(new Error("antigravity_login_start_timeout"));
          });
        }, urlTimeoutMs);
        timer.unref?.();

        child.stdout?.on("data", onChunk);
        child.stderr?.on("data", onChunk);
        void exitPromise.then((result) => {
          finish(() => {
            if (result.error) {
              const code = (result.error as NodeJS.ErrnoException).code;
              reject(new Error(code === "ENOENT" ? "antigravity_not_installed" : "antigravity_login_start_failed"));
              return;
            }
            reject(new Error("antigravity_login_start_failed"));
          });
        });
      });
    } catch (error) {
      cleanupDirectory(stagingDir);
      throw error;
    }

    if (this.stopped) {
      terminateChildProcess(child);
      cleanupDirectory(stagingDir);
      throw new Error("antigravity_account_closed");
    }

    const nowMs = this.now();
    const sessionTtlMs = this.options.loginSessionTtlMs ?? LOGIN_SESSION_TTL_MS;
    const expiresAtMs = nowMs + sessionTtlMs;
    const loginId = randomUUID();
    const expiresAt = new Date(expiresAtMs).toISOString();

    const session: ActiveLoginSession = {
      loginId,
      verificationUrl,
      expiresAtMs,
      expiresAt,
      mode,
      targetAccountId,
      ...(stagingDir ? { stagingDir } : {}),
      ...(usedDefaultIsolatedRuntimeDir ? { usedDefaultIsolatedRuntimeDir: true } : {}),
      ...(initialLabel !== undefined ? { initialLabel } : {}),
      committed: false,
      child,
      submitting: false,
      outputTail,
      exitPromise,
      timer: setTimeout(() => {
        if (this.activeLogin === session) {
          this.disposeActiveLogin();
        }
      }, sessionTtlMs),
    };
    session.timer.unref?.();

    const appendPostStartOutput = (chunk: Buffer | string) => {
      session.outputTail = appendBoundedTail(session.outputTail, chunk);
    };
    child.stdout?.on("data", appendPostStartOutput);
    child.stderr?.on("data", appendPostStartOutput);
    void exitPromise.then(() => {
      if (this.activeLogin === session && !session.submitting) {
        clearTimeout(session.timer);
        this.activeLogin = undefined;
        if (session.mode === "new" && !session.committed) {
          cleanupDirectory(session.stagingDir);
        }
      }
    });

    this.activeLogin = session;
    return {
      loginId,
      verificationUrl,
      expiresAt,
      mode,
      accountId: targetAccountId,
    };
  }

  async submitLoginCode(
    loginId: string,
    rawCode: string,
    rawAccountLabel?: string,
  ): Promise<{ ok: true; loggedIn: true; accountLabel?: string; accountId?: string }> {
    this.expireStaleLogin();
    const normalizedId = loginId.trim();
    const session = this.activeLogin;
    if (!session || session.loginId !== normalizedId) {
      throw new Error("antigravity_login_session_expired");
    }
    if (session.submitting) {
      throw new Error("antigravity_login_submitting");
    }
    const code = rawCode.trim();
    if (!code || code.length > MAX_CODE_INPUT_LENGTH || /[\r\n]/.test(code)) {
      throw new Error("antigravity_login_code_invalid");
    }
    const nextLabel = rawAccountLabel !== undefined
      ? normalizeAccountLabel(rawAccountLabel)
      : session.initialLabel;

    session.submitting = true;
    const submitTimeoutMs = this.options.loginSubmitTimeoutMs ?? LOGIN_SUBMIT_TIMEOUT_MS;
    try {
      const stdin = session.child.stdin;
      if (!stdin || stdin.destroyed || stdin.writableEnded) {
        throw new Error("antigravity_login_session_expired");
      }
      await new Promise<void>((resolve, reject) => {
        stdin.write(`${code}\n`, "utf8", (error) => {
          if (error) reject(new Error("antigravity_login_session_expired"));
          else resolve();
        });
      });
      stdin.end();

      const result = await new Promise<{ code: number | null; signal: NodeJS.Signals | null; error?: Error }>(
        (resolve, reject) => {
          const timer = setTimeout(() => {
            terminateChildProcess(session.child);
            reject(new Error("antigravity_login_submit_timeout"));
          }, submitTimeoutMs);
          timer.unref?.();
          void session.exitPromise.then((exitResult) => {
            clearTimeout(timer);
            resolve(exitResult);
          });
        },
      );

      if (result.error || result.code !== 0) {
        const tail = session.outputTail.toLowerCase();
        if (/(invalid_grant|invalid code|no authorization code|state mismatch|authorization code|token exchange|oauth)/.test(tail)) {
          throw new Error("antigravity_login_code_invalid");
        }
        throw new Error("antigravity_login_failed");
      }

      const nowMs = this.now();
      const nowIso = new Date(nowMs).toISOString();
      let savedLabel: string | undefined;
      let createdAccountId: string | undefined;

      if (session.mode === "new") {
        if (this.accounts.length >= MAX_ACCOUNT_SLOTS) {
          throw new Error("antigravity_account_limit_reached");
        }
        const newSlot: AntigravityAccountSlotMeta = {
          id: session.targetAccountId,
          ...(nextLabel ? { label: nextLabel } : {}),
          isDefault: false,
          hasCredentials: true,
          createdAt: nowIso,
          lastUsedAt: nowIso,
          updatedAt: nowIso,
        };
        this.accounts.push(newSlot);
        this.activeAccountId = newSlot.id;
        session.committed = true;
        savedLabel = newSlot.label;
        createdAccountId = newSlot.id;
      } else {
        const target = this.findSlot(session.targetAccountId) ?? this.ensureDefaultSlot();
        target.hasCredentials = true;
        // 经 rCodex 登录的新身份由下次额度探测重新记录，不当作外部换号（不清新账号的冷却）；
        // 须在下面持久化之前清掉，否则重启后会恢复旧邮箱。
        target.identityEmail = undefined;
        this.tierProbeAttempted.delete(target.id);
        if (target.id === DEFAULT_ACCOUNT_ID && session.usedDefaultIsolatedRuntimeDir) {
          target.isolatedRuntimeDir = true;
        }
        target.updatedAt = nowIso;
        if (target.id === this.activeAccountId) {
          target.lastUsedAt = nowIso;
        }
        if (rawAccountLabel !== undefined || session.initialLabel !== undefined) {
          target.label = nextLabel;
        }
        savedLabel = target.label;
      }

      this.persistMetadata();
      this.slotAuthCache.set(session.targetAccountId, { loggedIn: true, checkedAt: nowMs });
      this.slotQuotaCache.delete(session.targetAccountId);
      const committedSlot = this.findSlot(session.targetAccountId);
      if (committedSlot) {
        committedSlot.quota = undefined;
        committedSlot.quotaCheckedAt = undefined;
      }
      this.options.installer.clearQuotaCache(session.targetAccountId);

      if (session.targetAccountId === this.activeAccountId) {
        // 激活槽位完成登录后立即重置该槽位热待机与模型缓存，确保后续会话立刻使用新账号凭据（不影响其他槽位在途任务）。
        this.statusCache = undefined;
        this.lastLoggedInSnapshot = {};
        this.options.runtimeClient.resetAuthState(session.targetAccountId);
        this.options.onAuthChanged?.("login");
      } else {
        this.options.runtimeClient.resetAuthState(session.targetAccountId);
      }

      return {
        ok: true,
        loggedIn: true,
        ...(savedLabel ? { accountLabel: savedLabel } : {}),
        ...(createdAccountId ? { accountId: createdAccountId } : {}),
      };
    } finally {
      if (this.activeLogin === session) {
        this.disposeActiveLogin();
      } else {
        clearTimeout(session.timer);
        terminateChildProcess(session.child);
        if (session.mode === "new" && !session.committed) {
          cleanupDirectory(session.stagingDir);
        }
      }
    }
  }

  async cancelLogin(loginId?: string): Promise<void> {
    this.expireStaleLogin();
    const session = this.activeLogin;
    if (!session) return;
    if (loginId && session.loginId !== loginId.trim()) return;
    this.disposeActiveLogin();
  }

  /** 一键切换当前激活的 Antigravity 账号槽位：支持运行中无阻塞切号，旧账号在途任务继续独立完成。 */
  async switchAccount(rawAccountId: string): Promise<AntigravityAccountStatus> {
    if (this.stopped) throw new Error("antigravity_account_closed");
    const targetId = normalizeAccountId(rawAccountId);
    const target = this.findSlot(targetId);
    if (!target) {
      throw new Error("antigravity_account_not_found");
    }

    this.disposeActiveLogin();
    const changed = this.activeAccountId !== target.id;
    this.activeAccountId = target.id;
    const nowIso = new Date(this.now()).toISOString();
    target.lastUsedAt = nowIso;
    target.updatedAt = nowIso;
    this.persistMetadata();
    this.options.failoverCoordinator?.clearCooldown("antigravity", "antigravity", target.id);

    if (changed) {
      this.statusCache = undefined;
      this.lastLoggedInSnapshot = undefined;
      this.options.installer.clearQuotaCache(target.id);
      this.options.onAuthChanged?.("switch");
    }

    return this.getStatus(true);
  }

  /** 移除非默认账号槽位并彻底清理其隔离目录与独立池化客户端；若移除的是当前激活槽位则自动回退到 default。 */
  async removeAccount(rawAccountId: string): Promise<AntigravityAccountStatus> {
    if (this.stopped) throw new Error("antigravity_account_closed");
    const targetId = normalizeAccountId(rawAccountId);
    const index = this.accounts.findIndex((item) => item.id === targetId);
    if (index < 0) {
      throw new Error("antigravity_account_not_found");
    }
    const target = this.accounts[index]!;
    if (target.isDefault || target.id === DEFAULT_ACCOUNT_ID) {
      throw new Error("antigravity_default_account_cannot_remove");
    }

    if (this.options.runtimeClient.hasActiveTurn(target.id)) {
      throw new Error("antigravity_runtime_busy");
    }
    const wasActive = target.id === this.activeAccountId;

    if (this.activeLogin?.targetAccountId === target.id) {
      this.disposeActiveLogin();
    }

    this.accounts.splice(index, 1);
    this.slotAuthCache.delete(target.id);
    this.slotQuotaCache.delete(target.id);
    this.options.installer.clearQuotaCache(target.id);
    await this.options.runtimeClient.disposeAccount?.(target.id);
    this.removeProfileDir(target.id);

    if (wasActive) {
      this.activeAccountId = DEFAULT_ACCOUNT_ID;
      this.statusCache = undefined;
      this.lastLoggedInSnapshot = undefined;
      this.options.onAuthChanged?.("switch");
    }

    this.persistMetadata();
    return this.getStatus(wasActive);
  }

  /**
   * 按最大并发 4（激活槽位优先）遍历全部（或指定）槽位独立探测实时额度与登录态：
   * - 不修改 activeAccountId；
   * - 不受 hasActiveTurn 阻塞；
   * - 单槽位异常完全隔离，不影响其他槽位回填缓存。
   */
  async refreshQuotas(accountId?: string, trigger: QuotaProbeTrigger = "manual", summary = false): Promise<AntigravityAccountStatus> {
    if (this.stopped) throw new Error("antigravity_account_closed");
    let targets: AntigravityAccountSlotMeta[];
    if (accountId !== undefined && accountId.trim() !== "") {
      const normalizedId = normalizeAccountId(accountId);
      const slot = this.findSlot(normalizedId);
      if (!slot) {
        throw new Error("antigravity_account_not_found");
      }
      targets = [slot];
    } else {
      targets = this.orderSlotsActiveFirst(this.accounts);
    }

    await this.runQuotaProbeBatch(targets, true, trigger, summary);
    // 单号查询不能借读取状态额外探测激活账号。
    return summary ? this.peekQuotaStatus() : this.getStatus(false);
  }

  /**
   * 供 `/providers/usage-summary` 使用的带 SWR 槽位刷新（常规 TTL 120s）：
   * - `forceRefresh=true` 时等价于 `refreshQuotas()` 全量强制探测；
   * - 已登录槽位有历史配额即直出，CLI 版本检查与过期配额探测放入同一后台任务；
   * - 严禁后台定时轮询。
   */
  async ensureQuotasFresh(
    forceRefresh = false,
    trigger: QuotaProbeTrigger = forceRefresh ? "manual" : "auto",
    waitForRefresh = false,
  ): Promise<AntigravityAccountStatus> {
    if (this.stopped) throw new Error("antigravity_account_closed");
    if (forceRefresh) {
      return this.refreshQuotas(undefined, trigger, waitForRefresh);
    }

    const nowMs = this.now();
    const freshTtlMs = this.effectiveQuotaFreshTtlMs();
    const orderedSlots = this.orderSlotsActiveFirst(this.accounts);
    const staleTargets = orderedSlots.filter((slot) => {
      const authEntry = this.slotAuthCache.get(slot.id);
      const isAuthFresh = authEntry !== undefined && (nowMs - authEntry.checkedAt) < freshTtlMs;
      const quotaEntry = this.resolveSlotQuotaEntry(slot.id);
      const isQuotaFresh = quotaEntry?.checkedAtMs !== undefined
        && (nowMs - quotaEntry.checkedAtMs) < freshTtlMs;

      if (slot.id === this.activeAccountId) {
        if (authEntry?.loggedIn === false && isAuthFresh) return false;
        return !isQuotaFresh;
      }
      // 已知未登录的闲置槽位，非强制刷新时不反复拉起 CLI 探测。
      if (!slot.hasCredentials && authEntry?.loggedIn === false) {
        return false;
      }
      if (authEntry?.loggedIn === false && isAuthFresh) {
        return false;
      }
      return !isQuotaFresh;
    });

    const hasHistoricalQuota = orderedSlots.some((slot) => {
      const authEntry = this.slotAuthCache.get(slot.id);
      if (authEntry?.loggedIn === false || !slot.hasCredentials) return false;
      return Boolean(this.resolveSlotQuotaEntry(slot.id)?.snapshot);
    });

    if (staleTargets.length > 0 || !this.quotaRuntimeStatus) {
      const refresh = waitForRefresh
        ? this.runQuotaProbeBatch(staleTargets, false, trigger, true)
        : this.triggerBackgroundQuotaRefresh(staleTargets);
      if (!hasHistoricalQuota || waitForRefresh) await refresh;
    }

    this.expireStaleLogin();
    return this.buildCachedQuotaStatus(hasHistoricalQuota);
  }

  canRefreshQuotaAccount(accountId: string): boolean {
    return this.findSlot(accountId)?.hasCredentials === true && this.slotAuthCache.get(accountId)?.loggedIn !== false;
  }

  quotaRetryState(accountId: string) {
    return this.options.installer.quotaRetryState?.(accountId);
  }

  subscribeQuotaProgress(changed: (id: string) => void): () => void {
    this.quotaProgressListeners.add(changed);
    return () => this.quotaProgressListeners.delete(changed);
  }

  /** 仅从当前槽位构造快照，避免补拉期间复用已删除账号的旧响应。 */
  peekQuotaStatus(): AntigravityAccountStatus {
    return this.buildCachedQuotaStatus(this.accounts.some(slot => slot.hasCredentials));
  }

  async logout(accountId?: string): Promise<void> {
    const targetId = accountId !== undefined && accountId.trim() !== ""
      ? normalizeAccountId(accountId)
      : this.activeAccountId;
    const target = this.findSlot(targetId);
    if (!target) {
      throw new Error("antigravity_account_not_found");
    }

    const isTargetActive = target.id === this.activeAccountId;
    if (this.options.runtimeClient.hasActiveTurn(target.id)) {
      throw new Error("antigravity_runtime_busy");
    }

    if (this.activeLogin?.targetAccountId === target.id || isTargetActive) {
      this.disposeActiveLogin();
    }

    await this.options.runtimeClient.logout(
      isTargetActive ? undefined : this.getEnvOverrides(target.id),
      target.id,
    );

    target.hasCredentials = false;
    target.tierName = undefined;
    target.identityEmail = undefined;
    this.tierProbeAttempted.delete(target.id);
    target.label = undefined;
    target.quota = undefined;
    target.quotaCheckedAt = undefined;
    target.updatedAt = new Date(this.now()).toISOString();
    this.slotAuthCache.set(target.id, { loggedIn: false, checkedAt: this.now() });
    this.slotQuotaCache.delete(target.id);
    this.options.installer.clearQuotaCache(target.id);
    this.persistMetadata();

    if (isTargetActive) {
      this.statusCache = undefined;
      this.lastLoggedInSnapshot = undefined;
      this.options.onAuthChanged?.("logout");
    }
  }

  shutdown(): void {
    this.stopped = true;
    this.refreshingSlotIds.clear();
    this.quotaProgressListeners.clear();
    this.backgroundRefreshInFlight = undefined;
    this.disposeActiveLogin();
    cleanupDirectory(this.autoProfilesDir);
    this.autoProfilesDir = undefined;
  }

  /**
   * 仅探测单槽位鉴权状态，返回元信息是否发生变更。
   * 严格区分「明确未授权（loggedIn: false 或 auth 错误）」与「临时超时 / busy / 瞬时错误」：
   * 临时异常绝不覆写既有 hasCredentials / tierName 或写入未登录缓存。
   */
  private async probeSlotAuthOnly(
    slot: AntigravityAccountSlotMeta,
  ): Promise<{ authResult?: { loggedIn: boolean; version?: string; tierName?: string }; changed: boolean }> {
    const envForAuthProbe = this.getEnvOverrides(slot.id);
    let authResult: { loggedIn: boolean; version?: string; tierName?: string } | undefined;
    try {
      authResult = await this.options.runtimeClient.probeAuthStatus(envForAuthProbe, slot.id);
    } catch (error) {
      if (isExplicitAuthError(error)) {
        authResult = { loggedIn: false };
      } else {
        // 临时超时 / busy / 进程瞬时异常：保留既有 hasCredentials 与 tierName，防止误杀有效账号。
        return { authResult: undefined, changed: false };
      }
    }

    const authNowMs = this.now();
    const nextTier = authResult.loggedIn ? (authResult.tierName ?? slot.tierName) : undefined;
    const changed = slot.hasCredentials !== authResult.loggedIn
      || (authResult.loggedIn && nextTier !== slot.tierName)
      || (!authResult.loggedIn && slot.tierName !== undefined);

    slot.hasCredentials = authResult.loggedIn;
    slot.tierName = nextTier;
    if (changed) {
      slot.updatedAt = new Date(authNowMs).toISOString();
    }
    this.slotAuthCache.set(slot.id, {
      loggedIn: authResult.loggedIn,
      ...(nextTier ? { tierName: nextTier } : {}),
      checkedAt: authNowMs,
    });
    if (slot.id === this.activeAccountId) {
      const version = authResult.version ?? this.statusCache?.value.version;
      const value = {
        installed: true,
        loggedIn: authResult.loggedIn,
        ...(version ? { version } : {}),
        ...(nextTier ? { tierName: nextTier } : {}),
      };
      this.lastLoggedInSnapshot = authResult.loggedIn
        ? { ...(version ? { version } : {}), ...(nextTier ? { tierName: nextTier } : {}) }
        : undefined;
      this.statusCache = {
        expiresAt: authNowMs + (this.options.statusCacheTtlMs ?? STATUS_CACHE_TTL_MS),
        value,
      };
    }

    return { authResult, changed };
  }

  private effectiveQuotaFreshTtlMs(): number {
    return this.options.quotaFreshTtlMs ?? this.options.statusCacheTtlMs ?? QUOTA_FRESH_TTL_MS;
  }

  private orderSlotsActiveFirst(slots: readonly AntigravityAccountSlotMeta[]): AntigravityAccountSlotMeta[] {
    return [...slots].sort((a, b) => {
      if (a.id === this.activeAccountId && b.id !== this.activeAccountId) return -1;
      if (b.id === this.activeAccountId && a.id !== this.activeAccountId) return 1;
      return 0;
    });
  }

  private resolveSlotQuotaEntry(slotId: string): {
    snapshot?: AntigravityQuotaSnapshot;
    checkedAt?: string;
    checkedAtMs?: number;
  } | undefined {
    const installerQuota = this.options.installer.getCachedQuota?.(slotId);
    const memoryQuota = this.slotQuotaCache.get(slotId);
    const slot = this.findSlot(slotId);

    const candidates: Array<{ snapshot?: AntigravityQuotaSnapshot; checkedAt: string; checkedAtMs: number }> = [];
    if (installerQuota) {
      const ms = Date.parse(installerQuota.checkedAt);
      if (Number.isFinite(ms)) {
        candidates.push({
          snapshot: installerQuota.snapshot,
          checkedAt: installerQuota.checkedAt,
          checkedAtMs: ms,
        });
      }
    }
    if (memoryQuota) {
      candidates.push(memoryQuota);
    }
    if (slot?.quota || slot?.quotaCheckedAt) {
      const checkedAt = slot.quota?.fetchedAt ?? slot.quotaCheckedAt ?? "";
      const ms = checkedAt ? Date.parse(checkedAt) : Number.NaN;
      if (Number.isFinite(ms)) {
        candidates.push({
          ...(slot.quota ? { snapshot: slot.quota } : {}),
          checkedAt,
          checkedAtMs: ms,
        });
      }
    }
    if (candidates.length === 0) return undefined;
    candidates.sort((a, b) => b.checkedAtMs - a.checkedAtMs);
    const newest = candidates[0]!;
    if (!newest.snapshot) {
      const withSnapshot = candidates.find((c) => c.snapshot);
      if (withSnapshot && candidates[0]!.checkedAtMs === withSnapshot.checkedAtMs) {
        return withSnapshot;
      }
    }
    return newest;
  }

  /** 汇总的全量与单号共用两路名额，排队中的同一槽位也只探测一次。 */
  private scheduleSummaryProbe(slot: AntigravityAccountSlotMeta, force: boolean, trigger: QuotaProbeTrigger) {
    const existing = this.summaryFlights.get(slot.id);
    if (existing) return existing;
    const run = async () => {
      if (this.activeSummaryProbes >= 2) await new Promise<void>(resolve => this.summaryQueue.push(resolve));
      else this.activeSummaryProbes++;
      try {
        if (!this.stopped && this.findSlot(slot.id) === slot && (!force || this.canRefreshQuotaAccount(slot.id))) {
          await this.probeSlotQuotaAndAuth(slot, force, trigger);
        }
      } finally {
        const next = this.summaryQueue.shift();
        if (next) next();
        else this.activeSummaryProbes--;
      }
    };
    const flight = run().finally(() => {
      this.summaryFlights.delete(slot.id);
      this.refreshingSlotIds.delete(slot.id);
      for (const notify of this.quotaProgressListeners) notify(slot.id);
    });
    this.summaryFlights.set(slot.id, flight);
    return flight;
  }

  private async runQuotaProbeBatch(
    targets: readonly AntigravityAccountSlotMeta[],
    forceQuotaRefresh: boolean,
    trigger: QuotaProbeTrigger = forceQuotaRefresh ? "manual" : "auto",
    summary = false,
  ): Promise<void> {
    const ordered = this.orderSlotsActiveFirst(targets);
    for (const slot of ordered) {
      this.refreshingSlotIds.add(slot.id);
    }
    try {
      this.quotaRuntimeStatus = await this.options.installer.getStatus(false);
      if (!this.quotaRuntimeStatus.installed || ordered.length === 0) return;
      if (summary) {
        await Promise.all(ordered.map(slot => this.scheduleSummaryProbe(slot, forceQuotaRefresh, trigger)));
      } else {
        await runWithConcurrency(ordered, QUOTA_REFRESH_CONCURRENCY, async (slot) => {
          try {
            await this.probeSlotQuotaAndAuth(slot, forceQuotaRefresh, trigger);
          } finally {
            this.refreshingSlotIds.delete(slot.id);
          }
        });
      }
      if (!this.stopped) {
        this.persistMetadata();
      }
    } finally {
      for (const slot of ordered) {
        if (!this.summaryFlights.has(slot.id)) this.refreshingSlotIds.delete(slot.id);
      }
    }
  }

  /** 单飞后台异步刷新：并发呼入时复用同一 Promise，严禁启动定时轮询。 */
  private triggerBackgroundQuotaRefresh(targets: readonly AntigravityAccountSlotMeta[]): Promise<void> {
    if (this.backgroundRefreshInFlight) {
      return this.backgroundRefreshInFlight;
    }
    const task = this.runQuotaProbeBatch(targets, false)
      .catch(() => undefined)
      .finally(() => {
        if (this.backgroundRefreshInFlight === task) {
          this.backgroundRefreshInFlight = undefined;
        }
      });
    this.backgroundRefreshInFlight = task;
    return task;
  }

  private buildCachedQuotaStatus(hasHistoricalQuota: boolean): AntigravityAccountStatus {
    const activeSlot = this.findSlot(this.activeAccountId) ?? this.accounts[0]!;
    const pending = this.currentPendingLogin();
    const authEntry = this.slotAuthCache.get(activeSlot.id);
    const installed = this.quotaRuntimeStatus?.installed ?? hasHistoricalQuota;
    const activeLoggedIn = installed && (authEntry?.loggedIn ?? this.statusCache?.value.loggedIn ?? activeSlot.hasCredentials);
    const tierName = activeLoggedIn
      ? (this.options.runtimeClient.getCachedAccountTier?.(activeSlot.id)?.name
        ?? authEntry?.tierName
        ?? this.statusCache?.value.tierName
        ?? activeSlot.tierName)
      : undefined;
    const resolvedVersion = this.quotaRuntimeStatus?.version ?? this.statusCache?.value.version ?? this.lastLoggedInSnapshot?.version;
    return this.buildStatusPayload({
      installed,
      activeLoggedIn,
      version: resolvedVersion,
      tierName,
      activeSlot,
      pending,
    });
  }

  private async probeSlotQuotaAndAuth(
    slot: AntigravityAccountSlotMeta,
    forceQuotaRefresh = true,
    trigger: QuotaProbeTrigger = forceQuotaRefresh ? "manual" : "auto",
  ): Promise<void> {
    const envForQuotaProbe = this.getEnvOverrides(slot.id);
    const hadCredentials = slot.hasCredentials;
    const invalidated = () => this.stopped || this.findSlot(slot.id) !== slot || (hadCredentials && !slot.hasCredentials);
    // 探测前后各读一次登录身份：已在外部换号时，安装器缓存（含 20 秒内的近期成功）里是旧账号的额度，
    // 必须作废并强制真实探测；探测期间又换号的结果归属不明，直接丢弃。
    const emailBefore = readAntigravityIdentityEmail(envForQuotaProbe.HOME);
    const switchedBefore = emailBefore !== undefined && slot.identityEmail !== undefined && emailBefore !== slot.identityEmail;
    // 同一次换号只作废一次：新账号探测持续失败时，不能靠反复清缓存绕过安装器的失败退避。
    if (switchedBefore && this.cacheInvalidatedFor.get(slot.id) !== emailBefore) {
      this.cacheInvalidatedFor.set(slot.id, emailBefore);
      this.options.installer.clearQuotaCache(slot.id);
    } else if (!switchedBefore) {
      // 换号未确认前又换回了原账号：作废标记失效，以后再换到同一个号仍要重新作废。
      this.cacheInvalidatedFor.delete(slot.id);
    }

    // 优先使用单次额度探测直接判定鉴权与额度，合并原先 probeAuthStatus + quota 的双重冷启动。
    if (typeof this.options.installer.getQuotaStatusForEnv === "function") {
      try {
        const outcome = await this.options.installer.getQuotaStatusForEnv(
          slot.id,
          envForQuotaProbe,
          forceQuotaRefresh || switchedBefore,
          trigger,
        );
        // 删除或登出期间旧探测可能迟到，不能恢复已失效的登录状态。
        if (invalidated()) return;
        // 探测期间换了号：结果（含旧账号的 auth_required）不属于当前身份，整体丢弃。
        // 不在这里清安装器缓存：那会连带清掉新账号正在进行的请求与失败退避；
        // 旧结果若已进缓存，下次探测前的换号检查会作废它。
        const emailAfter = readAntigravityIdentityEmail(envForQuotaProbe.HOME);
        if (emailAfter !== emailBefore) return;
        if (outcome.status === "auth_required") {
          const authNowMs = this.now();
          slot.hasCredentials = false;
          slot.tierName = undefined;
          slot.quota = undefined;
          slot.quotaCheckedAt = outcome.checkedAt;
          slot.updatedAt = new Date(authNowMs).toISOString();
          this.slotAuthCache.set(slot.id, { loggedIn: false, checkedAt: authNowMs });
          this.slotQuotaCache.set(slot.id, {
            checkedAt: outcome.checkedAt,
            checkedAtMs: authNowMs,
          });
          if (slot.id === this.activeAccountId) {
            const version = this.statusCache?.value.version ?? this.lastLoggedInSnapshot?.version;
            this.lastLoggedInSnapshot = undefined;
            this.statusCache = {
              expiresAt: authNowMs + (this.options.statusCacheTtlMs ?? STATUS_CACHE_TTL_MS),
              value: {
                installed: true,
                loggedIn: false,
                ...(version ? { version } : {}),
              },
            };
          }
          return;
        }
        if (outcome.status === "probe_error") {
          // 单次超时/临时探测失败：绝不覆写既有 hasCredentials / tierName 与上次有效额度快照。
          return;
        }
        const nowQuotaMs = this.now();
        const checkedAt = outcome.snapshot?.fetchedAt ?? outcome.checkedAt ?? new Date(nowQuotaMs).toISOString();
        const identity = this.syncSlotIdentity(slot, emailAfter);
        // 刚换号（或首次记录）时运行时与鉴权缓存里的档位可能属于旧账号，只用补探得到的新档位。
        const nextTier = identity === "unchanged"
          ? this.options.runtimeClient.getCachedAccountTier?.(slot.id)?.name
            ?? this.slotAuthCache.get(slot.id)?.tierName
            ?? slot.tierName
          : slot.tierName;
        slot.hasCredentials = true;
        if (nextTier) slot.tierName = nextTier;
        if (outcome.snapshot) slot.quota = outcome.snapshot;
        slot.quotaCheckedAt = checkedAt;
        slot.updatedAt = new Date(nowQuotaMs).toISOString();
        this.slotAuthCache.set(slot.id, {
          loggedIn: true,
          ...(nextTier ? { tierName: nextTier } : {}),
          checkedAt: nowQuotaMs,
        });
        this.slotQuotaCache.set(slot.id, {
          ...(outcome.snapshot ? { snapshot: outcome.snapshot } : {}),
          checkedAt,
          checkedAtMs: nowQuotaMs,
        });
        if (outcome.snapshot) {
          this.options.failoverCoordinator?.reconcileAntigravityQuotaCooldown({
            providerConfigId: "antigravity",
            accountId: slot.id,
            quota: outcome.snapshot,
            nowMs: nowQuotaMs,
          });
        }
        if (slot.id === this.activeAccountId && (nextTier || this.statusCache)) {
          const version = this.statusCache?.value.version ?? this.lastLoggedInSnapshot?.version;
          this.lastLoggedInSnapshot = {
            ...(version ? { version } : {}),
            ...(nextTier ? { tierName: nextTier } : {}),
          };
          this.statusCache = {
            expiresAt: nowQuotaMs + (this.options.statusCacheTtlMs ?? STATUS_CACHE_TTL_MS),
            value: {
              installed: true,
              loggedIn: true,
              ...(version ? { version } : {}),
              ...(nextTier ? { tierName: nextTier } : {}),
            },
          };
        }
        if (identity !== "unchanged" && emailAfter) void this.refreshSlotTier(slot, emailAfter);
      } catch {
        // 单槽位额度探测异常隔离，不覆写既有 hasCredentials / tierName / slotQuotaCache。
      }
      return;
    }

    // 兼容仅实现 getQuotaForEnv 的旧版安装器桩对象。
    const { authResult } = await this.probeSlotAuthOnly(slot);
    if (authResult && !authResult.loggedIn) {
      const authNowMs = this.now();
      slot.quota = undefined;
      slot.quotaCheckedAt = new Date(authNowMs).toISOString();
      this.options.installer.clearQuotaCache(slot.id);
      this.slotQuotaCache.set(slot.id, {
        checkedAt: slot.quotaCheckedAt,
        checkedAtMs: authNowMs,
      });
      return;
    }

    if (typeof this.options.installer.getQuotaForEnv === "function") {
      try {
        const quota = await this.options.installer.getQuotaForEnv(slot.id, envForQuotaProbe, forceQuotaRefresh, trigger);
        if (invalidated()) return;
        const nowQuotaMs = this.now();
        const checkedAt = quota?.fetchedAt ?? new Date(nowQuotaMs).toISOString();
        if (quota) slot.quota = quota;
        slot.quotaCheckedAt = checkedAt;
        this.slotQuotaCache.set(slot.id, {
          ...(quota ? { snapshot: quota } : {}),
          checkedAt,
          checkedAtMs: nowQuotaMs,
        });
        if (quota) {
          this.options.failoverCoordinator?.reconcileAntigravityQuotaCooldown({
            providerConfigId: "antigravity",
            accountId: slot.id,
            quota,
            nowMs: nowQuotaMs,
          });
        }
        if (!authResult && quota) {
          slot.hasCredentials = true;
          this.slotAuthCache.set(slot.id, {
            loggedIn: true,
            ...(slot.tierName ? { tierName: slot.tierName } : {}),
            checkedAt: nowQuotaMs,
          });
        }
      } catch {
        // 单槽位额度探测异常隔离，不覆写既有 hasCredentials / tierName / slotQuotaCache。
      }
    }
  }

  private async readAuthSnapshot(
    forceRefresh: boolean,
  ): Promise<{ installed: boolean; loggedIn: boolean; version?: string; tierName?: string }> {
    const now = this.now();
    if (!forceRefresh && this.statusCache && this.statusCache.expiresAt > now) {
      return this.statusCache.value;
    }
    if (this.statusInFlight) {
      return this.statusInFlight;
    }
    const task = (async () => {
      const runtimeStatus = await this.options.installer.getStatus(false);
      if (!runtimeStatus.installed) {
        const value = { installed: false, loggedIn: false };
        this.lastLoggedInSnapshot = undefined;
        this.statusCache = { expiresAt: this.now() + (this.options.statusCacheTtlMs ?? STATUS_CACHE_TTL_MS), value };
        return value;
      }
      try {
        const auth = await this.options.runtimeClient.probeAuthStatus(undefined, this.activeAccountId);
        const version = auth.version ?? runtimeStatus.version;
        const value = {
          installed: true,
          loggedIn: auth.loggedIn,
          ...(version ? { version } : {}),
          ...(auth.tierName ? { tierName: auth.tierName } : {}),
        };
        this.lastLoggedInSnapshot = auth.loggedIn
          ? { ...(version ? { version } : {}), ...(auth.tierName ? { tierName: auth.tierName } : {}) }
          : undefined;
        this.statusCache = { expiresAt: this.now() + (this.options.statusCacheTtlMs ?? STATUS_CACHE_TTL_MS), value };
        return value;
      } catch (error) {
        if (isExplicitAuthError(error)) {
          const value = {
            installed: true,
            loggedIn: false,
            ...(runtimeStatus.version ? { version: runtimeStatus.version } : {}),
          };
          this.lastLoggedInSnapshot = undefined;
          this.statusCache = { expiresAt: this.now() + (this.options.statusCacheTtlMs ?? STATUS_CACHE_TTL_MS), value };
          return value;
        }
        const activeSlot = this.findSlot(this.activeAccountId);
        const isBusy = isBusyProbeError(error);
        if (isBusy || activeSlot?.hasCredentials || this.lastLoggedInSnapshot || this.statusCache?.value.loggedIn) {
          const cachedTier = this.options.runtimeClient.getCachedAccountTier?.(this.activeAccountId)?.name;
          if (this.lastLoggedInSnapshot || cachedTier || activeSlot?.hasCredentials) {
            const version = this.lastLoggedInSnapshot?.version ?? runtimeStatus.version;
            const tierName = cachedTier ?? this.lastLoggedInSnapshot?.tierName ?? activeSlot?.tierName;
            return {
              installed: true,
              loggedIn: true,
              ...(version ? { version } : {}),
              ...(tierName ? { tierName } : {}),
            };
          }
          if (this.statusCache?.value.installed) {
            return this.statusCache.value;
          }
        }
        throw error;
      }
    })();
    this.statusInFlight = task;
    try {
      return await task;
    } finally {
      if (this.statusInFlight === task) {
        this.statusInFlight = undefined;
      }
    }
  }

  private buildStatusPayload(input: {
    installed: boolean;
    activeLoggedIn: boolean;
    version?: string;
    tierName?: string;
    activeSlot: AntigravityAccountSlotMeta;
    pending?: AntigravityPendingLogin;
  }): AntigravityAccountStatus {
    const accounts = this.buildAccountSummaries(
      input.installed ? input.activeLoggedIn : false,
      input.tierName,
    );
    const activeSummary = accounts.find((item) => item.isActive);
    const anyRefreshing = accounts.some((item) => item.refreshing === true);
    const hasAnyQuotaMetadata = accounts.some((item) => Boolean(item.quotaCheckedAt) || item.stale !== undefined);
    const anyStale = accounts.some((item) => item.loggedIn !== false && item.stale === true);
    const checkedAt = activeSummary?.quotaCheckedAt
      ?? accounts.find((item) => Boolean(item.quotaCheckedAt))?.quotaCheckedAt;
    return {
      installed: input.installed,
      loggedIn: input.activeLoggedIn,
      ...(input.version ? { version: input.version } : {}),
      ...(input.tierName ? { tierName: input.tierName } : {}),
      ...(input.activeLoggedIn && input.activeSlot.label ? { accountLabel: input.activeSlot.label } : {}),
      activeAccountId: this.activeAccountId,
      autoFailoverEnabled: (() => {
        const loggedInCount = accounts.filter((item) => item.loggedIn === true).length;
        return this.options.failoverCoordinator
          ? this.options.failoverCoordinator.resolveAutoFailoverEnabled(
              buildFailoverPolicyKey("antigravity"),
              loggedInCount,
            )
          : loggedInCount >= 2;
      })(),
      ...(checkedAt ? { checkedAt } : {}),
      ...(hasAnyQuotaMetadata ? { stale: anyStale } : {}),
      ...(anyRefreshing ? { refreshing: true } : {}),
      accounts,
      ...(input.pending ? { pendingLogin: input.pending } : {}),
    };
  }

  /** 零阻塞读取指定槽位已缓存的额度快照，供切号/限流解析器使用。 */
  getCachedQuotaForAccount(accountId: string): AntigravityQuotaSnapshot | undefined {
    const id = accountId.trim() || DEFAULT_ACCOUNT_ID;
    return this.resolveSlotQuotaEntry(id)?.snapshot;
  }

  /** 零阻塞构建 AGY 切号候选列表（严禁在热路径同步调用 `agy -p /quota`）。 */
  getFailoverCandidates(scopeKey = "*"): FailoverAccountCandidate[] {
    const normalizedScope = scopeKey.trim().toLowerCase() || "*";
    return this.accounts.map((slot) => {
      const authEntry = this.slotAuthCache.get(slot.id);
      const loggedIn = authEntry?.loggedIn ?? slot.hasCredentials;
      const quota = this.resolveSlotQuotaEntry(slot.id)?.snapshot;
      let cachedRemainingPercent: number | undefined;
      if (quota?.groups?.length) {
        let minRemaining: number | undefined;
        for (const group of quota.groups) {
          if (normalizedScope !== "*" && !group.name.toLowerCase().includes(normalizedScope)) {
            continue;
          }
          for (const bucket of group.buckets) {
            if (typeof bucket.remainingPercent !== "number" || !Number.isFinite(bucket.remainingPercent)) continue;
            if (bucket.resetTime && Date.parse(bucket.resetTime) <= this.now()) continue;
            if (minRemaining === undefined || bucket.remainingPercent < minRemaining) {
              minRemaining = bucket.remainingPercent;
            }
          }
        }
        cachedRemainingPercent = minRemaining;
      }
      return {
        id: slot.id,
        ...(slot.label ? { label: slot.label } : {}),
        hasCredentials: slot.hasCredentials,
        loggedIn,
        ...(slot.lastUsedAt ? { lastUsedAt: slot.lastUsedAt } : {}),
        ...(cachedRemainingPercent !== undefined ? { cachedRemainingPercent } : {}),
      };
    });
  }

  /** 供自动切号协调器调用的快切通道：同步更新激活槽位并异步后台刷新旧受限号额度。 */
  switchAccountForFailover(targetAccountId: string, failedAccountId?: string): void {
    const target = this.findSlot(normalizeAccountId(targetAccountId));
    if (!target) {
      throw new Error("antigravity_account_not_found");
    }
    const changed = this.activeAccountId !== target.id;
    this.activeAccountId = target.id;
    const nowIso = new Date(this.now()).toISOString();
    target.lastUsedAt = nowIso;
    target.updatedAt = nowIso;
    this.persistMetadata();
    // 自动选择只保证当前模型可用，保留其他模型组的冷却。
    if (changed) {
      this.statusCache = undefined;
      this.lastLoggedInSnapshot = undefined;
      this.options.onAuthChanged?.("switch", !failedAccountId);
    }
    if (failedAccountId && failedAccountId !== target.id && !this.stopped) {
      void this.refreshQuotas(failedAccountId, "auto").catch(() => undefined);
    }
  }

  async setAutoFailoverEnabled(enabled: boolean): Promise<AntigravityAccountStatus> {
    if (this.stopped) throw new Error("antigravity_account_closed");
    this.options.failoverCoordinator?.setAutoFailoverEnabled(
      buildFailoverPolicyKey("antigravity"),
      enabled,
    );
    return this.getStatus(false);
  }

  async clearAccountCooldown(accountId: string, scopeKey?: string): Promise<AntigravityAccountStatus> {
    if (this.stopped) throw new Error("antigravity_account_closed");
    const targetId = normalizeAccountId(accountId);
    if (!this.findSlot(targetId)) {
      throw new Error("antigravity_account_not_found");
    }
    this.options.failoverCoordinator?.clearCooldown("antigravity", "antigravity", targetId, scopeKey);
    return this.getStatus(false);
  }

  private buildAccountSummaries(activeLoggedIn: boolean, activeTierName?: string): AntigravityAccountSummary[] {
    const nowMs = this.now();
    const freshTtlMs = this.effectiveQuotaFreshTtlMs();
    return this.accounts.map((slot) => {
      const isActive = slot.id === this.activeAccountId;
      const authEntry = this.slotAuthCache.get(slot.id);
      const cachedQuota = this.resolveSlotQuotaEntry(slot.id);
      const loggedIn = isActive
        ? activeLoggedIn
        : (authEntry?.loggedIn ?? slot.hasCredentials);
      const tierName = isActive
        ? (activeLoggedIn ? activeTierName : undefined)
        : (authEntry?.tierName ?? slot.tierName);
      const refreshing = this.refreshingSlotIds.has(slot.id);
      const hasQuotaState = Boolean(cachedQuota?.checkedAt) || refreshing;
      const stale = hasQuotaState && loggedIn !== false
        ? (cachedQuota?.checkedAtMs === undefined || (nowMs - cachedQuota.checkedAtMs) >= freshTtlMs)
        : undefined;
      const cooldowns = this.options.failoverCoordinator?.getAccountCooldowns(
        "antigravity",
        "antigravity",
        slot.id,
      ) ?? [];
      const primaryCooldown = cooldowns.find((item) => item.scopeKey === "*") ?? cooldowns[0];
      return {
        id: slot.id,
        ...(slot.label ? { label: slot.label } : {}),
        ...(tierName ? { tierName } : {}),
        isDefault: Boolean(slot.isDefault),
        isActive,
        hasCredentials: slot.hasCredentials,
        ...(loggedIn !== undefined ? { loggedIn } : {}),
        ...(cachedQuota?.snapshot ? { quota: cachedQuota.snapshot } : {}),
        ...(cachedQuota?.checkedAt ? { quotaCheckedAt: cachedQuota.checkedAt } : {}),
        ...(stale !== undefined ? { stale } : {}),
        ...(refreshing ? { refreshing: true } : {}),
        ...(slot.lastUsedAt ? { lastUsedAt: slot.lastUsedAt } : {}),
        ...(primaryCooldown ? { cooldown: primaryCooldown } : {}),
        ...(cooldowns.length > 0 ? { cooldowns } : {}),
      };
    });
  }

  private loadMetadataFromDisk(): void {
    const nowIso = new Date(this.now()).toISOString();
    const fallbackDefault: AntigravityAccountSlotMeta = {
      id: DEFAULT_ACCOUNT_ID,
      isDefault: true,
      hasCredentials: false,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const filePath = this.options.metadataFilePath;
    if (!filePath) {
      this.accounts = [fallbackDefault];
      this.activeAccountId = DEFAULT_ACCOUNT_ID;
      return;
    }

    try {
      const raw = fs.readFileSync(filePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<AntigravityAccountMetadataV2> & {
        accountLabel?: unknown;
        updatedAt?: unknown;
      };

      if (parsed && parsed.version === 2 && Array.isArray(parsed.accounts)) {
        const seen = new Set<string>();
        const loaded: AntigravityAccountSlotMeta[] = [];
        for (const item of parsed.accounts) {
          if (!item || typeof item !== "object") continue;
          const id = typeof item.id === "string" ? item.id.trim() : "";
          if (!id || !ACCOUNT_ID_PATTERN.test(id) || seen.has(id)) continue;
          seen.add(id);
          const safeLabel = typeof item.label === "string"
            ? safeNormalizeAccountLabel(item.label)
            : undefined;
          const safeTier = typeof item.tierName === "string" && item.tierName.trim()
            ? item.tierName.trim().slice(0, 80)
            : undefined;
          const persistedQuota = sanitizePersistedQuota(item.quota);
          const persistedCheckedAt = typeof item.quotaCheckedAt === "string" && Number.isFinite(Date.parse(item.quotaCheckedAt))
            ? item.quotaCheckedAt
            : persistedQuota?.fetchedAt;
          const slotMeta: AntigravityAccountSlotMeta = {
            id,
            ...(safeLabel ? { label: safeLabel } : {}),
            ...(safeTier ? { tierName: safeTier } : {}),
            isDefault: id === DEFAULT_ACCOUNT_ID,
            hasCredentials: Boolean(item.hasCredentials),
            ...(id === DEFAULT_ACCOUNT_ID && item.isolatedRuntimeDir === true
              ? { isolatedRuntimeDir: true }
              : {}),
            ...(typeof item.identityEmail === "string" && /^[^\s@]{1,128}@[^\s@]{1,128}$/.test(item.identityEmail)
              ? { identityEmail: item.identityEmail }
              : {}),
            ...(persistedQuota ? { quota: persistedQuota } : {}),
            ...(persistedCheckedAt ? { quotaCheckedAt: persistedCheckedAt } : {}),
            createdAt: typeof item.createdAt === "string" && item.createdAt ? item.createdAt : nowIso,
            ...(typeof item.lastUsedAt === "string" && item.lastUsedAt ? { lastUsedAt: item.lastUsedAt } : {}),
            updatedAt: typeof item.updatedAt === "string" && item.updatedAt ? item.updatedAt : nowIso,
          };
          loaded.push(slotMeta);
          if (persistedCheckedAt) {
            const ms = Date.parse(persistedCheckedAt);
            if (Number.isFinite(ms)) {
              this.slotQuotaCache.set(id, {
                ...(persistedQuota ? { snapshot: persistedQuota } : {}),
                checkedAt: persistedCheckedAt,
                checkedAtMs: ms,
              });
            }
          }
          if (loaded.length >= MAX_ACCOUNT_SLOTS) break;
        }
        if (!seen.has(DEFAULT_ACCOUNT_ID)) {
          loaded.unshift(fallbackDefault);
          if (loaded.length > MAX_ACCOUNT_SLOTS) loaded.length = MAX_ACCOUNT_SLOTS;
        }
        this.accounts = loaded;
        const requestedActive = typeof parsed.activeAccountId === "string" ? parsed.activeAccountId.trim() : "";
        this.activeAccountId = this.findSlot(requestedActive) ? requestedActive : DEFAULT_ACCOUNT_ID;
        return;
      }

      // v1 元数据（仅含 { accountLabel }）自动迁移为 v2 的 default 槽位。
      const legacyLabel = typeof parsed?.accountLabel === "string"
        ? safeNormalizeAccountLabel(parsed.accountLabel)
        : undefined;
      const legacyUpdatedAt = typeof parsed?.updatedAt === "string" && parsed.updatedAt
        ? parsed.updatedAt
        : nowIso;
      this.accounts = [{
        ...fallbackDefault,
        ...(legacyLabel ? { label: legacyLabel } : {}),
        updatedAt: legacyUpdatedAt,
      }];
      this.activeAccountId = DEFAULT_ACCOUNT_ID;
      this.persistMetadata();
    } catch {
      this.accounts = [fallbackDefault];
      this.activeAccountId = DEFAULT_ACCOUNT_ID;
    }
  }

  private persistMetadata(): void {
    const filePath = this.options.metadataFilePath;
    if (!filePath) return;
    const payload: AntigravityAccountMetadataV2 = {
      version: 2,
      activeAccountId: this.activeAccountId,
      accounts: this.accounts,
      updatedAt: new Date(this.now()).toISOString(),
    };
    const tempPath = `${filePath}.tmp-${process.pid}-${randomUUID().slice(0, 8)}`;
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(tempPath, `${JSON.stringify(payload, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
      fs.renameSync(tempPath, filePath);
    } catch {
      try { fs.rmSync(tempPath, { force: true }); } catch { /* ignore */ }
    }
  }

  private ensureDefaultSlot(): AntigravityAccountSlotMeta {
    let slot = this.findSlot(this.activeAccountId) ?? this.findSlot(DEFAULT_ACCOUNT_ID);
    if (!slot) {
      const nowIso = new Date(this.now()).toISOString();
      slot = {
        id: DEFAULT_ACCOUNT_ID,
        isDefault: true,
        hasCredentials: false,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      this.accounts.unshift(slot);
      this.activeAccountId = DEFAULT_ACCOUNT_ID;
    }
    return slot;
  }

  private findSlot(accountId: string): AntigravityAccountSlotMeta | undefined {
    return this.accounts.find((item) => item.id === accountId);
  }

  private allocateAccountId(): string {
    for (let attempt = 0; attempt < 16; attempt++) {
      const candidate = `acct-${randomUUID().slice(0, 8)}`;
      if (!this.findSlot(candidate)) return candidate;
    }
    return `acct-${randomUUID().replace(/-/g, "").slice(0, 12)}`;
  }

  private resolveProfilesRoot(createIfMissing: boolean): string | undefined {
    if (this.options.profilesDir) {
      return path.resolve(this.options.profilesDir);
    }
    if (this.options.metadataFilePath) {
      return path.join(path.dirname(path.resolve(this.options.metadataFilePath)), "antigravity-profiles");
    }
    if (!this.autoProfilesDir && createIfMissing) {
      this.autoProfilesDir = fs.mkdtempSync(path.join(os.tmpdir(), "rcodex-agy-profiles-"));
    }
    return this.autoProfilesDir;
  }

  private resolveProfileDir(accountId: string, createRootIfMissing: boolean): string | undefined {
    if (accountId === DEFAULT_ACCOUNT_ID || !ACCOUNT_ID_PATTERN.test(accountId)) return undefined;
    const root = this.resolveProfilesRoot(createRootIfMissing);
    if (!root) return undefined;
    const resolvedRoot = path.resolve(root);
    const candidate = path.resolve(resolvedRoot, accountId);
    if (!candidate.startsWith(`${resolvedRoot}${path.sep}`)) {
      throw new Error("antigravity_account_id_invalid");
    }
    return candidate;
  }

  private readonly slotInitializedListeners = new Set<(accountId: string, profileDir: string) => void>();

  setOnSlotInitialized(listener: (accountId: string, profileDir: string) => void): () => void {
    this.slotInitializedListeners.add(listener);
    return () => {
      this.slotInitializedListeners.delete(listener);
    };
  }

  private ensureProfileDir(accountId: string): string {
    const profileRoot = this.resolveProfileDir(accountId, true);
    if (!profileRoot) {
      throw new Error("antigravity_account_id_invalid");
    }
    const isNewProfile = !fs.existsSync(profileRoot);
    const subdirs = [
      profileRoot,
      path.join(profileRoot, "run"),
      path.join(profileRoot, ".config"),
      path.join(profileRoot, ".local", "share"),
      path.join(profileRoot, ".cache"),
      path.join(profileRoot, ".local", "state"),
      ...(process.platform === "win32"
        ? [path.join(profileRoot, "AppData", "Roaming"), path.join(profileRoot, "AppData", "Local")]
        : []),
    ];
    for (const dir of subdirs) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    }
    if (process.platform !== "win32") {
      for (const dir of [profileRoot, path.join(profileRoot, "run")]) {
        try {
          fs.chmodSync(dir, 0o700);
        } catch {
          // 忽略受限文件系统 chmod 差异。
        }
      }
    }
    if (isNewProfile) {
      try {
        this.options.onSlotInitialized?.(accountId, profileRoot);
      } catch {
        // 回调异常不阻断槽位目录初始化
      }
      for (const listener of this.slotInitializedListeners) {
        try {
          listener(accountId, profileRoot);
        } catch {
          // 回调异常不阻断槽位目录初始化
        }
      }
    }
    return profileRoot;
  }

  private removeProfileDir(accountId: string): void {
    const profileRoot = this.resolveProfileDir(accountId, false);
    cleanupDirectory(profileRoot);
  }

  /**
   * 比对槽位当前登录的邮箱与上次记录的是否一致。返回 unchanged 时无需补探档位；
   * retry 表示身份未变但档位仍缺（上次补探失败），本进程内每个槽位只重试一次。
   */
  private syncSlotIdentity(slot: AntigravityAccountSlotMeta, email: string | undefined): "unchanged" | "first" | "switched" | "retry" {
    if (!email) return "unchanged";
    if (email === slot.identityEmail) {
      return !slot.tierName && !this.tierProbeAttempted.has(slot.id) ? "retry" : "unchanged";
    }
    const previous = slot.identityEmail;
    slot.identityEmail = email;
    slot.tierName = undefined;
    const cachedAuth = this.slotAuthCache.get(slot.id);
    if (cachedAuth?.tierName) {
      const { tierName: _stale, ...rest } = cachedAuth;
      this.slotAuthCache.set(slot.id, rest);
    }
    this.cacheInvalidatedFor.delete(slot.id);
    if (previous === undefined) return "first";
    // 确认换了人：旧账号的冷却、档位缓存与空闲进程都不属于新账号。首次记录时无从判断，只纠正档位。
    this.options.failoverCoordinator?.forgetAccount("antigravity", "antigravity", slot.id);
    this.options.runtimeClient.resetAuthState(slot.id);
    return "switched";
  }

  /**
   * 额度探测不返回档位，身份变化后单独探测一次。结果只在槽位仍是同一身份且仍已登录时写入：
   * 期间发生的登出或经 rCodex 重新登录都会清掉 identityEmail，迟到的结果随之作废。
   */
  private async refreshSlotTier(slot: AntigravityAccountSlotMeta, email: string): Promise<void> {
    this.tierProbeAttempted.add(slot.id);
    let auth: { loggedIn: boolean; tierName?: string };
    try {
      // 只传环境、不传 accountId：按临时隔离探针运行，不写运行时的档位缓存。探测期间若又换号，
      // 迟到的旧结果既不会污染运行时缓存，也会被下面的身份检查挡住。
      auth = await this.options.runtimeClient.probeAuthStatus(this.getEnvOverrides(slot.id));
    } catch {
      // 临时失败：本进程内不再重试，避免每次刷新都拉起进程；档位会在该槽位下次真正开会话时由运行时补上。
      return;
    }
    if (this.stopped || this.findSlot(slot.id) !== slot || !slot.hasCredentials || slot.identityEmail !== email) return;
    if (!auth.loggedIn || !auth.tierName) return;
    slot.tierName = auth.tierName;
    slot.updatedAt = new Date(this.now()).toISOString();
    const cachedAuth = this.slotAuthCache.get(slot.id);
    if (cachedAuth) this.slotAuthCache.set(slot.id, { ...cachedAuth, tierName: auth.tierName });
    if (slot.id === this.activeAccountId) {
      // 同时填好激活槽位的状态缓存，紧随其后的 getStatus 不必再为同一结论拉起一次鉴权进程。
      const version = this.statusCache?.value.version ?? this.lastLoggedInSnapshot?.version;
      this.lastLoggedInSnapshot = { ...(version ? { version } : {}), tierName: auth.tierName };
      this.statusCache = {
        expiresAt: this.now() + (this.options.statusCacheTtlMs ?? STATUS_CACHE_TTL_MS),
        value: { installed: true, loggedIn: true, ...(version ? { version } : {}), tierName: auth.tierName },
      };
    }
    this.persistMetadata();
  }

  private buildProfileEnvOverrides(accountId: string): NodeJS.ProcessEnv | undefined {
    if (accountId === DEFAULT_ACCOUNT_ID) return undefined;
    const profileRoot = this.ensureProfileDir(accountId);
    return buildIsolatedSlotEnv(profileRoot);
  }

  private buildDefaultSlotEnvOverrides(isolatedRuntimeDir: boolean, defaultRunDir?: string): NodeJS.ProcessEnv {
    return buildDefaultSlotEnv({
      baseEnv: this.options.env ?? process.env,
      explicitEnvProvided: this.options.env !== undefined,
      profilesDir: this.resolveProfilesRoot(false),
      isolatedRuntimeDir,
      defaultRunDir,
      systemHomeOverride: this.options.systemHomeOverride,
    });
  }

  private ensureDefaultRunDir(): string | undefined {
    const root = this.resolveProfilesRoot(true);
    if (!root) return undefined;
    const resolvedRoot = path.resolve(root);
    const defaultRunDir = path.resolve(resolvedRoot, DEFAULT_ACCOUNT_ID, "run");
    if (!defaultRunDir.startsWith(`${resolvedRoot}${path.sep}`)) {
      throw new Error("antigravity_account_id_invalid");
    }
    fs.mkdirSync(defaultRunDir, { recursive: true, mode: 0o700 });
    if (process.platform !== "win32") {
      try {
        fs.chmodSync(path.dirname(defaultRunDir), 0o700);
        fs.chmodSync(defaultRunDir, 0o700);
      } catch {
        // 忽略受限文件系统 chmod 差异。
      }
    }
    return defaultRunDir;
  }

  private getEnvOverrides(accountId: string): NodeJS.ProcessEnv {
    if (accountId === DEFAULT_ACCOUNT_ID) {
      const slot = this.findSlot(DEFAULT_ACCOUNT_ID);
      const isolated = slot?.isolatedRuntimeDir === true;
      const defaultRunDir = isolated ? this.ensureDefaultRunDir() : undefined;
      return this.buildDefaultSlotEnvOverrides(isolated, defaultRunDir);
    }
    return this.buildProfileEnvOverrides(accountId) ?? this.buildDefaultSlotEnvOverrides(false);
  }

  private resolveExecutable(installedExecutable?: string): string {
    const env = this.options.env ?? process.env;
    return this.options.command
      ?? (env.RCODEX_ANTIGRAVITY_COMMAND?.trim() || installedExecutable || "agy");
  }

  private buildLoginEnv(envOverrides?: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
    const source = this.options.env ?? process.env;
    const filtered: NodeJS.ProcessEnv = {};
    for (const [key, value] of Object.entries(source)) {
      if (value !== undefined && LOGIN_ENV_KEYS.has(key.toUpperCase())) {
        filtered[key] = value;
      }
    }
    applyEnvOverridesCaseInsensitive(filtered, envOverrides, LOGIN_ENV_KEYS);
    // 强制终端授权流，防止在带桌面环境的宿主机上意外拉起本地浏览器弹窗。
    filtered.BROWSER = "false";
    filtered.NO_BROWSER = "1";
    return applyGatewayProxyEnv(filtered);
  }

  private currentPendingLogin(): AntigravityPendingLogin | undefined {
    const session = this.activeLogin;
    if (!session || session.submitting || session.expiresAtMs <= this.now()) return undefined;
    return {
      loginId: session.loginId,
      verificationUrl: session.verificationUrl,
      expiresAt: session.expiresAt,
      mode: session.mode,
      accountId: session.targetAccountId,
    };
  }

  private expireStaleLogin(): void {
    const session = this.activeLogin;
    if (session && !session.submitting && session.expiresAtMs <= this.now()) {
      this.disposeActiveLogin();
    }
  }

  private disposeActiveLogin(): void {
    const session = this.activeLogin;
    if (!session) return;
    this.activeLogin = undefined;
    clearTimeout(session.timer);
    terminateChildProcess(session.child);
    if (session.mode === "new" && !session.committed) {
      cleanupDirectory(session.stagingDir);
    }
  }

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }
}

function cleanupDirectory(dirPath: string | undefined): void {
  if (!dirPath) return;
  try {
    fs.rmSync(dirPath, { recursive: true, force: true });
  } catch {
    // 忽略目录清理失败。
  }
}

function normalizeAccountId(raw: string): string {
  const cleaned = raw.trim();
  if (!cleaned || !ACCOUNT_ID_PATTERN.test(cleaned)) {
    throw new Error("antigravity_account_id_invalid");
  }
  return cleaned;
}

function normalizeAccountLabel(raw: string): string | undefined {
  const cleaned = raw.trim();
  if (!cleaned) return undefined;
  if (/[\r\n]/.test(cleaned) || cleaned.length > MAX_ACCOUNT_LABEL_LENGTH) {
    throw new Error("antigravity_account_label_invalid");
  }
  return cleaned;
}

function safeNormalizeAccountLabel(raw: string): string | undefined {
  try {
    return normalizeAccountLabel(raw);
  } catch {
    return undefined;
  }
}

function sanitizePersistedQuota(raw: unknown): AntigravityQuotaSnapshot | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const candidate = raw as { groups?: unknown; fetchedAt?: unknown };
  const fetchedAt = typeof candidate.fetchedAt === "string" && Number.isFinite(Date.parse(candidate.fetchedAt))
    ? candidate.fetchedAt
    : undefined;
  if (!fetchedAt || !Array.isArray(candidate.groups)) return undefined;

  const groups: AntigravityQuotaSnapshot["groups"] = [];
  for (const rawGroup of candidate.groups.slice(0, 16)) {
    if (!rawGroup || typeof rawGroup !== "object") continue;
    const g = rawGroup as { name?: unknown; description?: unknown; buckets?: unknown };
    const groupName = typeof g.name === "string" ? g.name.trim() : "";
    if (!groupName || !Array.isArray(g.buckets)) continue;
    const buckets: AntigravityQuotaSnapshot["groups"][number]["buckets"] = [];
    for (const rawBucket of g.buckets.slice(0, 16)) {
      if (!rawBucket || typeof rawBucket !== "object") continue;
      const b = rawBucket as Record<string, unknown>;
      const remainingPercent = typeof b.remainingPercent === "number" && Number.isFinite(b.remainingPercent)
        ? Math.max(0, Math.min(100, Math.round(b.remainingPercent)))
        : undefined;
      if (remainingPercent === undefined) continue;
      const usedPercent = typeof b.usedPercent === "number" && Number.isFinite(b.usedPercent)
        ? Math.max(0, Math.min(100, Math.round(b.usedPercent)))
        : 100 - remainingPercent;
      const id = typeof b.id === "string" && b.id.trim() ? b.id.trim() : `${groupName}-${buckets.length}`;
      const name = typeof b.name === "string" && b.name.trim() ? b.name.trim() : "Quota";
      const window = typeof b.window === "string" ? b.window.trim() : "";
      const resetTime = typeof b.resetTime === "string" && b.resetTime.trim() ? b.resetTime.trim() : undefined;
      const description = typeof b.description === "string" && b.description.trim() ? b.description.trim() : undefined;
      buckets.push({
        id,
        name,
        window,
        remainingPercent,
        usedPercent,
        ...(resetTime ? { resetTime } : {}),
        ...(description ? { description } : {}),
      });
    }
    if (buckets.length > 0) {
      const description = typeof g.description === "string" && g.description.trim() ? g.description.trim() : undefined;
      groups.push({ name: groupName, ...(description ? { description } : {}), buckets });
    }
  }
  return groups.length > 0 ? { groups, fetchedAt } : undefined;
}

/** 新版 CLI 写 -unified，经 rCodex 登录的槽位仍是旧文件名；两者都带 id_token_email，新版优先。 */
const ANTIGRAVITY_LOGIN_FILES = ["antigravity-oauth-token-unified", "antigravity-oauth-token"];

/** agy 登录文件里的账号邮箱；读不到或格式不对时返回 undefined（身份未知，不触发任何清理）。 */
function readAntigravityIdentityEmail(home: string | undefined): string | undefined {
  if (!home?.trim()) return undefined;
  for (const name of ANTIGRAVITY_LOGIN_FILES) {
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(path.join(home, ".gemini", "antigravity-cli", name), "utf8"));
      const email = parsed && typeof parsed === "object" ? (parsed as { id_token_email?: unknown }).id_token_email : undefined;
      if (typeof email === "string" && /^[^\s@]{1,128}@[^\s@]{1,128}$/.test(email)) return email;
    } catch {
      // 该文件不存在或正在被 CLI 改写：试下一个文件名；都读不到则身份未知，下次探测再比对。
    }
  }
  return undefined;
}
