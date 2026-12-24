import assert from "node:assert/strict";
import test from "node:test";
import {
  buildSessionListPage,
  compareSessionsForList,
  MAX_SESSION_LIST_LIMIT,
  MAX_SESSION_LIST_SEARCH_LENGTH,
  parseSessionListRequest,
  SessionListQueryError,
} from "./session-list-query.js";
import {
  isInternalManagedSession,
  isUserArchivedSession,
  isVisibleUserSession,
  type RemoteSession,
} from "./session.js";

const BASE_TIME = "2026-08-26T08:00:00.000Z";

function session(
  id: string,
  input: Partial<RemoteSession> = {},
): RemoteSession {
  return {
    id,
    title: id,
    workspacePath: "/data/workspace",
    status: "completed",
    command: "codex",
    args: [],
    prompt: id,
    createdAt: BASE_TIME,
    lastUpdatedAt: BASE_TIME,
    ...input,
  };
}

test("会话分页排序完整保留置顶、运行优先级、活动时间与 id 兜底", () => {
  const sessions = [
    session("completed-new", { lastUpdatedAt: "2026-08-26T12:00:00.000Z" }),
    session("resumable", { canResume: true, lastUpdatedAt: "2026-08-26T07:00:00.000Z" }),
    session("running", { status: "running", lastUpdatedAt: "2026-08-26T06:00:00.000Z" }),
    session("approval", { status: "waiting-approval", lastUpdatedAt: "2026-08-26T05:00:00.000Z" }),
    session("same-b", { lastUpdatedAt: "2026-08-26T04:00:00.000Z" }),
    session("same-a", { lastUpdatedAt: "2026-08-26T04:00:00.000Z" }),
    session("pinned-old", { pinnedAt: "2026-08-26T02:00:00.000Z" }),
    session("pinned-new", { pinnedAt: "2026-08-26T03:00:00.000Z" }),
  ];

  assert.deepEqual(
    sessions.sort(compareSessionsForList).map((item) => item.id),
    [
      "pinned-new",
      "pinned-old",
      "approval",
      "running",
      "resumable",
      "completed-new",
      "same-a",
      "same-b",
    ],
  );
});

test("会话分页在相同排序时间跨页时无重复和遗漏", () => {
  const sessions = Array.from({ length: 9 }, (_, index) =>
    session(`session-${String(index).padStart(2, "0")}`),
  );
  const ids: string[] = [];
  let cursor: string | undefined;

  do {
    const page = buildSessionListPage(sessions, {
      limit: 2,
      visibility: "active",
      ...(cursor ? { cursor } : {}),
    });
    ids.push(...page.items.map((item) => item.id));
    cursor = page.nextCursor ?? undefined;
    if (!page.hasMore) {
      break;
    }
  } while (cursor);

  assert.deepEqual(ids, sessions.map((item) => item.id));
  assert.equal(new Set(ids).size, sessions.length);
});

test("会话分页按 active、hidden、all 隔离可见性", () => {
  const sessions = [
    session("active"),
    session("hidden", { hiddenAt: "2026-08-26T09:00:00.000Z" }),
    session("blank-hidden", { hiddenAt: "   " }),
  ];

  assert.deepEqual(
    buildSessionListPage(sessions, { limit: 50, visibility: "active" })
      .items.map((item) => item.id),
    ["active", "blank-hidden"],
  );
  assert.deepEqual(
    buildSessionListPage(sessions, { limit: 50, visibility: "hidden" })
      .items.map((item) => item.id),
    ["hidden"],
  );
  assert.equal(
    buildSessionListPage(sessions, { limit: 50, visibility: "all" }).items.length,
    3,
  );
});

test("会话分页摘要覆盖过滤后的完整集合而不是当前页", () => {
  const sessions = [
    session("waiting", { status: "waiting-approval", sessionType: "assistant" }),
    session("running", { status: "running" }),
    session("starting", { status: "starting", sessionType: "assistant" }),
    session("resumable", { canResume: true }),
    session("history"),
    session("hidden", { hiddenAt: BASE_TIME, status: "running" }),
  ];

  const page = buildSessionListPage(sessions, {
    limit: 1,
    visibility: "active",
  });
  assert.deepEqual(page.summary, {
    totalCount: 5,
    waitingApprovalCount: 1,
    runningCount: 2,
    resumableCount: 1,
    historyOnlyCount: 1,
    assistantCount: 2,
    developmentCount: 3,
  });
});

