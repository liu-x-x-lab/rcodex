/**
 * Claude Code 账号登录服务。
 *
 * 只驱动未经修改的官方 CLI：`claude auth login / status / logout`。
 * OAuth 交换、令牌保存与续期全部由 CLI 完成，Gateway 不读取、不保存也不记录令牌；
 * 用户粘贴的授权码只转交给 CLI 的标准输入。
 */
import { execFile, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { buildClaudeCodeProcessEnv } from "./claude-code-config-service.js";
import type { ClaudeCodeRuntimeConfig } from "./claude-code-config.js";
import { discoverLocalCli } from "./cli-discovery.js";
import { spawnPlatformCommand } from "./platform-command.js";

const LOGIN_TTL_MS = 10 * 60_000;
const LOGIN_URL_TIMEOUT_MS = 30_000;
const SUBMIT_TIMEOUT_MS = 60_000;
const COMMAND_TIMEOUT_MS = 20_000;
// 每次查询都要启动一个 CLI 进程，登录期间前端又会轮询，用短缓存避免进程堆积。
const STATUS_CACHE_MS = 30_000;
const MAX_OUTPUT_LENGTH = 64 * 1024;
const MAX_STATUS_ENTRIES = 64;
const LOG_PREFIX = "[claude-account]";
const LOGIN_HOSTS = new Set(["claude.ai", "claude.com", "platform.claude.com"]);

export type ClaudeAccountErrorCode =
  | "claude_not_installed"
  | "claude_provider_disabled"
  | "claude_custom_endpoint"
  | "claude_login_in_progress"
  | "claude_login_session_expired"
  | "claude_login_code_invalid"
  | "claude_login_failed"
  | "claude_login_timeout"
  | "claude_logout_failed"
  | "claude_status_failed";

export class ClaudeAccountError extends Error {
  constructor(readonly code: ClaudeAccountErrorCode) {
    super(code);
    this.name = "ClaudeAccountError";
  }
}

export interface ClaudePendingLogin {
  loginId: string;
  verificationUrl: string;
  expiresAt: string;
}

export interface ClaudeAccountStatus {
  installed: boolean;
  /** 仅指 Claude 账号登录；API Key 等其他认证方式不算。 */
  loggedIn: boolean;
  email?: string;
  organization?: string;
  subscriptionType?: string;
  /** 已保存 API Key 时会话优先使用 API Key，登录态不会生效。 */
  apiKeyConfigured: boolean;
  pendingLogin?: ClaudePendingLogin;
}

export interface ClaudeAccountTarget {
  providerId: string;
  config: ClaudeCodeRuntimeConfig;
}

export interface ClaudeAccountServiceOptions {
  resolveExecutable: (config: ClaudeCodeRuntimeConfig) => string;
  /** 登录态变化后通知运行时，避免待命进程继续使用旧账号。 */
  onCredentialsChanged?: () => void;
  now?: () => number;
  loginTtlMs?: number;
  loginUrlTimeoutMs?: number;
  submitTimeoutMs?: number;
}

type AccountSnapshot = Omit<ClaudeAccountStatus, "apiKeyConfigured" | "pendingLogin">;

interface LoginSession {
  loginId: string;
  providerId: string;
  child: ChildProcess;
  verificationUrl?: string;
  expiresAt: number;
  timer: NodeJS.Timeout;
  submitting: boolean;
  configKey: string;
  /** 进程退出或启动失败后兑现，不会拒绝。 */
  closed: Promise<{ code: number | null; error?: Error }>;
}

/**
 * SDK 会话默认使用随 SDK 安装的原生 CLI，登录须用同一个程序；
 * 找不到时退回 PATH 上的 `claude`，两者共用 CLAUDE_CONFIG_DIR 下的登录态。
 */
export function resolveClaudeAccountExecutable(command: string, sdkEntryPath?: string): string {
  if (command !== "claude") return command;
  if (sdkEntryPath) {
    const scopeDir = path.dirname(path.dirname(sdkEntryPath));
    const base = `claude-agent-sdk-${process.platform}-${process.arch}`;
    const header = (process.report?.getReport() as { header?: { glibcVersionRuntime?: string } } | undefined)?.header;
    const names = process.platform === "linux" && !header?.glibcVersionRuntime ? [`${base}-musl`, base] : [base];
    const binary = process.platform === "win32" ? "claude.exe" : "claude";
    const bundled = names.map((name) => path.join(scopeDir, name, binary)).find((file) => fs.existsSync(file));
    if (bundled) return bundled;
  }
  return discoverLocalCli("claude-code").executable ?? command;
}

/** 从 CLI 输出取授权链接；链接后出现空白才算完整，避免截取到半条。 */
export function parseClaudeLoginUrl(output: string): string | undefined {
  for (const match of output.matchAll(/(https:\/\/\S+)\s/g)) {
    try {
      const url = new URL(match[1]!);
      if (LOGIN_HOSTS.has(url.hostname) && !url.username && !url.password && !url.port && !url.hash && url.pathname.endsWith("/oauth/authorize")) return url.href;
    } catch {
      // 不是合法链接，继续匹配后面的输出。
    }
  }
  return undefined;
}

export function parseClaudeAuthStatus(stdout: string): AccountSnapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(stdout);
  } catch {
    throw new ClaudeAccountError("claude_status_failed");
  }
  if (!raw || typeof raw !== "object" || !("loggedIn" in raw) || typeof raw.loggedIn !== "boolean") {
    throw new ClaudeAccountError("claude_status_failed");
  }
  const fields = raw as Record<string, unknown>;
  const text = (key: string): string | undefined => {
    const value = fields[key];
    return typeof value === "string" && value.trim() ? value.trim().slice(0, 200) : undefined;
  };
  if (!raw.loggedIn || fields.authMethod !== "claude.ai") return { installed: true, loggedIn: false };
  const email = text("email");
  const organization = text("orgName");
  const subscriptionType = text("subscriptionType");
  return {
    installed: true,
    loggedIn: true,
    ...(email ? { email } : {}),
    ...(organization ? { organization } : {}),
    ...(subscriptionType ? { subscriptionType } : {}),
  };
}

