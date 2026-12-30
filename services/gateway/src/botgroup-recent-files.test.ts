import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { extractHandoverCapsuleFromTurn } from "./botgroup/botgroup-session-audit.js";
import type { SessionTimelineEntry } from "./session-history.js";

async function createWorkspace(t: TestContext, files: string[]): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-recent-files-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  for (const file of files) {
    await fs.mkdir(path.dirname(path.join(dir, file)), { recursive: true });
    await fs.writeFile(path.join(dir, file), "");
  }
  return dir;
}

function outputEvent(eventType: string, jsonPayload: Record<string, unknown>): SessionTimelineEntry {
  return {
    message: {
      type: "session-output",
      sessionId: "s",
      timestamp: "2026-12-21T00:00:00.000Z",
      payload: { sessionId: "s", stream: "event", eventType, jsonPayload },
    },
  } as unknown as SessionTimelineEntry;
}

const codexCommand = (command: string, extra: Record<string, unknown> = {}) =>
  outputEvent("item/completed", { item: { type: "commandExecution", id: "c", command, exitCode: 0, ...extra } });
const claudeTool = (payload: Record<string, unknown>) =>
  outputEvent("claude-code/toolSnapshot", { itemId: "i", turnId: "t", status: "completed", ...payload });

function recentFiles(turnEvents: SessionTimelineEntry[], workspacePath?: string): string[] {
  return extractHandoverCapsuleFromTurn({
    turnEvents,
    finalReplyText: "完成",
    updatedAt: "2026-12-21T00:00:00.000Z",
    ...(workspacePath ? { workspacePath } : {}),
  }).recentFiles;
}

test("Codex 只用 shell 操作文件时，从命令中识别工作区内真实存在的文件", async (t) => {
  const workspace = await createWorkspace(t, ["AGENTS.md", "gw/src/store.ts", "gw/src/routes/session.ts", "docs/说明.md"]);
  assert.deepEqual(recentFiles([
    codexCommand(`/bin/bash -lc "sed -n '1,20p' docs/说明.md; cat missing.ts"`),
    codexCommand(`/bin/bash -lc "cd gw/src; sed -n '1,60p' routes/session.ts; python3 - <<'PY'\np='store.ts'\ns=open(p).read()\nPY"`),
  ], workspace), ["gw/src/store.ts", "gw/src/routes/session.ts", "docs/说明.md"]);
});

test("Claude 工具快照中的读写路径与 bash 命令都能识别", async (t) => {
  const workspace = await createWorkspace(t, ["src/a.ts", "src/b.ts"]);
  assert.deepEqual(recentFiles([
    claudeTool({ toolName: "bash", command: "git diff -- src/a.ts | head -40" }),
    claudeTool({ toolName: "edit", path: path.join(workspace, "src/b.ts"), fileChanged: true }),
    claudeTool({ toolName: "write", path: "/data/deliverables/方案.md", fileChanged: true }),
  ], workspace), ["/data/deliverables/方案.md", "src/b.ts", "src/a.ts"]);
});

test("同一文件的绝对与相对路径合并，命令中的通配符、变量、目录和工作区外文件不计入", async (t) => {
  const workspace = await createWorkspace(t, ["src/a.ts", "src/b.test.ts", "node_modules/pkg/index.js", "run.log"]);
  const outside = await createWorkspace(t, ["secret.txt"]);
  assert.deepEqual(recentFiles([
    outputEvent("item/completed", {
      item: { type: "dynamicToolCall", kind: "edit", title: "File src/a.ts", changes: [{ path: path.join(workspace, "src/a.ts") }] },
    }),
    codexCommand(`cat src/*.test.ts "$D/run.log" run.log node_modules/pkg/index.js ${outside}/secret.txt ../secret.txt; ls src`),
  ], workspace), ["src/a.ts"]);
});

test("以命令自带 cwd 解析相对路径；未提供工作区时沿用原有路径提取", async (t) => {
  const workspace = await createWorkspace(t, ["gw/index.ts"]);
  const event = codexCommand("cat index.ts", { cwd: path.join(workspace, "gw") });
  assert.deepEqual(recentFiles([event], workspace), ["gw/index.ts"]);
  assert.deepEqual(recentFiles([event]), ["index.ts"]);
});

test("保留数组命令与补丁中的删除路径，支持引号中的空格", async t => {
  const workspace = await createWorkspace(t, ["my notes.md"]);
  assert.deepEqual(recentFiles([
    outputEvent("item/completed", { item: { type: "commandExecution", command: ["cat", "src/a.ts"] } }),
    codexCommand("apply_patch <<'PATCH'\n*** Delete File: old.ts\nPATCH"),
    codexCommand('cat "my notes.md"'),
  ], workspace), ["my notes.md", "old.ts", "src/a.ts"]);
});

test("不收录经目录链接指向工作区外的文件", async t => {
  const workspace = await createWorkspace(t, []);
  const outside = await createWorkspace(t, ["private.md"]);
  await fs.symlink(outside, path.join(workspace, "linked"), "junction");
  assert.deepEqual(recentFiles([codexCommand("cat linked/private.md")], workspace), []);
});

test("同一回合的多条命令共用文件核对预算，仍保留明确工具路径", async t => {
  const workspace = await createWorkspace(t, ["older.ts"]);
  const noise = Array.from({ length: 60 }, (_, i) => codexCommand("cat missing" + i + ".ts"));
  assert.deepEqual(recentFiles([claudeTool({ path: "edit.ts" }), codexCommand("cat older.ts"), ...noise], workspace), ["edit.ts"]);
});
