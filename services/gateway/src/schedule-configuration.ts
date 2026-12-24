import type { NotificationChannel } from "./notification.js";
import type { RuntimeModelCatalog } from "./runtime-models.js";
import type { RemoteSession } from "./session.js";
import type { ScheduleInput } from "./schedule.js";

export interface ScheduleTargetBotOption {
  id: string;
  name: string;
  enabled: boolean;
  provider?: string;
  providerConfigId?: string;
  model?: string;
}

export interface ScheduleTargetGroupOption {
  id: string;
  name: string;
  enabled: boolean;
  memberCount: number;
}

export interface ScheduleConfigurationOptions {
  catalog: () => Promise<RuntimeModelCatalog>;
  channels: () => NotificationChannel[];
  session: (id: string) => RemoteSession | undefined;
  listTaskBots?: () => Promise<ScheduleTargetBotOption[]>;
  getTaskBot?: (botId: string) => Promise<ScheduleTargetBotOption | undefined>;
  listBotGroups?: () => Promise<ScheduleTargetGroupOption[]>;
  getBotGroup?: (groupId: string) => Promise<ScheduleTargetGroupOption | undefined>;
}

/** 固定任务配置，所有入口共享校验，绝不在执行时回退到另一 Provider。 */
export class ScheduleConfigurationService {
  constructor(private readonly dependencies: ScheduleConfigurationOptions) {}

  async options() {
    const [catalog, taskbots, botgroups] = await Promise.all([
      this.dependencies.catalog(),
      this.dependencies.listTaskBots ? this.dependencies.listTaskBots().catch(() => []) : Promise.resolve([]),
      this.dependencies.listBotGroups ? this.dependencies.listBotGroups().catch(() => []) : Promise.resolve([]),
    ]);
    return {
      // 现有普通/研发定时执行权限与 Skill 契约仅支持 Codex 系列运行时；小助手与协作群使用自身绑定的任意 Provider。
      providers: catalog.providers.filter((item) => item.enabled !== false && item.provider === "codex" && item.providerConfigId).slice(0, 65),
      channels: this.dependencies.channels().slice(0, 50).map((channel) => ({
        id: channel.id, name: channel.name, type: channel.type, enabled: channel.enabled,
        status: channel.status, recipientConfigured: Boolean(channel.recipientId?.trim()),
      })),
      taskbots: taskbots.slice(0, 100),
      botgroups: botgroups.slice(0, 100),
    };
  }

  private resolveNotificationFields(
    input: ScheduleInput,
    channels: Array<{ id: string; name: string; type: string; enabled: boolean; status: string; recipientConfigured: boolean }>,
    execution?: boolean,
  ): Pick<ScheduleInput, "notificationMode" | "notificationChannels"> {
    const notificationMode = input.notificationMode ?? (input.notificationChannelIds.length ? "channels" : "none");
    if (notificationMode === "channels" && !input.notificationChannelIds.length) throw new Error("schedule_notification_channel_required");
    if (notificationMode === "none" && input.notificationChannelIds.length) throw new Error("schedule_notification_mode_conflict");
    const notificationChannels = input.notificationChannelIds.map((id) => {
      const channel = channels.find((item) => item.id === id);
      // 保存时要求渠道就绪；执行时临时断线交给 outbox 重试，不阻止生成结果。
      if (!channel || !channel.enabled || !channel.recipientConfigured || (!execution && channel.status !== "connected")) {
        throw new Error("schedule_notification_channel_unavailable");
      }
      return { id, name: channel.name, type: channel.type };
    });
    return { notificationMode, notificationChannels };
  }

