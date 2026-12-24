import { startCall } from "./llm-call-observer.js";
import { isIP } from "node:net";
import {
  buildProviderModelsUrl,
  normalizeBaseUrl,
  parseOpenAiCompatibleModelsPayload,
  VOUCHER_CLAUDE_PROVIDER_ID,
  VOUCHER_PROVIDER_ID,
  type OpenAiCompatibleProviderConfig,
} from "./provider-config.js";
import type { UnifiedProviderConfigService } from "./unified-provider-config-service.js";

const REQUEST_TIMEOUT_MS = 12_000;
const MAX_RESPONSE_BYTES = 512 * 1024;
const MAX_REDEMPTION_BYTES = 32 * 1024;
const MAX_KEY_LENGTH = 4096;
const TOKENZ_CLAUDE_BASE_URL = "https://tokenz.vip";
const DEFAULT_VOUCHER_RELAY_BASE_URL = `${TOKENZ_CLAUDE_BASE_URL}/v1`;
const DEFAULT_TOKENZ_CLAUDE_MODEL = "claude-sonnet-4-6";
const OFFICIAL_REDEMPTION_URL = "https://relay.rcodex.org/relay/vouchers/redeem";

const errors = {
  VOUCHER_BUSY: [409, "中转站配置正在使用或更新，请稍后重试"],
  VOUCHER_INVALID: [400, "体验码无效，请核对后重试"],
  VOUCHER_EXPIRED: [409, "体验码已到期，请使用新的体验码或 Key"],
  VOUCHER_SERVICE_UNAVAILABLE: [503, "体验码兑换服务暂不可用，请稍后重试"],
  RATE_LIMITED: [429, "体验码兑换请求过于频繁，请稍后重试"],
  UPGRADE_KEY_INVALID: [400, "API Key 校验未通过，请确认有效后重试（原配置未受影响）"],
  UPGRADE_KEY_UNREACHABLE: [502, "无法连接中转站验证该 Key，请检查网络后重试（原配置未受影响）"],
  provider_config_save_failed: [503, "配置保存失败，请检查服务端配置后重试"],
  provider_runtime_apply_failed: [503, "配置已保存，但运行环境暂未更新，请稍后重试"],
} as const;

export class VoucherError extends Error {
  readonly status: number;

  constructor(readonly code: keyof typeof errors, readonly saved = false) {
    super(errors[code][1]);
    this.status = errors[code][0];
  }
}

interface VoucherStatus {
  configured: boolean;
  mode: "unactivated" | "trial_encrypted" | "personal_key";
  trial?: { label?: string; expiresAt: string; expired: boolean };
  providerId?: typeof VOUCHER_PROVIDER_ID;
  baseUrl: string;
  modelCount?: number;
  defaultModel?: string;
  portal: { topupUrl: string; tokenUrl: string };
}

