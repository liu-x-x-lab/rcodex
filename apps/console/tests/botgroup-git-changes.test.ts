import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import {
  BOTGROUP_GIT_CAPSULE_MAX_FILES,
  buildBotGroupGitInitialSelection,
  createBotGroupGitApi,
  formatBotGroupGitCommitStateBadge,
  formatBotGroupGitStatusBadge,
  normalizeBotGroupGitChanges,
  type BotGroupGitClient,
} from "../src/lib/botgroup-git-changes.ts"
import { translateConsoleText } from "../src/lib/i18n-en.ts"

const CONSOLE_ROOT = path.resolve(import.meta.dirname, "..")

test("normalizeBotGroupGitChanges 正确归一化边界输入与 30 条上限截断", () => {
  assert.equal(normalizeBotGroupGitChanges(null), null)
  assert.equal(normalizeBotGroupGitChanges(undefined), null)
  assert.equal(normalizeBotGroupGitChanges([]), null)
  assert.equal(normalizeBotGroupGitChanges({ files: [] }), null)

  const mixed = normalizeBotGroupGitChanges({
    branch: " botgroup/product-design-studio ",
    headCommit: "abcdef1234567890",
    insertions: 42,
    deletions: 7,
    files: [
      "src/a.ts",
      "src/a.ts",
      { path: "src/b.ts", status: "a", additions: 12, deletions: 0, group: "staged" },
      { path: "  " },
    ],
    totalFiles: 5,
  })
  assert.ok(mixed)
  assert.equal(mixed.branch, "botgroup/product-design-studio")
  assert.equal(mixed.commitHash, "abcdef1234567890")
  assert.equal(mixed.shortHash, "abcdef1")
  assert.equal(mixed.totalFiles, 5)
  assert.equal(mixed.insertions, 42)
  assert.equal(mixed.deletions, 7)
  assert.equal(mixed.files.length, 2)
  assert.deepEqual(mixed.files[0], {
    path: "src/a.ts",
    status: "M",
  })
  assert.deepEqual(mixed.files[1], {
    path: "src/b.ts",
    status: "A",
    group: "staged",
    insertions: 12,
    deletions: 0,
  })
  assert.equal(mixed.truncated, true)
  assert.equal(mixed.overflowCount, 3)

  const huge = normalizeBotGroupGitChanges({
    files: Array.from({ length: 45 }, (_, idx) => `src/file-${idx}.ts`),
  })
  assert.ok(huge)
  assert.equal(huge.files.length, BOTGROUP_GIT_CAPSULE_MAX_FILES)
  assert.equal(huge.totalFiles, 45)
  assert.equal(huge.overflowCount, 15)
  assert.equal(huge.truncated, true)
})

