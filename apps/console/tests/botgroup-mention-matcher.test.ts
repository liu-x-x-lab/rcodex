import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import {
  applyMentionSelectionAtCaret,
  mentionDeletion,
  normalizeMentionDraft,
  plainMentionPaste,
  serializeMentionParts,
  shouldQueryMention,
  buildBotGroupMentionMatcher,
  extractInlineCodeMentionToken,
  extractMentionTriggerAtCaret,
  findMentionMatchesInText,
  isAllMentionToken,
  type BotGroupMentionTarget,
} from "../src/lib/botgroup-mention-matcher.ts"
import { resolveGroupMemberByToken } from "../src/lib/botgroup-delegation.ts"

const CONSOLE_ROOT = path.resolve(import.meta.dirname, "..")

const MEMBERS: BotGroupMentionTarget[] = [
  { botId: "pm", handle: "pm", name: "产品经理 · PM" },
  { botId: "pm-short", handle: "pm-lead", name: "产品经理" },
  { botId: "be", handle: "backend", name: "资深后端开发工程师 · Backend" },
  { botId: "arch", handle: "rd-lead", name: "架构师 Lead-nmb" },
  { botId: "ui", handle: "ui", name: "UI 视觉与设计系统专家" },
]

test("支持空格与中点 · 全称识别及标点前置边界", () => {
  const matcher = buildBotGroupMentionMatcher(MEMBERS)
  const text = "请 @产品经理 · PM 和,@资深后端开发工程师 · Backend 协助:@架构师 Lead-nmb 看看，谢谢@UI 视觉与设计系统专家。"
  const matches = findMentionMatchesInText(text, matcher)
  assert.deepEqual(
    matches.map((m) => m.token),
    ["产品经理 · PM", "资深后端开发工程师 · Backend", "架构师 Lead-nmb", "UI 视觉与设计系统专家"]
  )
  for (const m of matches) {
    assert.ok(resolveGroupMemberByToken(m.token, MEMBERS as never))
  }
})

test("长短名包含冲突按长度降序优先匹配全称，并防 ASCII 右侧词边界误截断", () => {
  const matcher = buildBotGroupMentionMatcher(MEMBERS)

  // 长全称“产品经理 · PM”优先于短名“产品经理”
  const conflictMatches = findMentionMatchesInText("@产品经理 · PM 与 @产品经理 同行", matcher)
  assert.deepEqual(
    conflictMatches.map((m) => m.token),
    ["产品经理 · PM", "产品经理"]
  )

  // @pm 与 @pm-lead 及未注册 @pm2 / @产品经理 · PM2 防前缀误截断
  const boundaryMatches = findMentionMatchesInText(
    "通知 @pm-lead 和 @pm2 还有 @产品经理 · PM2 以及 @ui-design",
    matcher
  )
  // @pm-lead 精准命中；@pm2/@ui-design 会回落短 token 但反查不到成员，绝不能错截成 @pm 或 @ui
  assert.equal(boundaryMatches[0]?.token, "pm-lead")
  assert.ok(!boundaryMatches.some((m) => m.token === "pm" || m.token === "ui"))
  assert.equal(resolveGroupMemberByToken("pm2", MEMBERS as never), undefined)
  assert.equal(resolveGroupMemberByToken("ui-design", MEMBERS as never), undefined)
  assert.ok(!boundaryMatches.some((m) => m.token === "产品经理 · PM"))
})

test("排除邮箱及连续 @@ 等非法前置场景，并支持全员广播别名", () => {
  const matcher = buildBotGroupMentionMatcher(MEMBERS)
  const text = "联系 foo@bar.com、u+1@ui.dev、a.b@pm 或 @@pm，但要通知 @全体成员 和 @all"
  const matches = findMentionMatchesInText(text, matcher)
  assert.deepEqual(
    matches.map((m) => m.token),
    ["全体成员", "all"]
  )
  assert.equal(isAllMentionToken("全体成员"), true)
  assert.equal(isAllMentionToken("all"), true)
})

