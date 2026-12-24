import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import {
  extractComposerUrls,
  MAX_URL_SCAN_CHARS,
  splitTextWithHttpUrls,
} from "../src/lib/composer-urls.ts"
import {
  formatDroppedFolderPath,
  insertPathsAtSelection,
  resolveDropPayload,
} from "../src/lib/desktop-folder-drop.ts"

const CONSOLE_ROOT = path.resolve(import.meta.dirname, "..")

test("extractComposerUrls 自动去重、限显前 5 条、清理中英文标点并拦截危险协议", () => {
  const text = [
    "请看 https://example.com/docs/a?x=1，",
    "还有 https://example.com/docs/a?x=1（重复），",
    "百科 https://en.wikipedia.org/wiki/Foo_(bar))。",
    "忽略 javascript:alert(1) 和 file:///etc/passwd 与 ftp://1.2.3.4",
    "3: https://three.test/1",
    "4: http://localhost:8787/console/",
    "5: https://five.test/ok",
    "6: https://six.test/overflow",
  ].join(" ")

  const items = extractComposerUrls(text)
  assert.equal(items.length, 5)
  assert.deepEqual(
    items.map((x) => x.href),
    [
      "https://example.com/docs/a?x=1",
      "https://en.wikipedia.org/wiki/Foo_(bar)",
      "https://three.test/1",
      "http://localhost:8787/console/",
      "https://five.test/ok",
    ]
  )
})

test("extractComposerUrls 与 splitTextWithHttpUrls 对超长文本设置扫描上限且不截断消息原文", () => {
  const head = "看这里 https://a.test/1 "
  const padding = "x".repeat(MAX_URL_SCAN_CHARS + 500)
  const tailUrl = " https://tail.test/ignored-in-scan"
  const fullText = `${head}${padding}${tailUrl}`

  const extracted = extractComposerUrls(fullText)
  assert.deepEqual(
    extracted.map((x) => x.href),
    ["https://a.test/1"]
  )

  const segments = splitTextWithHttpUrls(fullText)
  assert.equal(segments.map((s) => s.text).join(""), fullText)
  assert.equal(segments[1]?.type, "url")
})

test("formatDroppedFolderPath 与 insertPathsAtSelection 正确包裹空格路径并在光标处多目录拼接", () => {
  assert.equal(formatDroppedFolderPath("/Users/demo/project"), "/Users/demo/project")
  assert.equal(
    formatDroppedFolderPath("C:\\Work\\My App"),
    '"C:\\Work\\My App"'
  )

  const res = insertPathsAtSelection(
    "请帮我看下目录和代码",
    7,
    7,
    ["/Users/demo/app one", "/Users/demo/core"]
  )
  assert.equal(
    res.nextDraft,
    '请帮我看下目录 "/Users/demo/app one" /Users/demo/core 和代码'
  )
  assert.equal(
    res.nextCaret,
    '请帮我看下目录 "/Users/demo/app one" /Users/demo/core'.length
  )
})

test("resolveDropPayload 仅在 Desktop 桥接存在且为目录时提取真实路径，Web 端与普通文件保持原样", () => {
  const dirFile = { name: "my-dir" } as File
  const normalFile = { name: "note.png" } as File
  const dt = {
    files: [dirFile, normalFile],
    items: [
      {
        kind: "file",
        getAsFile: () => dirFile,
        webkitGetAsEntry: () => ({ isDirectory: true }),
      },
      {
        kind: "file",
        getAsFile: () => normalFile,
        webkitGetAsEntry: () => ({ isDirectory: false }),
      },
    ],
  }

  // Web 端（无 Desktop 桥接）完全保持现状
  const webDrop = resolveDropPayload(dt, null)
  assert.deepEqual(webDrop.folderPaths, [])
  assert.equal(webDrop.attachmentFiles.length, 2)

  // Desktop 端拦截目录插入路径，同时保留普通文件附件上传
  const desktopDrop = resolveDropPayload(dt, {
    getPathForFile: (f) => (f === dirFile ? "/Users/demo/my folder" : "/Users/demo/note.png"),
  })
  assert.deepEqual(desktopDrop.folderPaths, ["/Users/demo/my folder"])
  assert.deepEqual(desktopDrop.attachmentFiles, [normalFile])
})

test("三端输入栏已接入 URL 识别胶囊与 Desktop 文件夹拖入，且群消息用户正文自动渲染裸外链", () => {
  const sessionsSrc = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/views/sessions-view.tsx"),
    "utf8"
  )
  const taskbotsSrc = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/views/taskbots-view.tsx"),
    "utf8"
  )
  const botgroupsSrc = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/views/botgroups-view.tsx"),
    "utf8"
  )
  const mentionUiSrc = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/components/botgroup-mention-ui.tsx"),
    "utf8"
  )

  for (const src of [sessionsSrc, taskbotsSrc, botgroupsSrc]) {
    assert.match(src, /<ComposerUrlStrip text=\{draft\} \/>/)
    assert.match(src, /resolveDropPayload\(e\.dataTransfer\)/)
    assert.match(src, /applyFolderPathsToTextarea\(/)
  }

  assert.match(mentionUiSrc, /splitTextWithHttpUrls/)
  assert.match(mentionUiSrc, /BotGroupUserMessageContent[\s\S]*renderPlainSegmentWithUrls/)
})
