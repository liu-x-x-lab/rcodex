import type { CodexModelMetadataProfileId } from "./codex-model-metadata-profile.js";

const GPT_OR_O_SERIES_SLUG_PATTERN = /^(?:gpt-|o[1-9]|chatgpt-|codex-)/i;

const APPLY_PATCH_REPLACEMENT_SENTENCE =
  "`apply_patch` is unavailable on this endpoint; use the available shell / file editing tools directly to apply code changes safely and cleanly.";

const SINGLE_CHANNEL_CONTINUITY_SECTION = [
  "## Execution continuity (single-channel endpoint)",
  "",
  "- This endpoint only supports a single final response channel and does NOT support intermediate progress updates.",
  "- Any plain-text assistant message without a tool call immediately terminates the current turn and stops execution.",
  '- Never stop to output progress updates (such as "Next I will..." or "I found the issue and will now edit...") without calling a tool in the same response.',
  "- Continue calling tools step by step until all reading, code edits, tests, and verification are fully completed. Only send a plain-text final answer after everything is done or when user confirmation is genuinely required.",
].join("\n");

const TWO_CHANNELS_BLOCK_PATTERN =
  /(?:^|\n)You have two channels for staying in conversation with the user:\r?\n(?:- [^\n]*(?:commentary|final)[^\n]*(?:\r?\n|$)){1,4}/gi;

const INTERMEDIARY_SECTION_PATTERN =
  /(?:^|\n)## (?:Intermediary updates|Intermediate commentary)\b[\s\S]*?(?=\r?\n#{1,2}\s|$)/g;

const COMMENTARY_SKILL_LINES_PATTERN =
  /(?:^|\n)-? ?(?:Explicitly tell the user|First, tell the user)[^\n]*`?commentary`?[^\n]*(?=\r?\n|$)/gi;

const APPLY_PATCH_BULLET_PAIR_PATTERN =
  /(?:^|\n)-\s+Use `?apply_patch`? for (?:manual code|local file|manual) edits\.[^\n]*(?:\r?\n-\s+Do not use Python to read or write files when a simple shell command or `?apply_patch`? is enough\.[^\n]*)?/gi;

const APPLY_PATCH_INLINE_PAIR_PATTERN =
  /Use `?apply_patch`? for (?:manual code|local file|manual) edits\.[^\n]*/gi;

const PYTHON_APPLY_PATCH_BULLET_PATTERN =
  /(?:^|\n)-\s+Do not use Python to read or write files when a simple shell command or `?apply_patch`? is enough\.[^\n]*/gi;

export interface CodexModelInstructionsAdaptationContext {
  model: string;
  functionToolsOnly?: boolean;
  exactBundled: boolean;
  profileId: CodexModelMetadataProfileId;
  applyPatchToolType: unknown;
}

export function isGptOrOSeriesModelSlug(model: string): boolean {
  return GPT_OR_O_SERIES_SLUG_PATTERN.test(model.trim());
}

/**
 * 清理已禁用 apply_patch 时的编辑条款冲突，允许直接使用 shell / 文件工具修改代码。
 */
export function rewriteApplyPatchConstraints(instructions: string): string {
  if (!instructions.trim()) return instructions;
  let updated = instructions.replace(
    APPLY_PATCH_BULLET_PAIR_PATTERN,
    (match) => `${match.startsWith("\n") ? "\n" : ""}- ${APPLY_PATCH_REPLACEMENT_SENTENCE}`,
  );
  updated = updated.replace(
    APPLY_PATCH_INLINE_PAIR_PATTERN,
    APPLY_PATCH_REPLACEMENT_SENTENCE,
  );
  updated = updated.replace(PYTHON_APPLY_PATCH_BULLET_PATTERN, "");
  return normalizeBlankLines(updated);
}

/**
 * 为不支持 commentary/final 双通道的第三方非 GPT 模型剥离中间汇报诱导并注入单通道防早停约束。
 */
export function rewriteToSingleChannelExecution(instructions: string): string {
  if (!instructions.trim()) return instructions;
  let updated = instructions
    .replace(TWO_CHANNELS_BLOCK_PATTERN, "\n")
    .replace(INTERMEDIARY_SECTION_PATTERN, "")
    .replace(COMMENTARY_SKILL_LINES_PATTERN, "")
    .replace(/repeat already delivered commentary updates/gi, "repeat already delivered updates");

  updated = normalizeBlankLines(updated);
  if (!updated.includes("## Execution continuity (single-channel endpoint)")) {
    const workingWithUserHeading = /^# Working with the user\b.*$/m;
    if (workingWithUserHeading.test(updated)) {
      updated = updated.replace(
        workingWithUserHeading,
        (heading) => `${heading}\n\n${SINGLE_CHANNEL_CONTINUITY_SECTION}`,
      );
    } else {
      updated = `${updated}\n\n${SINGLE_CHANNEL_CONTINUITY_SECTION}`;
    }
  }
  return normalizeBlankLines(updated);
}

/**
 * 按账号类型与模型族严格隔离改写模型元数据中的 base_instructions 与 model_messages.instructions_template。
 */
export function adaptCodexModelInstructions(
  metadata: Record<string, unknown>,
  context: CodexModelInstructionsAdaptationContext,
): void {
  // 场景 1：官方 Codex 账号 100% 原样保留
  if (context.functionToolsOnly !== true) {
    return;
  }

  const isGptFamily =
    context.exactBundled
    || context.profileId !== "openai-compatible-development"
    || isGptOrOSeriesModelSlug(context.model);

  const shouldFixApplyPatch = context.applyPatchToolType === null;
  const shouldAdaptSingleChannel = !isGptFamily;
  if (!shouldFixApplyPatch && !shouldAdaptSingleChannel) {
    return;
  }

  const transform = (text: string): string => {
    let next = text;
    if (shouldFixApplyPatch) {
      next = rewriteApplyPatchConstraints(next);
    }
    if (shouldAdaptSingleChannel) {
      next = rewriteToSingleChannelExecution(next);
    }
    return next;
  };

  if (typeof metadata.base_instructions === "string") {
    metadata.base_instructions = transform(metadata.base_instructions);
  }

  const modelMessages = metadata.model_messages;
  if (
    modelMessages
    && typeof modelMessages === "object"
    && !Array.isArray(modelMessages)
  ) {
    const record = modelMessages as Record<string, unknown>;
    if (typeof record.instructions_template === "string") {
      record.instructions_template = transform(record.instructions_template);
    }
  }
}

function normalizeBlankLines(text: string): string {
  return text.replace(/\n{3,}/g, "\n\n").trim();
}
