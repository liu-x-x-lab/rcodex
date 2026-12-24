import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { gatewayApi } from "../src/lib/gateway-api.ts"
import { mergeTaskBotTailMessages } from "../src/lib/taskbot-chat-window.ts"
import {
  buildChatAttachmentDispatchRefs,
  buildDispatchToGroupInput,
  buildDisplayDispatchAttachments,
  createDispatchIdempotencyKey,
  formatGroupDispatchAttachmentLabel,
  formatTaskBotGroupDispatchError,
  rankDispatchTargetGroups,
  resolveDispatchTargetMembers,
  toggleDispatchMention,
} from "../src/lib/taskbot-group-dispatch.ts"

const CONSOLE_ROOT = path.resolve(import.meta.dirname, "..")

test("taskbot-group-dispatch 正确格式化附件、成员与去重提及，不暴露英文 handle", () => {
  assert.equal(
    formatGroupDispatchAttachmentLabel({ source: "workspace", path: "docs/specs/proposal.md" }),
    "proposal.md"
  )
  assert.equal(
    formatGroupDispatchAttachmentLabel(
      { source: "chat_attachment", attachmentId: "att_1" },
      [
        {
          id: "att_1",
          kind: "file",
          originalName: "产品方案.pdf",
          mimeType: "application/pdf",
          size: 1024,
        },
      ]
    ),
    "产品方案.pdf"
  )
  assert.equal(
    formatGroupDispatchAttachmentLabel({ source: "chat_attachment", attachmentId: "att_missing" }),
    "对话附件"
  )

  const display = buildDisplayDispatchAttachments(
    [
      { source: "workspace", path: "outputs/summary.md" },
      { source: "chat_attachment", attachmentId: "att_1" },
    ],
    [
      {
        id: "att_1",
        kind: "image",
        originalName: "diagram.png",
        mimeType: "image/png",
        size: 512,
      },
    ]
  )
  assert.deepEqual(
    display.map((d) => d.label),
    ["summary.md", "diagram.png"]
  )

  assert.deepEqual(
    buildChatAttachmentDispatchRefs([
      {
        id: "att_9",
        kind: "file",
        originalName: "a.txt",
        mimeType: "text/plain",
        size: 10,
      },
    ]),
    [{ source: "chat_attachment", attachmentId: "att_9" }]
  )

  const members = resolveDispatchTargetMembers({
    groupId: "g1",
    name: "产品研发群",
    memberHandles: ["pm", "claude"],
    members: [
      { handle: "pm", name: "产品经理 · PM", role: "lead" },
      { handle: "claude", name: "资深前端研发工程师 · Frontend", role: "dev" },
      { handle: "pm", name: "产品经理 · PM", role: "lead" },
    ],
    busyCount: 1,
  })
  assert.deepEqual(members, [
    { handle: "pm", name: "产品经理 · PM", role: "lead" },
    { handle: "claude", name: "资深前端研发工程师 · Frontend", role: "dev" },
  ])

  assert.deepEqual(toggleDispatchMention(["pm"], "claude"), ["pm", "claude"])
  assert.deepEqual(toggleDispatchMention(["pm", "claude"], "pm"), ["claude"])

  const key1 = createDispatchIdempotencyKey()
  const key2 = createDispatchIdempotencyKey()
  assert.ok(key1.startsWith("dsp_"))
  assert.notEqual(key1, key2)

  assert.deepEqual(
    buildDispatchToGroupInput({
      proposalId: "prop_1",
      groupId: " g1 ",
      content: " 交付物已整理完毕 ",
      mentions: ["pm", "pm", " claude "],
      attachments: [{ source: "workspace", path: "docs/spec.md" }],
      deliveryMode: "queue",
      sourceMessageId: "msg_1",
      idempotencyKey: "dsp_fixed",
    }),
    {
      proposalId: "prop_1",
      groupId: "g1",
      content: "交付物已整理完毕",
      mentions: ["pm", "claude"],
      attachments: [{ source: "workspace", path: "docs/spec.md" }],
      deliveryMode: "queue",
      sourceMessageId: "msg_1",
      idempotencyKey: "dsp_fixed",
    }
  )
})

