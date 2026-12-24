import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { MemoryBridgeService } from "./memory-bridge/memory-bridge-service.js";
import { clusterDreamCandidates } from "./memory-bridge/memory-dream-consolidator.js";
import { formatShanghaiDayKey, MemoryDreamStore } from "./memory-bridge/memory-dream-store.js";
import { handleMemoryGovernanceRoute } from "./memory-bridge/memory-governance-route.js";
import { MemoryGovernanceService } from "./memory-bridge/memory-governance-service.js";
import type { MemoryEntryIndexRecord } from "./memory-bridge/memory-governance-types.js";
import type { StoredProviderConfig } from "./provider-config.js";
import type { LightweightLlmUsageRecord } from "./usage-ledger.js";

function makeFakeProvider(overrides: Partial<StoredProviderConfig> = {}): StoredProviderConfig {
  return {
    id: "dream-flash",
    name: "Dream Flash",
    type: "openai-compatible",
    enabled: true,
    baseUrl: "https://mock-dream-llm.local/v1",
    apiKey: "mock-key",
    models: ["deepseek-v4-1-flash", "gpt-4.1-mini"],
    defaultModel: "deepseek-v4-1-flash",
    createdAt: "2026-12-07T00:00:00.000Z",
    updatedAt: "2026-12-07T00:00:00.000Z",
    ...overrides,
  } as StoredProviderConfig;
}

async function routeCall(
  gov: MemoryGovernanceService,
  bridge: MemoryBridgeService,
  input: {
    method: string;
    url: string;
    body?: unknown;
    authorized?: boolean;
  },
) {
  const parsed = new URL(input.url, "http://127.0.0.1:8787");
  return await handleMemoryGovernanceRoute(
    {
      method: input.method,
      pathname: parsed.pathname,
      searchParams: parsed.searchParams,
      authorized: input.authorized ?? true,
      readBody: async () => input.body ?? {},
    },
    gov,
    bridge,
  );
}

