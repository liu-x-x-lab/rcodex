import { createHash, randomUUID } from "node:crypto";
import { readJsonBody } from "./http-json-body.js";
import { observeBenchmark } from "./llm-call-observer.js";
import { normalizeBaseUrl, type ProviderType, type StoredProviderConfig } from "./provider-config.js";
import { normalizePiModelSettings } from "./pi-agent-model-config.js";
import { isRecord, writeJson } from "./routes/gateway-http-utils.js";
import type { GatewayHttpRequestContext, GatewayRouteDeps } from "./routes/gateway-route-context.js";
import { apiProbe } from "./model-speed-test-api.js";
import { cliProbe } from "./model-speed-test-cli.js";
import { errors, ProbeError, SpeedMeter, type ModelSpeedTestResult, type Probe,
  type SpeedEvent, type Tester, type TesterMap } from "./model-speed-test-types.js";

const testers: TesterMap = {};
export function registerModelSpeedTester(type: ProviderType, tester: Tester) {
  testers[type] = tester;
  return () => { if (testers[type] === tester) delete testers[type]; };
}
const active = new Map<string, { id: string; controller: AbortController }>();
const recent = new Map<string, { result: ModelSpeedTestResult; revision: string }>();

function cache(provider: StoredProviderConfig) {
  const items: ModelSpeedTestResult[] = [];
  for (const [key, entry] of [...recent]) {
    const r = entry.result;
    if (Date.now() - Date.parse(r.testedAt) >= 1800000) recent.delete(key);
    else if (r.providerId === provider.id && entry.revision === provider.updatedAt) {
      items.push(r);
      recent.delete(key);
      recent.set(key, entry);
    }
  }
  return items.reverse();
}

class RequestError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}
const invalid = () => new RequestError(400, "invalid_request");

function parseInput(provider: StoredProviderConfig, body: unknown, batch: boolean) {
  if (!isRecord(body) || Array.isArray(body)) throw invalid();
  const trial = "voucherMeta" in provider && provider.voucherMeta?.mode === "trial_encrypted";
  const draft = body.draft === undefined ? {} : body.draft;
  if (!isRecord(draft) || Array.isArray(draft)) throw invalid();
  if (trial && ("baseUrl" in draft || "apiKey" in draft)) throw new RequestError(403, "voucher_base_url_locked");
  const input = batch ? body.models : [body.model];
  if (!Array.isArray(input)) throw invalid();
  // 只有 ACP 单模型测速允许显式空串作为“跟随 CLI 默认”的结果键。
  const allowDefault = !batch && (provider.type === "antigravity" || provider.type === "deveco-code");
  const models = [...new Set(input.map((m: unknown) => {
    if (allowDefault && m === "") return "";
    if (typeof m !== "string" || !m.trim() || m.length > 256 || /[\x00-\x1f]/.test(m)) throw invalid();
    return m.trim();
  }))];
  if (!models.length || models.length > (trial ? 5 : 20)) throw new RequestError(400, "speed_test_batch_limit_exceeded");
  const accountId = body.accountId;
  if (accountId !== undefined && (typeof accountId !== "string" || !/^[\w-][\w.-]{0,127}$/.test(accountId)
    || !["codex", "antigravity"].includes(provider.type))) throw invalid();
  for (const [k, v] of Object.entries(draft)) {
    if (!["baseUrl", "apiKey", "modelApi"].includes(k) || typeof v !== "string") throw invalid();
  }
  const key = typeof draft.apiKey === "string" ? draft.apiKey.trim() : undefined;
  const modelApi = typeof draft.modelApi === "string" ? draft.modelApi : undefined;
  if (typeof draft.baseUrl === "string") {
    const base = draft.baseUrl.trim();
    if (base !== (provider.baseUrl ?? "") && !key) throw new RequestError(400, "draft_api_key_required");
    provider.baseUrl = (base || provider.type === "openai-compatible") ? normalizeBaseUrl(base) : undefined;
  }
  if (key !== undefined) {
    if (!key || /[\r\n]/.test(key)) throw invalid();
    provider.apiKey = key;
  }
  if (provider.type === "pi-agent" && modelApi) provider.modelApi = normalizePiModelSettings({ modelApi }).modelApi;
  return { models, modelApi, accountId, hasDraft: Object.keys(draft).length > 0 };
}

