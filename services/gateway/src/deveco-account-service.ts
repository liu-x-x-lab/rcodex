/**
 * DevEco Code 账号登录服务。
 *
 * 登录走的是 DevEco Code CLI 自己的华为账号授权链路（与 `deveco providers login` 等价）：
 * 1. 在 127.0.0.1 上起一个临时回调服务，生成一次性 `code`；
 * 2. 把授权页 `console/DevEcoIDE/apply?port=&appid=1008&code=` 交给用户打开；
 * 3. 华为侧登录完成后回调 `tempToken`，再换取 JWT 与 access/refresh token；
 * 4. 按 CLI 的加密格式写入 `token.enc` 与 `auth.json`，之后 `deveco acp` 直接就是登录态。
 *
 * 第三种情况是远程使用：浏览器在手机上打开授权页，回调地址 127.0.0.1 打不通，
 * 但地址栏里的完整回调链接带着 tempToken，用户把它粘贴回来即可完成登录。
 */
import { randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import {
  clearDevecoCredential,
  clearDevecoJwt,
  decodeDevecoJwtClaims,
  readDevecoCredential,
  readDevecoJwt,
  resolveDevecoPaths,
  writeDevecoCredential,
  writeDevecoJwt,
  type DevecoPaths,
  type DevecoStoredCredential,
} from "./deveco-auth-store.js";

const AUTH_BASE = "https://cn.devecostudio.huawei.com";
const AUTH_PATH = "console/DevEcoIDE/apply";
const TEMP_TOKEN_CHECK_PATH = "authrouter/auth/api/temptoken/check";
const JWT_TOKEN_CHECK_PATH = "authrouter/auth/api/jwToken/check";
const APP_ID = "1008";
const CALLBACK_PATH = "/callback";
// 与 CLI 相同的端口序列：默认 10101，被占用时依次退让
const CALLBACK_PORTS = [10101, 34567, 34568, 34569, 34570];
const LOGIN_TTL_MS = 10 * 60_000;
const ACCESS_TOKEN_TTL_MS = 30 * 60_000;
// access token 快到期时主动续期，避免面板显示已过期（CLI 运行时也会自行续期）
// 提前 5 分钟续期：CLI 只在 access token 过期时才自行刷新，窗口太小会与 CLI 撞车轮换 refresh token
const ACCESS_TOKEN_REFRESH_WINDOW_MS = 5 * 60_000;
const ACCESS_TOKEN_REFRESH_MIN_INTERVAL_MS = 60_000;
const REQUEST_TIMEOUT_MS = 20_000;
const MAX_CALLBACK_BODY_BYTES = 8 * 1024;
const INSTALL_STATUS_TTL_MS = 60_000;
// 授权链路只在本地运行，失败原因需要能落到 Gateway 日志里，便于定位华为侧返回了什么。
const LOG_PREFIX = "[deveco-account]";
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export type DevecoAccountErrorCode =
  | "deveco_not_installed"
  | "deveco_provider_disabled"
  | "deveco_login_in_progress"
  | "deveco_login_session_missing"
  | "deveco_login_session_expired"
  | "deveco_login_code_invalid"
  | "deveco_login_code_stale"
  | "deveco_login_cancelled"
  | "deveco_login_region_unsupported"
  | "deveco_login_failed"
  | "deveco_login_timeout"
  | "deveco_not_logged_in"
  | "deveco_token_clear_failed";

export class DevecoAccountError extends Error {
  readonly code: DevecoAccountErrorCode;

  constructor(code: DevecoAccountErrorCode, message?: string, options?: { cause?: unknown }) {
    super(message ?? code, options);
    this.name = "DevecoAccountError";
    this.code = code;
  }
}

export interface DevecoPendingLogin {
  loginId: string;
  verificationUrl: string;
  port: number;
  expiresAt: string;
}

export interface DevecoAccountStatus {
  installed: boolean;
  /** `deveco` CLI 版本，未安装时缺省。 */
  version?: string;
  loggedIn: boolean;
  userId?: string;
  userName?: string;
  realName?: boolean;
  /** access token 过期时刻（ISO）。 */
  accessExpiresAt?: string;
  /** 会话票过期时刻（ISO）；过期后必须重新授权。 */
  sessionExpiresAt?: string;
  checkedAt?: string;
  pendingLogin?: DevecoPendingLogin;
}

export interface DevecoAccountServiceOptions {
  /** 复用 Gateway 已有的 CLI 安装探测，避免重复实现可执行文件查找。 */
  installer?: {
    getStatus(forceProbe?: boolean): Promise<{ installed: boolean; version?: string; executable?: string }>;
  };
  /** 测试注入点：目录、网络与时钟。 */
  paths?: DevecoPaths;
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  callbackPorts?: readonly number[];
}

interface PendingLoginSession {
  loginId: string;
  clientSecret: string;
  port: number;
  expiresAt: number;
  verificationUrl: string;
  server?: http.Server;
  /** 浏览器把 localhost 解析成 ::1 时的备用监听，失败不影响主链路。 */
  serverV6?: http.Server;
  timer?: NodeJS.Timeout;
  completing: boolean;
}

interface FinalizeResult {
  userId?: string;
  userName?: string;
  expiresAt: number;
}

export function buildDevecoLoginUrl(port: number, clientSecret: string): string {
  const query = new URLSearchParams({
    port: String(port),
    appid: APP_ID,
    code: clientSecret,
  });
  return `${AUTH_BASE}/${AUTH_PATH}?${query.toString()}`;
}

/**
 * 从用户粘贴的内容里取出回调参数。
 * 支持整条回调链接、只带查询串的片段，以及裸 tempToken 三种形态。
 */
export function parseDevecoCallbackInput(raw: string): { tempToken?: string; code?: string; siteId?: string; quit?: string } {
  const text = raw.trim();
  if (!text) return {};
  let params: URLSearchParams | undefined;
  if (/^https?:\/\//i.test(text)) {
    try {
      params = new URL(text).searchParams;
    } catch {
      params = undefined;
    }
  }
  if (!params && text.includes("=")) {
    const queryIndex = text.indexOf("?");
    const queryText = queryIndex >= 0 ? text.slice(queryIndex + 1) : text;
    params = new URLSearchParams(queryText);
  }
  if (!params) {
    // 裸 tempToken：不含等号、长度合理时按 tempToken 处理
    return text.length <= 4096 && !/\s/.test(text) ? { tempToken: text } : {};
  }
  const pick = (key: string): string | undefined => {
    const value = params?.get(key);
    return value === null || value === undefined || value === "" ? undefined : value;
  };
  return {
    ...(pick("tempToken") ? { tempToken: pick("tempToken")! } : {}),
    ...(pick("code") ? { code: pick("code")! } : {}),
    ...(pick("siteId") ? { siteId: pick("siteId")! } : {}),
    ...(pick("quit") ? { quit: pick("quit")! } : {}),
  };
}

/**
 * DevEco Code 账号服务：授权、状态、退出与续期。
 * 同一时刻只维持一个待授权会话，避免多个本地回调端口互相抢占。
 */
export class DevecoAccountService {
  private readonly options: DevecoAccountServiceOptions;
  private readonly paths: DevecoPaths;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly callbackPorts: readonly number[];
  private pending: PendingLoginSession | undefined;
  private installStatus: { value: { installed: boolean; version?: string }; at: number } | undefined;
  private lastTokenRefreshAt: number = 0;
  private refreshingToken: boolean = false;

  constructor(options: DevecoAccountServiceOptions = {}) {
    this.options = options;
    this.paths = options.paths ?? resolveDevecoPaths(options.env ?? process.env, options.homeDir);
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
    this.now = options.now ?? Date.now;
    this.callbackPorts = options.callbackPorts ?? CALLBACK_PORTS;
  }

  /** 读取登录态。`forceRefresh` 时重新探测 CLI 安装状态并清掉过期的待授权会话。 */
  async getStatus(forceRefresh = false): Promise<DevecoAccountStatus> {
    this.expirePendingIfNeeded();
    const install = await this.resolveInstallStatus(forceRefresh);
    let stored = readDevecoCredential(this.paths);
    const jwt = readDevecoJwt(this.paths);
    let claims = jwt ? decodeDevecoJwtClaims(jwt) : undefined;
    // access token 只有 30 分钟，快到期且会话票仍有效时顺手续一次，保持面板与 CLI 凭据一致
    if (jwt && stored?.accessToken !== undefined
      && (stored.expiresAt ?? 0) - this.now() <= ACCESS_TOKEN_REFRESH_WINDOW_MS
      && (claims?.exp === undefined || this.now() < claims.exp * 1000)
      && !this.refreshingToken
      && this.now() - this.lastTokenRefreshAt >= ACCESS_TOKEN_REFRESH_MIN_INTERVAL_MS) {
      this.refreshingToken = true;
      try {
        const renewed = await this.exchangeJwt(jwt, true);
        // 刷新用的是磁盘上这份 refresh token；若期间 CLI 已刷新并写回，则放弃覆盖
        const expectedRefresh = stored.refreshToken ?? "";
        this.persistCredentialIfUnchanged(
          expectedRefresh,
          renewed.accessToken,
          renewed.refreshToken,
          renewed.realName,
          this.now() + ACCESS_TOKEN_TTL_MS,
        );
        stored = readDevecoCredential(this.paths);
        claims = decodeDevecoJwtClaims(jwt);
      } catch (error) {
        console.warn(`${LOG_PREFIX} auto refresh failed: ${error instanceof Error ? error.message : String(error)}`);
      } finally {
        this.refreshingToken = false;
        this.lastTokenRefreshAt = this.now();
      }
    }
    const checkedAt = new Date(this.now()).toISOString();
    const loggedIn = Boolean(stored?.accessToken);
    return {
      installed: install.installed,
      ...(install.version ? { version: install.version } : {}),
      loggedIn,
      ...(claims?.userId ? { userId: claims.userId } : {}),
      ...(claims?.userName ? { userName: claims.userName } : {}),
      ...(stored?.realName !== undefined ? { realName: stored.realName } : {}),
      ...(stored?.expiresAt ? { accessExpiresAt: new Date(stored.expiresAt).toISOString() } : {}),
      ...(claims?.exp ? { sessionExpiresAt: new Date(claims.exp * 1000).toISOString() } : {}),
      checkedAt,
      ...(this.pending ? { pendingLogin: this.describePending(this.pending) } : {}),
    };
  }

  async startLogin(): Promise<DevecoPendingLogin> {
    this.expirePendingIfNeeded();
    // 复用待授权会话，避免重复点击时占用多个回调端口。
    if (this.pending) return this.describePending(this.pending);
    const loginId = randomUUID();
    const clientSecret = randomUUID().replace(/-/g, "");
    const session: PendingLoginSession = {
      loginId,
      clientSecret,
      port: 0,
      expiresAt: this.now() + LOGIN_TTL_MS,
      verificationUrl: "",
      completing: false,
    };
    const server = await this.listenCallbackServer(session);
    session.server = server;
    session.port = (server.address() as AddressInfo).port;
    session.verificationUrl = buildDevecoLoginUrl(session.port, clientSecret);
    session.timer = setTimeout(() => {
      if (this.pending?.loginId !== session.loginId) return;
      this.pending = undefined;
      void this.closeServer(session);
    }, LOGIN_TTL_MS);
    session.timer.unref?.();
    this.pending = session;
    return this.describePending(session);
  }

  /**
   * 手动提交回调结果（远程场景：浏览器在别的设备上打开了授权页）。
   * 入参可以是整条回调链接、`?tempToken=...` 片段或裸 tempToken。
   */
  async submitCallback(loginId: string, raw: string): Promise<DevecoAccountStatus> {
    this.expirePendingIfNeeded();
    console.info(`${LOG_PREFIX} submit loginId=${loginId} inputLength=${raw.length}`);
    const session = this.pending;
    if (!session || session.loginId !== loginId) {
      throw new DevecoAccountError("deveco_login_session_expired");
    }
    const parsed = parseDevecoCallbackInput(raw);
    if (parsed.quit === "true" || parsed.quit === "access_denied") {
      this.cancelLogin(loginId);
      throw new DevecoAccountError("deveco_login_cancelled");
    }
    if (parsed.code && parsed.code !== session.clientSecret) {
      console.warn(`${LOG_PREFIX} submit code mismatch: 回调链接属于更早的授权会话`);
      throw new DevecoAccountError(
        "deveco_login_code_stale",
        "这条回调链接来自更早的授权，请重新打开当前页面上的授权链接完成登录。",
      );
    }
    if (parsed.siteId && parsed.siteId !== "1") {
      throw new DevecoAccountError("deveco_login_region_unsupported");
    }
    if (!parsed.tempToken) {
      throw new DevecoAccountError("deveco_login_code_invalid");
    }
    await this.completeLogin(session, parsed.tempToken);
    return this.getStatus();
  }

  /** 取消待授权会话；不传 loginId 时清掉当前会话。 */
  cancelLogin(loginId?: string): void {
    const session = this.pending;
    if (!session) return;
    if (loginId && session.loginId !== loginId) return;
    this.pending = undefined;
    void this.closeServer(session);
  }

  /** 退出登录：清掉 auth.json 的 deveco 条目与 token.enc。 */
  async logout(): Promise<void> {
    this.cancelLogin();
    clearDevecoCredential(this.paths);
    clearDevecoJwt(this.paths);
  }

  /**
   * 续期：用 token.enc 里的会话票换新的 access token。
   * 会话票本身过期时要求重新授权，不做静默重试。
   */
  async refresh(): Promise<DevecoAccountStatus> {
    const jwt = readDevecoJwt(this.paths);
    if (!jwt) throw new DevecoAccountError("deveco_not_logged_in");
    const claims = decodeDevecoJwtClaims(jwt);
    if (claims?.exp && this.now() >= claims.exp * 1000) {
      throw new DevecoAccountError("deveco_login_session_expired");
    }
    const result = await this.exchangeJwt(jwt, true);
    const expiresAt = this.now() + ACCESS_TOKEN_TTL_MS;
    this.persistCredential(result.accessToken, result.refreshToken, result.realName, expiresAt);
    return this.getStatus();
  }

  /** 关闭本地回调服务与计时器（Gateway 退出时调用）。 */
  shutdown(): void {
    const session = this.pending;
    this.pending = undefined;
    if (session) void this.closeServer(session);
  }

  private describePending(session: PendingLoginSession): DevecoPendingLogin {
    return {
      loginId: session.loginId,
      verificationUrl: session.verificationUrl,
      port: session.port,
      expiresAt: new Date(session.expiresAt).toISOString(),
    };
  }

  private expirePendingIfNeeded(): void {
    const session = this.pending;
    if (!session) return;
    if (this.now() < session.expiresAt) return;
    this.pending = undefined;
    void this.closeServer(session);
  }

  private async resolveInstallStatus(forceRefresh: boolean): Promise<{ installed: boolean; version?: string }> {
    if (!this.options.installer) return { installed: true };
    const cached = this.installStatus;
    if (!forceRefresh && cached && this.now() - cached.at < INSTALL_STATUS_TTL_MS) return cached.value;
    try {
      const status = await this.options.installer.getStatus(forceRefresh);
      const value = { installed: status.installed, ...(status.version ? { version: status.version } : {}) };
      this.installStatus = { value, at: this.now() };
      return value;
    } catch {
      // 探测失败不阻塞状态查询：登录态本身以本地凭据为准
      return cached?.value ?? { installed: false };
    }
  }

  /** 按 10101 → 34567..34570 的顺序挑一个可监听的本地端口。 */
  private async listenCallbackServer(session: PendingLoginSession): Promise<http.Server> {
    let lastError: unknown;
    for (const port of this.callbackPorts) {
      try {
        return await this.tryListen(port, session);
      } catch (error) {
        lastError = error;
      }
    }
    throw new DevecoAccountError("deveco_login_failed", "本地授权回调端口全部被占用，请先关闭其它 DevEco Code 登录进程。", {
      cause: lastError,
    });
  }

  private tryListen(port: number, session: PendingLoginSession): Promise<http.Server> {
    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => {
        this.handleCallbackRequest(req, res, session);
      });
      server.on("error", (error: NodeJS.ErrnoException) => {
        reject(error);
      });
      server.listen(port, "127.0.0.1", () => {
        server.off("error", reject);
        // localhost 在某些系统优先解析到 ::1，补一个 IPv6 监听；失败（无 IPv6）忽略即可
        const serverV6 = http.createServer((req, res) => {
          this.handleCallbackRequest(req, res, session);
        });
        serverV6.on("error", () => {
          serverV6.close();
        });
        serverV6.listen(port, "::1", () => {
          session.serverV6 = serverV6;
        });
        resolve(server);
      });
    });
  }

  private handleCallbackRequest(req: http.IncomingMessage, res: http.ServerResponse, session: PendingLoginSession): void {
    const host = req.headers.host ?? `127.0.0.1:${session.port}`;
    let url: URL;
    try {
      url = new URL(req.url ?? "/", `http://${host}`);
    } catch {
      res.writeHead(400).end("Bad Request");
      return;
    }
    if (url.pathname !== CALLBACK_PATH) {
      res.writeHead(404).end("Not Found");
      return;
    }
    // 华为侧既可能用 GET 查询串回调，也可能用 POST 表单回调（CLI 两种都处理），
    // 因此这里把请求体也拼进参数表，否则浏览器地址栏只有裸 /callback 会判成"链接无效"。
    const collect = (body: string): void => {
      const params = new URLSearchParams(url.searchParams);
      if (body.trim()) {
        const form = new URLSearchParams(body);
        for (const [key, value] of form.entries()) params.set(key, value);
      }
      console.info(
        `${LOG_PREFIX} callback method=${req.method ?? "-"} code=${params.get("code") ? "present" : "missing"} siteId=${params.get("siteId") ?? "-"} tempToken=${params.get("tempToken") ? "present" : "missing"}`,
      );
      this.processCallback(params, res, session);
    };
    if (req.method === "POST") {
      let body = "";
      req.setEncoding("utf8");
      req.on("data", (chunk: string) => {
        if (body.length < MAX_CALLBACK_BODY_BYTES) body += chunk;
      });
      req.on("end", () => collect(body));
      req.on("error", () => {
        res.writeHead(400).end("Bad Request");
      });
      return;
    }
    collect("");
  }

  /** 处理回调参数：校验 code/siteId，再触发换取 JWT 并落盘。 */
  private processCallback(params: URLSearchParams, res: http.ServerResponse, session: PendingLoginSession): void {
    const finish = (body: string, statusCode = 200): void => {
      res.writeHead(statusCode, { "Content-Type": "text/html; charset=utf-8" });
      res.end(body);
    };
    const code = params.get("code") ?? "";
    const tempToken = params.get("tempToken") ?? params.get("temptoken") ?? "";
    const siteId = params.get("siteId") ?? "";
    const quit = params.get("quit") ?? "";
    if (quit === "true" || quit === "access_denied") {
      finish("<p>已取消 DevEco Code 登录，可以关闭本页。</p>");
      this.cancelLogin(session.loginId);
      return;
    }
    if (!code || code !== session.clientSecret) {
      finish("<p>该登录链接无效或已过期。请回到 rCodex 重新发起 DevEco Code 授权。</p>");
      return;
    }
    if (siteId && siteId !== "1") {
      finish("<p>当前仅支持中国站点账号登录 DevEco Code。</p>", 400);
      return;
    }
    if (!tempToken) {
      finish("<p>登录回调缺少授权票据，请重新发起授权。</p>", 400);
      return;
    }
    if (this.pending?.loginId === session.loginId) this.pending.completing = true;
    finish("<p>已收到 DevEco Code 授权，正在完成登录，请回到 rCodex 查看结果。</p>");
    void this.completeLogin(session, tempToken).catch(() => {
      // 失败原因通过状态轮询与 Gateway 日志暴露，这里不再向已响应的页面追加输出
    });
  }

  /** 用 tempToken 换 JWT 与 access token，并落盘。 */
  private async completeLogin(session: PendingLoginSession, tempToken: string): Promise<FinalizeResult> {
    const tokenValue = tempToken.split("&")[0]!.trim();
    const jwt = await this.exchangeTempToken(tokenValue);
    const result = await this.exchangeJwt(jwt, false);
    const expiresAt = this.now() + ACCESS_TOKEN_TTL_MS;
    writeDevecoJwt(this.paths, jwt);
    this.persistCredential(result.accessToken, result.refreshToken, result.realName, expiresAt);
    if (this.pending?.loginId === session.loginId) {
      this.pending = undefined;
    }
    void this.closeServer(session);
    return { userId: result.userId, userName: result.userName, expiresAt };
  }

  private persistCredential(accessToken: string, refreshToken: string, realName: boolean, expiresAt: number): void {
    const credential: DevecoStoredCredential = {
      accessToken,
      refreshToken,
      expiresAt,
      realName,
    };
    writeDevecoCredential(this.paths, credential);
  }

  /**
   * 续期后写回，但先确认磁盘上的 refresh token 仍是本次刷新用的那一个。
   * CLI 会自行刷新并回写同一份凭据；若它抢先一步，本次写入会把它的新 token 覆盖成旧值。
   */
  private persistCredentialIfUnchanged(
    expectedRefreshToken: string,
    accessToken: string,
    refreshToken: string,
    realName: boolean,
    expiresAt: number,
  ): void {
    const current = readDevecoCredential(this.paths);
    if (current?.refreshToken !== undefined && current.refreshToken !== expectedRefreshToken) {
      console.warn(`${LOG_PREFIX} 凭据已被 CLI 刷新，跳过本次写回`);
      return;
    }
    this.persistCredential(accessToken, refreshToken, realName, expiresAt);
  }

  /** temptoken/check 返回的是 JWT 原文（非 JSON）。 */
  private async exchangeTempToken(tempToken: string): Promise<string> {
    const query = new URLSearchParams({
      tempToken,
      site: "CN",
      version: "1.0.0",
      appid: APP_ID,
    });
    const response = await this.request(`${AUTH_BASE}/${TEMP_TOKEN_CHECK_PATH}?${query.toString()}`, {
      headers: { "accept-language": "zh-CN", "User-Agent": USER_AGENT },
    });
    const body = response.body.trim();
    if (response.status !== 200 || body.split(".").length !== 3) {
      const snippet = body.replace(/\s+/g, " ").slice(0, 120);
      console.warn(`${LOG_PREFIX} temptoken/check failed status=${response.status} body=${snippet}`);
      throw new DevecoAccountError(
        "deveco_login_failed",
        `华为授权服务未返回有效的会话票据（HTTP ${response.status}），请重新发起授权。`,
      );
    }
    return body;
  }

  /** jwToken/check 返回 `{ status, userInfo: { accessToken, refreshToken, realName } }`。 */
  private async exchangeJwt(
    jwt: string,
    refresh: boolean,
  ): Promise<{ accessToken: string; refreshToken: string; realName: boolean; userId?: string; userName?: string }> {
    const response = await this.request(`${AUTH_BASE}/${JWT_TOKEN_CHECK_PATH}`, {
      headers: {
        refresh: refresh ? "true" : "false",
        jwtToken: jwt,
        "accept-language": "zh-CN",
        "User-Agent": USER_AGENT,
      },
    });
    if (response.status !== 200) {
      console.warn(`${LOG_PREFIX} jwToken/check failed status=${response.status} refresh=${refresh}`);
      throw new DevecoAccountError(
        refresh ? "deveco_login_session_expired" : "deveco_login_failed",
        refresh ? "DevEco Code 会话已过期，请重新授权。" : "华为授权服务校验失败，请重试。",
      );
    }
    let parsed: { status?: unknown; userInfo?: unknown };
    try {
      parsed = JSON.parse(response.body) as { status?: unknown; userInfo?: unknown };
    } catch {
      console.warn(`${LOG_PREFIX} jwToken/check unparsable body=${response.body.replace(/\s+/g, " ").slice(0, 120)}`);
      throw new DevecoAccountError("deveco_login_failed", "华为授权服务返回了无法解析的内容，请重新发起授权。");
    }
    const userInfo = parsed.userInfo && typeof parsed.userInfo === "object"
      ? (parsed.userInfo as Record<string, unknown>)
      : undefined;
    const accessToken = typeof userInfo?.accessToken === "string" ? userInfo.accessToken : undefined;
    if (parsed.status !== true || !accessToken) {
      throw new DevecoAccountError("deveco_login_failed", "华为授权服务拒绝了本次登录，请重新授权。");
    }
    const claims = decodeDevecoJwtClaims(jwt);
    return {
      accessToken,
      refreshToken: typeof userInfo?.refreshToken === "string" ? userInfo.refreshToken : "",
      realName: String(userInfo?.realName) === "true",
      ...(claims?.userId ? { userId: claims.userId } : {}),
      ...(claims?.userName ? { userName: claims.userName } : {}),
    };
  }

  private async request(
    url: string,
    init: { headers?: Record<string, string> },
  ): Promise<{ status: number; body: string }> {
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: "GET",
        headers: init.headers,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      const isTimeout = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
      throw new DevecoAccountError(
        isTimeout ? "deveco_login_timeout" : "deveco_login_failed",
        isTimeout ? "华为授权服务响应超时，请稍后重试。" : "无法连接华为授权服务，请检查网络。",
        { cause: error },
      );
    }
    const body = await response.text();
    return { status: response.status, body };
  }

  private closeServer(session: PendingLoginSession): Promise<void> {
    if (session.timer) {
      clearTimeout(session.timer);
      session.timer = undefined;
    }
    const serverV6 = session.serverV6;
    session.serverV6 = undefined;
    if (serverV6) {
      try {
        serverV6.close();
        serverV6.closeAllConnections?.();
      } catch {
        // 关闭失败不影响主监听释放
      }
    }
    const server = session.server;
    session.server = undefined;
    if (!server) return Promise.resolve();
    return new Promise((resolve) => {
      server.close(() => resolve());
      // 已建立的 keep-alive 连接可能让 close 回调迟迟不触发，兜底释放句柄
      server.closeAllConnections?.();
    });
  }
}