test("MemoryDreamStore: 0600 原子写、180次/90天容量裁剪与 Asia/Shanghai 日桶预聚合", async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-dream-store-"));
  try {
    const store = new MemoryDreamStore(dataDir);
    await store.ensureLoaded();

    const defaultConfig = await store.getConfig();
    assert.equal(defaultConfig.model, "", "默认模型必须为空字符串以跟随系统 resolveDistillModelTarget");
    assert.equal(defaultConfig.grayZoneMin, 0.3, "默认 grayZoneMin 应放宽至 0.30");
    assert.equal(defaultConfig.maxClustersPerRun, 12, "默认 maxClustersPerRun 应提升至 12");

    const updatedConfig = await store.updateConfig({
      autoEnabled: true,
      scheduleTime: "04:30",
      grayZoneMin: 0.25,
      autoMergeMin: 0.86,
      maxClustersPerRun: 32,
      model: "deepseek-v4-1-flash",
      retentionDays: 30,
      scopes: ["project", "group"],
    });
    assert.equal(updatedConfig.scheduleTime, "04:30");
    assert.equal(updatedConfig.scheduleHour, 4);
    assert.equal(updatedConfig.grayZoneMin, 0.25);
    assert.equal(updatedConfig.maxClustersPerRun, 32);
    assert.equal(updatedConfig.model, "deepseek-v4-1-flash");

    // 验证显式切回 "" 与 "auto" 均合法保存且不回退硬编码模型名
    const autoConfig = await store.updateConfig({ model: "auto" });
    assert.equal(autoConfig.model, "auto");
    const emptyConfig = await store.updateConfig({ model: "" });
    assert.equal(emptyConfig.model, "");

    // 验证越界参数（grayZoneMin<0.25、maxClustersPerRun>32、间隔<0.05、非字符串model）拒绝 400
    await assert.rejects(
      () => store.updateConfig({ grayZoneMin: 0.2 }),
      (err: unknown) => (err as { statusCode?: number }).statusCode === 400,
    );
    await assert.rejects(
      () => store.updateConfig({ maxClustersPerRun: 33 }),
      (err: unknown) => (err as { statusCode?: number }).statusCode === 400,
    );
    await assert.rejects(
      () => store.updateConfig({ grayZoneMin: 0.85, autoMergeMin: 0.86 }),
      (err: unknown) => (err as { statusCode?: number }).statusCode === 400,
    );
    await assert.rejects(
      () => store.updateConfig({ model: 123 as unknown as string }),
      (err: unknown) => (err as { statusCode?: number }).statusCode === 400,
    );

    const nowMs = Date.parse("2026-12-07T16:30:00.000Z"); // 2026-12-08 00:30+08:00 (Asia/Shanghai 次日)
    assert.equal(formatShanghaiDayKey(nowMs), "2026-12-08");

    // 写入 185 条记录 + 1 条 95 天前的过期记录，校验 180 次 / 90 天双上限
    await store.recordRun(
      {
        runId: "dream_expired_old",
        trigger: "manual",
        status: "completed",
        startedAt: new Date(nowMs - 95 * 24 * 60 * 60 * 1_000).toISOString(),
        finishedAt: new Date(nowMs - 95 * 24 * 60 * 60 * 1_000 + 500).toISOString(),
        durationMs: 500,
        scannedCount: 10,
        mergedClusters: 1,
        archivedSources: 2,
        estimatedTokensSaved: 100,
        tokensUsed: 50,
        avgSimilarity: 0.9,
        merges: [],
      },
      [{ similarity: 0.9, merged: true }],
    );

    for (let i = 0; i < 185; i += 1) {
      const ts = new Date(nowMs - (185 - i) * 60_000).toISOString();
      await store.recordRun(
        {
          runId: `dream_run_${i}`,
          trigger: i === 184 ? "scheduled" : "manual",
          status: "completed",
          startedAt: ts,
          finishedAt: ts,
          durationMs: 250,
          scannedCount: 5,
          mergedClusters: 1,
          archivedSources: 2,
          estimatedTokensSaved: 120,
          tokensUsed: 40,
          avgSimilarity: 0.82,
          merges: [],
        },
        [{ similarity: 0.82, merged: true }],
      );
    }

    const listRes = await store.listRuns(50, 0);
    assert.equal(listRes.total, 180, "dream-runs.jsonl 必须严格裁剪保留最近 180 次");
    assert.equal(listRes.items[0]!.runId, "dream_run_184");
    assert.equal(await store.getRun("dream_expired_old"), undefined);

    const overview = await store.getOverviewSnapshot(14, nowMs);
    assert.equal(overview.kpi.totalRuns, 186);
    assert.equal(overview.dailyTrend.length, 14);
    assert.equal(overview.dailyTrend[13]!.date, "2026-12-08");
    assert.ok(overview.dailyTrend[13]!.runs > 0);
    assert.equal(overview.similarityHistogram[2]!.count, 185);
    assert.equal(overview.similarityHistogram[3]!.count, 1);

    for (const file of [store.configFilePath, store.runsFilePath, store.dailyStatsFilePath]) {
      const st = await fs.stat(file);
      assert.equal(st.mode & 0o777, 0o600, `文件 ${path.basename(file)} 权限必须为 0600`);
    }

    // 重启后重新加载一致性
    const reloaded = new MemoryDreamStore(dataDir);
    const reloadedCfg = await reloaded.getConfig();
    assert.equal(reloadedCfg.scheduleTime, "04:30");
    assert.equal(reloadedCfg.model, "");
    assert.equal((await reloaded.listRuns(10, 0)).total, 180);
  } finally {
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});

