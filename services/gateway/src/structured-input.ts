import type { InputRequest, InputRequestQuestion } from "./input-request.js";

export const MAX_INPUT_BYTES = 128 * 1024;
export const MAX_INPUT_QUESTIONS = 32;
export const MAX_INPUT_OPTIONS = 64;

export class InputRequestError extends Error {
  constructor(readonly code: string, message: string, readonly statusCode = 409) { super(message); }
}
function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function text(value: unknown): value is string { return typeof value === "string" && value.trim().length > 0; }
function bounded(questions: unknown): questions is unknown[] {
  return Array.isArray(questions) && questions.length > 0 && questions.length <= MAX_INPUT_QUESTIONS
    && Buffer.byteLength(JSON.stringify(questions), "utf8") <= MAX_INPUT_BYTES;
}
export function parseAsyncQuestions(item: Record<string, unknown>): InputRequestQuestion[] | undefined {
  if (item.delivery !== "async" || !bounded(item.questions)) return;
  const questions: InputRequestQuestion[] = [];
  for (const [index, raw] of item.questions.entries()) {
    if (!record(raw) || !text(raw.title)) return;
    const options = raw.options ?? [];
    if (!Array.isArray(options) || options.length > MAX_INPUT_OPTIONS || !options.every(text)) return;
    questions.push({ id: "q" + (index + 1), header: "", question: raw.title, isOther: true, isSecret: false,
      options: options.map((label) => ({ label, description: "" })) });
  }
  return questions;
}
export function parseRpcQuestions(rawQuestions: unknown): InputRequestQuestion[] | undefined {
  if (!bounded(rawQuestions)) return;
  const questions: InputRequestQuestion[] = [];
  const ids = new Set<string>();
  for (const raw of rawQuestions) {
    if (!record(raw) || !text(raw.id) || !text(raw.question) || ids.has(raw.id)) return;
    ids.add(raw.id);
    const options = raw.options ?? [];
    if (!Array.isArray(options) || options.length > MAX_INPUT_OPTIONS
      || options.some((option) => !record(option) || !text(option.label))) return;
    questions.push({ id: raw.id, header: typeof raw.header === "string" ? raw.header : "",
      question: raw.question, isOther: raw.isOther === true, isSecret: raw.isSecret === true,
      ...(raw.multiSelect === true ? { multiSelect: true } : {}),
      options: options.map((option) => ({ label: option.label as string,
        description: typeof option.description === "string" ? option.description : "" })) });
  }
  return questions;
}
/** 超限整份走文本回退，不能静默删掉候选项。 */
export function asyncQuestionFields(item: Record<string, unknown>): Record<string, unknown> {
  return parseAsyncQuestions(item) ? { delivery: "async", questions: item.questions } : {};
}
export function validateInputAnswers(questions: InputRequestQuestion[], raw: unknown, skipped: unknown = []) {
  const invalid = (message: string): never => { throw new InputRequestError("invalid_input_answers", message, 400); };
  if (!record(raw) || !Array.isArray(skipped) || !skipped.every(text)
    || Buffer.byteLength(JSON.stringify({ raw, skipped }), "utf8") > MAX_INPUT_BYTES) return invalid("回答格式不正确或内容过长");
  const ids = new Set(questions.map((question) => question.id));
  if (Object.keys(raw).some((id) => !ids.has(id)) || skipped.some((id) => !ids.has(id))) return invalid("回答中包含未知问题");
  const skippedIds = new Set<string>(skipped);
  const answers: Record<string, string[]> = {};
  for (const question of questions) {
    const values = raw[question.id] ?? [];
    if (!Array.isArray(values) || values.length > (question.multiSelect ? MAX_INPUT_OPTIONS + 1 : 1)
      || values.some((value) => typeof value !== "string")) return invalid("每题请选择允许的选项或填写回答");
    const selected = values.map((value: string) => value.trim());
    if (selected.some((value: string) => !value) || new Set(selected).size !== selected.length) return invalid("回答不能包含空值或重复选项");
    const answer = selected[0];
    if (skippedIds.has(question.id)) {
      if (answer) return invalid("同一题不能同时回答和跳过");
    } else if (!answer) {
      return invalid("请回答每个问题，或明确选择暂不回答");
    } else {
      if (question.options.length && !question.isOther && selected.some((value: string) => !question.options.some((option) => option.label === value))) return invalid("请选择题目提供的选项");
      Object.defineProperty(answers, question.id, { value: selected, enumerable: true, writable: true, configurable: true });
    }
  }
  // 全部题目显式跳过仍是有效提交；不能和没有作答的空请求混为一谈。
  if (!Object.keys(answers).length && !skippedIds.size) return invalid("请回答每个问题，或明确选择暂不回答");
  return { answers, skippedQuestionIds: [...skippedIds] };
}
export function buildInputAnswerPrompt(questions: InputRequestQuestion[], answers: Record<string, string[]>, skipped: string[]): string {
  return "回答你刚才提出的问题：\n\n" + questions.map((q, i) =>
    (i + 1) + ". " + q.question + "\n" + (skipped.includes(q.id) ? "暂不回答" : (answers[q.id] ?? []).join("\n")),
  ).join("\n\n");
}
export function redactInputAnswers(questions: InputRequestQuestion[], answers: Record<string, string[]>): Record<string, string[]> {
  return Object.fromEntries(Object.entries(answers).map(([id, values]) =>
    [id, questions.find((q) => q.id === id)?.isSecret ? ["••••"] : values]));
}

/** 投影/持久化待回答提问前剥离或脱敏答案字段，防止意外泄漏明文密码/秘钥。 */
export function sanitizePendingInputRequest(request: InputRequest): InputRequest {
  if (!request.answers) return { ...request };
  return {
    ...request,
    answers: redactInputAnswers(request.questions, request.answers),
  };
}

/** 统一解析 TaskBot / BotGroup 运行时问答提交请求体，校验可选 answers 与控制字段类型。 */
export function parseResolveInputBody(body: Record<string, unknown>): {
  answers: Record<string, string[]>;
  options: {
    submissionId?: string;
    skippedQuestionIds?: unknown;
    continueAfterTurn?: boolean;
    cancel?: boolean;
  };
} {
  if (body.answers !== undefined && !record(body.answers)) {
    throw new InputRequestError("invalid_request", "需要提供合法的 answers 对象", 400);
  }
  if (body.submissionId !== undefined && typeof body.submissionId !== "string") {
    throw new InputRequestError("invalid_submission_id", "提交标识不正确", 400);
  }
  return {
    answers: (record(body.answers) ? body.answers : {}) as Record<string, string[]>,
    options: {
      ...(typeof body.submissionId === "string" ? { submissionId: body.submissionId } : {}),
      ...(body.skippedQuestionIds !== undefined ? { skippedQuestionIds: body.skippedQuestionIds } : {}),
      continueAfterTurn: body.continueAfterTurn === true,
      cancel: body.cancel === true,
    },
  };
}