test("formatTaskBotGroupDispatchError 屏蔽内部错误码并返回人话提示", () => {
  assert.equal(
    formatTaskBotGroupDispatchError({
      code: "taskbot_group_dispatch_rate_limited",
      status: 429,
      message: "HTTP 429 taskbot_group_dispatch_rate_limited",
    }),
    "投放过于频繁，请稍等一分钟后再试"
  )
  assert.equal(
    formatTaskBotGroupDispatchError({
      code: "taskbot_group_dispatch_file_forbidden",
      status: 403,
      message: "forbidden",
    }),
    "部分文件无权访问，无法投放到协作群"
  )
  assert.equal(
    formatTaskBotGroupDispatchError(new Error("Request failed: taskbot_group_dispatch_unavailable")),
    "投放失败，请稍后重试"
  )
})

test("mergeTaskBotTailMessages 在提案状态变更时刷新消息对象", () => {
  const initial = mergeTaskBotTailMessages([], [
    {
      id: "m1",
      role: "assistant",
      content: "已整理提案",
      groupDispatches: [
        {
          id: "prop_1",
          status: "pending",
          groupId: "g1",
          groupName: "研发群",
          mentions: ["pm"],
          content: "内容",
          attachments: [],
          createdAt: "2026-12-15T07:00:00.000Z",
        },
      ],
    },
  ])
  const updated = mergeTaskBotTailMessages(initial, [
    {
      id: "m1",
      role: "assistant",
      content: "已整理提案",
      groupDispatches: [
        {
          id: "prop_1",
          status: "dispatched",
          groupId: "g1",
          groupName: "研发群",
          mentions: ["pm"],
          content: "内容",
          attachments: [],
          createdAt: "2026-12-15T07:00:00.000Z",
          dispatchedGroupId: "g1",
          dispatchedGroupName: "研发群",
          dispatchedMessageSeq: 4399,
        },
      ],
    },
  ])
  assert.notEqual(updated, initial)
  assert.equal(updated[0]?.groupDispatches?.[0]?.status, "dispatched")
  assert.equal(updated[0]?.groupDispatches?.[0]?.dispatchedMessageSeq, 4399)
})

