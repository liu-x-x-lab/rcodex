import { AcpError } from "./acp/acp-profile.js";
import { parseAutoFailoverPolicyBody, type FailoverSelectionStrategy } from "./account-failover-coordinator.js";
import type {
  AntigravityAccountStatus,
  AntigravityPendingLogin,
  StartAntigravityLoginOptions,
} from "./antigravity-account-service.js";

const ACCOUNT_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;

interface AntigravityAccountHandler {
  getStatus(forceRefresh?: boolean): Promise<AntigravityAccountStatus>;
  startLogin(options?: StartAntigravityLoginOptions): Promise<AntigravityPendingLogin>;
  submitLoginCode(
    loginId: string,
    code: string,
    accountLabel?: string,
  ): Promise<{ ok: true; loggedIn: true; accountLabel?: string; accountId?: string }>;
  setAccountLabel?(label: string, accountId?: string): string | undefined;
  cancelLogin(loginId?: string): Promise<void>;
  switchAccount?(accountId: string): Promise<AntigravityAccountStatus>;
  removeAccount?(accountId: string): Promise<AntigravityAccountStatus>;
  refreshQuotas?(accountId?: string): Promise<AntigravityAccountStatus>;
  setAutoFailoverEnabled?(enabled: boolean): Promise<AntigravityAccountStatus>;
  setFailoverStrategy?(strategy: FailoverSelectionStrategy): Promise<AntigravityAccountStatus>;
  clearAccountCooldown?(accountId: string, scopeKey?: string): Promise<AntigravityAccountStatus>;
  logout(accountId?: string): Promise<void>;
}

const ANTIGRAVITY_ACCOUNT_ERRORS: Array<{
  pattern: RegExp;
  statusCode: number;
  error: string;
  message: string;
}> = [
  {
    pattern: /antigravity_provider_disabled/,
    statusCode: 409,
    error: "antigravity_provider_disabled",
    message: "Antigravity CLI 未启用，请先启用并保存配置后再试。",
  },
  {
    pattern: /antigravity_runtime_busy/,
    statusCode: 409,
    error: "antigravity_runtime_busy",
    message: "Antigravity CLI 正在执行任务，请结束当前任务后再修改登录状态。",
  },
  {
    pattern: /antigravity_account_limit_reached/,
    statusCode: 409,
    error: "antigravity_account_limit_reached",
    message: "Antigravity 账号槽位已达上限（最多 64 个），请先移除闲置账号后再试。",
  },
  {
    pattern: /antigravity_account_not_found/,
    statusCode: 404,
    error: "antigravity_account_not_found",
    message: "指定的 Antigravity 账号槽位不存在。",
  },
  {
    pattern: /antigravity_default_account_cannot_remove/,
    statusCode: 400,
    error: "antigravity_default_account_cannot_remove",
    message: "默认账号槽位不可移除，请使用退出登录清理凭据。",
  },
  {
    pattern: /antigravity_account_id_invalid/,
    statusCode: 400,
    error: "antigravity_account_id_invalid",
    message: "账号 ID 无效。",
  },
  {
    pattern: /antigravity_login_mode_invalid/,
    statusCode: 400,
    error: "antigravity_login_mode_invalid",
    message: "登录模式无效，仅支持 current 或 new。",
  },
  {
    pattern: /antigravity_not_installed/,
    statusCode: 503,
    error: "antigravity_not_installed",
    message: "未安装 Antigravity CLI，请先在 Provider 页面安装后重试。",
  },
  {
    pattern: /antigravity_login_session_expired/,
    statusCode: 409,
    error: "antigravity_login_session_expired",
    message: "登录授权会话已失效或超时，请重新发起授权。",
  },
  {
    pattern: /antigravity_login_submitting/,
    statusCode: 409,
    error: "antigravity_login_submitting",
    message: "正在验证授权码，请稍候。",
  },
  {
    pattern: /antigravity_login_code_invalid/,
    statusCode: 400,
    error: "antigravity_login_code_invalid",
    message: "授权码无效或已过期，请重新获取授权链接后再试。",
  },
  {
    pattern: /antigravity_account_label_invalid/,
    statusCode: 400,
    error: "antigravity_account_label_invalid",
    message: "账号备注需为单行文本且不超过 64 个字符。",
  },
  {
    pattern: /antigravity_login_start_timeout|antigravity_login_submit_timeout/,
    statusCode: 504,
    error: "antigravity_account_timeout",
    message: "Antigravity 授权操作超时，请稍后重试。",
  },
  {
    pattern: /antigravity_login_start_failed|antigravity_login_failed/,
    statusCode: 502,
    error: "antigravity_login_failed",
    message: "Antigravity 授权失败，请重试。",
  },
];

