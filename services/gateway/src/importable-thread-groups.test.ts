import assert from "node:assert/strict";
import test from "node:test";
import type { ImportableThreadSummary } from "./codex-session-import.js";
import type {
  ProviderType,
  StoredProviderConfig,
} from "./provider-config.js";
import { buildGroupedImportCatalog, buildImportableThreadGroups } from "./importable-thread-groups.js";

function thread(
  id: string,
  workspacePath: string,
  updatedAt: string,
  provider: ImportableThreadSummary["provider"] = "codex",
): ImportableThreadSummary {
  return {
    id,
    provider,
    title: id,
    preview: id,
    workspacePath,
    createdAt: updatedAt,
    updatedAt,
    hasReplayableHistory: true,
  };
}

function providerConfig(
  type: ProviderType,
  enabled = true,
  order = 0,
): StoredProviderConfig {
  return {
    id: `${type}-${order}`,
    type,
    displayName: type,
    models: [],
    modelsSource: "manual",
    updatedAt: "2026-09-12T00:00:00.000Z",
    order,
    enabled,
    ...((type === "codex" || type === "openai-compatible")
      ? { baseUrl: enabled ? "http://127.0.0.1:4000" : "" }
      : {}),
  } as StoredProviderConfig;
}

test("可导入会话按完整目录分组并限制每组最近数量", () => {
  const threads = Array.from({ length: 14 }, (_, index) =>
    thread(
      `a-${index}`,
      "/Users/a/work/project/",
      new Date(Date.UTC(2026, 6, 13, 0, 0, index)).toISOString(),
    ),
  );
  threads.push(
    thread("other", "/Users/b/work/project", "2026-07-13T01:00:00.000Z"),
  );

  const result = buildImportableThreadGroups(threads, {
    perGroupLimit: 10,
    groupLimit: 100,
  });

  assert.equal(result.groups.length, 2);
  assert.equal(result.groups[0]?.workspacePath, "/Users/b/work/project");
  assert.equal(result.groups[1]?.workspacePath, "/Users/a/work/project");
  assert.equal(result.groups[1]?.totalCount, 14);
  assert.equal(result.groups[1]?.threads.length, 10);
  assert.equal(result.groups[1]?.threads[0]?.id, "a-13");
  assert.equal(result.groups[1]?.truncated, true);
  assert.equal(result.threads.length, 11);
});

test("空目录单独归组且目录总量有固定上限", () => {
  const threads = [
    thread("missing", "", "2026-07-13T02:00:00.000Z"),
    ...Array.from({ length: 4 }, (_, index) =>
      thread(
        `group-${index}`,
        `/workspace/${index}`,
        new Date(Date.UTC(2026, 6, 13, 1, index)).toISOString(),
      ),
    ),
  ];

  const result = buildImportableThreadGroups(threads, {
    perGroupLimit: 10,
    groupLimit: 3,
  });

  assert.equal(result.groups.length, 3);
  assert.equal(result.truncated, true);
  assert.equal(result.groupLimit, 3);
  assert.equal(result.perGroupLimit, 10);
  assert.equal(result.groups[0]?.workspacePath, "");
  assert.equal(result.groups[0]?.totalCount, 1);
});

test("导入响应固定声明四类来源及支持状态", () => {
  const result = buildImportableThreadGroups([
    thread("codex-1", "/data/a", "2026-09-12T01:00:00.000Z"),
    thread(
      "claude-1",
      "/data/b",
      "2026-09-12T02:00:00.000Z",
      "claude-code",
    ),
  ], {
    providers: [
      providerConfig("claude-code", true, 0),
      providerConfig("deepseek-harness", true, 1),
      providerConfig("pi-agent", false, 2),
    ],
  });

  assert.deepEqual(result.sources, [
    {
      provider: "codex",
      enabled: true,
      supported: true,
      status: "available",
      itemCount: 1,
    },
    {
      provider: "claude-code",
      enabled: true,
      supported: true,
      status: "available",
      itemCount: 1,
    },
    {
      provider: "deepseek-harness",
      enabled: true,
      supported: false,
      status: "unsupported",
      itemCount: 0,
      message: "当前不支持导入 DeepSeek Harness 的外部历史会话。",
    },
    {
      provider: "pi-agent",
      enabled: false,
      supported: false,
      status: "disabled",
      itemCount: 0,
      message: "PI Agent Provider 未启用。",
    },
    {
      provider: "antigravity",
      enabled: false,
      supported: true,
      status: "disabled",
      itemCount: 0,
      message: "Antigravity CLI Provider 未启用。",
    },
  ]);
});

test("导入来源数量使用完整线程集合且不受分组截断影响", () => {
  const result = buildImportableThreadGroups(
    Array.from({ length: 12 }, (_, index) =>
      thread(
        `claude-${index}`,
        "/data/project",
        new Date(Date.UTC(2026, 8, 12, 0, 0, index)).toISOString(),
        "claude-code",
      ),
    ),
    {
      perGroupLimit: 2,
      providers: [providerConfig("claude-code", true)],
    },
  );

  assert.equal(result.groups[0]?.threads.length, 2);
  assert.equal(result.sources[1]?.itemCount, 12);
  assert.equal(result.sources[1]?.status, "available");
  assert.equal(result.sources[2]?.status, "disabled");
  assert.equal(result.sources[3]?.status, "disabled");
  assert.equal(result.sources[4]?.status, "disabled");
  assert.equal(result.sources[4]?.supported, true);
});

test("导入来源覆盖第六十五份配置且忽略上限之外的配置", () => {
  const providers = Array.from({ length: 64 }, (_, index) => providerConfig("codex", true, index));
  providers.push(providerConfig("claude-code", true, 64));
  providers.push(providerConfig("pi-agent", true, 65));
  const result = buildImportableThreadGroups([], { providers });
  assert.equal(result.sources[1]?.enabled, true);
  assert.equal(result.sources[3]?.enabled, false);
});


test("默认导入分组不截断目录数量或每组历史", () => {
  const threads = Array.from({ length: 105 }, (_, g) => Array.from({ length: 15 }, (_, i) =>
    thread(`${g}-${i}`, `/project/${g}`, "2026-10-29T00:00:00Z"))).flat();
  const result = buildImportableThreadGroups(threads);
  assert.equal(result.groups.length, 105);
  assert.equal(result.threads.length, 1575);
  assert.equal(result.truncated, false);
  assert.ok(result.groups.every(group => group.threads.length === 15 && !group.truncated));
  assert.equal(JSON.parse(JSON.stringify(result)).groupLimit, 1575);
  const { threads: flat, ...grouped } = result;
  assert.deepEqual(buildGroupedImportCatalog(threads), grouped);
  assert.deepEqual(flat, grouped.groups.flatMap((group) => group.threads));
});
