import {
  BundleError,
  digest,
  guard,
  limits,
  pack,
  unpack,
  type BundleKind,
  type Files,
} from "./ustar-bundle.js";
import { scan } from "./bundle-risk-scanner.js";
import { collect } from "./local-files.js";
import { fail } from "../templates/market-transport.js";
import type { MarketService } from "../templates/market-service.js";
import { TemplateValidationError } from "../templates/template-types.js";
type Body = Record<string, unknown>;
export interface Adapter {
  kind: BundleKind;
  directory(id: string): Promise<string>;
  prepare?(files: Files): void;
  inspect(files: Files): Body;
  authorize?(body: Body, asset: Body): void;
  install(files: Files, body: Body, asset: Body): Promise<Body>;
}
export class RelayBundleService {
  private active = 0;
  private reporting = 0;
  constructor(
    private market: MarketService,
    private adapter: Adapter,
  ) {}
  async handle(method: string, path: string, q: URLSearchParams, body: Body) {
    const ok = (data: Body) => ({
      statusCode: 200,
      body: { ...data, ok: true },
    });
    if (this.active >= 8)
      return { statusCode: 429, body: { ok: false, error: "rate_limited" } };
    this.active++;
    try {
      const a = this.adapter,
        kind = a.kind,
        t = this.market.transport;
      const get = method === "GET",
        post = method === "POST";
      if (get && path === "status") return ok({ enabled: !!t.origin, kind });
      if (get && path === "assets") {
        const params = new URLSearchParams(q);
        params.set("kind", kind);
        return ok(await this.market.list(params));
      }
      if (get && path === "mine") {
        const { data } = await t.send("mine");
        return ok({
          ...data,
          items: data.items.filter((v: Body) => v.kind === kind),
        });
      }
      if (post && (path === "preflight" || path === "publish")) {
        const id = body.localId ?? body.sourceLocalId;
        guard(
          typeof id === "string" && /^[a-z0-9][a-z0-9_.-]{0,127}$/.test(id),
          "market_invalid_source",
        );
        const files = await collect(await a.directory(id), kind);
        a.prepare?.(files);
        const report = scan(
          files,
          body.redact === true || body.autoRedact === true,
        );
        const info = a.inspect(files);
        const bytes = await pack(files, kind),
          bundleSha256 = digest(bytes);
        await unpack(bytes, kind);
        if (path === "preflight")
          return ok({
            ...report,
            ...info,
            sanitizeReport: report,
            bundleSha256,
            bundleBytes: bytes.length,
            canPublish: true,
          });
        if (
          body.bundleSha256 !== undefined &&
          body.bundleSha256 !== bundleSha256
        )
          fail("market_version_conflict", 409);
        const { authorMode, authorName, category, tags, changelog } = body;
        const result = await t.postBundle(
          {
            kind,
            sourceLocalId: id,
            authorMode,
            authorName,
            category,
            tags,
            changelog,
            bundleSha256,
          },
          bytes,
        );
        this.market.invalidate();
        return ok(result.data);
      }
      const match =
        /^assets\/(mkt_[a-f0-9]{16})(?:\/(install|unpublish))?$/.exec(path);
      if (!match) fail("market_not_found", 404);
      const [, id, action] = match;
      const asset = (await t.send("assets/" + id)).data?.asset;
      if (
        asset?.id !== id ||
        asset.kind !== kind ||
        !/^[a-f0-9]{64}$/.test(asset.bundleSha256)
      )
        fail("market_not_found", 404);
      if (get && !action && kind === "skill") {
        const bytes = await t.downloadBundle(id, limits[kind].compressed);
        if (digest(bytes) !== asset.bundleSha256)
          fail("market_hash_mismatch", 502);
        const files = await unpack(bytes, kind);
        scan(files);
        return ok({ asset: { ...asset, ...a.inspect(files) } });
      }
      if (get && !action) return ok({ asset });
      if (post && action === "unpublish") {
        const result = await t.send(path, {});
        this.market.invalidate();
        return ok(result.data);
      }
      if (post && action === "install") {
        if (asset.reviewStatus !== "approved") fail("market_not_found", 404);
        a.authorize?.(body, asset);
        if (
          (body.version !== undefined && body.version !== asset.version) ||
          (body.bundleSha256 !== undefined &&
            body.bundleSha256 !== asset.bundleSha256)
        )
          fail("market_version_conflict", 409);
        const bytes = await t.downloadBundle(id, limits[kind].compressed);
        if (digest(bytes) !== asset.bundleSha256)
          fail("market_hash_mismatch", 502);
        const files = await unpack(bytes, kind);
        scan(files);
        a.inspect(files);
        const result = await a.install(files, body, asset);
        if (this.reporting < 8) {
          this.reporting++;
          void t
            .send(path, {})
            .catch(() => console.warn("社区市场安装计数上报失败"))
            .finally(() => {
              this.reporting--;
            });
        }
        this.market.invalidate();
        return ok(result);
      }
      fail("market_not_found", 404);
    } catch (e) {
      if (e instanceof TemplateValidationError)
        return { statusCode: e.statusCode, body: e.toResponseBody() };
      if (e instanceof BundleError)
        return {
          statusCode: e.code === "market_bundle_too_large" ? 413 : 400,
          body: { ok: false, error: e.code, ...e.details },
        };
      throw e;
    } finally {
      this.active--;
    }
  }
}