function mapAntigravityAccountError(error: unknown): { statusCode: number; body: Record<string, unknown> } {
  if (error instanceof AcpError) {
    const statusCode = error.code === "missing"
      ? 503
      : error.code === "busy"
        ? 409
        : error.code === "timeout"
          ? 504
          : 502;
    return { statusCode, body: { error: `antigravity_${error.code}`, message: error.message } };
  }
  const text = error instanceof Error ? `${error.name} ${error.message}` : String(error ?? "");
  for (const entry of ANTIGRAVITY_ACCOUNT_ERRORS) {
    if (entry.pattern.test(text)) {
      return { statusCode: entry.statusCode, body: { error: entry.error, message: entry.message } };
    }
  }
  return {
    statusCode: 502,
    body: { error: "antigravity_account_unavailable", message: "Antigravity 账号服务暂不可用，请稍后重试。" },
  };
}

function parseOptionalAccountId(value: unknown): { ok: true; accountId?: string } | { ok: false } {
  if (value === undefined) return { ok: true };
  if (typeof value !== "string") return { ok: false };
  const trimmed = value.trim();
  if (!trimmed || !ACCOUNT_ID_PATTERN.test(trimmed)) return { ok: false };
  return { ok: true, accountId: trimmed };
}

function parseRequiredAccountId(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return ACCOUNT_ID_PATTERN.test(trimmed) ? trimmed : undefined;
}

