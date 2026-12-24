import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NewSessionResponse } from "@agentclientprotocol/sdk";
import { cancelPermission } from "./acp/acp-process.js";
import { configOptionId, currentConfigValue, selectConfigValues } from "./acp/acp-model-catalog.js";
import { buildClaudeCodeProcessEnv } from "./claude-code-config-service.js";
import { claudeRuntimeConfigFromProvider } from "./claude-code-config.js";
import { createPiModelRuntime } from "./pi-agent-model-runtime.js";
import { ProbeError, SYSTEM, USER, type Probe } from "./model-speed-test-types.js";

async function claude({ deps, provider, signal, meter, model }: Probe, cwd: string) {
  if (provider.type !== "claude-code") throw new ProbeError("unsupported");
  const runtime = claudeRuntimeConfigFromProvider(provider);
  const query = await deps.claudeRuntimeInstaller.loadQuery();
  signal.throwIfAborted();
  const controller = new AbortController();
  const run = query({ prompt: USER, options: {
    model, cwd, systemPrompt: SYSTEM, tools: [], mcpServers: {}, strictMcpConfig: true,
    settings: { disableAllHooks: true }, settingSources: [], plugins: [], permissionMode: "dontAsk",
    maxTurns: 1, persistSession: false, includePartialMessages: true, abortController: controller,
    env: buildClaudeCodeProcessEnv(runtime), pathToClaudeCodeExecutable: runtime.command === "claude" ? undefined : runtime.command,
  } });
  const close = () => { controller.abort(); run.close(); };
  signal.addEventListener("abort", close, { once: true });
  try {
    let streamed = false;
    for await (const event of run) {
      if (event.type === "system" && event.subtype === "init") meter.readyNow();
      if (event.type === "stream_event" && event.event.type === "content_block_delta"
        && event.event.delta.type === "text_delta" && event.event.delta.text) {
        streamed = true;
        meter.delta(event.event.delta.text);
      }
      if (event.type === "stream_event" && event.event.type === "content_block_delta"
        && event.event.delta.type === "thinking_delta") meter.thinkingDelta(event.event.delta.thinking);
      if (event.type === "result") {
        meter.usage(event.usage);
        if (event.subtype !== "success" || event.is_error) throw new ProbeError("upstream_error");
        if (!streamed) meter.delta(event.result);
        return;
      }
    }
    throw new ProbeError("upstream_error");
  } finally {
    signal.removeEventListener("abort", close);
    if (!controller.signal.aborted) close();
  }
}

async function pi({ deps, signal, provider, meter, model }: Probe) {
  if (provider.type !== "pi-agent") throw new ProbeError("unsupported");
  const sdk = await deps.piAgentSdkInstaller.loadInstalled();
  if (!sdk?.InMemoryCredentialStore) throw new ProbeError("runtime_not_installed");
  signal.throwIfAborted();
  const { runtime, providerId } = await createPiModelRuntime(sdk, provider, signal);
  const selected = runtime.getModel(providerId, model);
  if (!selected) throw new ProbeError("model_unavailable");
  type Event = { type: string; delta?: string; message?: { usage?: unknown } };
  const rt = runtime as typeof runtime & {
    streamSimple?: (model: unknown, context: object, options: object) => AsyncIterable<Event>;
  };
  signal.throwIfAborted();
  const context = { systemPrompt: SYSTEM, messages: [{ role: "user", content: USER, timestamp: Date.now() }], tools: [] };
  const options = { maxTokens: 96, temperature: 0.2, signal, maxRetries: 0 };
  if (rt.streamSimple) {
    for await (const event of rt.streamSimple(selected, context, options)) {
      signal.throwIfAborted();
      if (event.type === "thinking_delta") meter.thinkingDelta(event.delta);
      if (event.type === "text_delta") meter.delta(event.delta);
      if (event.type === "done") meter.usage(event.message?.usage);
      if (event.type === "error") throw new ProbeError("upstream_error");
    }
  } else {
    if (!runtime.completeSimple) throw new ProbeError("runtime_not_installed");
    meter.result.mode = "api_non_stream";
    const result = await runtime.completeSimple(selected, context, options);
    if (result.stopReason === "error") throw new ProbeError("upstream_error");
    for (const part of result.content ?? []) if (part.type === "text") meter.delta(part.text);
    if ("usage" in result) meter.usage(result.usage);
  }
}

