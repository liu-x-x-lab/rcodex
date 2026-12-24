import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { CodexExtensionService, CodexExtensionValidationError } from "./codex-extension-service.js";
import { ExtensionCenterService } from "./extension-center-service.js";
import { resolveCanonicalProjectId } from "./memory-bridge/memory-bridge-types.js";
import { PiAgentExtensionCatalog } from "./pi-agent-extension-catalog.js";
import { RuntimeCapabilityAggregator } from "./skill-center/aggregator.js";
import { SkillCenterManager } from "./skill-center/manager.js";
import { SkillCenterRouteService } from "./skill-center/route.js";
import { listAvailableTaskBotSkills, registerGatewayTaskBotSkillsProvider } from "./taskbot-skills.js";

const execFileAsync = promisify(execFile);

async function withTempWorkspace(
  fn: (dirs: {
    root: string;
    homeDir: string;
    skillCenterDir: string;
    agentsDir: string;
    codexDir: string;
    claudeDir: string;
    geminiDir: string;
    piDir: string;
    profilesDir: string;
  }) => Promise<void>,
): Promise<void> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-sc-phase1-"));
  const homeDir = path.join(root, "home");
  const skillCenterDir = path.join(root, "skill-center");
  const agentsDir = path.join(homeDir, ".agents", "skills");
  const codexDir = path.join(homeDir, ".codex", "skills");
  const claudeDir = path.join(homeDir, ".claude", "skills");
  const geminiDir = path.join(homeDir, ".gemini", "config", "skills");
  const piDir = path.join(homeDir, ".pi", "agent", "skills");
  const profilesDir = path.join(root, "antigravity-profiles");
  await Promise.all([
    fs.mkdir(skillCenterDir, { recursive: true }),
    fs.mkdir(agentsDir, { recursive: true }),
    fs.mkdir(profilesDir, { recursive: true }),
  ]);
  try {
    await fn({
      root,
      homeDir,
      skillCenterDir,
      agentsDir,
      codexDir,
      claudeDir,
      geminiDir,
      piDir,
      profilesDir,
    });
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}

