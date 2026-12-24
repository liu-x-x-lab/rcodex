import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildConsoleSummary, classifyPromptType } from "./console-summary.js";
import type { GatewayConfig } from "./config.js";
import { providerCapabilitiesForType } from "./provider-capabilities.js";
import type { RuntimeModelCatalog } from "./runtime-models.js";
import type { RemoteSession } from "./session.js";
import type { SessionTimelineEntry } from "./session-history.js";
import type { UsageLedgerSnapshot, UsageLedgerSummary } from "./usage-ledger.js";

const baseConfig: GatewayConfig = {
  host: "0.0.0.0",
  port: 8787,
  gatewayName: "rCodex",
  gatewayVersion: "1.2.13",
  dataDir: "data",
  updateManifestFilePath: "../../deploy/version/version.json",
  appReleaseDirectory: "../../apps/mobile/build/app/outputs/flutter-apk",
  allowedFilesystemRoots: ["/data"],
  codexCommand: "codex",
  codexDefaultArgs: ["exec"],
  codexAvailableModels: ["gpt-5.1"],
  codexAppServerPort: 8899,
  codexAppServerStartupTimeoutMs: 60_000,
  enableClaudeCode: true,
  claudeCommand: "claude",
  claudeHomePath: "/home/test/.claude",
  claudeDefaultModel: "claude-sonnet",
  claudeAvailableModels: ["claude-sonnet"],
  claudePermissionMode: "default",
  claudeAutoApprove: false,
  authUsername: "admin",
  authPassword: "test-password",
  authToken: "remote-vibecoding-token",
  updateManifestUrl: "",
};

function session(input: Partial<RemoteSession> & Pick<RemoteSession, "id" | "title" | "workspacePath" | "status">): RemoteSession {
  return {
    provider: "codex",
    command: "codex",
    args: [],
    prompt: input.title,
    createdAt: "2026-06-04T00:00:00.000Z",
    lastUpdatedAt: "2026-06-04T01:00:00.000Z",
    ...input,
  };
}

function usageSnapshot(tokens: Record<string, number>, rawHourlyBuckets: Record<string, number> = {}): UsageLedgerSnapshot {
  return {
    version: 2,
    sessions: Object.fromEntries(Object.entries(tokens).map(([sessionId, totalTokens]) => [
      sessionId,
      {
        sessionId,
        totalTokens,
        lastTokens: Math.round(totalTokens / 10),
        rawTotalTokens: totalTokens,
        rawLastTokens: Math.round(totalTokens / 10),
        updatedAt: "2026-06-04T01:00:00.000Z",
      },
    ])),
    hourlyBuckets: rawHourlyBuckets,
    rawHourlyBuckets,
    updatedAt: "2026-06-04T01:00:00.000Z",
  };
}

function usageSummary(): UsageLedgerSummary {
  return {
    totalTokens: 500000,
    sevenDayTokens: 500000,
    todayTokens: 300000,
    lastHourTokens: 120000,
    peakHourlyTokens: 150000,
    points: [
      { hour: "2026-06-04T00:00:00.000Z", tokens: 180000 },
      { hour: "2026-06-04T01:00:00.000Z", tokens: 120000 },
    ],
  };
}

function diffEvent(sessionId: string): SessionTimelineEntry {
  return {
    message: {
      type: "session-output",
      sessionId,
      timestamp: "2026-06-04T01:01:00.000Z",
      payload: {
        sessionId,
        stream: "event",
        eventType: "turn/diff/updated",
        jsonPayload: {
          diff: [
            "diff --git a/src/a.ts b/src/a.ts",
            "--- a/src/a.ts",
            "+++ b/src/a.ts",
            "@@",
            "+export const value = 1;",
          ].join("\n"),
        },
      },
    },
  };
}

const modelCatalog: RuntimeModelCatalog = {
  providers: [
    {
      provider: "codex",
      providerConfigId: "openclaw-id",
      providerType: "openai-compatible",
      label: "Codex",
      enabled: true,
      defaultModel: "gpt-5.1",
      defaultModelSource: "catalog-first",
      capabilities: providerCapabilitiesForType("openai-compatible"),
      models: [
        {
          id: "gpt-5.1",
          label: "gpt-5.1",
          source: "config",
          supportedReasoningEfforts: ["low", "medium", "high", "xhigh"],
          supportedServiceTiers: ["fast"],
        },
        { id: "gpt-5", label: "gpt-5", source: "history" },
      ],
    },
  ],
};

function buildSummaryForSessions(
  sessions: RemoteSession[],
  options: { includeSessionRows?: boolean } = {},
) {
  return buildConsoleSummary(makeSummaryInput(sessions, options));
}

