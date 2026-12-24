import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import {
  buildAncestorPaths,
  flattenLazyFileTree,
  type LazyTreeEntry,
} from "../src/lib/lazy-file-tree.ts"
import { buildSplitDiffRows, parseDiffLines } from "../src/lib/code-diff.ts"

const CONSOLE_ROOT = path.resolve(import.meta.dirname, "..")

test("buildAncestorPaths 正确拆解深层文件路径的所有父目录", () => {
  assert.deepEqual(buildAncestorPaths("README.md"), [])
  assert.deepEqual(buildAncestorPaths("/apps/console/src/App.tsx"), [
    "apps",
    "apps/console",
    "apps/console/src",
  ])
})

test("flattenLazyFileTree 支持原地展开、保留折叠缓存、空目录与截断/异常态并防止入环死循环", () => {
  const srcDir: LazyTreeEntry = { path: "src", name: "src", type: "directory" }
  const emptyDir: LazyTreeEntry = { path: "empty", name: "empty", type: "directory" }
  const errDir: LazyTreeEntry = { path: "broken", name: "broken", type: "directory" }
  const appFile: LazyTreeEntry = { path: "src/app.ts", name: "app.ts", type: "file" }

  const childrenByPath: Record<string, LazyTreeEntry[]> = {
    "": [srcDir, emptyDir, errDir],
    src: [appFile, srcDir], // 故意包含自身环引用验证 visited 保护
    empty: [],
  }

  const rows = flattenLazyFileTree({
    childrenByPath,
    expandedPaths: new Set(["src", "empty", "broken"]),
    loadingPaths: new Set(),
    errorsByPath: { broken: "permission denied" },
    truncatedByPath: { src: true },
  })

  assert.equal(rows[0]?.kind, "entry")
  assert.equal(rows[1]?.kind, "entry")
  if (rows[1]?.kind === "entry") {
    assert.equal(rows[1].depth, 1)
    assert.equal(rows[1].entry.path, "src/app.ts")
  }
  // 环引用子目录本身仍可出现一次但不再递归展开死循环
  assert.ok(rows.some((r) => r.kind === "truncated" && r.parentPath === "src"))
  assert.ok(rows.some((r) => r.kind === "empty" && r.parentPath === "empty"))
  assert.ok(
    rows.some(
      (r) => r.kind === "error" && r.parentPath === "broken" && r.message === "permission denied"
    )
  )
})

test("parseDiffLines 与 buildSplitDiffRows 正确解析 hunk 行号、成对增删对齐与 hunk 内 +++/--- 代码行", () => {
  const sampleDiff = [
    "diff --git a/doc.md b/doc.md",
    "index 1111111..2222222 100644",
    "--- a/doc.md",
    "+++ b/doc.md",
    "@@ -10,4 +10,5 @@",
    " title",
    "---- old rule",
    "-old line",
    "++++ new rule",
    "+new line 1",
    "+new line 2",
    " tail",
  ].join("\n")

  const unified = parseDiffLines(sampleDiff, { cursor: 0 })
  assert.equal(unified[2]?.kind, "meta")
  assert.equal(unified[3]?.kind, "meta")
  // hunk 内部以 --- / +++ 开头的代码行不得误判为 meta 文件头
  assert.equal(unified[6]?.kind, "delete")
  assert.equal(unified[6]?.text, "--- old rule")
  assert.equal(unified[6]?.oldLine, 11)
  assert.equal(unified[8]?.kind, "add")
  assert.equal(unified[8]?.text, "+++ new rule")
  assert.equal(unified[8]?.newLine, 11)

  const split = buildSplitDiffRows(unified)
  const pairs = split.filter((r) => r.kind === "pair")
  assert.equal(pairs.length, 5)

  // 第 1 行 context: 10 vs 10
  assert.deepEqual(pairs[0]?.left, { kind: "context", lineNumber: 10, text: "title" })
  assert.deepEqual(pairs[0]?.right, { kind: "context", lineNumber: 10, text: "title" })

  // 删除 2 行对齐新增 3 行的前 2 行，第 3 行左侧补空占位
  assert.deepEqual(pairs[1]?.left, { kind: "delete", lineNumber: 11, text: "--- old rule" })
  assert.deepEqual(pairs[1]?.right, { kind: "add", lineNumber: 11, text: "+++ new rule" })
  assert.deepEqual(pairs[2]?.left, { kind: "delete", lineNumber: 12, text: "old line" })
  assert.deepEqual(pairs[2]?.right, { kind: "add", lineNumber: 12, text: "new line 1" })
  assert.deepEqual(pairs[3]?.left, { kind: "empty", lineNumber: null, text: "" })
  assert.deepEqual(pairs[3]?.right, { kind: "add", lineNumber: 13, text: "new line 2" })
  assert.deepEqual(pairs[4]?.left, { kind: "context", lineNumber: 13, text: "tail" })
  assert.deepEqual(pairs[4]?.right, { kind: "context", lineNumber: 14, text: "tail" })
})

test("分页续接（cursor > 0）传入 oldLineStart / newLineStart 后连续还原双栏行号", () => {
  const chunk = ["-removed", "+added", " keep", "\\ No newline at end of file"].join("\n")
  const unified = parseDiffLines(chunk, {
    cursor: 300,
    oldLineStart: 120,
    newLineStart: 135,
  })
  assert.equal(unified[0]?.kind, "delete")
  assert.equal(unified[0]?.oldLine, 120)
  assert.equal(unified[1]?.kind, "add")
  assert.equal(unified[1]?.newLine, 135)
  assert.equal(unified[2]?.kind, "context")
  assert.equal(unified[2]?.oldLine, 121)
  assert.equal(unified[2]?.newLine, 136)

  const split = buildSplitDiffRows(unified)
  assert.equal(split[0]?.kind, "pair")
  if (split[0]?.kind === "pair") {
    assert.equal(split[0].left.lineNumber, 120)
    assert.equal(split[0].right.lineNumber, 135)
  }
  assert.equal(split[2]?.kind, "no_newline")
})

test("文件树与双排 Diff 组件已在所有约定入口接入并保持纯前端契约", () => {
  const entityFilesSrc = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/components/entity-files-sheet.tsx"),
    "utf8",
  )
  const workspaceFilesSrc = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/components/workspace-files-sheet.tsx"),
    "utf8",
  )
  const gitSheetSrc = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/components/workspace-git-sheet.tsx"),
    "utf8",
  )
  const sessionsViewSrc = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/views/sessions-view.tsx"),
    "utf8",
  )
  const sessionsApiSrc = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/lib/sessions-api.ts"),
    "utf8",
  )

  for (const src of [entityFilesSrc, workspaceFilesSrc]) {
    assert.match(src, /useLazyFileTree/)
    assert.match(src, /<LazyFileTree/)
    assert.match(src, /aria-label="全部折叠"/)
  }

  for (const src of [gitSheetSrc, sessionsViewSrc]) {
    assert.match(src, /w-\[min\(96vw,90rem\)\] gap-0 p-0 sm:max-w-\[90rem\]/)
    assert.match(src, /<DiffViewModeToggle/)
    assert.match(src, /<CodeDiffViewer/)
    assert.match(src, /oldLineStart=\{/)
    assert.match(src, /newLineStart=\{/)
  }

  assert.match(sessionsApiSrc, /oldLineStart\?:\s*number/)
  assert.match(sessionsApiSrc, /newLineStart\?:\s*number/)
})
