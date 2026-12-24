import { guardedProxyAgent } from "../network-proxy-dispatcher.js";
import { lookup } from "node:dns/promises";
import type { LookupAddress } from "node:dns";
import { Agent } from "undici";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import type { UserPluginMcpServerDef } from "../user-plugins/manifest.js";
import {
  PluginNetworkGuardError,
  assertSafePluginNetworkUrl,
  type NetworkGuardDnsLookup,
} from "../user-plugins/network-guard.js";
import { redactSecrets } from "./secret-store.js";

export const MCP_TEST_TIMEOUT_MS = 10_000;
const MAX_PREVIEW_TOOLS = 20;
const MAX_STDERR_BYTES = 4096;
const MAX_HTTP_BODY_BYTES = 512 * 1024;

export interface McpTestResult {
  ok: boolean;
  latencyMs: number;
  toolCount: number;
  toolsPreview: string[];
  error?: string;
}

export interface McpTesterOptions {
  gatewayPort?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  dnsLookup?: NetworkGuardDnsLookup;
  now?: () => number;
}

/**
 * 解析 `${secrets.<key>}` 与 `${<key>}` 占位符，优先读取加密凭据。
 */
export function interpolateMcpSecrets(
  template: string,
  secrets: Record<string, string>,
): string {
  return template.replace(
    /\$\{(?:secrets\.([A-Za-z0-9_.-]{1,64})|([A-Za-z0-9_.-]{1,64}))\}/g,
    (full, sKey?: string, directKey?: string) => {
      const key = sKey ?? directKey;
      if (key && Object.prototype.hasOwnProperty.call(secrets, key)) {
        return secrets[key]!;
      }
      return full;
    },
  );
}

function killProcessGroup(child: ChildProcessWithoutNullStreams, signal: NodeJS.Signals): void {
  if (!child.pid) return;
  try {
    if (process.platform !== "win32") {
      process.kill(-child.pid, signal);
    } else {
      child.kill(signal);
    }
  } catch {
    try {
      child.kill(signal);
    } catch {
      // 进程已退出
    }
  }
}

function extractToolsFromResult(result: unknown): string[] {
  if (!result || typeof result !== "object") return [];
  const tools = (result as { tools?: unknown }).tools;
  if (!Array.isArray(tools)) return [];
  return tools
    .map((item) => (item && typeof item === "object" && typeof (item as { name?: unknown }).name === "string"
      ? (item as { name: string }).name
      : ""))
    .filter(Boolean);
}

function parseJsonRpcMessagesFromText(text: string): Array<Record<string, unknown>> {
  const trimmed = text.trim();
  if (!trimmed) return [];
  // 先尝试整段 JSON
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return [parsed as Record<string, unknown>];
      }
    } catch {
      // 继续尝试 SSE / NDJSON 行解析
    }
  }

  const out: Array<Record<string, unknown>> = [];
  for (const rawLine of trimmed.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line || line.startsWith(":")) continue;
    if (line.startsWith("data:")) {
      line = line.slice(5).trim();
    }
    if (!line.startsWith("{")) continue;
    try {
      const parsed = JSON.parse(line) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        out.push(parsed as Record<string, unknown>);
      }
    } catch {
      // 忽略单行非 JSON 注释
    }
  }
  return out;
}

async function readResponseWithLimit(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) {
    return await response.text();
  }
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        throw new Error("MCP 响应体超出 512KB 上限");
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString("utf8");
}

function buildJsonRpcInitPayload(): Record<string, unknown> {
  return {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: {
        name: "rcodex-skill-center",
        version: "1.0.0",
      },
    },
  };
}

function buildJsonRpcToolsListPayload(): Record<string, unknown> {
  return {
    jsonrpc: "2.0",
    id: 2,
    method: "tools/list",
    params: {},
  };
}

function buildSafeStdioEnv(resolvedEnv: Record<string, string>): NodeJS.ProcessEnv {
  const safe: NodeJS.ProcessEnv = {};
  for (const key of ["PATH", "HOME", "TMPDIR", "LANG", "LC_ALL", "NODE_ENV", "SystemRoot", "ComSpec"]) {
    if (process.env[key]) safe[key] = process.env[key];
  }
  return {
    ...safe,
    ...resolvedEnv,
  };
}

