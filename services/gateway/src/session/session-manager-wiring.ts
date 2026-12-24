import path from "node:path";
import { AcpSessionLifecycle, type AcpSessionEvents } from "../acp/acp-session-lifecycle.js";
import {
  ANTIGRAVITY_ACP_PROFILE,
  assertAntigravityTurnConfig,
} from "../acp/profiles/antigravity-profile.js";
import {
  assertDevecoCodeTurnConfig,
  DEVECO_CODE_ACP_PROFILE,
} from "../acp/profiles/deveco-code-profile.js";
import type { ApprovalStore } from "../approval-store.js";
import { AssistantApiSessionService } from "../assistant-api-session-service.js";
import { AssistantApiTools } from "../assistant-api-tools.js";
import { AssistantSessionPolicyService } from "../assistant-session-policy.js";
import { AssistantSessionRuntime } from "../assistant-session-runtime.js";
import type { ClaudeCodeRuntimeClient } from "../claude-code-runtime-client.js";
import type { CodexAppServerClient } from "../codex-app-server-client.js";
import { reconcileCodexSession } from "../codex-session-reconciliation.js";
import type { GatewayConfig } from "../config.js";
import type { InputRequestStore } from "../input-request-store.js";
import { RCODEX_SCHEDULE_MCP_SERVER_NAME } from "../schedule-tool-policy.js";
import type { RemoteSession } from "../session.js";
import type { SessionHistoryStore } from "../session-history.js";
import { SessionInputService } from "../session-input-service.js";
import { SessionReconciliationService } from "../session-reconciliation-service.js";
import type { SessionStore } from "../session-store.js";
import type { SessionTurnLock } from "../session-turn-lock.js";
import type { CodexEventHandler } from "./runtimes/codex-event-handler.js";
import { RuntimeAdapterRegistry } from "./runtime-adapter-registry.js";
import type { SessionEventPublisher } from "./session-event-publisher.js";
import type { SessionFailoverController } from "./session-failover-controller.js";
import type {
  CodexSessionManagerOptions,
  ContinueSessionRequest,
  SteerSessionRequest,
} from "./session-manager-types.js";
import { getProviderSessionId, nowIso } from "./session-runtime-config.js";

/**
 * 装配会话结构化问答服务（支持 Codex RPC、Claude Tool、ACP Elicitation 与回退追问）。
 */