test("gatewayApi 协作群投放与回传方法与单聊/群侧视图接入契约完整", async () => {
  const originalFetch = globalThis.fetch
  const calls: Array<{ url: string; method: string; body?: string }> = []
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    calls.push({
      url,
      method: init?.method || "GET",
      body: typeof init?.body === "string" ? init.body : undefined,
    })
    if (url.endsWith("/chat/dispatch-groups")) {
      return new Response(JSON.stringify({ ok: true, items: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    }
    if (url.endsWith("/chat/dispatch-to-group")) {
      return new Response(
        JSON.stringify({
          ok: true,
          idempotent: false,
          dispatch: {
            dispatchId: "dsp_1",
            groupId: "g1",
            groupName: "研发群",
            groupMessageId: "gm_1",
            groupMessageSeq: 12,
            routedBotIds: ["pm"],
            steeredBotIds: [],
            attachmentCount: 0,
            createdAt: "2026-12-15T07:00:00.000Z",
          },
        }),
        { status: 202, headers: { "Content-Type": "application/json" } }
      )
    }
    return new Response(
      JSON.stringify({
        ok: true,
        idempotent: false,
        proposal: {
          id: "prop_1",
          status: "cancelled",
          groupId: "g1",
          mentions: [],
          content: "内容",
          attachments: [],
          createdAt: "2026-12-15T07:00:00.000Z",
          cancelledAt: "2026-12-15T07:01:00.000Z",
        },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    )
  }) as typeof fetch

  try {
    await gatewayApi.listTaskBotDispatchGroups("bot-1")
    await gatewayApi.dispatchTaskBotChatToGroup("bot-1", {
      groupId: "g1",
      content: "测试投放",
      mentions: ["pm"],
    })
    await gatewayApi.cancelTaskBotGroupDispatch("bot-1", "prop_1")

    assert.equal(calls.length, 3)
    assert.match(calls[0]!.url, /\/taskbots\/bot-1\/chat\/dispatch-groups$/)
    assert.equal(calls[0]!.method, "GET")
    assert.match(calls[1]!.url, /\/taskbots\/bot-1\/chat\/dispatch-to-group$/)
    assert.equal(calls[1]!.method, "POST")
    assert.deepEqual(JSON.parse(calls[1]!.body!), {
      groupId: "g1",
      content: "测试投放",
      mentions: ["pm"],
    })
    assert.match(calls[2]!.url, /\/taskbots\/bot-1\/chat\/group-dispatches\/prop_1\/cancel$/)
    assert.equal(calls[2]!.method, "POST")
    const options = { groupId: "g1", autoCallback: true, wakeSourceBot: false }
    await gatewayApi.dispatchTaskBotChatToGroup("bot-1", options, "thread-2")
    assert.ok(calls[3]!.url.endsWith("/taskbots/bot-1/chats/thread-2/dispatch-to-group"))
    assert.deepEqual(JSON.parse(calls[3]!.body!), options)
    const payload = { taskId: "t", messageSeq: 32, wakeSourceBot: true }
    await gatewayApi.callbackBotGroupTaskToSource("g1", payload)
    assert.ok(calls[4]!.url.endsWith("/botgroups/g1/task-callback"))
    assert.equal(calls[4]!.method, "POST")
    assert.deepEqual(JSON.parse(calls[4]!.body!), payload)
  } finally {
    globalThis.fetch = originalFetch
  }

  const taskbotsSrc = fs.readFileSync(path.join(CONSOLE_ROOT, "src/views/taskbots-view.tsx"), "utf8")
  const botgroupsSrc = fs.readFileSync(path.join(CONSOLE_ROOT, "src/views/botgroups-view.tsx"), "utf8")
  const botgroupRowSrc = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/components/botgroup-message-row.tsx"),
    "utf8"
  )
  const popoverSrc = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/components/taskbot-group-dispatch-dialog.tsx"),
    "utf8"
  )
  const cardSrc = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/components/taskbot-group-dispatch-card.tsx"),
    "utf8"
  )
  const appSrc = fs.readFileSync(path.join(CONSOLE_ROOT, "src/App.tsx"), "utf8")
  assert.match(taskbotsSrc, /<TaskBotGroupDispatchCards/)
  assert.match(taskbotsSrc, /<TaskBotGroupDispatchPopover/)
  assert.match(taskbotsSrc, /composerAnchorRef/)
  assert.match(taskbotsSrc, /seenDispatchProposalIdsRef/)
  assert.match(taskbotsSrc, /openDispatchPickerForProposal/)
  assert.match(taskbotsSrc, /转发到协作群/)
  assert.match(popoverSrc, /modal=\{false\}/)
  assert.match(popoverSrc, /showBackdrop=\{false\}/)
  assert.match(popoverSrc, /groups\.length > 5/)
  assert.match(popoverSrc, /微调内容 \/ @成员/)
  assert.match(popoverSrc, /deliveryMode:\s*"auto"/)
  assert.doesNotMatch(popoverSrc, /<Dialog|排队追加|智能路由/)
  assert.match(cardSrc, /待转发（点击选群）|（点击选群）/)
  assert.match(botgroupsSrc, /<BotGroupMessageRow/)
  assert.match(botgroupRowSrc, /msg\.meta\?\.dispatchedFrom/)
  assert.match(botgroupRowSrc, /来自单聊/)
  assert.match(appSrc, /onOpenTaskBot=\{handleCreatedBotJump\}/)
})

test("rankDispatchTargetGroups 将 AI 主推荐与候选群置顶并支持简短筛选", () => {
  const groups = [
    { groupId: "g-design", name: "产品设计群", description: "UI/UX", memberHandles: ["ux"], members: [], busyCount: 0 },
    { groupId: "g-ops", name: "运维发布群", description: "线上部署", memberHandles: ["ops"], members: [], busyCount: 1 },
    { groupId: "g-dev", name: "核心研发群", description: "前后端联调", memberHandles: ["dev"], members: [], busyCount: 0 },
  ]
  const ranked = rankDispatchTargetGroups(groups, {
    recommendedGroupId: "g-dev",
    candidateGroupIds: ["g-ops", "g-dev"],
  })
  assert.deepEqual(
    ranked.map((item) => ({
      id: item.group.groupId,
      rec: item.isRecommended,
      primary: item.isPrimaryRecommended,
    })),
    [
      { id: "g-dev", rec: true, primary: true },
      { id: "g-ops", rec: true, primary: false },
      { id: "g-design", rec: false, primary: false },
    ]
  )

  const filtered = rankDispatchTargetGroups(groups, { query: "联调" })
  assert.deepEqual(
    filtered.map((item) => item.group.groupId),
    ["g-dev"]
  )
})

