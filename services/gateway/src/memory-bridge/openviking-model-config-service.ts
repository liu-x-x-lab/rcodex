import { z } from "zod";
import type { TaskBotCuratorProviderAccess } from "../taskbot-memory-curator.js";
import type { StoredProviderConfig } from "../provider-config.js";
import type { OpenVikingConfig, OpenVikingConfigSource } from "./memory-bridge-types.js";
import {
  OpenVikingAdminClient,
  conflict,
  invalidConfig,
  modelRows,
  parseObserver,
  publicModels,
  redactSecrets,
  row,
} from "./openviking-admin-client.js";
import { SystemComponentValidationError } from "./system-components-store.js";

const name = z.string().trim().min(1).max(256);
const revision = z.string().trim().min(1).max(512);
const common = {
  provider: name.optional(),
  model: name.optional(),
  apiBase: z.string().trim().max(1024).optional(),
  apiKeyMode: z.enum(["keep", "manual", "provider"]),
  apiKey: z.string().trim().max(8192).optional(),
  providerId: name.optional(),
};
const patchSchema = z.strictObject({
  revision,
  dryRun: z.boolean().default(true),
  restart: z.boolean().default(false),
  confirmEmbeddingRisk: z.boolean().default(false),
  vlm: z
    .strictObject({ ...common, temperature: z.number().min(0).max(2).optional(), thinking: z.boolean().optional() })
    .optional(),
  embedding: z.strictObject({ ...common, dimension: z.int().positive().optional() }).optional(),
});
type Patch = z.infer<typeof patchSchema>;
type Context = { config: OpenVikingConfig; source: OpenVikingConfigSource; version: string | null };
const poll = { pollIntervalMs: 1500, pollTimeoutMs: 45000 };

function eligible(p?: StoredProviderConfig): p is Extract<StoredProviderConfig, { type: "openai-compatible" }> {
  return !!p && p.enabled === true && p.type === "openai-compatible" && p.voucherMeta?.mode !== "trial_encrypted";
}
function endpoint(value: string) {
  if (!value || !URL.canParse(value)) return "";
  const url = new URL(value);
  return /^https?:$/.test(url.protocol) ? (url.origin + url.pathname).replace(/\/+$/, "") : "";
}
function presets(providers: StoredProviderConfig[], secrets: string[]) {
  const result = [];
  let bytes = 0;
  for (const p of providers) {
    if (!eligible(p)) continue;
    const baseUrl = endpoint(p.baseUrl);
    if (!baseUrl) continue;
    const item = {
      providerId: p.id,
      name: p.displayName,
      baseUrl,
      defaultModel: p.defaultModel,
      models: [...new Set((p.models ?? []).map((m) => m.trim()).filter(Boolean))].slice(0, 50),
      hasApiKey: !!p.apiKey?.trim(),
    };
    const json = JSON.stringify(item);
    if ([...secrets, p.apiKey].some((k) => k && json.includes(k))) continue;
    if (bytes + Buffer.byteLength(json) > 10000) break;
    bytes += Buffer.byteLength(json);
    result.push(item);
    if (result.length === 50) break;
  }
  return result;
}

