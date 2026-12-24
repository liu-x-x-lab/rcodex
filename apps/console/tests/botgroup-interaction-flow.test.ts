import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import {
  buildInteractionFlowRounds,
  collectInteractionFlowRelatedPath,
  computeInteractionFlowLayout,
  INTERACTION_FLOW_MAX_NODES,
  INTERACTION_FLOW_MAX_ROUNDS,
} from "../src/lib/botgroup-interaction-flow.ts"
import type {
  BotGroupLiveActivity,
  BotGroupMember,
  BotGroupMessage,
} from "../src/lib/gateway-api.ts"

const MEMBERS: BotGroupMember[] = [
  { botId: "pm", handle: "pm", name: "产品经理 · PM", role: "lead" },
  { botId: "ux", handle: "ux", name: "UX 交互体验专家", role: "specialist" },
  { botId: "ui", handle: "ui", name: "UI 视觉专家", role: "specialist" },
  { botId: "arch", handle: "rd-lead", name: "架构师 Lead-nmb", role: "specialist" },
  { botId: "fe", handle: "claude", name: "资深前端研发", role: "dev" },
]

function makeMsg(
  seq: number,
  overrides: Partial<BotGroupMessage> = {}
): BotGroupMessage {
  return {
    seq,
    kind: "chat",
    senderType: "bot",
    senderName: "产品经理 · PM",
    content: `消息内容 #${seq}`,
    createdAt: new Date(1_760_000_000_000 + seq * 10_000).toISOString(),
    ...overrides,
  }
}

function makeLive(botId: string, status: string, sourceMessageSeqs?: number[]): BotGroupLiveActivity {
  return { botId, botName: botId, status, sourceMessageSeqs }
}

test("空消息或无管理员发言时返回空数组", () => {
  assert.deepEqual(
    buildInteractionFlowRounds({ messages: [], members: MEMBERS, liveActivities: [] }),
    []
  )
  assert.deepEqual(
    buildInteractionFlowRounds({
      messages: [makeMsg(1, { kind: "stage_event", senderType: "system", content: "系统初始化" })],
      members: MEMBERS,
      liveActivities: [],
    }),
    []
  )
})

test("单人直答收敛为 2 节点链路，不强行制造多余分支", () => {
  const messages: BotGroupMessage[] = [
    makeMsg(10, {
      senderType: "user",
      senderName: "管理员",
      content: "帮我检查一下构建脚本参数",
      meta: {
        claims: [{ botId: "fe", handle: "claude", name: "资深前端研发", note: "检查构建脚本" }],
      },
    }),
    makeMsg(11, {
      senderBotId: "fe",
      senderName: "资深前端研发",
      senderRole: "dev",
      content: "已核对 scripts/build.sh 参数，无异常。",
      meta: { sourceMessageSeqs: [10], usage: { inputTokens: 100, outputTokens: 40, totalTokens: 140, durationMs: 6200 } },
    }),
  ]

  const rounds = buildInteractionFlowRounds({ messages, members: MEMBERS, liveActivities: [] })
  assert.equal(rounds.length, 1)
  const r = rounds[0]!
  assert.equal(r.nodes.length, 2)
  assert.equal(r.edges.length, 1)
  assert.equal(r.nodes[0]!.kind, "root")
  assert.equal(r.nodes[0]!.col, 0)
  assert.equal(r.nodes[1]!.col, 1)
  assert.equal(r.nodes[1]!.status, "completed")
  assert.equal(r.nodes[1]!.elapsedLabel, "6s")
  assert.deepEqual(r.colTitles, ["需求起点", "成员响应"])
})

test("轮次依次优先显示进行中、排队、待拍板，完成后才收口", () => {
  const root = makeMsg(40, { senderType: "user", mentions: ["claude", "ux"] })
  const waiting = makeLive("ux", "waiting_approval", [40])
  const queued = makeLive("fe", "queued", [40])
  const running = makeLive("pm", "running", [40])
  const frontendReply = makeMsg(41, { senderBotId: "fe", meta: { sourceMessageSeqs: [40] } })
  const uxReply = makeMsg(42, { senderBotId: "ux", meta: { sourceMessageSeqs: [40] } })
  const buildRound = (liveActivities: BotGroupLiveActivity[], ...replies: BotGroupMessage[]) =>
    buildInteractionFlowRounds({ messages: [root, ...replies], members: MEMBERS, liveActivities })[0]!

  const inferred = buildRound([])
  assert.equal(inferred.badgeState, "queued")
  assert.equal(inferred.queuedCount, 2)
  const queueAndApproval = buildRound([queued, waiting])
  assert.equal(queueAndApproval.badgeState, "queued")
  assert.equal(queueAndApproval.queuedCount, 1)
  assert.equal(queueAndApproval.waitingCount, 1)
  assert.equal(queueAndApproval.runningCount, 0)
  assert.equal(queueAndApproval.durationLabel, "排队中")
  assert.ok(queueAndApproval.edges.some((edge) => edge.state === "queued"))

  const mixed = buildRound([queued, waiting, running])
  assert.equal(mixed.badgeState, "running")
  assert.equal(mixed.runningCount, 1)
  assert.equal(mixed.queuedCount, 1)
  assert.equal(buildRound([waiting], frontendReply).badgeState, "waiting")
  assert.equal(buildRound([], frontendReply, uxReply).badgeState, "done")
})