test("仅放宽纯单个 @成员 行内反引号，严禁误伤普通代码片段与超长文本", () => {
  assert.equal(
    extractInlineCodeMentionToken("@资深后端开发工程师 · Backend"),
    "资深后端开发工程师 · Backend"
  )
  assert.equal(extractInlineCodeMentionToken("@产品经理 · PM"), "产品经理 · PM")
  assert.equal(extractInlineCodeMentionToken("const x = '@pm'"), null)
  assert.equal(extractInlineCodeMentionToken("@pm\n@ui"), null)
  assert.equal(extractInlineCodeMentionToken(`@${"a".repeat(70)}`), null)

  const mdSource = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/components/markdown-content.tsx"),
    "utf8"
  )
  const mentionUiSource = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/components/botgroup-mention-ui.tsx"),
    "utf8"
  )
  const botGroupsViewSource = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/views/botgroups-view.tsx"),
    "utf8"
  )

  // 正文与输入发送共用一套确定性匹配函数，代码块保持 InsidePreContext 隔离
  assert.match(mdSource, /InsidePreContext/)
  assert.match(mdSource, /if \(!insidePre && renderMentionToken\)/)
  assert.match(mdSource, /findMentionMatchesInText/)
  assert.match(mentionUiSource, /findMentionMatchesInText/)
  assert.match(botGroupsViewSource, /mentionMatcher=\{activeGroupMentionMatcher\}/)

  // 行内胶囊高度严控 19px 且居中偏移，不撑高正文行高
  assert.match(mentionUiSource, /h-\[19px\][\s\S]*align-\[-0\.2em\]/)
  assert.match(mentionUiSource, /size-3\.5 rounded-\[3px\]/)
})

test("输入栏 @ 触发支持字符前与句中光标插入，候选列表支持键盘滚动跟随，执行流水显示时间与完成标记", () => {
  // 在已有字符最前面或中文字符前输入 @ 均可正常触发
  assert.deepEqual(extractMentionTriggerAtCaret("@帮我看下", 1), { atIndex: 0, query: "" })
  assert.deepEqual(extractMentionTriggerAtCaret("请@架构帮我看下", 4), { atIndex: 1, query: "架构" })
  assert.equal(extractMentionTriggerAtCaret("foo@bar 帮我看下", 7), null)
  assert.equal(extractMentionTriggerAtCaret("@ops 帮我看下", 5), null)

  // 光标中间选中成员后原地替换，保留右侧后缀文本并更新光标位
  const replaced = applyMentionSelectionAtCaret("请@架构帮我看下", 4, "架构师 Lead-nmb")
  assert.equal(replaced.nextDraft, "请@架构师 Lead-nmb 帮我看下")
  assert.equal(replaced.nextCaret, "请@架构师 Lead-nmb ".length)

  const inserted = applyMentionSelectionAtCaret("帮我看下", 0, "pm")
  assert.equal(inserted.nextDraft, "@pm 帮我看下")
  assert.equal(inserted.nextCaret, 4)

  const botGroupsViewSource = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/views/botgroups-view.tsx"),
    "utf8"
  )
  assert.match(botGroupsViewSource, /extractMentionTriggerAtCaret/)
  assert.match(botGroupsViewSource, /applyMentionSelectionAtCaret/)
  assert.match(botGroupsViewSource, /data-mention-active=/)
  assert.match(botGroupsViewSource, /mentionNavByKeyboardRef/)
  assert.match(botGroupsViewSource, /mentionLastPointerRef/)
  assert.match(botGroupsViewSource, /listEl\.scrollTop/)
  assert.match(botGroupsViewSource, /onWheel=\{\(\) => \{\s*mentionNavByKeyboardRef\.current = false/)
  assert.match(botGroupsViewSource, /w-fit min-w-\[260px\] max-w-\[min\(420px,100%\)\]/)
  assert.doesNotMatch(botGroupsViewSource, /\{item\.focus && \(/)
  assert.doesNotMatch(botGroupsViewSource, /AtSignIcon/)

  const traceBlockSource = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/components/session-trace-block.tsx"),
    "utf8"
  )
  assert.match(traceBlockSource, /formatTraceClockTime/)
  assert.match(traceBlockSource, /<CheckCircle2Icon className="text-success" \/>/)
  assert.match(traceBlockSource, /<AlertCircleIcon className="text-destructive" \/>/)
  assert.match(traceBlockSource, /hasError \? "失败" : "已完成"/)

  const traceUtilsSource = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/components/trace-step-utils.tsx"),
    "utf8"
  )
  assert.match(traceUtilsSource, /TraceStepStatusIcon/)
  assert.match(traceUtilsSource, /TraceStepClockText/)
  assert.match(traceUtilsSource, /TraceLiveStepRow/)
  assert.match(traceUtilsSource, /<CheckCircle2Icon className="text-success" \/>/)

  const traceStepSource = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/components/session-trace-step.tsx"),
    "utf8"
  )
  assert.match(traceStepSource, /<TraceStepStatusIcon status=\{normalizedStatus\} \/>/)
  assert.match(traceStepSource, /<TraceStepClockText time=\{stepTime\} \/>/)

  const taskbotsViewSource = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/views/taskbots-view.tsx"),
    "utf8"
  )
  const mentionUiSource = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/components/botgroup-mention-ui.tsx"),
    "utf8"
  )
  assert.match(taskbotsViewSource, /<TraceLiveStepRow/)
  assert.match(mentionUiSource, /<TraceLiveStepRow/)
})