export function createSessionInputService(deps: {
  inputRequestStore: InputRequestStore;
  sessionStore: SessionStore;
  appServerClient: CodexAppServerClient;
  claudeCodeClient?: ClaudeCodeRuntimeClient;
  getRuntimeAdapters: () => RuntimeAdapterRegistry;
  deliveringStructuredAnswers: Set<string>;
  getSessionById: (sessionId: string) => RemoteSession | undefined;
  listApprovals: (sessionId: string) => Array<{ status: string }>;
  continueSession: (input: ContinueSessionRequest) => Promise<RemoteSession | undefined>;
  steerSession: (input: SteerSessionRequest) => Promise<RemoteSession | undefined>;
  getEvents: () => SessionEventPublisher;
}): SessionInputService {
  return new SessionInputService(deps.inputRequestStore, {
    getSession: (id) => {
      const session = deps.getSessionById(id);
      return session
        ? { id, threadId: getProviderSessionId(session), activeTurnId: session.activeTurnId, status: session.status }
        : undefined;
    },
    respond: (id, result) => deps.appServerClient.respond(id, result),
    respondClaude: (request, answers, skipped, cancel) =>
      deps.claudeCodeClient?.resolveInput(
        request.sessionId,
        request.ownerTurnId ?? request.turnId,
        String(request.backendRequestId),
        answers,
        skipped,
        cancel,
      ) ?? false,
    respondAcpElicitation: (request, answers, skipped, cancel) => {
      const session = deps.getSessionById(request.sessionId);
      return deps.getRuntimeAdapters().resolveInputRequest(
        session?.provider,
        request.sessionId,
        request.ownerTurnId ?? request.turnId,
        String(request.backendRequestId),
        answers,
        skipped,
        cancel,
      );
    },
    sendAnswer: async (sessionId, prompt, followUp, clientUserMessageId) => {
      const key = `${sessionId}:${clientUserMessageId}`;
      deps.deliveringStructuredAnswers.add(key);
      try {
        return await (followUp
          ? deps.continueSession({ sessionId, prompt, clientUserMessageId })
          : deps.steerSession({ sessionId, prompt, clientUserMessageId }));
      } finally {
        deps.deliveringStructuredAnswers.delete(key);
      }
    },
    onChanged: (request) => {
      if (request.status === "pending") deps.getEvents().emitInputRequested(request.sessionId, request);
      else deps.getEvents().emitInputResolved(request.sessionId, request);
    },
    onRpcCompleted: (request) => {
      const session = deps.getSessionById(request.sessionId);
      if (
        !request.isBlocking
        || session?.status !== "waiting-approval"
        || session.activeTurnId !== (request.ownerTurnId ?? request.turnId)
      ) {
        return;
      }
      const pending = deps.inputRequestStore.listBySession(session.id).some(
        (r) => r.isBlocking && ["pending", "sending", "uncertain"].includes(r.status),
      );
      if (pending || deps.listApprovals(session.id).some((a) => a.status === "pending")) return;
      const resumed = deps.sessionStore.updateSession(session.id, (current) => ({
        ...current,
        status: "running",
        lastUpdatedAt: nowIso(),
      }));
      if (resumed) deps.getEvents().emitSessionStatus(resumed);
    },
  });
}

/**
 * 装配 Codex 会话后台对账服务，用于重启或断连后补齐丢失的原生事件。
 */
export function createSessionReconciliationService(deps: {
  appServerClient: CodexAppServerClient;
  historyStore: SessionHistoryStore;
  turnLock: SessionTurnLock;
  listSessions: () => RemoteSession[];
  getSessionById: (sessionId: string) => RemoteSession | undefined;
  getCodexEventHandler: () => CodexEventHandler;
}): SessionReconciliationService {
  const service = new SessionReconciliationService({
    listSessions: deps.listSessions,
    getSession: deps.getSessionById,
    reconcile: (target, signal) =>
      reconcileCodexSession(
        {
          client: deps.appServerClient,
          history: deps.historyStore,
          getSession: deps.getSessionById,
          tryAcquire: (id) => deps.turnLock.tryAcquire(id),
          restoreActive: (snapshot) =>
            deps.getCodexEventHandler().restoreReconciledActiveTurn(snapshot),
          recordReplayed: (event) => service.recordReplayed(event),
          applyEvent: (event, skipOutput) => {
            if (event.type !== "session-output" || !event.payload.eventType) return;
            deps.getCodexEventHandler().handleNotification(
              {
                method: event.payload.eventType,
                params: event.payload.jsonPayload as Record<string, unknown>,
              },
              { timestamp: event.timestamp, skipOutput },
            );
          },
        },
        target,
        signal,
      ),
  });
  return service;
}

/**
 * 装配日常助手运行时、直连 API 会话服务与默认权限策略服务。
 */
