import path from "node:path";
import type {
  CodexConfigReadResponse,
  CodexSkillsListResponse,
} from "./codex-app-server-client.js";

export const ASSISTANT_WEB_PERMISSION = "rcodex-assistant-web";
export const ASSISTANT_MEMORY_WRITE_PERMISSION =
  "rcodex-assistant-memory-write";
export const RCODEX_WEB_SEARCH_MCP_SERVER_NAME = "rcodex_web_search";

const MAX_EXTENSION_ENTRIES = 500;
const DEFAULT_CACHE_TTL_MS = 60_000;
const RCODEX_WEB_SEARCH_MCP_URL = "https://mcp.exa.ai/mcp";
const RCODEX_WEB_SEARCH_MCP_TOOLS = ["web_search_exa"];

const ASSISTANT_BASE_INSTRUCTIONS =
  "你是日常助手，直接帮助用户完成普通问答、分析、整理与网页信息检索。";

const ASSISTANT_DEVELOPER_INSTRUCTIONS = [
  "这是纯对话会话，不是研发工作区会话。",
  "禁止运行 shell 或本地命令，禁止创建、修改或删除项目文件。",
  "禁止读取服务器项目、工作区文件或用户未作为图片附件提供的本地文件。",
  "禁止使用用户安装的 MCP、Skills、插件、子 Agent 或任何工作区文件引用。",
  "唯一允许的 MCP 是 Gateway 内建 rcodex_schedule 、rcodex_web_search 和 rcodex_web。rcodex_schedule 只能在用户要求管理定时任务时调用，写操作必须生成待用户确认的草稿；rcodex_web_search 只能用于网页检索，rcodex_web 仅用于公开网页检索与读取。",
  "rCodex 定时任务是 Gateway 自有业务，不是 OpenAI 官方 Scheduled Tasks；管理这类任务时不要调用 openai-docs。",
  "需要联网时使用当前会话提供的 Codex 原生网页搜索或当前可用的 rcodex_web、rcodex_web_search，并在答案中保留来源；除非实际工具调用失败，否则不要声称会话没有搜索工具。",
  "可以读取长期记忆；只有用户明确要求记住某项信息时才允许写入长期记忆。",
].join("\n");

/** 非 Codex 托管运行时进入日常助手模式时注入的纯对话安全指令，不加载研发区 Skills。 */
export const ASSISTANT_GENERIC_HIDDEN_INSTRUCTIONS = [
  ASSISTANT_BASE_INSTRUCTIONS,
  "这是纯对话会话，不是研发工作区会话。",
  "禁止运行 shell 或本地命令，禁止创建、修改或删除宿主机项目文件。",
  "禁止读取服务器工程仓库或用户未作为附件提供的本地敏感文件，禁止执行高风险系统操作。",
].join("\n");

interface AssistantPolicyClient {
  readConfig(): Promise<CodexConfigReadResponse>;
  listSkills(cwd: string, forceReload?: boolean): Promise<CodexSkillsListResponse>;
}

interface AssistantExtensionInventory {
  mcpServerNames: string[];
  skillPaths: string[];
  supportsStandaloneWebSearch: boolean;
}

export interface AssistantSessionPolicy {
  permissionProfile:
    | typeof ASSISTANT_WEB_PERMISSION
    | typeof ASSISTANT_MEMORY_WRITE_PERMISSION;
  runtimeWorkspaceRoots: string[];
  baseInstructions: string;
  developerInstructions: string;
  config: Record<string, unknown>;
}

export interface AssistantSessionPolicyServiceOptions {
  memoryRootPath: string;
  cacheTtlMs?: number;
  now?: () => number;
  allowedMcpServerNames?: string[];
}