export async function handleAntigravityAccountRoute(
  input: {
    method: string;
    pathname: string;
    searchParams?: URLSearchParams;
    readBody?: () => Promise<unknown>;
  },
  dependencies: {
    getProvider: (id: string) => { type: string; enabled?: boolean } | undefined;
    accountService: AntigravityAccountHandler;
  },
): Promise<{ statusCode: number; body: Record<string, unknown> } | undefined> {
  const match = input.pathname.match(
    /^\/providers\/([^/]+)\/antigravity-account(?:\/(login|submit|cancel|logout|label|switch|remove|refresh-quotas|auto-failover|clear-cooldown))?$/,
  );
  if (!match) return undefined;

  let id: string;
  try {
    id = decodeURIComponent(match[1]);
  } catch {
    return { statusCode: 404, body: { error: "provider_not_found" } };
  }
  const provider = dependencies.getProvider(id);
  if (!provider) return { statusCode: 404, body: { error: "provider_not_found" } };
  if (provider.type !== "antigravity") {
    return {
      statusCode: 400,
      body: { error: "antigravity_provider_required", message: "此操作仅用于 Antigravity CLI。" },
    };
  }

  const action = match[2];
  try {
    if (provider.enabled === false) {
      throw new Error("antigravity_provider_disabled");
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
      const body = await input.readBody?.() as {
        mode?: unknown;
        accountId?: unknown;
        accountLabel?: unknown;
      } | undefined;
      if (body?.mode !== undefined && body.mode !== "current" && body.mode !== "active" && body.mode !== "new") {
        throw new Error("antigravity_login_mode_invalid");
      }
      const normalizedMode = body?.mode === "active" ? "current" : body?.mode;
      const parsedId = parseOptionalAccountId(body?.accountId);
      if (!parsedId.ok) {
        throw new Error("antigravity_account_id_invalid");
      }
      const hasOptions = normalizedMode !== undefined
        || parsedId.accountId !== undefined
        || typeof body?.accountLabel === "string";
      const login = hasOptions
        ? await dependencies.accountService.startLogin({
            ...(normalizedMode ? { mode: normalizedMode } : {}),
            ...(parsedId.accountId ? { accountId: parsedId.accountId } : {}),
            ...(typeof body?.accountLabel === "string" ? { accountLabel: body.accountLabel } : {}),
          })
        : await dependencies.accountService.startLogin();
      return { statusCode: 200, body: login as unknown as Record<string, unknown> };
    }
    if (action === "submit") {
      const body = await input.readBody?.() as { loginId?: unknown; code?: unknown; accountLabel?: unknown } | undefined;
      const loginId = typeof body?.loginId === "string" ? body.loginId.trim() : "";
      const code = typeof body?.code === "string" ? body.code.trim() : "";
      const accountLabel = typeof body?.accountLabel === "string" ? body.accountLabel : undefined;
      if (!loginId || loginId.length > 128) {
        return {
          statusCode: 400,
          body: { error: "invalid_login_id", message: "登录授权会话无效，请重新发起授权。" },
        };
      }
      if (!code || code.length > 4096 || /[\r\n]/.test(code)) {
        return {
          statusCode: 400,
          body: { error: "antigravity_login_code_invalid", message: "请粘贴完整的授权码或授权落地页链接。" },
        };
      }
      const result = await dependencies.accountService.submitLoginCode(loginId, code, accountLabel);
      return { statusCode: 200, body: result };
    }
    if (action === "label") {
      const body = await input.readBody?.() as { accountLabel?: unknown; accountId?: unknown } | undefined;
      const raw = typeof body?.accountLabel === "string" ? body.accountLabel : "";
      const parsedId = parseOptionalAccountId(body?.accountId);
      if (!parsedId.ok) {
        throw new Error("antigravity_account_id_invalid");
      }
      const saved = parsedId.accountId !== undefined
        ? dependencies.accountService.setAccountLabel?.(raw, parsedId.accountId)
        : dependencies.accountService.setAccountLabel?.(raw);
      return {
        statusCode: 200,
        body: {
          ok: true,
          ...(saved ? { accountLabel: saved } : {}),
          ...(parsedId.accountId ? { accountId: parsedId.accountId } : {}),
        },
      };
    }
    if (action === "switch") {
      const body = await input.readBody?.() as { accountId?: unknown } | undefined;
      const accountId = parseRequiredAccountId(body?.accountId);
      if (!accountId) {
        throw new Error("antigravity_account_id_invalid");
      }
      if (!dependencies.accountService.switchAccount) {
        return { statusCode: 501, body: { error: "antigravity_switch_unsupported" } };
      }
      const status = await dependencies.accountService.switchAccount(accountId);
      return { statusCode: 200, body: { ok: true, ...(status as unknown as Record<string, unknown>) } };
    }
    if (action === "remove") {
      const body = await input.readBody?.() as { accountId?: unknown } | undefined;
      const accountId = parseRequiredAccountId(body?.accountId);
      if (!accountId) {
        throw new Error("antigravity_account_id_invalid");
      }
      if (!dependencies.accountService.removeAccount) {
        return { statusCode: 501, body: { error: "antigravity_remove_unsupported" } };
      }
      const status = await dependencies.accountService.removeAccount(accountId);
      return { statusCode: 200, body: { ok: true, ...(status as unknown as Record<string, unknown>) } };
    }
    if (action === "refresh-quotas") {
      const body = await input.readBody?.() as { accountId?: unknown } | undefined;
      const parsedId = parseOptionalAccountId(body?.accountId);
      if (!parsedId.ok) {
        throw new Error("antigravity_account_id_invalid");
      }
      if (!dependencies.accountService.refreshQuotas) {
        return { statusCode: 501, body: { error: "antigravity_refresh_quotas_unsupported" } };
      }
      const status = parsedId.accountId !== undefined
        ? await dependencies.accountService.refreshQuotas(parsedId.accountId)
        : await dependencies.accountService.refreshQuotas();
      return { statusCode: 200, body: status as unknown as Record<string, unknown> };
    }
    if (action === "auto-failover") {
      if (!dependencies.accountService.setAutoFailoverEnabled) {
        return { statusCode: 501, body: { error: "antigravity_auto_failover_unsupported" } };
      }
      const parsed = parseAutoFailoverPolicyBody(await input.readBody?.());
      if (!parsed.ok) {
        return { statusCode: 400, body: { error: "invalid_request", message: parsed.message } };
      }
      if (parsed.strategy !== undefined && !dependencies.accountService.setFailoverStrategy) {
        return { statusCode: 501, body: { error: "antigravity_failover_strategy_unsupported" } };
      }
      let status = parsed.enabled !== undefined
        ? await dependencies.accountService.setAutoFailoverEnabled(parsed.enabled)
        : undefined;
      if (parsed.strategy !== undefined && dependencies.accountService.setFailoverStrategy) {
        status = await dependencies.accountService.setFailoverStrategy(parsed.strategy);
      }
      return { statusCode: 200, body: { ok: true, ...(status as unknown as Record<string, unknown>) } };
    }
    if (action === "clear-cooldown") {
      if (!dependencies.accountService.clearAccountCooldown) {
        return { statusCode: 501, body: { error: "antigravity_clear_cooldown_unsupported" } };
      }
      const body = await input.readBody?.() as { accountId?: unknown; scopeKey?: unknown } | undefined;
      const accountId = parseRequiredAccountId(body?.accountId);
      if (!accountId) {
        throw new Error("antigravity_account_id_invalid");
      }
      const scopeKey = typeof body?.scopeKey === "string" && body.scopeKey.trim()
        ? body.scopeKey.trim().slice(0, 64)
        : undefined;
      const status = await dependencies.accountService.clearAccountCooldown(accountId, scopeKey);
      return { statusCode: 200, body: { ok: true, ...(status as unknown as Record<string, unknown>) } };
    }
    if (action === "cancel") {
      const body = await input.readBody?.() as { loginId?: unknown } | undefined;
      const loginId = typeof body?.loginId === "string" && body.loginId.trim().length <= 128
        ? body.loginId.trim()
        : undefined;
      await dependencies.accountService.cancelLogin(loginId);
      return { statusCode: 200, body: { ok: true } };
    }
    const body = await input.readBody?.() as { accountId?: unknown } | undefined;
    const parsedId = parseOptionalAccountId(body?.accountId);
    if (!parsedId.ok) {
      throw new Error("antigravity_account_id_invalid");
    }
    if (parsedId.accountId !== undefined) {
      await dependencies.accountService.logout(parsedId.accountId);
    } else {
      await dependencies.accountService.logout();
    }
    return { statusCode: 200, body: { ok: true } };
  } catch (error) {
    return mapAntigravityAccountError(error);
  }
}
