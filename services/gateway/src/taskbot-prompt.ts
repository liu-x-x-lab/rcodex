import path from "node:path";
import { formatTaskBotSkillsForPrompt } from "./taskbot-skills.js";
import {
  TASKBOT_MAX_KNOWLEDGE_INDEX_BYTES,
  type TaskBotConfig,
  type TaskBotCoreFiles,
  type TaskBotKnowledgeFileMeta,
  type TaskBotTaskConfirmation,
  type TaskBotTaskSource,
} from "./taskbot-types.js";

export interface BuildTaskBotPromptInput {
  bot: TaskBotConfig;
  botHomeDir: string;
  /** 独立交付产物根目录（有托管根目录时指向 `<managedDataRoot>/taskbots/<botId>/outputs`）。 */
  outputsDir?: string;
  coreFiles: TaskBotCoreFiles;
  knowledgeFiles: TaskBotKnowledgeFileMeta[];
  stage: "direct" | "analyze" | "execute";
  taskId: string;
  inputMarkdown: string;
  planMarkdown?: string;
  confirmations?: TaskBotTaskConfirmation[];
  source?: TaskBotTaskSource;
  worktreeBranch?: string;
  /** 启用 MemoryBridge 按需检索时注入的 L0/L1 压缩上下文并替代全量 MEMORY.md 灌注。 */
  memoryContextBlock?: string;
  compactMemory?: boolean;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KiB`;
}

/** 构造紧凑的知识库索引清单，严格限制总字节数，由 Agent 按需读原文。 */
export function formatKnowledgeIndex(
  botHomeDir: string,
  knowledgeFiles: TaskBotKnowledgeFileMeta[],
  repoKnowledgePaths: string[],
): string {
  const lines: string[] = [];
  const knowledgeRoot = path.join(botHomeDir, "knowledge");
  lines.push(`知识库根目录: ${knowledgeRoot}`);
  if (knowledgeFiles.length === 0) {
    lines.push("- （当前知识库目录暂无文档）");
  } else {
    let usedBytes = Buffer.byteLength(lines.join("\n"), "utf8");
    let omitted = 0;
    for (const file of knowledgeFiles) {
      const line = `- \`${file.path}\` — ${file.title} (${formatBytes(file.sizeBytes)})`;
      const nextBytes = usedBytes + Buffer.byteLength(line, "utf8") + 1;
      if (nextBytes > TASKBOT_MAX_KNOWLEDGE_INDEX_BYTES - 120) {
        omitted += 1;
        continue;
      }
      lines.push(line);
      usedBytes = nextBytes;
    }
    if (omitted > 0) {
      lines.push(`- （其余 ${omitted} 篇文档未展开，可直接在知识库根目录按需检索）`);
    }
  }
  if (repoKnowledgePaths.length > 0) {
    lines.push("");
    lines.push("关联仓库只读文档路径:");
    for (const rel of repoKnowledgePaths) {
      lines.push(`- \`${rel}\``);
    }
  }
  return lines.join("\n");
}

function formatSourceContext(source?: TaskBotTaskSource): string {
  if (!source) return "";
  const parts: string[] = [];
  if (source.platform) parts.push(`来源平台: ${source.platform}`);
  if (source.conversationTitle || source.conversationId) {
    parts.push(`来源会话: ${source.conversationTitle ?? source.conversationId}`);
  }
  if (source.senderName || source.senderId) {
    parts.push(`触发人: ${source.senderName ?? source.senderId}`);
  }
  return parts.length > 0 ? parts.join(" | ") : "";
}