async function testStdioMcp(
  def: Extract<UserPluginMcpServerDef, { transport: "stdio" }>,
  secrets: Record<string, string>,
  timeoutMs: number,
): Promise<{ toolCount: number; toolsPreview: string[] }> {
  const args = def.args.map((arg) => interpolateMcpSecrets(arg, secrets));
  const resolvedEnv: Record<string, string> = {};
  if (def.env) {
    for (const [k, v] of Object.entries(def.env)) {
      resolvedEnv[k] = interpolateMcpSecrets(v, secrets);
    }
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    let buffer = "";
    let stderrBytes = 0;
    const stderrChunks: Buffer[] = [];
    let initializedAcked = false;

    const child = spawn(def.command, args, {
      cwd: def.cwd || undefined,
      env: buildSafeStdioEnv(resolvedEnv),
      detached: process.platform !== "win32",
      stdio: ["pipe", "pipe", "pipe"],
    });

    const cleanup = () => {
      clearTimeout(timer);
      killProcessGroup(child, "SIGTERM");
      const forceKill = setTimeout(() => {
        killProcessGroup(child, "SIGKILL");
      }, 300);
      forceKill.unref();
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const succeed = (tools: string[]) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        toolCount: tools.length,
        toolsPreview: tools.slice(0, MAX_PREVIEW_TOOLS),
      });
    };

    const timer = setTimeout(() => {
      fail(new Error(`MCP 连通测试超时（>${timeoutMs}ms）`));
    }, timeoutMs);
    timer.unref();

    const handleMessage = (msg: Record<string, unknown>) => {
      const id = msg.id;
      const errObj = msg.error as { message?: unknown } | undefined;
      if (id === 1 && !initializedAcked) {
        if (errObj) {
          fail(new Error(`initialize 失败: ${String(errObj.message ?? JSON.stringify(errObj))}`));
          return;
        }
        initializedAcked = true;
        try {
          child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
          child.stdin.write(JSON.stringify(buildJsonRpcToolsListPayload()) + "\n");
        } catch (writeErr) {
          fail(writeErr instanceof Error ? writeErr : new Error(String(writeErr)));
        }
        return;
      }

      if (id === 2) {
        if (errObj) {
          fail(new Error(`tools/list 失败: ${String(errObj.message ?? JSON.stringify(errObj))}`));
          return;
        }
        succeed(extractToolsFromResult(msg.result));
      }
    };

    child.stdout.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      if (buffer.length > MAX_HTTP_BODY_BYTES) {
        fail(new Error("MCP stdout 输出超出 512KB 上限"));
        return;
      }
      let newlineIdx: number;
      while ((newlineIdx = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, newlineIdx).trim();
        buffer = buffer.slice(newlineIdx + 1);
        if (!line || !line.startsWith("{")) continue;
        try {
          const parsed = JSON.parse(line) as unknown;
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            handleMessage(parsed as Record<string, unknown>);
          }
        } catch {
          // 忽略非 JSON-RPC 杂散输出
        }
      }
    });

    child.stderr.on("data", (chunk: Buffer) => {
      if (stderrBytes >= MAX_STDERR_BYTES) return;
      const remain = MAX_STDERR_BYTES - stderrBytes;
      const slice = chunk.byteLength > remain ? chunk.subarray(0, remain) : chunk;
      stderrChunks.push(slice);
      stderrBytes += slice.byteLength;
    });

    child.stdin.on("error", () => undefined);
    child.on("error", (err) => {
      fail(new Error(`启动命令失败: ${err.message}`));
    });
    child.on("close", (code) => {
      if (settled) return;
      const stderrText = Buffer.concat(stderrChunks).toString("utf8").trim();
      fail(
        new Error(
          `MCP 进程提前退出（code=${String(code)}）${stderrText ? `: ${stderrText}` : ""}`,
        ),
      );
    });

    try {
      child.stdin.write(JSON.stringify(buildJsonRpcInitPayload()) + "\n");
    } catch (writeErr) {
      fail(writeErr instanceof Error ? writeErr : new Error(String(writeErr)));
    }
  });
}

async function postJsonRpc(
  fetchImpl: typeof fetch,
  url: string,
  headers: Record<string, string>,
  payload: Record<string, unknown>,
  signal: AbortSignal,
): Promise<{ messages: Array<Record<string, unknown>>; sessionId?: string }> {
  const response = await fetchImpl(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...headers,
    },
    body: JSON.stringify(payload),
    redirect: "manual",
    signal,
  });
  if (response.status >= 300 && response.status < 400) {
    throw new Error("安全策略禁止 MCP 请求跨源重定向");
  }
  if (!response.ok && response.status !== 202) {
    throw new Error(`HTTP ${response.status} ${response.statusText}`.trim());
  }
  const sessionId = response.headers.get("mcp-session-id") ?? undefined;
  const text = await readResponseWithLimit(response, MAX_HTTP_BODY_BYTES);
  return {
    messages: parseJsonRpcMessagesFromText(text),
    sessionId,
  };
}

