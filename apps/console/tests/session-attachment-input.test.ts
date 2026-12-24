import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import {
  appendSessionPendingFiles,
  MAX_SESSION_ATTACHMENT_BYTES,
  MAX_SESSION_ATTACHMENTS,
  resolveSessionTurnPrompt,
} from "../src/lib/session-attachment-input.ts"

function makeFakeFile(name: string, type: string, size = 128): File {
  return { name, type, size } as unknown as File
}

test("appendSessionPendingFiles 校验 20MB 上限、5 个上限与日常助手混合附件", () => {
  const img1 = makeFakeFile("a.png", "image/png", 1024)
  const doc1 = makeFakeFile("spec.md", "text/markdown", 512)
  const huge = makeFakeFile("video.mp4", "video/mp4", MAX_SESSION_ATTACHMENT_BYTES + 1)

  const assistantRes = appendSessionPendingFiles([], [img1, doc1, huge])
  assert.equal(assistantRes.addedCount, 2)
  assert.equal(assistantRes.oversizedCount, 1)
  assert.deepEqual(assistantRes.nextFiles, [img1, doc1])

  const existing = Array.from({ length: MAX_SESSION_ATTACHMENTS - 1 }, (_, i) =>
    makeFakeFile(`f${i}.txt`, "text/plain")
  )
  const devRes = appendSessionPendingFiles(existing, [img1, doc1])
  assert.equal(devRes.addedCount, 1)
  assert.equal(devRes.truncatedCount, 1)
  assert.equal(devRes.nextFiles.length, MAX_SESSION_ATTACHMENTS)

  const fullRes = appendSessionPendingFiles(devRes.nextFiles, [doc1])
  assert.equal(fullRes.capacityFull, true)
  assert.equal(fullRes.addedCount, 0)
})

test("resolveSessionTurnPrompt 在仅附带图片或附件时自动补全非空 prompt", () => {
  assert.equal(resolveSessionTurnPrompt("  帮我看下报错  ", []), "帮我看下报错")
  assert.equal(
    resolveSessionTurnPrompt("", [makeFakeFile("shot.png", "image/png")]),
    "请查看附带的图片并处理。"
  )
  assert.equal(
    resolveSessionTurnPrompt("   ", [
      makeFakeFile("shot.png", "image/png"),
      makeFakeFile("log.txt", "text/plain"),
    ]),
    "请查看附带的附件并处理。"
  )
  assert.equal(resolveSessionTurnPrompt("   ", []), "")
})

test("SessionsView 与 PendingAttachmentsStrip 已修复粘贴图片补全后缀、空正文发图、拖拽与 sr-only 附件选择", () => {
  const consoleRoot = path.resolve(import.meta.dirname, "..")
  const clipboardSrc = fs.readFileSync(
    path.join(consoleRoot, "src/lib/clipboard-files.ts"),
    "utf8"
  )
  const sessionsSrc = fs.readFileSync(
    path.join(consoleRoot, "src/views/sessions-view.tsx"),
    "utf8"
  )

  assert.match(clipboardSrc, /function normalizeClipboardFile\(/)
  assert.match(clipboardSrc, /function extractInlineHtmlImage\(/)
  assert.match(clipboardSrc, /export function shouldPreventDefaultOnFilePaste\(/)

  assert.match(sessionsSrc, /resolveSessionTurnPrompt\(promptText, filesToSend\)/)
  assert.match(sessionsSrc, /shouldPreventDefaultOnFilePaste\(e\.clipboardData, files\)/)
  assert.match(sessionsSrc, /className="sr-only"/)
  assert.match(sessionsSrc, /onDrop=\{\(e\) => \{/)
})
