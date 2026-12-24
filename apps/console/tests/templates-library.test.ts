import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import {
  buildBlueprintMemberOverrides,
  buildDuplicateSafeDisplayMessage,
  collectBlueprintKnowledgeFiles,
  createClientRequestId,
  filterRoleTemplatesClientSide,
  formatSanitizationFieldLabel,
  getExecutionModeLabel,
  getRoleKindBadgeClass,
  getRoleKindLabel,
  getTemplateCategoryLabel,
  getWorkspaceRequirementLabel,
  getWorktreeModeLabel,
  hasBlockingSanitizationFindings,
  isRecommendedSkillInstalled,
  normalizeInstalledSkillNames,
  summarizeBlueprintMemberSelection,
  toBlueprintModelSelection,
  type OrgBlueprint,
  type OrgBlueprintMemberSpec,
  type RoleTemplateSummary,
} from "../src/lib/template-library-helpers.ts"

const CONSOLE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")

const FORBIDDEN_UI_COPY_TERMS = [
  "TASKBOT_MAX_BOTS",
  "BOTGROUP_MAX_GROUPS",
  "secrets.json",
  "MEMORY.md",
  "IDENTITY.md",
  "SOUL.md",
  "字段白名单",
  "孤儿智能体",
  "原子化回滚",
  "软依赖",
  "侧边栏名片",
] as const

test("成员角色徽章与分类语义标签覆盖全量枚举且使用语义主题 Token", () => {
  assert.match(getRoleKindBadgeClass("lead"), /bg-primary\/10/)
  assert.match(getRoleKindBadgeClass("dev"), /bg-info-soft/)
  assert.match(getRoleKindBadgeClass("ops"), /bg-warning-soft/)
  assert.match(getRoleKindBadgeClass("reviewer"), /bg-success-soft/)
  assert.match(getRoleKindBadgeClass("specialist"), /bg-muted/)

  assert.equal(getRoleKindLabel("lead"), "负责人")
  assert.equal(getRoleKindLabel("reviewer"), "评审")
  assert.equal(getTemplateCategoryLabel("engineering"), "研发工程")
  assert.equal(getTemplateCategoryLabel("product-design"), "产品设计")
  assert.equal(getTemplateCategoryLabel("content-growth"), "内容增长")
  assert.equal(getExecutionModeLabel("direct"), "直接执行")
  assert.equal(getExecutionModeLabel("plan-then-execute"), "先规划后执行")
  assert.equal(getWorktreeModeLabel("isolated"), "独立工作副本")
  assert.equal(getWorkspaceRequirementLabel(true), "建议绑定目录")
  assert.equal(getWorkspaceRequirementLabel(false), "目录可选")
})

test("蓝图成员覆盖与新建/复用计数严格对齐后端 memberKey 契约", () => {
  const members: OrgBlueprintMemberSpec[] = [
    {
      memberKey: "pm",
      roleTemplateId: "builtin-role-pm",
      name: "产品经理",
      role: "lead",
      handle: "pm",
      focus: "需求拆解",
      avatar: {},
      recommendedSkills: ["brainstorming"],
      identity: "",
      soul: "",
      knowledgeFiles: [{ path: "prd-template.md", content: "# PRD" }],
    },
    {
      memberKey: "frontend",
      roleTemplateId: "builtin-role-frontend",
      name: "前端研发",
      role: "dev",
      handle: "frontend",
      focus: "UI 落地",
      avatar: {},
      recommendedSkills: [],
      identity: "",
      soul: "",
    },
    {
      memberKey: "ops",
      name: "运维发布",
      role: "ops",
      handle: "ops",
      focus: "发布核对",
      avatar: {},
      recommendedSkills: [],
      identity: "",
      soul: "",
    },
  ]

  const reusableBots = {
    pm: { botId: "bot-pm-1", name: "产品经理", avatar: {} },
    ops: { botId: "bot-ops-1", name: "运维发布", avatar: {} },
  }

  const reuseOverrides = buildBlueprintMemberOverrides(members, reusableBots, true)
  const reuseSummary = summarizeBlueprintMemberSelection(members, reuseOverrides, reusableBots)
  assert.deepEqual(reuseSummary, {
    includedCount: 3,
    createCount: 1,
    reuseCount: 2,
    hasReusableCandidates: true,
  })

  // 取消勾选一名且把 ops 切回新建副本
  const adjusted = reuseOverrides.map((item) => {
    if (item.memberKey === "frontend") return { ...item, included: false }
    if (item.memberKey === "ops") return { ...item, mode: "create" as const, reuseBotId: undefined }
    return item
  })
  const adjustedSummary = summarizeBlueprintMemberSelection(members, adjusted, reusableBots)
  assert.deepEqual(adjustedSummary, {
    includedCount: 2,
    createCount: 1,
    reuseCount: 1,
    hasReusableCandidates: true,
  })

  const mockBp: OrgBlueprint = {
    id: "builtin-bp-fullstack-dev",
    source: "builtin",
    name: "全栈研发协作组",
    description: "测试",
    category: "engineering",
    memberCount: members.length,
    memberPreviews: members,
    requiresWorkspace: true,
    defaultWorktreeMode: "isolated",
    tags: [],
    updatedAt: "2026-12-01T00:00:00.000Z",
    orchestration: {
      autonomousEnabled: true,
      maxAutonomousHops: 16,
      guidelines: "# 协作规约",
    },
    members,
  }
  assert.deepEqual(collectBlueprintKnowledgeFiles(mockBp), [
    { memberName: "产品经理", path: "prd-template.md" },
  ])
  assert.equal(toBlueprintModelSelection({ provider: "" }), undefined)
  assert.deepEqual(
    toBlueprintModelSelection({ provider: "codex", model: "gpt-5.4", reasoningEffort: "high" }),
    { provider: "codex", model: "gpt-5.4", reasoningEffort: "high" }
  )
})