test("历史活动精确绑定旧派发，并保留同轮未完成队列", () => {
  const messages = [
    makeMsg(50, { senderType: "user", mentions: ["claude", "ux"] }),
    makeMsg(51, { senderType: "user", mentions: ["claude"] }),
  ]
  for (const [activityStatus, nodeStatus] of [["running", "running"], ["waiting_approval", "waiting"]]) {
    const [latest, historical] = buildInteractionFlowRounds({
      messages,
      members: MEMBERS,
      liveActivities: [makeLive("fe", activityStatus, [50]), makeLive("fe", "queued")],
    })
    const oldFrontend = historical.nodes.find((node) => node.botId === "fe")
    assert.equal(oldFrontend?.status, nodeStatus)
    assert.equal(oldFrontend?.dispatchSeq, 50)
    assert.equal(historical.nodes.find((node) => node.botId === "ux")?.status, "queued")
    assert.equal(historical.badgeState, nodeStatus === "running" ? "running" : "queued")
    assert.equal(latest.nodes.find((node) => node.botId === "fe")?.status, "queued")
  }
})

test("无确切来源的活动仅匹配最新轮，且不借同成员串到旧轮", () => {
  const messages = [60, 61].map((seq) => makeMsg(seq, { senderType: "user", mentions: ["claude"] }))
  for (const sourceMessageSeqs of [undefined, [], [61]]) {
    const [latest, historical] = buildInteractionFlowRounds({
      messages,
      members: MEMBERS,
      liveActivities: [makeLive("fe", "running", sourceMessageSeqs)],
    })
    assert.equal(latest.runningCount, 1)
    assert.equal(latest.queuedCount, 0)
    assert.equal(historical.badgeState, "done")
    assert.equal(historical.nodes.find((node) => node.botId === "fe")?.status, "skipped")
  }
})

test("无显式派发的历史活动按消息来源展示，重置上下文后不再挂接", () => {
  const root = makeMsg(70, { senderType: "user" })
  const nextRoot = makeMsg(72, { senderType: "user" })
  const buildRounds = (messages: BotGroupMessage[]) => buildInteractionFlowRounds({
    messages,
    members: MEMBERS,
    liveActivities: [makeLive("pm", "queued", [70])],
  })
  const [latest, historical] = buildRounds([root, nextRoot])
  assert.equal(latest.badgeState, "done")
  assert.equal(historical.badgeState, "queued")
  assert.equal(historical.nodes.find((node) => node.botId === "pm")?.dispatchSeq, 70)
  const reset = makeMsg(71, { kind: "stage_event", senderType: "system", meta: { action: "reset_context" } })
  assert.equal(buildRounds([root, reset, nextRoot])[1]?.badgeState, "done")
})

test("支持 1 派 3 并行发散、实时虚拟运行节点、同成员二次出场汇聚与无环单调右移", () => {
  const nowMs = 1_760_000_200_000
  const messages: BotGroupMessage[] = [
    makeMsg(100, {
      senderType: "user",
      senderName: "管理员",
      content: "设计协作群交互流小看板并做技术评审",
      meta: {
        claims: [{ botId: "pm", handle: "pm", name: "产品经理 · PM", note: "统筹立项" }],
      },
    }),
    makeMsg(101, {
      senderBotId: "pm",
      senderName: "产品经理 · PM",
      senderRole: "lead",
      content: "已完成 PRD 拆解，并行派发三方推进。",
      meta: {
        sourceMessageSeqs: [100],
        handoffs: [
          { botId: "ux", handle: "ux", name: "UX 交互体验专家", task: "输出交互规范" },
          { botId: "ui", handle: "ui", name: "UI 视觉专家", task: "输出高保真 HTML 原型" },
          { botId: "arch", handle: "rd-lead", name: "架构师 Lead-nmb", task: "评估数据契约" },
        ],
      },
    }),
    makeMsg(102, {
      senderBotId: "ux",
      senderName: "UX 交互体验专家",
      content: "交互时序与收尾规范已落盘。",
      meta: { sourceMessageSeqs: [101] },
    }),
    makeMsg(103, {
      senderBotId: "arch",
      senderName: "架构师 Lead-nmb",
      content: "确认纯前端 O(N) 建图，上限 30 节点。",
      meta: { sourceMessageSeqs: [101] },
    }),
  ]

  const liveActivities: BotGroupLiveActivity[] = [
    {
      botId: "ui",
      botName: "UI 视觉专家",
      status: "running",
      label: "正在校验暗色主题对比度…",
      sourceMessageSeqs: [101],
      startedAt: new Date(nowMs - 14_000).toISOString(),
    },
  ]

  const rounds = buildInteractionFlowRounds({
    messages,
    members: MEMBERS,
    liveActivities,
    nowMs,
  })
  assert.equal(rounds.length, 1)
  const r = rounds[0]!
  assert.equal(r.nodes.length, 5)
  assert.equal(r.runningCount, 1)

  const uiNode = r.nodes.find((n) => n.botId === "ui")
  assert.ok(uiNode)
  assert.equal(uiNode.status, "running")
  assert.equal(uiNode.isVirtual, true)
  assert.equal(uiNode.dispatchSeq, 101)
  assert.equal(uiNode.col, 2)

  // 验证每条边严格从左至右单调递增（无环）
  const nodeMap = new Map(r.nodes.map((n) => [n.id, n]))
  for (const edge of r.edges) {
    const src = nodeMap.get(edge.from)!
    const dst = nodeMap.get(edge.to)!
    assert.ok(dst.col > src.col, `预期 ${edge.from}(${src.col}) -> ${edge.to}(${dst.col}) 严格右移`)
  }

  // 验证几何布局与因果路径溯源
  const layout = computeInteractionFlowLayout(r)
  assert.equal(layout.maxCol, 2)
  assert.equal(layout.positions.size, 5)
  const trace = collectInteractionFlowRelatedPath(r.edges, uiNode.id)
  assert.equal(trace.nodeIds.has("root-100"), true)
  assert.equal(trace.nodeIds.has("msg-101"), true)
  assert.equal(trace.nodeIds.has("msg-102"), false)
})