test("跨引擎投影、Scoped 零全局软链防泄漏、未启用引擎不建目录与真实目录保护", async () => {
  await withTempWorkspace(async ({
    skillCenterDir,
    agentsDir,
    claudeDir,
    piDir,
    profilesDir,
  }) => {
    // 预置两个 Antigravity 隔离槽位 + default 运行目录
    await fs.mkdir(path.join(profilesDir, "default", "run"), { recursive: true });
    await fs.mkdir(path.join(profilesDir, "acct-1"), { recursive: true });
    await fs.mkdir(path.join(profilesDir, "acct-2"), { recursive: true });

    // 在 agentsDir 预埋一个用户真实目录（同名时绝不能覆盖）
    const userRealDir = path.join(agentsDir, "rcodex-skill--keep-real-dir");
    await fs.mkdir(userRealDir, { recursive: true });
    await fs.writeFile(path.join(userRealDir, "SKILL.md"), "---\nname: keep-real-dir\n---\nuser", "utf8");

    let piEnabled = false;
    const manager = new SkillCenterManager({
      stateDir: skillCenterDir,
      skillsTargetDir: agentsDir,
      claudeSkillsDir: claudeDir,
      piSkillsDir: piDir,
      antigravityProfilesDir: profilesDir,
      isRuntimeEnabled: (rt) => rt === "codex" || rt === "claude-code" || rt === "antigravity" || (rt === "pi-agent" && piEnabled),
      gitCloneExecutor: async (args) => {
        const cloneDir = args[args.length - 1]!;
        await fs.mkdir(cloneDir, { recursive: true });
        await fs.writeFile(path.join(cloneDir, "SKILL.md"), "---\nname: git-ref-skill\n---\n# Git", "utf8");
      },
    });
    const route = new SkillCenterRouteService(manager);
    await manager.initialize();

    // 未启用且父目录不存在时，不平白创建 ~/.pi/agent/skills
    await assert.rejects(() => fs.lstat(piDir));

    // 1. 创建 Global Skill（全引擎），并验证 gitRef/ref 双向兼容
    const globalRes = await route.handle({
      method: "POST",
      pathname: "/skill-center/skills",
      body: {
        id: "global-lint",
        name: "Global Lint",
        description: "统一代码规范",
        repoUrl: "https://github.com/rcodex-lab/lint-skill.git",
        gitRef: "main",
        bindings: { scope: "global" },
      },
    });
    assert.equal(globalRes?.statusCode, 201);
    const globalItem = globalRes?.body.item as { gitRef?: string; projections: Array<{ runtime: string; mode: string; state: string; targetCount?: number }> };
    assert.equal(globalItem.gitRef, "main");
    assert.equal((await fs.lstat(path.join(agentsDir, "rcodex-skill--global-lint"))).isSymbolicLink(), true);
    assert.equal((await fs.lstat(path.join(claudeDir, "rcodex-skill--global-lint"))).isSymbolicLink(), true);
    assert.equal((await fs.lstat(path.join(profilesDir, "acct-1", ".agents", "skills", "rcodex-skill--global-lint"))).isSymbolicLink(), true);
    assert.equal((await fs.lstat(path.join(profilesDir, "acct-2", ".agents", "skills", "rcodex-skill--global-lint"))).isSymbolicLink(), true);
    // default 槽位走宿主机 HOME，不在 profiles/default 下建 .agents
    await assert.rejects(() => fs.lstat(path.join(profilesDir, "default", ".agents")));
    const agyProj = globalItem.projections.find((p) => p.runtime === "antigravity");
    assert.equal(agyProj?.state, "synced");
    assert.equal(agyProj?.targetCount, 3); // host + acct-1 + acct-2

    // 2. 创建 Scoped Skill（传了 groupIds 即使 scope 写 global 也必须强制归类为 scoped，且绝不落全局软链）
    const scopedRes = await route.handle({
      method: "POST",
      pathname: "/skill-center/skills",
      body: {
        id: "bot-only-ui",
        name: "Bot UI",
        description: "仅特定群与 Bot 使用",
        markdown: "---\nname: bot-only-ui\ndescription: ui\n---\n# UI",
        bindings: {
          scope: "global",
          groupIds: ["grp-alpha"],
          botIds: ["ui"],
          runtimes: ["codex", "claude-code", "antigravity", "pi-agent"],
        },
      },
    });
    assert.equal(scopedRes?.statusCode, 201);
    const scopedItem = scopedRes?.body.item as { bindings: { scope: string; groupIds?: string[] } };
    assert.equal(scopedItem.bindings.scope, "scoped");
    assert.deepEqual(scopedItem.bindings.groupIds, ["grp-alpha"]);
    await assert.rejects(() => fs.lstat(path.join(agentsDir, "rcodex-skill--bot-only-ui")));
    await assert.rejects(() => fs.lstat(path.join(claudeDir, "rcodex-skill--bot-only-ui")));
    await assert.rejects(() => fs.lstat(path.join(profilesDir, "acct-1", ".agents", "skills", "rcodex-skill--bot-only-ui")));

    // 3. 启用 Pi Agent 并新建 Antigravity 槽位 acct-3 后调用 projections/sync 应自动补齐软链
    piEnabled = true;
    await fs.mkdir(path.join(profilesDir, "acct-3"), { recursive: true });
    const syncRes = await route.handle({
      method: "POST",
      pathname: "/skill-center/projections/sync",
      body: {},
    });
    assert.equal(syncRes?.statusCode, 200);
    assert.equal((await fs.lstat(path.join(piDir, "rcodex-skill--global-lint"))).isSymbolicLink(), true);
    assert.equal((await fs.lstat(path.join(profilesDir, "acct-3", ".agents", "skills", "rcodex-skill--global-lint"))).isSymbolicLink(), true);

    // 4. PATCH 兼容更新，且绝不删除用户非软链真实目录 rcodex-skill--keep-real-dir
    const patchRes = await route.handle({
      method: "PATCH",
      pathname: "/skill-center/skills/keep-real-dir",
      body: { description: "not exists" },
    });
    assert.equal(patchRes?.statusCode, 404);
    assert.equal((await fs.lstat(userRealDir)).isDirectory(), true);
    assert.equal((await fs.lstat(userRealDir)).isSymbolicLink(), false);
  });
});