async function acp({ deps, signal, provider, model, meter, accountId }: Probe, cwd: string) {
  const client = provider.type === "antigravity" ? deps.antigravityClient : deps.devecoCodeClient;
  if (!client) throw new ProbeError("runtime_not_installed");
  // 先通知原生会话取消，再由运行时的 abort 监听器回收子进程。
  let cancelSession: (() => void) | undefined;
  const cancel = () => cancelSession?.();
  signal.addEventListener("abort", cancel, { once: true });
  try {
    await client.runWithProbe("ask", async probe => {
      const info = await probe.initialize();
      const session = await probe.call<NewSessionResponse>(agent => agent.request("session/new", { cwd, mcpServers: [] }));
      const { sessionId } = session;
      cancelSession = () => void probe.call(agent => agent.notify("session/cancel", { sessionId }), 500)
        .catch(() => console.warn("[benchmark] ACP 取消时进程已关闭"));
      try {
        // 跟随 CLI 默认时同时保留模型和思考档位，不发送配置变更。
        if (model) {
          let config = session.configOptions ?? undefined;
          if (currentConfigValue(config, "model") !== model) {
            const updated = await probe.call<Pick<NewSessionResponse, "configOptions">>(agent => agent.request("session/set_config_option", {
              sessionId, configId: configOptionId(config, "model") ?? "model", value: model,
            }));
            config = updated.configOptions ?? undefined;
            if (currentConfigValue(config, "model") !== model) throw new ProbeError("model_unavailable");
          }
          const thought = config?.find(o => o.id === "thought_level");
          const level = selectConfigValues(thought).find(o => /^(off|minimal|low)$/i.test(o.value));
          if (thought && level) await probe.call(agent => agent.request("session/set_config_option", {
            sessionId, configId: thought.id, value: level.value,
          }));
        }
        probe.setHandlers({
          permission: async () => cancelPermission, close: () => {},
          update(event) {
            const u = event.update;
            if (event.sessionId !== sessionId || (u.sessionUpdate !== "agent_message_chunk"
              && u.sessionUpdate !== "agent_thought_chunk") || u.content.type !== "text") return;
            try {
              if (u.sessionUpdate === "agent_thought_chunk") meter.thinkingDelta(u.content.text);
              else meter.delta(u.content.text);
            } catch { probe.close(); }
          },
        });
        signal.throwIfAborted();
        meter.readyNow();
        const result = await probe.call<{ usage?: unknown; stopReason: string }>(agent => agent.request("session/prompt", {
          sessionId, prompt: [{ type: "text", text: SYSTEM + "\n" + USER }],
        }), 45000);
        meter.usage(result.usage);
        if (!["end_turn", "max_tokens"].includes(result.stopReason)) throw new ProbeError("upstream_error");
      } finally {
        cancelSession = undefined;
        if (probe.alive && info.agentCapabilities?.sessionCapabilities?.close != null)
          await probe.call(agent => agent.request("session/close", { sessionId }), 1500);
      }
    }, signal, undefined, accountId);
  } finally { signal.removeEventListener("abort", cancel); }
}

async function codex({ deps, signal, provider, model, meter, accountId }: Probe, cwd: string) {
  const rpc = deps.appServerClient;
  const route = { providerConfigId: provider.id, codexAccountId: accountId };
  const { thread } = await rpc.request<{ thread: { id: string } }>("thread/start", {
    ...route, cwd, model, ephemeral: true, sandbox: "read-only", approvalPolicy: "never",
    developerInstructions: SYSTEM + " 禁止调用工具。", config: { mcp_servers: {}, web_search: "disabled" },
  }, { signal });
  const ref = { ...route, threadId: thread.id };
  let turnId: string | undefined;
  let finished = false;
  let resolve!: () => void, reject!: (error: unknown) => void;
  const done = new Promise<void>((ok, fail) => { resolve = ok; reject = fail; });
  const unsubscribe = rpc.onNotification(({ method, params }) => {
    if (params?.threadId !== thread.id) return;
    try {
      if (method === "item/reasoning/textDelta" || method === "item/reasoning/summaryTextDelta")
        meter.thinkingDelta(params.delta);
      if (method === "item/agentMessage/delta") meter.delta(params.delta);
      if (method === "thread/tokenUsage/updated") meter.usage((params.tokenUsage as { last?: unknown })?.last);
      if (method === "turn/completed") {
        finished = true;
        if ((params.turn as { status?: string })?.status === "completed") resolve();
        else reject(new ProbeError("upstream_error"));
      }
    } catch (error) { reject(error); }
  });
  const abort = () => reject(signal.reason);
  signal.addEventListener("abort", abort, { once: true });
  try {
    signal.throwIfAborted();
    meter.readyNow();
    const start = rpc.request<{ turn: { id: string } }>("turn/start", {
      ...ref, model, effort: "low", input: [{ type: "text", text: USER, text_elements: [] }],
    }, { signal }).then(({ turn }) => { turnId = turn.id; });
    await Promise.all([start, done]);
  } finally {
    unsubscribe();
    signal.removeEventListener("abort", abort);
    try {
      if (!finished && turnId) await rpc.request("turn/interrupt", { ...ref, turnId }, { timeoutMs: 1500 });
    } finally { await rpc.request("thread/unsubscribe", ref, { timeoutMs: 1500 }); }
  }
}

export async function cliProbe(probe: Probe) {
  if (probe.provider.type === "pi-agent") return pi(probe);
  const cwd = await mkdtemp(join(tmpdir(), "rcodex-speed-"));
  try {
    probe.signal.throwIfAborted();
    const run = probe.provider.type === "codex" ? codex : probe.provider.type === "claude-code" ? claude : acp;
    await run(probe, cwd);
  } finally { await rm(cwd, { recursive: true, force: true }); }
}