function makeSummaryInput(sessions: RemoteSession[], options: { includeSessionRows?: boolean } = {}) {
  return {
    config: baseConfig,
    now: new Date("2026-06-04T01:30:00.000Z"),
    sessions,
    listApprovals: () => [],
    listInputRequests: () => [],
    approvalRules: [],
    usageLedgerSummary: usageSummary(),
    usageLedgerSnapshot: usageSnapshot(
      Object.fromEntries(
        sessions.map((item, index) => [item.id, (index + 1) * 1_000]),
      ),
    ),
    modelCatalog,
    providerDiagnostics: {
      codex: { enabled: true, command: "codex", appServerPort: 8899 },
      claudeCode: { enabled: false },
    },
    updateSourceUrl: "http://127.0.0.1:8787/rcodex/version.json",
    gatewayUpdate: null,
    appCompatibility: null,
    ...options,
  };
}

test("精简总览不读取规则和时间分段，保留工作区、模型和诊断", () => {
  const input = makeSummaryInput([session({ id: "s", title: "修复", workspacePath: "/data/a", status: "running" })]);
  const { gateway, workspaces, models, diagnostics } = buildConsoleSummary(input);
  const view = buildConsoleSummary({
    ...input,
    get usageLedgerSummary(): never { throw Error("不应汇总小时用量"); },
    get approvalRules(): never { throw Error("不应读取授权清单"); },
  }, true);
  assert.deepEqual(view, { gateway, workspaces, models, diagnostics, approvals: { pendingCount: 0 } });
});

test("classifyPromptType 按规则识别核心 prompt 类型", () => {
  assert.equal(classifyPromptType("修复首页按钮样式 bug"), "ui");
  assert.equal(classifyPromptType("打包发布 docker 镜像"), "release");
  assert.equal(classifyPromptType("看看 Gateway 部署问题"), "ops");
  assert.equal(classifyPromptType("补 README 文档"), "docs");
});

test("buildConsoleSummary 可省略会话行并保留工作区最近会话引用", () => {
  const sessions = [
    session({
      id: "older-session",
      title: "较早会话",
      workspacePath: "/data/project-a",
      status: "completed",
      lastUpdatedAt: "2026-06-04T00:30:00.000Z",
      canResume: false,
    }),
    session({
      id: "latest-session",
      title: "最近会话",
      workspacePath: "/data/project-a",
      status: "completed",
      lastUpdatedAt: "2026-06-04T01:20:00.000Z",
      canResume: true,
      resumeStatus: "resumable",
    }),
  ];
  const defaultSummary = buildSummaryForSessions(sessions);
  const compactSummary = buildSummaryForSessions(sessions, {
    includeSessionRows: false,
  });

  assert.equal(Array.isArray(defaultSummary.sessions), true);
  assert.equal("sessions" in compactSummary, false);
  assert.deepEqual(compactSummary.counts, defaultSummary.counts);
  assert.deepEqual(compactSummary.usageRankings, defaultSummary.usageRankings);
  assert.deepEqual(compactSummary.approvals, defaultSummary.approvals);
  assert.equal(compactSummary.workspaces[0]?.latestSessionId, "latest-session");
  assert.equal(compactSummary.workspaces[0]?.latestSessionTitle, "最近会话");
  assert.equal(compactSummary.workspaces[0]?.latestSessionCanResume, true);
});

