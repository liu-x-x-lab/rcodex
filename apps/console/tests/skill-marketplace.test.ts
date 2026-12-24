import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { createSkillInstallQueue } from "../src/lib/skill-install-queue-core.ts"
import { createSourceApi, isCatalogOffline, needsSkillReview, sourceOptions, validateSourceUrl, type MarketSource } from "../src/lib/skill-marketplace-sources.ts"
import {
  classifyRecommendedSkillsState,
  computeBlueprintMissingSkills,
  computeUninstalledRecommendedSkills,
  formatMarketplaceSyncTime,
  formatSkillMarketplaceError,
  isMissingSkillsBannerDismissed,
  markMissingSkillsBannerDismissed,
  safeExternalHttpsUrl,
  SKILL_MARKETPLACE_CATEGORIES,
} from "../src/lib/skill-marketplace-helpers.ts"

const CONSOLE_ROOT = path.resolve(import.meta.dirname, "..")

test("底层异常文案转译：屏蔽 git stderr / ENOENT / ETag / R2 等内部术语并放行安全链接", () => {
  assert.equal(
    formatSkillMarketplaceError(new Error("git clone failed: fatal: repository not found 404")),
    "来源仓库或技能内容暂不可访问"
  )
  assert.equal(
    formatSkillMarketplaceError(new Error("Request timed out after 30000ms")),
    "网络连接超时，请检查网络或代理"
  )
  assert.equal(
    formatSkillMarketplaceError(new Error("symlink escape blocked in subdir ../../../etc")),
    "技能未通过安全或大小校验，暂不可安装"
  )
  assert.equal(
    formatSkillMarketplaceError(new Error("ENOENT: no such file")),
    "来源仓库或技能内容暂不可访问"
  )
  assert.equal(
    safeExternalHttpsUrl("https://github.com/anthropics/skills"),
    "https://github.com/anthropics/skills"
  )
  assert.equal(safeExternalHttpsUrl("javascript:alert(1)"), null)
  assert.equal(safeExternalHttpsUrl("file:///etc/passwd"), null)
  assert.equal(formatMarketplaceSyncTime("2026-12-16T02:00:00.000Z", Date.parse("2026-12-16T02:05:00.000Z")), "已同步 · 5 分钟前")
})

test("全局安装队列限制最大并发为 2、支持同 ID 去重、取消排队、失败重试与部分失败保留", async () => {
  let active = 0
  let maxObserved = 0
  const resolvers = new Map<string, { resolve: () => void; reject: (err: Error) => void }>()
  let settledCalls = 0

  const queue = createSkillInstallQueue({
    maxConcurrency: 2,
    executeInstall: ({ marketId }) => {
      active += 1
      maxObserved = Math.max(maxObserved, active)
      return new Promise<{ alreadyInstalled?: boolean }>((resolve, reject) => {
        resolvers.set(marketId, {
          resolve: () => {
            active -= 1
            resolve({ alreadyInstalled: false })
          },
          reject: (err) => {
            active -= 1
            reject(err)
          },
        })
      })
    },
    executeUpdate: async () => ({}),
    onSettledSuccess: () => {
      settledCalls += 1
    },
  })

  // 入队 3 个不同技能 + 第 1 个重复点击绑定新 botId
  queue.enqueue({ marketId: "skill-1", name: "Skill 1", bindBotIds: ["bot-a"] })
  queue.enqueue({ marketId: "skill-1", name: "Skill 1", bindBotIds: ["bot-b"] })
  queue.enqueue({ marketId: "skill-2", name: "Skill 2" })
  queue.enqueue({ marketId: "skill-3", name: "Skill 3" })
  queue.enqueue({ marketId: "skill-4", name: "Skill 4" })

  const snap1 = queue.getSnapshot()
  assert.equal(snap1.runningCount, 2)
  assert.equal(snap1.queuedCount, 2)
  assert.equal(maxObserved, 2)
  assert.deepEqual(queue.getTask("skill-1")?.bindBotIds, ["bot-a", "bot-b"])

  // 取消尚在排队中的 skill-4
  assert.equal(queue.cancelQueued("skill-4"), true)
  assert.equal(queue.cancelQueued("skill-1"), false)
  assert.equal(queue.getTask("skill-4"), undefined)

  // skill-1 成功，skill-2 失败，队列自动推进 skill-3
  resolvers.get("skill-1")!.resolve()
  resolvers.get("skill-2")!.reject(new Error("network timeout"))
  await new Promise((r) => setTimeout(r, 10))

  const snap2 = queue.getSnapshot()
  assert.equal(snap2.completedCount, 1)
  assert.equal(snap2.failedCount, 1)
  assert.equal(snap2.runningCount, 1)
  assert.equal(settledCalls, 1)
  assert.equal(queue.getTask("skill-3")?.status, "installing")

  // 重试失败的 skill-2
  const retried = queue.retryFailed("skill-2")
  assert.equal(retried?.status, "installing")
  resolvers.get("skill-2")!.resolve()
  resolvers.get("skill-3")!.resolve()
  await new Promise((r) => setTimeout(r, 10))

  const snap3 = queue.getSnapshot()
  assert.equal(snap3.completedCount, 3)
  assert.equal(snap3.failedCount, 0)
  assert.equal(snap3.runningCount, 0)
})