test("buildBotGroupGitInitialSelection 根据提交态与工作区态生成精准定位参数", () => {
  const dirtyChanges = normalizeBotGroupGitChanges({
    commitHash: "1122334455",
    hasUncommitted: true,
    files: ["src/first.ts", "src/second.ts"],
  })!
  assert.deepEqual(buildBotGroupGitInitialSelection(dirtyChanges), {
    tab: "changes",
    filePath: "src/first.ts",
  })

  const committedChanges = normalizeBotGroupGitChanges({
    commitHash: "1122334455",
    hasUncommitted: false,
    files: ["src/first.ts", "src/second.ts"],
  })!
  assert.deepEqual(buildBotGroupGitInitialSelection(committedChanges, "src/second.ts"), {
    tab: "history",
    commitHash: "1122334455",
    filePath: "src/second.ts",
  })

  // 对齐后端 commits + headSha + 文件级 committed: true/false 混合回合
  const mixedTurn = normalizeBotGroupGitChanges({
    branch: "botgroup/product-design-studio",
    baseSha: "0000000",
    headSha: "999888777",
    commits: [{ hash: "999888777", shortHash: "9998887", subject: "feat: part 1" }],
    files: [
      { path: "src/committed.ts", status: "A", additions: 10, deletions: 0, committed: true },
      { path: "src/dirty.ts", status: "M", additions: 3, deletions: 1, committed: false },
    ],
    totalFiles: 2,
    additions: 13,
    deletions: 1,
  })!
  assert.equal(mixedTurn.commitHash, "999888777")
  assert.equal(mixedTurn.shortHash, "9998887")
  assert.deepEqual(buildBotGroupGitInitialSelection(mixedTurn, "src/committed.ts"), {
    tab: "history",
    commitHash: "999888777",
    filePath: "src/committed.ts",
  })
  assert.deepEqual(buildBotGroupGitInitialSelection(mixedTurn, "src/dirty.ts"), {
    tab: "changes",
    filePath: "src/dirty.ts",
  })

  // commits 为空时不得把 headSha 误当成本轮新提交
  const uncommittedOnly = normalizeBotGroupGitChanges({
    branch: "botgroup/product-design-studio",
    baseSha: "1111111",
    headSha: "1111111",
    commits: [],
    files: [{ path: "src/wip.ts", status: "M", additions: 5, deletions: 2, committed: false }],
    totalFiles: 1,
    additions: 5,
    deletions: 2,
  })!
  assert.equal(uncommittedOnly.commitHash, undefined)
  assert.equal(uncommittedOnly.commitState, "uncommitted")
  assert.equal(uncommittedOnly.uncommittedCount, 1)
  assert.deepEqual(buildBotGroupGitInitialSelection(uncommittedOnly), {
    tab: "changes",
    filePath: "src/wip.ts",
  })

  // 显式透传 commitState / uncommittedCount 与胶囊状态徽标分支
  const explicitCommitted = normalizeBotGroupGitChanges({
    commitHash: "abc1234",
    commitState: "committed",
    uncommittedCount: 0,
    files: [{ path: "src/done.ts", status: "M", committed: true }],
  })!
  assert.equal(explicitCommitted.commitState, "committed")
  assert.equal(explicitCommitted.uncommittedCount, 0)
  assert.equal(explicitCommitted.hasUncommitted, false)
  assert.equal(formatBotGroupGitCommitStateBadge(explicitCommitted), null)

  const explicitUncommitted = normalizeBotGroupGitChanges({
    commitState: "uncommitted",
    uncommittedCount: 3,
    files: ["src/a.ts", "src/b.ts", "src/c.ts"],
  })!
  assert.equal(explicitUncommitted.commitState, "uncommitted")
  assert.equal(explicitUncommitted.uncommittedCount, 3)
  assert.equal(explicitUncommitted.hasUncommitted, true)
  assert.deepEqual(formatBotGroupGitCommitStateBadge(explicitUncommitted), {
    state: "uncommitted",
    label: "未提交",
  })

  const explicitPartial = normalizeBotGroupGitChanges({
    commitHash: "abc1234",
    commitState: "partial",
    uncommittedCount: 4,
    files: [{ path: "src/committed.ts", committed: true }],
    totalFiles: 5,
  })!
  assert.equal(explicitPartial.commitState, "partial")
  assert.equal(explicitPartial.uncommittedCount, 4)
  assert.equal(explicitPartial.hasUncommitted, true)
  assert.deepEqual(formatBotGroupGitCommitStateBadge(explicitPartial), {
    state: "partial",
    label: "含 4 个未提交",
  })

  assert.equal(formatBotGroupGitStatusBadge("D").label, "D")
  assert.equal(formatBotGroupGitStatusBadge("?").label, "?")
  assert.equal(formatBotGroupGitStatusBadge("A").label, "A")
  assert.equal(formatBotGroupGitStatusBadge("X").label, "M")
})

