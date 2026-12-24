import { createHash } from "node:crypto";
import { fail, MarketTransport } from "./market-transport.js";
import {
  normalizeRoleTemplateInput,
  normalizeOrgBlueprintInput,
  TEMPLATE_SCHEMA_VERSION,
  TEMPLATE_MAX_PAYLOAD_BYTES,
  TemplateValidationError,
  type SanitizationFinding,
} from "./template-types.js";
import { redactTemplateSensitivity, scanTemplateSensitivity } from "./template-sanitizer.js";
import type { TemplateStore } from "./template-store.js";
import type { TemplateApplyService } from "./template-apply-service.js";
import type { TemplateRouteRequest } from "./template-route.js";

function canonical(v: unknown, depth = 0): string {
  if (depth > 12) fail("market_invalid_response", 502);
  if (Array.isArray(v)) return "[" + v.map((x) => canonical(x, depth + 1)).join(",") + "]";
  if (v && typeof v === "object")
    return (
      "{" +
      Object.entries(v)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, x]) => JSON.stringify(k) + ":" + canonical(x, depth + 1))
        .join(",") +
      "}"
    );
  return JSON.stringify(v);
}
export const marketHash = (v: unknown) => createHash("sha256").update(canonical(v)).digest("hex");
type Kind = "role_template" | "org_blueprint";
function kindOf(raw: unknown): Kind {
  if (raw !== "role_template" && raw !== "org_blueprint") fail("market_kind_disabled", 403);
  return raw;
}
function normalize(kind: Kind, data: unknown) {
  const normalized =
    kind === "role_template" ? normalizeRoleTemplateInput(data) : normalizeOrgBlueprintInput(data);
  delete normalized.id;
  return normalized;
}
// 补扫模板常规保存不涉及的标识、技能名和署名字段。禁止把命中内容原样放入预览。
function inspect(input: unknown) {
  const findings: SanitizationFinding[] = [];
  function walk(v: unknown, field: string): unknown {
    if (Array.isArray(v)) return v.map((item, i) => walk(item, field + "[" + i + "]"));
    if (v && typeof v === "object")
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, field ? field + "." + k : k)]));
    if (typeof v !== "string") return v;
    const hits = scanTemplateSensitivity({ identity: v });
    const extra =
      /(?:sk-|gh[pousr]_|github_pat_|npm_|AIza|AKIA)[\w-]{8,}|Bearer\s+\S+|BEGIN [\w ]*PRIVATE KEY|(?:api[_-]?key|password|secret|token)\s*[:=]\s*["']?[\w./+-]{8,}/i.exec(
        v,
      );
    if (extra && !hits.some((h) => h.severity === "block"))
      hits.push({
        severity: "block",
        field,
        line: v.slice(0, extra.index).split("\n").length,
        ruleId: "secret_token",
        matchPreview: "****",
        suggestion: "请移除密钥后重试",
      });
    const blocked = hits.some((h) => h.severity === "block");
    for (const hit of hits) findings.push({ ...hit, field, ...(blocked ? { matchPreview: "****" } : {}) });
    if (blocked) return "<密钥已移除>";
    return hits.length ? redactTemplateSensitivity({ identity: v }).identity : v;
  }
  const previewPayload = walk(input, "");
  const blocked = findings.filter((f) => f.severity === "block").length;
  return {
    canPublish: !blocked,
    findings,
    previewPayload,
    redactedSummary: { blocked, warnings: findings.length - blocked, redacted: findings.length - blocked },
  };
}
interface Entry {
  data: Record<string, unknown>;
  expires: number;
  etag?: string;
}
class Cache extends Map<string, Entry> {
  read(key: string) {
    const entry = this.get(key);
    if (entry) {
      this.delete(key);
      this.set(key, entry);
    }
    return entry;
  }
  put(key: string, value: Entry) {
    this.delete(key);
    if (this.size >= 32) this.delete(this.keys().next().value!);
    this.set(key, value);
  }
}
export class MarketService {
  private lists = new Cache();
  private details = new Cache();
  private versions = new Map<string, number>();
  private generation = 0;
  private reporting = 0;
  constructor(
    readonly transport: MarketTransport,
    private store: TemplateStore,
    private apply: TemplateApplyService,
    private now = Date.now,
  ) {}
  invalidate() {
    this.generation++;
    this.lists.clear();
    this.details.clear();
    this.versions.clear();
  }
  async list(q: URLSearchParams) {
    const params = new URLSearchParams();
    for (const k of ["kind", "category", "q", "sort", "page", "limit"])
      if (q.get(k)) params.set(k, q.get(k)!.slice(0, 100));
    const key = params.toString(),
      cached = this.lists.read(key),
      epoch = this.generation;
    if (q.get("refresh") !== "1" && cached && cached.expires > this.now()) return cached.data;
    const response = await this.transport.send("assets?" + key, undefined, cached?.etag);
    const data = response.unchanged ? cached?.data : response.data;
    if (!Array.isArray(data?.items) || data.items.length > 50) fail("market_invalid_response", 502);
    if (epoch === this.generation) {
      this.lists.put(key, { data, etag: response.etag, expires: this.now() + 900000 });
      if (!response.unchanged) {
        this.details.clear();
        this.versions.clear();
      }
    }
    return data;
  }
  async detail(id: string, fresh = false) {
    if (!/^mkt_[a-f0-9]{16}$/.test(id)) fail("market_invalid");
    const epoch = this.generation;
    const cached = this.details.read(id + ":" + this.versions.get(id));
    if (!fresh && cached && cached.expires > this.now()) return cached.data;
    const asset = (await this.transport.send("assets/" + id)).data?.asset;
    if (asset?.id !== id || !Number.isSafeInteger(asset.version) || asset.version < 1)
      fail("market_invalid_response", 502);
    if (asset.schemaVersion !== TEMPLATE_SCHEMA_VERSION) fail("market_schema_unsupported", 422);
    if (
      !asset.payload ||
      Buffer.byteLength(JSON.stringify(asset.payload)) > TEMPLATE_MAX_PAYLOAD_BYTES ||
      marketHash(asset.payload) !== asset.payloadSha256
    )
      fail("market_integrity_mismatch", 502);
    const payload = normalize(kindOf(asset.kind), asset.payload);
    const inspection = inspect(payload);
    if (!inspection.canPublish) fail("market_secret_detected", 422);
    const localId = id + "_v" + asset.version;
    const local =
      asset.kind === "role_template"
        ? await this.store.getRole(localId)
        : await this.store.getBlueprint(localId);
    const data = { asset: { ...asset, payload, localId, alreadyImported: Boolean(local) } };
    if (epoch === this.generation) {
      if (this.versions.size >= 32) this.versions.delete(this.versions.keys().next().value!);
      this.versions.set(id, asset.version);
      this.details.put(id + ":" + asset.version, { data, expires: this.now() + 300000 });
    }
    return data;
  }
  async preflight(kind: Kind, localId: string) {
    const template =
      kind === "role_template"
        ? await this.store.requireRole(localId)
        : await this.store.requireBlueprint(localId);
    if (template.source !== "custom") fail("template_builtin_readonly", 403);
    const result = inspect(normalize(kind, template));
    if (
      result.canPublish &&
      Buffer.byteLength(JSON.stringify(result.previewPayload)) > TEMPLATE_MAX_PAYLOAD_BYTES
    )
      fail("market_too_large", 413);
    if (inspect(localId).findings.length) fail("market_invalid_source");
    return result;
  }
  private async consume(id: string, action: string, body: Record<string, unknown>) {
    // 写入前始终回源，防止缓存中的已下架版本继续被聘用。
    const { asset } = await this.detail(id, true);
    if (asset.reviewStatus !== "approved") fail("market_not_found", 404);
    if (body.version !== undefined && body.version !== asset.version) fail("market_version_conflict", 409);
    const data = { ...asset.payload, id: asset.localId };
    let result;
    if (asset.kind === "role_template") {
      const role = {
        ...normalizeRoleTemplateInput(data),
        id: asset.localId,
        permissionMode: "ask" as const,
        worktreeMode: "isolated" as const,
      };
      result =
        action === "import"
          ? await this.store.createRole(role)
          : await this.apply.applyMarketRole(role, body);
    } else {
      const bp = normalizeOrgBlueprintInput(data);
      // 远端成员引用不能命中本机同名角色，默认关闭自动接力。
      const safe = {
        ...bp,
        id: asset.localId,
        defaultWorktreeMode: "isolated" as const,
        orchestration: { ...bp.orchestration, autonomousEnabled: false },
        members: bp.members.map(({ roleTemplateId, ...m }) => ({
          ...m,
          permissionMode: "ask" as const,
          worktreeMode: "isolated" as const,
        })),
      };
      result =
        action === "import"
          ? await this.store.createBlueprint(safe)
          : await this.apply.applyBlueprint(
              asset.localId,
              { groupName: bp.name, ...body, reuseExistingStrategy: "create_new" },
              safe,
            );
    }
    this.invalidate();
    if (this.reporting < 30) {
      this.reporting++;
      void this.transport
        .send("assets/" + id + "/install", {})
        .catch(() => console.warn("市场安装计数暂不可用"))
        .finally(() => this.reporting--);
    }
    return result;
  }
  async handle(path: string, req: TemplateRouteRequest) {
    const ok = (data: object) => ({ status: 200, body: { ok: true, ...data } });
    const match = /^assets\/(mkt_[a-f0-9]{16})(?:\/(import|apply|unpublish))?$/.exec(path);
    try {
      if (req.method === "GET") {
        if (path === "status") {
          const mine = (await this.transport.send("mine")).data;
          return ok({
            available: true,
            reason: null,
            relayOrigin: this.transport.origin,
            defaultAuthorPreview: mine.defaultAuthorPreview,
            quota: mine.quota,
          });
        }
        if (path === "assets") return ok(await this.list(req.searchParams));
        if (path === "mine") {
          const mine = (await this.transport.send("mine")).data;
          return ok({ ...mine, items: mine.items.filter((item: { kind: string }) => item.kind === "role_template" || item.kind === "org_blueprint") });
        }
        if (match && !match[2])
          return ok(await this.detail(match[1], req.searchParams.get("refresh") === "1"));
      }
      if (req.method === "POST") {
        if (match?.[2] === "unpublish") {
          const response = await this.transport.send(path, {});
          this.invalidate();
          return ok(response.data);
        }
        const raw = await req.readBody(TEMPLATE_MAX_PAYLOAD_BYTES);
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) fail("market_invalid");
        const body = raw as Record<string, unknown>;
        if (match?.[2]) return ok(await this.consume(match[1], match[2], body));
        if (path === "preflight" || path === "publish") {
          const kind = kindOf(body.kind);
          if (typeof body.localId !== "string") fail("market_invalid");
          const pre = await this.preflight(kind, body.localId);
          if (path === "preflight") return ok({ ...pre, payloadSha256: marketHash(pre.previewPayload) });
          if (!pre.canPublish) fail("market_secret_detected", 400, { findings: pre.findings });
          if (body.confirmRedaction !== true) fail("market_confirmation_required");
          if (body.payloadSha256 !== undefined && body.payloadSha256 !== marketHash(pre.previewPayload))
            fail("market_version_conflict", 409);
          const meta = {
            authorMode: body.authorMode ?? "auto",
            authorName: body.authorMode === "custom" ? body.authorName : "",
            changelog: body.changelog ?? "",
          };
          if (Object.values(meta).some((v) => typeof v !== "string") || inspect(meta).findings.length)
            fail("market_invalid_metadata");
          const response = await this.transport.send("assets", {
            kind,
            sourceLocalId: body.localId,
            schemaVersion: TEMPLATE_SCHEMA_VERSION,
            ...meta,
            payload: pre.previewPayload,
            payloadSha256: marketHash(pre.previewPayload),
            sanitizeReport: pre.redactedSummary,
          });
          this.invalidate();
          return ok(response.data);
        }
      }
      fail("market_not_found", 404);
    } catch (e) {
      if (e instanceof TemplateValidationError) {
        if (e.statusCode === 404) this.invalidate();
        if (path === "status" || e.statusCode === 503)
          return {
            status: path === "status" ? 200 : 503,
            body: {
              ok: path === "status",
              available: false,
              reason: e.code,
              error: e.code,
              relayOrigin: this.transport.origin ?? null,
            },
          };
      }
      throw e;
    }
  }
}