function formatStageDirective(input: BuildTaskBotPromptInput): string {
  const memoryPath = path.join(input.botHomeDir, "MEMORY.md");
  if (input.stage === "analyze") {
    return [
      "## 当前执行阶段：只读分析与方案评审（Stage 1）",
      "- **严格禁止修改任何代码文件、配置文件或执行写入/提交/部署类命令**。",
      "- 允许读取绑定仓库代码、查阅知识库目录中的文档以及读取本小助手的 `MEMORY.md`。",
      "- 请结合真实代码与知识库完成去重、归类、优先级评估与可执行技术方案，并明确风险点与验证计划。",
      "- 你的完整输出将直接呈现给管理员进行确认，确认后才会进入执行阶段。",
    ].join("\n");
  }

  if (input.stage === "execute") {
    const branchLine = input.worktreeBranch
      ? `- 当前已为本任务创建隔离分支 \`${input.worktreeBranch}\`，请在当前工作目录安全开发并验证，不要推送远端或切换到其他分支。`
      : "- 请在当前绑定的工作目录按方案稳妥实施，避免越权修改无关文件。";
    return [
      "## 当前执行阶段：管理员已确认，开始正式执行（Stage 2）",
      branchLine,
      "- 请严格按照下方「已确认方案」与「管理员确认意见」完成开发、测试与校验。",
      `- 如本次任务沉淀出有长期价值的架构约定、排障结论或重要决策，可精炼更新 \`${memoryPath}\`（保持简洁，禁止写入无关过程日志）。`,
      "- 最后请输出清晰的交付摘要：完成项、关键改动文件、验证结果与注意事项。",
    ].join("\n");
  }

  return [
    "## 当前执行阶段：直接执行（Direct）",
    "- 请严格遵循本小助手的身份与沟通风格（IDENTITY）、行为规范（SOUL）、长期记忆（MEMORY）与知识库完成本次对话或任务。",
    `- 系统会在对话结束后自动提炼长期约定、技术决策与风格偏好写入 \`${memoryPath}\` 及每日记忆流水；若用户明确要求「记住某条规则」或调整你的风格/称呼，请在回复中清晰复述确认。`,
  ].join("\n");
}

function formatPersonaBootstrapDirective(input: Omit<BuildTaskBotPromptInput, "inputMarkdown">): string {
  const autoBootstrap = input.bot.memoryPolicy?.autoPersonaBootstrap !== false;
  const personaState = input.coreFiles.personaState;
  if (!autoBootstrap || input.stage !== "direct" || personaState?.bootstrapStatus !== "pending") {
    return "";
  }
  const missing = personaState.missingDimensions.length > 0
    ? personaState.missingDimensions.join("、")
    : "服务对象与业务域、沟通语气、汇报偏好、协作红线";
  return [
    "## 初次人格引导（Orca Bootstrap 协议）",
    `- 当前你的身份档案（IDENTITY.md）尚处于初始阶段，待完善维度：${missing}。`,
    "- 若用户本轮是在打招呼、了解你或主动设定人设，请自然、亲切且简短地提出 2~3 个具体问题，引导用户明确你的职责范围、沟通语气、称呼/汇报格式与协作红线。",
    "- 若用户本轮直接下达了具体业务/研发任务，**严禁打断正事**，优先高质量完成任务，仅在回复末尾用 1 句简短附言提示“若希望我按特定风格或称呼汇报，随时告诉我即可”。",
  ].join("\n");
}

const MEMORY_COMPACT_MAX_CHARS = 350;
const MEMORY_COMPACT_SUFFIX = "（完整记录见 MEMORY.md，可按需读取）";
const PERMANENT_MEMORY_HEADING_RE =
  /(?:长期约定|常驻摘要|核心约定|长期协作约定|行为红线|自查基线|Pinned|Core\s+Rules)/iu;

/**
 * 紧凑安全生成 MEMORY.md 短摘要（<= 350 字符）：
 * - 按行解析并优先保留常驻章节下的完整条目行；
 * - 遇到单行超限时跳过该行或仅保留完整标题，严禁将约束切碎成半句；
 * - 若有未展示行，末尾附单行提示，原文件保持只读不变。
 */
