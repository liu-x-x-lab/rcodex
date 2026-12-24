import assert from "node:assert/strict";
import fs from "node:fs/promises";
import test from "node:test";
import { matchSessionChildRoute } from "./session-child-route.js";
import { parseApprovalResolveDecision } from "./routes/gateway-http-utils.js";

test("会话子路由匹配时忽略查询参数", () => {
  assert.deepEqual(
    matchSessionChildRoute(
      "/sessions/session-1/files/resolve?href=%2Fworkspace%2Fsrc%2Findex.ts",
      "/files/resolve",
    ),
    { sessionId: "session-1" },
  );
  assert.deepEqual(
    matchSessionChildRoute(
      "/sessions/session-1/overview",
      "/overview",
    ),
    { sessionId: "session-1" },
  );
  assert.deepEqual(
    matchSessionChildRoute(
      "/sessions/session-1/changes/diff?path=src%2Findex.ts",
      "/changes/diff",
    ),
    { sessionId: "session-1" },
  );
  assert.deepEqual(
    matchSessionChildRoute(
      "/sessions/session-1/approvals?status=pending",
      "/approvals",
    ),
    { sessionId: "session-1" },
  );
  assert.deepEqual(
    matchSessionChildRoute(
      "/sessions/session-1/visualizations?path=report.html",
      "/visualizations",
    ),
    { sessionId: "session-1" },
  );
  assert.deepEqual(
    matchSessionChildRoute(
      "/sessions/session-1/input-requests?status=pending",
      "/input-requests",
    ),
    { sessionId: "session-1" },
  );
  assert.deepEqual(
    matchSessionChildRoute("/sessions/session-1/files?path=src", "/files"),
    { sessionId: "session-1" },
  );
  assert.deepEqual(
    matchSessionChildRoute(
      "/sessions/session-1/files/content?path=src/index.ts",
      "/files/content",
    ),
    { sessionId: "session-1" },
  );
  assert.deepEqual(
    matchSessionChildRoute(
      "/sessions/session-1/files/download?path=src/index.ts",
      "/files/download",
    ),
    { sessionId: "session-1" },
  );
});

test("会话洞察只接入统一历史写入并参与删除和退出 flush", async () => {
  const storesSource = await fs.readFile(new URL("./bootstrap/gateway-stores-bootstrap.ts", import.meta.url), "utf8");
  const controlSource = await fs.readFile(new URL("./routes/session-control-routes.ts", import.meta.url), "utf8");
  const indexSource = await fs.readFile(new URL("./index.ts", import.meta.url), "utf8");
  assert.match(
    storesSource,
    /persistence\.appendSessionHistory\(sessionId, entry\);\s*sessionInsightService\.record\(sessionId, entry\);/,
  );
  assert.match(controlSource, /await deps\.sessionInsightService\.delete\(sessionId\)/);
  assert.match(indexSource, /sessionInsightService\.flush\(\)/);
});

test("文件链接解析路由先于通用文件路由处理", async () => {
  const source = await fs.readFile(new URL("./routes/session-content-routes.ts", import.meta.url), "utf8");
  const resolveRouteIndex = source.indexOf("sessionFileResolveRoute");
  const contentRouteIndex = source.indexOf("sessionFileContentRoute");
  assert.ok(resolveRouteIndex >= 0, "应接入 /files/resolve 路由");
  assert.ok(contentRouteIndex >= 0, "应保留 /files/content 路由");
  assert.ok(resolveRouteIndex < contentRouteIndex, "解析路由必须先于已有文件路由匹配");
});

test("日常助手附件和删除使用隐藏目录边界", async () => {
  const actionSource = await fs.readFile(new URL("./routes/session-action-routes.ts", import.meta.url), "utf8");
  const controlSource = await fs.readFile(new URL("./routes/session-control-routes.ts", import.meta.url), "utf8");
  const helperSource = await fs.readFile(new URL("./routes/session-attachment-helpers.ts", import.meta.url), "utf8");
  assert.match(
    actionSource,
    /sessionTypeOf\(session\) !== "assistant"[\s\S]*isPathWithinAllowedRoots/,
  );
  assert.match(actionSource, /validateWorkspaceFileReferencesForSession/);
  assert.match(controlSource, /scheduleAssistantWorkspaceCleanup\(sessionId\)/);
  assert.match(helperSource, /MAX_ASSISTANT_CLEANUPS = 2/);
});

test("会话子路由不会吞掉更深层路径", () => {
  assert.equal(
    matchSessionChildRoute(
      "/sessions/session-1/approvals/request-1/resolve",
      "/approvals",
    ),
    undefined,
  );
});

test("parseApprovalResolveDecision 支持标准值并兼容 approved_for_session", () => {
  assert.equal(parseApprovalResolveDecision("approved"), "approved");
  assert.equal(parseApprovalResolveDecision("rejected"), "rejected");
  assert.equal(parseApprovalResolveDecision("always"), "always");
  assert.equal(parseApprovalResolveDecision("approved_for_session"), "always");
  assert.equal(parseApprovalResolveDecision("invalid"), undefined);
});