test("SkillRuntimeResolver 多维交集防串味（Project + Worktree + Bot + Group）与 DeepSeek 4KB 摘要裁剪", async () => {
  await withTempWorkspace(async ({ root, skillCenterDir, agentsDir }) => {
    const repoA = path.join(root, "repo-fulcrum");
    const repoB = path.join(root, "repo-other");
    const wtA = path.join(root, "wt-fulcrum-ui");
    await fs.mkdir(repoA, { recursive: true });
    await fs.mkdir(repoB, { recursive: true });
    await execFileAsync("git", ["init", "-q"], { cwd: repoA });
    await execFileAsync("git", ["commit", "--allow-empty", "-m", "init", "-q"], {
      cwd: repoA,
      env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" },
    });
    await execFileAsync("git", ["worktree", "add", "-q", "-b", "wt-ui", wtA], { cwd: repoA });
    const { projectId: fulcrumProjectId } = await resolveCanonicalProjectId(repoA);

    const manager = new SkillCenterManager({
      stateDir: skillCenterDir,
      skillsTargetDir: agentsDir,
    });
    const aggregator = new RuntimeCapabilityAggregator({ skillCenterManager: manager });
    await manager.initialize();

    await manager.createSkill({
      id: "fulcrum-glisse-ui",
      name: "Fulcrum UI",
      description: "Liquid Glass 规范",
      markdown: "---\nname: fulcrum-glisse-ui\n---\n" + "x".repeat(800),
      bindings: {
        scope: "scoped",
        projectIds: [fulcrumProjectId],
        botIds: ["ui", "claude"],
      },
    });
    await manager.createSkill({
      id: "dsh-global-helper",
      name: "DSH Helper",
      description: "B".repeat(500),
      markdown: "---\nname: dsh-global-helper\n---\n# Body",
      bindings: { scope: "global" },
    });

    // 1. UI bot 在 Fulcrum worktree 中工作 -> 命中！
    const wtPrompt = await aggregator.buildContextSkillPromptInstructions({
      runtime: "codex",
      cwd: wtA,
      botId: "ui",
    });
    assert.match(wtPrompt, /Fulcrum UI/);
    assert.equal(wtPrompt.includes("DSH Helper"), false); // codex 不在 Prompt 重复注入全局软链技能

    // 2. UI bot 切换到 repoB -> 严禁串味！
    const otherPrompt = await aggregator.buildContextSkillPromptInstructions({
      runtime: "codex",
      cwd: repoB,
      botId: "ui",
    });
    assert.equal(otherPrompt, "");

    // 3. backend bot 在 Fulcrum worktree 工作 -> botIds 不匹配，严禁串味！
    const backendPrompt = await aggregator.buildContextSkillPromptInstructions({
      runtime: "codex",
      cwd: wtA,
      botId: "backend",
    });
    assert.equal(backendPrompt, "");

    // 4. DeepSeek Harness 同时接收全局 + 命中 scoped，单条截断 ≤ 300 字符且总计 ≤ 4KB
    const dshPrompt = await aggregator.buildContextSkillPromptInstructions({
      runtime: "deepseek-harness",
      cwd: wtA,
      botId: "ui",
    });
    assert.match(dshPrompt, /DSH Helper/);
    assert.match(dshPrompt, /Fulcrum UI/);
    assert.ok(Buffer.byteLength(dshPrompt, "utf8") <= 4096);
    assert.equal(dshPrompt.includes("B".repeat(310)), false);
  });
});