export function compactTaskBotMemorySummary(rawMemory: string, maxChars = MEMORY_COMPACT_MAX_CHARS): string {
  const trimmed = rawMemory.trim();
  if (!trimmed) return "";
  if ([...trimmed].length <= maxChars) return trimmed;

  const lines = trimmed.split(/\r?\n/).map((line) => line.trimEnd());
  interface MemorySection {
    heading?: string;
    priority: number;
    items: string[];
  }
  const sections: MemorySection[] = [];
  let current: MemorySection = { priority: 1, items: [] };
  sections.push(current);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^#{1,6}\s+/.test(line)) {
      const isPermanent = PERMANENT_MEMORY_HEADING_RE.test(line);
      current = { heading: line, priority: isPermanent ? 0 : 1, items: [] };
      sections.push(current);
      continue;
    }
    current.items.push(line);
  }

  const orderedSections = [...sections]
    .filter((s) => s.heading || s.items.length > 0)
    .sort((a, b) => a.priority - b.priority);

  const suffixOverhead = 1 + [...MEMORY_COMPACT_SUFFIX].length;
  const bodyBudget = Math.max(40, maxChars - suffixOverhead);
  const selectedLines: string[] = [];
  let usedChars = 0;
  let omittedAny = false;

  const tryAppendLine = (candidate: string): boolean => {
    const sep = selectedLines.length > 0 ? 1 : 0;
    const len = [...candidate].length;
    if (usedChars + sep + len > bodyBudget) return false;
    selectedLines.push(candidate);
    usedChars += sep + len;
    return true;
  };

  for (const section of orderedSections) {
    if (section.items.length === 0) continue;
    const beforeCount = selectedLines.length;
    let headingAppended = false;
    if (section.heading) {
      headingAppended = tryAppendLine(section.heading);
      if (!headingAppended) {
        omittedAny = true;
        continue;
      }
    }
    let sectionItemAdded = false;
    for (const item of section.items) {
      if (tryAppendLine(item)) {
        sectionItemAdded = true;
        continue;
      }
      // 单行超限时绝不切半句，最多提取完整小标题（如 `- **规则名**`）或直接跳过
      const boldTitleMatch = /^([-*]\s+\*\*[^*]+\*\*)\s*[：:]/u.exec(item);
      if (boldTitleMatch?.[1] && tryAppendLine(boldTitleMatch[1])) {
        sectionItemAdded = true;
      }
      omittedAny = true;
    }
    if (headingAppended && !sectionItemAdded && selectedLines.length === beforeCount + 1) {
      const popped = selectedLines.pop();
      if (popped) {
        usedChars = Math.max(0, usedChars - [...popped].length - (selectedLines.length > 0 ? 1 : 0));
      }
      omittedAny = true;
    }
  }

  if (selectedLines.length === 0) {
    const firstHeading = orderedSections.find((s) => s.heading)?.heading;
    if (firstHeading && [...firstHeading].length + suffixOverhead <= maxChars) {
      return `${firstHeading}\n${MEMORY_COMPACT_SUFFIX}`;
    }
    return MEMORY_COMPACT_SUFFIX;
  }

  const body = selectedLines.join("\n");
  return omittedAny ? `${body}\n${MEMORY_COMPACT_SUFFIX}` : body;
}

