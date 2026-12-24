import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import type {
  BoardTaskStep,
  BotGroupBoardMergeGroup,
  BotGroupBoardTask,
} from "../src/lib/gateway-api.ts"
import {
  buildTaskBoardLaneUnits,
  formatShortBotLabel,
  formatTaskBoardError,
  formatTaskBoardStepDuration,
  getAttentionReasonLabel,
  getMergeablePrimaryTargets,
  getTaskLastExecutedAt,
  getTaskLastExecutedTimeMs,
  packBoardTaskSteps,
  shouldShedFlowGpuLoad,
  splitBoardColumns,
  splitFlowVisibilityLanes,
} from "../src/lib/task-board-model.ts"

const CONSOLE_ROOT = path.resolve(import.meta.dirname, "..")

function makeStep(
  id: string,
  col: number,
  startedAt: string,
  partial?: Partial<BoardTaskStep>
): BoardTaskStep {
  return {
    id,
    seq: col * 10 + 1,
    botId: `bot-${col}`,
    botName: `成员-${col}`,
    state: "done",
    summary: `步骤 ${id}`,
    col,
    startedAt,
    ...partial,
  }
}

function makeTask(
  partial: Partial<BotGroupBoardTask> & { id: string; title: string }
): BotGroupBoardTask {
  return {
    groupId: "g-1",
    groupName: "研发群",
    rootMessageId: `msg-${partial.id}`,
    rootSeq: 100,
    effectiveStatus: "running",
    steps: [],
    edges: [],
    createdAt: "2026-12-15T10:00:00.000Z",
    updatedAt: "2026-12-15T10:05:00.000Z",
    ...partial,
  }
}

test("splitBoardColumns 正确分栏并统一按最新时间倒序排列", () => {
  const tUnclaimed = makeTask({
    id: "t-unclaimed",
    title: "无人认领任务",
    effectiveStatus: "attention",
    attentionReason: "unclaimed",
    updatedAt: "2026-12-15T10:20:00.000Z",
  })
  const tWaiting = makeTask({
    id: "t-wait",
    title: "待拍板任务",
    effectiveStatus: "attention",
    attentionReason: "waiting_user",
    updatedAt: "2026-12-15T10:01:00.000Z",
  })
  const tErr = makeTask({
    id: "t-err",
    title: "已中断任务",
    effectiveStatus: "attention",
    attentionReason: "error_interrupted",
    updatedAt: "2026-12-15T10:10:00.000Z",
  })
  const tRun = makeTask({
    id: "t-run",
    title: "进行中",
    effectiveStatus: "running",
  })
  const tDone = makeTask({
    id: "t-done",
    title: "已完成",
    effectiveStatus: "done",
  })
  const tIgnored = makeTask({
    id: "t-ign",
    title: "已忽略",
    effectiveStatus: "ignored",
  })

  const cols = splitBoardColumns([tUnclaimed, tWaiting, tErr, tRun, tDone, tIgnored])
  assert.deepEqual(
    cols.attention.map((t) => t.id),
    ["t-unclaimed", "t-err", "t-wait"]
  )
  assert.deepEqual(
    cols.running.map((t) => t.id),
    ["t-run"]
  )
  assert.deepEqual(
    cols.done.map((t) => t.id),
    ["t-done"]
  )
  assert.deepEqual(
    cols.ignored.map((t) => t.id),
    ["t-ign"]
  )
})