test("同成员回流汇聚（PM -> 架构师 -> PM 汇总）按执行步骤拆实例并标注出场次序", () => {
  const messages: BotGroupMessage[] = [
    makeMsg(200, {
      senderType: "user",
      senderName: "管理员",
      content: "评估方案并汇总拍板",
      mentions: ["pm"],
    }),
    makeMsg(201, {
      senderBotId: "pm",
      senderName: "产品经理 · PM",
      content: "请架构师先评审边界",
      meta: {
        sourceMessageSeqs: [200],
        handoffs: [{ botId: "arch", handle: "rd-lead", name: "架构师 Lead-nmb", task: "评审" }],
      },
    }),
    makeMsg(202, {
      senderBotId: "arch",
      senderName: "架构师 Lead-nmb",
      content: "技术可行，无阻塞风险。",
      meta: { sourceMessageSeqs: [201] },
    }),
    makeMsg(203, {
      senderBotId: "pm",
      senderName: "产品经理 · PM",
      content: "已汇总完成，请管理员拍板是否启动开发。",
      meta: {
        sourceMessageSeqs: [202],
        synthesis: true,
        askUser: true,
        askUserQuestion: "是否确认派发前端落地？",
      },
    }),
  ]

  const rounds = buildInteractionFlowRounds({ messages, members: MEMBERS, liveActivities: [] })
  const r = rounds[0]!
  const pmNodes = r.nodes.filter((n) => n.botId === "pm")
  assert.equal(pmNodes.length, 2)
  assert.equal(pmNodes[0]!.col, 1)
  assert.equal(pmNodes[0]!.occurrenceIndex, 1)
  assert.equal(pmNodes[1]!.col, 3)
  assert.equal(pmNodes[1]!.occurrenceIndex, 2)
  assert.equal(pmNodes[1]!.isSynthesis, true)
  assert.equal(pmNodes[1]!.status, "waiting")
})

test("最多保留最近 5 轮且强制打断历史 askUser 轮次时旧问询显示为已完成", () => {
  const messages: BotGroupMessage[] = []
  for (let roundIdx = 1; roundIdx <= 7; roundIdx += 1) {
    const base = roundIdx * 10
    messages.push(
      makeMsg(base, {
        senderType: "user",
        senderName: "管理员",
        content: `第 ${roundIdx} 轮需求任务`,
        mentions: ["pm"],
        meta: roundIdx > 1 ? { forcedInterrupt: true } : undefined,
      }),
      makeMsg(base + 1, {
        senderBotId: "pm",
        senderName: "产品经理 · PM",
        content: `第 ${roundIdx} 轮回复`,
        meta: {
          sourceMessageSeqs: [base],
          askUser: true,
          askUserQuestion: "确认吗？",
        },
      })
    )
  }

  const rounds = buildInteractionFlowRounds({ messages, members: MEMBERS, liveActivities: [] })
  assert.equal(rounds.length, INTERACTION_FLOW_MAX_ROUNDS)
  assert.equal(rounds[0]!.isLatest, true)
  assert.equal(rounds[0]!.rootSeq, 70)
  assert.equal(rounds[0]!.nodes[1]!.status, "waiting")
  assert.equal(rounds[1]!.isLatest, false)
  assert.equal(rounds[1]!.nodes[1]!.status, "completed")
  assert.equal(rounds[4]!.rootSeq, 30)
})

