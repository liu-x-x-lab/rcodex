import path from "node:path";
import { pathToFileURL } from "node:url";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";

const DEFAULT_INTERNAL_TIMEOUT_MS = 45_000;
const REQUEST_HUMAN_BUFFER_TIMEOUT_MS = 15_000;
const PROGRESS_KEEPALIVE_INTERVAL_MS = 10_000;

export type BrowserMcpOperation =
  | "browser_open"
  | "browser_navigate"
  | "browser_screenshot"
  | "browser_act"
  | "browser_request_human"
  | "browser_status"
  | "browser_close";

export interface BrowserProgressEvent {
  progress: number;
  total?: number;
  message?: string;
}

export interface BrowserMcpPayloadResult {
  meta: Record<string, unknown>;
  image?: { mimeType: string; dataBase64: string };
}

export const BROWSER_MCP_TOOLS: Tool[] = [
  {
    name: "browser_open",
    description:
      "在受控隔离 VM 中启动或复用当前对话的真实 Chrome 浏览器（1280x900 视口，无需额外配置视觉模型）。若传入 url 将打开或跳转到该网址，返回状态元数据与最新页面截图。",
    inputSchema: {
      type: "object",
      properties: {
        url: {
          type: "string",
          maxLength: 2048,
          description: "可选初始或目标 http/https 网址。",
        },
        waitMs: {
          type: "integer",
          minimum: 200,
          maximum: 5000,
          description: "启动或加载后等待稳定的毫秒数（200..5000），默认 1000。",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "browser_navigate",
    description:
      "通过地址栏快捷键导航到指定 http/https 网址并等待加载后返回最新页面截图（1280x900）。",
    inputSchema: {
      type: "object",
      properties: {
        url: {
          type: "string",
          minLength: 1,
          maxLength: 2048,
          description: "目标 http/https 网址。",
        },
        waitMs: {
          type: "integer",
          minimum: 200,
          maximum: 5000,
          description: "回车跳转后等待加载的毫秒数（200..5000），默认 1200。",
        },
      },
      required: ["url"],
      additionalProperties: false,
    },
  },
  {
    name: "browser_screenshot",
    description:
      "捕获当前 1280x900 完整浏览器画面，或按指定区域 [x, y, width, height] 截取局部放大图。",
    inputSchema: {
      type: "object",
      properties: {
        region: {
          type: "array",
          items: { type: "integer" },
          minItems: 4,
          maxItems: 4,
          description: "可选裁剪区域 [x, y, width, height]（基于 1280x900 视口）。",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "browser_act",
    description:
      "在 1280x900 视口执行单个原子键鼠或等待动作（click/double_click/right_click/drag/scroll/type/keypress/wait），默认返回执行后最新页面截图。",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["click", "double_click", "right_click", "drag", "scroll", "type", "keypress", "wait"],
          description: "原子操作类型。",
        },
        x: { type: "integer", description: "点击或拖拽起点横坐标（0..1279）。" },
        y: { type: "integer", description: "点击或拖拽起点纵坐标（0..899）。" },
        endX: { type: "integer", description: "拖拽终点横坐标（0..1279）。" },
        endY: { type: "integer", description: "拖拽终点纵坐标（0..899）。" },
        direction: {
          type: "string",
          enum: ["up", "down", "left", "right"],
          description: "滚动方向（scroll 时必填）。",
        },
        amount: {
          type: "integer",
          minimum: 1,
          maximum: 20,
          description: "滚动步数（1..20，scroll 时必填）。",
        },
        text: {
          type: "string",
          maxLength: 4096,
          description: "待输入文本（type 时必填，<=4096 字符）。",
        },
        keys: {
          type: "array",
          items: { type: "string" },
          minItems: 1,
          maxItems: 8,
          description: "按键或组合键列表（keypress 时必填，如 [\"Control\", \"l\"] 或 [\"Enter\"]）。",
        },
        milliseconds: {
          type: "integer",
          minimum: 50,
          maximum: 10000,
          description: "等待毫秒数（wait 时必填，50..10000）。",
        },
        includeScreenshot: {
          type: "boolean",
          description: "是否在动作执行后返回最新截图，默认 true；连续按键/输入可设为 false 加速。",
        },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
  {
    name: "browser_request_human",
    description:
      "遇到登录、验证码、MFA 或付款等需人工处理的步骤时挂起等待用户在右侧浏览器接管操作；用户点击「交还智能体」后自动唤醒并返回最新画面继续执行。",
    inputSchema: {
      type: "object",
      properties: {
        risk: {
          type: "string",
          enum: ["login", "mfa", "captcha", "payment", "download", "user_request"],
          description: "需要人工介入的风险类型。",
        },
        reason: {
          type: "string",
          maxLength: 200,
          description: "给用户看的简短接管说明（<=200 字）。",
        },
        timeoutSeconds: {
          type: "integer",
          minimum: 30,
          maximum: 600,
          description: "等待人工完成并交还的最大秒数（30..600），默认 300。",
        },
      },
      required: ["risk"],
      additionalProperties: false,
    },
  },
  {
    name: "browser_status",
    description:
      "只读查询当前对话关联浏览器任务的运行状态、控制权归属、等待原因与 1280x900 视口规格。",
    inputSchema: {
      type: "object",
      properties: {
        computerSessionId: {
          type: "string",
          minLength: 3,
          maxLength: 128,
          description: "可选浏览器任务 ID；省略时查询当前对话关联的最新任务。",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "browser_close",
    description:
      "停止并回收当前对话关联的隔离 VM 浏览器实例。",
    inputSchema: {
      type: "object",
      properties: {
        computerSessionId: {
          type: "string",
          minLength: 3,
          maxLength: 128,
          description: "可选浏览器任务 ID；省略时关闭当前对话关联的活跃任务。",
        },
      },
      additionalProperties: false,
    },
  },
];

export const BROWSER_MCP_TOOL_NAMES = BROWSER_MCP_TOOLS.map((tool) => tool.name);

export interface BrowserInternalClientOptions {
  internalUrl: string;
  token: string;
  sourceSessionId: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

function requiredEnv(value: string | undefined, code: string): string {
  const trimmed = value?.trim();
  if (!trimmed) throw new Error(code);
  return trimmed;
}

export function loadBrowserMcpEnvironment(
  env: NodeJS.ProcessEnv = process.env,
): BrowserInternalClientOptions {
  return {
    internalUrl: requiredEnv(env.RCODEX_BROWSER_INTERNAL_URL, "browser_mcp_url_required"),
    token: requiredEnv(env.RCODEX_BROWSER_INTERNAL_TOKEN, "browser_mcp_token_required"),
    sourceSessionId: requiredEnv(env.RCODEX_BROWSER_SESSION_ID, "browser_mcp_session_required"),
  };
}

function computeTimeoutMs(
  operation: BrowserMcpOperation,
  args: Record<string, unknown>,
  explicitTimeoutMs?: number,
  fallbackTimeoutMs?: number,
): number {
  if (explicitTimeoutMs !== undefined) return Math.max(200, explicitTimeoutMs);
  if (operation !== "browser_request_human") {
    return Math.max(200, fallbackTimeoutMs ?? DEFAULT_INTERNAL_TIMEOUT_MS);
  }
  const rawSeconds = typeof args.timeoutSeconds === "number" && Number.isFinite(args.timeoutSeconds)
    ? Math.max(30, Math.min(600, Math.trunc(args.timeoutSeconds)))
    : 300;
  return rawSeconds * 1000 + REQUEST_HUMAN_BUFFER_TIMEOUT_MS;
}

function composeSignal(timeoutMs: number, externalSignal?: AbortSignal): AbortSignal {
  const timerSignal = AbortSignal.timeout(timeoutMs);
  if (!externalSignal) return timerSignal;
  return AbortSignal.any([externalSignal, timerSignal]);
}

async function readNdjsonResult(
  body: ReadableStream<Uint8Array>,
  onProgress?: (event: BrowserProgressEvent) => void,
): Promise<unknown> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finalPayload: { ok?: boolean; result?: unknown; error?: string } | undefined;

  const consumeLine = (rawLine: string) => {
    const trimmed = rawLine.trim();
    if (!trimmed) return;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      return;
    }
    if (parsed.type === "progress") {
      onProgress?.({
        progress: typeof parsed.progress === "number" ? parsed.progress : 1,
        ...(typeof parsed.total === "number" ? { total: parsed.total } : {}),
        ...(typeof parsed.message === "string" ? { message: parsed.message } : {}),
      });
      return;
    }
    if (parsed.type === "result") {
      finalPayload = parsed as { ok?: boolean; result?: unknown; error?: string };
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newlineIndex = buffer.indexOf("\n");
    while (newlineIndex >= 0) {
      const line = buffer.slice(0, newlineIndex);
      buffer = buffer.slice(newlineIndex + 1);
      consumeLine(line);
      newlineIndex = buffer.indexOf("\n");
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) consumeLine(buffer);

  if (!finalPayload) {
    throw new Error("browser_mcp_stream_incomplete");
  }
  if (finalPayload.ok !== true) {
    throw new Error(finalPayload.error || "browser_tool_failed");
  }
  return finalPayload.result;
}

export class BrowserInternalClient {
  private readonly fetch: typeof fetch;
  private readonly timeoutMs: number;
  private readonly baseUrl: string;

  constructor(private readonly options: BrowserInternalClientOptions) {
    this.fetch = options.fetch ?? fetch;
    this.timeoutMs = Math.max(200, options.timeoutMs ?? DEFAULT_INTERNAL_TIMEOUT_MS);
    this.baseUrl = options.internalUrl.replace(/\/+$/, "");
  }

  async call(
    operation: BrowserMcpOperation,
    args: Record<string, unknown>,
    callOptions: {
      signal?: AbortSignal;
      timeoutMs?: number;
      onProgress?: (event: BrowserProgressEvent) => void;
    } = {},
  ): Promise<unknown> {
    const timeoutMs = computeTimeoutMs(operation, args, callOptions.timeoutMs, this.timeoutMs);
    const response = await this.fetch(`${this.baseUrl}/${operation}`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${this.options.token}`,
        "content-type": "application/json",
        accept: operation === "browser_request_human"
          ? "application/x-ndjson, application/json"
          : "application/json",
      },
      body: JSON.stringify({
        operation,
        sourceSessionId: this.options.sourceSessionId,
        arguments: args,
      }),
      signal: composeSignal(timeoutMs, callOptions.signal),
    });

    const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
    if (response.ok && response.body && contentType.includes("application/x-ndjson")) {
      return await readNdjsonResult(response.body, callOptions.onProgress);
    }

    const payload = await response.json().catch(() => undefined) as
      | { ok?: boolean; result?: unknown; error?: string; computerSessionId?: string }
      | undefined;
    if (!response.ok || payload?.ok !== true) {
      const suffix = payload?.computerSessionId ? ` (${payload.computerSessionId})` : "";
      throw new Error(`${payload?.error || `browser_tool_http_${response.status}`}${suffix}`);
    }
    return payload.result;
  }
}

function isBrowserMcpOperation(value: string): value is BrowserMcpOperation {
  return BROWSER_MCP_TOOLS.some((tool) => tool.name === value);
}

/** 将服务端返回的 `{ meta, image? }` 组装为标准 MCP text + image 内容块，禁止透传原始 HTML。 */
export function formatBrowserMcpToolContent(result: unknown): Array<
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string }
> {
  if (result && typeof result === "object" && !Array.isArray(result) && Object.hasOwn(result, "meta")) {
    const payload = result as BrowserMcpPayloadResult;
    const content: Array<{ type: "text"; text: string } | { type: "image"; data: string; mimeType: string }> = [
      { type: "text", text: JSON.stringify(payload.meta ?? {}) },
    ];
    if (payload.image && typeof payload.image.dataBase64 === "string" && payload.image.dataBase64.length > 0) {
      content.push({
        type: "image",
        data: payload.image.dataBase64,
        mimeType: payload.image.mimeType || "image/jpeg",
      });
    }
    return content;
  }
  return [{ type: "text", text: JSON.stringify(result) }];
}

export function createBrowserMcpServer(
  client: BrowserInternalClient,
  options: { keepaliveIntervalMs?: number } = {},
): Server {
  const keepaliveMs = Math.max(200, options.keepaliveIntervalMs ?? PROGRESS_KEEPALIVE_INTERVAL_MS);
  const server = new Server(
    { name: "rcodex-browser", version: "2.0.0" },
    { capabilities: { tools: {} } },
  );
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: BROWSER_MCP_TOOLS,
  }));
  server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    const operation = request.params.name;
    if (!isBrowserMcpOperation(operation)) {
      return {
        isError: true,
        content: [{ type: "text", text: "browser_tool_operation_unsupported" }],
      };
    }

    const progressToken = extra._meta?.progressToken;
    let progressCount = 0;
    let lastStatusMessage = "等待人工接管确认";
    const emitProgress = (evt?: BrowserProgressEvent) => {
      if (progressToken === undefined) return;
      progressCount = evt?.progress ?? progressCount + 1;
      if (evt?.message) lastStatusMessage = evt.message;
      void extra.sendNotification({
        method: "notifications/progress",
        params: {
          progressToken,
          progress: progressCount,
          ...(evt?.total !== undefined ? { total: evt.total } : {}),
          message: lastStatusMessage,
        },
      }).catch(() => undefined);
    };

    const keepaliveTimer = operation === "browser_request_human" && progressToken !== undefined
      ? setInterval(() => {
          if (extra.signal.aborted) return;
          emitProgress({ progress: progressCount + 1, message: lastStatusMessage });
        }, keepaliveMs)
      : undefined;
    keepaliveTimer?.unref?.();

    try {
      const result = await client.call(operation, request.params.arguments ?? {}, {
        signal: extra.signal,
        onProgress: emitProgress,
      });
      return {
        content: formatBrowserMcpToolContent(result),
      };
    } catch (error) {
      return {
        isError: true,
        content: [{
          type: "text",
          text: error instanceof Error ? error.message : "browser_tool_failed",
        }],
      };
    } finally {
      if (keepaliveTimer) clearInterval(keepaliveTimer);
    }
  });
  return server;
}

export async function runBrowserMcpServer(
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  const client = new BrowserInternalClient(loadBrowserMcpEnvironment(env));
  const server = createBrowserMcpServer(client);
  await server.connect(new StdioServerTransport());
}

const isMain = process.argv[1]
  ? pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url
  : false;
if (isMain) {
  runBrowserMcpServer().catch((error) => {
    console.error(error instanceof Error ? error.message : "browser_mcp_failed");
    process.exitCode = 1;
  });
}
