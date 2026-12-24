import { registerSessionArtifacts } from "../taskbot-session-artifacts.js";
import { isGroupEvent } from "../botgroup/session-isolation.js";
import fs from "node:fs/promises";
import path from "node:path";
import type { ApprovalStore } from "../approval-store.js";
import {
  ChannelPluginInstaller,
  inspectInstalledChannelPlugin,
} from "../channel-plugin-installer.js";
import type { PluginToGatewayEventMessage } from "../channel-plugin-ipc.js";
import { ChannelPluginManager } from "../channel-plugin-manager.js";
import { ChannelPluginRouteService } from "../channel-plugin-route.js";
import { ChannelPluginWorker } from "../channel-plugin-worker.js";
import type { CodexExtensionService } from "../codex-extension-service.js";
import type { CodexSessionManager } from "../codex-session-manager.js";
import type { GatewayConfig } from "../config.js";
import { FeishuApprovalService } from "../feishu-approval-service.js";
import {
  FeishuApprovalShortCodeStore,
  LazyFeishuApprovalTokenService,
} from "../feishu-approval-token.js";
import { FeishuBindingStore } from "../feishu-binding-store.js";
import { FeishuConversationService } from "../feishu-conversation-service.js";
import { FeishuConversationStore } from "../feishu-conversation-store.js";
import { FeishuInbox } from "../feishu-inbox.js";
import { FeishuNotificationChannelAdapter } from "../feishu-notification-channel.js";
import type { GatewayMemoryService } from "../gateway-memory-service.js";
import { IlinkClient } from "../ilink-client.js";
import {
  IlinkManagedWorker,
  IlinkNotificationChannelAdapter,
} from "../ilink-notification-channel.js";
import { NotificationChannelRegistry } from "../notification-channel.js";
import { NotificationOutboxWorker } from "../notification-outbox.js";
import type { GatewayPersistence } from "../persistence.js";
import type { ProviderModelDiscoveryService } from "../provider-model-discovery-service.js";
import { buildRuntimeModelCatalogFromProviders } from "../runtime-models.js";
import { ScheduleConfigurationService } from "../schedule-configuration.js";
import { ScheduleDraftService } from "../schedule-draft-service.js";
import { ScheduleEngine } from "../schedule-engine.js";
import { ScheduleExecutor } from "../schedule-executor.js";
import { ScheduleRouteService } from "../schedule-route.js";
import type { ScheduleRunOutputStore } from "../schedule-run-output-store.js";
import type { ScheduleStore } from "../schedule-store.js";
import type { ScheduleToolTokenRegistry } from "../schedule-tool-policy.js";
import {
  type BotGroupDispatchTargetSummary,
} from "../bot-group-dispatch-actions.js";
import type { BotGroupService } from "../botgroup/botgroup-service.js";
import { BotGroupValidationError } from "../botgroup/botgroup-types.js";
import type { SessionTokenUsageStore } from "../session-token-usage.js";
import { TaskBotHeartbeatScheduler } from "../taskbot-heartbeat.js";
import type { TaskBotService } from "../taskbot-service.js";
import type { UnifiedProviderConfigService } from "../unified-provider-config-service.js";
import type { UserPluginManager } from "../user-plugins/manager.js";
import { isPathWithinAllowedRoots } from "../workspace-path.js";

export interface GatewayChannelsBootstrapDeps {
  config: GatewayConfig;
  dataDirectoryPath: string;
  allowedFilesystemRoots: string[];
  persistence: GatewayPersistence;
  scheduleStore: ScheduleStore;
  scheduleRunOutputStore: ScheduleRunOutputStore;
  scheduleToolTokenRegistry: ScheduleToolTokenRegistry;
  approvalStore: ApprovalStore;
  sessionTokenUsageStore: SessionTokenUsageStore;
  unifiedProviderService: UnifiedProviderConfigService;
  modelDiscovery: ProviderModelDiscoveryService;
  codexExtensionService: CodexExtensionService;
  sessionManager: CodexSessionManager;
  gatewayMemory: GatewayMemoryService;
  taskBotService?: TaskBotService;
  botGroupService?: BotGroupService;
  userPluginManager?: UserPluginManager;
}

/**
 * 装配定时任务执行引擎、通知队列、iLink 与飞书渠道插件及相关 HTTP 路由服务。
 */