test("本机存量 Skill 扫描、默认 move 纳管、copy 保留、软链安全与路径边界拦截", async () => {
  await withTempWorkspace(async ({
    root,
    skillCenterDir,
    agentsDir,
    codexDir,
    claudeDir,
    geminiDir,
    piDir,
  }) => {
    await Promise.all([
      fs.mkdir(codexDir, { recursive: true }),
      fs.mkdir(claudeDir, { recursive: true }),
      fs.mkdir(geminiDir, { recursive: true }),
      fs.mkdir(piDir, { recursive: true }),
    ]);

    // 1. ~/.codex/skills/my-codex-skill（普通目录）
    const codexSkill = path.join(codexDir, "my-codex-skill");
    await fs.mkdir(codexSkill, { recursive: true });
    await fs.writeFile(
      path.join(codexSkill, "SKILL.md"),
      "---\nname: My Codex Skill\ndescription: 存量 Codex 技能\n---\n# Body",
      "utf8",
    );

    // 2. ~/.claude/skills/my-claude-skill（普通目录，用于 copy 模式测试）
    const claudeSkill = path.join(claudeDir, "my-claude-skill");
    await fs.mkdir(claudeSkill, { recursive: true });
    await fs.writeFile(
      path.join(claudeSkill, "SKILL.md"),
      "---\nname: My Claude Skill\ndescription: 存量 Claude 技能\n---\n# Claude",
      "utf8",
    );

    // 3. ~/.agents/skills/linked-repo-skill -> 外部目录（软链纳管 move 时绝不能删外部源目录）
    const externalTarget = path.join(root, "external-repo-skill");
    await fs.mkdir(externalTarget, { recursive: true });
    await fs.writeFile(path.join(externalTarget, "SKILL.md"), "---\nname: linked\n---\n# Ext", "utf8");
    const linkedSkill = path.join(agentsDir, "linked-repo-skill");
    await fs.symlink(externalTarget, linkedSkill, "dir");

    const manager = new SkillCenterManager({
      stateDir: skillCenterDir,
      skillsTargetDir: agentsDir,
      claudeSkillsDir: claudeDir,
      piSkillsDir: piDir,
      isRuntimeEnabled: (rt) => rt === "codex" || rt === "claude-code",
      localCandidateRoots: [
        { source: "agents", dir: agentsDir },
        { source: "codex", dir: codexDir },
        { source: "claude", dir: claudeDir },
        { source: "gemini", dir: geminiDir },
        { source: "pi-agent", dir: piDir },
      ],
    });
    const route = new SkillCenterRouteService(manager);
    await manager.initialize();

    const listRes = await route.handle({
      method: "GET",
      pathname: "/skill-center/local-candidates",
    });
    assert.equal(listRes?.statusCode, 200);
    const candidates = listRes?.body.items as Array<{ id: string; sourcePath: string }>;
    assert.equal(candidates.length, 3);

    // 默认 mode 必须为 move！
    const adoptMove = await route.handle({
      method: "POST",
      pathname: "/skill-center/adopt",
      body: { sourcePath: codexSkill },
    });
    assert.equal(adoptMove?.statusCode, 201);
    assert.equal(adoptMove?.body.mode, "move");
    assert.equal(adoptMove?.body.removedOriginalPath, codexSkill);
    assert.equal((adoptMove?.body.item as { source: string }).source, "adopted");
    await assert.rejects(() => fs.lstat(codexSkill)); // 原目录已移走
    assert.equal((await fs.lstat(path.join(agentsDir, "rcodex-skill--my-codex-skill"))).isSymbolicLink(), true);

    // mode="copy" 保留原目录
    const adoptCopy = await route.handle({
      method: "POST",
      pathname: "/skill-center/adopt",
      body: { sourcePath: claudeSkill, mode: "copy" },
    });
    assert.equal(adoptCopy?.statusCode, 201);
    assert.equal(adoptCopy?.body.mode, "copy");
    assert.equal((await fs.lstat(claudeSkill)).isDirectory(), true);
    assert.equal((await fs.lstat(path.join(claudeDir, "rcodex-skill--my-claude-skill"))).isSymbolicLink(), true);

    // 软链 move 纳管：摘除原软链但保留 externalTarget 完好
    const adoptSymlink = await route.handle({
      method: "POST",
      pathname: "/skill-center/adopt",
      body: { sourcePath: linkedSkill },
    });
    assert.equal(adoptSymlink?.statusCode, 201);
    await assert.rejects(() => fs.lstat(linkedSkill));
    assert.equal((await fs.stat(path.join(externalTarget, "SKILL.md"))).isFile(), true);

    // 越权路径必须返回 403
    const forbidden = await route.handle({
      method: "POST",
      pathname: "/skill-center/adopt",
      body: { sourcePath: externalTarget },
    });
    assert.equal(forbidden?.statusCode, 403);
  });
});