async function testHttpOrSseMcp(
  def: Extract<UserPluginMcpServerDef, { transport: "http" | "sse" }>,
  secrets: Record<string, string>,
  options: {
    timeoutMs: number;
    fetchImpl: typeof fetch;
    gatewayPort?: number;
    dnsLookup?: NetworkGuardDnsLookup;
  },
): Promise<{ toolCount: number; toolsPreview: string[] }> {
  const url = interpolateMcpSecrets(def.url, secrets);
  const port = options.gatewayPort;
  const addresses: LookupAddress[] = [];
  const origin = await assertSafePluginNetworkUrl(url, {
    allowLoopback: port !== undefined && Number.isInteger(port) && port > 0 && port <= 65535,
    blockedPorts: port ? [port] : [],
    allowHttp: true,
    allowPrivateNetwork: true, // 用户配置的本地/局域网 MCP 放行，云元数据 169.254.169.254 仍永久封禁
    dnsLookup: async (host, opts) => {
      const records = options.dnsLookup ? await options.dnsLookup(host, opts) : await lookup(host, opts);
      addresses.push(...records);
      return records;
    },
  });

  if (origin.username || origin.password) throw new Error("禁止在 MCP 地址中携带凭据");
  const resolvedHeaders: Record<string, string> = {};
  if (def.headers) {
    for (const [k, v] of Object.entries(def.headers)) {
      resolvedHeaders[k] = interpolateMcpSecrets(v, secrets);
    }
  }

  // 每次探测只解析一次，握手和后续同源请求共享已校验的地址，保留 TLS 主机名。
  const agent = guardedProxyAgent(origin, addresses[0]?.address) ?? (addresses.length ? new Agent({
    connect: {
      lookup(host, opts, callback) {
        if (host !== origin.hostname) return callback(new Error("MCP 主机不匹配"), "", 0);
        const first = addresses[0]!;
        callback(null, opts.all ? addresses : first.address, first.family);
      },
    },
  }) : undefined);
  const fetchImpl: typeof fetch = (input, init) => {
    const request = { ...init, dispatcher: agent };
    return options.fetchImpl(input, request);
  };
  const controller = new AbortController();
  const timeoutTimer = setTimeout(() => {
    controller.abort(new Error(`MCP 连通测试超时（>${options.timeoutMs}ms）`));
  }, options.timeoutMs);
  timeoutTimer.unref();

  try {
    if (def.transport === "http") {
      const initRes = await postJsonRpc(
        fetchImpl,
        url,
        resolvedHeaders,
        buildJsonRpcInitPayload(),
        controller.signal,
      );
      const initMsg = initRes.messages.find((m) => m.id === 1);
      if (initMsg?.error) {
        throw new Error(`initialize 失败: ${JSON.stringify(initMsg.error)}`);
      }
      const sessionHeaders = initRes.sessionId
        ? { ...resolvedHeaders, "mcp-session-id": initRes.sessionId }
        : resolvedHeaders;

      await postJsonRpc(
        fetchImpl,
        url,
        sessionHeaders,
        { jsonrpc: "2.0", method: "notifications/initialized" },
        controller.signal,
      ).catch(() => undefined);

      const toolsRes = await postJsonRpc(
        fetchImpl,
        url,
        sessionHeaders,
        buildJsonRpcToolsListPayload(),
        controller.signal,
      );
      const toolsMsg = toolsRes.messages.find((m) => m.id === 2);
      if (!toolsMsg) {
        throw new Error("未收到 tools/list JSON-RPC 响应");
      }
      if (toolsMsg.error) {
        throw new Error(`tools/list 失败: ${JSON.stringify(toolsMsg.error)}`);
      }
      const tools = extractToolsFromResult(toolsMsg.result);
      return {
        toolCount: tools.length,
        toolsPreview: tools.slice(0, MAX_PREVIEW_TOOLS),
      };
    }

    // Legacy SSE 传输探测（先尝试 Streamable HTTP POST 兜底，若为 SSE 端点则读取 endpoint + POST）
    const sseResp = await fetchImpl(url, {
      method: "GET",
      headers: { Accept: "text/event-stream", ...resolvedHeaders },
      redirect: "manual",
      signal: controller.signal,
    });
    if (sseResp.status >= 300 && sseResp.status < 400) {
      throw new Error("安全策略禁止 MCP 请求跨源重定向");
    }
    const contentType = (sseResp.headers.get("content-type") ?? "").toLowerCase();
    if (!sseResp.ok || !contentType.includes("text/event-stream") || !sseResp.body) {
      // 某些服务端将 SSE URL 同时作为 HTTP POST JSON-RPC 端点
      const initRes = await postJsonRpc(
        fetchImpl,
        url,
        resolvedHeaders,
        buildJsonRpcInitPayload(),
        controller.signal,
      );
      const initErr = initRes.messages.find((m) => m.id === 1)?.error;
      if (initErr) throw new Error(`initialize 失败: ${JSON.stringify(initErr)}`);
      const toolsRes = await postJsonRpc(
        fetchImpl,
        url,
        resolvedHeaders,
        buildJsonRpcToolsListPayload(),
        controller.signal,
      );
      const toolsMsg = toolsRes.messages.find((m) => m.id === 2);
      if (!toolsMsg) throw new Error("SSE 端点未返回有效 tools/list 响应");
      const tools = extractToolsFromResult(toolsMsg.result);
      return { toolCount: tools.length, toolsPreview: tools.slice(0, MAX_PREVIEW_TOOLS) };
    }

    const reader = sseResp.body.getReader();
    const decoder = new TextDecoder();
    let sseBuf = "";
    let currentEvent = "message";
    let postUrl = url;
    let initSent = false;
    let toolsSent = false;

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        sseBuf += decoder.decode(value, { stream: true });
        if (sseBuf.length > MAX_HTTP_BODY_BYTES) {
          throw new Error("MCP SSE 响应流超出 512KB 上限");
        }
        let idx: number;
        while ((idx = sseBuf.indexOf("\n")) !== -1) {
          const line = sseBuf.slice(0, idx).replace(/\r$/, "");
          sseBuf = sseBuf.slice(idx + 1);
          if (!line) {
            currentEvent = "message";
            continue;
          }
          if (line.startsWith("event:")) {
            currentEvent = line.slice(6).trim();
            continue;
          }
          if (!line.startsWith("data:")) continue;
          const data = line.slice(5).trim();
          if (currentEvent === "endpoint" && data && !initSent) {
            const target = new URL(data, origin);
            // SSE 服务端不能替管理员指定其他主机或端口，更不能带着凭据跨源。
            if (target.origin !== origin.origin) throw new Error("安全策略禁止 MCP SSE 跨源端点");
            postUrl = target.href;
            initSent = true;
            await postJsonRpc(
              fetchImpl,
              postUrl,
              resolvedHeaders,
              buildJsonRpcInitPayload(),
              controller.signal,
            );
            continue;
          }

          if (data.startsWith("{")) {
            const parsed = JSON.parse(data) as Record<string, unknown>;
            if (parsed.id === 1 && !toolsSent) {
              if (parsed.error) throw new Error(`initialize 失败: ${JSON.stringify(parsed.error)}`);
              toolsSent = true;
              await postJsonRpc(
                fetchImpl,
                postUrl,
                resolvedHeaders,
                buildJsonRpcToolsListPayload(),
                controller.signal,
              );
            } else if (parsed.id === 2) {
              if (parsed.error) throw new Error(`tools/list 失败: ${JSON.stringify(parsed.error)}`);
              const tools = extractToolsFromResult(parsed.result);
              return { toolCount: tools.length, toolsPreview: tools.slice(0, MAX_PREVIEW_TOOLS) };
            }
          }
        }
      }
      throw new Error("MCP SSE 流提前关闭，未完成 tools/list 探测");
    } finally {
      reader.releaseLock();
    }
  } finally {
    clearTimeout(timeoutTimer);
    controller.abort();
    await agent?.destroy();
  }
}

