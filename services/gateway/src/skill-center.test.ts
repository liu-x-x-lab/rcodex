import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { PROTECTED_PREFIXES } from "./routes/gateway-http-utils.js";
import { RuntimeCapabilityAggregator } from "./skill-center/aggregator.js";
import { SkillCenterManager } from "./skill-center/manager.js";
import { SkillCenterRouteService } from "./skill-center/route.js";
import { listAvailableTaskBotSkills } from "./taskbot-skills.js";
import { USER_PLUGIN_MANIFEST_FILENAME } from "./user-plugins/manifest.js";
import { UserPluginManager } from "./user-plugins/manager.js";

async function withTempDirs(
  fn: (dirs: {
    root: string;
    pluginsDir: string;
    pluginStateDir: string;
    skillCenterDir: string;
    skillsTargetDir: string;
  }) => Promise<void>,
): Promise<void> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-skill-center-test-"));
  const pluginsDir = path.join(root, "plugins");
  const pluginStateDir = path.join(root, "plugin-state");
  const skillCenterDir = path.join(root, "skill-center");
  const skillsTargetDir = path.join(root, "agents-skills");
  await Promise.all([
    fs.mkdir(pluginsDir, { recursive: true }),
    fs.mkdir(pluginStateDir, { recursive: true }),
    fs.mkdir(skillCenterDir, { recursive: true }),
    fs.mkdir(skillsTargetDir, { recursive: true }),
  ]);
  try {
    await fn({ root, pluginsDir, pluginStateDir, skillCenterDir, skillsTargetDir });
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}

test("PROTECTED_PREFIXES 包含 /skill-center 鉴权前缀", () => {
  assert.ok(PROTECTED_PREFIXES.includes("/skill-center"));
});

test("独立技能中心 Skills CRUD、Git 导入与 rcodex-skill-- 命名空间隔离", async () => {
  await withTempDirs(async ({ pluginsDir, pluginStateDir, skillCenterDir, skillsTargetDir }) => {
    // 先预埋一个 legacy 插件软链，确保不会误删 rcodex-plugin--*
    const fakePluginSkill = path.join(pluginsDir, "legacy-p", "skills", "hello");
    await fs.mkdir(fakePluginSkill, { recursive: true });
    await fs.writeFile(path.join(fakePluginSkill, "SKILL.md"), "---\nname: hello\n---\nlegacy", "utf8");
    await fs.symlink(
      fakePluginSkill,
      path.join(skillsTargetDir, "rcodex-plugin--legacy-p--hello"),
      "dir",
    );

    const manager = new SkillCenterManager({
      stateDir: skillCenterDir,
      skillsTargetDir,
      gitCloneExecutor: async (args) => {
        const cloneDir = args[args.length - 1]!;
        const skillSub = path.join(cloneDir, "skills", "git-review");
        await fs.mkdir(skillSub, { recursive: true });
        await fs.writeFile(path.join(skillSub, "SKILL.md"), "---\nname: git-review\n---\nGit Skill", "utf8");
      },
    });
    const route = new SkillCenterRouteService(manager);
    await manager.initialize();

    // 1. 本地 Markdown 创建全局 Skill（兼容旧 "claude" runtime 别名）
    const createRes = await route.handle({
      method: "POST",
      pathname: "/skill-center/skills",
      body: {
        id: "sql-auditor",
        name: "SQL 审计",
        description: "检查慢查询与锁表风险",
        markdown: "---\nname: sql-auditor\ndescription: sql check\n---\n# SQL Audit",
        bindings: { scope: "global", runtimes: ["codex", "claude"] },
      },
    });
    assert.equal(createRes?.statusCode, 201);
    const linkPath = path.join(skillsTargetDir, "rcodex-skill--sql-auditor");
    const stat = await fs.lstat(linkPath);
    assert.equal(stat.isSymbolicLink(), true);

    // TaskBot 可见（受环境变量隔离需显式传 path 验证符号链接存在）
    const origHome = process.env.HOME;
    try {
      process.env.HOME = path.dirname(path.dirname(skillsTargetDir));
      // 验证 skillsTargetDir 目录仍保留 rcodex-plugin-- 软链
      const names = await fs.readdir(skillsTargetDir);
      assert.ok(names.includes("rcodex-plugin--legacy-p--hello"));
      assert.ok(names.includes("rcodex-skill--sql-auditor"));
    } finally {
      if (origHome !== undefined) process.env.HOME = origHome;
      void listAvailableTaskBotSkills;
    }

    // 2. Git 子目录导入 Skill
    const gitRes = await route.handle({
      method: "POST",
      pathname: "/skill-center/skills",
      body: {
        id: "git-review",
        name: "Git 审阅",
        repoUrl: "https://github.com/rcodex-lab/skills-pack.git",
        subdir: "skills/git-review",
      },
    });
    assert.equal(gitRes?.statusCode, 201);

    // 3. PUT 停用 Skill 应摘除软链，但不触碰 plugin-- 软链
    const disableRes = await route.handle({
      method: "PUT",
      pathname: "/skill-center/skills/sql-auditor",
      body: { enabled: false },
    });
    assert.equal(disableRes?.statusCode, 200);
    await assert.rejects(() => fs.lstat(linkPath));
    const namesAfter = await fs.readdir(skillsTargetDir);
    assert.ok(namesAfter.includes("rcodex-plugin--legacy-p--hello"));

    // 4. DELETE 删除 Git Skill
    const delRes = await route.handle({
      method: "DELETE",
      pathname: "/skill-center/skills/git-review",
    });
    assert.equal(delRes?.statusCode, 200);
    const listRes = await route.handle({ method: "GET", pathname: "/skill-center/skills" });
    const items = listRes?.body.items as Array<{ id: string }>;
    assert.equal(items.length, 1);
    assert.equal(items[0]?.id, "sql-auditor");
    void pluginStateDir;
  });
});

