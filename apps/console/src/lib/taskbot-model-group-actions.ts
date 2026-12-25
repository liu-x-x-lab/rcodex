import { toast } from "@/components/ui/toast"
import {
  defaultModelGroupStore,
  type ModelGroupSpecInput,
  type ModelGroupSwitchResult,
} from "@/lib/taskbot-model-group-store"
import { formatShortEffortLabel } from "@/components/taskbot-model-group-types"
import {
  gatewayApi,
  type TaskBot,
  type TaskBotModelGroup,
} from "@/lib/gateway-api"
import {
  executeSwitchGroupMemberModelAndDetach,
  executeSwitchStandaloneBotModel,
  type SingleBotSwitchDeps,
  type SingleBotSwitchResult,
} from "@/lib/taskbot-model-group-single-bot"

export function ensureModelGroupToastController() {
  defaultModelGroupStore.setToastController(toast)
}

function describeSpec(spec: ModelGroupSpecInput, providerDisplayName?: string): string {
  const model = spec.model || providerDisplayName || spec.provider
  const effort = formatShortEffortLabel(spec.reasoningEffort)
  return effort ? `${model} · ${effort}` : model
}

/**
 * 统一执行分组模型切换并弹出 5 秒可撤销轻 Toast：
 * - 撤销回调挂载在模块级 defaultModelGroupStore（不闭包组件局部 state）
 * - 同组连续切换自动关闭旧 Toast（由 store 内部 toast.close(prevId) 保证）
 * - 若有部分成员写穿失败则以 warning 明确提示
 */
export async function switchModelGroupWithUndoToast(input: {
  group: TaskBotModelGroup
  nextSpec: ModelGroupSpecInput
  targetLabel?: string
  t: (text: string) => string
}): Promise<ModelGroupSwitchResult> {
  ensureModelGroupToastController()
  const { group, nextSpec, t } = input
  const previousSpec: ModelGroupSpecInput = {
    provider: group.provider,
    providerConfigId: group.providerConfigId,
    model: group.model ?? null,
    reasoningEffort: group.reasoningEffort ?? null,
  }

  const result = await defaultModelGroupStore.enqueueModelSwitch(group.id, nextSpec, {
    previousSpec,
  })

  if (result.stale) {
    return result
  }

  if (!result.ok) {
    toast.add({
      title: result.conflict
        ? t("分组配置已被其他操作更新")
        : t("切换模型失败"),
      description: result.error,
      type: "error",
    })
    return result
  }

  const target = input.targetLabel || describeSpec(nextSpec, result.group?.providerDisplayName)
  const total = result.group?.memberCount ?? group.memberCount
  const deferred = result.deferredRunningBotIds.length
  const failed = result.materializedFailedBotIds.length
  const undoToken = result.undoToken

  const descParts: string[] = []
  if (failed > 0) {
    descParts.push(t(`${failed} 个成员同步失败，请稍后刷新核对`))
  } else if (deferred > 0) {
    descParts.push(t(`${deferred} 个运行中，将在下一轮生效`))
  }

  const toastId = toast.add({
    title: t(`已将「${group.name}」${total} 人切至 ${target}`),
    description: descParts.length > 0 ? descParts.join(" · ") : undefined,
    type: failed > 0 ? "warning" : "success",
    timeout: 5000,
    actionProps: undoToken
      ? {
          children: t("撤销"),
          onClick: () => {
            void defaultModelGroupStore
              .undoLastSwitch(group.id, undoToken)
              .then((undoRes) => {
                if (undoRes.ok) {
                  toast.add({
                    title: t(`已撤销「${group.name}」的模型切换`),
                    type: "info",
                  })
                } else if (!undoRes.stale) {
                  toast.add({
                    title: undoRes.conflict
                      ? t("分组期间已变更，无法撤销")
                      : t("撤销失败"),
                    description: undoRes.error,
                    type: "error",
                  })
                }
              })
          },
        }
      : undefined,
  })

  if (undoToken) {
    defaultModelGroupStore.attachUndoToastId(group.id, undoToken, toastId)
  }

  return result
}

/** 移出成员后弹出 5 秒撤销 Toast，撤销时强制传 transferFromOtherGroups: false。 */
export function showMemberRemovedUndoToast(input: {
  groupId: string
  groupName: string
  botId: string
  botName: string
  expectedRevision: number
  t: (text: string) => string
}) {
  ensureModelGroupToastController()
  const { groupId, botId, botName, expectedRevision, t } = input
  const token = defaultModelGroupStore.registerRemoveUndo({
    groupId,
    botId,
    expectedRevision,
  })

  const toastId = toast.add({
    title: t(`已将「${botName}」移出分组`),
    description: t("已保留当前模型转为独立配置"),
    type: "info",
    timeout: 5000,
    actionProps: {
      children: t("撤销"),
      onClick: () => {
        void defaultModelGroupStore
          .undoRemoveMember(groupId, botId, token)
          .then((res) => {
            if (res.ok) {
              toast.add({
                title: t(`已将「${botName}」恢复至分组`),
                type: "success",
              })
            } else if (!res.stale) {
              toast.add({
                title: t("无法自动恢复成员"),
                description: res.error,
                type: "error",
              })
            }
          })
      },
    },
  })

  defaultModelGroupStore.attachRemoveUndoToastId(groupId, botId, token, toastId)
}

export async function switchGroupMemberModelAndDetach(input: {
  group: Pick<TaskBotModelGroup, "id" | "name" | "revision" | "providerDisplayName">
  bot: TaskBot
  nextSpec: ModelGroupSpecInput
  targetLabel?: string
  t: (text: string) => string
  deps?: Partial<SingleBotSwitchDeps>
}): Promise<SingleBotSwitchResult> {
  return executeSwitchGroupMemberModelAndDetach({
    ...input,
    deps: {
      updateTaskBot: input.deps?.updateTaskBot ?? gatewayApi.updateTaskBot,
      refreshGroups:
        input.deps?.refreshGroups ??
        ((force?: boolean) => defaultModelGroupStore.fetchGroups(force)),
      refreshBots: input.deps?.refreshBots,
      notify: input.deps?.notify ?? toast,
    },
  })
}

export async function switchStandaloneBotModel(input: {
  bot: TaskBot
  nextSpec: ModelGroupSpecInput
  targetLabel?: string
  t: (text: string) => string
  deps?: Partial<SingleBotSwitchDeps>
}): Promise<SingleBotSwitchResult> {
  return executeSwitchStandaloneBotModel({
    ...input,
    deps: {
      updateTaskBot: input.deps?.updateTaskBot ?? gatewayApi.updateTaskBot,
      refreshGroups:
        input.deps?.refreshGroups ??
        ((force?: boolean) => defaultModelGroupStore.fetchGroups(force)),
      refreshBots: input.deps?.refreshBots,
      notify: input.deps?.notify ?? toast,
    },
  })
}