/**
 * 对指定 MCP 配置执行真实握手与工具列表探测（10 秒硬超时），自动脱敏错误信息中的密钥明文。
 */
export async function testMcpConnectivity(
  def: UserPluginMcpServerDef,
  secrets: Record<string, string>,
  options: McpTesterOptions = {},
): Promise<McpTestResult> {
  const timeoutMs = options.timeoutMs ?? MCP_TEST_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl ?? fetch;

  const now = options.now ?? Date.now;
  const startedAt = now();

  try {
    const out = def.transport === "stdio"
      ? await testStdioMcp(def, secrets, timeoutMs)
      : await testHttpOrSseMcp(def, secrets, {
          timeoutMs,
          fetchImpl,
          gatewayPort: options.gatewayPort,
          dnsLookup: options.dnsLookup,
        });
    return {
      ok: true,
      latencyMs: Math.max(0, now() - startedAt),
      toolCount: out.toolCount,
      toolsPreview: out.toolsPreview,
    };
  } catch (error) {
    const rawMsg = error instanceof PluginNetworkGuardError
      ? error.message
      : error instanceof Error
        ? error.message
        : String(error);
    return {
      ok: false,
      latencyMs: Math.max(0, now() - startedAt),
      toolCount: 0,
      toolsPreview: [],
      error: redactSecrets(rawMsg, Object.values(secrets)),
    };
  }
}