test("多轮 askUser 拍板闭环：管理员选择方案不割裂轮次，作为中间决策节点承接上游并驱动下游继续发散", () => {
  const messages: BotGroupMessage[] = [
    makeMsg(300, {
      senderType: "user",
      senderName: "管理员",
      content: "想在协作群加一个交互流小看板",
      meta: {
        claims: [{ botId: "pm", handle: "pm", name: "产品经理 · PM", note: "输出方案并组织评审" }],
      },
    }),
    makeMsg(301, {
      senderBotId: "pm",
      senderName: "产品经理 · PM",
      senderRole: "lead",
      content: "方案已出，请拍板展示形式。",
      meta: {
        sourceMessageSeqs: [300],
        askUser: true,
        askUserQuestion: "采用顶栏浮层还是常驻侧栏？",
        askUserOptions: ["方案 1：顶栏浮层", "方案 2：常驻侧栏"],
      },
    }),
    // 管理员点击方案 1 回复：应挂接在 301 右侧作为决策节点，并继续触发 UX/UI 并行
    makeMsg(302, {
      senderType: "user",
      senderName: "管理员",
      content: "选择方案 1：顶栏浮层",
      meta: {
        claims: [
          { botId: "ux", handle: "ux", name: "UX 交互体验专家", note: "细化浮层交互" },
          { botId: "ui", handle: "ui", name: "UI 视觉专家", note: "输出视觉原型" },
        ],
      },
    }),
    makeMsg(303, {
      senderBotId: "ux",
      senderName: "UX 交互体验专家",
      content: "交互规范已就绪。",
      meta: { sourceMessageSeqs: [302] },
    }),
    makeMsg(304, {
      senderBotId: "ui",
      senderName: "UI 视觉专家",
      content: "高保真原型已就绪。",
      meta: { sourceMessageSeqs: [302] },
    }),
    makeMsg(305, {
      senderBotId: "pm",
      senderName: "产品经理 · PM",
      content: "两方定稿，请拍板派发研发。",
      meta: {
        sourceMessageSeqs: [303, 304],
        synthesis: true,
        askUser: true,
        askUserQuestion: "是否立即派发前端研发？",
      },
    }),
    // 第二次管理员拍板并触发前端落地
    makeMsg(306, {
      senderType: "user",
      senderName: "管理员",
      content: "选择方案 1：立即派发前端落地",
      meta: {
        claims: [{ botId: "fe", handle: "claude", name: "资深前端研发", note: "落地编码与单测" }],
      },
    }),
    makeMsg(307, {
      senderBotId: "fe",
      senderName: "资深前端研发",
      content: "已完成编码与单测。",
      meta: { sourceMessageSeqs: [306] },
    }),
  ]

  const rounds = buildInteractionFlowRounds({ messages, members: MEMBERS, liveActivities: [] })
  assert.equal(rounds.length, 1, "同一需求内的多轮 askUser 拍板应保持在同一条连续交互流中")
  const r = rounds[0]!
  assert.equal(r.nodes.length, 8)

  const ask1 = r.nodes.find((n) => n.seq === 301)!
  const decision1 = r.nodes.find((n) => n.seq === 302)!
  const uxNode = r.nodes.find((n) => n.seq === 303)!
  const uiNode = r.nodes.find((n) => n.seq === 304)!
  const ask2 = r.nodes.find((n) => n.seq === 305)!
  const decision2 = r.nodes.find((n) => n.seq === 306)!
  const feNode = r.nodes.find((n) => n.seq === 307)!

  assert.equal(ask1.status, "completed")
  assert.equal(decision1.kind, "decision")
  assert.equal(decision1.role, "决策拍板")
  assert.equal(decision1.col, ask1.col + 1)

  assert.equal(uxNode.col, decision1.col + 1)
  assert.equal(uiNode.col, decision1.col + 1)
  assert.equal(ask2.status, "completed")
  assert.equal(decision2.kind, "decision")
  assert.equal(decision2.col, ask2.col + 1)
  assert.equal(feNode.col, decision2.col + 1)

  // 验证边连接与状态同步：301 -> 302 -> {303, 304} -> 305 -> 306 -> 307
  assert.ok(r.edges.some((e) => e.from === ask1.id && e.to === decision1.id && e.state === "completed"))
  assert.ok(r.edges.some((e) => e.from === decision1.id && e.to === uxNode.id))
  assert.ok(r.edges.some((e) => e.from === decision1.id && e.to === uiNode.id))
  assert.ok(r.edges.some((e) => e.from === ask2.id && e.to === decision2.id))
  assert.ok(r.edges.some((e) => e.from === decision2.id && e.to === feNode.id))

  // 验证全链路因果溯源贯通 root -> decision -> leaf
  const trace = collectInteractionFlowRelatedPath(r.edges, feNode.id)
  assert.equal(trace.nodeIds.has("root-300"), true)
  assert.equal(trace.nodeIds.has(decision1.id), true)
  assert.equal(trace.nodeIds.has(decision2.id), true)
})