test("clusterDreamCandidates: 零 LLM 倒排粗聚类严格隔离作用域/类型并豁免置顶与宪法规则", () => {
  const mkEntry = (partial: Partial<MemoryEntryIndexRecord> & { id: string; title: string; abstract: string }): MemoryEntryIndexRecord => ({
    uri: `viking://resources/projects/p1/decisions/${partial.id}.md`,
    version: 1,
    scope: "project",
    projectId: "p1",
    kind: "decision",
    tier: "L2_EXPERIENCE",
    status: "active",
    pinned: false,
    relatedPaths: ["services/gateway/src/botgroup/botgroup-service.ts"],
    hitCount: 0,
    readCount: 0,
    createdAt: "2026-12-07T01:00:00.000Z",
    updatedAt: "2026-12-07T02:00:00.000Z",
    ...partial,
  });

  const entries: MemoryEntryIndexRecord[] = [
    mkEntry({
      id: "d1",
      title: "协作群工作树采用隔离目录写入非研发产物",
      abstract: "代码仓协作群保留隔离工作树为 cwd 并为非研发输出配置独立 deliverablesDir 目录",
    }),
    mkEntry({
      id: "d2",
      title: "协作群工作树隔离与独立 deliverablesDir 产物目录方案",
      abstract: "代码仓协作群保留隔离工作树为 cwd 并统一将非研发产物写入独立 deliverablesDir 目录",
    }),
    mkEntry({
      id: "d3_pinned",
      pinned: true,
      title: "协作群工作树隔离目录保护规则（置顶）",
      abstract: "代码仓协作群保留隔离工作树为 cwd 并为非研发输出配置独立 deliverablesDir 目录",
    }),
    mkEntry({
      id: "d4_constitution",
      tier: "L3_CONSTITUTION",
      kind: "rule",
      title: "协作群工作树隔离宪法规则",
      abstract: "代码仓协作群保留隔离工作树为 cwd 并为非研发输出配置独立 deliverablesDir 目录",
    }),
    mkEntry({
      id: "d5_other_project",
      projectId: "p2",
      title: "协作群工作树采用隔离目录写入非研发产物",
      abstract: "代码仓协作群保留隔离工作树为 cwd 并为非研发输出配置独立 deliverablesDir 目录",
    }),
  ];

  const clusters = clusterDreamCandidates({
    entries,
    grayZoneMin: 0.45,
    maxClusters: 8,
  });

  assert.equal(clusters.length, 1);
  const clusteredIds = clusters[0]!.entries.map((e) => e.id).sort();
  assert.deepEqual(clusteredIds, ["d1", "d2"]);
});