test("修复零技能环境推荐技能漏报：skillsLoaded=true 且本机 0 技能时完整返回缺失并分类", () => {
  const emptyInstalled = new Set<string>()

  // 未加载完成时暂不误报
  assert.deepEqual(
    computeUninstalledRecommendedSkills(["doc-coauthoring", "shadcn"], emptyInstalled, false),
    []
  )

  // 本机 0 技能但加载完成 -> 必须完整返回全部推荐技能
  assert.deepEqual(
    computeUninstalledRecommendedSkills(["doc-coauthoring", "shadcn"], emptyInstalled, true),
    ["doc-coauthoring", "shadcn"]
  )

  // 组织蓝图本机 0 技能场景同样生效，且只统计已启用成员
  assert.deepEqual(
    computeBlueprintMissingSkills(
      [
        { memberKey: "pm", recommendedSkills: ["doc-coauthoring"] },
        { memberKey: "fe", recommendedSkills: ["shadcn"] },
        { memberKey: "skipped", recommendedSkills: ["qa-only"] },
      ],
      new Set(["pm", "fe"]),
      emptyInstalled,
      true
    ),
    ["doc-coauthoring", "shadcn"]
  )

  // 结合 /resolve 结果输出 ready / installable / unavailable 三态
  const resolved = new Map([
    [
      "shadcn",
      {
        id: "shadcn",
        found: true,
        installed: false,
        installable: true,
        name: "shadcn/ui",
      },
    ],
  ])
  const states = classifyRecommendedSkillsState(
    ["shadcn", "custom-local-only"],
    emptyInstalled,
    resolved,
    true
  )
  assert.deepEqual(
    states.map((s) => [s.id, s.status]),
    [
      ["shadcn", "installable"],
      ["custom-local-only", "unavailable"],
    ]
  )
})

test("缺失推荐技能忽略状态按作用域与技能签名持久化防打扰", () => {
  const mem = new Map<string, string>()
  const fakeStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => {
      mem.set(k, v)
    },
  }
  assert.equal(isMissingSkillsBannerDismissed("bot", "bot-1", ["shadcn", "ui-ux-pro-max"], fakeStorage), false)
  markMissingSkillsBannerDismissed("bot", "bot-1", ["ui-ux-pro-max", "shadcn"], fakeStorage)
  assert.equal(isMissingSkillsBannerDismissed("bot", "bot-1", ["shadcn", "ui-ux-pro-max"], fakeStorage), true)
  assert.equal(isMissingSkillsBannerDismissed("bot", "bot-1", ["shadcn"], fakeStorage), false)
})

