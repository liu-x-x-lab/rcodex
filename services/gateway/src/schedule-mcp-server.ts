import path from "node:path";
import { pathToFileURL } from "node:url";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";

const DEFAULT_INTERNAL_TIMEOUT_MS = 15_000;

export type ScheduleMcpOperation =
  | "create_schedule_draft"
  | "update_schedule_draft"
  | "pause_schedule_draft"
  | "resume_schedule_draft"
  | "delete_schedule_draft"
  | "run_schedule_once_draft"
  | "list_schedules"
  | "get_schedule"
  | "list_schedule_options"
  | "list_notification_channels";

const scheduleInputSchema = {
  type: "object" as const,
  description: "完整的 rCodex 定时任务定义。省略可选限制字段时由 Gateway 使用安全默认值。",
  properties: {
    name: {
      type: "string" as const,
      minLength: 1,
      maxLength: 120,
      description: "任务名称。",
    },
    description: {
      type: "string" as const,
      maxLength: 500,
      description: "任务说明，可省略。",
    },
    executionMode: {
      type: "string" as const,
      enum: ["assistant", "development", "heartbeat", "taskbot", "botgroup"],
      description: "日常助手、研发会话、续跑原会话、小助手定时任务或协作群定时任务。",
    },
    trigger: {
      type: "object" as const,
      properties: {
        type: {
          type: "string" as const,
          enum: ["once", "cron", "interval"],
        },
        timezone: {
          type: "string" as const,
          maxLength: 100,
          description: "IANA 时区，默认 Asia/Shanghai。",
        },
        runAt: {
          type: "string" as const,
          description: "once 使用的未来 ISO 8601 时间。",
        },
        expression: {
          type: "string" as const,
          maxLength: 200,
          description: "cron 使用的表达式，最短执行间隔为 5 分钟。",
        },
        intervalSeconds: {
          type: "integer" as const,
          minimum: 300,
          maximum: 31_536_000,
          description: "interval 使用的秒数。",
        },
        startsAt: {
          type: "string" as const,
          description: "interval 可选的 ISO 8601 起始时间。",
        },
      },
      required: ["type"],
      additionalProperties: false,
    },
    prompt: {
      type: "string" as const,
      minLength: 1,
      maxLength: 20_000,
      description: "每次触发时交给 LLM 的完整任务指令。",
    },
    deliveryMode: {
      type: "string" as const,
      enum: ["source_session", "isolated"],
      description:
        "仅 assistant 可用；默认回到发起会话，明确要求隔离时填写 isolated。",
    },
    workspacePath: {
      type: "string" as const,
      maxLength: 4_096,
      description: "development 必填的绝对工作区路径。",
    },
    targetSessionId: {
      type: "string" as const,
      maxLength: 200,
      description: "heartbeat 必填的目标会话 ID。",
    },
    targetBotId: {
      type: "string" as const,
      maxLength: 120,
      description: "taskbot 必填的目标小助手 ID（从 list_schedule_options 取得）。",
    },
    targetGroupId: {
      type: "string" as const,
      maxLength: 120,
      description: "botgroup 必填的目标协作群 ID（从 list_schedule_options 取得）。",
    },
    targetMentions: {
      type: "array" as const,
      maxItems: 10,
      items: { type: "string" as const, minLength: 1, maxLength: 120 },
      description: "botgroup 可选的指定 @ 成员小助手 ID 列表。",
    },
    skillName: {
      type: "string" as const,
      maxLength: 200,
      description: "development 可选的一个已启用 Skill。",
    },
    providerConfigId: {
      type: "string" as const, maxLength: 160,
      description: "从 list_schedule_options 取得具体 Provider ID；创建时可省略以带入当前对话，修改时保留原绑定或明确选新 Provider。",
    },
    notificationMode: { type: "string" as const, enum: ["none", "channels"], description: "none 仅在会话显示；channels 推送到所选渠道。" },
    model: {
      type: "string" as const,
      maxLength: 200,
    },
    reasoningEffort: {
      type: "string" as const,
      enum: ["none", "minimal", "low", "medium", "high", "xhigh", "ultra", "max"],
    },
    serviceTier: {
      type: "string" as const,
      enum: ["fast"],
    },
    permissionMode: {
      type: "string" as const,
      enum: ["auto"],
      description: "仅 development 可用。",
    },
    notificationChannelIds: {
      type: "array" as const,
      maxItems: 5,
      uniqueItems: true,
      items: { type: "string" as const, minLength: 1, maxLength: 120 },
      description: "从 list_notification_channels 取得的渠道 ID。",
    },
    notifyOnFailure: { type: "boolean" as const },
    notificationSummaryMaxChars: {
      type: "integer" as const,
      minimum: 100,
      maximum: 2_000,
    },
    maxRuntimeSeconds: {
      type: "integer" as const,
      minimum: 60,
      maximum: 3_600,
    },
    maxHeartbeatWaitSeconds: {
      type: "integer" as const,
      minimum: 30,
      maximum: 3_600,
    },
    maxConsecutiveFailures: {
      type: "integer" as const,
      minimum: 1,
      maximum: 10,
    },
    expiresAt: {
      type: "string" as const,
      description: "可选的未来 ISO 8601 过期时间。",
    },
  },
  required: ["name", "executionMode", "trigger", "prompt"],
  additionalProperties: false,
};

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