function fields(data: NonNullable<Patch["vlm"] | Patch["embedding"]>, providers?: TaskBotCuratorProviderAccess) {
  const { apiKeyMode, apiKey, providerId, apiBase, ...rest } = data;
  const out: Record<string, unknown> = { ...rest };
  if (apiBase !== undefined) {
    if (
      apiBase &&
      (!endpoint(apiBase) || new URL(apiBase).username || new URL(apiBase).password || /[?#]/.test(apiBase))
    )
      invalidConfig("模型地址必须为不含凭据或查询参数的 HTTP 或 HTTPS 地址。");
    out.api_base = apiBase;
  }
  if (apiKeyMode === "provider") {
    const p = providerId ? providers?.get(providerId) : undefined;
    if (!eligible(p) || !endpoint(p.baseUrl) || (apiBase !== undefined && endpoint(apiBase) !== endpoint(p.baseUrl)))
      throw new SystemComponentValidationError("该模型商不可用或地址不匹配。", "provider_not_eligible");
    if (!p.apiKey?.trim() || /[*•]/.test(p.apiKey))
      throw new SystemComponentValidationError("该模型商尚未配置密钥。", "provider_api_key_missing");
    // 绑定密钥时同时绑定其服务地址，防止凭据被转发至任意模型端点。
    out.api_base = endpoint(p.baseUrl);
    out.api_key = p.apiKey.trim();
  } else if (apiKeyMode === "manual") {
    if (!apiKey || /[*•…]|^\[?redacted\]?$/i.test(apiKey)) invalidConfig("请填写新的模型密钥。");
    out.api_key = apiKey;
  }
  if (!Object.keys(out).length) invalidConfig("请至少修改一个模型字段。");
  return out;
}
function differs(a: Record<string, unknown>, b: Record<string, unknown>) {
  return ["provider", "model", "api_base", "dimension"].some((k) => {
    if (b[k] === undefined) return false;
    const old = a[k] ?? (k === "api_base" ? a.apiBase : k === "provider" ? a.backend : undefined);
    return k === "api_base" ? String(old ?? "").replace(/\/+$/, "") !== String(b[k]).replace(/\/+$/, "") : old !== b[k];
  });
}

export class OpenVikingModelConfigService {
  private busy = false;
  constructor(
    private current: () => Context,
    private providers?: TaskBotCuratorProviderAccess,
    private fetchImpl?: typeof fetch,
  ) {}

  async exclusive<T>(fn: () => Promise<T>) {
    if (this.busy)
      throw new SystemComponentValidationError("正在保存或重启，请稍后重试。", "openviking_operation_in_progress", 409);
    this.busy = true;
    try {
      return await fn();
    } finally {
      this.busy = false;
    }
  }

  async get() {
    const { config, source, version } = this.current();
    const secrets = [config.apiKey, config.rootApiKey].filter((v): v is string => !!v);
    const base = {
      ok: true,
      healthy: false,
      version: version ? redactSecrets(version, secrets) : null,
      connectionSource: source,
      credentialSource: config.rootApiKey ? "root_key" : "api_key",
      revision: null,
      pendingRestart: false,
      readonlyReason: null,
      runtime: null,
      file: null,
      providers: presets(this.providers?.list() ?? [], secrets),
    };
    if (!config.enabled || !config.baseUrl) return { ...base, accessMode: "disabled" };
    const client = new OpenVikingAdminClient(config, this.fetchImpl);
    const [file, runtime] = await Promise.allSettled([client.configAt("file"), client.configAt("runtime")]);
    const data = file.status === "fulfilled" ? file.value : null;
    // 文件响应可能包含完整 ov.conf，密钥仅用于本次脱敏，不进入任何缓存。
    const fileRows = modelRows(data);
    for (const m of [fileRows.vlm, fileRows.embedding]) {
      if (typeof m.api_key === "string" && !m.api_key.includes("*")) secrets.push(m.api_key);
    }
    const live = runtime.status === "fulfilled" ? runtime.value : {};
    const rows = modelRows(live);
    const hasRuntime = !!(rows.vlm.model || rows.embedding.model);
    let observed;
    // 两路均失联时直接结束，避免在重启轮询里再等一次完整超时。
    const unavailable = file.status === "rejected" && file.reason?.code === "openviking_unavailable";
    if (unavailable && runtime.status === "rejected") return { ...base, accessMode: "unavailable" };
    if (!rows.vlm.model || !rows.embedding.model) {
      try {
        observed = parseObserver(await client.observer(), secrets);
      } catch (e) {
        if (!(e instanceof SystemComponentValidationError)) throw e;
      }
    }
    const result = publicModels(live, secrets);
    const runtimeView = hasRuntime
      ? {
          ...result,
          parseMode: "structured",
          rawText: null,
          vlm: rows.vlm.model ? result.vlm : (observed?.vlm ?? result.vlm),
          embedding: rows.embedding.model ? result.embedding : (observed?.embedding ?? result.embedding),
        }
      : (observed ?? null);
    if (!data || typeof data.revision !== "string" || !data.revision) {
      const code = file.status === "rejected" ? file.reason?.code : undefined;
      const denied = code === "openviking_root_required";
      const unsupported = code === "openviking_admin_unsupported";
      return {
        ...base,
        healthy: !!runtimeView,
        runtime: runtimeView,
        accessMode: denied ? "readonly" : unsupported ? "unsupported" : "unavailable",
        readonlyReason: denied
          ? source === "env"
            ? "env_root_key_required"
            : "root_key_required"
          : unsupported
            ? "admin_api_unsupported"
            : null,
      };
    }
    const view = publicModels(data, secrets);
    const pendingRestart =
      typeof data.restart_required === "boolean"
        ? data.restart_required
        : hasRuntime && JSON.stringify(view) !== JSON.stringify(result);
    return {
      ...base,
      healthy: true,
      accessMode: data.form_readonly || data.writable === false ? "readonly" : "writable",
      revision: redactSecrets(data.revision, secrets),
      pendingRestart,
      file: view,
      runtime: runtimeView,
    };
  }

  restart(body: unknown) {
    return this.exclusive(async () => {
      const input = z.strictObject({ revision }).safeParse(body);
      if (!input.success) invalidConfig("缺少配置版本，请刷新。");
      await new OpenVikingAdminClient(this.current().config, this.fetchImpl).restart(input.data.revision);
      return { ok: true, accepted: true, ...poll };
    });
  }

  update(body: unknown) {
    return this.exclusive(async () => {
      const parsed = patchSchema.safeParse(body);
      if (!parsed.success) invalidConfig();
      const input = parsed.data;
      if (!input.vlm && !input.embedding) invalidConfig();
      const vlm = input.vlm && fields(input.vlm, this.providers);
      const dense = input.embedding && fields(input.embedding, this.providers);
      const settings = { ...(vlm ? { vlm } : {}), ...(dense ? { embedding: { dense } } : {}) };
      const config = this.current().config;
      const client = new OpenVikingAdminClient(config, this.fetchImpl);
      const file = await client.configAt("file");
      if (file.revision !== input.revision) conflict();
      if (file.form_readonly || file.writable === false)
        invalidConfig("启动配置只读或包含环境变量引用，请在服务端修改。", 422);
      const embeddingChanged = !!dense && differs(modelRows(file).embedding, dense);
      if (embeddingChanged && !input.confirmEmbeddingRisk)
        throw new SystemComponentValidationError(
          "变更向量模型可能需要重建索引，请确认风险。",
          "embedding_risk_confirmation_required",
        );
      if ("content" in file && (typeof file.content !== "string" || !file.content.trim()))
        invalidConfig("启动文件内容异常，已阻止保存。", 422);
      const content = typeof file.content === "string" ? file.content : undefined;
      const preview = await client.patch(input.revision, settings, true, content);
      if (content !== undefined && (typeof preview.content !== "string" || !preview.content.trim()))
        invalidConfig("未收到预检后的配置，已阻止保存。", 422);
      if (input.dryRun)
        return { ok: true, dryRun: true, valid: true, embeddingChanged, changesSummary: Object.keys(settings) };
      const saved = await client.patch(
        input.revision,
        settings,
        false,
        content === undefined ? undefined : (preview.content as string),
      );
      const next = saved.revision;
      if (typeof next !== "string" || !next.trim()) invalidConfig("保存结果缺少版本，请刷新核对。", 422);
      let accepted = false,
        code: string | null = null,
        message: string | null = null;
      if (input.restart) {
        try {
          await client.restart(next);
          accepted = true;
        } catch (e) {
          if (!(e instanceof SystemComponentValidationError)) throw e;
          code = e.code;
          message = e.message;
        }
      }
      const keys = [config.rootApiKey, config.apiKey, vlm?.api_key, dense?.api_key].filter(
        (v): v is string => typeof v === "string",
      );
      return {
        ok: true,
        saved: true,
        revision: redactSecrets(next, keys),
        pendingRestart: true,
        restart: { attempted: input.restart, accepted, code, message, ...poll },
      };
    });
  }
}