test("会话分页搜索覆盖 Console 字段且不区分大小写", () => {
  const sessions = [
    session("display", { displayName: "Daily Brief" }),
    session("title", { title: "Release Review" }),
    session("latest", { latestPrompt: "Summarize Metrics" }),
    session("prompt", { prompt: "Inspect Cache" }),
    session("workspace", { workspacePath: "/data/Commerce" }),
    session("model", { modelLabel: "GPT-5.6" }),
    session("provider", { provider: "Claude-Code" }),
    session("miss", { title: "Unrelated" }),
  ];

  for (const [search, expectedId] of [
    ["daily brief", "display"],
    ["RELEASE", "title"],
    ["metrics", "latest"],
    ["cache", "prompt"],
    ["commerce", "workspace"],
    ["gpt-5.6", "model"],
    ["claude-code", "provider"],
  ]) {
    const page = buildSessionListPage(sessions, {
      limit: 50,
      visibility: "all",
      search,
    });
    assert.deepEqual(page.items.map((item) => item.id), [expectedId], search);
    assert.equal(page.summary.totalCount, 1, search);
  }
});

test("会话搜索分页跨页不重复并统计匹配类型", () => {
  const sessions = Array.from({ length: 7 }, (_, index) => session(
    `search-${index}`,
    {
      title: `Shared Result ${index}`,
      sessionType: index % 2 === 0 ? "assistant" : "development",
    },
  ));
  const ids: string[] = [];
  let cursor: string | undefined;

  do {
    const page = buildSessionListPage(sessions, {
      limit: 2,
      visibility: "active",
      search: "shared result",
      ...(cursor ? { cursor } : {}),
    });
    ids.push(...page.items.map((item) => item.id));
    assert.equal(page.summary.assistantCount, 4);
    assert.equal(page.summary.developmentCount, 3);
    cursor = page.nextCursor ?? undefined;
    if (!page.hasMore) {
      break;
    }
  } while (cursor);

  assert.deepEqual(ids, sessions.map((item) => item.id));
  assert.equal(new Set(ids).size, sessions.length);
});

test("分页参数提供默认值、限制最大页长并拒绝非法输入", () => {
  assert.deepEqual(
    parseSessionListRequest(new URLSearchParams("visibility=all")),
    { limit: 50, visibility: "all" },
  );
  const limited = parseSessionListRequest(new URLSearchParams("limit=999"));
  assert.equal(limited.limit, MAX_SESSION_LIST_LIMIT);
  assert.deepEqual(
    parseSessionListRequest(new URLSearchParams("search=%20GPT-5.6%20")),
    { limit: 50, visibility: "active", search: "GPT-5.6" },
  );
  assert.deepEqual(
    parseSessionListRequest(new URLSearchParams("search=%20%20")),
    { limit: 50, visibility: "active" },
  );

  for (const query of [
    "limit=",
    "limit=0",
    "limit=-1",
    "limit=1.5",
    "visibility=",
    "visibility=archived",
    "cursor=",
    "cursor=not+base64",
    `cursor=${Buffer.from(JSON.stringify({ v: 1 }), "utf8").toString("base64url")}`,
    `search=${"x".repeat(MAX_SESSION_LIST_SEARCH_LENGTH + 1)}`,
  ]) {
    assert.throws(
      () => parseSessionListRequest(new URLSearchParams(query)),
      SessionListQueryError,
      query,
    );
  }
});

test("无分页参数使用默认分页条件", () => {
  assert.deepEqual(parseSessionListRequest(new URLSearchParams()), {
    limit: 50,
    visibility: "active",
  });
  assert.deepEqual(parseSessionListRequest(new URLSearchParams("refresh=1")), {
    limit: 50,
    visibility: "active",
  });
});


test("会话列表没有 200 条总量限制，游标遍历全部 501 条", () => {
  const sessions = Array.from({ length: 501 }, (_, i) => session(`session-${i}`));
  const ids = new Set<string>();
  let cursor: string | null = null;
  do {
    const page = buildSessionListPage(sessions, { limit: 50, visibility: "active", ...(cursor ? { cursor } : {}) });
    assert.equal(page.summary.totalCount, 501);
    assert.ok(page.items.length <= 50);
    for (const item of page.items) { assert.ok(!ids.has(item.id)); ids.add(item.id); }
    cursor = page.nextCursor;
  } while (cursor);
  assert.equal(ids.size, 501);
});

