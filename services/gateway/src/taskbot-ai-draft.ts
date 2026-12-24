import {
  generateAiDraftJson,
  type AiDraftModelSelection,
  type AiDraftSessionAccess,
} from "./ai-draft-generator.js";
import type { TaskBotCuratorProviderAccess } from "./taskbot-memory-curator.js";
import {
  TASKBOT_AVATAR_ACCESSORIES,
  TASKBOT_AVATAR_MASCOTS,
  TASKBOT_AVATAR_PALETTES,
  TASKBOT_EXECUTION_MODES,
  TASKBOT_TEMPLATES,
  TaskBotValidationError,
  type TaskBotAvatarAccessory,
  type TaskBotAvatarMascot,
  type TaskBotAvatarPalette,
  type TaskBotExecutionMode,
  type TaskBotTemplate,
} from "./taskbot-types.js";
import type { LightweightLlmUsageRecord } from "./usage-ledger.js";

export const AI_DRAFT_PROMPT_MAX_CHARS = 2_000;

export interface AiDraftResponseMeta {
  providerConfigId?: string;
  provider?: string;
  model?: string;
  channel: "lightweight" | "session";
  durationMs: number;
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
  };
}

export interface TaskBotAiDraft {
  name: string;
  description?: string;
  identity?: string;
  soul?: string;
  template?: TaskBotTemplate;
  executionMode?: TaskBotExecutionMode;
  avatar?: {
    mascot: TaskBotAvatarMascot;
    accessory: TaskBotAvatarAccessory;
    palette: TaskBotAvatarPalette;
  };
}

export interface GenerateTaskBotAiDraftServiceInput {
  prompt: string;
  workspacePath?: string;
  selection?: AiDraftModelSelection;
  providers: TaskBotCuratorProviderAccess;
  sessions?: AiDraftSessionAccess;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  onUsage?: (record: LightweightLlmUsageRecord) => void;
  fallbackWorkspacePath?: string;
  fastTimeoutMs?: number;
  fallbackTimeoutMs?: number;
}

export interface TaskBotAiDraftResponse {
  ok: true;
  draft: TaskBotAiDraft;
  meta: AiDraftResponseMeta;
  warnings?: string[];
}

const VALID_TEMPLATES = new Set<string>(TASKBOT_TEMPLATES);
const VALID_EXECUTION_MODES = new Set<string>(TASKBOT_EXECUTION_MODES);
const VALID_MASCOTS = new Set<string>(TASKBOT_AVATAR_MASCOTS);
const VALID_ACCESSORIES = new Set<string>(TASKBOT_AVATAR_ACCESSORIES);
const VALID_PALETTES = new Set<string>(TASKBOT_AVATAR_PALETTES);

export function validateAiDraftPrompt(rawPrompt: unknown): string {
  const prompt = typeof rawPrompt === "string" ? rawPrompt.trim() : "";
  if (!prompt) {
    throw new TaskBotValidationError("请先输入描述内容再生成", "ai_draft_prompt_required", 400);
  }
  if (prompt.length > AI_DRAFT_PROMPT_MAX_CHARS) {
    throw new TaskBotValidationError(
      `描述内容不能超过 ${AI_DRAFT_PROMPT_MAX_CHARS} 个字符`,
      "ai_draft_prompt_too_long",
      400,
    );
  }
  return prompt;
}