test("reset_context 之后管理员再发言开启全新轮次，不挂接到旧 askUser 上", () => {
  const messages: BotGroupMessage[] = [
    makeMsg(400, {
      senderType: "user",
      senderName: "管理员",
      content: "旧需求",
      mentions: ["pm"],
    }),
    makeMsg(401, {
      senderBotId: "pm",
      senderName: "产品经理 · PM",
      content: "旧需求待确认",
      meta: { sourceMessageSeqs: [400], askUser: true, askUserQuestion: "继续吗？" },
    }),
    makeMsg(402, {
      kind: "stage_event",
      senderType: "system",
      senderName: "系统",
      content: "开启新话题",
      meta: { action: "reset_context" },
    }),
    makeMsg(403, {
      senderType: "user",
      senderName: "管理员",
      content: "全新的任务需求",
      mentions: ["fe"],
    }),
  ]

  const rounds = buildInteractionFlowRounds({ messages, members: MEMBERS, liveActivities: [] })
  assert.equal(rounds.length, 2)
  assert.equal(rounds[0]!.rootSeq, 403)
  assert.equal(rounds[1]!.rootSeq, 400)
  assert.equal(rounds[1]!.nodes[1]!.status, "completed")
})

test("单轮超过 30 个节点时自动折叠早期中间步骤为单一胶囊并保证总数不超过 30", () => {
  const messages: BotGroupMessage[] = [
    makeMsg(1, {
      senderType: "user",
      senderName: "管理员",
      content: "超长链路压测",
      mentions: ["pm", "ux"],
    }),
  ]
  for (let i = 2; i <= 38; i += 1) {
    const prevSeq = i - 1
    messages.push(
      makeMsg(i, {
        senderBotId: i % 2 === 0 ? "pm" : "fe",
        senderName: i % 2 === 0 ? "产品经理 · PM" : "资深前端研发",
        content: `第 ${i} 步接力输出`,
        meta: {
          sourceMessageSeqs: [prevSeq],
          handoffs:
            i < 38
              ? [
                  {
                    botId: i % 2 === 0 ? "fe" : "pm",
                    name: i % 2 === 0 ? "资深前端研发" : "产品经理 · PM",
                    task: `继续第 ${i + 1} 步`,
                  },
                ]
              : [],
        },
      })
    )
  }

  const rounds = buildInteractionFlowRounds({ messages, members: MEMBERS, liveActivities: [] })
  const r = rounds[0]!
  assert.ok(r.rawNodeCount > INTERACTION_FLOW_MAX_NODES)
  assert.ok(r.nodes.length <= INTERACTION_FLOW_MAX_NODES)
  assert.ok(r.foldedCount > 0)

  const foldedNode = r.nodes.find((n) => n.kind === "folded")
  assert.ok(foldedNode)
  assert.equal(foldedNode.foldedItems?.length, r.foldedCount)
  assert.equal(foldedNode.status, "queued")
  assert.equal(r.badgeState, "queued")
  assert.equal(r.queuedCount, 1)
  assert.equal(r.totalSteps, r.rawNodeCount)

  // 折叠后依然保持严格从左至右无环
  const nodeMap = new Map(r.nodes.map((n) => [n.id, n]))
  for (const edge of r.edges) {
    const src = nodeMap.get(edge.from)!
    const dst = nodeMap.get(edge.to)!
    assert.ok(dst.col > src.col)
  }
})

test("孤立回复及 reset_context 后能安全挂接或截断，不抛出异常", () => {
  const messages: BotGroupMessage[] = [
    makeMsg(50, {
      senderType: "user",
      senderName: "管理员",
      content: "直接提个问题",
    }),
    makeMsg(51, {
      senderBotId: "arch",
      senderName: "架构师 Lead-nmb",
      content: "主动补充技术建议",
    }),
    makeMsg(52, {
      kind: "stage_event",
      senderType: "system",
      senderName: "系统",
      content: "已重置上下文",
      meta: { action: "reset_context" },
    }),
    makeMsg(53, {
      senderBotId: "fe",
      senderName: "资深前端研发",
      content: "重置后的遗留消息不应纳入上一轮",
    }),
  ]

  const rounds = buildInteractionFlowRounds({ messages, members: MEMBERS, liveActivities: [] })
  const r = rounds[0]!
  assert.equal(r.nodes.length, 2)
  assert.equal(r.edges[0]!.isOrphan, true)
})