export function createAssistantRuntimeServices(deps: {
  config: GatewayConfig;
  sessionStore: SessionStore;
  historyStore: SessionHistoryStore;
  appServerClient: CodexAppServerClient;
  events: SessionEventPublisher;
  options: CodexSessionManagerOptions;
}) {
  const assistantSessionRuntime =
    deps.options.runtime
    ?? new AssistantSessionRuntime(deps.config.assistantSessionDataDir, {
      getPersistedWorkspacePath: (sessionId) => deps.sessionStore.getSessionById(sessionId)?.assistantWorkspacePath,
    });
  const assistantApi = new AssistantApiSessionService({
    sessions: deps.sessionStore,
    history: deps.historyStore,
    files: assistantSessionRuntime,
    tools:
      deps.options.assistantApiTools
      ?? new AssistantApiTools({
        memoryRoot: path.join(deps.config.assistantSessionDataDir, "memories"),
      }),
    emit: (message) => deps.events.emit(message),
    fetch: deps.options.assistantApiFetch,
    gatewayMemory: deps.options.gatewayMemory,
  });
  const assistantSessionPolicyService =
    deps.options.policyService
    ?? new AssistantSessionPolicyService(deps.appServerClient, {
      memoryRootPath: path.join(path.dirname(deps.config.codexConfigPath), "memories"),
      allowedMcpServerNames: deps.options.scheduleToolPolicy
        ? [RCODEX_SCHEDULE_MCP_SERVER_NAME]
        : [],
    });
  return {
    assistantSessionRuntime,
    assistantApi,
    assistantSessionPolicyService,
    assistantSessionCapability:
      deps.options.capability ?? { supported: false, reason: "codex_version_unknown" as const },
  };
}

/**
 * 装配统一运行时适配器注册表（当前收编 ACP 协议类外部 Agent，并支持外部注入自定义适配器）。
 */
