import path from "node:path";
import { pathToFileURL } from "node:url";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";

const DEFAULT_INTERNAL_TIMEOUT_MS = 10_000;

export type MemoryMcpOperation =
  | "memory_search"
  | "memory_read"
  | "repo_map"
  | "memory_propose";

export const MEMORY_MCP_TOOLS: Tool[] = [
  {
    name: "memory_search",
    description:
      "在当前受控作用域（项目/协作群/智能体经验）内检索 L0/L1 记忆指针，返回 URI、摘要与过期状态。",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          minLength: 1,
          maxLength: 500,
          description: "检索关键词或问题语义。",
        },
        scope: {
          type: "string",
          enum: ["project", "group", "bot_project", "bot_global", "user"],
          description: "可选作用域过滤。",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 20,
          description: "返回条数上限，默认 5。",
        },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "memory_read",
    description:
      "按需读取指定 viking:// URI 的分层正文（abstract/overview/full）。禁止越权访问其他项目或 Bot。",
    inputSchema: {
      type: "object",
      properties: {
        uri: {
          type: "string",
          minLength: 10,
          maxLength: 512,
          description: "从 memory_search 或上下文提示获得的 viking:// URI。",
        },
        level: {
          type: "string",
          enum: ["abstract", "overview", "full"],
          description: "读取层级，默认 full。",
        },
      },
      required: ["uri"],
      additionalProperties: false,
    },
  },
  {
    name: "repo_map",
    description:
      "查询当前绑定代码仓的结构地图与导出符号（L0 总览或指定子路径模块清单），减少全仓扫描。",
    inputSchema: {
      type: "object",
      properties: {
        focusPath: {
          type: "string",
          maxLength: 300,
          description: "可选关注路径或模块前缀，如 services/gateway/src/botgroup。",
        },
        query: {
          type: "string",
          maxLength: 200,
          description: "可选模块或符号关键词。",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "memory_propose",
    description:
      "将高价值模块摘要、架构决策、踩坑避坑或通用规则提案写入记忆系统；晋升全局宪法/Skill 规则会进入待管理员确认队列。",
    inputSchema: {
      type: "object",
      properties: {
        kind: {
          type: "string",
          enum: ["digest", "decision", "pitfall", "convention", "experience", "rule", "preference"],
          description: "记忆类别。",
        },
        title: {
          type: "string",
          minLength: 2,
          maxLength: 120,
          description: "精炼标题。",
        },
        content: {
          type: "string",
          minLength: 6,
          maxLength: 8_000,
          description: "结构化正文，严禁包含明文凭据或 Token。",
        },
        relatedPaths: {
          type: "array",
          maxItems: 12,
          items: { type: "string", minLength: 1, maxLength: 300 },
          description: "关联的仓库相对路径，用于代码变更时自动标过期。",
        },
        promoteToConstitution: {
          type: "boolean",
          description: "若为 true，提交管理员待审晋升队列而不直接覆盖规范。",
        },
      },
      required: ["kind", "title", "content"],
      additionalProperties: false,
    },
  },
];

export const MEMORY_MCP_TOOL_NAMES = MEMORY_MCP_TOOLS.map((tool) => tool.name);

export interface MemoryInternalClientOptions {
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

export function loadMemoryMcpEnvironment(
  env: NodeJS.ProcessEnv = process.env,
): MemoryInternalClientOptions {
  return {
    internalUrl: requiredEnv(env.RCODEX_MEMORY_INTERNAL_URL, "memory_mcp_url_required"),
    token: requiredEnv(env.RCODEX_MEMORY_INTERNAL_TOKEN, "memory_mcp_token_required"),
    sourceSessionId: requiredEnv(env.RCODEX_MEMORY_SESSION_ID, "memory_mcp_session_required"),
  };
}

export class MemoryInternalClient {
  private readonly fetch: typeof fetch;
  private readonly timeoutMs: number;

  constructor(private readonly options: MemoryInternalClientOptions) {
    this.fetch = options.fetch ?? fetch;
    this.timeoutMs = Math.max(200, options.timeoutMs ?? DEFAULT_INTERNAL_TIMEOUT_MS);
  }

  async call(operation: MemoryMcpOperation, args: Record<string, unknown>): Promise<unknown> {
    const response = await this.fetch(this.options.internalUrl, {
      method: "POST",
      headers: {
        authorization: `Bearer ${this.options.token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        operation,
        sourceSessionId: this.options.sourceSessionId,
        arguments: args,
      }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const payload = await response.json().catch(() => undefined) as
      | { ok?: boolean; result?: unknown; error?: string }
      | undefined;
    if (!response.ok || payload?.ok !== true) {
      throw new Error(payload?.error || `memory_tool_http_${response.status}`);
    }
    return payload.result;
  }
}

function isMemoryMcpOperation(value: string): value is MemoryMcpOperation {
  return MEMORY_MCP_TOOLS.some((tool) => tool.name === value);
}

export function createMemoryMcpServer(client: MemoryInternalClient): Server {
  const server = new Server(
    { name: "rcodex-memory", version: "1.0.0" },
    { capabilities: { tools: {} } },
  );
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: MEMORY_MCP_TOOLS,
  }));
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const operation = request.params.name;
    if (!isMemoryMcpOperation(operation)) {
      return {
        isError: true,
        content: [{ type: "text", text: "memory_tool_operation_unsupported" }],
      };
    }
    try {
      const result = await client.call(operation, request.params.arguments ?? {});
      return {
        content: [{ type: "text", text: JSON.stringify(result) }],
      };
    } catch (error) {
      return {
        isError: true,
        content: [{
          type: "text",
          text: error instanceof Error ? error.message : "memory_tool_failed",
        }],
      };
    }
  });
  return server;
}

export async function runMemoryMcpServer(
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  const client = new MemoryInternalClient(loadMemoryMcpEnvironment(env));
  const server = createMemoryMcpServer(client);
  await server.connect(new StdioServerTransport());
}

const isMain = process.argv[1]
  ? pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url
  : false;
if (isMain) {
  runMemoryMcpServer().catch((error) => {
    console.error(error instanceof Error ? error.message : "memory_mcp_failed");
    process.exitCode = 1;
  });
}
