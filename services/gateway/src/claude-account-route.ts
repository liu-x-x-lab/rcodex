/** Claude Code 账号路由：状态、登录、提交授权码、取消与退出，路径形态与其他账号路由一致。 */
import {
  ClaudeAccountError,
  type ClaudeAccountErrorCode,
  type ClaudeAccountService,
} from "./claude-account-service.js";
import { claudeRuntimeConfigFromProvider } from "./claude-code-config.js";
import type { StoredProviderConfig } from "./provider-config.js";

type ClaudeAccountHandler = Pick<
  ClaudeAccountService,
  "getStatus" | "startLogin" | "submitCode" | "cancelLogin" | "logout"
>;

const CLAUDE_ACCOUNT_ROUTE = /^\/providers\/([^/]+)\/claude-account(?:\/(login|submit|cancel|logout))?$/;
const MAX_LOGIN_ID_LENGTH = 128;
const MAX_CODE_LENGTH = 4096;

const ERRORS: Record<ClaudeAccountErrorCode, { statusCode: number; message: string }> = {
  claude_not_installed: { statusCode: 503, message: "未检测到 Claude Code，请先安装运行时后再试。" },
  claude_provider_disabled: { statusCode: 409, message: "Claude Code 未启用，请先启用并保存配置后再试。" },
  claude_custom_endpoint: { statusCode: 409, message: "当前配置了自定义 Base URL，请清空并保存后再登录 Claude 账号。" },
  claude_login_in_progress: { statusCode: 409, message: "已有 Claude 授权正在进行，请先完成或取消当前授权。" },
  claude_login_session_expired: { statusCode: 409, message: "Claude 授权已失效或超时，请重新发起登录。" },
  claude_login_code_invalid: { statusCode: 400, message: "授权码无效，请粘贴授权页面显示的完整授权码。" },
  claude_login_failed: { statusCode: 502, message: "Claude 授权失败，请重新发起登录并使用新的授权码。" },
  claude_login_timeout: { statusCode: 504, message: "Claude 授权响应超时，请稍后重试。" },
  claude_logout_failed: { statusCode: 502, message: "退出 Claude 登录失败，请稍后重试。" },
  claude_status_failed: { statusCode: 502, message: "暂时无法读取 Claude 登录状态，请重试。" },
};

function readText(body: unknown, key: string, maxLength: number): string | undefined {
  if (!body || typeof body !== "object") return undefined;
  const value = (body as Record<string, unknown>)[key];
  const text = typeof value === "string" ? value.trim() : "";
  return text && text.length <= maxLength ? text : undefined;
}

/** 处理 `/providers/:id/claude-account` 系列请求；不属于本路由时返回 undefined。 */
export async function handleClaudeAccountRoute(
  input: {
    method: string;
    pathname: string;
    searchParams?: URLSearchParams;
    readBody: () => Promise<unknown>;
  },
  dependencies: {
    getProvider: (id: string) => StoredProviderConfig | undefined;
    accountService: ClaudeAccountHandler;
  },
): Promise<{ statusCode: number; body: object } | undefined> {
  const match = input.pathname.match(CLAUDE_ACCOUNT_ROUTE);
  if (!match) return undefined;

  let id: string;
  try {
    id = decodeURIComponent(match[1]!);
  } catch {
    return { statusCode: 404, body: { error: "provider_not_found" } };
  }
  const provider = dependencies.getProvider(id);
  if (!provider) return { statusCode: 404, body: { error: "provider_not_found" } };
  if (provider.type !== "claude-code") {
    return { statusCode: 400, body: { error: "claude_provider_required", message: "此操作仅用于 Claude Code。" } };
  }

  const action = match[2];
  if (input.method !== (action ? "POST" : "GET")) {
    return { statusCode: 405, body: { error: "method_not_allowed" } };
  }

  const service = dependencies.accountService;
  const target = { providerId: id, config: claudeRuntimeConfigFromProvider(provider) };
  try {
    if (!provider.enabled) throw new ClaudeAccountError("claude_provider_disabled");
    switch (action) {
      case "login":
        return { statusCode: 200, body: await service.startLogin(target) };
      case "submit": {
        const body = await input.readBody();
        const loginId = readText(body, "loginId", MAX_LOGIN_ID_LENGTH);
        if (!loginId) throw new ClaudeAccountError("claude_login_session_expired");
        const code = readText(body, "code", MAX_CODE_LENGTH);
        if (!code) throw new ClaudeAccountError("claude_login_code_invalid");
        return { statusCode: 200, body: await service.submitCode(target, loginId, code) };
      }
      case "cancel":
        service.cancelLogin(target, readText(await input.readBody(), "loginId", MAX_LOGIN_ID_LENGTH));
        return { statusCode: 200, body: { ok: true } };
      case "logout":
        return { statusCode: 200, body: await service.logout(target) };
      default:
        return {
          statusCode: 200,
          body: await service.getStatus(target, input.searchParams?.get("refresh") === "1"),
        };
    }
  } catch (error) {
    if (!(error instanceof ClaudeAccountError)) throw error;
    const mapped = ERRORS[error.code];
    return { statusCode: mapped.statusCode, body: {
      error: error.code,
      message: mapped.message,
    } };
  }
}
