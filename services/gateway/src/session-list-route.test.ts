import assert from "node:assert/strict";
import fs from "node:fs/promises";
import test from "node:test";
import { handleSessionListRoute } from "./session-list-route.js";
import type { RemoteSession } from "./session.js";

function session(id: string, hidden = false): RemoteSession {
  return {
    id,
    title: id,
    workspacePath: "/data/workspace",
    status: "completed",
    command: "codex",
    args: [],
    prompt: id,
    createdAt: "2026-08-26T08:00:00.000Z",
    lastUpdatedAt: "2026-08-26T08:00:00.000Z",
    ...(hidden ? { hiddenAt: "2026-08-26T09:00:00.000Z" } : {}),
  };
}

test("会话路由无分页参数时使用默认分页响应并限制条数", () => {
  const sessions = [
    ...Array.from({ length: 51 }, (_, index) => session(`active-${index}`)),
    session("hidden", true),
  ];
  const response = handleSessionListRoute({
    method: "GET",
    pathname: "/sessions",
    searchParams: new URLSearchParams(),
    listSessions: () => sessions,
  });

  assert.equal(response?.statusCode, 200);
  assert.equal("items" in (response?.body ?? {}) && response.body.items.length, 50);
  assert.equal("hasMore" in (response?.body ?? {}) && response.body.hasMore, true);
  assert.equal(
    "summary" in (response?.body ?? {}) && response.body.summary.totalCount,
    51,
  );
  assert.equal(
    "items" in (response?.body ?? {})
      && response.body.items.some((item) => item.id === "hidden"),
    false,
  );
});

test("会话路由分页返回 items、nextCursor 与 hasMore", () => {
  const sessions = [session("a"), session("b"), session("hidden", true)];
  const first = handleSessionListRoute({
    method: "GET",
    pathname: "/sessions",
    searchParams: new URLSearchParams("limit=1&visibility=active"),
    listSessions: () => sessions,
  });

  assert.equal(first?.statusCode, 200);
  assert.deepEqual("items" in (first?.body ?? {})
    ? first.body.items.map((item) => item.id)
    : [], ["a"]);
  assert.equal("hasMore" in (first?.body ?? {}) && first.body.hasMore, true);
  const cursor = "nextCursor" in (first?.body ?? {})
    ? first.body.nextCursor
    : null;
  assert.equal(typeof cursor, "string");

  const second = handleSessionListRoute({
    method: "GET",
    pathname: "/sessions",
    searchParams: new URLSearchParams({
      limit: "1",
      visibility: "active",
      cursor: cursor ?? "",
    }),
    listSessions: () => sessions,
  });
  assert.deepEqual("items" in (second?.body ?? {})
    ? second.body.items.map((item) => item.id)
    : [], ["b"]);
  assert.equal("hasMore" in (second?.body ?? {}) && second.body.hasMore, false);
});

test("会话路由只有 search 参数时也返回分页搜索结果", () => {
  const sessions = [session("alpha"), session("beta")];
  const response = handleSessionListRoute({
    method: "GET",
    pathname: "/sessions",
    searchParams: new URLSearchParams("search=BETA"),
    listSessions: () => sessions,
  });

  assert.equal(response?.statusCode, 200);
  assert.deepEqual("items" in (response?.body ?? {})
    ? response.body.items.map((item) => item.id)
    : [], ["beta"]);
});

test("会话路由把非法分页参数转换为 400 且不读取会话", () => {
  let listed = false;
  const response = handleSessionListRoute({
    method: "GET",
    pathname: "/sessions",
    searchParams: new URLSearchParams("cursor=broken%2Bcursor"),
    listSessions: () => {
      listed = true;
      return [];
    },
  });

  assert.equal(response?.statusCode, 400);
  assert.equal("error" in (response?.body ?? {}) && response.body.error,
    "invalid_session_list_query");
  assert.equal(listed, false);
});

test("会话路由忽略其他路径和方法", () => {
  const input = {
    searchParams: new URLSearchParams(),
    listSessions: () => [],
  };
  assert.equal(handleSessionListRoute({
    ...input,
    method: "POST",
    pathname: "/sessions",
  }), null);
  assert.equal(handleSessionListRoute({
    ...input,
    method: "GET",
    pathname: "/other",
  }), null);
});

test("Gateway 主入口按 pathname 委托会话分页路由", async () => {
  const source = await fs.readFile(new URL("./routes/console-api-routes.ts", import.meta.url), "utf8");
  assert.match(source, /handleSessionListRoute\(\{/);
  assert.match(source, /pathname,\s*searchParams: requestUrl\.searchParams/);
  assert.doesNotMatch(source, /method === "GET" && url === "\/sessions"/);
});
