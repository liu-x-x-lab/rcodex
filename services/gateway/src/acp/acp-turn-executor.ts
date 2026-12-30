import type { PromptResponse, SessionConfigOption, SessionNotification } from "@agentclientprotocol/sdk";
import {
  type AcpActiveTurnState,
  type AcpRuntimeEvent,
} from "./acp-interaction-handler.js";
import {
  currentConfigValue,
  normalizeAcpTurnTokenUsage,
  resolveEffectiveAcpModel,
  type AcpSessionModelsInfo,
} from "./acp-model-catalog.js";
import { createAcpError, toAcpError, type AcpAgentProfile } from "./acp-profile.js";
import { finishAcpTurnOnce } from "./acp-turn-cancellation.js";
import type { AcpSessionSlot } from "./acp-session-config.js";

export interface RunAcpTurnDeps {
  profile: AcpAgentProfile;
  idleMs: number;
  emit(event: AcpRuntimeEvent): void;
  isCurrentSlot(slot: AcpSessionSlot): boolean;
  onTurnSettled(slot: AcpSessionSlot, idleMs: number): void;
}

function extractRawAcpFailureDetail(failure: unknown): string | undefined {
  const parts: string[] = [];
  if (failure instanceof Error && failure.message.trim()) {
    parts.push(failure.message.trim());
  } else if (typeof failure === "string" && failure.trim()) {
    parts.push(failure.trim());
  }
  if (failure && typeof failure === "object") {
    const rec = failure as Record<string, unknown>;
    if (typeof rec.code === "string" || typeof rec.code === "number") {
      parts.push(String(rec.code));
    }
    const data = rec.data;
    if (typeof data === "string" && data.trim()) {
      parts.push(data.trim());
    } else if (data && typeof data === "object") {
      const d = data as Record<string, unknown>;
      for (const key of ["message", "detail", "details", "error", "status", "reason"]) {
        if (typeof d[key] === "string" && (d[key] as string).trim()) {
          parts.push((d[key] as string).trim());
        }
      }
    }
  }
  const joined = [...new Set(parts)].join(" ").trim();
  return joined ? joined.slice(0, 1200) : undefined;
}

/**
 * 执行单轮 ACP `session/prompt`，负责用量归一化、停止原因映射、清理审批与回收空闲计时。
 */
export async function runAcpTurn(
  deps: RunAcpTurnDeps,
  slot: AcpSessionSlot,
  active: AcpActiveTurnState,
  prompt: Array<Record<string, unknown>>,
): Promise<void> {
  const { profile, emit } = deps;
  const turn = active.ready!;
  let status: "completed" | "failed" | "cancelled" = "failed";
  let error: string | undefined;
  let rawError: string | undefined;
  let interruptionReason: "gateway_restart" | undefined;
  try {
    // 单轮 session/prompt 与其他 CLI 对齐不设墙钟超时；中断仍通过 cancel/断线/子进程退出触发。
    const result = await slot.process!.call<PromptResponse>(
      (agent) =>
        agent.request("session/prompt", {
          sessionId: turn.providerSessionId,
          prompt,
        }),
      0,
    );
    if (active.cancelled || active.finishedEmitted) return;
    if (result?.usage) {
      const tokenUsage = normalizeAcpTurnTokenUsage(
        result.usage,
        slot.contextWindow,
        slot.contextUsedTokens,
      );
      if (tokenUsage) {
        emit({
          ...turn,
          type: "output",
          output: {
            eventType: "thread/tokenUsage/updated",
            chunk: "",
            jsonPayload: {
              sourceProtocol: "acp",
              sourceProvider: profile.provider,
              turnId: turn.turnId,
              tokenUsage,
            },
          },
        });
      }
    }
    switch (result?.stopReason) {
      case "cancelled":
        status = "cancelled";
        break;
      case "end_turn":
        status = "completed";
        break;
      case "max_tokens":
        error = createAcpError(profile, "max_tokens").message;
        break;
      case "max_turn_requests":
        error = createAcpError(profile, "max_turn_requests").message;
        break;
      case "refusal":
        error = createAcpError(profile, "refusal").message;
        break;
      default:
        error = createAcpError(profile, "failed").message;
    }
  } catch (failure) {
    status = active.cancelled ? "cancelled" : "failed";
    if (!active.cancelled) {
      const reason = toAcpError(profile, failure, "failed");
      error = reason.message;
      rawError = extractRawAcpFailureDetail(failure);
      if (reason.code === "gateway_restart") interruptionReason = reason.code;
      // 保留精简脱敏后的原始 ACP 错误码与摘要，避免排查时只有通用失败文案。
      const rawCode = failure && typeof failure === "object" && "code" in failure
        ? String((failure as { code?: unknown }).code ?? "")
        : "";
      const rawMessage = failure instanceof Error
        ? failure.message
        : typeof failure === "string"
          ? failure
          : "";
      console.warn("[acp] session/prompt 失败", {
        provider: profile.provider,
        sessionId: turn.sessionId,
        turnId: turn.turnId,
        code: reason.code,
        ...(rawCode ? { rpcCode: rawCode.slice(0, 40) } : {}),
        ...(rawMessage ? { detail: rawMessage.slice(0, 240) } : {}),
      });
    }
  } finally {
    const finished = finishAcpTurnOnce(slot, active, emit, active.cancelled
      ? { status: "cancelled" }
      : {
          status, error,
          ...(rawError ? { rawError } : {}),
          ...(interruptionReason ? { interruptionReason } : {}),
        });
    if (finished && !active.steered && deps.isCurrentSlot(slot)) {
      deps.onTurnSettled(slot, deps.idleMs);
    }
  }
}