test("buildTaskBoardLaneUnits 按 mergedAt 切分入支步骤与共享后续步骤并过滤已忽略项", () => {
  const mergedAt = "2026-12-15T10:15:00.000Z"
  const mergeGroup: BotGroupBoardMergeGroup = {
    id: "mg-1",
    groupId: "g-1",
    primaryTaskId: "t-primary",
    secondaryTaskIds: ["t-sec"],
    mergedAt,
  }

  const tPrimary = makeTask({
    id: "t-primary",
    title: "主线需求",
    effectiveStatus: "running",
    mergeGroupId: "mg-1",
    isMergePrimary: true,
    updatedAt: "2026-12-15T10:20:00.000Z",
    steps: [
      makeStep("p1", 0, "2026-12-15T10:05:00.000Z", { botId: "bot-pm" }),
      makeStep("p2", 1, "2026-12-15T10:20:00.000Z", { botId: "bot-fe", state: "running" }),
    ],
  })
  const tSec = makeTask({
    id: "t-sec",
    title: "并入分支",
    effectiveStatus: "done",
    mergeGroupId: "mg-1",
    isMergePrimary: false,
    updatedAt: "2026-12-15T10:12:00.000Z",
    steps: [
      makeStep("s1", 0, "2026-12-15T10:08:00.000Z", { botId: "bot-ux" }),
      makeStep("s2", 1, "2026-12-15T10:18:00.000Z", { botId: "bot-be" }),
    ],
  })
  const tStandalone = makeTask({
    id: "t-single",
    title: "独立任务",
    effectiveStatus: "attention",
    attentionReason: "waiting_user",
    updatedAt: "2026-12-15T10:25:00.000Z",
    owner: { botId: "bot-ops", botName: "运维" },
  })
  const tIgnored = makeTask({
    id: "t-ignored",
    title: "忽略杂谈",
    effectiveStatus: "ignored",
  })

  const lanes = buildTaskBoardLaneUnits(
    [tPrimary, tSec, tStandalone, tIgnored],
    [mergeGroup]
  )

  // 忽略项不可进流向轨道，待关注排在最前，合并轨道聚合为一个单元
  assert.equal(lanes.length, 2)
  assert.equal(lanes[0]!.kind, "single")
  assert.equal(lanes[0]!.id, "t-single")

  const mergedLane = lanes[1]!
  assert.equal(mergedLane.kind, "merged")
  if (mergedLane.kind === "merged") {
    assert.equal(mergedLane.branches.length, 2)
    assert.deepEqual(
      mergedLane.branches[0]!.preSteps.map((s) => s.id),
      ["p1"]
    )
    assert.deepEqual(
      mergedLane.branches[1]!.preSteps.map((s) => s.id),
      ["s1"]
    )
    assert.deepEqual(
      mergedLane.postSteps.map((s) => s.id),
      ["p2"]
    )
    assert.equal(mergedLane.effectiveStatus, "running")
    assert.ok(mergedLane.participantBotIds.includes("bot-ux"))
    assert.ok(mergedLane.participantBotIds.includes("bot-fe"))
  }
})

test("packBoardTaskSteps 正确处理超过 3 并行与超过 5 列折叠/展开", () => {
  const steps: BoardTaskStep[] = [
    makeStep("c0-1", 0, "2026-12-15T10:01:00.000Z"),
    makeStep("c0-2", 0, "2026-12-15T10:01:10.000Z"),
    makeStep("c0-3", 0, "2026-12-15T10:01:20.000Z"),
    makeStep("c0-4", 0, "2026-12-15T10:01:30.000Z"),
    makeStep("c1-1", 1, "2026-12-15T10:02:00.000Z"),
    makeStep("c2-1", 2, "2026-12-15T10:03:00.000Z"),
    makeStep("c3-1", 3, "2026-12-15T10:04:00.000Z"),
    makeStep("c4-1", 4, "2026-12-15T10:05:00.000Z"),
    makeStep("c5-1", 5, "2026-12-15T10:06:00.000Z"),
  ]

  const collapsed = packBoardTaskSteps(steps)
  // 共 6 列 -> 保留首列 + 折叠胶囊 + 最后 2 列（共 4 项）
  assert.equal(collapsed.length, 4)
  assert.equal(collapsed[0]!.kind, "col")
  if (collapsed[0]!.kind === "col") {
    assert.equal(collapsed[0]!.visibleSteps.length, 3)
    assert.equal(collapsed[0]!.overflowSteps.length, 1)
    assert.equal(collapsed[0]!.overflowSteps[0]!.id, "c0-4")
  }
  assert.equal(collapsed[1]!.kind, "collapsed")
  if (collapsed[1]!.kind === "collapsed") {
    assert.deepEqual(
      collapsed[1]!.steps.map((s) => s.id),
      ["c1-1", "c2-1", "c3-1"]
    )
  }
  assert.equal(collapsed[2]!.kind, "col")
  assert.equal(collapsed[3]!.kind, "col")

  const expanded = packBoardTaskSteps(steps, { expanded: true })
  assert.equal(expanded.length, 6)
  assert.ok(expanded.every((item) => item.kind === "col"))
})

