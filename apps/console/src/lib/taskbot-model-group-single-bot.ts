import { GatewayApiError, type TaskBot, type TaskBotModelGroup } from "./gateway-api.ts"

export interface SingleBotModelSpecInput {
  provider: string
  providerConfigId: string
  model?: string | null
  reasoningEffort?: string | null
}

export interface DetachMemberModelPatchPayload {
  provider: string
  providerConfigId: string
  model: string | null
  reasoningEffort: string | null
  detachFromModelGroup: true
  expectedModelGroupId: string
  expectedModelGroupRevision: number
}

export interface StandaloneBotModelPatchPayload {
  provider: string
  providerConfigId: string
  model: string | null
  reasoningEffort: string | null
}

/** 构建组内单智能体改模型并自动移出分组的 PUT 载荷（显式传 null 避免切回默认模型/无档位时残留旧值）。 */
export function buildDetachMemberModelPatch(input: {
  group: Pick<TaskBotModelGroup, "id" | "revision">
  next: SingleBotModelSpecInput
}): DetachMemberModelPatchPayload {
  return {
    provider: input.next.provider,
    providerConfigId: input.next.providerConfigId,
    model: input.next.model ? input.next.model : null,
    reasoningEffort: input.next.reasoningEffort ? input.next.reasoningEffort : null,
    detachFromModelGroup: true,
    expectedModelGroupId: input.group.id,
    expectedModelGroupRevision: input.group.revision,
  }
}

/** 构建独立智能体单独改模型的 PUT 载荷（不含脱离分组字段，model/reasoningEffort 显式传 null）。 */
export function buildStandaloneBotModelPatch(
  next: SingleBotModelSpecInput
): StandaloneBotModelPatchPayload {
  return {
    provider: next.provider,
    providerConfigId: next.providerConfigId,
    model: next.model ? next.model : null,
    reasoningEffort: next.reasoningEffort ? next.reasoningEffort : null,
  }
}

export interface SingleBotToastPayload {
  title: string
  description?: string
  type?: "success" | "error" | "info" | "warning"
  timeout?: number
}

export interface SingleBotSwitchDeps {
  updateTaskBot: (
    botId: string,
    patch: Record<string, unknown>
  ) => Promise<{ ok: boolean; bot: TaskBot }>
  refreshGroups: (force?: boolean) => Promise<unknown>
  refreshBots?: (options?: { silent?: boolean }) => Promise<void>
  notify: { add: (payload: SingleBotToastPayload) => unknown }
}

export interface SingleBotSwitchResult {
  ok: boolean
  conflict?: boolean
  error?: string
}

function isBotCurrentlyRunning(bot: TaskBot): boolean {
  return Boolean(
    (bot.stats?.runningChatCount ?? 0) > 0 ||
      (bot.stats?.runningScheduleCount ?? 0) > 0 ||
      (bot.scheduleSummary?.runningCount ?? 0) > 0 ||
      bot.heartbeatState?.running
  )
}

function formatFallbackSpecLabel(
  spec: SingleBotModelSpecInput,
  providerDisplayName?: string
): string {
  const model = spec.model || providerDisplayName || spec.provider
  const effort = spec.reasoningEffort?.trim()
  return effort ? `${model} · ${effort}` : model
}

function isApiStatusError(err: unknown, status: number): boolean {
  if (err instanceof GatewayApiError) return err.status === status
  return (
    typeof err === "object" &&
    err !== null &&
    "status" in err &&
    (err as { status?: unknown }).status === status
  )
}

/**
 * 组内单智能体直接改模型并自动脱离分组转入「独立智能体」：
 * - 显式携带 detachFromModelGroup 与分组版本锁，防止并发覆盖；
 * - 409/404 冲突或删除时自动刷新分组与智能体列表并给出明确提示。
 */
export async function executeSwitchGroupMemberModelAndDetach(input: {
  group: Pick<TaskBotModelGroup, "id" | "name" | "revision" | "providerDisplayName">
  bot: TaskBot
  nextSpec: SingleBotModelSpecInput
  targetLabel?: string
  t: (text: string) => string
  deps: SingleBotSwitchDeps
}): Promise<SingleBotSwitchResult> {
  const { group, bot, nextSpec, targetLabel, t, deps } = input
  const patch = buildDetachMemberModelPatch({ group, next: nextSpec })

  try {
    await deps.updateTaskBot(bot.id, { ...patch })
    await Promise.all([
      deps.refreshGroups(true),
      deps.refreshBots ? deps.refreshBots({ silent: true }) : Promise.resolve(),
    ])
    const label = targetLabel || formatFallbackSpecLabel(nextSpec, group.providerDisplayName)
    const running = isBotCurrentlyRunning(bot)
    deps.notify.add({
      title: t(`已将「${bot.name}」切至 ${label}`),
      description: running
        ? t("已移至「独立智能体」，当前运行中将在下轮生效")
        : t("已自动移出分组并转入「独立智能体」"),
      type: "success",
      timeout: 4500,
    })
    return { ok: true }
  } catch (err) {
    const conflict = isApiStatusError(err, 409)
    const notFound = isApiStatusError(err, 404)
    if (conflict || notFound) {
      void Promise.all([
        deps.refreshGroups(true),
        deps.refreshBots ? deps.refreshBots({ silent: true }) : Promise.resolve(),
      ])
    }
    const description = conflict
      ? t("分组或成员归属已变化，请刷新后重试")
      : notFound
        ? t("分组或智能体已删除，请刷新后重试")
        : err instanceof Error
          ? err.message
          : t("请稍后重试")
    deps.notify.add({
      title: t("切换模型失败"),
      description,
      type: "error",
    })
    return { ok: false, conflict, error: description }
  }
}

/**
 * 独立智能体直接切换模型（不传 detach 参数，显式透传 model / reasoningEffort 的 null 值）。
 */
export async function executeSwitchStandaloneBotModel(input: {
  bot: TaskBot
  nextSpec: SingleBotModelSpecInput
  targetLabel?: string
  t: (text: string) => string
  deps: SingleBotSwitchDeps
}): Promise<SingleBotSwitchResult> {
  const { bot, nextSpec, targetLabel, t, deps } = input
  const patch = buildStandaloneBotModelPatch(nextSpec)

  try {
    await deps.updateTaskBot(bot.id, { ...patch })
    if (deps.refreshBots) {
      await deps.refreshBots({ silent: true })
    }
    const label = targetLabel || formatFallbackSpecLabel(nextSpec)
    const running = isBotCurrentlyRunning(bot)
    deps.notify.add({
      title: t(`已将「${bot.name}」切至 ${label}`),
      description: running ? t("当前运行中，新模型将在下一轮生效") : undefined,
      type: "success",
      timeout: 4000,
    })
    return { ok: true }
  } catch (err) {
    const conflict = isApiStatusError(err, 409)
    const notFound = isApiStatusError(err, 404)
    if (conflict || notFound) {
      void Promise.all([
        deps.refreshGroups(true),
        deps.refreshBots ? deps.refreshBots({ silent: true }) : Promise.resolve(),
      ])
    }
    const description = conflict
      ? t("分组或成员归属已变化，请刷新后重试")
      : notFound
        ? t("分组或智能体已删除，请刷新后重试")
        : err instanceof Error
          ? err.message
          : t("请稍后重试")
    deps.notify.add({
      title: t("切换模型失败"),
      description,
      type: "error",
    })
    return { ok: false, conflict, error: description }
  }
}