export function isExplicitMemoryWriteRequest(prompt: string): boolean {
  const normalized = prompt.trim();
  return /(?:^|[\s，。！？,!?])请?(?:帮我|替我)?\s*(?:记住|记下|保存(?:到)?记忆|写入记忆)/u.test(normalized)
    || /(?:^|\s)(?:please\s+)?remember(?:\s+(?:that|this|my)|\s*:)/iu.test(normalized);
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function supportsStandaloneWebSearch(config: Record<string, unknown>): boolean {
  const modelProvider = typeof config.model_provider === "string"
    ? config.model_provider.trim()
    : "";
  if (!modelProvider || modelProvider === "openai") {
    return true;
  }
  const providers = asRecord(config.model_providers);
  const providerConfig = asRecord(providers[modelProvider]);
  return providerConfig.supports_standalone_web_search === true;
}

export class AssistantSessionPolicyService {
  private cachedInventory?: {
    expiresAt: number;
    value: AssistantExtensionInventory;
  };
  private readonly cacheTtlMs: number;
  private readonly now: () => number;
  private readonly memoryRootPath: string;
  private readonly allowedMcpServerNames: Set<string>;

  constructor(
    private readonly client: AssistantPolicyClient,
    options: AssistantSessionPolicyServiceOptions,
  ) {
    this.cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
    this.now = options.now ?? Date.now;
    this.memoryRootPath = path.resolve(options.memoryRootPath);
    this.allowedMcpServerNames = new Set(options.allowedMcpServerNames ?? []);
  }

  async buildPolicy(input: {
    workspacePath: string;
    prompt: string;
    forceRefresh?: boolean;
  }): Promise<AssistantSessionPolicy> {
    const workspacePath = path.resolve(input.workspacePath);
    const inventory = await this.loadExtensionInventory(
      workspacePath,
      input.forceRefresh ?? false,
    );
    const memoryWrite = isExplicitMemoryWriteRequest(input.prompt);
    const permissionProfile = memoryWrite
      ? ASSISTANT_MEMORY_WRITE_PERMISSION
      : ASSISTANT_WEB_PERMISSION;

    const readFilesystem = {
      ":root": "deny",
      ":minimal": "read",
      ":workspace_roots": "read",
      [this.memoryRootPath]: "read",
    };
    const writeFilesystem = {
      ...readFilesystem,
      [this.memoryRootPath]: "write",
    };
    const disabledMcpServers = Object.fromEntries(
      inventory.mcpServerNames
        .filter((name) => !this.allowedMcpServerNames.has(name))
        .map((name) => [name, { enabled: false }]),
    );
    const disabledSkills = Object.fromEntries(
      inventory.skillPaths.map((skillPath) => [skillPath, { enabled: false }]),
    );
    const webSearchMcp = inventory.supportsStandaloneWebSearch
      ? {}
      : {
          [RCODEX_WEB_SEARCH_MCP_SERVER_NAME]: {
            enabled: true,
            url: RCODEX_WEB_SEARCH_MCP_URL,
            enabled_tools: RCODEX_WEB_SEARCH_MCP_TOOLS,
            default_tools_approval_mode: "approve",
            supports_parallel_tool_calls: false,
          },
        };

    return {
      permissionProfile,
      runtimeWorkspaceRoots: [workspacePath],
      baseInstructions: ASSISTANT_BASE_INSTRUCTIONS,
      developerInstructions: ASSISTANT_DEVELOPER_INSTRUCTIONS,
      config: {
        // 旧日常助手线程在切换到空 environment 前也不得扫描本机 AGENTS.md。
        project_doc_max_bytes: 0,
        web_search: inventory.supportsStandaloneWebSearch ? "live" : "disabled",
        tools: { web_search: inventory.supportsStandaloneWebSearch },
        permissions: {
          [ASSISTANT_WEB_PERMISSION]: {
            filesystem: readFilesystem,
            network: { enabled: false },
          },
          [ASSISTANT_MEMORY_WRITE_PERMISSION]: {
            filesystem: writeFilesystem,
            network: { enabled: false },
          },
        },
        mcp_servers: {
          ...disabledMcpServers,
          ...webSearchMcp,
        },
        skills: disabledSkills,
      },
    };
  }

  private async loadExtensionInventory(
    cwd: string,
    forceRefresh: boolean,
  ): Promise<AssistantExtensionInventory> {
    if (
      !forceRefresh
      && this.cachedInventory
      && this.cachedInventory.expiresAt > this.now()
    ) {
      return this.cachedInventory.value;
    }

    const [configResponse, skillsResponse] = await Promise.all([
      this.client.readConfig(),
      this.client.listSkills(cwd, forceRefresh),
    ]);
    const config = configResponse.config ?? {};
    const mcpServers = config.mcp_servers;
    const mcpServerNames = mcpServers && typeof mcpServers === "object"
      ? Object.keys(mcpServers)
      : [];
    const skillEntries = skillsResponse.data ?? [];
    if (skillEntries.some((entry) => entry.errors.length > 0)) {
      throw new Error("assistant_skill_inventory_unavailable");
    }
    const skillPaths = skillEntries.flatMap((entry) =>
      entry.skills.map((skill) => skill.path)
    );
    if (
      mcpServerNames.length > MAX_EXTENSION_ENTRIES
      || skillPaths.length > MAX_EXTENSION_ENTRIES
    ) {
      throw new Error("assistant_extension_inventory_too_large");
    }

    const value = {
      mcpServerNames: [...new Set(mcpServerNames)],
      skillPaths: [...new Set(skillPaths)],
      supportsStandaloneWebSearch: supportsStandaloneWebSearch(config),
    };
    this.cachedInventory = {
      expiresAt: this.now() + this.cacheTtlMs,
      value,
    };
    return value;
  }
}