function isMissingExecutable(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | undefined)?.code === "ENOENT";
}

/** 登录态属于 CLI 主目录，与 Provider 里的 API Key / 地址无关，查询时须排除它们。 */
export function accountEnv(config: ClaudeCodeRuntimeConfig): NodeJS.ProcessEnv {
  const env = buildClaudeCodeProcessEnv({ ...config, apiKey: undefined, baseUrl: undefined });
  delete env.CLAUDE_CODE_OAUTH_TOKEN;
  return env;
}

/** 同一时刻只保留一个授权进程，避免多个 CLI 同时改写同一份登录态。 */
export class ClaudeAccountService {
  private session: LoginSession | undefined;
  private stopping = false;
  private readonly commands = new Set<ChildProcess>();
  private loggingOut = false;
  private closing?: Promise<unknown>;
  private configKey(config: ClaudeCodeRuntimeConfig): string {
    return JSON.stringify([config.command, config.homePath?.trim() ?? ""]);
  }
  private readonly statusCache = new Map<string, { at: number; pending: boolean; value: Promise<AccountSnapshot> }>();
  private readonly now: () => number;

  constructor(private readonly options: ClaudeAccountServiceOptions) {
    this.now = options.now ?? Date.now;
  }

  async getStatus(target: ClaudeAccountTarget, forceRefresh = false): Promise<ClaudeAccountStatus> {
    const snapshot = await this.readSnapshot(target.config, forceRefresh);
    const session = this.session;
    return {
      ...snapshot,
      apiKeyConfigured: Boolean(target.config.apiKey?.trim()),
      ...(session?.providerId === target.providerId && !target.config.baseUrl?.trim() && session.configKey === this.configKey(target.config) && session.verificationUrl
        ? { pendingLogin: this.describe(session, session.verificationUrl) }
        : {}),
    };
  }

