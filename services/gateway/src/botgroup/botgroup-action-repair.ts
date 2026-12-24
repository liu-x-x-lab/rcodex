import type { RemoteSession } from "../session.js";
import type { CodexAppServerClient } from "../codex-app-server-client.js";
import type { StoredProviderConfig } from "../provider-config.js";
import { createHandoffSummarizer } from "../session-handoff-model.js";
import { parseAutonomousBotOutput, type MissedBotGroupActionIntent } from "./botgroup-autonomous.js";
import type { BotGroupActionContext } from "./botgroup-action-tool-policy.js";

/** null 表示未发起采样，undefined 表示已发起但没有可用结果。 */
export type ActionSampler = (
  session: RemoteSession,
  instructions: string,
  text: string,
  signal: AbortSignal,
) => Promise<string | undefined | null>;

export function createActionSampler(
  client: Pick<CodexAppServerClient, "request">,
  getProvider: (id: string) => StoredProviderConfig | undefined,
): ActionSampler {
  return async (source, instructions, text, signal) => {
    if (source.activeTurnId || source.status !== "completed") return null;
    if (source.provider === "codex") {
      // 原生采样只读取本轮已结束的上下文，不会追加用户消息或启动工具。
      const turnId = source.lastCompletedTurnId;
      if (!turnId) return null;
      const result = await client.request<{ sourceTurnId: string; text: string | null }>(
        "thread/sample",
        {
          threadId: source.providerSessionId || source.id,
          providerConfigId: source.providerConfigId,
          ...(source.codexAccountId ? { codexAccountId: source.codexAccountId } : {}),
          expectedTurnId: turnId,
          disableMcp: true,
          allowInProgressTurn: false,
          prompt: instructions,
        },
        { signal },
      );
      return result.sourceTurnId === turnId ? (result.text ?? undefined) : undefined;
    }
    const config = source.providerConfigId && getProvider(source.providerConfigId);
    if (!config || (config.type !== "claude-code" && config.type !== "openai-compatible")) return null;
    // 非原生采样只传本轮输出，复用交接摘要已有的无工具、无插件调用。
    return createHandoffSummarizer(client, { instructions, signal })(source, config, {
      turnId: source.lastCompletedTurnId ?? "",
      cutoffAt: source.lastUpdatedAt,
      text: text.slice(-12000),
    });
  };
}

/** 单次纠偏只提取动作，公屏沿用首轮正文。 */
export async function repairBotGroupAction(
  sample: ActionSampler,
  session: RemoteSession,
  text: string,
  intent: MissedBotGroupActionIntent,
  context: BotGroupActionContext,
  signal: AbortSignal,
  timeoutMs = 30_000,
) {
  if (signal.aborted) return null;
  const abortSignal = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
  const handles =
    intent.kind === "missed_delegate"
      ? intent.mentionedHandles
      : context.members
          .filter((m) =>
            context.allowedTargetBotIds
              ? context.allowedTargetBotIds.has(m.botId)
              : m.botId !== context.botId,
          )
          .map((m) => m.handle);
  const allowDelegate = context.allowDelegate && intent.kind !== "missed_ask_user";
  const allowAskUser = context.allowAskUser && intent.kind !== "missed_delegate";
  const prompt = [
    "上一条回复可能遗漏协作动作：" + intent.reason,
    "仅按原回复中明确表达的意图修复，不得新增指令或引用隐藏信息。",
    "禁止调用任何工具，不要重复正文。只输出一个合法单层 JSON 的 botgroup-action 代码块，无需动作则回复 [PASS]。",
    allowDelegate ? "可用 delegate，handoffs 中写 to 和 task。候选成员：" + handles.join("、") : "",
    allowAskUser ? "可用 ask_user，填写 question 和 2 至 6 个 options。" : "",
  ]
    .filter(Boolean)
    .join("\n");
  const attempt = async () => {
    const rawText = await sample(session, prompt, text, abortSignal);
    if (rawText === null) return null;
    if (!rawText || abortSignal.aborted) return;
    const parsed = parseAutonomousBotOutput({
      rawText,
      members: context.members,
      nameByBotId: context.nameByBotId,
      senderBotId: context.botId,
    });
    if (parsed.action === "delegate" && allowDelegate && parsed.handoffs.length) {
      // 明确点名的补问不能改派给未提及的成员。
      if (
        intent.kind === "missed_delegate" &&
        parsed.handoffs.some((h) => !intent.mentionedHandles.includes(h.handle))
      )
        return;
      return parsed;
    }
    if (
      parsed.action === "ask_user" &&
      allowAskUser &&
      parsed.question &&
      (parsed.askUserOptions?.length ?? 0) >= 2
    )
      return parsed;
    return undefined;
  };
  let cancel!: () => void;
  const cancelled = new Promise<undefined>((resolve) => {
    cancel = () => resolve(undefined);
    abortSignal.addEventListener("abort", cancel, { once: true });
  });
  try {
    return await Promise.race([attempt(), cancelled]);
  } catch {
    return undefined;
  } finally {
    abortSignal.removeEventListener("abort", cancel);
  }
}