export function createRuntimeAdapterRegistry(deps: {
  config: GatewayConfig;
  sessionStore: SessionStore;
  approvalStore: ApprovalStore;
  inputRequestStore: InputRequestStore;
  sessionInputs: SessionInputService;
  events: SessionEventPublisher;
  options: CodexSessionManagerOptions;
  getSessionFailover?: () => SessionFailoverController | undefined;
  resolveAssistantWorkspace?: (sessionId: string) => Promise<string>;
}): RuntimeAdapterRegistry {
  const registry = new RuntimeAdapterRegistry();
  const commonCallbacks = {
    plan: (plan: Parameters<SessionEventPublisher["emitSessionPlanUpdated"]>[0]) =>
      deps.events.emitSessionPlanUpdated(plan),
    completePlan: (sessionId: string, turnId: string) =>
      deps.events.emitCompletedSessionPlanIfNeeded(sessionId, turnId),
    started: (session: RemoteSession) => deps.events.emitSessionStarted(session),
    status: (session: RemoteSession) => deps.events.emitSessionStatus(session),
    finished: (session: RemoteSession) => deps.events.emitSessionFinished(session, null),
    input: (input: {
      sessionId: string;
      prompt: string;
      attachments?: Parameters<SessionEventPublisher["emitSessionUserInput"]>[2];
      workspaceFileRefs?: Parameters<SessionEventPublisher["emitSessionUserInput"]>[3];
      clientUserMessageId?: string;
    }) =>
      deps.events.emitSessionUserInput(
        input.sessionId,
        input.prompt,
        input.attachments,
        input.workspaceFileRefs,
        input.clientUserMessageId,
      ),
    output: (output: Parameters<SessionEventPublisher["emitSessionOutput"]>[0]) =>
      deps.events.emitSessionOutput(output),
    approval: (
      sessionId: string,
      approval: Parameters<SessionEventPublisher["emitApprovalRequested"]>[1],
    ) => deps.events.emitApprovalRequested(sessionId, approval),
    resolved: (
      sessionId: string,
      approval: Parameters<SessionEventPublisher["emitApprovalResolved"]>[1],
      decision: Parameters<SessionEventPublisher["emitApprovalResolved"]>[2],
    ) => deps.events.emitApprovalResolved(sessionId, approval, decision),
  };

  // ACP 通用阻塞交互（elicitation 结构化提问）回调：antigravity 与 DevEco 共用，
  // 缺少它会让 runtime 收到 elicitation/create 后直接按"用户取消"处理。
  const acpInteractionCallbacks: AcpSessionEvents = {
          ...commonCallbacks,
          inputRequested: (input) => {
            const request = deps.sessionInputs.receiveRpc(
              input.sessionId,
              input.backendRequestId,
              {
                threadId: input.threadId,
                turnId: input.turnId,
                itemId: input.itemId,
                summary: input.summary,
                questions: input.questions,
              },
              "acp-elicitation",
            );
            return request?.status === "pending";
          },
          inputExpired: (sessionId, backendRequestId) => {
            deps.sessionInputs.resolveNative(sessionId, backendRequestId);
          },
          closeInputs: (sessionId, resetConnection) => {
            if (resetConnection) deps.sessionInputs.connectionReset(sessionId);
            else deps.sessionInputs.closeInactive(sessionId);
          },
          hasPendingInput: (sessionId) =>
            deps.inputRequestStore
              .listBySession(sessionId)
              .some((r) => r.isBlocking && ["pending", "sending", "uncertain"].includes(r.status)),
        };

  if (deps.options.antigravityClient) {
    registry.register(
      new AcpSessionLifecycle(
        ANTIGRAVITY_ACP_PROFILE,
        deps.options.antigravityClient,
        deps.sessionStore,
        deps.approvalStore,
        acpInteractionCallbacks,
        deps.config.allowedFilesystemRoots,
        deps.options.flushAntigravityBinding,
        deps.options.contentStore,
        deps.options.memoryToolPolicy,
        deps.options.runtimeCapabilityAggregator ?? deps.options.userPluginManager,
        deps.options.browserToolPolicy,
        {
          handleTurnFailure: async ({ session, error, rawError }) => {
            const sf = deps.getSessionFailover?.();
            if (!sf) return { outcome: "not_handled" as const };
            const res = await sf.handleAsyncTurnRateLimit({
              session,
              errorText: error,
              rawError,
            });
            if (res.outcome === "retry") {
              return { outcome: "retry" as const, toAccountId: res.toAccountId, retryPrompt: res.retryPrompt };
            }
            return res;
          },
        },
        deps.resolveAssistantWorkspace,
      ),
    );
  } else {
    registry.registerDisabled({
      provider: "antigravity",
      protocol: "acp",
      providerType: "antigravity",
      displayName: "Antigravity CLI",
      requiresProviderConfigBinding: true,
      supportsExternalSessionImport: true,
      assertTurnConfig: assertAntigravityTurnConfig,
    });
  }

  if (deps.options.devecoCodeClient) {
    registry.register(
      new AcpSessionLifecycle(
        DEVECO_CODE_ACP_PROFILE,
        deps.options.devecoCodeClient,
        deps.sessionStore,
        deps.approvalStore,
        acpInteractionCallbacks,
        deps.config.allowedFilesystemRoots,
        deps.options.flushDevecoCodeBinding,
        deps.options.contentStore,
        deps.options.memoryToolPolicy,
        deps.options.runtimeCapabilityAggregator ?? deps.options.userPluginManager,
        deps.options.browserToolPolicy,
        {
          handleTurnFailure: async ({ session, error, rawError }) => {
            const sf = deps.getSessionFailover?.();
            if (!sf) return { outcome: "not_handled" as const };
            const res = await sf.handleAsyncTurnRateLimit({
              session,
              errorText: error,
              rawError,
            });
            if (res.outcome === "retry") {
              return { outcome: "retry" as const, toAccountId: res.toAccountId, retryPrompt: res.retryPrompt };
            }
            return res;
          },
        },
        deps.resolveAssistantWorkspace,
      ),
    );
  } else {
    registry.registerDisabled({
      provider: "deveco-code",
      protocol: "acp",
      providerType: "deveco-code",
      displayName: "DevEco Code",
      requiresProviderConfigBinding: true,
      supportsExternalSessionImport: false,
      assertTurnConfig: assertDevecoCodeTurnConfig,
    });
  }

  for (const adapter of deps.options.runtimeAdapters ?? []) {
    registry.register(adapter);
  }

  return registry;
}