  async startLogin(target: ClaudeAccountTarget): Promise<ClaudePendingLogin> {
    // 自定义地址会收到 CLI 发出的账号令牌，不能与账号登录同时使用。
    if (target.config.baseUrl?.trim()) throw new ClaudeAccountError("claude_custom_endpoint");
    if (this.stopping || this.loggingOut || this.closing) throw new ClaudeAccountError("claude_login_in_progress");
    const current = this.session;
    if (current) {
      if (current.providerId === target.providerId && current.configKey === this.configKey(target.config) && current.verificationUrl && !current.submitting) {
        return this.describe(current, current.verificationUrl);
      }
      throw new ClaudeAccountError("claude_login_in_progress");
    }

    const child = spawnPlatformCommand(
      this.options.resolveExecutable(target.config),
      ["auth", "login", "--claudeai"],
      { env: accountEnv(target.config), stdio: ["pipe", "pipe", "pipe"] },
    );
    const ttl = this.options.loginTtlMs ?? LOGIN_TTL_MS;
    const session: LoginSession = {
      loginId: randomUUID(),
      providerId: target.providerId,
      child,
      expiresAt: this.now() + ttl,
      timer: setTimeout(() => this.dispose(session), ttl),
      submitting: false,
      configKey: this.configKey(target.config),
      closed: new Promise((resolve) => {
        child.once("error", (error) => resolve({ code: null, error }));
        child.once("close", (code) => resolve({ code }));
      }),
    };
    session.timer.unref?.();
    this.session = session;
    // 进程可能在写入授权码前退出，EPIPE 由退出结果体现，不能成为未捕获异常。
    child.stdin?.on("error", () => this.dispose(session));
    // CLI 标准错误可能回显凭据，直接排空，不记录也不透传。
    child.stderr?.resume();
    // 在 Gateway 本机浏览器完成授权时，CLI 会自行退出，无需提交授权码。
    void session.closed.then(({ code }) => {
      console.info(`${LOG_PREFIX} login process closed exitCode=${code ?? "none"}`);
      if (this.session === session) this.dispose(session);
      if (code === 0 && !this.stopping) this.credentialsChanged();
    });

    try {
      session.verificationUrl = await this.waitForLoginUrl(session);
      console.info(`${LOG_PREFIX} login started`);
      return this.describe(session, session.verificationUrl);
    } catch (error) {
      this.dispose(session);
      throw error;
    }
  }

  async submitCode(target: ClaudeAccountTarget, loginId: string, code: string): Promise<ClaudeAccountStatus> {
    const session = this.session;
    if (target.config.baseUrl?.trim()) throw new ClaudeAccountError("claude_custom_endpoint");
    if (!session || session.loginId !== loginId || session.providerId !== target.providerId
      || session.configKey !== this.configKey(target.config) || this.now() >= session.expiresAt) {
      throw new ClaudeAccountError("claude_login_session_expired");
    }
    if (session.submitting) throw new ClaudeAccountError("claude_login_in_progress");
    // CLI 按行读取授权码，含空白的输入会被拆成多行，直接拒绝。
    if (!code || code.length > 4096 || /[\s\0]/.test(code)) throw new ClaudeAccountError("claude_login_code_invalid");

    session.submitting = true;
    console.info(`${LOG_PREFIX} code submitted`);
    session.child.stdin?.write(`${code}\n`);
    let timer: NodeJS.Timeout | undefined;
    const result = await Promise.race([
      session.closed,
      new Promise<"timeout">((resolve) => {
        timer = setTimeout(() => resolve("timeout"), this.options.submitTimeoutMs ?? SUBMIT_TIMEOUT_MS);
      }),
    ]);
    clearTimeout(timer);
    this.dispose(session);
    if (result === "timeout") throw new ClaudeAccountError("claude_login_timeout");
    // CLI 每次授权只接受一次提交，失败后进程已退出，需要重新发起。
    if (result.code !== 0) throw new ClaudeAccountError("claude_login_failed");
    return this.getStatus(target, true);
  }

  cancelLogin(target: ClaudeAccountTarget, loginId?: string): void {
    const session = this.session;
    if (!session || session.providerId !== target.providerId) return;
    if (loginId && session.loginId !== loginId) return;
    this.dispose(session);
  }

  async logout(target: ClaudeAccountTarget): Promise<ClaudeAccountStatus> {
    if (this.stopping || this.loggingOut || (this.session && this.session.providerId !== target.providerId)) {
      throw new ClaudeAccountError("claude_login_in_progress");
    }
    this.loggingOut = true;
    try {
      this.cancelLogin(target);
      await this.closing;
      if (this.stopping) throw new ClaudeAccountError("claude_login_session_expired");
      const { error } = await this.run(target.config, ["auth", "logout"]);
      if (error) {
        throw new ClaudeAccountError(
          isMissingExecutable(error) ? "claude_not_installed" : "claude_logout_failed",
        );
      }
      this.credentialsChanged();
      return this.getStatus(target, true);
    } finally {
      this.loggingOut = false;
    }
  }