test("createBotGroupGitApi 对接 6 个只读接口并按是否有 commit 分流 diff", async () => {
  const calls: Array<{ method: string; args: unknown[] }> = []
  const fakeClient: BotGroupGitClient = {
    getBotGroupGitStatus: async (groupId, opts) => {
      calls.push({ method: "status", args: [groupId, opts] })
      return { state: "repository", branch: "main", entries: [] }
    },
    getBotGroupGitBranches: async (groupId, opts) => {
      calls.push({ method: "branches", args: [groupId, opts] })
      return { entries: [] }
    },
    getBotGroupGitHistory: async (groupId, opts) => {
      calls.push({ method: "history", args: [groupId, opts] })
      return { state: "repository", entries: [] }
    },
    getBotGroupGitCommitFiles: async (groupId, commit, opts) => {
      calls.push({ method: "commitFiles", args: [groupId, commit, opts] })
      return { entries: [] }
    },
    getBotGroupGitDiff: async (groupId, params) => {
      calls.push({ method: "diff", args: [groupId, params] })
      return { path: params.path, diff: "+worktree", nextCursor: null, totalLines: 1 }
    },
    getBotGroupGitCommitDiff: async (groupId, params) => {
      calls.push({ method: "commitDiff", args: [groupId, params] })
      return { path: params.path, diff: "+commit", nextCursor: null, totalLines: 1 }
    },
  }

  const adapter = createBotGroupGitApi("grp-demo", fakeClient)
  assert.equal("gitSwitchBranch" in adapter, false)

  await adapter.gitStatus("/ignored", 0, 50)
  await adapter.gitBranches?.("/ignored", "feat", 0)
  await adapter.gitHistory("/ignored", 20, "")
  await adapter.gitCommitFiles("/ignored", "abc123", 0)
  const worktreeDiff = await adapter.gitDiff({
    workspacePath: "/ignored",
    path: "a.ts",
    group: "unstaged",
  })
  const commitDiff = await adapter.gitDiff({
    workspacePath: "/ignored",
    path: "a.ts",
    commit: "abc123",
  })

  assert.equal(worktreeDiff.diff, "+worktree")
  assert.equal(commitDiff.diff, "+commit")
  assert.deepEqual(
    calls.map((c) => c.method),
    ["status", "branches", "history", "commitFiles", "diff", "commitDiff"]
  )
})

test("gatewayApi 封装全部 6 个只读 BotGroup Git 路由且 WorkspaceGitSheet 与 BotGroupsView 正确复用", () => {
  const gatewayApiSource = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/lib/gateway-api.ts"),
    "utf8"
  )
  const sheetSource = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/components/workspace-git-sheet.tsx"),
    "utf8"
  )
  const viewSource = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/views/botgroups-view.tsx"),
    "utf8"
  )
  const sessionsViewSource = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/views/sessions-view.tsx"),
    "utf8"
  )

  for (const suffix of ["status", "branches", "history", "commit-files", "diff", "commit-diff"]) {
    assert.match(gatewayApiSource, new RegExp(`/git/${suffix}`))
  }

  // WorkspaceGitSheet 扩展 3 个可选 Props 且会话页零破坏
  assert.match(sheetSource, /gitApi\?:\s*WorkspaceGitApi/)
  assert.match(sheetSource, /readOnly\?:\s*boolean/)
  assert.match(sheetSource, /initialSelection\?:\s*WorkspaceGitInitialSelection \| null/)
  assert.match(sheetSource, /!readOnly && api\.gitSwitchBranch/)
  assert.match(sessionsViewSource, /<WorkspaceGitSheet[\s\S]*workspacePath=\{activeSession\.workspacePath\}/)

  // BotGroupsView 仅在绑定 workspacePath 时渲染顶栏入口与只读抽屉；消息行组件渲染 Git 变更胶囊
  const messageRowSource = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/components/botgroup-message-row.tsx"),
    "utf8"
  )
  assert.match(viewSource, /activeGroup\.workspacePath\?\.trim\(\)\s*&&[\s\S]*Git 变更/)
  assert.match(messageRowSource, /<BotGroupGitChangesCapsule/)
  assert.match(viewSource, /<WorkspaceGitSheet[\s\S]*gitApi=\{botGroupGitApi\}[\s\S]*readOnly/)

  // BotGroupGitChangesCapsule 在未提交/部分提交态渲染 warning 橙色徽标
  const capsuleSource = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/components/botgroup-git-changes-capsule.tsx"),
    "utf8"
  )
  assert.match(capsuleSource, /formatBotGroupGitCommitStateBadge\(normalized\)/)
  assert.match(capsuleSource, /data-slot="botgroup-git-commit-state-badge"/)
  assert.match(capsuleSource, /border-warning-border bg-warning-soft/)
  assert.match(capsuleSource, /text-warning-foreground/)
})

test("协作群 Git 变更与只读文案均已补全英文翻译", () => {
  const samples = [
    "只读",
    "工作区分支（只读）",
    "当前为只读模式，仅支持查看分支列表，不可切换分支。",
    "Git 变更",
    "查看本群工作区 Git 变更、分支与提交历史",
    "本轮修改",
    "未提交",
    "含 2 个未提交",
    "查看 Diff",
    "3 个文件",
    "仅展示前 30 个文件（共 45 个）",
  ]
  for (const text of samples) {
    const en = translateConsoleText(text, "en")
    assert.notEqual(en, text)
    assert.doesNotMatch(en, /[\u4e00-\u9fff]/)
  }
})
