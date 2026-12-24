import type { inspectAvatar } from "./leaderboard-avatar.js";

export class RelayBoardError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly retryAfterSec?: number,
  ) {
    super(message);
  }
}

export interface TransportOptions {
  reportUrl?: string;
  request?: typeof fetch;
  identity: () => Promise<{ installationId: string; installationSecret: string }>;
}

export class BoardTransport {
  constructor(
    private options: TransportOptions,
    private active: () => boolean,
  ) {}

  async download(hash: string) {
    if (!this.options.reportUrl) throw new RelayBoardError(503, "relay_unavailable");
    const res = await (this.options.request ?? fetch)(
      new URL("/relay/leaderboard/avatars/" + hash, this.options.reportUrl),
      {
        redirect: "error",
        signal: AbortSignal.timeout(10000),
      },
    );
    if (res.status !== 200 || !res.body || Number(res.headers.get("content-length")) > 32768) {
      await res.body?.cancel();
      if (res.status === 404) throw new RelayBoardError(404, "avatar_not_found");
      throw new RelayBoardError(502, "invalid_avatar");
    }
    return res;
  }

  async relay(
    path: string,
    method: string,
    body?: unknown,
    identify = true,
    image?: ReturnType<typeof inspectAvatar>,
  ) {
    if (!this.options.reportUrl) throw new RelayBoardError(503, "relay_unavailable");
    const headers: Record<string, string> = { "content-type": "application/json" };
    const auth = identify ? await this.options.identity() : undefined;
    if (auth) {
      headers["x-rcodex-installation-id"] = auth.installationId;
      headers["x-rcodex-installation-secret"] = auth.installationSecret;
    }
    if (image) headers["content-type"] = image.mime;
    const withdrawing = method === "PATCH" && (body as { publicOptIn?: boolean })?.publicOptIn === false;
    if (identify && !withdrawing && !this.active()) throw new RelayBoardError(409, "telemetry_disabled");
    // 禁止跳转转发自定义身份头；失败响应不透传上游原文。
    const res = await (this.options.request ?? fetch)(new URL(path, this.options.reportUrl), {
      method,
      headers,
      body: image ? new Uint8Array(image.bytes) : body === undefined ? undefined : JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok && !(res.status === 409 && path === "/relay/leaderboard/freeze")) {
      await res.body?.cancel();
      throw new RelayBoardError(
        [400, 409, 429].includes(res.status) ? res.status : 503,
        res.status === 409
          ? "identity_conflict"
          : res.status === 429
            ? "rate_limited"
            : res.status === 400
              ? "invalid_request"
              : "relay_unavailable",
      );
    }
    const reader = res.body?.getReader();
    if (!reader) throw new RelayBoardError(502, "invalid_response");
    const parts: Buffer[] = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if ((size += value.byteLength) > 131072) {
        await reader.cancel();
        throw new RelayBoardError(502, "invalid_response");
      }
      parts.push(Buffer.from(value));
    }
    const data = JSON.parse(Buffer.concat(parts).toString("utf8"));
    const text = JSON.stringify(data);
    if (
      !data ||
      typeof data !== "object" ||
      Array.isArray(data) ||
      /"(?:x-rcodex-)?installation[_-]?(secret|id)":/i.test(text) ||
      (auth && (text.includes(auth.installationSecret) || text.includes(auth.installationId)))
    )
      throw new RelayBoardError(502, "invalid_response");
    if (res.status === 409)
      throw new RelayBoardError(
        409,
        ["already_frozen", "freeze_quota_exhausted"].includes(data.error) ? data.error : "identity_conflict",
      );
    return data;
  }
}