test("splitFlowVisibilityLanes 与 shouldShedFlowGpuLoad 控制折叠和 GPU 降载阈值", () => {
  const lanes = buildTaskBoardLaneUnits(
    [
      makeTask({ id: "r1", title: "R1", effectiveStatus: "running" }),
      makeTask({ id: "r2", title: "R2", effectiveStatus: "running" }),
      makeTask({ id: "r3", title: "R3", effectiveStatus: "running" }),
      makeTask({
        id: "d1",
        title: "D1",
        effectiveStatus: "done",
        updatedAt: "2026-12-15T10:10:00.000Z",
      }),
      makeTask({
        id: "d2",
        title: "D2",
        effectiveStatus: "done",
        updatedAt: "2026-12-15T10:09:00.000Z",
      }),
      makeTask({
        id: "d3",
        title: "D3",
        effectiveStatus: "done",
        updatedAt: "2026-12-15T10:08:00.000Z",
      }),
      makeTask({
        id: "d4",
        title: "D4-folded-with-ui",
        effectiveStatus: "done",
        owner: { botId: "bot-ui", botName: "UI" },
        updatedAt: "2026-12-15T10:07:00.000Z",
      }),
      makeTask({
        id: "d5",
        title: "D5-folded",
        effectiveStatus: "done",
        owner: { botId: "bot-ops", botName: "Ops" },
        updatedAt: "2026-12-15T10:06:00.000Z",
      }),
    ],
    []
  )

  assert.equal(shouldShedFlowGpuLoad(lanes), true)
  assert.equal(shouldShedFlowGpuLoad(lanes.filter((l) => l.id !== "r1")), false)

  // 构造 14 条按时间倒序的混合状态轨道（含较早但未闭环的 r3），验证默认严格保序只折第 13 条起更早轨道
  const manyTasks = Array.from({ length: 14 }, (_, idx) => {
    const mm = String(50 - idx).padStart(2, "0")
    return makeTask({
      id: `lane-${idx + 1}`,
      title: `任务 ${idx + 1}`,
      effectiveStatus: idx === 13 ? "running" : idx === 12 ? "attention" : "done",
      owner: idx === 12 ? { botId: "bot-ui", name: "UI" } : undefined,
      updatedAt: `2026-12-15T10:${mm}:00.000Z`,
    })
  })
  const manyLanes = buildTaskBoardLaneUnits(manyTasks, [])
  const defaultSplit = splitFlowVisibilityLanes(manyLanes)
  assert.equal(defaultSplit.visibleLanes.length, 12)
  assert.deepEqual(
    defaultSplit.collapsedLanes.map((l) => l.id),
    ["lane-13", "lane-14"]
  )

  // 反选 UI 成员时自动展平并释放折叠区命中的 lane-13
  const focusedSplit = splitFlowVisibilityLanes(manyLanes, { focusedBotId: "bot-ui" })
  assert.ok(focusedSplit.visibleLanes.some((l) => l.id === "lane-13"))
  assert.deepEqual(
    focusedSplit.collapsedLanes.map((l) => l.id),
    ["lane-14"]
  )
})