  async prepare(input: ScheduleInput, context: { sourceSessionId?: string; existing?: ScheduleInput; strict?: boolean; execution?: boolean } = {}): Promise<ScheduleInput> {
    if (input.executionMode === "taskbot") {
      const botId = input.targetBotId?.trim();
      if (!botId) throw new Error("schedule_target_bot_required");
      if (this.dependencies.getTaskBot) {
        const bot = await this.dependencies.getTaskBot(botId);
        if (!bot) throw new Error("schedule_target_bot_not_found");
        if (!bot.enabled) throw new Error("schedule_target_bot_disabled");
        const channelList = this.dependencies.channels().slice(0, 50).map((channel) => ({
          id: channel.id, name: channel.name, type: channel.type, enabled: channel.enabled,
          status: channel.status, recipientConfigured: Boolean(channel.recipientId?.trim()),
        }));
        const notif = this.resolveNotificationFields(input, channelList, context.execution);
        return {
          ...input,
          targetBotId: bot.id,
          targetBotName: bot.name,
          providerConfigId: bot.providerConfigId ?? input.providerConfigId,
          providerDisplayName: bot.provider ?? input.providerDisplayName,
          model: bot.model ?? input.model,
          deliveryMode: input.deliveryMode ?? "source_session",
          ...notif,
        };
      }
      const channelList = this.dependencies.channels().slice(0, 50).map((channel) => ({
        id: channel.id, name: channel.name, type: channel.type, enabled: channel.enabled,
        status: channel.status, recipientConfigured: Boolean(channel.recipientId?.trim()),
      }));
      return {
        ...input,
        deliveryMode: input.deliveryMode ?? "source_session",
        ...this.resolveNotificationFields(input, channelList, context.execution),
      };
    }

    if (input.executionMode === "botgroup") {
      const groupId = input.targetGroupId?.trim();
      if (!groupId) throw new Error("schedule_target_group_required");
      if (this.dependencies.getBotGroup) {
        const group = await this.dependencies.getBotGroup(groupId);
        if (!group) throw new Error("schedule_target_group_not_found");
        if (!group.enabled) throw new Error("schedule_target_group_disabled");
        const channelList = this.dependencies.channels().slice(0, 50).map((channel) => ({
          id: channel.id, name: channel.name, type: channel.type, enabled: channel.enabled,
          status: channel.status, recipientConfigured: Boolean(channel.recipientId?.trim()),
        }));
        const notif = this.resolveNotificationFields(input, channelList, context.execution);
        return {
          ...input,
          targetGroupId: group.id,
          targetGroupName: group.name,
          ...notif,
        };
      }
      const channelList = this.dependencies.channels().slice(0, 50).map((channel) => ({
        id: channel.id, name: channel.name, type: channel.type, enabled: channel.enabled,
        status: channel.status, recipientConfigured: Boolean(channel.recipientId?.trim()),
      }));
      return {
        ...input,
        ...this.resolveNotificationFields(input, channelList, context.execution),
      };
    }

    const options = await this.options();
    const heartbeat = input.executionMode === "heartbeat";
    const source = this.dependencies.session(heartbeat ? input.targetSessionId ?? "" : context.sourceSessionId ?? "");
    if (heartbeat && (!source || source.canResume === false)) throw new Error("schedule_target_session_not_resumable");
    if (heartbeat && !context.strict && input.providerConfigId && input.providerConfigId !== source?.providerConfigId
      && input.providerConfigId !== context.existing?.providerConfigId) {
      throw new Error("schedule_heartbeat_provider_fixed");
    }
    const providerId = heartbeat ? source?.providerConfigId : input.providerConfigId
      ?? (context.strict ? undefined : context.existing?.providerConfigId ?? source?.providerConfigId);
    if (!providerId) throw new Error("schedule_provider_required");
    const provider = options.providers.find((item) => item.providerConfigId === providerId);
    if (!provider) throw new Error("schedule_provider_unavailable");
    const inheritedModel = source?.providerConfigId === providerId ? source.modelOverride || source.modelLabel : undefined;
    const model = heartbeat ? inheritedModel || provider.defaultModel : input.model
      || (context.strict ? undefined : context.existing?.providerConfigId === providerId ? context.existing.model : undefined)
      || (context.strict ? undefined : inheritedModel || provider.defaultModel);
    if (!model) throw new Error("schedule_model_required");
    const modelOption = provider.models.find((item) => item.id === model);
    if (!modelOption) throw new Error("schedule_model_unavailable");
    if (!heartbeat && input.reasoningEffort && !modelOption.supportedReasoningEfforts?.includes(input.reasoningEffort)) {
      throw new Error("schedule_reasoning_effort_unsupported");
    }
    if (!heartbeat && input.serviceTier && !modelOption.supportedServiceTiers?.includes(input.serviceTier)) {
      throw new Error("schedule_service_tier_unsupported");
    }
    const notif = this.resolveNotificationFields(input, options.channels, context.execution);
    return { ...input, providerConfigId: providerId, providerDisplayName: provider.label, model,
      ...(heartbeat ? { reasoningEffort: undefined, serviceTier: undefined } : {}),
      ...notif };
  }

  async validate(input: ScheduleInput): Promise<void> {
    await this.prepare(input, { strict: true });
  }
}
