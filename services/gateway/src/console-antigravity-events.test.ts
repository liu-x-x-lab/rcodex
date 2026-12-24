import assert from "node:assert/strict";
import test from "node:test";

// @ts-expect-error Console 前端模块以纯 ESM JS 编写，单测直接加载源文件验证行为。
import { antigravityEventView } from "./console-assets/console-antigravity-events.js";
import { readConsoleBaseCss } from "./test-support/console-asset-helpers.test.js";

test("Antigravity 工具事件将短类别放进 label，长标题只放摘要且不重复", () => {
  const longQueryTitle = "\"\\\"Gemini 4 Neon\\\" benchmark artificialanalysis OR SWE-bench OR comparison \\\"Claude\\\" \\\"GPT\\\"\" on Web";
  const view = antigravityEventView(
    { sessionId: "s-1", timestamp: "2026-11-25T03:38:00.000Z" },
    {
      eventType: "item/completed",
      jsonPayload: {
        sourceProvider: "antigravity",
        turnId: "turn-1",
        item: {
          id: "tool-1",
          type: "dynamicToolCall",
          kind: "search",
          toolType: "search",
          title: longQueryTitle,
          status: "completed",
          details: [{ title: "查询", body: longQueryTitle }],
        },
      },
    },
  );

  assert.ok(view);
  assert.equal(view.label, "搜索");
  assert.equal(view.text, `${longQueryTitle} · 已完成`);
  assert.equal(view.toolType, "search");
});

test("Antigravity 工具事件按 toolType 映射各类短标签，命令在默认标题时回退展示 command", () => {
  const cases = [
    { toolType: "shell", type: "commandExecution", title: "工具", command: "npm test", expectedLabel: "命令", expectedSubject: "npm test" },
    { toolType: "read", type: "dynamicToolCall", title: "Read README.md", expectedLabel: "读取", expectedSubject: "Read README.md" },
    { toolType: "edit", type: "dynamicToolCall", title: "Edit app.ts", expectedLabel: "编辑", expectedSubject: "Edit app.ts" },
    { toolType: "fetch", type: "dynamicToolCall", title: "Fetch https://example.com", expectedLabel: "抓取", expectedSubject: "Fetch https://example.com" },
    { toolType: "file-change", type: "dynamicToolCall", title: "Move a.ts -> b.ts", expectedLabel: "文件变更", expectedSubject: "Move a.ts -> b.ts" },
    { toolType: "unknown", type: "dynamicToolCall", title: "Custom action", expectedLabel: "工具", expectedSubject: "Custom action" },
  ];

  for (const entry of cases) {
    const view = antigravityEventView(
      { sessionId: "s-2", timestamp: "2026-11-25T03:38:00.000Z" },
      {
        eventType: "item/started",
        jsonPayload: {
          sourceProvider: "antigravity",
          turnId: "turn-2",
          item: {
            id: `tool-${entry.toolType}`,
            type: entry.type,
            toolType: entry.toolType,
            title: entry.title,
            command: entry.command,
            status: "inProgress",
          },
        },
      },
    );
    assert.ok(view);
    assert.equal(view.label, entry.expectedLabel);
    assert.equal(view.text, `${entry.expectedSubject} · 执行中`);
  }
});

test("执行轨迹行的工具胶囊具备宽度上限与省略，时间与展开按钮不折行", () => {
  const css = readConsoleBaseCss();
  const labelBlock = css.match(/\.session-event-label\s*\{[^}]*\}/)?.[0] ?? "";
  const metaBlock = css.match(/\.session-event-time,\s*\.session-event-toggle\s*\{[^}]*\}/)?.[0] ?? "";

  assert.match(labelBlock, /max-width:/);
  assert.match(labelBlock, /overflow:\s*hidden;/);
  assert.match(labelBlock, /text-overflow:\s*ellipsis;/);
  assert.match(labelBlock, /white-space:\s*nowrap;/);
  assert.match(metaBlock, /white-space:\s*nowrap;/);
});

test("Antigravity focus 通知映射为进度事件并保留焦点文案", () => {
  const view = antigravityEventView(
    { sessionId: "s-3", timestamp: "2026-11-27T07:00:00.000Z" },
    {
      eventType: "antigravity/notice",
      jsonPayload: {
        sourceProvider: "antigravity",
        turnId: "turn-3",
        noticeKind: "focus",
        message: "Inspecting Console plan rendering",
      },
    },
  );
  assert.ok(view);
  assert.equal(view.label, "进度");
  assert.equal(view.eventType, "focus");
  assert.equal(view.text, "Inspecting Console plan rendering");
});