test("getTaskLastExecutedAt 与看板/流向按最后一步执行时间倒序及展示一致", () => {
  const doneWithRecentStep = makeTask({
    id: "step-latest",
    title: "步骤较新已完成",
    effectiveStatus: "done",
    createdAt: "2026-12-15T08:00:00.000Z",
    updatedAt: "2026-12-15T08:10:00.000Z",
    completedAt: "2026-12-15T08:05:00.000Z",
    steps: [
      makeStep("s1", 0, "2026-12-15T08:02:00.000Z"),
      makeStep("s2", 1, "2026-12-15T09:00:00.000Z", { at: "2026-12-15T11:30:00.000Z" }),
    ],
  })
  const runningOlderStep = makeTask({
    id: "running-older",
    title: "执行中但步骤时间更早",
    effectiveStatus: "running",
    createdAt: "2026-12-15T10:00:00.000Z",
    updatedAt: "2026-12-15T10:45:00.000Z",
    steps: [
      makeStep("r1", 0, "2026-12-15T10:40:00.000Z", { state: "running" }),
    ],
  })
  const noStepTask = makeTask({
    id: "no-step",
    title: "无步骤回退 updatedAt",
    effectiveStatus: "attention",
    createdAt: "2026-12-15T07:00:00.000Z",
    updatedAt: "2026-12-15T11:45:00.000Z",
    completedAt: "2026-12-15T12:59:00.000Z", // 不可被 completedAt 拉偏
  })

  assert.equal(getTaskLastExecutedAt(doneWithRecentStep), "2026-12-15T11:30:00.000Z")
  assert.equal(getTaskLastExecutedAt(runningOlderStep), "2026-12-15T10:45:00.000Z")
  assert.equal(getTaskLastExecutedAt(noStepTask), "2026-12-15T11:45:00.000Z")
  assert.ok(
    getTaskLastExecutedTimeMs(noStepTask) > getTaskLastExecutedTimeMs(doneWithRecentStep)
  )

  const lanes = buildTaskBoardLaneUnits(
    [runningOlderStep, doneWithRecentStep, noStepTask],
    []
  )
  assert.deepEqual(
    lanes.map((l) => l.id),
    ["no-step", "step-latest", "running-older"]
  )

  const cardsSrc = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/components/task-board/task-board-cards.tsx"),
    "utf8"
  )
  const flowSrc = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/components/task-board/task-board-flow.tsx"),
    "utf8"
  )
  const popoverSrc = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/components/task-board/task-board-popover.tsx"),
    "utf8"
  )
  assert.ok(cardsSrc.includes("getTaskLastExecutedAt(task)"))
  assert.ok(flowSrc.includes("getTaskLastExecutedAt(task)"))
  assert.ok(popoverSrc.includes("getTaskLastExecutedAt(task)"))
})

test("getMergeablePrimaryTargets、错误文案脱敏与时长格式化", () => {
  const source = makeTask({ id: "t1", groupId: "g1", title: "需求A" })
  const sameGroupOk = makeTask({ id: "t2", groupId: "g1", title: "需求B" })
  const otherGroup = makeTask({ id: "t3", groupId: "g2", title: "他群需求" })
  const ignored = makeTask({
    id: "t4",
    groupId: "g1",
    title: "忽略",
    effectiveStatus: "ignored",
  })
  const alreadyMerged = makeTask({
    id: "t5",
    groupId: "g1",
    title: "已合组",
    mergeGroupId: "mg-9",
  })

  const targets = getMergeablePrimaryTargets(source, [
    source,
    sameGroupOk,
    otherGroup,
    ignored,
    alreadyMerged,
  ])
  assert.deepEqual(
    targets.map((t) => t.id),
    ["t2"]
  )
  assert.deepEqual(getMergeablePrimaryTargets(alreadyMerged, [source, sameGroupOk]), [])

  assert.equal(getAttentionReasonLabel("waiting_user"), "待拍板")
  assert.equal(getAttentionReasonLabel("error_interrupted"), "已中断")
  assert.equal(getAttentionReasonLabel("unclaimed"), "无人认领")

  assert.equal(formatTaskBoardStepDuration(45000), "45s")
  assert.equal(formatTaskBoardStepDuration(125000), "2m")
  assert.equal(formatTaskBoardStepDuration(5400000), "1h30m")

  assert.equal(
    formatTaskBoardError({ code: "botgroup_task_merge_conflict" }),
    "两条需求当前不可合并，请确认同群且未已合并或忽略"
  )
  assert.equal(formatTaskBoardError(new Error("HTTP 500 Internal")), "操作失败，请重试")
})