  shutdown(): void {
    this.stopping = true;
    for (const child of this.commands) child.kill("SIGKILL");
    this.statusCache.clear();
    if (this.session) this.dispose(this.session);
  }

  private describe(session: LoginSession, verificationUrl: string): ClaudePendingLogin {
    return {
      loginId: session.loginId,
      verificationUrl,
      expiresAt: new Date(session.expiresAt).toISOString(),
    };
  }

  private dispose(session: LoginSession): void {
    clearTimeout(session.timer);
    if (this.session !== session) return;
    this.session = undefined;
    if (session.child.pid && session.child.exitCode === null && session.child.signalCode === null) {
      // 等旧进程真正退出后再接受新登录，避免两个 CLI 同时改写同一目录。
      this.closing = session.closed.finally(() => { this.closing = undefined; });
      session.child.kill("SIGKILL");
    }
  }

  private credentialsChanged(): void {
    // 主目录留空时 CLI 会退回默认目录，不同配置可能指向同一份登录态，因此整体失效。
    this.statusCache.clear();
    this.options.onCredentialsChanged?.();
  }

  private async waitForLoginUrl(session: LoginSession): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      let output = "";
      const timer = setTimeout(
        () => reject(new ClaudeAccountError("claude_login_timeout")),
        this.options.loginUrlTimeoutMs ?? LOGIN_URL_TIMEOUT_MS,
      );
      const onData = (chunk: Buffer) => {
        output = (output + chunk.toString("utf8")).slice(-MAX_OUTPUT_LENGTH);
        const url = parseClaudeLoginUrl(output);
        if (!url) return;
        clearTimeout(timer);
        session.child.stdout?.off("data", onData);
        // 继续排空输出，避免管道写满后 CLI 卡住。
        session.child.stdout?.resume();
        resolve(url);
      };
      session.child.stdout?.on("data", onData);
      void session.closed.then(({ error }) => {
        clearTimeout(timer);
        reject(new ClaudeAccountError(
          isMissingExecutable(error) ? "claude_not_installed" : "claude_login_failed",
        ));
      });
    });
  }

  private readSnapshot(config: ClaudeCodeRuntimeConfig, forceRefresh: boolean): Promise<AccountSnapshot> {
    const key = this.configKey(config);
    const cached = this.statusCache.get(key);
    if (cached && (cached.pending || (!forceRefresh && this.now() - cached.at < STATUS_CACHE_MS))) return cached.value;
    if (!cached && this.statusCache.size >= MAX_STATUS_ENTRIES) {
      const idle = [...this.statusCache].find(([, item]) => !item.pending);
      if (!idle) throw new ClaudeAccountError("claude_status_failed");
      this.statusCache.delete(idle[0]);
    }
    const value = this.loadSnapshot(config);
    const entry = { at: this.now(), pending: true, value };
    this.statusCache.set(key, entry);
    void value.then(() => { entry.pending = false; }, () => {
      if (this.statusCache.get(key) === entry) this.statusCache.delete(key);
    });
    return value;
  }

  private async loadSnapshot(config: ClaudeCodeRuntimeConfig): Promise<AccountSnapshot> {
    const { error, stdout } = await this.run(config, ["auth", "status", "--json"]);
    if (isMissingExecutable(error)) return { installed: false, loggedIn: false };
    // 未登录时 CLI 以非零码退出但仍输出 JSON，因此以输出内容为准。
    return parseClaudeAuthStatus(stdout);
  }

  private run(
    config: ClaudeCodeRuntimeConfig,
    args: string[],
  ): Promise<{ error: Error | null; stdout: string }> {
    if (this.stopping) throw new ClaudeAccountError("claude_login_session_expired");
    return new Promise((resolve) => {
      const child = execFile(
        this.options.resolveExecutable(config),
        args,
        { env: accountEnv(config), timeout: COMMAND_TIMEOUT_MS, killSignal: "SIGKILL", maxBuffer: MAX_OUTPUT_LENGTH, windowsHide: true },
        (error, stdout) => {
          this.commands.delete(child);
          resolve({ error, stdout: String(stdout) });
        },
      );
      this.commands.add(child);
    });
  }
}