test("派发起点头像、灵动胶囊叠放头像与展开焦点卡已完成扁平去套娃改造", () => {
  const consoleRoot = path.resolve(import.meta.dirname, "..")
  const mentionUi = fs.readFileSync(
    path.join(consoleRoot, "src/components/botgroup-mention-ui.tsx"),
    "utf8"
  )
  const css = fs.readFileSync(path.join(consoleRoot, "src/index.css"), "utf8")

  // 派发起点头像：无 p-[3px] 白圈垫层与 rounded-full 外框套娃
  assert.doesNotMatch(mentionUi, /rc-bg-origin-shell[^"]*p-\[3px\]/)
  assert.match(mentionUi, /className="rc-bg-origin-shell relative [^"]*rounded-lg shadow-2xs"/)
  assert.match(mentionUi, /className="rc-bg-origin-ripple[^"]*rounded-lg/)

  // 灵动胶囊叠放头像：去掉冗余 rc-bg-avatar-ring 双环
  assert.doesNotMatch(mentionUi, /rc-bg-avatar-ring/)

  // 展开焦点卡：去掉嵌套内层 border/bg-background/75 卡片框
  assert.doesNotMatch(mentionUi, /rounded-xl border bg-background\/75 px-3\.5 py-2\.5/)

  // CSS：派发起点运行态改用柔和 box-shadow 指示
  assert.match(css, /\.rc-bg-origin-shell\s*\{[\s\S]*transition:\s*box-shadow/)
  assert.match(
    css,
    /\.rc-bg-handoff-stage\[data-has-running="true"\]\s+\.rc-bg-origin-shell\s*\{[\s\S]*box-shadow:/
  )
})

test("交互流语义色与群列表严格对齐：进行中=蓝(info)、排队=灰/弱态(muted)、待拍板=黄(warning)、完成=绿(success)", () => {
  const consoleRoot = path.resolve(import.meta.dirname, "..")
  const flowUi = fs.readFileSync(
    path.join(consoleRoot, "src/components/botgroup-interaction-flow.tsx"),
    "utf8"
  )
  const css = fs.readFileSync(path.join(consoleRoot, "src/index.css"), "utf8")

  // 组件 STATUS_STYLES 映射校验
  assert.match(flowUi, /running:\s*\{[\s\S]*marker:\s*"bg-info"[\s\S]*pill:\s*"border-info-border bg-info-soft"/)
  assert.match(flowUi, /queued:\s*\{[\s\S]*marker:\s*"bg-muted-foreground\/65"[\s\S]*text:\s*"text-muted-foreground"/)
  assert.match(flowUi, /waiting:\s*\{[\s\S]*marker:\s*"border border-warning[^"]*"/)
  assert.match(flowUi, /completed:\s*\{[\s\S]*marker:\s*"bg-success"/)

  // CSS 连线/流光/圆点/左指示条映射校验
  assert.match(css, /\.rc-flow-edge-track\[data-state="running"\]\s*\{[^}]*var\(--info\)/)
  assert.match(css, /\.rc-flow-edge-beam\s*\{[^}]*stroke:\s*var\(--info\)/)
  assert.match(css, /\.rc-flow-edge-dot\[data-state="running"\]\s*\{\s*fill:\s*var\(--info\)/)
  assert.match(css, /\.rc-flow-node-card\[data-status="running"\]::before\s*\{\s*background:\s*var\(--info\)/)

  assert.match(css, /\.rc-flow-edge-track\[data-state="queued"\]\s*\{[^}]*var\(--muted-foreground\)/)
  assert.match(css, /\.rc-flow-edge-dot\[data-state="queued"\]\s*\{\s*fill:\s*var\(--muted-foreground\)/)
  assert.match(css, /\.rc-flow-node-card\[data-status="queued"\]::before\s*\{[^}]*var\(--muted-foreground\)/)

  assert.match(css, /\.rc-flow-edge-track\[data-state="waiting"\]\s*\{[^}]*var\(--warning\)/)
  assert.match(css, /\.rc-flow-edge-dot\[data-state="waiting"\]\s*\{\s*fill:\s*var\(--warning\)/)
  assert.match(css, /\.rc-flow-node-card\[data-status="waiting"\]::before\s*\{\s*background:\s*var\(--warning\)/)

  assert.match(css, /\.rc-flow-edge-track\[data-state="completed"\]\s*\{[^}]*var\(--success\)/)
  assert.match(css, /\.rc-flow-edge-dot\[data-state="completed"\]\s*\{\s*fill:\s*var\(--success\)/)
  assert.match(css, /\.rc-flow-node-card\[data-status="completed"\]::before\s*\{\s*background:\s*var\(--success\)/)
})

test("历史多轮 askUser 轮次在后续开启新轮后仍保持连续右移，不塌缩回根节点引发前后交叉", () => {
  const messages: BotGroupMessage[] = [
    makeMsg(500, {
      senderType: "user",
      senderName: "管理员",
      content: "合并 PR 并对齐交互体验",
      mentions: ["pm"],
    }),
    makeMsg(501, {
      senderBotId: "pm",
      senderName: "产品经理 · PM",
      content: "已拆解第一阶段方案，请拍板。",
      meta: {
        sourceMessageSeqs: [500],
        askUser: true,
        askUserQuestion: "先合并哪些 PR？",
      },
    }),
    makeMsg(502, {
      senderType: "user",
      senderName: "管理员",
      content: "选择方案 1：并行修复并对齐",
      meta: {
        claims: [
          { botId: "ux", handle: "ux", name: "UX 交互体验专家", note: "核对交互" },
          { botId: "fe", handle: "claude", name: "资深前端研发", note: "修改代码" },
        ],
      },
    }),
    makeMsg(503, {
      senderBotId: "ux",
      senderName: "UX 交互体验专家",
      content: "交互规范已对齐。",
      meta: { sourceMessageSeqs: [502] },
    }),
    makeMsg(504, {
      senderBotId: "fe",
      senderName: "资深前端研发",
      content: "前端已修改完成。",
      meta: { sourceMessageSeqs: [502] },
    }),
    makeMsg(505, {
      senderBotId: "pm",
      senderName: "产品经理 · PM",
      content: "第一批已齐备，请拍板最终合入。",
      meta: {
        sourceMessageSeqs: [503, 504],
        synthesis: true,
        askUser: true,
        askUserQuestion: "是否立即合入主分支？",
      },
    }),
    makeMsg(506, {
      senderType: "user",
      senderName: "管理员",
      content: "选择方案 1：立即合入并验证",
      mentions: ["pm"],
    }),
    makeMsg(507, {
      senderBotId: "pm",
      senderName: "产品经理 · PM",
      content: "已合入并验收完成。",
      meta: { sourceMessageSeqs: [506] },
    }),
    // 管理员开启全新一轮（前轮已在 #506 闭环 askUser）
    makeMsg(508, {
      senderType: "user",
      senderName: "管理员",
      content: "排查下一项问题",
      mentions: ["fe"],
    }),
  ]

  const rounds = buildInteractionFlowRounds({ messages, members: MEMBERS, liveActivities: [] })
  assert.equal(rounds.length, 2)
  const historical = rounds[1]!
  assert.equal(historical.rootSeq, 500)
  assert.equal(historical.isLatest, false)

  const ask1 = historical.nodes.find((n) => n.seq === 501)!
  const decision1 = historical.nodes.find((n) => n.seq === 502)!
  const uxNode = historical.nodes.find((n) => n.seq === 503)!
  const feNode = historical.nodes.find((n) => n.seq === 504)!
  const ask2 = historical.nodes.find((n) => n.seq === 505)!
  const decision2 = historical.nodes.find((n) => n.seq === 506)!
  const finalPm = historical.nodes.find((n) => n.seq === 507)!

  assert.equal(decision1.kind, "decision")
  assert.equal(decision1.col, ask1.col + 1)
  assert.equal(uxNode.col, decision1.col + 1)
  assert.equal(feNode.col, decision1.col + 1)
  assert.equal(ask2.col, Math.max(uxNode.col, feNode.col) + 1)
  assert.equal(decision2.kind, "decision")
  assert.equal(decision2.col, ask2.col + 1)
  assert.equal(finalPm.col, decision2.col + 1)
  assert.ok(historical.edges.some((e) => e.from === ask1.id && e.to === decision1.id))
  assert.ok(historical.edges.some((e) => e.from === ask2.id && e.to === decision2.id))
})

test("下游分支按上游父节点垂直重心排序，避免先回复的下游分支反超交叉", () => {
  const messages: BotGroupMessage[] = [
    makeMsg(600, {
      senderType: "user",
      senderName: "管理员",
      content: "并行推进两条独立链路",
      mentions: ["ux", "ui"],
    }),
    makeMsg(601, {
      senderBotId: "ux",
      senderName: "UX 交互体验专家",
      content: "UX 完成上游",
      meta: {
        sourceMessageSeqs: [600],
        handoffs: [{ botId: "pm", handle: "pm", name: "产品经理 · PM", task: "UX 下游" }],
      },
    }),
    makeMsg(602, {
      senderBotId: "ui",
      senderName: "UI 视觉专家",
      content: "UI 完成上游",
      meta: {
        sourceMessageSeqs: [600],
        handoffs: [{ botId: "fe", handle: "claude", name: "资深前端研发", task: "UI 下游" }],
      },
    }),
    // 下方分支 (UI -> FE) 比上方分支 (UX -> PM) 更早回复
    makeMsg(603, {
      senderBotId: "fe",
      senderName: "资深前端研发",
      content: "FE 率先回复",
      meta: { sourceMessageSeqs: [602] },
    }),
    makeMsg(604, {
      senderBotId: "pm",
      senderName: "产品经理 · PM",
      content: "PM 随后回复",
      meta: { sourceMessageSeqs: [601] },
    }),
  ]

  const rounds = buildInteractionFlowRounds({ messages, members: MEMBERS, liveActivities: [] })
  const layout = computeInteractionFlowLayout(rounds[0]!)
  const uxPos = layout.positions.get("msg-601")!
  const uiPos = layout.positions.get("msg-602")!
  const fePos = layout.positions.get("msg-603")!
  const pmPos = layout.positions.get("msg-604")!

  assert.ok(uxPos.y < uiPos.y, "Col 1 中 UX 应位于 UI 上方")
  assert.ok(pmPos.y < fePos.y, "Col 2 中 UX 的下游 PM 应排在 UI 的下游 FE 上方，避免连线交叉")
})

function continuityRounds(...messages: BotGroupMessage[]) {
  return buildInteractionFlowRounds({
    messages: [makeMsg(1, { senderType: "user", content: "修复登录" }), ...messages],
    members: MEMBERS,
    liveActivities: [],
  })
}

test("定向延续、插话和插话回退均承接同轮，跟进不展示为拍板", () => {
  const rounds = continuityRounds(
    makeMsg(2, { senderBotId: "pm" }),
    ...[{ continueTaskRootSeq: 1 }, { continueTaskRootSeq: 3 }, { steeredBotIds: ["pm"] },
      { steerFallbackBotIds: ["ux"] }].map((meta, i) => makeMsg(i + 3, { senderType: "user", meta }))
  )
  assert.equal(rounds.length, 1)
  assert.deepEqual(rounds[0].nodes.filter(n => n.isFollowUp).map(n => n.dispatchSeq), [2, 3, 4, 5])
  assert.ok(rounds[0].colTitles.includes("管理员跟进"))
})

test("拍板序号需在当前轮内，已关闭问询不吸收新需求", () => {
  const ask = makeMsg(2, { meta: { askUser: true, askUserStatus: "resolved" } })
  for (const meta of [{ replyToAskSeq: 2 }, { resolvedAskSeqs: [99, 2] }]) {
    const rounds = continuityRounds(ask, makeMsg(3, { senderType: "user", meta }))
    assert.equal(rounds.length, 1)
    assert.equal(rounds[0].nodes.find(n => n.seq === 3)?.role, "决策拍板")
  }
  assert.equal(continuityRounds(ask, makeMsg(3, { senderType: "user" })).length, 2)
})

test("最后消息起算十五分钟内的纯提及和短推进语归并，超时、附件及独立需求分轮", () => {
  for (const content of ["@pm", "@产品经理 · PM", "@pm 继续推进", "核对一下", "安排上线", "补个测试"]) {
    assert.equal(continuityRounds(makeMsg(2), makeMsg(92, { senderType: "user", content })).length, 1, content)
  }
  for (const msg of [
    makeMsg(92, { content: "继续推进" }), makeMsg(92, { content: "@pm" }),
    makeMsg(2, { content: "@pm新增导出功能" }), makeMsg(2, { content: "继续推进另一个需求" }),
    makeMsg(2, { content: "@pm", attachments: [{ id: "a", originalName: "a", size: 1, mimeType: "text/plain", kind: "file" }] }),
    makeMsg(2, { content: "好", meta: { replyToAskSeq: 999 } }),
    makeMsg(2, { content: "继续", meta: { continueTaskRootSeq: 999 } }),
  ]) assert.equal(continuityRounds({ ...msg, senderType: "user" }).length, 2, msg.content)
})

test("强打断、单聊转发和上下文重置阻断所有连续信号", () => {
  const dispatchedFrom = { sourceBotId: "pm", sourceBotName: "PM", sourceThreadId: "a", dispatchId: "b" }
  for (const meta of [{ forcedInterrupt: true }, { dispatchedFrom }]) {
    assert.equal(continuityRounds(makeMsg(2, { meta: { askUser: true } }), makeMsg(3, {
      senderType: "user", content: "继续推进", meta: { ...meta, steeredBotIds: ["pm"], continueTaskRootSeq: 1 },
    })).length, 2)
  }
  assert.equal(continuityRounds(makeMsg(2, { kind: "stage_event", meta: { action: "reset_context" } }),
    makeMsg(3, { senderType: "user", content: "继续推进", meta: { continueTaskRootSeq: 1 } })).length, 2)
})

test("连续引导仍保留最新消息且可视节点不超过 30", () => {
  const rounds = continuityRounds(...Array.from({ length: 50 }, (_, i) =>
    makeMsg(i + 2, { senderType: "user", content: "继续推进" })))
  assert.equal(rounds.length, 1)
  assert.equal(rounds[0].nodes.length, INTERACTION_FLOW_MAX_NODES)
  assert.ok(rounds[0].nodes.some(n => n.seq === 51))
})

test("同一忙碌成员排队接收独立需求时另起一轮，回复只连接新需求", () => {
  const rounds = continuityRounds(
    makeMsg(2, { senderBotId: "pm", meta: { sourceMessageSeqs: [1] } }),
    makeMsg(3, {
      senderType: "user", content: "@pm 新增导出功能",
      meta: { busyDeferredBotIds: ["pm"], claims: [{ botId: "pm" }] },
    }),
    makeMsg(4, { senderBotId: "pm", meta: { sourceMessageSeqs: [3] } })
  )
  assert.deepEqual(rounds.map(r => r.rootSeq), [3, 1])
  for (const round of rounds) {
    const [root, reply] = round.nodes
    assert.deepEqual(round.nodes.map(n => n.seq), [round.rootSeq, round.rootSeq + 1])
    assert.deepEqual(round.edges.map(e => [e.from, e.to]), [[root.id, reply.id]])
  }
})

test("排队消息有短推进语或明确续接信号时仍并入当前轮", () => {
  const busyDeferredBotIds = ["pm"]
  for (const msg of [
    makeMsg(2, { content: "继续推进", meta: { busyDeferredBotIds } }),
    makeMsg(2, { meta: { busyDeferredBotIds, continueTaskRootSeq: 1 } }),
    makeMsg(2, { meta: { busyDeferredBotIds, steerFallbackBotIds: ["pm"] } }),
  ]) assert.equal(continuityRounds({ ...msg, senderType: "user" }).length, 1)
})
