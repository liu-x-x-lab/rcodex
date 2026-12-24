import { TemplateValidationError } from "./template-types.js";
export function fail(
  code: string,
  status = 400,
  details?: Record<string, unknown>,
): never {
  throw new TemplateValidationError(code, code, status, details);
}
interface Identity {
  installationId: string;
  installationSecret: string;
}
export class MarketTransport {
  constructor(
    readonly origin: string | undefined,
    private identity: () => Promise<Identity>,
    private request: typeof fetch = fetch,
  ) {}
  postBundle(meta: Record<string, unknown>, bytes: Buffer) {
    const json = Buffer.from(JSON.stringify(meta)),
      n = Buffer.alloc(4);
    if (json.length > 65536) fail("market_too_large", 413);
    n.writeUInt32BE(json.length);
    return this.send("assets/bundle", Buffer.concat([n, json, bytes]));
  }
  async downloadBundle(id: string, max: number): Promise<Buffer> {
    const { data } = await this.send(
      "assets/" + id + "/bundle",
      undefined,
      undefined,
      max,
    );
    if (!Buffer.isBuffer(data)) fail("market_invalid_response", 502);
    return data;
  }
  async send(
    path: string,
    body?: unknown,
    etag?: string,
    binaryLimit?: number,
  ) {
    if (!this.origin) fail("market_disabled", 503);
    const serialized = Buffer.isBuffer(body)
      ? new Uint8Array(body)
      : body === undefined
        ? undefined
        : JSON.stringify(body);
    if (
      typeof serialized === "string" &&
      Buffer.byteLength(serialized) > 524288
    )
      fail("market_too_large", 413);
    try {
      const { installationId, installationSecret } = await this.identity();
      const headers: Record<string, string> = {
        "content-type": Buffer.isBuffer(body)
          ? "application/vnd.rcodex.market-bundle+gzip"
          : "application/json",
        "x-rcodex-installation-id": installationId,
        "x-rcodex-installation-secret": installationSecret,
      };
      if (etag) headers["If-None-Match"] = etag;
      const res = await this.request(this.origin + "/relay/market/" + path, {
        method: serialized ? "POST" : "GET",
        headers,
        body: serialized,
        redirect: "error",
        signal: AbortSignal.timeout(10000),
      });
      if (res.status === 304 && etag)
        return { unchanged: true, etag, data: undefined };
      const reader = res.body?.getReader();
      if (!reader) fail("market_invalid_response", 502);
      const chunks: Buffer[] = [];
      let size = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > (binaryLimit ?? 4 * 1024 * 1024)) {
          await reader.cancel();
          fail("market_invalid_response", 502);
        }
        chunks.push(Buffer.from(value));
      }
      if (res.ok && binaryLimit)
        return {
          data: Buffer.concat(chunks),
          unchanged: false,
          etag: undefined,
        };
      const data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const tag = res.headers.get("etag") ?? undefined;
      const text = JSON.stringify(data) + (tag ?? "");
      if (
        !data ||
        typeof data !== "object" ||
        Array.isArray(data) ||
        text.includes(installationSecret) ||
        text.includes(installationId) ||
        /"(?:owner_id_hash|ownerIdHash|installationSecret)"\s*:/.test(text)
      )
        fail("market_invalid_response", 502);
      if (!res.ok) {
        const code =
          typeof data.error === "string" &&
          /^(market_[a-z_]{1,50}|identity_conflict|rate_limited|unauthorized)$/.test(
            data.error,
          )
            ? data.error
            : "market_unavailable";
        const retry = Number(res.headers.get("retry-after"));
        fail(code, res.status >= 400 && res.status < 500 ? res.status : 503, {
          ...(retry > 0 ? { retryAfterSec: retry } : {}),
          ...(Number.isSafeInteger(data.limit) &&
          Number.isSafeInteger(data.current)
            ? { limit: data.limit, current: data.current }
            : {}),
        });
      }
      return { data, etag: tag, unchanged: false };
    } catch (e) {
      if (e instanceof TemplateValidationError) throw e;
      fail("market_unavailable", 503);
    }
  }
}
