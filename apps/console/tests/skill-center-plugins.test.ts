import assert from "node:assert/strict"
import test from "node:test"
import {
  ALL_SKILL_TARGET_RUNTIMES,
  aggregateSkillProjectionState,
  buildSkillExportMarkdown,
  formatSkillRuntimeLabel,
  normalizeSkillRuntimes,
  redactMcpTarget,
  serializeSelectedSkillRuntimes,
  SKILL_ID_PATTERN,
  slugifySkillId,
  summarizeScopedSkillBindings,
  validateLocalSkillNewId,
} from "../src/lib/skill-center-helpers.ts"
import {
  formatPluginCapabilityLabel,
  isHighRiskPluginCapability,
  isLanHttpGitUrl,
  PLUGIN_ID_PATTERN,
  slugifyPluginId,
  validatePluginGitUrl,
} from "../src/lib/plugins-helpers.ts"

test("slugifySkillId normalizes arbitrary names to valid skill/MCP IDs", () => {
  const slug = slugifySkillId("Code Review Guide!")
  assert.equal(slug, "code-review-guide")
  assert.equal(SKILL_ID_PATTERN.test(slug), true)
  assert.equal(slugifySkillId("---中文技能---"), "")
})

test("redactMcpTarget hides query tokens on HTTP/SSE and summarizes stdio args", () => {
  assert.equal(
    redactMcpTarget({
      transport: "http",
      url: "https://mcp.example.com/v1/sse?token=secret-123&workspace=abc",
    }),
    "https://mcp.example.com/v1/sse"
  )
  assert.equal(
    redactMcpTarget({
      transport: "stdio",
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-github", "--extra"],
    }),
    "npx -y @modelcontextprotocol/server-github"
  )
})

