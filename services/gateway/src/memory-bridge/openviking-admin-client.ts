import type { OpenVikingConfig } from "./memory-bridge-types.js";
import { maskApiKey, SystemComponentValidationError } from "./system-components-store.js";

type Row = Record<string, unknown>;
export function row(value: unknown): Row {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Row) : {};
}

export function redactSecrets(text: string, secrets: (string | undefined)[] = []) {
  let safe = text;
  for (const key of new Set(secrets)) if (key) safe = safe.replaceAll(key, "****");
  return safe
    .replace(/(?:api[_ -]?key|authorization|token|secret|password)["'\s]*[:=|].*/gi, "[已隐藏]")
    .replace(/(?:bearer\s+|\bsk-)[^\s|,"]+/gi, "****");
}

export function invalidConfig(message = "模型配置无效，请检查输入。", status = 400): never {
  throw new SystemComponentValidationError(message, "openviking_config_invalid", status);
}
export function conflict(): never {
  throw new SystemComponentValidationError(
    "OpenViking 配置已在外部更新，请刷新后重试。",
    "openviking_config_conflict",
    409,
  );
}
function upstreamError(status: number, text: string, restart: boolean): never {
  // 只根据上游错误分类，禁止回传含配置内容的请求回显和校验异常。
  if (status === 401 || status === 403)
    throw new SystemComponentValidationError("需要 OpenViking 管理密钥。", "openviking_root_required", 403);
  if (status === 409 || /ov\.conf changed|revision (?:conflict|mismatch|expired)/i.test(text)) conflict();
  if (
    restart &&
    ([400, 404, 405, 501].includes(status) ||
      /single.worker|multi.worker|restart.{0,50}(?:unsupported|not supported)/i.test(text))
  )
    throw new SystemComponentValidationError(
      "配置已保存，但当前部署方式不支持远程重启，请手动重启 OpenViking 生效。",
      "openviking_restart_unsupported",
      422,
    );
  if ([404, 405, 501].includes(status))
    throw new SystemComponentValidationError(
      "当前版本不支持远程配置。",
      "openviking_admin_unsupported",
      status === 501 ? 501 : 404,
    );
  if (status === 400 || status === 422 || status === 200)
    invalidConfig("OpenViking 校验失败，请核对模型参数和凭据。", 422);
  throw new SystemComponentValidationError("暂时无法访问 OpenViking，请稍后重试。", "openviking_unavailable", 503);
}

async function readLimited(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 2 * 1024 * 1024) {
      await reader.cancel();
      invalidConfig("OpenViking 配置响应过大。", 422);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** 独立管理通道，不经过记忆读写客户端的重试、统计和熔断器。 */
export class OpenVikingAdminClient {
  constructor(
    private config: OpenVikingConfig,
    private request: typeof fetch = fetch,
  ) {}

  private async call(path: string, method = "GET", body?: Row): Promise<unknown> {
    const c = this.config;
    if (!c.enabled || !c.baseUrl) upstreamError(503, "", false);
    const key = path.startsWith("admin/") ? c.rootApiKey || c.apiKey : c.apiKey;
    const restart = path === "admin/restart";
    try {
      const res = await this.request(c.baseUrl.replace(/\/+$/, "") + "/api/v1/" + path, {
        method,
        redirect: "error",
        signal: AbortSignal.timeout(8000),
        headers: {
          ...(key ? { "X-API-Key": key, authorization: "Bearer " + key } : {}),
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      const text = await readLimited(res);
      if (!res.ok) upstreamError(res.status, text.slice(0, 4096), restart);
      if (restart && !text && [200, 202].includes(res.status)) return {};
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        if (path.startsWith("observer/")) return text;
        invalidConfig("OpenViking 响应格式异常。", 422);
      }
      const envelope = row(json);
      if (
        envelope.status === "error" ||
        envelope.error ||
        envelope.ok === false ||
        envelope.success === false ||
        (envelope.result === null && !restart)
      )
        upstreamError(200, text.slice(0, 4096), restart);
      if (restart && (![200, 202].includes(res.status) || row(envelope.result ?? json).accepted === false))
        upstreamError(400, "", true);
      return envelope.result ?? json;
    } catch (e) {
      if (e instanceof SystemComponentValidationError) throw e;
      upstreamError(503, "", restart);
    }
  }

  async configAt(source: "file" | "runtime") {
    return row(await this.call("admin/configuration?source=" + source));
  }
  observer() {
    return this.call("observer/models");
  }
  async patch(revision: string, settings: Row, dry: boolean, content?: string) {
    // 0.5.7 文件模式要求先预检完整内容及稀疏修改，再仅提交预检产物。
    const body =
      content === undefined ? { revision, settings } : dry ? { revision, content, settings } : { revision, content };
    const result = row(await this.call("admin/configuration?source=file&dry_run=" + dry, "PATCH", body));
    if (
      dry &&
      content === undefined &&
      result.valid !== true &&
      result.ok !== true &&
      result.success !== true &&
      !result.settings &&
      !result.revision
    )
      invalidConfig("预检结果不明确，已阻止写入。", 422);
    if (
      result.valid === false ||
      result.ok === false ||
      result.error ||
      result.success === false ||
      !Object.keys(result).length ||
      (Array.isArray(result.errors) && result.errors.length)
    )
      invalidConfig("OpenViking 未通过配置校验。", 422);
    return result;
  }
  restart(revision: string) {
    return this.call("admin/restart", "POST", { revision });
  }
}

export function modelRows(input: unknown) {
  const doc = row(input);
  const models = row(doc.models ?? doc.settings ?? doc.config ?? doc);
  function unwrap(value: unknown) {
    const data = row(Array.isArray(value) ? value[0] : value);
    const config = row(data.config ?? data);
    const m = row(config.dense ?? config);
    const first = Array.isArray(m.credentials) ? row(m.credentials[0]) : {};
    return { ...first, ...m };
  }
  return { vlm: unwrap(models.vlm), embedding: unwrap(models.embedding) };
}
export function publicModels(input: unknown, secrets: string[] = []) {
  const { vlm, embedding } = modelRows(input);
  const keys = [...secrets, vlm.api_key, embedding.api_key].filter(
    (k): k is string => typeof k === "string" && !k.includes("*"),
  );
  const safe = (v: unknown) => (typeof v === "string" ? redactSecrets(v.slice(0, 512), keys) : "");
  function project(m: Row, dense: boolean) {
    const key = typeof m.api_key === "string" ? m.api_key : "";
    const base = safe(m.api_base ?? m.apiBase);
    const url = URL.canParse(base) ? new URL(base) : null;
    const apiBase =
      url && /^https?:$/.test(url.protocol) ? url.origin + (url.pathname === "/" ? "" : url.pathname) : "";
    return {
      provider: safe(m.provider ?? m.Provider ?? m.backend),
      model: safe(m.model ?? m.Model),
      apiBase,
      ...(key.includes("*") ? { hasApiKey: true, apiKeyMasked: "****" } : maskApiKey(key)),
      ...(dense
        ? { dimension: Number(m.dimension ?? row(input).embedding_dimension) || undefined }
        : {
            temperature: typeof m.temperature === "number" ? m.temperature : undefined,
            thinking: typeof m.thinking === "boolean" ? m.thinking : undefined,
          }),
    };
  }
  return { vlm: project(vlm, false), embedding: project(embedding, true) };
}

export function parseObserver(input: unknown, secrets: string[] = []) {
  const envelope = row(input);
  const data = envelope.vlm || envelope.embedding ? input : (envelope.status ?? input);
  if (typeof data !== "string") return { ...publicModels(data, secrets), parseMode: "structured", rawText: null };
  const models: Record<string, Row> = { vlm: {}, embedding: {} };
  let section = "",
    columns: string[] = [];
  const field = (s: string) => s.trim().toLowerCase().replaceAll(" ", "_");
  for (const raw of data.slice(0, 65536).split("\n")) {
    const line = raw.trim().slice(0, 2048);
    const dim = /^embedding dimension\s*:\s*(\d+)/i.exec(line);
    if (dim) {
      models.embedding.dimension = Number(dim[1]);
      continue;
    }
    const heading = /^\[?(vlm|embedding|rerank)\b/i.exec(line);
    if (heading && !line.includes("|")) {
      section = heading[1].toLowerCase();
      columns = [];
    }
    const cells = line.split("|").map((c) => c.trim());
    if (!cells[0]) cells.shift();
    if (cells.at(-1) === "") cells.pop();
    const names = cells.map((c) => field(c).replace("apibase", "api_base"));
    if (names.includes("model") && names.includes("provider")) {
      columns = names;
      continue;
    }
    const kind = names.find((n) => n === "vlm" || n === "embedding");
    if (kind) section = kind;
    if (/^[+|:= -]+$/.test(line)) continue;
    const target = models[section];
    if (!target || (target.model && columns.length)) continue;
    if (columns.length && cells.length >= columns.length && !/^[-+]+$/.test(cells[0])) {
      for (const key of ["provider", "model", "dimension", "api_base"]) {
        const i = columns.indexOf(key);
        if (i >= 0) target[key] = cells[i];
      }
    } else {
      for (const part of line.replace(/^(vlm|embedding)\s*:?\s*/i, "").split(/[,;|]/)) {
        const pair = /^(provider|model|dimension|api[_ ]?base)\s*:\s*(.+)$/i.exec(part.trim());
        if (pair) target[field(pair[1]).replace("apibase", "api_base")] = pair[2];
      }
    }
  }
  const parsed = publicModels(models, secrets);
  if (parsed.vlm.model || parsed.embedding.model) return { ...parsed, parseMode: "table", rawText: null };
  const rawText = Buffer.from(redactSecrets(data.slice(0, 8192), secrets))
    .subarray(0, 2046)
    .toString("utf8");
  return { ...parsed, parseMode: "raw_fallback", rawText };
}