const DRAFT_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
} as const;

const targetDraftProperties = {
  scheduleId: {
    type: "string" as const,
    minLength: 1,
    maxLength: 200,
    description: "目标任务 ID。",
  },
  expectedVersion: {
    type: "integer" as const,
    minimum: 1,
    description: "从 get_schedule 或 list_schedules 获取的当前版本号。",
  },
};

function draftTargetTool(
  name: ScheduleMcpOperation,
  description: string,
): Tool {
  return {
    name,
    description,
    annotations: DRAFT_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: targetDraftProperties,
      required: ["scheduleId", "expectedVersion"],
      additionalProperties: false,
    },
  };
}

export const SCHEDULE_MCP_TOOLS: Tool[] = [
  {
    name: "create_schedule_draft",
    description: "创建新的定时任务待确认草稿，不会直接启用任务。",
    annotations: DRAFT_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: { input: scheduleInputSchema },
      required: ["input"],
      additionalProperties: false,
    },
  },
  {
    name: "update_schedule_draft",
    description: "创建修改定时任务的待确认草稿，不会直接更新任务。",
    annotations: DRAFT_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        ...targetDraftProperties,
        input: scheduleInputSchema,
      },
      required: ["scheduleId", "expectedVersion", "input"],
      additionalProperties: false,
    },
  },
  draftTargetTool(
    "pause_schedule_draft",
    "创建暂停定时任务的待确认草稿。",
  ),
  draftTargetTool(
    "resume_schedule_draft",
    "创建恢复定时任务的待确认草稿。",
  ),
  draftTargetTool(
    "delete_schedule_draft",
    "创建删除定时任务的待确认草稿。",
  ),
  draftTargetTool(
    "run_schedule_once_draft",
    "创建立即执行一次定时任务的待确认草稿。",
  ),
  {
    name: "list_schedules",
    description: "分页查询当前用户可管理的定时任务，不返回通知凭据。",
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        status: {
          type: "string",
          enum: ["active", "paused", "expired", "disabled"],
        },
        executionMode: {
          type: "string",
          enum: ["assistant", "development", "heartbeat", "taskbot", "botgroup"],
        },
        targetBotId: { type: "string", maxLength: 120 },
        targetGroupId: { type: "string", maxLength: 120 },
        search: { type: "string", maxLength: 120 },
        offset: { type: "integer", minimum: 0 },
        limit: { type: "integer", minimum: 1, maximum: 100 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_schedule",
    description: "读取单个定时任务的定义和当前版本，不返回通知凭据。",
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        scheduleId: targetDraftProperties.scheduleId,
      },
      required: ["scheduleId"],
      additionalProperties: false,
    },
  },
  {
    name: "list_notification_channels",
    description: "查询可用于定时任务的出站通知渠道，只返回脱敏状态和渠道 ID。",
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "list_schedule_options", description: "查询定时任务可用的 Provider、对应模型和通知渠道；切换 Provider 前先查询，不猜测模型或 ID。",
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: { type: "object", properties: { hint: { type: "string", description: "可省略" } }, additionalProperties: false },
  },
];

