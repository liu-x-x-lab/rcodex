import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { BOTGROUP_MAX_DELEGATES_PER_TURN } from "./botgroup-types.js";

const tools = [
  {
    name: "botgroup_delegate",
    description: "向协作群成员派发任务。",
    inputSchema: {
      type: "object",
      properties: {
        turnId: { type: "string", description: "本轮动作编号" },
        handoffs: {
          type: "array",
          minItems: 1,
          maxItems: BOTGROUP_MAX_DELEGATES_PER_TURN,
          items: {
            type: "object",
            properties: { to: { type: "string" }, task: { type: "string", maxLength: 4000 } },
            required: ["to", "task"],
            additionalProperties: false,
          },
        },
      },
      required: ["turnId", "handoffs"],
      additionalProperties: false,
    },
  },
  {
    name: "botgroup_ask_user",
    description: "请求管理员在候选方案中拍板。",
    inputSchema: {
      type: "object",
      properties: {
        turnId: { type: "string", description: "本轮动作编号" },
        question: { type: "string", maxLength: 1200 },
        options: { type: "array", minItems: 2, maxItems: 6, items: { type: "string" } },
      },
      required: ["turnId", "question", "options"],
      additionalProperties: false,
    },
  },
];

export async function runBotGroupActionMcpServer(): Promise<void> {
  const internalUrl = process.env.RCODEX_BOTGROUP_ACTION_BASE_URL;
  const token = process.env.RCODEX_BOTGROUP_ACTION_INTERNAL_TOKEN;
  const sessionId = process.env.RCODEX_BOTGROUP_ACTION_SESSION_ID;
  if (!internalUrl || !token || !sessionId) throw new Error("botgroup_action_mcp_environment_required");
  const server = new Server({ name: "rcodex_botgroup", version: "1.0.0" }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const name = request.params.name;
    if (name !== "botgroup_delegate" && name !== "botgroup_ask_user")
      return { isError: true, content: [{ type: "text", text: "unknown_tool" }] };
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    let payload: { ok?: boolean; [key: string]: unknown };
    try {
      const response = await fetch(internalUrl, {
        method: "POST",
        redirect: "error",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ sessionId, operation: name, arguments: request.params.arguments ?? {} }),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`http_${response.status}`);
      const raw = await response.text();
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("invalid_json");
      payload = parsed as { ok?: boolean; [key: string]: unknown };
    } catch (error) {
      payload = { ok: false, error: error instanceof Error ? error.message : "request_failed" };
    } finally {
      clearTimeout(timeout);
    }
    return { isError: payload.ok !== true, content: [{ type: "text", text: JSON.stringify(payload) }] };
  });
  await server.connect(new StdioServerTransport());
}

if (
  process.argv[1]?.endsWith("botgroup-action-mcp-server.ts") ||
  process.argv[1]?.endsWith("botgroup-action-mcp-server.js")
)
  void runBotGroupActionMcpServer();