function failure(error: unknown): keyof typeof errors {
  if (error instanceof ProbeError) return error.code;
  const code = isRecord(error) ? String(error.code) : "";
  const message = error instanceof Error ? error.message : "";
  if (code.endsWith("not_installed") || code === "missing" || code === "ENOENT" || /not_installed|install_invalid/.test(message)) return "runtime_not_installed";
  if (code === "auth" || /not_logged_in|login required|unauthorized/i.test(message)) return "not_logged_in";
  if (code === "busy" || /runtime_busy/.test(message)) return "runtime_busy";
  if (code === "timeout" || /timeout/i.test(message)) return "timeout";
  if (/rate.limit|\b429\b/i.test(message)) return "rate_limited";
  return "upstream_error";
}

async function measure(input: Omit<Probe, "meter">) {
  const { provider: p, model, signal: parent } = input;
  const api = p.type === "openai-compatible" || (p.type === "claude-code" && !!p.apiKey);
  const cli = !api && p.type !== "pi-agent";
  const engine = api ? "lightweight" : p.type === "claude-code" ? "claude"
    : p.type === "codex" || p.type === "antigravity" || p.type === "pi-agent" ? p.type : "acp";
  const result: ModelSpeedTestResult = {
    providerId: p.id, providerName: p.displayName, model, ok: false, status: "error",
    testedAt: new Date().toISOString(), totalMs: 0, mode: cli ? "cli_e2e" : "api_stream",
    ...(input.accountId ? { accountLabel: "账号 " + createHash("sha256").update(input.accountId).digest("hex").slice(0, 6) } : {}),
  };
  const start = performance.now();
  const meter = new SpeedMeter(result);
  const signal = AbortSignal.any([parent, AbortSignal.timeout(cli ? 45000 : 20000)]);
  try {
    const tester = testers[p.type] ?? (api ? apiProbe : p.type === "deepseek-harness" ? undefined : cliProbe);
    if (!tester) throw new ProbeError("unsupported");
    signal.throwIfAborted();
    await tester({ ...input, signal, meter });
    signal.throwIfAborted();
    meter.finish();
  } catch (e) {
    const code = parent.aborted ? "cancelled" : signal.aborted ? "timeout" : failure(e);
    result.status = code === "timeout" || code === "cancelled" || code === "unsupported" ? code : "error";
    if (code === "unsupported") result.mode = "unsupported";
    result.errorCode = code;
    result.errorMessage = errors[code];
  }
  result.totalMs = Math.round(performance.now() - start);
  // 启动和首字各自四舍五入后，合计可能多出 1ms。
  if (result.ttftMs !== undefined)
    result.ttftMs = Math.max(0, Math.min(result.ttftMs, result.totalMs - (result.startupMs ?? 0)));
  result.testedAt = new Date().toISOString();
  observeBenchmark({
    sourceType: "session", sourceLabel: "模型测速 · " + p.displayName, operation: "model_benchmark",
    operationLabel: "模型测速", runtimeEngine: engine, provider: p.type, providerName: p.displayName, model: model || "default",
    pricingMode: cli ? "subscription" : "api", accountLabel: result.accountLabel,
    streaming: result.mode !== "api_non_stream" && result.mode !== "unsupported",
    status: result.ok ? "ok" : result.status === "cancelled" ? "cancelled" : "error",
    errorCode: result.errorCode, totalDurationMs: result.totalMs, ttftMs: result.ttftMs,
    generationMs: result.generationMs, tokensPerSecond: result.tokensPerSecond,
    inputTokens: result.inputTokens, outputTokens: result.outputTokens,
  });
  return result;
}