test("buildSkillExportMarkdown injects frontmatter without duplicating existing frontmatter", () => {
  const generated = buildSkillExportMarkdown({
    id: "review-guide",
    name: "代码审查规范",
    description: "提交前检查清单",
    markdown: "# Checklist\n- Check types",
  })
  assert.match(generated, /^---\nname: 代码审查规范\ndescription: 提交前检查清单\n---\n/)
  assert.match(generated, /# Checklist/)

  const preserved = buildSkillExportMarkdown({
    id: "review-guide",
    name: "review-guide",
    markdown: "---\nname: existing\n---\n\n# Body",
  })
  assert.equal(preserved, "---\nname: existing\n---\n\n# Body\n")
})

test("PLUGIN_ID_PATTERN supports V1 slugs and V2 <publisher>.<slug> identifiers", () => {
  assert.equal(PLUGIN_ID_PATTERN.test("bark-notify"), true)
  assert.equal(PLUGIN_ID_PATTERN.test("acme.code-review"), true)
  assert.equal(PLUGIN_ID_PATTERN.test("Acme.CodeReview"), false)
  assert.equal(PLUGIN_ID_PATTERN.test("a.b.c"), false)
  assert.equal(slugifyPluginId("Bark Notify 2"), "bark-notify-2")
})

test("formatPluginCapabilityLabel and isHighRiskPluginCapability map capability permissions accurately", () => {
  assert.equal(
    formatPluginCapabilityLabel("network:egress", ["api.github.com", "hooks.slack.com"]),
    "访问外部域名（api.github.com、hooks.slack.com）"
  )
  assert.equal(isHighRiskPluginCapability("workspace:read"), false)
  assert.equal(isHighRiskPluginCapability("workspace:write"), true)
  assert.equal(isHighRiskPluginCapability("agent:invoke"), true)
})

test("validatePluginGitUrl permits LAN/intranet http:// URLs while blocking public http://, metadata IPs, and unsafe schemes", () => {
  // 允许的内网/局域网 HTTP
  assert.equal(
    validatePluginGitUrl("http://192.168.0.10:3000/team/sample-plugin.git"),
    ""
  )
  assert.equal(
    isLanHttpGitUrl("http://192.168.0.10:3000/team/sample-plugin.git"),
    true
  )
  assert.equal(validatePluginGitUrl("http://10.0.0.8/team/plugin.git"), "")
  assert.equal(validatePluginGitUrl("http://172.16.0.10:8080/team/plugin.git"), "")
  assert.equal(validatePluginGitUrl("http://localhost:3000/a/b.git"), "")
  assert.equal(validatePluginGitUrl("http://127.0.0.1:3000/a/b.git"), "")
  assert.equal(validatePluginGitUrl("http://[::1]:3000/a/b.git"), "")
  assert.equal(validatePluginGitUrl("http://gitea.local/a/b.git"), "")
  assert.equal(validatePluginGitUrl("http://git.lan/a/b.git"), "")
  assert.equal(validatePluginGitUrl("http://code.internal/a/b.git"), "")

  // 拦截公网 http:// 与 169.254.169.254
  assert.equal(
    validatePluginGitUrl("http://github.com/a/b.git"),
    "公网仓库请使用 https://；局域网/内网自建仓库支持 http://"
  )
  assert.equal(isLanHttpGitUrl("http://github.com/a/b.git"), false)
  assert.equal(
    validatePluginGitUrl("http://169.254.169.254/a/b.git"),
    "公网仓库请使用 https://；局域网/内网自建仓库支持 http://"
  )
  assert.equal(
    validatePluginGitUrl("http://172.32.0.1/a/b.git"),
    "公网仓库请使用 https://；局域网/内网自建仓库支持 http://"
  )

  // 永久拦截高危协议与连字符注入
  assert.ok(validatePluginGitUrl("file:///tmp/repo.git").length > 0)
  assert.ok(validatePluginGitUrl("ext::sh -c id").length > 0)
  assert.ok(validatePluginGitUrl("-uext::evil").length > 0)

  // 标准安全协议正常放行且不触发 HTTP 提示
  assert.equal(validatePluginGitUrl("https://github.com/wilsonliu123/orca-token-used.git"), "")
  assert.equal(isLanHttpGitUrl("https://github.com/wilsonliu123/orca-token-used.git"), false)
  assert.equal(validatePluginGitUrl("ssh://git@github.com/a/b.git"), "")
  assert.equal(validatePluginGitUrl("git@github.com:a/b.git"), "")
})

test("SkillCenter Phase 2 helpers normalize 6 runtimes and legacy aliases cleanly", () => {
  assert.deepEqual(normalizeSkillRuntimes(undefined), [...ALL_SKILL_TARGET_RUNTIMES])
  assert.deepEqual(normalizeSkillRuntimes([]), [...ALL_SKILL_TARGET_RUNTIMES])
  assert.deepEqual(normalizeSkillRuntimes(["claude", "acp", "codex"]), [
    "codex",
    "claude-code",
    "antigravity",
    "deveco-code",
  ])
  assert.equal(serializeSelectedSkillRuntimes(ALL_SKILL_TARGET_RUNTIMES), undefined)
  assert.deepEqual(serializeSelectedSkillRuntimes(["pi-agent", "codex"]), ["codex", "pi-agent"])
  assert.equal(formatSkillRuntimeLabel("deepseek-harness"), "DeepSeek Harness")
  assert.equal(formatSkillRuntimeLabel("claude"), "Claude Code")
})

test("summarizeScopedSkillBindings builds concise badge labels and live intersection summaries", () => {
  assert.deepEqual(summarizeScopedSkillBindings({ scope: "global" }), {
    isGlobal: true,
    isEmptyScoped: false,
    shortLabel: "全局",
    conditionSummary: "在全部已启用引擎中生效",
  })

  assert.deepEqual(
    summarizeScopedSkillBindings({ scope: "scoped", projectIds: [], botIds: [] }),
    {
      isGlobal: false,
      isEmptyScoped: true,
      shortLabel: "未分配",
      conditionSummary: "请至少选择一个生效范围",
    },
  )

  assert.deepEqual(
    summarizeScopedSkillBindings({
      scope: "scoped",
      projectIds: ["proj-1"],
      botIds: ["bot-1", "bot-2"],
    }),
    {
      isGlobal: false,
      isEmptyScoped: false,
      shortLabel: "1 项目 · 2 智能体",
      conditionSummary: "生效条件：1 个项目 且 2 个智能体",
    },
  )
})

test("aggregateSkillProjectionState prioritizes error > degraded > symlink-synced > prompt and hides disabled", () => {
  assert.equal(
    aggregateSkillProjectionState([{ mode: "symlink", state: "synced" }], false).visible,
    false,
  )

  const errAgg = aggregateSkillProjectionState([
    { mode: "symlink", state: "synced" },
    { mode: "symlink", state: "error" },
  ])
  assert.equal(errAgg.kind, "error")
  assert.equal(errAgg.label, "同步异常")

  const degAgg = aggregateSkillProjectionState([
    { mode: "symlink", state: "synced" },
    { mode: "symlink", state: "degraded" },
  ])
  assert.equal(degAgg.kind, "degraded")
  assert.equal(degAgg.label, "已同步 1 · 降级 1")

  const syncAgg = aggregateSkillProjectionState([
    { mode: "symlink", state: "synced" },
    { mode: "prompt", state: "synced" },
  ])
  assert.equal(syncAgg.kind, "synced")
  assert.equal(syncAgg.label, "已同步 2 引擎")

  const promptAgg = aggregateSkillProjectionState([
    { mode: "prompt", state: "synced" },
    { mode: "skipped", state: "not_applicable" },
  ])
  assert.equal(promptAgg.kind, "prompt")
  assert.equal(promptAgg.label, "按需注入")
})

test("validateLocalSkillNewId guards ID format and collisions during local adoption rename", () => {
  const existing = new Set(["review-skill", "git-helper"])
  assert.equal(validateLocalSkillNewId("review-skill-local", existing), "")
  assert.ok(validateLocalSkillNewId("review-skill", existing).length > 0)
  assert.ok(validateLocalSkillNewId("Bad ID!", existing).length > 0)
})