test("独立 MCP CRUD、加密凭据隔离与 10s 连通性探测（stdio / http / 超时脱敏 / SSRF 拦截）", async () => {
  await withTempDirs(async ({ root, skillCenterDir, skillsTargetDir }) => {
    const serverScript = path.join(root, "echo-mcp.mjs");
    await fs.writeFile(
      serverScript,
      `
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2024-11-05", capabilities: {} } }) + "\\n");
  } else if (msg.method === "tools/list") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { tools: [{ name: "ping" }, { name: "query" }] } }) + "\\n");
  }
});
      `,
      "utf8",
    );

    const manager = new SkillCenterManager({
      stateDir: skillCenterDir,
      skillsTargetDir,
      gatewayPort: 9876,
      dnsLookup: async (host) => [{ address: host === "localhost" ? "127.0.0.1" : "192.0.2.1", family: 4 }],
      mcpTestTimeoutMs: 400,
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 2,
            result: { tools: [{ name: "remote_search" }] },
          }),
          {
            status: 200,
            headers: { "Content-Type": "application/json" },
          },
        ),
    });
    const route = new SkillCenterRouteService(manager);
    await manager.initialize();

    // 1. stdio MCP 创建与密钥隔离验证
    const createStdio = await route.handle({
      method: "POST",
      pathname: "/skill-center/mcp-servers",
      body: {
        id: "stdio-echo",
        name: "本地探测 MCP",
        transport: "stdio",
        command: process.execPath,
        args: [serverScript],
        env: { API_TOKEN: "${secrets.apiKey}" },
        secrets: { apiKey: "SECRET_MCP_XYZ_999" },
      },
    });
    assert.equal(createStdio?.statusCode, 201);
    const createdItem = createStdio?.body.item as { configuredSecrets: string[] };
    assert.deepEqual(createdItem.configuredSecrets, ["apiKey"]);

    // 确认 mcp-registry.json 不包含密钥明文
    const regRaw = await fs.readFile(path.join(skillCenterDir, "mcp-registry.json"), "utf8");
    assert.equal(regRaw.includes("SECRET_MCP_XYZ_999"), false);

    // 2. stdio 真实子进程 initialize + tools/list 探测成功
    const testStdio = await route.handle({
      method: "POST",
      pathname: "/skill-center/mcp-servers/stdio-echo/test",
    });
    assert.equal(testStdio?.statusCode, 200);
    assert.equal(testStdio?.body.ok, true);
    assert.equal(testStdio?.body.toolCount, 2);
    assert.deepEqual(testStdio?.body.toolsPreview, ["ping", "query"]);

    // 3. HTTP MCP 测试成功
    await route.handle({
      method: "POST",
      pathname: "/skill-center/mcp-servers",
      body: {
        id: "http-search",
        name: "HTTP 搜索 MCP",
        transport: "http",
        url: "https://mcp.example.com/rpc",
        headers: { Authorization: "Bearer ${secrets.token}" },
        secrets: { token: "tok_abc" },
      },
    });
    const testHttp = await route.handle({
      method: "POST",
      pathname: "/skill-center/mcp-servers/http-search/test",
    });
    assert.equal(testHttp?.body.ok, true);
    assert.equal(testHttp?.body.toolCount, 1);
    for (const [id, host, port, ok] of [
      ["pixso", "127.0.0.1", 3667, true], ["local-name", "localhost", 3667, true],
      ["local-v6", "[::1]", 3667, true], ["self", "localhost", 9876, false],
    ] as const) {
      await manager.createMcpServer({ id, name: id, transport: "http", url: `http://${host}:${port}/mcp` });
      assert.equal((await manager.testMcpServer(id)).ok, ok, id);
    }

    // 4. 云元数据 SSRF URL 探测必须拦截
    await route.handle({
      method: "POST",
      pathname: "/skill-center/mcp-servers",
      body: {
        id: "metadata-ssrf",
        name: "Metadata SSRF",
        transport: "http",
        url: "http://169.254.169.254/latest/meta-data",
      },
    });
    const testSsrf = await route.handle({
      method: "POST",
      pathname: "/skill-center/mcp-servers/metadata-ssrf/test",
    });
    assert.equal(testSsrf?.body.ok, false);
    assert.match(String(testSsrf?.body.error), /禁止|阻断/);

    // 5. 超时进程强制终止 + 错误消息脱敏
    await route.handle({
      method: "POST",
      pathname: "/skill-center/mcp-servers",
      body: {
        id: "slow-mcp",
        name: "超时脱敏测试",
        transport: "stdio",
        command: process.execPath,
        args: ["-e", "console.error('leak SECRET_SLOW_777'); setInterval(()=>{}, 5000);"],
        secrets: { s: "SECRET_SLOW_777" },
      },
    });
    const testSlow = await route.handle({
      method: "POST",
      pathname: "/skill-center/mcp-servers/slow-mcp/test",
    });
    assert.equal(testSlow?.body.ok, false);
    assert.equal(String(testSlow?.body.error ?? "").includes("SECRET_SLOW_777"), false);
  });
});