export const SCHEDULE_MCP_TOOL_NAMES = SCHEDULE_MCP_TOOLS.map(
  (tool) => tool.name,
);

export interface ScheduleMcpEnvironment {
  internalUrl: string;
  token: string;
  sourceSessionId: string;
}

export interface ScheduleInternalClientOptions extends ScheduleMcpEnvironment {
  fetch?: typeof fetch;
  timeoutMs?: number;
}

function requiredEnvironmentValue(
  value: string | undefined,
  errorCode: string,
): string {
  const normalized = value?.trim();
  if (!normalized) {
    throw new Error(errorCode);
  }
  return normalized;
}

function parseLoopbackUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("schedule_mcp_url_invalid");
  }
  const hostname = url.hostname.toLowerCase();
  if (
    url.protocol !== "http:"
    || (hostname !== "127.0.0.1" && hostname !== "localhost" && hostname !== "::1")
  ) {
    throw new Error("schedule_mcp_loopback_required");
  }
  return url.toString();
}

export function loadScheduleMcpEnvironment(
  env: NodeJS.ProcessEnv,
): ScheduleMcpEnvironment {
  return {
    internalUrl: parseLoopbackUrl(requiredEnvironmentValue(
      env.RCODEX_SCHEDULE_INTERNAL_URL,
      "schedule_mcp_url_required",
    )),
    token: requiredEnvironmentValue(
      env.RCODEX_SCHEDULE_INTERNAL_TOKEN,
      "schedule_mcp_token_required",
    ),
    sourceSessionId: requiredEnvironmentValue(
      env.RCODEX_SCHEDULE_SESSION_ID,
      "schedule_mcp_session_required",
    ),
  };
}

export class ScheduleInternalClient {
  private readonly fetch: typeof fetch;
  private readonly timeoutMs: number;

  constructor(private readonly options: ScheduleInternalClientOptions) {
    this.fetch = options.fetch ?? fetch;
    this.timeoutMs = Math.max(1, options.timeoutMs ?? DEFAULT_INTERNAL_TIMEOUT_MS);
  }

  async call(
    operation: ScheduleMcpOperation,
    args: Record<string, unknown>,
  ): Promise<unknown> {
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
      throw new Error(payload?.error || `schedule_tool_http_${response.status}`);
    }
    return payload.result;
  }
}

function isScheduleMcpOperation(value: string): value is ScheduleMcpOperation {
  return SCHEDULE_MCP_TOOLS.some((tool) => tool.name === value);
}

export function createScheduleMcpServer(client: ScheduleInternalClient): Server {
  const server = new Server(
    { name: "rcodex-schedule", version: "1.0.0" },
    { capabilities: { tools: {} } },
  );
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: SCHEDULE_MCP_TOOLS,
  }));
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const operation = request.params.name;
    if (!isScheduleMcpOperation(operation)) {
      return {
        isError: true,
        content: [{ type: "text", text: "schedule_tool_operation_unsupported" }],
      };
    }
    try {
      const result = await client.call(
        operation,
        request.params.arguments ?? {},
      );
      return {
        content: [{ type: "text", text: JSON.stringify(result) }],
      };
    } catch (error) {
      return {
        isError: true,
        content: [{
          type: "text",
          text: error instanceof Error ? error.message : "schedule_tool_failed",
        }],
      };
    }
  });
  return server;
}

export async function runScheduleMcpServer(
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  const client = new ScheduleInternalClient(loadScheduleMcpEnvironment(env));
  const server = createScheduleMcpServer(client);
  await server.connect(new StdioServerTransport());
}

const isMain = process.argv[1]
  ? pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url
  : false;
if (isMain) {
  runScheduleMcpServer().catch((error) => {
    console.error(error instanceof Error ? error.message : "schedule_mcp_failed");
    process.exitCode = 1;
  });
}