test("写时防重（直并>=0.85零LLM + 灰区skip/merge_into/insert_new三态 + 置顶保护）与用量记账", async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-dream-write-"));
  const provider = makeFakeProvider();
  const usageRecords: LightweightLlmUsageRecord[] = [];
  let llmCalls = 0;
  let nextDecision: "skip" | "merge_into" | "insert_new" | "timeout" = "skip";

  const fetchImpl: typeof fetch = async () => {
    llmCalls += 1;
    if (nextDecision === "timeout") {
      throw new Error("timeout_aborted");
    }
    const payload =
      nextDecision === "skip"
        ? { decision: "skip", reason: "已有规则已完整覆盖该细节" }
        : nextDecision === "merge_into"
          ? {
              decision: "merge_into",
              mergedTitle: "Gateway SSE 心跳与重连防假死双护栏",
              mergedContent: "Gateway SSE 流每 15s 发送保活心跳，并在浏览器切回前台时立即校验连接序列避免假转圈。",
              reason: "补充了切回前台重连机制",
            }
          : { decision: "insert_new", reason: "陈述了不同的超时阈值规则" };
    return new Response(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify(payload) } }],
        usage: { prompt_tokens: 120, completion_tokens: 45, total_tokens: 165 },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };

  const bridge = new MemoryBridgeService({
    dataDir,
    openViking: { enabled: false, requestTimeoutMs: 1_500, circuitFailureThreshold: 3, circuitCooldownMs: 30_000 },
    providers: { list: () => [provider], get: (id) => (id === provider.id ? provider : undefined) },
    fetchImpl,
    autoGovernOnStartup: false,
    onDistillUsage: (rec) => usageRecords.push(rec),
  });

  try {
    await bridge.initialize();
    const ctx = { projectId: "proj-sse", groupId: "grp-1" };

    // 写入一条基准记忆
    const seed = await bridge.proposeInternal(
      ctx,
      {
        kind: "decision",
        title: "Gateway SSE 心跳保活机制",
        content: "Gateway SSE 流每 15s 发送保活心跳，避免反向代理空闲超时断连。",
        relatedPaths: ["services/gateway/src/routes/sse-route.ts"],
      },
      { explicitScope: "project", skipFingerprint: true },
    );
    assert.equal(seed.outcome, "written");
    assert.equal(llmCalls, 0);

    // 1. 高相似 (>=0.85) 确定性直并：零 LLM 调用，原地 version 升为 2
    const directMerge = await bridge.proposeInternal(
      ctx,
      {
        kind: "decision",
        title: "Gateway SSE 心跳保活机制",
        content: "Gateway SSE 流每 15s 发送保活心跳，避免反向代理空闲超时断连并同步更新索引。",
        relatedPaths: ["services/gateway/src/routes/sse-route.ts", "services/gateway/src/index.ts"],
      },
      { explicitScope: "project", skipFingerprint: true },
    );
    assert.equal(directMerge.outcome, "merged");
    assert.equal(directMerge.entry?.version, 2);
    assert.equal(llmCalls, 0, "高相似直并绝不能耗费轻量模型调用");

    // 2. 灰区 skip（共享核心路径，LLM 判定 skip）
    nextDecision = "skip";
    const graySkip = await bridge.proposeInternal(
      ctx,
      {
        kind: "decision",
        title: "SSE 保活说明补充",
        content: "反向代理超过 30 秒空闲可能断开 SSE 长连接，因此需要 15s 心跳。",
        relatedPaths: ["services/gateway/src/routes/sse-route.ts"],
      },
      { explicitScope: "project", skipFingerprint: true },
    );
    assert.equal(graySkip.outcome, "suppressed");
    assert.equal(llmCalls, 1);

    // 3. 灰区 merge_into（LLM 返回融合标题与正文）
    nextDecision = "merge_into";
    const grayMerge = await bridge.proposeInternal(
      ctx,
      {
        kind: "decision",
        title: "Gateway SSE 心跳保活与前台切回校验",
        content: "Gateway SSE 流保持心跳并在浏览器切回前台时立即校验连接序号避免超时假死。",
        relatedPaths: ["services/gateway/src/routes/sse-route.ts"],
      },
      { explicitScope: "project", skipFingerprint: true },
    );
    assert.equal(grayMerge.outcome, "merged");
    assert.equal(grayMerge.entry?.title, "Gateway SSE 心跳与重连防假死双护栏");
    assert.equal(grayMerge.entry?.version, 3);
    assert.equal(llmCalls, 2);

    // 4. 灰区 insert_new（LLM 判定独立保留）
    nextDecision = "insert_new";
    const grayInsert = await bridge.proposeInternal(
      ctx,
      {
        kind: "decision",
        title: "Gateway SSE 心跳保活降级 3 次切短轮询",
        content: "Gateway SSE 流每 15s 保活并在浏览器切回前台失败三次后回落 5 秒短轮询避免假转圈。",
        relatedPaths: ["services/gateway/src/routes/sse-route.ts"],
      },
      { explicitScope: "project", skipFingerprint: true },
    );
    assert.equal(grayInsert.outcome, "written");
    assert.equal(llmCalls, 3);

    // 5. LLM 异常降级：保守 insert_new 不丢数据
    nextDecision = "timeout";
    const grayTimeout = await bridge.proposeInternal(
      ctx,
      {
        kind: "decision",
        title: "Gateway SSE 心跳保活重连退避上限 12 秒",
        content: "Gateway SSE 流每 15s 保活并在切回前台重连时限制指数退避上限不超过 12 秒。",
        relatedPaths: ["services/gateway/src/routes/sse-route.ts"],
      },
      { explicitScope: "project", skipFingerprint: true },
    );
    assert.equal(grayTimeout.outcome, "written");

    // 6. 置顶条目豁免写时吞并/改写
    const pinnedRes = await bridge.proposeInternal(
      ctx,
      {
        kind: "experience",
        title: "严格禁止改动管理员手工配置项",
        content: "所有管理员手填 provider key 与域名禁止任何自动脚本覆盖。",
      },
      { explicitScope: "project", forceCreate: true, pinned: true },
    );
    assert.equal(pinnedRes.entry?.pinned, true);
    const sameAsPinned = await bridge.proposeInternal(
      ctx,
      {
        kind: "experience",
        title: "严格禁止改动管理员手工配置项",
        content: "所有管理员手填 provider key 与域名禁止任何自动脚本覆盖。",
      },
      { explicitScope: "project", skipFingerprint: true },
    );
    assert.equal(sameAsPinned.outcome, "written", "置顶条目不参与自动吞并，必须豁免保护");

    assert.equal(usageRecords.length, 3, "3 次轻量模型调用应全部记入 usage ledger");
    const dreamOverview = await bridge.dreamConsolidator.getOverview(14);
    assert.equal(dreamOverview.kpi.totalWriteTimeDeduped, 3, "直并1 + skip1 + merge_into1 = 3");
    assert.equal(dreamOverview.runtime.todayUsedTokens, 165 * 3);
  } finally {
    bridge.dispose();
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});