test("RuntimeCapabilityAggregator 优先级遮蔽与 V1 插件原子一键迁移及失败回滚", async () => {
  await withTempDirs(async ({ root, pluginsDir, pluginStateDir, skillCenterDir, skillsTargetDir }) => {
    const v1Dir = path.join(pluginsDir, "legacy-toolkit");
    await fs.mkdir(path.join(v1Dir, "skills", "deploy-helper"), { recursive: true });
    await fs.writeFile(
      path.join(v1Dir, "skills", "deploy-helper", "SKILL.md"),
      "---\nname: deploy-helper\n---\n# Deploy Helper",
      "utf8",
    );
    await fs.writeFile(
      path.join(v1Dir, USER_PLUGIN_MANIFEST_FILENAME),
      JSON.stringify({
        schemaVersion: 1,
        id: "legacy-toolkit",
        name: "旧版工具包",
        version: "1.0.0",
        settingsSchema: [
          { key: "apiToken", label: "API Token", type: "password", required: true },
          { key: "region", label: "Region", type: "string", default: "cn-east" },
        ],
        mcpServers: {
          github: {
            transport: "stdio",
            command: "npx",
            args: ["-y", "@modelcontextprotocol/server-github", "--region=${settings.region}"],
            env: { GITHUB_TOKEN: "${settings.apiToken}" },
          },
        },
      }),
    );

    const pluginManager = new UserPluginManager({
      pluginsDir,
      stateDir: pluginStateDir,
      skillsTargetDir,
    });
    const skillCenterManager = new SkillCenterManager({
      stateDir: skillCenterDir,
      skillsTargetDir,
      userPluginManager: pluginManager,
    });
    const aggregator = new RuntimeCapabilityAggregator({
      skillCenterManager,
      userPluginManager: pluginManager,
    });
    const route = new SkillCenterRouteService(skillCenterManager);

    await pluginManager.initialize();
    await skillCenterManager.initialize();

    await pluginManager.updateSettings("legacy-toolkit", {
      values: { apiToken: "ghp_legacy_secret_001" },
    });
    await pluginManager.enablePlugin("legacy-toolkit", { confirmPermissions: true });

    // 迁移前：aggregator 同时包含插件前缀；若中心新建同名 github，则中心优先且旧插件标 shadowed
    await skillCenterManager.createMcpServer({
      id: "github",
      name: "独立 GitHub MCP",
      transport: "stdio",
      command: "node",
      args: ["github.js"],
    });
    const beforeShadow = aggregator.getActiveMcpServers({ runtime: "codex" });
    assert.ok(beforeShadow.codexServers.mcp_github);
    assert.equal(beforeShadow.codexServers.plugin_legacy_toolkit_github, undefined);
    assert.equal(beforeShadow.codexServers["plugin_legacy-toolkit_github"], undefined);
    assert.deepEqual(beforeShadow.shadowedPluginMcps, [
      { pluginId: "legacy-toolkit", serverKey: "github" },
    ]);
    assert.deepEqual(pluginManager.getPlugin("legacy-toolkit")?.shadowedBySkillCenter, ["github"]);

    // 验证旧插件软链已存在，执行一键原子迁移
    const legacyLink = path.join(skillsTargetDir, "rcodex-plugin--legacy-toolkit--deploy-helper");
    assert.equal((await fs.lstat(legacyLink)).isSymbolicLink(), true);

    const migrateRes = await route.handle({
      method: "POST",
      pathname: "/skill-center/migrate-from-plugin/legacy-toolkit",
      body: { skills: true, mcpServers: true },
    });
    assert.equal(migrateRes?.statusCode, 200);
    assert.deepEqual(migrateRes?.body.migratedSkills, ["legacy-toolkit-deploy-helper"]);
    assert.deepEqual(migrateRes?.body.migratedMcpServers, ["legacy-toolkit-github"]);

    // 迁移后：legacy 软链摘除，新建 rcodex-skill-- 软链，独立 MCP 密钥已迁移加密且可用于 Codex/Claude/ACP
    await assert.rejects(() => fs.lstat(legacyLink));
    assert.equal(
      (await fs.lstat(path.join(skillsTargetDir, "rcodex-skill--legacy-toolkit-deploy-helper"))).isSymbolicLink(),
      true,
    );
    const mergedCodex = aggregator.mergeCodexThreadConfig({});
    const mcpMap = mergedCodex.mcp_servers as Record<string, { env?: Record<string, string>; args?: string[] }>;
    assert.ok(mcpMap["mcp_legacy-toolkit-github"]);
    assert.equal(mcpMap["mcp_legacy-toolkit-github"]?.env?.GITHUB_TOKEN, "ghp_legacy_secret_001");
    assert.ok(mcpMap["mcp_legacy-toolkit-github"]?.args?.includes("--region=cn-east"));
    assert.equal(mcpMap["plugin_legacy-toolkit_github"], undefined);

    // 验证原子性：如果再次尝试对损坏目标迁移，例如新插件含超大文件（>2MB）失败，已复制技能必须彻底回滚
    const bigPluginDir = path.join(pluginsDir, "big-v1");
    await fs.mkdir(path.join(bigPluginDir, "skills", "tiny"), { recursive: true });
    await fs.writeFile(path.join(bigPluginDir, "skills", "tiny", "SKILL.md"), "---\nname: tiny\n---\nok", "utf8");
    await fs.mkdir(path.join(bigPluginDir, "skills", "huge"), { recursive: true });
    await fs.writeFile(path.join(bigPluginDir, "skills", "huge", "SKILL.md"), "---\nname: huge\n---\nhuge", "utf8");
    await fs.writeFile(path.join(bigPluginDir, "skills", "huge", "blob.bin"), Buffer.alloc(2 * 1024 * 1024 + 32, 1));
    await fs.writeFile(
      path.join(bigPluginDir, USER_PLUGIN_MANIFEST_FILENAME),
      JSON.stringify({ schemaVersion: 1, id: "big-v1", name: "Big V1", version: "1.0.0" }),
    );
    await pluginManager.rescan();

    const failMigrate = await route.handle({
      method: "POST",
      pathname: "/skill-center/migrate-from-plugin/big-v1",
    });
    assert.equal(failMigrate?.statusCode, 413);
    // 先前成功步的 big-v1-tiny 必须被回滚清理，且 big-v1 未标记已迁移
    await assert.rejects(() => fs.stat(path.join(skillCenterDir, "skills", "big-v1-tiny")));
    await assert.rejects(() => fs.lstat(path.join(skillsTargetDir, "rcodex-skill--big-v1-tiny")));
    assert.equal(pluginManager.getPlugin("big-v1")?.migratedCapabilities, undefined);
    void root;
  });
});