test("选群浮窗连续渲染、缓存刷新、超时重试", async (t) => {
  const { GlobalRegistrator } = await import("@happy-dom/global-registrator")
  const { createServer } = await import("vite")
  const { default: react } = await import("@vitejs/plugin-react")
  const { act, createElement } = await import("react")
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true)
  const server = await createServer({
    root: CONSOLE_ROOT,
    configFile: false,
    plugins: [react()],
    resolve: { alias: { "@": path.resolve(CONSOLE_ROOT, "src") } },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  GlobalRegistrator.register()
  const { createRoot } = await import("react-dom/client")
  const anchorEl = document.body.appendChild(document.createElement("button"))
  const root = createRoot(document.body.appendChild(document.createElement("div")))
  t.after(async () => {
    await act(() => root.unmount())
    await server.close()
    Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT")
    await GlobalRegistrator.unregister()
  })
  const { TaskBotGroupDispatchPopover, createDispatchGroupsLoader } =
    await server.ssrLoadModule("/src/components/taskbot-group-dispatch-dialog.tsx")
  const { gatewayApi: api } = await server.ssrLoadModule("/src/lib/gateway-api.ts")
  const items = [{ groupId: "g", name: "测试群", members: [] }]
  const signals: AbortSignal[] = []
  let resolve!: (value: unknown) => void
  api.listTaskBotDispatchGroups = (_: string, signal: AbortSignal) => {
    signals.push(signal)
    return new Promise((done) => { resolve = done })
  }
  const loadGroups = createDispatchGroupsLoader()
  const render = (open: boolean, cachedGroups?: typeof items) => act(async () => {
    root.render(createElement(TaskBotGroupDispatchPopover, {
      open, botId: "a", loadGroups, cachedGroups,
      target: open ? { draftKey: "k", content: "消息", anchorEl } : null,
      onOpenChange() {}, onGroupsLoaded() {},
    }))
  })
  const skeleton = () => document.querySelector('[data-slot="skeleton"]')
  void loadGroups("b")
  for (let i = 0; i < 6; i++) await render(true)
  assert.equal(signals.length, 1)
  assert.equal(signals[0].aborted, false)
  assert.ok(skeleton())
  await act(async () => resolve({ items }))
  assert.match(document.body.textContent!, /测试群/)
  await render(false)
  await render(true, items)
  assert.equal(signals.length, 2)
  assert.equal(skeleton(), null)
  assert.match(document.body.textContent!, /测试群/)
  await act(async () => resolve({ items: [] }))
  await render(false)
  t.mock.timers.enable({ apis: ["setTimeout"] })
  await render(true, [])
  await act(async () => t.mock.timers.tick(8000))
  assert.ok(signals[2].aborted)
  assert.match(document.body.textContent!, /加载超时/)
  const retry = [...document.querySelectorAll("button")].find((el) => el.textContent === "重试")
  assert.ok(retry)
  await act(async () => retry.click())
  await act(async () => resolve({ items }))
  assert.match(document.body.textContent!, /测试群/)
  assert.equal(skeleton(), null)
  t.mock.timers.reset()

  await t.test("自动回传和唤醒默认开启，关闭回传后禁用唤醒", async () => {
    const [auto, wake] = document.querySelectorAll<HTMLElement>('[data-slot="checkbox"]')
    assert.equal(auto.getAttribute("aria-checked"), "true")
    assert.equal(wake.getAttribute("aria-checked"), "true")
    await act(async () => auto.parentElement!.querySelector("input")!.click())
    assert.equal(wake.getAttribute("aria-checked"), "false")
    assert.ok(wake.hasAttribute("data-disabled"))
    const input = buildDispatchToGroupInput({ groupId:"g", content:"ok", mentions:[], attachments:[], autoCallback:false, wakeSourceBot:true })
    assert.equal(input.wakeSourceBot,false)
  })
  await render(false)
  const { GroupCallbackReceipt, CallbackBadge } = await server.ssrLoadModule("/src/components/group-callback-receipt.tsx")
  await t.test("群回执限十项交付物，定位群回复并区分异常", async () => {
    let target
    await act(async () => root.render(createElement(GroupCallbackReceipt, {
      meta:{ groupId:"g",groupName:"测试群",status:"failed",finalMessageSeq:42,threadFallbackToPrimary:true,
        artifacts:Array.from({length:11},(_,i)=>({label:"文件-"+i,url:"javascript:alert(1)"})) },
      content:"**结论**", onJump:(...args:unknown[])=>{target=args},
    })))
    assert.equal(document.querySelector("article strong:last-child, article p strong")?.textContent,"结论")
    assert.match(document.body.textContent!, /异常中断.*结论.*文件-9/)
    assert.match(document.body.textContent!, /原会话不可用，结果已回传至主会话/)
    assert.doesNotMatch(document.body.textContent!, /文件-10/)
    assert.equal(document.querySelector("a"),null)
    await act(async()=>document.querySelector<HTMLButtonElement>("article button")!.click())
    assert.deepEqual(target,["g",42])
    for(const [status,label] of [["failed","回传失败"],["pending","等待回传"],["delivered","已回传给 小明"]]){
      await act(async()=>root.render(createElement(CallbackBadge,{status,name:"小明"})))
      assert.ok(document.body.textContent!.includes(label))
    }
  })
  await t.test("看板回传仅指定任务，保留服务端多分支汇总和异常判断", async () => {
    const { BotGroupCallbackDialog } = await server.ssrLoadModule("/src/components/botgroup-callback-dialog.tsx")
    const calls: unknown[] = []
    api.callbackBotGroupTaskToSource = async (...args: unknown[]) => {
      calls.push(args)
      return { ok: true, idempotent: false }
    }
    let closed = false
    await act(async () => root.render(createElement(BotGroupCallbackDialog, {
      key: "board",
      task: {
        groupId: "g", id: "t", latestSeq: 42, attentionReason: "error_interrupted",
        summary: "最后一条预览", dispatchedFrom: { sourceBotName: "小明" },
      },
      close: () => { closed = true },
    })))
    const send = [...document.querySelectorAll("button")].find(el => el.textContent === "确认回传")!
    await act(async () => send.click())
    assert.deepEqual(calls, [["g", { taskId: "t", summary: undefined, wakeSourceBot: true, force: false }]])
    assert.equal(closed, true)
  })
  await t.test("失败重试锁定消息、保留摘要与唤醒偏好", async()=>{
    const {BotGroupCallbackDialog}=await server.ssrLoadModule("/src/components/botgroup-callback-dialog.tsx")
    const calls:unknown[]=[]
    api.callbackBotGroupTaskToSource=async(...args:unknown[])=>{
      calls.push(args)
      throw {code:"botgroup_callback_source_bot_unavailable"}
    }
    await act(async()=>root.render(createElement(BotGroupCallbackDialog,{
      task:{groupId:"g",id:"t",dispatchedFrom:{sourceBotName:"小明"},callbackState:{status:"failed",lastFinalSeq:42}},
      content:"文".repeat(4010),messageSeq:42,close:()=>assert.fail()
    })))
    const field=document.querySelector("textarea")!
    assert.equal(field.value.length,4000)
    await act(async()=>{
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value")!.set!.call(field,"新摘要")
      field.dispatchEvent(new Event("input",{bubbles:true}))
      document.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click()
    })
    const send=[...document.querySelectorAll("button")].find(el=>el.textContent==="确认回传")!
    await act(async()=>{send.click();send.click()})
    assert.deepEqual(calls,[["g",{taskId:"t",messageSeq:42,summary:"新摘要",wakeSourceBot:false,force:true}]])
    assert.equal(field.value,"新摘要")
    assert.match(document.body.textContent!,/来源智能体已停用/)
  })
})
