import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import {
  getBotGroupDraftSyncKey,
  shouldSyncEditDrawerDraft,
} from "../src/lib/botgroup-draft-sync.ts"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const consoleRoot = path.resolve(__dirname, "..")

test("getBotGroupDraftSyncKey 在执行期 stats 变更时保持稳定，仅随 id 或 updatedAt 变化", () => {
  const baseGroup = {
    id: "group-1",
    updatedAt: "2026-12-16T04:00:00.000Z",
    stats: {
      latestSeq: 12,
      activeCount: 2,
      lastMessagePreview: "思考中",
    },
  }
  const key1 = getBotGroupDraftSyncKey(baseGroup)
  const keyWithStatsChurn = getBotGroupDraftSyncKey({
    ...baseGroup,
    stats: {
      latestSeq: 28,
      activeCount: 3,
      lastMessagePreview: "刚产出结论",
    },
  })
  const keyWithUpdatedConfig = getBotGroupDraftSyncKey({
    ...baseGroup,
    updatedAt: "2026-12-16T04:01:00.000Z",
  })
  const keyWithDifferentGroup = getBotGroupDraftSyncKey({
    ...baseGroup,
    id: "group-2",
  })

  assert.equal(key1, keyWithStatsChurn)
  assert.notEqual(key1, keyWithUpdatedConfig)
  assert.notEqual(key1, keyWithDifferentGroup)
  assert.equal(getBotGroupDraftSyncKey(null), "")
})

test("shouldSyncEditDrawerDraft 隔离 stats 刷新并保护已脏草稿不被重置", () => {
  const syncKey = "group-1:2026-12-16T04:00:00.000Z"

  // 执行中 stats 变更导致对象重建，但 groupSyncKey 未变，不重同步
  assert.equal(
    shouldSyncEditDrawerDraft({
      mode: "edit",
      groupId: "group-1",
      groupSyncKey: syncKey,
      lastSyncedGroupId: "group-1",
      lastSyncedKey: syncKey,
      isDirty: false,
    }),
    false
  )

  // 点击「+ 加入」后立即标脏，即便同群 updatedAt 变化也绝不冲刷草稿
  assert.equal(
    shouldSyncEditDrawerDraft({
      mode: "edit",
      groupId: "group-1",
      groupSyncKey: "group-1:2026-12-16T04:02:00.000Z",
      lastSyncedGroupId: "group-1",
      lastSyncedKey: syncKey,
      isDirty: true,
    }),
    false
  )

  // 保存成功清空 dirty 后若服务端 updatedAt 变更，允许同步最新基线
  assert.equal(
    shouldSyncEditDrawerDraft({
      mode: "edit",
      groupId: "group-1",
      groupSyncKey: "group-1:2026-12-16T04:02:00.000Z",
      lastSyncedGroupId: "group-1",
      lastSyncedKey: syncKey,
      isDirty: false,
    }),
    true
  )

  // 切换群必须重同步
  assert.equal(
    shouldSyncEditDrawerDraft({
      mode: "edit",
      groupId: "group-2",
      groupSyncKey: "group-2:2026-12-16T04:00:00.000Z",
      lastSyncedGroupId: "group-1",
      lastSyncedKey: syncKey,
      isDirty: true,
    }),
    true
  )

  // 非 edit 模式不同步
  assert.equal(
    shouldSyncEditDrawerDraft({
      mode: "create",
      groupId: "group-1",
      groupSyncKey: syncKey,
      lastSyncedGroupId: "",
      lastSyncedKey: "",
      isDirty: false,
    }),
    false
  )
})

test("BotGroupsView 与 BotGroupSettingsDrawer 保持防闪动、dirty 同步保护与编辑报错留驻约束", () => {
  const viewSource = fs.readFileSync(
    path.join(consoleRoot, "src/views/botgroups-view.tsx"),
    "utf8"
  )
  const drawerSource = fs.readFileSync(
    path.join(consoleRoot, "src/components/botgroup-settings-drawer.tsx"),
    "utf8"
  )

  // 1. 提交阶段同步 isDrawerDirtyRef 与 config-only 同步键
  assert.match(viewSource, /const isDrawerDirtyRef = React\.useRef\(isDrawerDirty\)[\s\S]*?React\.useLayoutEffect\(\(\) => \{\s+isDrawerDirtyRef\.current = isDrawerDirty/)
  assert.match(viewSource, /const activeGroupConfigKey = getBotGroupDraftSyncKey\(activeGroup\)/)
  assert.match(viewSource, /\[groupEditorMode, activeGroupConfigKey, allBots, modelCatalog\]/)

  // 2. handleDrawerDraftChange 同步标记 dirty 且使用稳定引用透传给抽屉
  assert.match(viewSource, /const handleDrawerDraftChange = React\.useCallback[\s\S]*?isDrawerDirtyRef\.current = true/)
  assert.match(viewSource, /<BotGroupSettingsDrawer[\s\S]*?activeGroup=\{drawerActiveGroup\}[\s\S]*?onDraftChange=\{handleDrawerDraftChange\}/)
  assert.match(viewSource, /onAiDraftHydrated=\{handleAiDraftHydrated\}/)
  assert.match(viewSource, /onCancelDiscardPrompt=\{handleCancelDiscardPrompt\}/)

  // 3. 编辑保存异常写入 groupCommitError 并在抽屉以 alert 内联留驻
  assert.match(viewSource, /async function persistGroupEditChanges[\s\S]*?catch \(err\)[\s\S]*?setGroupCommitError\(message\)/)
  assert.match(drawerSource, /\[draft\.members, draft\.pendingNewBots, draft\.workspacePath, remainingBots\.length, onDraftChange\]/)
  assert.match(drawerSource, /\{commitErrorMessage && \(\s*<div\s+role="alert"/)
})
