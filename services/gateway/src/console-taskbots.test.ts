import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import {
  clearTaskBotAvatarMediaCache,
  hydrateTaskBotAvatarMedia,
  renderTaskBotAvatarSvg,
  resolveTaskBotAvatar,
} from "./console-assets/console-taskbot-avatar.js";
import { createConsoleTaskBotsController } from "./console-assets/console-taskbots.js";
import { createConsoleBotGroupsController } from "./console-assets/console-botgroups.js";

test("Console TaskBots: Orca-style mascot SVG avatar renders deterministically without duplicate gradient IDs", () => {
  const resolved = resolveTaskBotAvatar({ mascot: "coral", accessory: "hardhat", palette: "coral" }, "rcodex-dev");
  assert.deepEqual(resolved, { mascot: "coral", accessory: "hardhat", palette: "coral" });
  const svg = renderTaskBotAvatarSvg(resolved, { seed: "rcodex-dev", sizeClass: "lg" });
  assert.match(svg, /<svg viewBox="0 0 64 64"/);
  assert.match(svg, /taskbot-avatar-lg/);
  assert.match(svg, /background:linear-gradient\(135deg,#FFF1EB,#FFD8C9\)/);
  assert.doesNotMatch(svg, /<linearGradient/);
  assert.doesNotMatch(svg, /x="2" y="2"/);
});

test("Console TaskBots: custom MP4 avatar hydrates via authenticated requestBlob with cache dedup", async () => {
  clearTaskBotAvatarMediaCache();
  const avatar = {
    mascot: "coral",
    accessory: "visor",
    palette: "iris",
    mediaUrl: "/taskbots/avatars/av-1234567890abcdef1234.mp4",
    mediaKind: "video",
    posterUrl: "/taskbots/avatars/av-abcdef1234567890abcd.webp",
  };
  const initialHtml = renderTaskBotAvatarSvg(avatar, { seed: "fulcrum-dev", sizeClass: "xl" });
  assert.match(initialHtml, /data-avatar-media-url="\/taskbots\/avatars\/av-1234567890abcdef1234\.mp4"/);
  assert.match(initialHtml, /data-avatar-poster-url="\/taskbots\/avatars\/av-abcdef1234567890abcd\.webp"/);
  assert.doesNotMatch(initialHtml, /onerror=/);

  const requestedPaths: string[] = [];
  const attrs = new Map<string, string>([
    ["data-avatar-media-url", avatar.mediaUrl],
    ["data-avatar-poster-url", avatar.posterUrl],
  ]);
  const listeners = new Map<string, () => void>();
  let playCalls = 0;
  let loadCalls = 0;
  const classes = new Set<string>(["taskbot-avatar-media"]);
  const parentClasses = new Set<string>(["taskbot-avatar"]);
  const fakeVideo = {
    tagName: "VIDEO",
    isConnected: true,
    dataset: {} as Record<string, string>,
    muted: false,
    defaultMuted: false,
    loop: false,
    playsInline: false,
    autoplay: false,
    readyState: 2,
    classList: {
      add: (c: string) => classes.add(c),
      remove: (c: string) => classes.delete(c),
    },
    closest: () => ({
      classList: {
        add: (c: string) => parentClasses.add(c),
        remove: (c: string) => parentClasses.delete(c),
      },
    }),
    getAttribute: (name: string) => attrs.get(name) ?? null,
    setAttribute: (name: string, value: string) => {
      attrs.set(name, value);
    },
    addEventListener: (event: string, fn: () => void) => {
      listeners.set(event, fn);
    },
    load: () => {
      loadCalls += 1;
    },
    play: () => {
      playCalls += 1;
      return Promise.resolve();
    },
  };
  const fakeRoot = {
    querySelectorAll: () => [fakeVideo],
  };

  hydrateTaskBotAvatarMedia(fakeRoot, async (mediaPath: string) => {
    requestedPaths.push(mediaPath);
    return new Blob(["demo-bytes"], { type: mediaPath.endsWith(".mp4") ? "video/mp4" : "image/webp" });
  });

  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(requestedPaths.sort(), [avatar.mediaUrl, avatar.posterUrl].sort());
  assert.match(attrs.get("src") || "", /^blob:/);
  assert.match(attrs.get("poster") || "", /^blob:/);
  assert.equal(fakeVideo.muted, true);
  assert.equal(fakeVideo.defaultMuted, true);
  assert.equal(fakeVideo.loop, true);
  assert.equal(fakeVideo.playsInline, true);
  assert.ok(loadCalls >= 1);
  assert.ok(playCalls >= 1);

  listeners.get("loadeddata")?.();
  assert.ok(classes.has("is-loaded"));
  assert.ok(parentClasses.has("has-loaded-media"));

  // 二次渲染命中同步 Blob 缓存，不再产生无 src 闪烁
  const cachedHtml = renderTaskBotAvatarSvg(avatar, { seed: "fulcrum-dev", sizeClass: "xl" });
  assert.match(cachedHtml, /src="blob:/);
  assert.match(cachedHtml, /poster="blob:/);
  assert.match(cachedHtml, /has-loaded-media/);
  clearTaskBotAvatarMediaCache();
});

test("Console TaskBots: uses single bot session, session-style composer, unified model picker and hides prompts", async () => {
  const assetsDir = path.resolve(import.meta.dirname, "console-assets");
  const html = await fs.readFile(path.join(assetsDir, "index.html"), "utf8");
  assert.match(html, /data-view="taskbots"/);
  assert.match(html, /id="view-taskbots"/);
  assert.match(html, /console-taskbots\.css/);

  let renderedHtml = "";
  const renderedSnapshots: string[] = [];
  let pickerMounted = 0;
  let pickerDestroyed = 0;
  const hydratedNodes: unknown[] = [];
  const fakeAnchor = { id: "tbChatModelPickerBtn" };
  const fakeMdSlot = {
    getAttribute: (name: string) => (name === "data-md-slot" ? "0" : null),
    replaceChildren: (...nodes: unknown[]) => {
      hydratedNodes.push(...nodes);
    },
    innerHTML: "",
  };
  const fakeElement = {
    set innerHTML(val: string) {
      renderedHtml = val;
      renderedSnapshots.push(val);
    },
    querySelector: (selector: string) => (
      selector === "#tbChatModelPickerBtn" && renderedHtml.includes("tbChatModelPickerBtn") ? fakeAnchor : null
    ),
    querySelectorAll: (selector: string) => (
      selector === "[data-md-slot]" && renderedHtml.includes("data-md-slot") ? [fakeMdSlot] : []
    ),
  };
  const fakeDocument = {
    documentElement: { dataset: { resolvedTheme: "light" } },
    body: { append: () => undefined },
    createElement: () => ({ remove: () => undefined }),
    getElementById: () => fakeElement,
  } as unknown as Document;

  const controller = createConsoleTaskBotsController({
    getProviderCatalogs: () => [
      {
        provider: "codex",
        providerConfigId: "prov-openclaw",
        pickerConfigId: "prov-openclaw",
        label: "OpenClaw Codex",
        defaultModel: "gpt-5.4",
        models: [
          {
            id: "gpt-5.4",
            label: "GPT-5.4",
            supportedReasoningEfforts: ["low", "medium", "high"],
            reasoning: { status: "supported", defaultEffort: "medium" },
          },
          { id: "gpt-5.3-codex", label: "GPT-5.3 Codex" },
        ],
      },
      {
        provider: "claude-code",
        providerConfigId: "prov-claude",
        pickerConfigId: "prov-claude",
        label: "Claude Code Pro",
        defaultModel: "claude-sonnet-4-6",
        models: [{ id: "claude-sonnet-4-6", label: "Claude Sonnet 4.6" }],
      },
    ],
    createModelPicker: (opts: {
      unified?: boolean;
      expandSelectedGroup?: boolean;
      keepOpenOnSelect?: boolean;
      getReasoning?: () => { options: Array<{ value: string }>; value: string } | null;
      onSelectReasoning?: (val: string) => void;
    }) => {
      assert.equal(opts.unified, true);
      assert.equal(opts.expandSelectedGroup, true);
      assert.equal(opts.keepOpenOnSelect, true);
      const rs = opts.getReasoning?.();
      assert.equal(rs?.options.length, 3);
      assert.equal(rs?.value, "high");
      assert.equal(typeof opts.onSelectReasoning, "function");
      pickerMounted += 1;
      return {
        render: () => undefined,
        destroy: () => {
          pickerDestroyed += 1;
        },
      };
    },
    providerIconDescriptor: () => ({ src: "console/icons/openai.svg" }),
    resolveModelBrandKey: () => "openai",
    requestJson: async (url: string) => {
      if (url === "/taskbots") {
        return {
          ok: true,
          bots: [
            {
              id: "rcodex-dev",
              name: "rCodex 研发小助手",
              description: "研发分析与协作",
              avatar: { mascot: "coral", accessory: "hardhat", palette: "coral" },
              enabled: true,
              executionMode: "plan-then-execute",
              worktreeMode: "isolated",
              provider: "codex",
              providerConfigId: "prov-openclaw",
              model: "gpt-5.4",
              reasoningEffort: "high",
              permissionMode: "auto",
              repoKnowledgePaths: [],
              webhook: { enabled: false, events: [] },
              hasHookToken: true,
              hookTokenPrefix: "tbk_abc12345",
              hasWebhookSecret: false,
              stats: { totalTasks: 1, activeTasks: 0, awaitingConfirmation: 1, knowledgeFileCount: 2 },
            },
          ],
        };
      }
      if (url === "/taskbots/rcodex-dev/chat") {
        return {
          ok: true,
          thread: {
            id: "primary",
            botId: "rcodex-dev",
            title: "rCodex 研发小助手",
            status: "idle",
            sessionId: "sess_99",
            messageCount: 2,
            messages: [
              {
                id: "m1",
                role: "user",
                content: "先帮我看下 auth.ts 的超时逻辑",
                taskId: "tb_demo_01",
                taskEvent: "submitted",
                sourceLabel: "Fulcrum · BOT-测试 · Jyunere",
                createdAt: "2026-12-01T09:00:00Z",
              },
              {
                id: "m2",
                role: "assistant",
                content: "已定位到 token 刷新边界问题。",
                sessionId: "sess_99",
                provider: "codex",
                model: "gpt-5.4",
                taskId: "tb_demo_01",
                taskEvent: "plan_ready",
                createdAt: "2026-12-01T09:01:00Z",
              },
            ],
            createdAt: "2026-12-01T09:00:00Z",
            updatedAt: "2026-12-01T09:01:00Z",
          },
          activeTasks: [
            {
              id: "tb_demo_01",
              botId: "rcodex-dev",
              title: "排查 auth.ts 超时问题",
              status: "awaiting_confirmation",
              executionMode: "plan-then-execute",
              stage: "analyze",
              trigger: "hook",
              changedFiles: [],
              confirmations: [],
              revisionCount: 0,
              createdAt: "2026-12-01T09:00:00Z",
              updatedAt: "2026-12-01T09:01:00Z",
            },
          ],
          liveActivity: {
            kind: "task",
            taskId: "tb_demo_02",
            status: "analyzing",
            label: "执行命令：rg -n auth services/",
            steps: [
              { id: "step_1", kind: "tool", title: "查阅 services/gateway/src/auth.ts", status: "completed" },
              { id: "step_2", kind: "command", title: "rg -n auth services/", status: "running" },
            ],
            reasoning: "先比对登录态刷新窗口与心跳超时阈值。",
            preview: "正在扫描 auth.ts 与 session 生命周期…",
            updatedAt: "2026-12-01T09:02:00Z",
          },
          personaState: {
            bootstrapStatus: "pending",
            completeness: 25,
            missingDimensions: ["沟通语气与风格", "汇报结构与偏好"],
          },
          memoryState: {
            lastExtractedCount: 2,
            bootstrapStatus: "pending",
            dailyLogCount: 1,
          },
        };
      }
      return { ok: true };
    },
    // 模拟真实 console-markdown.js：renderMarkdown 返回 DOM 节点对象而非字符串，防止出现 [object HTMLDivElement]
    renderMarkdown: (md: string) => ({ nodeType: 1, tagName: "DIV", textContent: md }),
    copyText: async () => undefined,
    notify: () => undefined,
    confirmAction: async () => true,
    documentRef: fakeDocument,
    windowRef: {
      location: { origin: "http://127.0.0.1:8787" },
      setInterval: () => 1,
      clearInterval: () => undefined,
    } as unknown as Window,
  });

  await controller.load();
  assert.match(renderedHtml, /rCodex 研发小助手/);
  assert.match(renderedHtml, /aria-label="新建智能体"/);
  assert.match(renderedHtml, /<svg viewBox="0 0 64 64"/);
  assert.match(renderedHtml, /session-input-box/);
  assert.match(renderedHtml, /session-runtime-config-button is-unified-trigger/);
  assert.match(renderedHtml, /session-send-button/);
  assert.match(renderedHtml, /GPT-5\.4/);
  assert.match(renderedHtml, /runtime-summary-effort/);
  assert.match(renderedHtml, /High/);
  assert.doesNotMatch(renderedHtml, /\[object /);
  assert.equal(hydratedNodes.length, 1);
  assert.match((hydratedNodes[0] as { textContent: string }).textContent, /已定位到 token 刷新边界问题/);
  // 统一会话流：去掉独立「群任务」页签，将来源眉标、待确认操作卡与实时进度预览直接融合进对话流
  assert.doesNotMatch(renderedHtml, /data-subtab="tasks"/);
  assert.match(renderedHtml, /Fulcrum · BOT-测试 · Jyunere/);
  assert.match(renderedHtml, /data-inline-confirm="tb_demo_01"/);
  assert.match(renderedHtml, /data-inline-revise="tb_demo_01"/);
  assert.match(renderedHtml, /执行命令：rg -n auth services\//);
  assert.match(renderedHtml, /taskbots-live-steps/);
  assert.match(renderedHtml, /查阅 services\/gateway\/src\/auth\.ts/);
  assert.match(renderedHtml, /先比对登录态刷新窗口与心跳超时阈值/);
  assert.match(renderedHtml, /正在扫描 auth\.ts 与 session 生命周期/);
  // 首屏加载过程应渲染与会话页一致的统一蒙层（含全屏蒙层与右侧主区蒙层），避免左上角零散文本或空白闪烁
  assert.ok(renderedSnapshots.some((html) => (
    html.includes('class="session-restore-loading"')
    && html.includes("session-restore-pixels")
    && html.includes("正在加载智能体")
  )));
  assert.ok(renderedSnapshots.some((html) => (
    html.includes('class="session-restore-loading is-main-only"')
    && html.includes("正在加载智能体内容")
  )));
  // 人格未完善时展示轻盈的 Orca 风格人格首次引导卡
  assert.match(renderedHtml, /taskbotsPersonaGuideCard/);
  assert.match(renderedHtml, /taskbotStartPersonaGuideBtn/);
  assert.match(renderedHtml, /taskbotQuickExtractPersonaBtn/);
  assert.match(renderedHtml, /人格完整度 25%/);
  // 单会话策略：不再展示多对话线程列表、新建对话或跳转主会话入口
  assert.doesNotMatch(renderedHtml, /近期对话/);
  assert.doesNotMatch(renderedHtml, /\+ 新对话/);
  assert.doesNotMatch(renderedHtml, /查看执行过程/);
  assert.doesNotMatch(renderedHtml, /taskbots-quick-prompt/);
  assert.ok(pickerMounted >= 1);

  controller.deactivate();
  controller.reset();
  assert.equal(pickerDestroyed, pickerMounted);
});

test("Console unified loading overlay: TaskBots, BotGroups and Memory reuse session-restore-loading without top-left plain text", async () => {
  const assetsDir = path.resolve(import.meta.dirname, "console-assets");
  const [html, shellJs, loadingCss] = await Promise.all([
    fs.readFile(path.join(assetsDir, "index.html"), "utf8"),
    fs.readFile(path.join(assetsDir, "console-core-shell.js"), "utf8"),
    fs.readFile(path.join(assetsDir, "console-loading.css"), "utf8"),
  ]);

  // 小助手、BOT群、记忆页初始占位都必须采用统一 .session-restore-loading 蒙层，不再使用左上角纯文本
  assert.match(html, /id="taskbotsContent"[\s\S]*?class="session-restore-loading"/);
  assert.match(html, /id="botgroupsContent"[\s\S]*?class="session-restore-loading"/);
  assert.match(html, /id="memoryContent"[\s\S]*?class="session-restore-loading"/);
  assert.doesNotMatch(html, /id="taskbotsContent"[^>]*>\s*<p class="subtle"/);
  assert.doesNotMatch(html, /id="botgroupsContent"[^>]*>\s*<p class="subtle"/);
  assert.doesNotMatch(html, /id="memoryContent"[^>]*>\s*<p class="subtle"/);
  assert.match(shellJs, /createUnifiedLoadingOverlayNode/);
  assert.match(loadingCss, /\.session-restore-loading\.is-main-only/);

  // 验证 BOT群首屏拉取呈现全屏蒙层，拿到群列表后右侧过渡到主区蒙层，加载完毕后撤销蒙层
  const snapshots: string[] = [];
  let hostHtml = "";
  const fakeHost = {
    get innerHTML() {
      return hostHtml;
    },
    set innerHTML(val: string) {
      hostHtml = val;
      snapshots.push(val);
    },
    dataset: {} as Record<string, string>,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: () => undefined,
  };
  const fakeDocument = {
    getElementById: (id: string) => (id === "botgroupsContent" ? fakeHost : null),
    activeElement: null,
  } as unknown as Document;

  const controller = createConsoleBotGroupsController({
    requestJson: async (endpoint: string) => {
      if (endpoint === "botgroups") {
        return {
          groups: [
            {
              id: "bg_demo_1",
              name: "研发协作群",
              members: [{ botId: "tb_1", name: "架构师", role: "lead" }],
              stats: { activeWorkflows: 0, pendingGates: 0 },
            },
          ],
        };
      }
      if (endpoint === "taskbots") {
        return { bots: [] };
      }
      if (endpoint.includes("botgroups/bg_demo_1/timeline")) {
        return {
          group: { id: "bg_demo_1", name: "研发协作群", members: [{ botId: "tb_1", name: "架构师", role: "lead" }] },
          messages: [],
          hasMore: false,
          activeWorkflows: [],
          recentWorkflows: [],
          liveActivities: [],
        };
      }
      return {};
    },
    requestBlob: async () => new Blob([]),
    renderMarkdown: (md: string) => md,
    copyText: async () => undefined,
    notify: () => undefined,
    confirmAction: async () => true,
    documentRef: fakeDocument,
    windowRef: {
      location: { origin: "http://127.0.0.1:8787" },
      localStorage: { getItem: () => null, setItem: () => undefined },
      setInterval: () => 1,
      clearInterval: () => undefined,
      setTimeout: () => 1,
      clearTimeout: () => undefined,
    } as unknown as Window,
  });

  await controller.load();
  controller.deactivate();

  assert.ok(snapshots.some((snap) => (
    snap.includes('class="session-restore-loading"')
    && snap.includes("正在加载BOT群")
    && !snap.includes("正在加载BOT群…")
    && !snap.includes("暂无BOT群")
  )));
  assert.ok(snapshots.some((snap) => (
    snap.includes('class="session-restore-loading is-main-only"')
    && snap.includes("正在加载群消息")
  )));
  assert.doesNotMatch(hostHtml, /session-restore-loading/);
  assert.match(hostHtml, /研发协作群/);
});

test("Console BotGroups: 低网速切群时旧群慢响应与迟到 SSE 不污染新群消息流", async () => {
  let hostHtml = "";
  const renderedMarkdownSlots: string[] = [];
  let clickHandler: ((ev: any) => Promise<void> | void) | null = null;
  const fakeHost = {
    get innerHTML() {
      return hostHtml;
    },
    set innerHTML(val: string) {
      hostHtml = val;
      renderedMarkdownSlots.length = 0;
    },
    dataset: {} as Record<string, string>,
    querySelector: () => null,
    querySelectorAll: (sel: string) => {
      if (sel !== "[data-bg-md-slot]") return [];
      const matches = [...hostHtml.matchAll(/data-bg-md-slot="(\d+)"/g)];
      return matches.map((m) => ({
        dataset: { bgMdSlot: m[1] },
        getAttribute: (name: string) => (name === "data-bg-md-slot" ? m[1] : null),
        set innerHTML(html: string) {
          renderedMarkdownSlots.push(html);
        },
      }));
    },
    addEventListener: (event: string, fn: any) => {
      if (event === "click") clickHandler = fn;
    },
  };
  const fakeDocument = {
    getElementById: (id: string) => (id === "botgroupsContent" ? fakeHost : null),
    activeElement: null,
  } as unknown as Document;

  const streamInstances: Array<{ url: string; listeners: Map<string, Array<(ev: any) => void>>; closed: boolean }> = [];
  class FakeEventSource {
    url: string;
    listeners = new Map<string, Array<(ev: any) => void>>();
    closed = false;
    constructor(url: string) {
      this.url = url;
      streamInstances.push(this);
    }
    addEventListener(type: string, fn: (ev: any) => void) {
      const list = this.listeners.get(type) ?? [];
      list.push(fn);
      this.listeners.set(type, list);
    }
    emit(type: string, data: unknown) {
      for (const fn of this.listeners.get(type) ?? []) {
        fn({ data: JSON.stringify(data) });
      }
    }
    close() {
      this.closed = true;
    }
  }

  let resolveGroupATimeline: ((val: any) => void) | null = null;
  let timelineCallForA = 0;

  const controller = createConsoleBotGroupsController({
    requestJson: async (endpoint: string) => {
      if (endpoint === "botgroups") {
        return {
          groups: [
            { id: "bg_a", name: "群A", members: [], stats: { activeWorkflows: 0, pendingGates: 0 } },
            { id: "bg_b", name: "群B", members: [], stats: { activeWorkflows: 0, pendingGates: 0 } },
          ],
        };
      }
      if (endpoint === "taskbots") {
        return { bots: [] };
      }
      if (endpoint.includes("botgroups/bg_a/timeline")) {
        timelineCallForA += 1;
        if (timelineCallForA === 1) {
          return {
            group: { id: "bg_a", name: "群A", members: [] },
            messages: [{ id: "m_a_init", seq: 1, groupId: "bg_a", senderType: "user", senderName: "用户", content: "A初始消息", createdAt: "2026-12-11T09:00:00.000Z" }],
            latestSeq: 1,
            hasMore: false,
            activeWorkflows: [],
            recentWorkflows: [],
            liveActivities: [],
          };
        }
        return new Promise((resolve) => {
          resolveGroupATimeline = resolve;
        });
      }
      if (endpoint.includes("botgroups/bg_b/timeline")) {
        return {
          group: { id: "bg_b", name: "群B", members: [] },
          messages: [{ id: "m_b_1", seq: 1, groupId: "bg_b", senderType: "user", senderName: "用户", content: "B正常消息", createdAt: "2026-12-11T09:01:00.000Z" }],
          latestSeq: 1,
          hasMore: false,
          activeWorkflows: [],
          recentWorkflows: [],
          liveActivities: [],
        };
      }
      return {};
    },
    requestBlob: async () => new Blob([]),
    renderMarkdown: (md: string) => md,
    copyText: async () => undefined,
    notify: () => undefined,
    confirmAction: async () => true,
    documentRef: fakeDocument,
    windowRef: {
      location: { origin: "http://127.0.0.1:8787" },
      localStorage: { getItem: () => null, setItem: () => undefined },
      EventSource: FakeEventSource,
      setInterval: () => 1,
      clearInterval: () => undefined,
      setTimeout: () => 1,
      clearTimeout: () => undefined,
    } as unknown as Window,
  });

  await controller.load();
  assert.ok(renderedMarkdownSlots.some((s) => s.includes("A初始消息")));
  const streamA = streamInstances[0] as FakeEventSource;
  assert.ok(streamA);

  // 点击 focus-wf 触发群A慢请求，不等返回立刻切到群B
  const focusBtn = { dataset: { bgAction: "focus-wf", workflowId: "wf_1" } };
  const slowFocusPromise = clickHandler!({
    target: { closest: (sel: string) => (sel === "[data-bg-action]" ? focusBtn : null) },
  });

  const selectBBtn = { dataset: { bgAction: "select-group", groupId: "bg_b" } };
  await clickHandler!({
    target: { closest: (sel: string) => (sel === "[data-bg-action]" ? selectBBtn : null) },
  });

  assert.equal(streamA.closed, true);
  assert.ok(renderedMarkdownSlots.some((s) => s.includes("B正常消息")));
  assert.ok(!renderedMarkdownSlots.some((s) => s.includes("A初始消息")));

  // 群A慢请求迟到返回，且群A旧SSE强行推来迟到消息
  resolveGroupATimeline!({
    group: { id: "bg_a", name: "群A", members: [] },
    messages: [{ id: "m_a_late", seq: 2, groupId: "bg_a", senderType: "bot", senderName: "BotA", content: "A迟到串群消息", createdAt: "2026-12-11T09:02:00.000Z" }],
    latestSeq: 2,
    hasMore: false,
    activeWorkflows: [],
    recentWorkflows: [],
    liveActivities: [],
  });
  await slowFocusPromise;

  streamA.emit("message", {
    payload: { id: "m_a_sse", seq: 3, groupId: "bg_a", senderType: "bot", senderName: "BotA", content: "A旧SSE串群消息", createdAt: "2026-12-11T09:03:00.000Z" },
  });

  assert.ok(renderedMarkdownSlots.some((s) => s.includes("B正常消息")));
  assert.ok(!renderedMarkdownSlots.some((s) => s.includes("A迟到串群消息")));
  assert.ok(!renderedMarkdownSlots.some((s) => s.includes("A旧SSE串群消息")));

  controller.deactivate();
});