test("8 大频道定义完整且 UI 组件严禁泄露内部技术术语并落实核心触点", () => {
  assert.equal(SKILL_MARKETPLACE_CATEGORIES.length, 8)

  const uiFiles = [
    "src/components/skills/skill-marketplace-panel.tsx",
    "src/components/skills/skill-marketplace-detail-drawer.tsx",
    "src/components/skills/starter-pack-install-dialog.tsx",
    "src/components/skills/skill-install-queue-pill.tsx",
    "src/components/taskbot-skills-panel.tsx",
  ]
  const forbiddenTokens = ["ETag", "git clone", "L1/L2", "clientRequestId"]
  for (const rel of uiFiles) {
    const content = fs.readFileSync(path.join(CONSOLE_ROOT, rel), "utf8")
    for (const token of forbiddenTokens) {
      assert.ok(!content.includes(token), `${rel} 不得向 UI 暴露内部术语: ${token}`)
    }
  }

  const skillsView = fs.readFileSync(path.join(CONSOLE_ROOT, "src/views/skills-view.tsx"), "utf8")
  assert.ok(skillsView.includes('value="market"'))
  assert.ok(skillsView.includes("逛技能市场"))

  const botSkillsPanel = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/components/taskbot-skills-panel.tsx"),
    "utf8"
  )
  assert.ok(botSkillsPanel.includes("<Sheet"))
  assert.ok(botSkillsPanel.includes("推荐与市场"))
  assert.ok(!botSkillsPanel.includes("DialogDescription"))

  const createDrawer = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/components/taskbot-create-drawer.tsx"),
    "utf8"
  )
  assert.ok(createDrawer.includes("installedSkillsLoaded"))
  assert.ok(!createDrawer.includes("installedSkills.size > 0"))

  const applyDialog = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/components/templates/blueprint-apply-dialog.tsx"),
    "utf8"
  )
  assert.ok(applyDialog.includes("installedSkillsLoaded"))
  assert.ok(!applyDialog.includes("installedSkills.size === 0"))
})

const community: MarketSource = {
  id: "one", name: "Community", url: "https://example.org/skills", kind: "git_repo",
  enabled: true, preset: true, builtin: false, stale: false, syncing: false, skillCount: 20,
}

test("市场源按启用状态筛选，官方源预热及局部失败不会禁用其他源", () => {
  const disabled = { ...community, id: "two", enabled: false }
  assert.deepEqual(sourceOptions([community, disabled]), { "": "全部市场源", one: "Community" })
  const failed = { ...community, lastError: "source_fetch_failed" }
  assert.equal(isCatalogOffline({ offline: true, sourcesSummary: [failed, community] }), false)
  assert.equal(isCatalogOffline({ offline: true, sourcesSummary: [{ ...failed, syncing: true }] }), false)
  assert.equal(isCatalogOffline({ sourcesSummary: [disabled, failed] }), true)
  assert.equal(isCatalogOffline({ offline: true }), true)
  assert.ok(validateSourceUrl("https://EXAMPLE.org/skills.git/", [community]))
  assert.ok(validateSourceUrl("https://me:pass@example.org/a", []))
  assert.ok(validateSourceUrl("http://example.org/a", []))
  assert.equal(validateSourceUrl("https://example.org/b.json", [community]), "")
})

test("市场源增删启停与刷新契约，HTTP 成功但刷新失败也需提示", async () => {
  const calls: Array<{ path: string; options?: RequestInit }> = []
  const api = createSourceApi(async <T>(path: string, options?: RequestInit) => {
    calls.push({ path, options })
    return { items: [community], source: community, refreshed: false, error: "source_empty" } as T
  })
  const controller = new AbortController()
  await api.list()
  await api.add({ url: community.url, gitRef: "dev" }, controller.signal)
  await api.toggle("one", false)
  await assert.rejects(api.refresh("one"), /未找到有效技能/)
  await api.remove("one")
  await api.refreshAll()
  const prefix = "/skill-center/marketplace/sources"
  assert.deepEqual(calls.map(c => [c.options?.method ?? "GET", c.path]), [
    ["GET", prefix], ["POST", prefix], ["PATCH", prefix + "/one"],
    ["POST", prefix + "/one/refresh"], ["DELETE", prefix + "/one"], ["POST", prefix + "/refresh"],
  ])
  assert.equal(calls[1].options?.signal, controller.signal)
  assert.deepEqual(JSON.parse(String(calls[1].options?.body)), { url: community.url, gitRef: "dev", kind: "auto" })
  assert.deepEqual(JSON.parse(String(calls[2].options?.body)), { enabled: false })
})