export function createGatewayChannelsAndSchedules(deps: GatewayChannelsBootstrapDeps) {
  const {
    config,
    dataDirectoryPath,
    allowedFilesystemRoots,
    persistence,
    scheduleStore,
    scheduleRunOutputStore,
    scheduleToolTokenRegistry,
    approvalStore,
    sessionTokenUsageStore,
    unifiedProviderService,
    modelDiscovery,
    codexExtensionService,
    sessionManager,
    gatewayMemory,
    taskBotService,
    botGroupService,
    userPluginManager,
  } = deps;

  const scheduleDraftService = new ScheduleDraftService(scheduleStore, {
    secret: config.authToken,
    onEvent: (event) => sessionManager.publishSessionEvent(event),
  });
  const scheduleConfiguration = new ScheduleConfigurationService({
    // 配置选择与启动复验只读已有目录，避免每轮调度探测上游模型。
    catalog: async () => buildRuntimeModelCatalogFromProviders(
      unifiedProviderService.getAllProviders(),
      config,
      { providerModelOptions: modelDiscovery.cachedModelOptions() },
    ),
    channels: () => scheduleStore.listChannels(),
    session: (id) => sessionManager.getSessionById(id),
    listTaskBots: taskBotService
      ? async () => (await taskBotService.store.listBots()).map((bot) => ({
          id: bot.id,
          name: bot.name,
          enabled: bot.enabled,
          provider: bot.provider,
          providerConfigId: bot.providerConfigId,
          model: bot.model,
        }))
      : undefined,
    getTaskBot: taskBotService
      ? async (botId) => {
          const bot = await taskBotService.store.getBot(botId);
          return bot
            ? {
                id: bot.id,
                name: bot.name,
                enabled: bot.enabled,
                provider: bot.provider,
                providerConfigId: bot.providerConfigId,
                model: bot.model,
              }
            : undefined;
        }
      : undefined,
    listBotGroups: botGroupService
      ? async () => (await botGroupService.listGroups()).map((group) => ({
          id: group.id,
          name: group.name,
          enabled: group.enabled,
          memberCount: group.members.length,
        }))
      : undefined,
    getBotGroup: botGroupService
      ? async (groupId) => {
          const group = await botGroupService.store.getGroup(groupId);
          return group
            ? {
                id: group.id,
                name: group.name,
                enabled: group.enabled,
                memberCount: group.members.length,
              }
            : undefined;
        }
      : undefined,
  });
  const scheduleExecutor = new ScheduleExecutor(scheduleStore, sessionManager, {
    saveRunOutput: (id, content) => { scheduleRunOutputStore.save(id, content); },
    tokenUsage: sessionTokenUsageStore,
    prepareExecution: async (schedule) => ({
      ...schedule,
      ...await scheduleConfiguration.prepare(
        schedule.executionMode === "heartbeat"
          ? { ...schedule, providerConfigId: undefined, model: undefined }
          : schedule,
        { strict: true, execution: true },
      ),
    }),
    executeTaskBotSchedule: taskBotService
      ? (input) => taskBotService.executeScheduledTask(input)
      : undefined,
    executeBotGroupSchedule: botGroupService
      ? (input) => botGroupService.executeScheduledPrompt(input)
      : undefined,
  });
  const scheduleEngine = new ScheduleEngine(scheduleStore, scheduleExecutor, {
    onRunCompleted: (run, schedule) => {
      userPluginManager?.emitEvent("automation.finished", {
        kind: "schedule",
        scheduleId: schedule.id,
        scheduleName: schedule.name,
        runId: run.id,
        status: run.status,
        sessionId: run.sessionId,
        finishedAt: run.finishedAt ?? run.updatedAt,
      });
    },
  });
  const taskBotHeartbeatScheduler = taskBotService
    ? new TaskBotHeartbeatScheduler({
        store: taskBotService.store,
        sessions: sessionManager,
        scheduleStore,
        tokenUsage: sessionTokenUsageStore,
        isBotBusy: (botId) => taskBotService.isBotBusy(botId),
        onAlertMessage: (botId, message) => taskBotService.appendHeartbeatMessage(botId, message),
        onWorklog: (botId, entry) => taskBotService.recordWorklog(botId, entry),
        onRunCompleted: (botId, record) => {
          registerSessionArtifacts(taskBotService, botId, record.sessionId);
          userPluginManager?.emitEvent("automation.finished", {
            kind: "taskbot-heartbeat",
            botId,
            runId: record.id,
            status: record.status,
            sessionId: record.sessionId,
            summary: record.summary,
            finishedAt: record.finishedAt ?? record.startedAt,
          });
        },
        validateWorkspacePath: (workspacePath) => {
          if (!isPathWithinAllowedRoots(workspacePath, allowedFilesystemRoots)) {
            throw new Error("workspace_not_allowed");
          }
        },
      })
    : undefined;
  taskBotService?.attachScheduleContext({
    store: scheduleStore,
    refreshEngine: () => scheduleEngine.refresh(),
    heartbeatScheduler: taskBotHeartbeatScheduler,
  });
  botGroupService?.attachScheduleContext({
    store: scheduleStore,
    refreshEngine: () => scheduleEngine.refresh(),
  });
  if (taskBotService && botGroupService) {
    botGroupService.taskCallbacks.receive = input => taskBotService.receiveGroupTaskCallback(input);
    const mapGroupSummary = (group: Awaited<ReturnType<BotGroupService["listGroups"]>>[number]): BotGroupDispatchTargetSummary => {
      const enabledMembers = group.members.filter((m) => m.available);
      return {
        groupId: group.id,
        name: group.name,
        ...(group.description ? { description: group.description } : {}),
        memberHandles: enabledMembers.map((m) => m.handle),
        members: enabledMembers.map((m) => ({
          handle: m.handle,
          name: m.name,
          role: m.role,
        })),
        busyCount: group.stats?.activeWorkerCount ?? 0,
      };
    };

    const listAvailableDispatchGroups = async (): Promise<BotGroupDispatchTargetSummary[]> => {
      const groups = await botGroupService.listGroups();
      return groups
        .filter((g) => g.enabled && g.members.some((m) => m.available))
        .slice(0, 50)
        .map(mapGroupSummary);
    };

    taskBotService.attachGroupDispatchContext({
      listAvailableGroups: listAvailableDispatchGroups,
      inspectGroup: async (groupIdOrName: string) => {
        const allGroups = await botGroupService.listGroups();
        const rawRef = groupIdOrName.trim();
        const lowerRef = rawRef.toLowerCase();
        const exactById = allGroups.find((g) => g.id === rawRef);
        const byName = exactById
          ? []
          : allGroups.filter((g) => g.name.trim().toLowerCase() === lowerRef);
        if (!exactById && byName.length > 1) {
          return { status: "ambiguous" };
        }
        const matched = exactById ?? byName[0];
        if (!matched) {
          return { status: "not_found" };
        }
        if (!matched.enabled || !matched.members.some((m) => m.available)) {
          return { status: "disabled" };
        }
        return { status: "ok", group: mapGroupSummary(matched) };
      },
      dispatchToGroup: async (input) => {
        // 上游已解析为真实 ID，禁止二次按名称匹配到白名单外的同名群。
        const targetGroupId = input.groupId;
        const ingested = input.sourceFiles && input.sourceFiles.length > 0
          ? await botGroupService.ingestLocalFilesAsAttachments(targetGroupId, input.sourceFiles)
          : { attachments: [], cleanup: async () => undefined };
        try {
          await input.beforeSend?.();
          const sent = await botGroupService.sendGroupMessage(targetGroupId, {
            content: input.content,
            mentions: input.mentions,
            senderName: input.senderName,
            ...(ingested.attachments.length > 0
              ? { attachments: ingested.attachments.map((a) => ({ id: a.id })) }
              : {}),
            interrupt: false,
            deliveryMode: input.deliveryMode ?? "auto",
            sourceMeta: input.sourceMeta,
          });
          return {
            groupId: targetGroupId,
            groupName: input.resolvedGroupName,
            userMessage: sent.userMessage,
            routedBotIds: sent.routedBotIds,
            steeredBotIds: sent.steeredBotIds,
          };
        } catch (error) {
          await ingested.cleanup().catch(() => undefined);
          if (error instanceof BotGroupValidationError) {
            throw error;
          }
          throw error;
        }
      },
    });
  }

  const ilinkClient = new IlinkClient();
  const channelPluginsRoot = path.join(
    path.dirname(dataDirectoryPath),
    "plugins",
  );
  let handleFeishuPluginEvent = (
    _event: PluginToGatewayEventMessage,
  ): void => undefined;

  const channelPluginInstaller = new ChannelPluginInstaller({
    pluginsRoot: channelPluginsRoot,
    probe: async (installed) => {
      const worker = new ChannelPluginWorker({
        entryPath: installed.manifest.entryPath,
      });
      await worker.start();
      await worker.stop();
    },
  });
  const channelPluginManager = new ChannelPluginManager({
    installer: channelPluginInstaller,
    initialStates: persistence.loadChannelPluginStates(),
    saveStates: (states) => persistence.saveChannelPluginStates(states),
    inspectInstalled: (pluginId, version) => inspectInstalledChannelPlugin({
      pluginsRoot: channelPluginsRoot,
      pluginId,
      version,
    }),
    createWorker: (entryPath, onEvent) => new ChannelPluginWorker({
      entryPath,
      onEvent,
    }),
    listChannels: () => scheduleStore.listChannels(),
    getChannel: (channelId) => scheduleStore.getChannel(channelId),
    saveChannel: (channel) => scheduleStore.saveChannel(channel),
    onEvent: (event) => handleFeishuPluginEvent(event),
  });

  const notificationChannelRegistry = new NotificationChannelRegistry([
    new IlinkNotificationChannelAdapter(ilinkClient, scheduleStore),
    new FeishuNotificationChannelAdapter({
      isInstalled: () => channelPluginManager.isInstalled("feishu"),
      sendNotification: async (channelId, chatId, title, summary) => {
        const response = await channelPluginManager.sendNotification(
          channelId,
          chatId,
          title,
          summary,
        );
        return {
          success: response.success,
          messageId: response.messageId,
          errorCode: response.errorCode,
          retryable: response.retryable,
        };
      },
      sendMessage: async (channelId, chatId, text) => {
        const response = await channelPluginManager.sendMessage(
          channelId,
          chatId,
          text,
        );
        return {
          success: response.success,
          messageId: response.messageId,
          errorCode: response.errorCode,
          retryable: response.retryable,
        };
      },
    }),
  ]);
  const notificationOutboxWorker = new NotificationOutboxWorker(
    scheduleStore,
    notificationChannelRegistry,
  );
  const ilinkManagedWorker = new IlinkManagedWorker(scheduleStore, ilinkClient);

  const feishuConversationStore = new FeishuConversationStore(
    persistence.loadFeishuConversationMappings(),
    {
      canEvict: (mapping) => {
        const session = sessionManager.getSessionById(mapping.sessionId);
        return Boolean(
          !session
          || (
            session.status !== "starting"
            && session.status !== "running"
            && session.status !== "waiting-approval"
            && !approvalStore.getPendingApprovalBySession(mapping.sessionId)
          ),
        );
      },
      onChange: (mappings) =>
        persistence.saveFeishuConversationMappings(mappings),
    },
  );
  const feishuInbox = new FeishuInbox(
    persistence.loadFeishuInbox(),
    { onChange: (snapshot) => persistence.saveFeishuInbox(snapshot) },
  );
  const feishuConversationService = new FeishuConversationService({
    sessions: sessionManager,
    inbox: feishuInbox,
    conversations: feishuConversationStore,
    getChannel: (channelId) => scheduleStore.getChannel(channelId),
    sender: {
      sendProcessing: async (channelId, chatId) => {
        const response = await channelPluginManager.sendMessage(
          channelId,
          chatId,
          "正在处理…",
        );
        if (!response.success) {
          throw new Error(response.errorCode ?? "feishu_send_failed");
        }
      },
      sendMessage: async (channelId, chatId, text) => {
        const response = await channelPluginManager.sendMessage(
          channelId,
          chatId,
          text,
        );
        if (!response.success) {
          throw new Error(response.errorCode ?? "feishu_send_failed");
        }
      },
    },
  });
  const feishuApprovalService = new FeishuApprovalService({
    conversations: feishuConversationStore,
    tokenService: new LazyFeishuApprovalTokenService(
      () => persistence.loadOrCreateFeishuApprovalSecret(),
    ),
    shortCodes: new FeishuApprovalShortCodeStore(),
    getChannel: (channelId) => scheduleStore.getChannel(channelId),
    getSession: (sessionId) => sessionManager.getSessionById(sessionId),
    getApproval: (approvalId) => approvalStore.getApprovalById(approvalId),
    resolveApproval: (sessionId, approvalId, decision, note) =>
      sessionManager.resolveApproval(sessionId, approvalId, decision, note),
    sender: {
      sendApprovalCard: (payload) =>
        channelPluginManager.sendApprovalCard(payload),
      updateApprovalCard: (payload) =>
        channelPluginManager.updateApprovalCard(payload),
    },
    sessionUrl: (sessionId) => `/console?session=${encodeURIComponent(sessionId)}`,
  });
  const feishuBindingStore = new FeishuBindingStore();
  const channelPluginRouteService = new ChannelPluginRouteService({
    manager: channelPluginManager,
    store: scheduleStore,
    bindingStore: feishuBindingStore,
  });

  handleFeishuPluginEvent = (event) => {
    if (event.type === "card-action") {
      void feishuApprovalService.handleCardAction(event);
      return;
    }
    if (event.type !== "inbound-message") {
      return;
    }
    void (async () => {
      if (await channelPluginRouteService.tryBindAdministrator(event)) {
        return;
      }
      if (/^(允许|拒绝)\s+/u.test(event.text.trim())) {
        const result = await feishuApprovalService.handleTextCommand(event);
        if (result.status !== "invalid") {
          const text = result.status === "approved"
            ? "已允许本次操作。"
            : result.status === "rejected"
            ? "已拒绝本次操作。"
            : "该授权请求已处理或已失效。";
          await channelPluginManager.sendMessage(
            event.channelId,
            event.chatId,
            text,
          ).catch(() => undefined);
          return;
        }
      }
      feishuConversationService.accept(event);
    })();
  };

  sessionManager.onSessionEvent((event) => {
    if (isGroupEvent(sessionManager, event)) return;
    gatewayMemory.projectCapture?.observe(event);
    if (event.type === "approval-requested") {
      void feishuApprovalService.notifyApproval(event.payload.approval);
      if (event.payload.approval.autoApproved !== true) {
        userPluginManager?.emitEvent("approval.requested", {
          sessionId: event.sessionId,
          approvalId: event.payload.approval.id,
          summary: event.payload.approval.summary,
          reason: event.payload.approval.reason,
          command: event.payload.approval.command,
          cwd: event.payload.approval.cwd,
        });
      }
    } else if (event.type === "session-finished") {
      if (event.payload.status === "completed") {
        userPluginManager?.emitEvent("session.completed", {
          sessionId: event.sessionId,
          status: event.payload.status,
          exitCode: event.payload.exitCode,
          provider: event.payload.session.provider,
          workspacePath: event.payload.session.workspacePath,
          title: event.payload.session.title,
        });
      } else if (event.payload.status === "failed") {
        userPluginManager?.emitEvent("session.failed", {
          sessionId: event.sessionId,
          status: event.payload.status,
          exitCode: event.payload.exitCode,
          provider: event.payload.session.provider,
          workspacePath: event.payload.session.workspacePath,
          title: event.payload.session.title,
        });
      }
    }
  });

  const scheduleRouteService = new ScheduleRouteService({
    store: scheduleStore,
    drafts: scheduleDraftService,
    tokenRegistry: scheduleToolTokenRegistry,
    engine: scheduleEngine,
    notificationRegistry: notificationChannelRegistry,
    getSession: (sessionId) => sessionManager.getSessionById(sessionId),
    listTimeline: (id, limit, before) => sessionManager.listAgentTimelineItems(id, limit, before),
    readRunOutput: (run) => scheduleRunOutputStore.resolve(run, (id, limit, before) => before
      ? sessionManager.listRecentSessionEventsBefore(id, limit, before)
      : sessionManager.listRecentSessionEvents(id, limit)),
    getScheduleOptions: () => scheduleConfiguration.options(),
    prepareScheduleInput: (input, context) => scheduleConfiguration.prepare(input, context),
    validateScheduleInput: async (input) => {
      await scheduleConfiguration.validate(input);
      if (input.executionMode === "development") {
        const workspacePath = input.workspacePath ?? "";
        const resolvedWorkspacePath = await fs.realpath(workspacePath).catch(() => "");
        if (
          !resolvedWorkspacePath
          || !isPathWithinAllowedRoots(resolvedWorkspacePath, allowedFilesystemRoots)
          || !(await fs.stat(resolvedWorkspacePath)).isDirectory()
        ) {
          throw new Error("schedule_workspace_not_allowed");
        }
        if (input.skillName) {
          await codexExtensionService.resolveEnabledSkill(
            resolvedWorkspacePath,
            input.skillName,
          );
        }
      }
      if (input.executionMode === "heartbeat") {
        const target = input.targetSessionId
          ? sessionManager.getSessionById(input.targetSessionId)
          : undefined;
        if (!target || target.canResume === false) {
          throw new Error("schedule_target_session_not_resumable");
        }
      }
      for (const channelId of input.notificationChannelIds) {
        if (!scheduleStore.getChannel(channelId)) {
          throw new Error("notification_channel_not_found");
        }
      }
    },
    ilinkClient,
    ilinkWorker: ilinkManagedWorker,
    isFeishuPluginInstalled: () => channelPluginManager.isInstalled("feishu"),
    feishuWorker: {
      refresh: (channelId) => {
        void channelPluginManager.refreshChannel(channelId);
      },
      remove: (channelId) => {
        void channelPluginManager.removeChannel(channelId);
      },
    },
  });

  return {
    scheduleEngine,
    taskBotHeartbeatScheduler,
    channelPluginManager,
    notificationOutboxWorker,
    ilinkManagedWorker,
    feishuConversationStore,
    channelPluginRouteService,
    scheduleRouteService,
  };
}