test("Gateway Console HTTP 与 WebSocket 汇总使用紧凑会话载荷", () => {
  const dashboardSource = readFileSync(
    new URL("./bootstrap/gateway-console-dashboard.ts", import.meta.url),
    "utf8",
  );
  const routesSource = readFileSync(
    new URL("./routes/console-api-routes.ts", import.meta.url),
    "utf8",
  );
  const snapshotBlock = dashboardSource.match(
    /async function buildConsoleDashboardSnapshot\([\s\S]*?(?=\n  return \{)/,
  )?.[0] ?? "";
  const summaryRouteStart = routesSource.indexOf(
    'if (method === "GET" && pathname === "/console-api/summary")',
  );
  const summaryRouteBlock = summaryRouteStart >= 0
    ? routesSource.slice(summaryRouteStart, summaryRouteStart + 4_500)
    : "";

  assert.match(snapshotBlock, /getConsoleSummary\(origin, sessions, request\.compact === true\)/);
  assert.match(snapshotBlock, /request\.includeSessions[\s\S]*sessions/);
  assert.match(summaryRouteBlock, /getConsoleSummary[\s\S]*?searchParams\.get\("view"\) === "console"/);
  assert.match(dashboardSource, /async function getConsoleSummary[\s\S]*?includeSessionRows:\s*false/);
});

test("buildConsoleSummary 聚合任务、用量、工作区、授权和配置风险", () => {
  const sessions = [
    session({
      id: "s1",
      title: "新增 Gateway Web 管理台",
      latestPrompt: "新增 Gateway Web 管理台",
      workspacePath: "/data/remote_vibecoding_app",
      status: "running",
      modelLabel: "gpt-5.1",
    }),
    session({
      id: "s2",
      title: "修复构建失败",
      workspacePath: "/data/remote_vibecoding_app",
      status: "failed",
      canResume: true,
      resumeStatus: "resumable",
      modelLabel: "gpt-5",
    }),
  ];

  const summary = buildConsoleSummary({
    config: baseConfig,
    now: new Date("2026-06-04T01:30:00.000Z"),
    sessions,
    listApprovals: (sessionId) => sessionId === "s1"
      ? [{
          id: "approval-1",
          sessionId,
          status: "pending",
          summary: "运行清理命令",
          reason: "",
          source: "event",
          requestMethod: "exec",
          command: "sudo rm -rf /tmp/rcodex-test",
          createdAt: "2026-06-04T01:02:00.000Z",
        }]
      : [],
    listInputRequests: () => [],
    approvalRules: [{
      id: "rule-1",
      workspacePath: "/data/remote_vibecoding_app",
      requestMethod: "exec",
      commandPreview: "sudo rm -rf /tmp/rcodex-test",
      createdAt: "2026-06-04T01:03:00.000Z",
    }],
    usageLedgerSummary: usageSummary(),
    usageLedgerSnapshot: usageSnapshot(
      { s1: 300000, s2: 120000 },
      {
        "2026-05-22T01:00:00.000Z": 10000,
        "2026-05-29T01:00:00.000Z": 20000,
        "2026-06-04T00:00:00.000Z": 180000,
        "2026-06-04T01:00:00.000Z": 120000,
      },
    ),
    modelCatalog,
    providerDiagnostics: {
      codex: { enabled: true, command: "codex", appServerPort: 8899 },
      claudeCode: { enabled: true, available: false, command: "claude", error: "not found" },
    },
    updateSourceUrl: "http://127.0.0.1:8787/rcodex/version.json",
    gatewayUpdate: null,
    appCompatibility: null,
  });

  assert.equal(summary.counts.running, 1);
  assert.equal(summary.counts.failed, 1);
  assert.equal(summary.counts.waitingApproval, 1);
  assert.equal(summary.sessions?.[0]?.healthLabels.includes("待处理"), true);
  assert.equal(summary.sessions?.[0]?.changedFilesCount, 0);
  assert.equal(summary.sessions?.[0]?.healthLabels.includes("缺少验证"), false);
  assert.equal(summary.sessions?.[1]?.healthLabels.includes("失败"), true);
  assert.equal(summary.workspaces[0]?.label, "remote_vibecoding_app");
  assert.equal(summary.workspaces[0]?.tokenTotal, 420000);
  assert.equal(summary.approvals.riskCount, 2);
  assert.equal(summary.diagnostics.find((item) => item.id === "auth-defaults")?.tone, "risk");
  assert.equal(summary.diagnostics.find((item) => item.id === "claude-code")?.tone, "risk");
  assert.equal(summary.usageRankings.models[0]?.label, "gpt-5.1");
  assert.equal(summary.models.providers[0]?.providerConfigId, "openclaw-id");
  assert.equal(summary.models.providers[0]?.providerType, "openai-compatible");
  assert.equal(summary.models.providers[0]?.enabled, true);
  assert.equal(summary.models.providers[0]?.defaultModel, "gpt-5.1");
  // Console 依赖摘要里的 Provider 能力决定能否切换模型、推理强度和快速模式。
  assert.deepEqual(
    summary.models.providers[0]?.capabilities,
    providerCapabilitiesForType("openai-compatible"),
  );
  assert.notEqual(
    summary.models.providers[0]?.capabilities,
    modelCatalog.providers[0]?.capabilities,
  );
  assert.equal(
    summary.models.providers[0]?.defaultModelSource,
    "catalog-first",
  );
  assert.deepEqual(
    summary.models.providers[0]?.models.find(
      (model) => model.id === "gpt-5.1",
    )?.supportedReasoningEfforts,
    ["low", "medium", "high", "xhigh"],
  );
  assert.deepEqual(
    summary.models.providers[0]?.models.find(
      (model) => model.id === "gpt-5.1",
    )?.supportedServiceTiers,
    ["fast"],
  );
  assert.equal(
    summary.models.providers[0]?.models.find(
      (model) => model.id === "gpt-5.1",
    )?.sessionCount,
    1,
  );
  assert.equal(
    summary.models.providers[0]?.models.find(
      (model) => model.id === "gpt-5.1",
    )?.tokenTotal,
    300000,
  );
  assert.equal(summary.usagePeriods.today.totalTokens, 300000);
  assert.equal(summary.usagePeriods["7d"].totalTokens, 320000);
  assert.equal(summary.usagePeriods["14d"].totalTokens, 330000);
  assert.equal(summary.usagePeriods["30d"].totalTokens, 330000);
  assert.equal(summary.usagePeriods.all.totalTokens, 330000);
  assert.equal(summary.usagePeriods["14d"].peakTokens, 300000);
});

test("buildConsoleSummary 防御性去重待处理授权和自动规则", () => {
  const summary = buildConsoleSummary({
    config: baseConfig,
    now: new Date("2026-06-04T01:30:00.000Z"),
    sessions: [
      session({
        id: "s1",
        title: "验证授权去重",
        workspacePath: "/data/remote_vibecoding_app",
        status: "waiting-approval",
      }),
    ],
    listApprovals: () => [
      {
        id: "approval-old",
        sessionId: "s1",
        threadId: "thread-1",
        turnId: "turn-1",
        itemId: "item-1",
        backendRequestId: 17,
        status: "pending",
        summary: "需要授权",
        reason: "",
        source: "event",
        requestMethod: "item/commandExecution/requestApproval",
        createdAt: "2026-06-04T01:01:00.000Z",
      },
      {
        id: "approval-new",
        sessionId: "s1",
        threadId: "thread-1",
        turnId: "turn-1",
        itemId: "item-1",
        backendRequestId: 17,
        status: "pending",
        summary: "执行高风险清理命令",
        reason: "需要访问临时目录",
        source: "event",
        requestMethod: "item/commandExecution/requestApproval",
        command: "sudo rm -rf /tmp/rcodex-test",
        createdAt: "2026-06-04T01:02:00.000Z",
      },
    ],
    listInputRequests: () => [],
    approvalRules: [
      {
        id: "rule-old",
        workspacePath: "/data/remote_vibecoding_app/../remote_vibecoding_app",
        requestMethod: "item/commandExecution/requestApproval",
        createdAt: "2026-06-04T01:00:00.000Z",
      },
      {
        id: "rule-new",
        workspacePath: "/data/remote_vibecoding_app",
        requestMethod: "item/commandExecution/requestApproval",
        commandPreview: "sudo rm -rf /tmp/rcodex-test",
        createdAt: "2026-06-04T01:03:00.000Z",
      },
    ],
    usageLedgerSummary: usageSummary(),
    usageLedgerSnapshot: usageSnapshot({ s1: 0 }),
    modelCatalog,
    providerDiagnostics: {
      codex: { enabled: true, command: "codex", appServerPort: 8899 },
      claudeCode: { enabled: false },
    },
    updateSourceUrl: "http://127.0.0.1:8787/rcodex/version.json",
    gatewayUpdate: null,
    appCompatibility: null,
  });

  assert.equal(summary.counts.waitingApproval, 1);
  assert.equal(summary.approvals.pending.length, 1);
  assert.equal(summary.approvals.pending[0]?.id, "approval-new");
  assert.equal(summary.approvals.rules.length, 1);
  assert.equal(summary.approvals.rules[0]?.id, "rule-new");
  assert.equal(summary.approvals.riskCount, 2);
});

test("buildConsoleSummary 排除内部托管会话且 counts.hidden 仅统计用户手动归档", () => {
  const summary = buildConsoleSummary({
    config: baseConfig,
    sessions: [
      session({ id: "user-visible", title: "正常会话", workspacePath: "/data/remote_vibecoding_app" }),
      session({ id: "user-archived", title: "手动归档", workspacePath: "/data/remote_vibecoding_app", hiddenAt: "2026-06-04T01:00:00.000Z" }),
      session({ id: "bot-session", title: "[群协作] 设计群 · 架构师", workspacePath: "/data/remote_vibecoding_app", internalOrigin: "botgroup" }),
      session({ id: "legacy-patrol", title: "[主动巡检] 值班", workspacePath: "/data/remote_vibecoding_app", hiddenAt: "2026-06-04T01:00:00.000Z" }),
    ],
    listApprovals: () => [],
    listInputRequests: () => [],
    approvalRules: [],
    usageLedgerSummary: usageSummary(),
    usageLedgerSnapshot: usageSnapshot({ "user-visible": 100 }),
    modelCatalog,
    providerDiagnostics: {
      codex: { enabled: true, command: "codex", appServerPort: 8899 },
      claudeCode: { enabled: false },
    },
    updateSourceUrl: "http://127.0.0.1:8787/rcodex/version.json",
    gatewayUpdate: null,
    appCompatibility: null,
  });

  assert.equal(summary.counts.sessions, 2);
  assert.equal(summary.counts.visibleSessions, 1);
  assert.equal(summary.counts.hidden, 1);
  assert.deepEqual(
    ("sessions" in summary ? summary.sessions : undefined)?.map((row) => row.id),
    ["user-visible"],
  );
});