export function normalizeTaskBotAiDraft(
  raw: Record<string, unknown>,
  fallbackLabel: string,
  warnings: string[],
  hasWorkspace = false,
): TaskBotAiDraft {
  const rawName = typeof raw.name === "string" ? raw.name.replace(/\s+/g, " ").trim() : "";
  const fallbackName = fallbackLabel.replace(/\s+/g, " ").trim().slice(0, 24) || "智能体助手";
  let name = rawName.slice(0, 80);
  if (!name) {
    name = fallbackName;
    warnings.push("AI 未提供有效名称，已按需求摘要填充默认名称");
  }

  const description = typeof raw.description === "string"
    ? raw.description.replace(/\s+/g, " ").trim().slice(0, 300)
    : undefined;
  const identity = typeof raw.identity === "string"
    ? raw.identity.trim().slice(0, 3_500)
    : undefined;
  const soul = typeof raw.soul === "string"
    ? raw.soul.trim().slice(0, 6_000)
    : undefined;

  const rawTemplate = typeof raw.template === "string" ? raw.template.trim() : "";
  const template: TaskBotTemplate = VALID_TEMPLATES.has(rawTemplate)
    ? (rawTemplate as TaskBotTemplate)
    : hasWorkspace
      ? "dev-assistant"
      : "blank";

  const rawMode = typeof raw.executionMode === "string" ? raw.executionMode.trim() : "";
  const executionMode: TaskBotExecutionMode = VALID_EXECUTION_MODES.has(rawMode)
    ? (rawMode as TaskBotExecutionMode)
    : template === "qa-analyst"
      ? "direct"
      : "plan-then-execute";

  const rawAvatar =
    raw.avatar && typeof raw.avatar === "object" && !Array.isArray(raw.avatar)
      ? (raw.avatar as Record<string, unknown>)
      : {};
  const mascot = VALID_MASCOTS.has(String(rawAvatar.mascot ?? ""))
    ? (String(rawAvatar.mascot) as TaskBotAvatarMascot)
    : "coral";
  const accessory = VALID_ACCESSORIES.has(String(rawAvatar.accessory ?? ""))
    ? (String(rawAvatar.accessory) as TaskBotAvatarAccessory)
    : "spark";
  const palette = VALID_PALETTES.has(String(rawAvatar.palette ?? ""))
    ? (String(rawAvatar.palette) as TaskBotAvatarPalette)
    : "coral";

  return {
    name,
    ...(description ? { description } : {}),
    ...(identity ? { identity } : {}),
    ...(soul ? { soul } : {}),
    template,
    executionMode,
    avatar: { mascot, accessory, palette },
  };
}

export function buildTaskBotAiDraftInstructions(): string {
  return [
    "你是 rCodex 智能体配置架构师。请根据管理员提供的职责描述，设计一个立即可用的智能体配置草稿。",
    "严格只输出一个合法 JSON 对象，不要附加解释文字，不要输出 Markdown 正文。",
    "JSON 字符串值（如 identity、soul）中的 Markdown 如需引号请使用中文引号或转义后的 \\\"，禁止出现未转义的英文双引号。",
    "JSON 字段规范：",
    "- name: string（简练中文名称或角色名，2~24 字，不超过 80 字）",
    "- description: string（一句话职责简介，20~120 字）",
    "- identity: string（Markdown 格式的 `# 身份设定（IDENTITY）`，含定位、核心职责、输出标准）",
    "- soul: string（Markdown 格式的 `# 行为准则（SOUL）`，含工作流程、质量与安全红线）",
    `- template: "${TASKBOT_TEMPLATES.join('" | "')}"`,
    `- executionMode: "${TASKBOT_EXECUTION_MODES.join('" | "')}"（研发/工程执行选 "plan-then-execute"，问答/分析/巡检选 "direct"）`,
    `- avatar: { "mascot": "${TASKBOT_AVATAR_MASCOTS.join('"|"')}", "accessory": "${TASKBOT_AVATAR_ACCESSORIES.join('"|"')}", "palette": "${TASKBOT_AVATAR_PALETTES.join('"|"')}" }`,
  ].join("\n");
}

export async function generateTaskBotAiDraft(
  input: GenerateTaskBotAiDraftServiceInput,
): Promise<TaskBotAiDraftResponse> {
  const prompt = validateAiDraftPrompt(input.prompt);
  const startedAt = Date.now();
  const userPrompt = [
    `管理员需求描述：${prompt}`,
    input.workspacePath?.trim()
      ? `绑定工作目录：${input.workspacePath.trim()}（属于代码/工程工作区场景）`
      : "未绑定代码工作目录（偏通用/咨询/分析/运营场景）",
  ].join("\n");

  const generated = await generateAiDraftJson({
    instructions: buildTaskBotAiDraftInstructions(),
    userPrompt,
    title: "[AI 创建智能体]",
    selection: input.selection,
    providers: input.providers,
    sessions: input.sessions,
    signal: input.signal,
    fetchImpl: input.fetchImpl,
    onUsage: input.onUsage,
    fallbackWorkspacePath: input.fallbackWorkspacePath,
    fastTimeoutMs: input.fastTimeoutMs,
    fallbackTimeoutMs: input.fallbackTimeoutMs,
  });

  const warnings: string[] = [];
  const draft = normalizeTaskBotAiDraft(
    generated.data,
    prompt,
    warnings,
    Boolean(input.workspacePath?.trim()),
  );

  return {
    ok: true,
    draft,
    meta: {
      providerConfigId: generated.providerConfigId,
      provider: generated.providerType,
      ...(generated.model ? { model: generated.model } : {}),
      channel: generated.path === "fast" ? "lightweight" : "session",
      durationMs: Math.max(1, Date.now() - startedAt),
      ...(generated.usage ? { usage: generated.usage } : {}),
    },
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}
