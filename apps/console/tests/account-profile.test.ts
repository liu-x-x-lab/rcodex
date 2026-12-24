import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import {
  DEFAULT_ACCOUNT_DISPLAY_NAME,
  getAccountProfileSnapshot,
  getPresetAvatarsSnapshot,
  normalizeAccountProfile,
  refreshGlobalAccountProfile,
  resetGlobalAccountProfile,
  resolveAccountAvatarMediaUrl,
  setGlobalAccountProfile,
  validateAvatarFile,
  validateDisplayName,
} from "../src/lib/account-profile-state.ts"
import { buildInteractionFlowRounds } from "../src/lib/botgroup-interaction-flow.ts"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SRC_ROOT = path.resolve(__dirname, "../src")

test("normalizeAccountProfile 与头像 URL 缓存破坏规则", () => {
  assert.equal(normalizeAccountProfile(null), null)
  assert.equal(normalizeAccountProfile({ displayName: "没有账号名" }), null)

  const profile = normalizeAccountProfile({
    username: "admin",
    displayName: "  产品负责人\n",
    avatarMode: "custom",
    avatarUrl: "/account/avatar/admin",
    avatarVersion: 3,
  })
  assert.ok(profile)
  assert.equal(profile.displayName, "产品负责人")
  assert.equal(resolveAccountAvatarMediaUrl(profile), "/account/avatar/admin?v=3")

  const alreadyVersioned = normalizeAccountProfile({
    username: "admin",
    displayName: "",
    avatarMode: "preset",
    avatarPresetId: "fox",
    avatarUrl: "/taskbots/avatars/preset-fox.png?v=1",
    avatarVersion: 5,
  })
  assert.ok(alreadyVersioned)
  assert.equal(alreadyVersioned.displayName, DEFAULT_ACCOUNT_DISPLAY_NAME)
  assert.equal(
    resolveAccountAvatarMediaUrl(alreadyVersioned),
    "/taskbots/avatars/preset-fox.png?v=1"
  )
})

test("昵称与上传头像文件校验边界", () => {
  assert.deepEqual(validateDisplayName("   "), { ok: false, message: "昵称不能为空" })
  assert.deepEqual(validateDisplayName("a\nb"), { ok: false, message: "昵称仅支持单行文本" })
  assert.equal(validateDisplayName("a".repeat(25)).ok, false)
  assert.deepEqual(validateDisplayName("  刘伟  "), { ok: true, value: "刘伟" })

  assert.equal(validateAvatarFile({ type: "image/gif", name: "a.gif", size: 1024 }).ok, false)
  assert.equal(
    validateAvatarFile({ type: "image/png", name: "big.png", size: 2 * 1024 * 1024 + 1 }).ok,
    false
  )
  assert.equal(validateAvatarFile({ type: "image/webp", name: "ok.webp", size: 4096 }).ok, true)
})

test("refreshGlobalAccountProfile 在旧 Gateway 404 时静默降级为 unsupported", async (t) => {
  const origFetch = globalThis.fetch
  const origWindow = Object.getOwnPropertyDescriptor(globalThis, "window")
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { location: { pathname: "/", origin: "http://127.0.0.1:8787" } },
  })
  t.after(() => {
    resetGlobalAccountProfile()
    globalThis.fetch = origFetch
    if (origWindow) Object.defineProperty(globalThis, "window", origWindow)
    else Reflect.deleteProperty(globalThis, "window")
  })

  globalThis.fetch = async () =>
    new Response(JSON.stringify({ error: "not_found" }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    })

  const loaded = await refreshGlobalAccountProfile({ force: true })
  assert.equal(loaded, null)
  const snap = getAccountProfileSnapshot()
  assert.equal(snap.supported, false)
  assert.equal(snap.loaded, true)
  assert.equal(snap.error, "")

  setGlobalAccountProfile({
    username: "admin",
    displayName: "测试昵称",
    avatarMode: "preset",
    avatarPresetId: "orca",
    avatarVersion: 1,
  })
  assert.equal(getAccountProfileSnapshot().supported, true)
  assert.equal(getAccountProfileSnapshot().profile?.displayName, "测试昵称")
})

