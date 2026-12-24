import test from "node:test";
import assert from "node:assert/strict";
import { blockedGroupSession, groupSessionRoute, isGroupEvent } from "./session-isolation.js";

test("并发群进度按 ID 隔离，普通同名会话不受影响，单条事件最多查一次", async () => {
  let reads = 0;
  const manager = { getSessionById(id: string) {
    reads++;
    return { internalOrigin: id.startsWith("g") ? "botgroup" as const : undefined };
  } };
  await Promise.all(Array.from({ length: 1000 }, async (_, i) => {
    const id = i % 2 ? "g1" : "g2";
    assert.ok(isGroupEvent(manager, { payload: { sessionId: id } }));
    assert.ok(isGroupEvent(manager, { sessionId: id }));
    assert.ok(!isGroupEvent(manager, { payload: { session: { id: "user", title: "[群协作] 同名" } } }));
  }));
  assert.equal(reads, 3000);
  assert.ok(isGroupEvent(manager, { payload: { session: { internalOrigin: "botgroup" } } }));
  assert.ok(isGroupEvent(manager, { payload: { approval: { sessionId: "g1" } } }));
});

test("群路由仅复用审批及图片，不开放删除、续写或原始历史", () => {
  const root = "/botgroups/g/sessions/s/";
  assert.equal(groupSessionRoute("GET", root + "images")?.path, "/sessions/s/images");
  assert.equal(groupSessionRoute("GET", root + "approvals")?.id, "s");
  assert.equal(groupSessionRoute("POST", "/api" + root + "approvals/a/resolve")?.group, "g");
  for (const suffix of ["events", "turns", "interrupt", "hide", "approvals/a/resolve"]) {
    assert.equal(groupSessionRoute("GET", root + suffix), undefined);
  }
  assert.equal(groupSessionRoute("DELETE", root + "images"), undefined);
});

test("普通详情、历史、授权与控制接口使用同一隔离规则", () => {
  const manager = { getSessionById: (id: string) => id === "g" ? { internalOrigin: "botgroup" as const } : undefined };
  for (const suffix of ["", "/messages", "/send", "/events", "/images", "/approvals/a/resolve", "/turns", "/interrupt", "/branch", "/fork", "/hide"]) {
    const path = "/sessions/%67" + suffix;
    assert.equal(blockedGroupSession(manager, path, path + "?limit=1"), "g");
    const ordinary = "/sessions/user" + suffix;
    assert.equal(blockedGroupSession(manager, ordinary, ordinary), undefined);
  }
  assert.equal(blockedGroupSession(manager, "/botgroups/a/sessions/g/events", "/botgroups/a/sessions/g/events"), undefined);
});
