import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  applyFileChangeSummaries,
  summarizeChangedFilePaths,
  unifiedDiffFilePaths,
} from "./console-assets/console-file-change-summary.js";
import { sessionMessageViews } from "./console-assets/console-utils.js";
import { readConsoleCoreJs } from "./test-support/console-asset-helpers.test.js";

const multiFileDiff = `diff --git a/src/a.ts b/src/a.ts
--- a/src/a.ts
+++ b/src/a.ts
@@ -1 +1 @@
-old
+next
diff --git a/lib/old.dart b/lib/new.dart
similarity index 90%
rename from lib/old.dart
rename to lib/new.dart
--- a/lib/old.dart
+++ b/lib/new.dart
@@ -1 +1 @@
-old
+next`;

test("Console 从统一 diff 提取去重后的文件路径", () => {
  assert.deepEqual(unifiedDiffFilePaths(multiFileDiff), [
    "src/a.ts",
    "lib/new.dart",
  ]);
  assert.equal(
    summarizeChangedFilePaths(["src/a.ts", "lib/new.dart"]),
    "a.ts、new.dart",
  );
});

test("Console 文件名摘要最多展示三个并保留总数", () => {
  assert.equal(
    summarizeChangedFilePaths([
      "src/a.ts",
      "src/b.ts",
      "src/c.ts",
      "src/d.ts",
    ]),
    "a.ts、b.ts、c.ts 等 4 个文件",
  );
  assert.equal(summarizeChangedFilePaths([], "文件变更"), "文件变更");
});

test("Console diff 路径支持新增删除回退并忽略重复与 dev null", () => {
  const diff = `--- /dev/null
+++ b/src/new file.ts
@@ -0,0 +1 @@
+new
--- a/src/deleted.ts
+++ /dev/null
@@ -1 +0,0 @@
-old
diff --git a/src/deleted.ts b/src/deleted.ts
deleted file mode 100644`;

  assert.deepEqual(unifiedDiffFilePaths(diff), [
    "src/new file.ts",
    "src/deleted.ts",
  ]);
});

test("Console turn diff 事件在进入会话流前替换为文件名摘要", () => {
  const views = sessionMessageViews([{
    message: {
      type: "session-output",
      timestamp: "2026-09-29T08:00:00.000Z",
      payload: {
        eventType: "turn/diff/updated",
        jsonPayload: { diff: multiFileDiff },
      },
    },
  }]);
  const [view] = applyFileChangeSummaries(views);

  assert.equal(view?.text, "a.ts、new.dart");
  assert.equal(view?.details?.[0]?.body, multiFileDiff);
  assert.doesNotMatch(view?.text ?? "", /本轮生成了代码变更/);
});

test("Console 空 diff 使用短回退文案且入口加载摘要模块", () => {
  const [view] = applyFileChangeSummaries([{
    id: "diff-empty",
    kind: "event",
    label: "代码变更",
    text: "本轮生成了代码变更",
    details: [{ title: "Diff 详情", body: "" }],
  }]);
  const source = readConsoleCoreJs();
  const html = readFileSync(
    new URL("./console-assets/index.html", import.meta.url),
    "utf8",
  );

  assert.equal(view?.text, "文件变更");
  assert.match(source, /applyFileChangeSummaries\(sessionMessageViews\(/);
  assert.match(
    source,
    /console-file-change-summary\.js\?v=console-file-change-labels-20260929/,
  );
  assert.match(
    html,
    /console\.js\?v=[^"']*console-file-change-labels-20260929/,
  );
});
