import assert from "node:assert/strict"
import test from "node:test"
import {
  buildTargetScheduleMutation,
  scheduleFormValuesFromItem,
  toDateTimeLocalValue,
} from "../src/lib/target-schedule-form.ts"

test("scheduleFormValuesFromItem 完整恢复协作群任务编辑字段", () => {
  const values = scheduleFormValuesFromItem({
    id: "schedule-1",
    version: 3,
    name: "每日巡检",
    status: "active",
    executionMode: "botgroup",
    targetGroupId: "group-1",
    targetMentions: ["bot-a"],
    prompt: "检查构建状态",
    trigger: {
      type: "interval",
      intervalSeconds: 900,
      timezone: "America/New_York",
    },
    notificationChannelIds: ["channel-1"],
  })

  assert.deepEqual(values, {
    name: "每日巡检",
    prompt: "检查构建状态",
    triggerType: "interval",
    expression: "0 9 * * *",
    runAtLocal: values.runAtLocal,
    intervalMinutes: 15,
    timezone: "America/New_York",
    deliveryMode: "source_session",
    selectedMentions: ["bot-a"],
    selectedChannelIds: ["channel-1"],
  })
  assert.match(values.runAtLocal, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
})

test("buildTargetScheduleMutation 保留协作群目标并按编辑值生成更新载荷", () => {
  const payload = buildTargetScheduleMutation({
    targetKind: "botgroup",
    targetId: "group-1",
    values: {
      name: "  工作日巡检  ",
      prompt: "  检查服务状态  ",
      triggerType: "cron",
      expression: " 0 9 * * 1-5 ",
      runAtLocal: "2026-12-11T09:00",
      intervalMinutes: 60,
      timezone: "Europe/London",
      deliveryMode: "source_session",
      selectedMentions: ["bot-a"],
      selectedChannelIds: ["channel-1"],
    },
  })

  assert.equal(payload.name, "工作日巡检")
  assert.equal(payload.prompt, "检查服务状态")
  assert.equal(payload.executionMode, "botgroup")
  assert.equal(payload.targetGroupId, "group-1")
  assert.equal(payload.expression, "0 9 * * 1-5")
  assert.deepEqual(payload.targetMentions, ["bot-a"])
  assert.deepEqual(payload.notificationChannelIds, ["channel-1"])
  assert.equal(payload.timezone, "Europe/London")
})

test("toDateTimeLocalValue 按本地时间格式化且无有效时间时回退", () => {
  const local = new Date(2026, 11, 11, 9, 30)
  assert.equal(toDateTimeLocalValue(local.toISOString()), "2026-12-11T09:30")
  assert.equal(
    toDateTimeLocalValue("", local.getTime() - 30 * 60_000),
    "2026-12-11T09:30",
    "空值应使用注入的默认时间"
  )
})