interface VoucherServiceOptions {
  relayBaseUrl?: string;
  providers: UnifiedProviderConfigService;
  withProviderMutation: <Result>(operation: () => Promise<Result>) => Promise<Result>;
  applyProvider: (provider: OpenAiCompatibleProviderConfig) => Promise<unknown>;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export class VoucherService {
  private mutating = false;
  private readonly relayBaseUrl: string;

  constructor(private readonly options: VoucherServiceOptions) {
    this.relayBaseUrl = options.relayBaseUrl ?? DEFAULT_VOUCHER_RELAY_BASE_URL;
  }

  status(): VoucherStatus {
    return this.describe(this.currentProvider());
  }

  async upgradeKey(apiKey: unknown, refreshModels: unknown = true) {
    const normalized = typeof apiKey === "string" ? apiKey.trim() : "";
    const code = normalized.replace(/\s+/g, "");
    const encrypted = code.startsWith("RCX1.");
    if (encrypted && (code.length > MAX_KEY_LENGTH || !/^RCX1\.[A-Za-z0-9_-]+$/.test(code))) {
      throw new VoucherError("VOUCHER_INVALID");
    }
    // 拦截误粘贴的含星号脱敏 Key，避免发往上游中转站产生无意义 401 请求。
    if ((!encrypted && (normalized.length > MAX_KEY_LENGTH || normalized.includes("*") || !/^sk-[\x21-\x7e]+$/.test(normalized))) || typeof refreshModels !== "boolean") {
      throw new VoucherError("UPGRADE_KEY_INVALID");
    }
    if (this.mutating) throw new VoucherError("VOUCHER_BUSY");
    this.mutating = true;
    let saved: OpenAiCompatibleProviderConfig | undefined;
    try {
      const existing = this.currentProvider();
      const existingClaude = this.options.providers.getStored(VOUCHER_CLAUDE_PROVIDER_ID);
      this.options.providers.assertVoucherProviderWritable();
      const relayUrl = normalizeBaseUrl(this.relayBaseUrl);
      const voucher = encrypted ? await this.redeem(code, relayUrl) : undefined;
      const baseUrl = voucher?.baseUrl ?? (existing?.baseUrl ? normalizeBaseUrl(existing.baseUrl) : relayUrl);
      const key = voucher?.apiKey ?? normalized;
      const allowFallback = Boolean(voucher?.models?.length);
      const verifiedModels = await this.verifyKey(baseUrl, key, allowFallback);
      const keepModels = !voucher && !refreshModels && Boolean(existing?.models.length);
      const models = keepModels && existing ? existing.models : verifiedModels.length ? verifiedModels : voucher?.models ?? [];
      const preferred = voucher ? voucher.defaultModel : existing?.defaultModel;
      const defaultModel = preferred && (keepModels || models.includes(preferred)) ? preferred : models[0];
      const managedClaude = existingClaude?.type === "claude-code" && existingClaude.voucherMeta ? existingClaude : undefined;
      const claudeModel = managedClaude?.defaultModel
        || [preferred, ...verifiedModels, ...(voucher?.models ?? [])].find(isClaudeModel)
        || DEFAULT_TOKENZ_CLAUDE_MODEL;
      // 只在兑换或更新已管理项时探测 Claude；不从 Relay 响应推导凭据发送地址。
      const claude = (voucher || managedClaude) && relayUrl === DEFAULT_VOUCHER_RELAY_BASE_URL
        && baseUrl === DEFAULT_VOUCHER_RELAY_BASE_URL
        && await this.verifyClaudeKey(key, claudeModel)
        ? { baseUrl: TOKENZ_CLAUDE_BASE_URL, model: claudeModel }
        : undefined;

      return await this.options.withProviderMutation(async () => {
        // 远端验证期间若有其他入口修改 Provider，丢弃此次结果，避免覆盖较新的配置。
        if (existing !== this.currentProvider() || existingClaude !== this.options.providers.getStored(VOUCHER_CLAUDE_PROVIDER_ID)) {
          throw new VoucherError("VOUCHER_BUSY");
        }
        if (voucher && voucher.expiresAt <= Math.floor(Date.now() / 1000)) throw new VoucherError("VOUCHER_EXPIRED");
        const provider = this.options.providers.saveVoucherProvider({
          baseUrl, apiKey: key, models, defaultModel, enabled: true,
          modelsSource: keepModels ? existing?.modelsSource : verifiedModels.length ? "remote" : "manual",
        }, voucher ? {
          mode: "trial_encrypted", label: voucher.label, expiresAt: new Date(voucher.expiresAt * 1000).toISOString(),
        } : { mode: "personal_key" }, claude);
        saved = provider;
        await this.options.applyProvider(provider);
        return {
          ...this.describe(provider, relayUrl),
          ok: true as const,
          configured: true as const,
          providerId: VOUCHER_PROVIDER_ID,
        };
      });
    } catch (error) {
      if (saved) throw new VoucherError("provider_runtime_apply_failed", true);
      if (error instanceof VoucherError) throw error;
      if (error instanceof Error && ["codex_provider_runtime_busy", "codex_provider_runtime_changing"].includes(error.message)) {
        throw new VoucherError("VOUCHER_BUSY");
      }
      throw new VoucherError("provider_config_save_failed");
    } finally {
      this.mutating = false;
    }
  }

  private currentProvider(): OpenAiCompatibleProviderConfig | undefined {
    const provider = this.options.providers.getStored(VOUCHER_PROVIDER_ID);
    return provider?.type === "openai-compatible" ? provider : undefined;
  }

  private describe(provider: OpenAiCompatibleProviderConfig | undefined, relayUrl = normalizeBaseUrl(this.relayBaseUrl)): VoucherStatus {
    const baseUrl = provider?.baseUrl || relayUrl;
    const configured = Boolean(provider?.baseUrl && provider.apiKey?.trim());
    const meta = configured ? provider?.voucherMeta : undefined;
    const portalUrl = (pathname: string) => {
      const url = new URL(pathname, relayUrl);
      url.search = "aff=rcodex&utm_source=rcodex_console";
      return url.toString();
    };
    return {
      configured,
      mode: configured ? meta?.mode ?? "personal_key" : "unactivated",
      ...(meta?.mode === "trial_encrypted" ? {
        trial: { label: meta.label, expiresAt: meta.expiresAt, expired: Date.parse(meta.expiresAt) <= Date.now() },
      } : {}),
      baseUrl,
      ...(provider ? {
        providerId: VOUCHER_PROVIDER_ID, modelCount: provider.models.length, defaultModel: provider.defaultModel,
      } : {}),
      portal: { topupUrl: portalUrl("/topup"), tokenUrl: portalUrl("/token") },
    };
  }

  private async redeem(code: string, modelBaseUrl: string) {
    try {
      const response = await (this.options.fetch ?? fetch)(OFFICIAL_REDEMPTION_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(this.options.timeoutMs ?? REQUEST_TIMEOUT_MS),
      });
      const payload = await readJsonPayload(response, MAX_REDEMPTION_BYTES);
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error();
      if (!response.ok) {
        if ("error" in payload) {
          if (response.status === 400 && payload.error === "VOUCHER_INVALID") throw new VoucherError("VOUCHER_INVALID");
          if (response.status === 409 && payload.error === "VOUCHER_EXPIRED") throw new VoucherError("VOUCHER_EXPIRED");
          if (response.status === 429 && payload.error === "RATE_LIMITED") throw new VoucherError("RATE_LIMITED");
        }
        throw new Error();
      }
      const { apiKey, baseUrl, expiresAt, label, models, defaultModel } = payload as Record<string, unknown>;
      if (typeof apiKey !== "string" || apiKey.length > 512 || apiKey.includes("*") || !/^sk-[\x21-\x7e]+$/.test(apiKey)
        || typeof expiresAt !== "number" || !Number.isSafeInteger(expiresAt) || expiresAt <= 0 || expiresAt > 253402300799
        || (label !== undefined && !validVoucherText(label, 48))
        || (models !== undefined && (!Array.isArray(models) || models.length > 128 || !models.every((model) => validVoucherText(model, 256))))
        || (defaultModel !== undefined && !validVoucherText(defaultModel, 256))) throw new Error();
      const endpoint = normalizeBaseUrl(baseUrl);
      const url = new URL(endpoint);
      const hostname = url.hostname.replace(/\.$/, "");
      // 兑换凭据仅可发送到预先配置的模型中转站，不能随兑换结果改换来源。
      if (url.protocol !== "https:" || url.origin !== new URL(modelBaseUrl).origin || isIP(hostname)
        || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(hostname)
        || /(?:^|\.)(localhost|local|internal|lan|home|test|invalid|onion|arpa)$/.test(hostname)) throw new Error();
      if (expiresAt <= Math.floor(Date.now() / 1000)) throw new VoucherError("VOUCHER_EXPIRED");
      return { apiKey, baseUrl: endpoint, expiresAt, label, models: models as string[] | undefined, defaultModel };
    } catch (error) {
      if (error instanceof VoucherError) throw error;
      throw new VoucherError("VOUCHER_SERVICE_UNAVAILABLE");
    }
  }

