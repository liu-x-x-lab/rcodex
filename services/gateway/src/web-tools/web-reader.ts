import { guardedProxyAgent } from "../network-proxy-dispatcher.js";
import { once } from "node:events";
import { lookup } from "node:dns/promises";
import { Agent } from "undici";
import { assertSafePluginNetworkUrl } from "../user-plugins/network-guard.js";
import { limitedText } from "../provider-web-search-probe.js";

export async function readWeb(raw: string, maxChars = 8000, request: typeof fetch = fetch) {
  const signal = AbortSignal.timeout(15000);
  for (let hop = 0; hop <= 4; hop++) {
    signal.throwIfAborted();
    let address: Awaited<ReturnType<typeof lookup>> | undefined;
    // 系统 DNS 查询可能超过请求超时，超时后不得继续发起连接。
    const url = await Promise.race([assertSafePluginNetworkUrl(raw, {
      dnsLookup: async (host, options) => {
        const records = await lookup(host, options);
        address = records[0];
        return records;
      },
    }), once(signal, "abort").then(() => { throw signal.reason; })]);
    signal.throwIfAborted();
    if (url.username || url.password) throw new Error("禁止携带凭据");
    // 连接固定到已通过检查的 IP，保留原 Host、证书校验与 SNI。
    const pinned = address;
    const dispatcher = guardedProxyAgent(url, pinned?.address) ?? new Agent({ connect: { autoSelectFamily: false,
      lookup: (_host, _options, callback) => {
        if (!pinned) return callback(new Error("DNS validation missing"), "", 0);
        callback(null, pinned.address, pinned.family);
      },
    } });
    try {
      const options = { dispatcher, signal, redirect: "manual" as const, headers: { "accept-encoding": "identity" } };
      const response = await request(url, options);
      const location = response.headers.get("location");
      if ([301,302,303,307,308].includes(response.status) && location) {
        await response.body?.cancel();
        raw = new URL(location, url).href;
        continue;
      }
      if (!response.ok || !/^(text\/|application\/(json|xml|xhtml\+xml))/i.test(response.headers.get("content-type") ?? "text/plain")
        || (response.headers.get("content-encoding") ?? "identity") !== "identity") {
        await response.body?.cancel();
        throw new Error("无法读取该页面");
      }
      const text = await limitedText(response, 512 * 1024);
      return text.replace(/<(script|style)\b[^>]*>[\s\S]*?(?:<\/\1>|$)/gi, " ")
        .replace(/<[^<>]{1,4096}>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
        .replace(/\s+/g, " ").trim().slice(0, Math.min(16000, Math.max(1, maxChars)));
    } finally {
      await dispatcher.destroy();
    }
  }
  throw new Error("重定向次数过多");
}