test("本地技能安装匹配、高风险脱敏拦截与前端筛选逻辑正确", () => {
  const installed = normalizeInstalledSkillNames([
    { id: "ui-ux-pro-max", name: "UI UX Pro Max" },
    { id: "systematic-debugging" },
  ])
  assert.equal(isRecommendedSkillInstalled("UI-UX-PRO-MAX", installed), true)
  assert.equal(isRecommendedSkillInstalled("missing-skill", installed), false)

  assert.equal(
    hasBlockingSanitizationFindings([
      {
        ruleId: "abs_unix_path",
        field: "identity",
        matchPreview: "/home/a",
        suggestion: "替换为相对路径",
        severity: "warn",
      },
    ]),
    false
  )
  assert.equal(
    hasBlockingSanitizationFindings([
      {
        ruleId: "secret_token",
        field: "soul",
        matchPreview: "sk-****",
        suggestion: "移除密钥",
        severity: "block",
      },
    ]),
    true
  )
  assert.equal(formatSanitizationFieldLabel("orchestration.guidelines"), "群协作规约")
  assert.equal(formatSanitizationFieldLabel("members[pm].identity"), "成员 pm · 角色身份")
  assert.equal(formatSanitizationFieldLabel("knowledgeFiles[0].content"), "知识文档")

  const roles: RoleTemplateSummary[] = [
    {
      id: "r1",
      source: "builtin",
      name: "前端架构师",
      description: "负责前端高保真还原",
      category: "engineering",
      recommendedRole: "dev",
      defaultHandle: "frontend",
      avatar: {},
      recommendedSkills: ["shadcn"],
      knowledgeFileCount: 0,
      executionMode: "plan-then-execute",
      tags: ["React", "TypeScript"],
      updatedAt: "2026-12-10T00:00:00Z",
    },
    {
      id: "r2",
      source: "custom",
      name: "内容编辑",
      description: "负责公众号撰写",
      category: "content-growth",
      recommendedRole: "specialist",
      defaultHandle: "writer",
      avatar: {},
      recommendedSkills: [],
      knowledgeFileCount: 2,
      executionMode: "direct",
      tags: ["公众号"],
      updatedAt: "2026-12-10T00:00:00Z",
    },
  ]

  assert.equal(filterRoleTemplatesClientSide(roles, { source: "custom" }).length, 1)
  assert.equal(filterRoleTemplatesClientSide(roles, { q: "react" })[0]?.id, "r1")
  assert.equal(filterRoleTemplatesClientSide(roles, { category: "content-growth" })[0]?.id, "r2")
  assert.equal(buildDuplicateSafeDisplayMessage("研发团队", ["研发团队"]), true)
  assert.match(createClientRequestId("bp"), /^bp-/)
})

test("人才市场组件严禁引用旧版废弃字段与旧模板术语，且不含内部术语泄漏", () => {
  const uiFiles = [
    "src/views/templates-view.tsx",
    "src/components/templates/template-cards.tsx",
    "src/components/templates/template-empty-guides.tsx",
    "src/components/templates/blueprint-apply-dialog.tsx",
    "src/components/templates/save-template-dialog.tsx",
    "src/components/botgroup-list-sidebar.tsx",
    "src/components/botgroup-settings-drawer.tsx",
  ]
  const legacyCopyTerms = ["模板库", "组织蓝图", "角色模板", "我的模板"] as const
  const legacyContractPatterns = [
    /\bblueprintDetail\.guidelines\b/,
    /\bblueprintDetail\.knowledgeFiles\b/,
    /\bblueprintDetail\.autonomousEnabled\b/,
    /\bworkspaceRequirement\b/,
    /\bmember\.roleKind\b/,
    /\bmember\.key\b/,
    /\brole\.roleKind\b/,
    /\brole\.knowledgeCount\b/,
    /\broleDetail\.roleKind\b/,
  ]
  for (const rel of uiFiles) {
    const content = fs.readFileSync(path.join(CONSOLE_ROOT, rel), "utf8")
    for (const term of FORBIDDEN_UI_COPY_TERMS) {
      assert.equal(
        content.includes(term),
        false,
        `${rel} contains forbidden UI copy term: ${term}`
      )
    }
    for (const term of legacyCopyTerms) {
      assert.equal(
        content.includes(term),
        false,
        `${rel} still contains legacy copy term: ${term}`
      )
    }
    for (const pattern of legacyContractPatterns) {
      assert.equal(
        pattern.test(content),
        false,
        `${rel} references legacy mismatched field: ${pattern}`
      )
    }
  }

  const appShell = fs.readFileSync(path.join(CONSOLE_ROOT, "src/components/app-shell.tsx"), "utf8")
  const appRoot = fs.readFileSync(path.join(CONSOLE_ROOT, "src/App.tsx"), "utf8")
  assert.match(appShell, /id:\s*"templates",\s*label:\s*"人才市场",\s*icon:\s*StoreIcon/)
  assert.match(appRoot, /"templates"/)
  assert.match(appRoot, /TemplatesView/)
})