test("Console 已完整接入平台级任务看板、单群非模态轻抽屉与 aroundSeq 精准回跳", () => {
  const gatewayApiSrc = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/lib/gateway-api.ts"),
    "utf8"
  )
  const appShellSrc = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/components/app-shell.tsx"),
    "utf8"
  )
  const appSrc = fs.readFileSync(path.join(CONSOLE_ROOT, "src/App.tsx"), "utf8")
  const botGroupsSrc = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/views/botgroups-view.tsx"),
    "utf8"
  )
  const popoverSrc = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/components/task-board/task-board-popover.tsx"),
    "utf8"
  )

  assert.ok(gatewayApiSrc.includes("getTaskBoard:"))
  assert.ok(gatewayApiSrc.includes("getTaskBoardBadge:"))
  assert.ok(gatewayApiSrc.includes("mutateTaskBoardTask:"))
  assert.ok(gatewayApiSrc.includes("createTaskBoardMerge:"))
  assert.ok(gatewayApiSrc.includes("deleteTaskBoardMerge:"))
  assert.ok(gatewayApiSrc.includes("aroundSeq"))

  assert.ok(appShellSrc.includes('"task-board"'))
  for (const prop of ["taskBoardAttentionCount", "taskBoardRunningCount"]) {
    assert.ok(appShellSrc.includes(prop) && appSrc.includes(prop))
  }
  assert.ok(appSrc.includes('if (view === "task-board" && hasOpenTasks) setTaskBoardInitialGroupId("")'))
  assert.ok(appSrc.includes("TaskBoardView"))
  assert.ok(appSrc.includes("refreshTaskBoardBadge"))

  assert.ok(botGroupsSrc.includes("TaskBoardGroupDrawer"))
  assert.ok(botGroupsSrc.includes("task_board_changed"))
  assert.ok(botGroupsSrc.includes("aroundSeq"))
  assert.ok(popoverSrc.includes("modal={false}"))
  assert.ok(popoverSrc.includes("showBackdrop={false}"))
})

test("formatShortBotLabel 精确提取短昵称且看板/流向图遵循 shadcn base-nova 平面契约", () => {
  assert.equal(formatShortBotLabel("产品经理 · PM"), "产品经理")
  assert.equal(formatShortBotLabel("资深前端研发工程师 · Frontend"), "资深前端")
  assert.equal(formatShortBotLabel("资深后端开发工程师 · Backend"), "资深后端")
  assert.equal(formatShortBotLabel("架构师 Lead-nmb"), "架构师")
  assert.equal(formatShortBotLabel("运维发布 · Ops"), "运维发布")

  const viewSrc = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/components/task-board/task-board-view.tsx"),
    "utf8"
  )
  const flowSrc = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/components/task-board/task-board-flow.tsx"),
    "utf8"
  )
  const cardsSrc = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/components/task-board/task-board-cards.tsx"),
    "utf8"
  )

  // 零圆角彩弧边条
  assert.equal(viewSrc.includes("border-t-warning"), false)
  assert.equal(viewSrc.includes("border-t-info"), false)
  assert.equal(viewSrc.includes("border-t-success"), false)
  assert.equal(flowSrc.includes("border-l-[3px]"), false)
  assert.ok(viewSrc.includes("MAX_INLINE_GROUPS = 3"))

  // 流向图自然紧凑流与成员短昵称直出
  assert.equal(flowSrc.includes("items-stretch justify-between"), false)
  assert.ok(flowSrc.includes("justify-start gap-3 md:flex-row md:items-center md:gap-6"))
  assert.equal(flowSrc.includes("md:min-w-[740px]"), false)
  assert.ok(flowSrc.includes("WorkflowIcon"))
  assert.ok(flowSrc.includes("formatShortBotLabel"))
  assert.ok(cardsSrc.includes('variant="outline"'))

  // 泳道严格按最新时间倒序（即使旧待关注也不会压过新完成任务）
  const lanesOrder = buildTaskBoardLaneUnits(
    [
      makeTask({
        id: "old-wait",
        title: "旧待拍板",
        effectiveStatus: "attention",
        attentionReason: "waiting_user",
        updatedAt: "2026-12-15T09:00:00.000Z",
      }),
      makeTask({
        id: "new-done",
        title: "新完成",
        effectiveStatus: "done",
        updatedAt: "2026-12-15T11:00:00.000Z",
      }),
    ],
    []
  )
  assert.deepEqual(
    lanesOrder.map((l) => l.id),
    ["new-done", "old-wait"]
  )
})