test("v1 注册表向后兼容升级、ExtensionCenter 去重标注与 Codex 侧写防护", async () => {
  await withTempWorkspace(async ({ root, skillCenterDir, agentsDir, piDir }) => {
    // 预置 v1 skills-registry.json（含旧枚举 "claude" 与 "acp"）
    const skillDir = path.join(skillCenterDir, "skills", "legacy-skill");
    await fs.mkdir(skillDir, { recursive: true });
    await fs.writeFile(
      path.join(skillDir, "SKILL.md"),
      "---\nname: legacy-skill\ndescription: 老版本技能\n---\n# Legacy",
      "utf8",
    );
    await fs.writeFile(
      path.join(skillCenterDir, "skills-registry.json"),
      JSON.stringify({
        version: 1,
        skills: {
          "legacy-skill": {
            id: "legacy-skill",
            name: "Legacy Skill",
            description: "老版本技能",
            source: "local",
            enabled: true,
            bindings: { scope: "global", runtimes: ["claude", "acp"] },
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-01T00:00:00.000Z",
          },
        },
      }),
      "utf8",
    );

    const manager = new SkillCenterManager({
      stateDir: skillCenterDir,
      skillsTargetDir: agentsDir,
      piSkillsDir: piDir,
      isRuntimeEnabled: () => true,
    });
    await manager.initialize();

    const list = await manager.listSkills();
    const migrated = list.find((s) => s.id === "legacy-skill")!;
    assert.deepEqual(migrated.bindings.runtimes, ["claude-code", "antigravity", "deveco-code"]);
    const persisted = JSON.parse(
      await fs.readFile(path.join(skillCenterDir, "skills-registry.json"), "utf8"),
    ) as { version: number };
    assert.equal(persisted.version, 2);

    // 1. CodexExtensionService 对 rcodex-skill--* 标为 gateway 并拒绝从 Codex 侧改写开关
    const codexExt = new CodexExtensionService({
      onNotification: () => () => undefined,
      listSkills: async () => ({
        data: [
          {
            cwd: root,
            errors: [],
            skills: [
              {
                name: "legacy-skill",
                description: "GW 托管",
                enabled: true,
                scope: "user",
                path: path.join(agentsDir, "rcodex-skill--legacy-skill", "SKILL.md"),
              },
              {
                name: "repo-native",
                description: "仓库内原生",
                enabled: true,
                scope: "repo",
                path: path.join(root, ".agents", "skills", "repo-native", "SKILL.md"),
              },
            ],
          },
        ],
      }),
      writeSkillConfig: async () => undefined,
      listPlugins: async () => ({ marketplaces: [] }),
      readPlugin: async () => { throw new Error("unused"); },
      installPlugin: async () => ({ authPolicy: "ON_USE", appsNeedingAuth: [] }),
      uninstallPlugin: async () => undefined,
      listMcpServerStatuses: async () => [],
      listApps: async () => [],
      listInstalledApps: async () => [],
      listHooks: async () => ({ data: [] }),
      refreshMcpServers: async () => undefined,
      startMcpOauth: async () => "",
      readAccount: async () => ({ account: null }),
    });

    const codexSkills = await codexExt.listSkills(root);
    const gwSkill = codexSkills.items.find((i) => i.name === "legacy-skill")!;
    const repoSkill = codexSkills.items.find((i) => i.name === "repo-native")!;
    assert.equal(gwSkill.managedBy, "gateway");
    assert.equal(gwSkill.gatewaySkillId, "legacy-skill");
    assert.equal(repoSkill.managedBy, "workspace");
    await assert.rejects(
      () => codexExt.setSkillEnabled(gwSkill.id, root, false),
      CodexExtensionValidationError,
    );

    // 2. PiAgentExtensionCatalog 识别顶层 rcodex-skill--* 并标为 gateway（其余软链继续拦截）
    const piCatalog = new PiAgentExtensionCatalog(
      { findInstalledPackageDirectory: async () => root },
      { agentDir: path.dirname(piDir), homeDir: path.dirname(path.dirname(piDir)) },
    );
    await fs.symlink(
      path.join(root, "non-existent-escape"),
      path.join(piDir, "escaped-dir"),
      "dir",
    ).catch(() => undefined);
    // 写入全局技能软链至 piDir（绑定了 claude+acp，未绑定 pi-agent，手动补充测试软链识别）
    await fs.symlink(skillDir, path.join(piDir, "rcodex-skill--legacy-skill"), "dir");
    const piSkills = await piCatalog.listSkills(root);
    const piGw = piSkills.items.find((i) => i.gatewaySkillId === "legacy-skill");
    assert.equal(piGw?.managedBy, "gateway");

    // 3. ExtensionCenterService.listCategory 与缓存失效
    const extCenter = new ExtensionCenterService(
      { getAllProviders: () => [], getStored: () => undefined },
      { listSessions: () => [] },
      codexExt,
      { skillCenterManager: manager },
    );
    const extList = await extCenter.listCategory("codex:gateway", "skills", { cwd: root });
    assert.equal((extList.items[0] as { managedBy?: string }).managedBy, "gateway");

    // 4. TaskBot 可用技能清单融合 Gateway 托管源
    registerGatewayTaskBotSkillsProvider(() => manager.listManagedTaskBotSkills());
    try {
      const tbSkills = await listAvailableTaskBotSkills({
        roots: [{ source: "agents", dir: agentsDir }],
        includeGatewaySkills: true,
        forceRefresh: true,
      });
      const gwTb = tbSkills.find((s) => s.id === "legacy-skill");
      assert.equal(gwTb?.origin, "gateway");
      assert.equal(gwTb?.source, "gateway");
    } finally {
      registerGatewayTaskBotSkillsProvider(undefined);
    }
  });
});