test("脚本或自定义源必须预览；抽屉与智能体入口均使用同一确认规则", () => {
  assert.ok(needsSkillReview({ trustLevel: "community", hasScripts: true }))
  assert.ok(needsSkillReview({ trustLevel: "community", scriptFiles: ["scripts/main.py"] }))
  assert.ok(needsSkillReview({ trustLevel: "custom" }))
  assert.equal(needsSkillReview({ trustLevel: "community", scriptFiles: [] }), false)
  for (const file of ["skills/skill-marketplace-panel", "taskbot-skills-panel"]) {
    const src = fs.readFileSync(path.join(CONSOLE_ROOT, "src/components", file + ".tsx"), "utf8")
    assert.match(src, /needsSkillReview\(item\)/)
    assert.match(src, /<SkillMarketplaceDetailDrawer/)
  }
  const drawer = fs.readFileSync(path.join(CONSOLE_ROOT, "src/components/skills/skill-marketplace-detail-drawer.tsx"), "utf8")
  assert.match(drawer, /previewSource === "excerpt_fallback"/)
  assert.match(drawer, /确认并安装/)
})

test("跨源冲突保留 409 建议 ID 与绑定，覆盖授权失败后不会自动复用", async () => {
  const details = { existingSkillId: "pdf", suggestedSkillId: "one--pdf", existingSourceId: "other" }
  const choices: unknown[] = []
  const queue = createSkillInstallQueue({
    executeUpdate: async () => {},
    executeInstall: async input => {
      choices.push(input.choice)
      if (!input.choice) throw Object.assign(new Error("conflict"), { code: "skill_id_conflict", status: 409, details })
      if (input.choice.conflictStrategy === "overwrite") throw new Error("offline")
      return { item: { id: input.choice.targetSkillId } }
    },
  })
  const task = { marketId: "one--pdf", name: "PDF", bindBotIds: ["bot"] }
  const settle = () => new Promise(resolve => setImmediate(resolve))
  queue.enqueue(task)
  await settle()
  assert.deepEqual(queue.getTask(task.marketId)?.conflict, details)
  queue.enqueue({ ...task, choice: { conflictStrategy: "overwrite" } })
  await settle()
  queue.retryFailed(task.marketId)
  await settle()
  assert.deepEqual(choices, [undefined, { conflictStrategy: "overwrite" }, undefined])
  queue.enqueue({ ...task, choice: { conflictStrategy: "rename", targetSkillId: details.suggestedSkillId } })
  await settle()
  assert.equal(queue.getTask(task.marketId)?.installedSkillId, details.suggestedSkillId)
  assert.deepEqual(queue.getTask(task.marketId)?.bindBotIds, task.bindBotIds)
})

test("技能、MCP 与插件五个列表共用紧凑壳体及响应式栅格", () => {
  const read = (file: string) => fs.readFileSync(path.join(CONSOLE_ROOT, "src", file + ".tsx"), "utf8")
  const shared = read("components/catalog-controls")
  assert.match(shared, /export const catalogHeader\s*=[^\n]*min-h-\[52px\]/)
  assert.match(shared, /max-w-7xl px-4 py-3.5 sm:px-5/)
  assert.match(shared, /grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-3/)
  for (const file of ["views/skills-view", "views/plugins-view"]) {
    const page = read(file)
    assert.match(page, /<header className=\{catalogHeader\}/)
    assert.match(page, /<ScrollArea/)
    assert.match(page, /className=\{catalogBody\}/)
  }
  for (const file of ["views/skills-view", "components/skills/mcp-tools-panel", "components/skills/skill-marketplace-panel",
    "components/system-plugins-panel", "components/plugins/plugin-marketplace-panel"]) {
    assert.match(read(file), /className=\{catalogGrid\}/)
  }
  assert.doesNotMatch(read("components/system-plugins-panel"), /插件目录：|enabledCount/)
  for (const file of ["components/skills/skill-marketplace-detail-drawer", "components/plugins/plugin-marketplace-panel"]) {
    assert.ok(read(file).includes("sm:max-w-[480px]"))
  }
})