export interface HandleAcpNotificationDeps {
  profile: AcpAgentProfile;
  isCurrentSlot(slot: AcpSessionSlot): boolean;
  syncConfigOptions(
    slot: AcpSessionSlot,
    configOptions?: SessionConfigOption[],
    modelsInfo?: AcpSessionModelsInfo,
  ): void;
  emit(event: AcpRuntimeEvent): void;
}

/**
 * 处理 ACP `session/update` 通知：同步动态配置/模型切换、上下文占用与流式输出投影。
 */
export function handleAcpSessionNotification(
  deps: HandleAcpNotificationDeps,
  slot: AcpSessionSlot,
  notification: SessionNotification,
): void {
  const { profile } = deps;
  if (slot.active?.ready && !slot.active.cancelled && !slot.active.finishedEmitted
    && notification.sessionId === slot.providerSessionId && deps.isCurrentSlot(slot)) {
    // 配置或用量通知未必投影为可见消息，同样视为 CLI 仍在活动。
    slot.active.onSessionUpdate?.();
  }
  if (
    notification.sessionId === slot.providerSessionId
    && notification.update.sessionUpdate === "config_option_update"
  ) {
    try {
      slot.modelUpdates = (slot.modelUpdates ?? 0) + 1;
      if (slot.modelUpdates > 256) throw createAcpError(profile, "limit");
      const previousModel = slot.model;
      deps.syncConfigOptions(slot, notification.update.configOptions);
      if (currentConfigValue(notification.update.configOptions, "model")?.trim()) {
        const nextModel = resolveEffectiveAcpModel(slot.configOptions, slot.modelsInfo);
        if (nextModel && nextModel.id !== previousModel && slot.active?.ready && !slot.active.cancelled) {
          deps.emit({ ...slot.active.ready, type: "model", model: nextModel.id, modelLabel: nextModel.label });
        }
      }
    } catch (error) {
      slot.process?.close(toAcpError(profile, error, "failed"));
    }
    return;
  }
  const active = slot.active;
  if (!active || active.cancelled || !deps.isCurrentSlot(slot)) return;
  if (!active.ready) {
    if (++active.setupUpdates > 8192) slot.process?.close(createAcpError(profile, "limit"));
    return;
  }
  if (notification.sessionId !== slot.providerSessionId) return;
  if (notification.update.sessionUpdate === "usage_update") {
    if (Number.isFinite(notification.update.size) && notification.update.size > 0) {
      slot.contextWindow = Math.trunc(notification.update.size);
    }
    if (Number.isFinite(notification.update.used) && notification.update.used >= 0) {
      slot.contextUsedTokens = Math.trunc(notification.update.used);
    }
  }
  try {
    active.output?.update(notification.update);
  } catch (error) {
    slot.process?.close(toAcpError(profile, error, "failed"));
  }
}