/** 构建隐藏系统指令（身份档案、人设规范、专属记忆、知识库索引与阶段规则），不与用户输入混排展示。 */
export function buildTaskBotHiddenInstructions(
  input: Omit<BuildTaskBotPromptInput, "inputMarkdown">,
): string {
  const sections: string[] = [];
  const identityPath = path.join(input.botHomeDir, "IDENTITY.md");
  const memoryPath = path.join(input.botHomeDir, "MEMORY.md");
  const soulPath = path.join(input.botHomeDir, "SOUL.md");
  const rawOutputsDir = input.outputsDir?.trim() || path.join(input.botHomeDir, "outputs");
  const outputsDir = `${rawOutputsDir.replace(/[\\/]+$/, "")}${path.sep}`;

  sections.push(
    `[TaskBot 运行上下文 | 小助手: ${input.bot.name} (${input.bot.id}) | 任务单: ${input.taskId}]`,
    `小助手主目录: ${input.botHomeDir}`,
    `默认交付目录: ${outputsDir}`,
    `IDENTITY 文件: ${identityPath}`,
    `SOUL 文件: ${soulPath}`,
    `MEMORY 文件: ${memoryPath}`,
  );

  const sourceLine = formatSourceContext(input.source);
  if (sourceLine) {
    sections.push(sourceLine);
  }

  sections.push(
    "",
    "=== 默认交付目录与产物输出规范 ===",
    `- 凡用户要求生成的独立交付产物（报告、方案文档、Word/PDF/Excel、ZIP 压缩包、图表/原型等非修改项目源码任务），默认写入 \`${outputsDir}\`（目录不存在时自动创建），严禁写入 \`/tmp\` 或污染绑定代码仓库根目录。`,
    `- 产物生成后，请在回复中附上标准 \`file://\` 绝对路径 Markdown 链接（如 \`[交付文件](file://${outputsDir}example.pdf)\`），以便桌面端与移动端一键预览或下载。`,
    !input.bot.workspacePath
      ? `- 未绑定项目，所有交付文件必须保存在 ${outputsDir} 内。禁止写入 .gemini/ 或其他目录。只读阶段禁止写入。交付前确认文件存在且链接指向该目录。`
      : "- 仅当任务明确要求修改绑定代码仓库源码，或用户显式指定目标路径时，才写入对应路径（若当前处于只读分析阶段，仍须严格遵守下方只读禁止写入约束）。",
  );

  if (input.coreFiles.identity?.trim()) {
    sections.push("", "=== 小助手身份与风格（IDENTITY.md） ===", input.coreFiles.identity.trim());
  }
  const skillsSection = formatTaskBotSkillsForPrompt(input.bot.skills);
  if (skillsSection) {
    sections.push("", "=== 小助手专属技能（Skills） ===", skillsSection);
  }
  sections.push("", "=== 小助手人设与规范（SOUL.md） ===", input.coreFiles.soul.trim() || "（未填写）");
  if (input.compactMemory) {
    const digest = compactTaskBotMemorySummary(input.coreFiles.memory);
    sections.push(
      "",
      "=== 小助手长期记忆摘要（MEMORY.md） ===",
      digest || "（暂无记录）",
    );
    if (input.memoryContextBlock?.trim()) {
      sections.push("", "=== 记忆与项目索引（L0/L1 按需指针） ===", input.memoryContextBlock.trim());
    }
  } else {
    sections.push("", "=== 小助手长期记忆（MEMORY.md） ===", input.coreFiles.memory.trim() || "（暂无记录）");
    if (input.memoryContextBlock?.trim()) {
      sections.push("", "=== 记忆与项目索引（L0/L1 按需指针） ===", input.memoryContextBlock.trim());
    }
  }
  sections.push(
    "",
    "=== 小助手知识库索引（可按需读取原文） ===",
    formatKnowledgeIndex(input.botHomeDir, input.knowledgeFiles, input.bot.repoKnowledgePaths),
  );
  sections.push("", formatStageDirective({ ...input, inputMarkdown: "" }));

  const bootstrapDirective = formatPersonaBootstrapDirective(input);
  if (bootstrapDirective) {
    sections.push("", bootstrapDirective);
  }

  if (input.stage === "execute" && input.planMarkdown?.trim()) {
    sections.push("", "=== 已生成的分析与方案（plan.md） ===", input.planMarkdown.trim());
  }

  if (input.confirmations && input.confirmations.length > 0) {
    const notes = input.confirmations.map((item) => {
      const label = item.action === "confirm" ? "确认执行" : item.action === "revise" ? "补充重析" : "取消";
      const who = item.operator ? `（操作人: ${item.operator}）` : "";
      return `- [${item.at}] ${label}${who}${item.note ? `: ${item.note}` : ""}`;
    });
    sections.push("", "=== 管理员反馈与确认记录 ===", notes.join("\n"));
  }

  return sections.join("\n");
}

export function buildTaskBotPrompt(input: BuildTaskBotPromptInput): string {
  return [
    buildTaskBotHiddenInstructions(input),
    "",
    "=== 本次任务输入 ===",
    input.inputMarkdown.trim(),
  ].join("\n");
}

/** 从 Markdown 报告提取可读短摘要，用于任务列表与 Webhook 通知。 */
export function summarizeMarkdown(text: string | undefined, maxChars = 360): string | undefined {
  if (!text) return undefined;
  const cleaned = text
    .replace(/```[\s\S]*?```/g, " [代码块] ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return undefined;
  const chars = [...cleaned];
  return chars.length <= maxChars ? cleaned : `${chars.slice(0, maxChars - 1).join("")}…`;
}
