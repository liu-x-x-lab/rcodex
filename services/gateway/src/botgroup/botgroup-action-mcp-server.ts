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
            properties: { review:{type:"object",
              description:"仅用于明确要求交付评审的派单。首次用 mode=new 和 title，补充用 mode=amend、workId 和 baseRevision，普通派单请省略。",
              properties:{
              mode:{enum:["new","amend"]},title:{type:"string",maxLength:120},
              workId:{type:"string"},baseRevision:{type:"integer",minimum:1}
            },required:["mode"],additionalProperties:false}, to: { type: "string" }, task: { type: "string", maxLength: 4000 } },
            required: ["to", "task"],
            additionalProperties: false,
          },
        },
        onAllSettled: {
          type: "object",
          description: "可选（仅当 handoffs >= 2 路并行派发时生效）：声明全部并行分支均成功后自动确定性直推的下一跳目标与任务，省去收口人二次空转；任一分支失败、跳过或含待拍板建议时自动回退收口人处理。",
          properties: {
            to: { type: "string", description: "下游目标成员 handle/昵称/botId（不能为自己或本轮 handoffs 目标）" },
            task: { type: "string", maxLength: 2000, description: "全部并行分支完成后自动直推给下游的任务指令" },
            onlyIfAllSucceeded: { type: "boolean", description: "是否仅在全部并行分支均成功时直推（默认 true）" },
          },
          required: ["to", "task"],
          additionalProperties: false,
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
        review:{type:"object",
          description:"仅限提供 workId 和 revision 的评审终裁轮次，须原样传入并指定 purpose=final。普通拍板请省略。",
          properties:{workId:{type:"string"},revision:{type:"integer",minimum:1},
          purpose:{const:"final"}},required:["workId","revision","purpose"],additionalProperties:false},
        nextActions:{type:"array",
          description:"仅限允许直派的评审终裁轮次，与 review 一起传入，最多绑定一个选项的 delegate 动作。普通拍板请省略。",
          minItems:1,maxItems:1,items:{type:"object",properties:{
          optionIndex:{type:"integer",minimum:0,maximum:5},kind:{const:"delegate"},
          to:{type:"string"},task:{type:"string",maxLength:2000}
        },required:["optionIndex","kind","to","task"],additionalProperties:false}},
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
      if (!response.ok && response.status!==409) throw new Error(`http_${response.status}`);
      const raw = await response.text();
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("invalid_json");
      if(!response.ok && (parsed as {ok?:unknown}).ok!==false) throw new Error("http_409");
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