test("方案1增强：无路径记忆语义分簇、selectedSourceIds 精选子集合并、resolvedModel 回显与 OpenViking syncPending 兜底", async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-dream-phase2-"));
  const provider = makeFakeProvider();
  let ovWriteShouldFail = false;
  let ovSetTagsShouldFail = true;

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.startsWith("http://127.0.0.1:19933")) {
      if (url.includes("/api/v1/content/write")) {
        if (ovWriteShouldFail) {
          return new Response("ov_write_unavailable", { status: 503 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (url.includes("/api/v1/content/set_tags")) {
        if (ovSetTagsShouldFail) {
          return new Response("ov_tags_unavailable", { status: 503 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (url.includes("/api/v1/health") || url.includes("/api/v1/fs/ls")) {
        return new Response(JSON.stringify({ status: "ok", healthy: true }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }

    const body = typeof init?.body === "string" ? JSON.parse(init.body) as { messages?: Array<{ content: string }> } : {};
    const systemPrompt = body.messages?.[0]?.content ?? "";
    const userPrompt = body.messages?.[1]?.content ?? "";

    // 1. 语义分簇调用：从无路径条目中仅挑出 3 条支付网关重试规范（跳过无关条目）
    if (systemPrompt.includes("语义分簇助手")) {
      const idMatches = [...userPrompt.matchAll(/id=(mem_[a-z0-9_]+)/g)].map((m) => m[1]!);
      const picked = idMatches.slice(0, 3);
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  groups: [{ sourceIds: picked, reason: "同属支付网关超时重试与幂等约束" }],
                }),
              },
            },
          ],
          usage: { prompt_tokens: 180, completion_tokens: 60, total_tokens: 240 },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }

    // 2. 簇合成调用：刻意返回 selectedSourceIds 只选中前 2 条（验证第 3 条保持 active 不被误归档）
    const clusterIds = [...userPrompt.matchAll(/id=(mem_[a-z0-9_]+)/g)].map((m) => m[1]!);
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                action: "merge",
                selectedSourceIds: clusterIds.slice(0, 2),
                title: "支付网关超时重试与幂等键统一规范",
                content: "支付请求超时重试上限为 3 次且必须携带固定幂等键防止重复扣款。",
                reason: "前两条描述同一幂等与重试上限约束，第三条独立保留",
              }),
            },
          },
        ],
        usage: { prompt_tokens: 160, completion_tokens: 70, total_tokens: 230 },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };

  const bridge = new MemoryBridgeService({
    dataDir,
    openViking: {
      enabled: false,
      baseUrl: "http://127.0.0.1:19933",
      requestTimeoutMs: 1_500,
      circuitFailureThreshold: 10,
      circuitCooldownMs: 30_000,
    },
    providers: { list: () => [provider], get: (id) => (id === provider.id ? provider : undefined) },
    getDistillSettings: async () => ({
      autoRouteProviderConfigId: provider.id,
      autoRouteModel: "deepseek-v4-1-flash",
    }),
    fetchImpl,
    autoGovernOnStartup: false,
  });
  const gov = new MemoryGovernanceService({ bridge });

  try {
    await bridge.initialize();
    const ctx = { projectId: "proj-pay" };

    // 校验 overview 自动回显群策略解析模型名
    const ovRes = await routeCall(gov, bridge, { method: "GET", url: "/memory/v2/dream/overview?days=14" });
    assert.equal(ovRes?.statusCode, 200);
    const ov = ovRes?.body as { runtime: { resolvedModel?: string }; config: { grayZoneMin: number; maxClustersPerRun: number } };
    assert.equal(ov.runtime.resolvedModel, "deepseek-v4-1-flash");
    assert.equal(ov.config.grayZoneMin, 0.3);
    assert.equal(ov.config.maxClustersPerRun, 12);

    // 写入 4 条 completely 无 relatedPaths 且措辞差异较大的活跃记忆（3 条语义组 + 1 条完全无关）
    const p1 = await bridge.proposeInternal(
      ctx,
      { kind: "decision", title: "渠道回调失败退避重试", content: "调用上游支付网关异常后最多重放三次。" },
      { explicitScope: "project", forceCreate: true, skipFingerprint: true },
    );
    const p2 = await bridge.proposeInternal(
      ctx,
      { kind: "decision", title: "订单扣款幂等键透传", content: "发起扣款交易请求前生成唯一防重 Token。" },
      { explicitScope: "project", forceCreate: true, skipFingerprint: true },
    );
    const p3 = await bridge.proposeInternal(
      ctx,
      { kind: "decision", title: "对账单拉取时间窗口", content: "每日凌晨下载昨日账务明细校验平账。" },
      { explicitScope: "project", forceCreate: true, skipFingerprint: true },
    );
    const p4 = await bridge.proposeInternal(
      ctx,
      { kind: "decision", title: "后台导出按钮置灰保护", content: "导出账单任务执行期间禁止重复点击按钮。" },
      { explicitScope: "project", forceCreate: true, skipFingerprint: true },
    );

    const runRes = await routeCall(gov, bridge, {
      method: "POST",
      url: "/memory/v2/dream/run",
      body: { dryRun: false, scope: "project" },
    });
    assert.equal(runRes?.statusCode, 200);
    const run = (runRes?.body as {
      run: {
        runId: string;
        mergedClusters: number;
        archivedSources: number;
        merges: Array<{
          mergeId: string;
          syncPending?: boolean;
          sourceEntries: Array<{ id: string; syncPending?: boolean }>;
          targetEntry: { id: string };
        }>;
      };
    }).run;
    assert.equal(run.mergedClusters, 1);
    assert.equal(run.archivedSources, 2, "selectedSourceIds 仅入选 2 条，未入选条不得被软归档");

    const merge = run.merges[0]!;
    const mergedSourceIds = merge.sourceEntries.map((s) => s.id);
    assert.equal(mergedSourceIds.length, 2);

    // 未入选的 p3/p4（或同批次里第 3 条 + p4）必须保持 active
    const allSrcIds = [p1.entry!.id, p2.entry!.id, p3.entry!.id, p4.entry!.id];
    for (const id of allSrcIds) {
      const rec = await bridge.governanceStore.getEntryById(id);
      if (mergedSourceIds.includes(id)) {
        assert.equal(rec?.status, "superseded");
        assert.equal(rec?.syncPending, true, "setTags 失败时 superseded 条目必须标 syncPending=true 以便后续补偿");
      } else {
        assert.equal(rec?.status, "active", `未入选 ${id} 必须保持 active`);
      }
    }
    assert.equal(merge.syncPending, true);

    // 校验 getRun(runId) 也反映实时 syncPending
    const runDetailRes = await routeCall(gov, bridge, { method: "GET", url: `/memory/v2/dream/runs/${run.runId}` });
    assert.equal(runDetailRes?.statusCode, 200);
    assert.equal((runDetailRes?.body as { merges: Array<{ syncPending?: boolean }> }).merges[0]!.syncPending, true);

    // 模拟回滚时 OpenViking 写与改标签双双失败 -> 恢复源条目与归档结晶均标 syncPending=true
    ovWriteShouldFail = true;
    ovSetTagsShouldFail = true;
    const rbRes = await routeCall(gov, bridge, {
      method: "POST",
      url: `/memory/v2/dream/merges/${merge.mergeId}/rollback`,
    });
    assert.equal(rbRes?.statusCode, 200);
    assert.deepEqual(rbRes?.body, { ok: true, restoredCount: 2 });

    for (const id of mergedSourceIds) {
      const restored = await bridge.governanceStore.getEntryById(id);
      assert.equal(restored?.status, "active");
      assert.equal(restored?.syncPending, true, "回滚恢复时 writeContent 失败必须标 syncPending=true");
    }
    const retiredCrystal = await bridge.governanceStore.getEntryById(merge.targetEntry.id);
    assert.equal(retiredCrystal?.status, "forgotten");
    assert.equal(retiredCrystal?.syncPending, true, "回滚归档结晶时 setTags 失败必须标 syncPending=true");
  } finally {
    bridge.dispose();
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});