export async function handleModelSpeedTest(ctx: GatewayHttpRequestContext, deps: GatewayRouteDeps) {
  const { method, pathname, req, res } = ctx;
  const match = pathname.match(/^\/providers\/([^/]+)\/models\/speed-test(?:\/(cache|batch)(?:\/([^/]+))?)?$/);
  if (!match) return false;
  res.setHeader("Cache-Control", "no-store");
  if (!ctx.authorizedAsUser) { writeJson(res, 401, { error: "unauthorized" }); return true; }
  let id: string;
  try { id = decodeURIComponent(match[1]!); }
  catch { writeJson(res, 400, { error: "invalid_request" }); return true; }
  const batch = match[2] === "batch";
  if (method === "DELETE" && batch && match[3]) {
    const job = active.get(id);
    if (job?.id === match[3]) job.controller.abort();
    writeJson(res, 200, { ok: true });
    return true;
  }
  const provider = deps.unifiedProviderService.getStoredSnapshot(id);
  if (!provider) { writeJson(res, 404, { error: "provider_not_found" }); return true; }
  if (method === "GET" && match[2] === "cache" && !match[3]) {
    writeJson(res, 200, { ok: true, items: cache(provider) });
    return true;
  }
  if (method !== "POST" || match[2] === "cache" || match[3]) {
    writeJson(res, 405, { error: "method_not_allowed" });
    return true;
  }

  let params;
  try {
    params = parseInput(provider, await readJsonBody(req, 32768), batch);
  } catch (error) {
    const e = error instanceof RequestError ? error : invalid();
    writeJson(res, e.status, { error: e.code });
    return true;
  }
  if (active.has(id) || active.size >= 3) { writeJson(res, 409, { error: "speed_test_busy" }); return true; }
  const { models, modelApi, hasDraft } = params;
  let { accountId } = params;
  if (provider.type === "codex") {
    accountId ??= deps.codexOfficialAccountService.getActiveAccountId();
    if (!deps.codexOfficialAccountService.listSlotsActiveFirst().some(slot => slot.id === accountId)) {
      writeJson(res, 400, { error: "invalid_account" });
      return true;
    }
  }
  if (provider.type === "antigravity") {
    accountId ??= deps.antigravityAccountService.getActiveAccountContext().accountId;
    if (!deps.antigravityAccountService.getFailoverCandidates().some(slot => slot.id === accountId)) {
      writeJson(res, 400, { error: "invalid_account" });
      return true;
    }
  }
  const batchId = randomUUID(), total = models.length;
  const controller = new AbortController();
  const abort = () => controller.abort();
  // 请求体正常读完也会触发 req.close，只有响应提前关闭才代表前端停止。
  if (res.destroyed || req.aborted) return true;
  res.once("close", abort);
  req.once("aborted", abort);
  active.set(id, { id: batchId, controller });
  const send = ({ event, data }: SpeedEvent) => {
    if (!res.destroyed) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  try {
    if (batch) {
      res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "X-Accel-Buffering": "no" });
      send({ event: "start", data: { batchId, providerId: id, total, models } });
    }
    let completed = 0, succeeded = 0;
    for (const model of models) {
      if (controller.signal.aborted) break;
      const result = await measure({ deps, provider, model, accountId, modelApi, signal: controller.signal });
      if (!hasDraft && result.status !== "cancelled") {
        const key = JSON.stringify([id, model, accountId]);
        recent.delete(key);
        recent.set(key, { result, revision: provider.updatedAt });
        if (recent.size > 256) recent.delete(recent.keys().next().value!);
      }
      if (!batch) {
        if (!res.destroyed) writeJson(res, 200, result);
        return true;
      }
      send({ event: "item", data: { batchId, index: completed, total, result } });
      if (result.status !== "cancelled") completed++;
      if (result.ok) succeeded++;
    }
    send({ event: "done", data: { batchId, completed, succeeded, failed: completed - succeeded, cancelled: controller.signal.aborted } });
    if (!res.destroyed) res.end();
  } finally {
    active.delete(id);
    req.off("aborted", abort);
    res.off("close", abort);
  }
  return true;
}