test("内部托管会话（含显式标记与存量遗留特征）从活动、已归档与全部侧栏彻底过滤且不误伤普通归档", () => {
  const sessions = [
    session("user-active", { title: "修复登录竞态" }),
    session("user-archived", { title: "[智能体教程] 普通归档会话", hiddenAt: "2026-08-26T09:00:00.000Z" }),
    session("origin-botgroup", { title: "群成员执行", internalOrigin: "botgroup" }),
    session("origin-taskbot", { title: "小助手对话", internalOrigin: "taskbot" }),
    session("origin-heartbeat", { title: "巡检执行", internalOrigin: "heartbeat" }),
    session("origin-schedule", { title: "定时任务", internalOrigin: "schedule" }),
    session("legacy-schedule", { title: "每日汇报", scheduleId: "sched-1", scheduleRunId: "run-1", hiddenAt: "2026-08-26T09:00:00.000Z" }),
    session("legacy-delegated", { title: "托管任务", approvalDelegationPolicy: "bot-delegated", hiddenAt: "2026-08-26T09:00:00.000Z" }),
    session("legacy-prefix-group", { title: "[群协作] 研发群 · 架构师", hiddenAt: "2026-08-26T09:00:00.000Z" }),
    session("legacy-prefix-bot", { title: "[小助手] 研发助手", hiddenAt: "2026-08-26T09:00:00.000Z" }),
    session("legacy-prefix-patrol", { title: "[主动巡检] 运维值班", hiddenAt: "2026-08-26T09:00:00.000Z" }),
    session("legacy-prefix-inspect", { title: "[巡检] 安全检查", hiddenAt: "2026-08-26T09:00:00.000Z" }),
    session("legacy-prefix-workflow-w1", { title: "[#W1] 盲评 · 架构师 Lead", hiddenAt: "2026-08-26T09:00:00.000Z" }),
    session("legacy-prefix-workflow-w2", { title: "[#W2] 开发实现 · 主力研发", hiddenAt: "2026-08-26T09:00:00.000Z" }),
    session("legacy-prefix-chat-group", { title: "[群聊] 全栈研发主力群 · 架构师", hiddenAt: "2026-08-26T09:00:00.000Z" }),
    session("legacy-prefix-action-gen", { title: "[动作集生成] 三上 · warming", hiddenAt: "2026-08-26T09:00:00.000Z" }),
    session("legacy-prefix-named-bot", { title: "[fulcrum研发小助手] 你好", hiddenAt: "2026-08-26T09:00:00.000Z" }),
    session("legacy-prefix-bot-stage", { title: "[研发助手] 分析 · 需求梳理", hiddenAt: "2026-08-26T09:00:00.000Z" }),
    session("renamed-prefix-agent", { title: "[智能体] 开发", hiddenAt: "2026-08-26T09:00:00.000Z" }),
    // 未隐藏的普通会话即便标题含类似前缀也不误伤
    session("user-unhidden-agent-title", { title: "[智能体] 我手动新建的普通对话" }),
    session("user-unhidden-similar-title", { title: "[小助手] 我手动新建的普通对话" }),
    session("user-unhidden-workflow-title", { title: "[#W1] 用户主动新建的讨论" }),
  ];

  assert.deepEqual(
    buildSessionListPage(sessions, { limit: 50, visibility: "active" }).items.map((item) => item.id),
    ["user-active", "user-unhidden-agent-title", "user-unhidden-similar-title", "user-unhidden-workflow-title"],
  );
  assert.deepEqual(
    buildSessionListPage(sessions, { limit: 50, visibility: "hidden" }).items.map((item) => item.id),
    ["user-archived"],
  );
  assert.deepEqual(
    buildSessionListPage(sessions, { limit: 50, visibility: "all" }).items.map((item) => item.id),
    ["user-active", "user-archived", "user-unhidden-agent-title", "user-unhidden-similar-title", "user-unhidden-workflow-title"],
  );

  assert.equal(isVisibleUserSession(sessions[0]!), true);
  assert.equal(isUserArchivedSession(sessions[1]!), true);
  assert.equal(isInternalManagedSession(sessions[1]!), false);
  assert.equal(isInternalManagedSession(sessions[2]!), true);
  assert.equal(isUserArchivedSession(sessions[8]!), false);
  assert.equal(isInternalManagedSession(sessions[12]!), true);
  assert.equal(isInternalManagedSession(sessions[13]!), true);
  assert.equal(isInternalManagedSession(sessions[14]!), true);
  assert.equal(isInternalManagedSession(sessions[15]!), true);
  assert.equal(isInternalManagedSession(sessions[16]!), true);
  assert.equal(isInternalManagedSession(sessions[17]!), true);
  assert.equal(isInternalManagedSession(sessions[18]!), true);
  assert.equal(isVisibleUserSession(sessions[19]!), true);
  assert.equal(isVisibleUserSession(sessions[20]!), true);
  assert.equal(isVisibleUserSession(sessions[21]!), true);
});