test("看板请求生命周期", async (t) => {
  const { GlobalRegistrator } = await import("@happy-dom/global-registrator")
  const { act, createElement } = await import("react")
  const { createServer } = await import("vite")
  GlobalRegistrator.register()
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true)
  const server = await createServer({
    configFile: false,
    resolve: { alias: { "@": path.join(CONSOLE_ROOT, "src") } },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  const { createRoot } = await import("react-dom/client")
  const root = createRoot(document.createElement("div"))
  t.after(async () => {
    await act(() => root.unmount())
    await server.close()
    Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT")
    await GlobalRegistrator.unregister()
  })
  const { useTaskBoardData } = await server.ssrLoadModule(
    "/src/components/task-board/use-task-board-data.ts"
  )
  const { gatewayApi } = await server.ssrLoadModule("/src/lib/gateway-api.ts")
  const reads: {
    signal: AbortSignal
    groupId: string
    resolve: (value: string) => void
  }[] = []
  gatewayApi.getTaskBoard = ({
    signal,
    groupId,
  }: {
    signal: AbortSignal
    groupId: string
  }) =>
    new Promise<string>((resolve) => reads.push({ signal, groupId, resolve }))
  let tick!: () => void
  window.setInterval = (fn, ms) => {
    assert.equal(ms, 10_000)
    tick = fn as () => void
    return 1
  }
  let board!: ReturnType<typeof useTaskBoardData>
  function Probe({ active, groupId }: { active: boolean; groupId: string }) {
    board = useTaskBoardData({ active, groupId, range: "today" })
    return null
  }
  const render = (groupId: string, active = true) =>
    act(async () => root.render(createElement(Probe, { active, groupId })))
  const background = () =>
    act(async () => {
      tick()
      window.dispatchEvent(new Event("focus"))
    })

  await t.test("慢首屏跨过轮询和回焦仍能落地", async () => {
    await render("one")
    assert.equal(board.loading, true)
    await background()
    assert.equal(reads.length, 1)
    assert.equal(reads[0].signal.aborted, false)
    await act(async () => reads[0].resolve("first"))
    assert.equal(board.data, "first")
    assert.equal(board.loading, false)
    await background()
    assert.equal(reads.length, 2)
  })

  await t.test("筛选和手动刷新可抢占，旧回包不能解除新请求保护", async () => {
    await render("two")
    assert.ok(reads[1].signal.aborted)
    assert.equal(reads[2].groupId, "two")
    await act(async () => {
      void board.refresh(false)
    })
    assert.ok(reads[2].signal.aborted)
    await act(async () => reads[2].resolve("stale"))
    await background()
    assert.equal(reads.length, 4)
    assert.equal(board.loading, true)
    assert.equal(board.data, "first")
    await act(async () => reads[3].resolve("second"))
    assert.equal(board.loading, false)
    assert.equal(board.data, "second")
  })

  await t.test("失活取消、复位并忽略迟到结果", async () => {
    await render("three")
    assert.equal(board.loading, true)
    await render("three", false)
    assert.ok(reads[4].signal.aborted)
    assert.equal(board.loading, false)
    await act(async () => reads[4].resolve("late"))
    assert.equal(board.data, "second")
    await render("three")
    assert.equal(reads.length, 6)
  })

  await t.test("写入完成后静默抢占最新筛选的请求并复位，卸载取消", async () => {
    let finish!: () => void
    gatewayApi.deleteTaskBoardMerge = () =>
      new Promise<void>((resolve) => {
        finish = resolve
      })
    const write = board.unmerge("three", "merge")
    await render("four")
    assert.ok(reads[5].signal.aborted)
    assert.equal(board.loading, true)
    await act(async () => {
      finish()
    })
    assert.ok(reads[6].signal.aborted)
    assert.equal(reads[7].groupId, "four")
    await act(async () => {
      reads[7].resolve("fourth")
      await write
    })
    assert.equal(board.data, "fourth")
    assert.equal(board.loading, false)
    await background()
    await act(() => root.unmount())
    assert.ok(reads[8].signal.aborted)
  })
})