  private async verifyKey(baseUrl: string, apiKey: string, allowFallback: boolean): Promise<string[]> {
    try {
      const request = this.options.fetch ?? fetch;
      const response = await request(buildProviderModelsUrl(baseUrl), {
        headers: { Authorization: `Bearer ${apiKey}` },
        redirect: "error",
        signal: AbortSignal.timeout(this.options.timeoutMs ?? REQUEST_TIMEOUT_MS),
      });
      if (!response.ok) {
        void response.body?.cancel().catch(() => undefined);
        throw new VoucherError([400, 401, 403].includes(response.status) ? "UPGRADE_KEY_INVALID" : "UPGRADE_KEY_UNREACHABLE");
      }
      const payload = await readJsonPayload(response, MAX_RESPONSE_BYTES);
      const models = parseOpenAiCompatibleModelsPayload(payload);
      const emptyList = payload && typeof payload === "object" && "data" in payload
        && Array.isArray(payload.data) && payload.data.length === 0;
      if (!models.length && !(allowFallback && emptyList)) throw new VoucherError("UPGRADE_KEY_UNREACHABLE");
      return models;
    } catch (error) {
      if (error instanceof VoucherError) throw error;
      throw new VoucherError("UPGRADE_KEY_UNREACHABLE");
    }
  }

  private async verifyClaudeKey(apiKey: string, model: string): Promise<boolean> {
    const call = startCall({sourceType:"session",sourceLabel:"体验码验证",operation:"voucher_verify",locationDetail:"体验码 · 模型验证",
      runtimeEngine:"lightweight",provider:"claude-code"},model);
    try {
      const response = await (this.options.fetch ?? fetch)(`${TOKENZ_CLAUDE_BASE_URL}/v1/messages`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({ model, max_tokens: 1, messages: [{ role: "user", content: "Hi" }] }),
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(this.options.timeoutMs ?? REQUEST_TIMEOUT_MS),
      });
      if (!response.ok) {
        void response.body?.cancel().catch(() => undefined);
        return false;
      }
      const payload = await readJsonPayload(response, MAX_REDEMPTION_BYTES);
      call.usage((payload as {usage?:unknown} | null)?.usage);
      const valid = Boolean(payload && typeof payload === "object" && "type" in payload && payload.type === "message"
        && "role" in payload && payload.role === "assistant"
        && "content" in payload && Array.isArray(payload.content) && payload.content.length > 0);
      call.finish(valid ? undefined : "invalid_response");
      return valid;
    } catch {
      return false;
    } finally { call.finish("verification_failed"); }
  }
}

function isClaudeModel(value: unknown): value is string {
  return typeof value === "string" && /^claude-[a-z0-9][a-z0-9.-]{0,112}$/i.test(value);
}

function validVoucherText(value: unknown, maxLength: number): value is string {
  return typeof value === "string" && value.length <= maxLength && Boolean(value.trim()) && !/[\x00-\x1f\x7f]/.test(value);
}

async function readJsonPayload(response: Response, maxBytes: number): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) return undefined;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let text = "";
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > maxBytes) throw new Error();
      text += decoder.decode(chunk.value, { stream: true });
    }
  } catch (error) {
    void reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
  return JSON.parse(text + decoder.decode());
}