test("离线梦境萃取 REST 全链路：dryRun、真实执行、409 防重入、置顶豁免、幂等回滚与定时门槛", async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-dream-e2e-"));
  const provider = makeFakeProvider();
  let llmDelayMs = 0;

  const fetchImpl: typeof fetch = async () => {
    if (llmDelayMs > 0) {
      await new Promise((r) => setTimeout(r, llmDelayMs));
    }
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                action: "merge",
                title: "Android 发版构建号与宿主签名铁律",
                content: "Android 调试与正式发版均必须使用不超过 2147483647 的递增 9 位时间戳构建号，并在隔离环境透传宿主机真实 HOME 保持签名指纹一致，产物同步 HTTP 静态目录校验 200 OK。",
                reason: "3 条碎片均围绕 Android APK 打包构建号与签名一致性约束",
              }),
            },
          },
        ],
        usage: { prompt_tokens: 200, completion_tokens: 80, total_tokens: 280 },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };

  let busy = false;
  const bridge = new MemoryBridgeService({
    dataDir,
    openViking: { enabled: false, requestTimeoutMs: 1_500, circuitFailureThreshold: 3, circuitCooldownMs: 30_000 },
    providers: { list: () => [provider], get: (id) => (id === provider.id ? provider : undefined) },
    fetchImpl,
    autoGovernOnStartup: false,
  });
  const gov = new MemoryGovernanceService({ bridge });

  try {
    await bridge.initialize();
    const ctx = { projectId: "proj-android" };

    // 构造 3 条中度相似（灰区）碎片 + 1 条置顶免疫条目
    const s1 = await bridge.proposeInternal(
      ctx,
      {
        kind: "decision",
        title: "Android APK 时间戳构建号上限限制",
        content: "Android 构建传 build-number 必须使用递增 9 位 YMMDDHHmm 时间戳且严格不超过 2147483647。",
        relatedPaths: ["scripts/build_android_apk.sh"],
      },
      { explicitScope: "project", forceCreate: true, skipFingerprint: true },
    );
    const s2 = await bridge.proposeInternal(
      ctx,
      {
        kind: "decision",
        title: "隔离环境编 APK 必须透传宿主机 HOME",
        content: "在协作群隔离 HOME 环境执行 scripts/build_android_apk.sh 时必须透传真实宿主机 HOME 保证签名证书一致。",
        relatedPaths: ["scripts/build_android_apk.sh"],
      },
      { explicitScope: "project", forceCreate: true, skipFingerprint: true },
    );
    const s3 = await bridge.proposeInternal(
      ctx,
      {
        kind: "decision",
        title: "APK 调试包交付前验证局域网 HTTP 200",
        content: "面向管理员交付调试 APK 时同步静态可下载目录并验证 scripts/build_android_apk.sh 产物 HTTP 200 OK。",
        relatedPaths: ["scripts/build_android_apk.sh"],
      },
      { explicitScope: "project", forceCreate: true, skipFingerprint: true },
    );
    const pinnedGuard = await bridge.proposeInternal(
      ctx,
      {
        kind: "decision",
        title: "Android APK 签名置顶铁律不可合并",
        content: "在协作群隔离 HOME 环境执行 scripts/build_android_apk.sh 必须保持相同签名。",
        relatedPaths: ["scripts/build_android_apk.sh"],
      },
      { explicitScope: "project", forceCreate: true, skipFingerprint: true, pinned: true },
    );

    // 1. 未鉴权返回 401
    const unauth = await routeCall(gov, bridge, { method: "GET", url: "/memory/v2/dream/overview", authorized: false });
    assert.equal(unauth?.statusCode, 401);

    // 2. PATCH /config 更新策略（开启 idleOnly=false 与较低阈值方便触发）
    const cfgPatch = await routeCall(gov, bridge, {
      method: "PATCH",
      url: "/memory/v2/dream/config",
      body: { grayZoneMin: 0.45, autoMergeMin: 0.85, minIncrementalTrigger: 2, idleOnly: true },
    });
    assert.equal(cfgPatch?.statusCode, 200);

    // 3. dryRun=true：仅预览，不修改条目也不入 dream-runs.jsonl
    const dryRes = await routeCall(gov, bridge, {
      method: "POST",
      url: "/memory/v2/dream/run",
      body: { dryRun: true, scope: "project" },
    });
    assert.equal(dryRes?.statusCode, 200);
    const dryBody = dryRes?.body as { run: { dryRun: boolean; mergedClusters: number; merges: Array<{ sourceEntries: Array<{ id: string }> }> } };
    assert.equal(dryBody.run.dryRun, true);
    assert.equal(dryBody.run.mergedClusters, 1);
    assert.equal(dryBody.run.merges[0]!.sourceEntries.some((s) => s.id === pinnedGuard.entry!.id), false, "置顶条目不得出现在预览簇中");
    assert.equal((await bridge.governanceStore.getEntryById(s1.entry!.id))?.status, "active");

    // 4. 真实入梦执行 + 并发重入返回 409 dream_already_running
    llmDelayMs = 150;
    const firstReq = routeCall(gov, bridge, {
      method: "POST",
      url: "/memory/v2/dream/run",
      body: { dryRun: false, scope: "project" },
    });
    await new Promise((r) => setTimeout(r, 30));
    const conflictReq = await routeCall(gov, bridge, {
      method: "POST",
      url: "/memory/v2/dream/run",
      body: { dryRun: false },
    });
    assert.equal(conflictReq?.statusCode, 409);
    assert.equal((conflictReq?.body as { error: string }).error, "dream_already_running");

    const doneRes = await firstReq;
    llmDelayMs = 0;
    assert.equal(doneRes?.statusCode, 200);
    const runData = (doneRes?.body as { run: { runId: string; mergedClusters: number; archivedSources: number; merges: Array<{ mergeId: string; targetEntry: { id: string } }> } }).run;
    assert.equal(runData.mergedClusters, 1);
    assert.equal(runData.archivedSources, 3);

    const crystalId = runData.merges[0]!.targetEntry.id;
    const mergeId = runData.merges[0]!.mergeId;
    assert.equal((await bridge.governanceStore.getEntryById(crystalId))?.status, "active");
    for (const srcId of [s1.entry!.id, s2.entry!.id, s3.entry!.id]) {
      const srcEntry = await bridge.governanceStore.getEntryById(srcId);
      assert.equal(srcEntry?.status, "superseded");
      assert.equal(srcEntry?.supersededById, crystalId);
    }
    assert.equal((await bridge.governanceStore.getEntryById(pinnedGuard.entry!.id))?.status, "active");

    // 5. GET overview / runs / runs/:runId 校验
    const ovRes = await routeCall(gov, bridge, { method: "GET", url: "/memory/v2/dream/overview?days=14" });
    assert.equal(ovRes?.statusCode, 200);
    const ov = ovRes?.body as { kpi: { totalRuns: number; totalMergedClusters: number; totalArchivedSources: number } };
    assert.equal(ov.kpi.totalRuns, 1);
    assert.equal(ov.kpi.totalMergedClusters, 1);
    assert.equal(ov.kpi.totalArchivedSources, 3);

    const detailRes = await routeCall(gov, bridge, { method: "GET", url: `/memory/v2/dream/runs/${runData.runId}` });
    assert.equal(detailRes?.statusCode, 200);
    assert.equal((detailRes?.body as { merges: unknown[] }).merges.length, 1);

    // 6. 单簇一键回滚 & 幂等二次回滚
    const rbRes = await routeCall(gov, bridge, { method: "POST", url: `/memory/v2/dream/merges/${mergeId}/rollback` });
    assert.equal(rbRes?.statusCode, 200);
    assert.deepEqual(rbRes?.body, { ok: true, restoredCount: 3 });

    for (const srcId of [s1.entry!.id, s2.entry!.id, s3.entry!.id]) {
      const restored = await bridge.governanceStore.getEntryById(srcId);
      assert.equal(restored?.status, "active");
      assert.equal(restored?.supersededById, undefined);
    }
    assert.equal((await bridge.governanceStore.getEntryById(crystalId))?.status, "forgotten");

    const rbIdempotent = await routeCall(gov, bridge, { method: "POST", url: `/memory/v2/dream/runs/${runData.runId}/rollback` });
    assert.equal(rbIdempotent?.statusCode, 200);
    assert.deepEqual(rbIdempotent?.body, { ok: true, restoredCount: 0 });

    const ovAfterRb = await routeCall(gov, bridge, { method: "GET", url: "/memory/v2/dream/overview?days=14" });
    assert.equal((ovAfterRb?.body as { kpi: { rollbackCount30d: number } }).kpi.rollbackCount30d, 1);

    // 7. 定时与增量触发门槛校验（利用 isSystemBusy）
    const busyStore = new MemoryDreamStore(dataDir);
    const { MemoryDreamConsolidator } = await import("./memory-bridge/memory-dream-consolidator.js");
    const schedConsolidator = new MemoryDreamConsolidator({
      dreamStore: busyStore,
      governanceStore: bridge.governanceStore,
      client: bridge.client,
      invalidateSearchCache: () => bridge.invalidateSearchCache(),
      writeCrystalEntry: async () => pinnedGuard.entry!,
      isSystemBusy: () => busy,
    });
    await bridge.dreamStore.recordWriteTimeEvent({ merged: false, incrementalAdded: true });
    await bridge.dreamStore.recordWriteTimeEvent({ merged: false, incrementalAdded: true });
    busy = true;
    assert.equal(await schedConsolidator.checkScheduledTrigger(), undefined, "系统忙碌且 idleOnly=true 时应延后自动入梦");
    busy = false;
    const triggered = await schedConsolidator.checkScheduledTrigger();
    assert.ok(triggered, "系统空闲且达到增量阈值后应自动触发入梦");
    schedConsolidator.dispose();
  } finally {
    bridge.dispose();
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});
