/**
 * DevEco Code 账号路由：登录、提交回调、取消、退出与续期。
 * 路径与 Antigravity / 官方 Codex 账号保持一致，前端可以复用同一套交互。
 */
import {
  DevecoAccountError,
  type DevecoAccountStatus,
  type DevecoPendingLogin,
} from "./deveco-account-service.js";

interface DevecoAccountHandler {
  getStatus(forceRefresh?: boolean): Promise<DevecoAccountStatus>;
  startLogin(): Promise<DevecoPendingLogin>;
  submitCallback(loginId: string, raw: string): Promise<DevecoAccountStatus>;
  cancelLogin(loginId?: string): void;
  logout(): Promise<void>;
  refresh(): Promise<DevecoAccountStatus>;
}

const DEVECO_ACCOUNT_ROUTE = /^\/providers\/([^/]+)\/deveco-account(?:\/(login|submit|cancel|logout|refresh))?$/;
const MAX_LOGIN_ID_LENGTH = 128;
const MAX_CODE_INPUT_LENGTH = 4096;

const DEVECO_ERROR_MESSAGES: Record<string, { statusCode: number; message: string }> = {
  deveco_provider_disabled: { statusCode: 409, message: "DevEco Code 未启用，请先启用并保存配置后再试。" },
  deveco_login_in_progress: { statusCode: 409, message: "已有 DevEco Code 授权正在进行，请先完成或取消当前授权。" },
  deveco_login_session_missing: { statusCode: 404, message: "当前没有待完成的 DevEco Code 授权，请重新发起登录。" },
  deveco_login_session_expired: { statusCode: 409, message: "DevEco Code 授权已失效或超时，请重新发起登录。" },
  deveco_login_code_invalid: { statusCode: 400, message: "回调链接无效，请粘贴浏览器地址栏里的完整回调链接。" },
  deveco_login_code_stale: { statusCode: 409, message: "这条回调链接来自更早的授权，请重新打开当前页面上的授权链接完成登录。" },
  deveco_login_cancelled: { statusCode: 409, message: "DevEco Code 授权已取消。" },
  deveco_login_region_unsupported: { statusCode: 400, message: "当前仅支持中国站点华为账号登录 DevEco Code。" },
  deveco_login_timeout: { statusCode: 504, message: "华为授权服务响应超时，请稍后重试。" },
  deveco_login_failed: { statusCode: 502, message: "DevEco Code 授权失败，请重试。" },
  deveco_not_logged_in: { statusCode: 400, message: "DevEco Code 尚未登录，请先完成授权。" },
  deveco_token_clear_failed: { statusCode: 500, message: "清理 DevEco Code 登录凭据失败，请稍后重试。" },
  deveco_not_installed: { statusCode: 503, message: "未检测到 DevEco Code CLI，请先在 Provider 页面安装后再试。" },
};

function mapDevecoAccountError(error: unknown): { statusCode: number; body: Record<string, unknown> } {
  if (error instanceof DevecoAccountError) {
    const mapped = DEVECO_ERROR_MESSAGES[error.code];
    if (mapped) {
      // deveco_login_failed 的 message 由服务端按华为侧实际返回拼装，直接透出便于用户自助判断
      const message = error.code === "deveco_login_failed" && error.message && error.message !== error.code
        ? error.message
        : mapped.message;
      return {
        statusCode: mapped.statusCode,
        body: { error: error.code, message },
      };
    }
    return {
      statusCode: 502,
      body: { error: error.code, message: "DevEco Code 账号服务暂不可用，请稍后重试。" },
    };
  }
  return {
    statusCode: 502,
    body: { error: "deveco_account_unavailable", message: "DevEco Code 账号服务暂不可用，请稍后重试。" },
  };
}

function normalizeLoginId(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_LOGIN_ID_LENGTH) return undefined;
  return trimmed;
}

/** 处理 `/providers/:id/deveco-account` 系列请求；不属于本路由时返回 undefined。 */
export async function handleDevecoAccountRoute(
  input: {
    method: string;
    pathname: string;
    searchParams?: URLSearchParams;
    readBody?: () => Promise<unknown>;
  },
  dependencies: {
    getProvider: (id: string) => { type: string; enabled?: boolean } | undefined;
    accountService: DevecoAccountHandler;
  },
): Promise<{ statusCode: number; body: Record<string, unknown> } | undefined> {
  const match = input.pathname.match(DEVECO_ACCOUNT_ROUTE);
  if (!match) return undefined;

  let id: string;
  try {
    id = decodeURIComponent(match[1]!);
  } catch {
    return { statusCode: 404, body: { error: "provider_not_found" } };
  }
  const provider = dependencies.getProvider(id);
  if (!provider) return { statusCode: 404, body: { error: "provider_not_found" } };
  if (provider.type !== "deveco-code") {
    return {
      statusCode: 400,
      body: { error: "deveco_provider_required", message: "此操作仅用于 DevEco Code。" },
    };
  }

  const action = match[2];
  try {
    if (provider.enabled === false) {
      throw new DevecoAccountError("deveco_provider_disabled");
    }
    if (input.method === "GET" && !action) {
      const forceRefresh = input.searchParams?.get("refresh") === "1"
        || input.searchParams?.get("refresh") === "true";
      const status = await dependencies.accountService.getStatus(forceRefresh);
      return { statusCode: 200, body: status as unknown as Record<string, unknown> };
    }
    if (input.method !== "POST" || !action) {
      return { statusCode: 405, body: { error: "method_not_allowed" } };
    }

    if (action === "login") {
      const login = await dependencies.accountService.startLogin();
      return { statusCode: 200, body: login as unknown as Record<string, unknown> };
    }

    if (action === "submit") {
      const body = await input.readBody?.() as { loginId?: unknown; code?: unknown; url?: unknown } | undefined;
      const loginId = normalizeLoginId(body?.loginId);
      if (!loginId) {
        throw new DevecoAccountError("deveco_login_session_expired");
      }
      const rawCode = typeof body?.code === "string"
        ? body.code
        : typeof body?.url === "string"
          ? body.url
          : "";
      const code = rawCode.trim();
      if (!code || code.length > MAX_CODE_INPUT_LENGTH) {
        throw new DevecoAccountError("deveco_login_code_invalid");
      }
      const status = await dependencies.accountService.submitCallback(loginId, code);
      return { statusCode: 200, body: { ok: true, ...(status as unknown as Record<string, unknown>) } };
    }

    if (action === "cancel") {
      const body = await input.readBody?.() as { loginId?: unknown } | undefined;
      dependencies.accountService.cancelLogin(normalizeLoginId(body?.loginId));
      return { statusCode: 200, body: { ok: true } };
    }

    if (action === "logout") {
      await dependencies.accountService.logout();
      return { statusCode: 200, body: { ok: true } };
    }

    const status = await dependencies.accountService.refresh();
    return { statusCode: 200, body: { ok: true, ...(status as unknown as Record<string, unknown>) } };
  } catch (error) {
    return mapDevecoAccountError(error);
  }
}