test("选人、带空格退格、向前删除和跨标签选区保持正文", () => {
  const inserted = applyMentionSelectionAtCaret("请@pm检查", 4, MEMBERS[0].name)
  const text = inserted.nextDraft + " @全体成员"
  const spans = findMentionMatchesInText(text, buildBotGroupMentionMatcher(MEMBERS))
  assert.equal(spans.length, 2)
  assert.deepEqual(mentionDeletion(text, inserted.nextCaret, inserted.nextCaret, true, spans),
    { text: "请检查 @全体成员", caret: 1 })
  assert.deepEqual(mentionDeletion(text, 1, 1, false, spans), { text: "请 检查 @全体成员", caret: 1 })
  assert.deepEqual(mentionDeletion(text, 2, text.length - 1, true, spans), { text: "请", caret: 1 })
  assert.equal(mentionDeletion(text, 0, 0, true, spans), null)
})

test("仅主动输入开启候选，组合、粘贴、退格暴露旧 @ 均不弹窗", () => {
  assert.equal(shouldQueryMention("", "@", 1, false, "insertText", false), true)
  assert.equal(shouldQueryMention("@", "@p", 2, true, "insertText", false), true)
  assert.equal(shouldQueryMention("@p", "@", 1, true, "deleteContentBackward", false), false)
  assert.equal(shouldQueryMention("", "@", 1, false, "insertFromPaste", false), false)
  assert.equal(shouldQueryMention("", "@", 1, false, "insertCompositionText", true), false)
})

test("粘贴仅读纯文本并标准化换行，别名回填后按昵称发送并去重 handle", () => {
  assert.equal(normalizeMentionDraft("请\r\n@pm\u00a0@all"), "请\n@pm @all")
  const plain = plainMentionPaste({ getData: type => type === "text/plain"
    ? "请\r\n@pm\u00a0@all @pm" : "<b>外部样式</b>" })
  assert.equal(plain, "请\n@pm @all @pm")
  const spans = findMentionMatchesInText(plain, buildBotGroupMentionMatcher(MEMBERS))
  const parts = spans.flatMap(({ token }) => {
    const member = resolveGroupMemberByToken(token, MEMBERS)
    return [{ label: member?.name ?? "全体成员", handle: member?.handle ?? "all" }, " "]
  })
  assert.deepEqual(serializeMentionParts(["请\n\u00a0", ...parts]), {
    content: "请\n @产品经理 · PM @全体成员 @产品经理 · PM ", handles: ["pm", "all"],
  })
})

test("带 NBSP 的外部草稿不会让提及输入框重复触发布局更新", async (ctx) => {
  const { GlobalRegistrator } = await import("@happy-dom/global-registrator")
  const { createServer } = await import("vite")
  const { fileURLToPath } = await import("node:url")
  const reactPlugin = (await import("@vitejs/plugin-react")).default
  const server = await createServer({
    configFile: false,
    root: fileURLToPath(new URL("../", import.meta.url)),
    plugins: [reactPlugin()],
    resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  GlobalRegistrator.register()
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true)
  const { act, createElement } = await import("react")
  const { createRoot } = await import("react-dom/client")
  const errors: unknown[] = []
  const host = document.body.appendChild(document.createElement("div"))
  const root = createRoot(host, { onUncaughtError: error => errors.push(error) })
  ctx.after(async () => {
    await act(async () => root.unmount())
    await server.close()
    Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT")
    await GlobalRegistrator.unregister()
  })
  const { BotGroupMentionComposerInput } = await server.ssrLoadModule(
    "/src/components/botgroup-mention-composer-input.tsx"
  )
  await act(async () => {
    root.render(createElement(BotGroupMentionComposerInput, {
      members: [],
      value: "外部\u00a0草稿",
      querying: false,
      placeholder: "发送消息",
      className: "",
      onChange: () => {},
      onDismiss: () => {},
      onPaste: () => {},
      onKeyDown: () => {},
    }))
  })
  assert.deepEqual(errors, [])
  assert.equal(host.querySelector('[contenteditable="true"]')?.textContent, "外部 草稿")
})

test("头像快速提及保留未输入完的 @ 与光标后的原文，顺次插入不同角色", () => {
  const first = applyMentionSelectionAtCaret("先@未完后文", 4, MEMBERS[0].name, false)
  assert.equal(first.nextDraft, "先@未完 @产品经理 · PM 后文")
  const second = applyMentionSelectionAtCaret(first.nextDraft, first.nextCaret, MEMBERS[4].name, false)
  assert.equal(second.nextDraft, "先@未完 @产品经理 · PM @UI 视觉与设计系统专家 后文")
  assert.equal(second.nextDraft.slice(second.nextCaret), "后文")
})
