import { fileURLToPath } from "node:url";
import type { StoredProviderConfig } from "../provider-config.js";
import type { WebSearchCapabilities } from "../provider-web-search-probe.js";

export function webThreadConfig(config: Record<string, unknown>, provider: StoredProviderConfig | undefined,
  cache: WebSearchCapabilities, sessionId: string): Record<string, unknown> {
  if (provider?.type !== "openai-compatible") return config;
  const live = cache.route(provider, sessionId);
  const ts = import.meta.url.endsWith(".ts");
  const entry = fileURLToPath(new URL(ts ? "./web-mcp-server.ts" : "./web-mcp-server.js", import.meta.url));
  const servers = { ...config.mcp_servers as Record<string, unknown> };
  // 日常助手原有 Exa 入口也要关闭，避免同一线程出现两个搜索工具。
  if (servers.rcodex_web_search) servers.rcodex_web_search = { enabled: false };
  servers.rcodex_web = {
    enabled: true, command: process.execPath,
    args: [...(ts ? ["--import", import.meta.resolve("tsx")] : []), entry, live ? "fetch" : "both"],
    enabled_tools: live ? ["web_fetch"] : ["web_search", "web_fetch"],
    default_tools_approval_mode: "approve", tool_timeout_sec: 25,
  };
  return { ...config, web_search: live ? "live" : "disabled",
    tools: { ...config.tools as object, web_search: live }, mcp_servers: servers };
}