test("交互流图根节点与决策节点跟随当前账号自定义昵称", () => {
  const rounds = buildInteractionFlowRounds({
    adminDisplayName: "研发一号",
    members: [
      {
        botId: "bot-a",
        name: "架构师",
        role: "lead",
        handle: "lead",
      },
    ],
    liveActivities: [],
    messages: [
      {
        seq: 1,
        groupId: "g1",
        senderType: "user",
        senderName: "管理员",
        kind: "chat",
        content: "@lead 请给方案",
        createdAt: "2026-12-07T10:00:00.000Z",
      },
      {
        seq: 2,
        groupId: "g1",
        senderType: "bot",
        senderBotId: "bot-a",
        senderName: "架构师",
        kind: "chat",
        content: "请拍板选择方案 A 或 B",
        createdAt: "2026-12-07T10:01:00.000Z",
        meta: { askUser: true },
      },
      {
        seq: 3,
        groupId: "g1",
        senderType: "user",
        senderName: "管理员",
        kind: "chat",
        content: "选择方案 A",
        createdAt: "2026-12-07T10:02:00.000Z",
      },
    ],
  })

  assert.equal(rounds.length, 1)
  const nodes = rounds[0]!.nodes
  const root = nodes.find((n) => n.kind === "root")
  const decision = nodes.find((n) => n.kind === "decision")
  assert.equal(root?.name, "研发一号")
  assert.equal(decision?.name, "研发一号")
})

test("Console 个人资料与头像组件不含“恢复默认头像”或“修改密码”UI", () => {
  const files = [
    path.join(SRC_ROOT, "components/account-profile-card.tsx"),
    path.join(SRC_ROOT, "components/account-avatar-picker-dialog.tsx"),
  ]
  for (const file of files) {
    const content = fs.readFileSync(file, "utf8")
    assert.equal(content.includes("恢复默认头像"), false, `${file} 不应包含恢复默认头像`)
    assert.equal(content.includes("修改密码"), false, `${file} 不应包含修改密码`)
  }
})

test("useSyncExternalStore 快照函数必须保持严格引用稳定，避免触发 React Error #185", () => {
  resetGlobalAccountProfile()
  const p1 = getAccountProfileSnapshot()
  const p2 = getAccountProfileSnapshot()
  assert.strictEqual(p1, p2)

  const a1 = getPresetAvatarsSnapshot()
  const a2 = getPresetAvatarsSnapshot()
  assert.strictEqual(a1, a2)
  assert.deepEqual(a1, [])
})

test("SystemView 仅在个人资料卡保留退出登录，且不展示冗余同步范围或操作引导副标题", () => {
  const systemViewSource = fs.readFileSync(path.join(SRC_ROOT, "views/system-view.tsx"), "utf8")
  const accountCardSource = fs.readFileSync(
    path.join(SRC_ROOT, "components/account-profile-card.tsx"),
    "utf8"
  )
  const avatarPickerSource = fs.readFileSync(
    path.join(SRC_ROOT, "components/account-avatar-picker-dialog.tsx"),
    "utf8"
  )
  assert.equal(accountCardSource.includes("退出登录"), true)
  assert.equal(
    accountCardSource.includes("昵称与头像变更将同步到侧边栏名片"),
    false
  )
  assert.equal(avatarPickerSource.includes("选择后可拖拽并缩放裁剪为正方形头像"), false)
  assert.equal(systemViewSource.includes("<AccountProfileCard onLogout={onLogout} />"), true)
  assert.equal(systemViewSource.includes("账号会话"), false)
  assert.equal(systemViewSource.includes("清除当前浏览器登录凭证并返回登录页"), false)
  assert.equal(systemViewSource.includes("LogOutIcon"), false)
})
