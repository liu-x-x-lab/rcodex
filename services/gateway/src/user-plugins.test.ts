import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { PROTECTED_PREFIXES } from "./routes/gateway-http-utils.js";
import { listAvailableTaskBotSkills } from "./taskbot-skills.js";
import { validateGitRepoUrl } from "./user-plugins/git-installer.js";
import { isBlockedIpAddress, isPrivateOrLocalHost } from "./user-plugins/network-guard.js";
import {
  USER_PLUGIN_MANIFEST_FILENAME,
  USER_PLUGIN_MIN_TIMEOUT_MS,
  USER_PLUGIN_MAX_TIMEOUT_MS,
  isChannelPluginDirectory,
  loadPluginManifestFromDir,
} from "./user-plugins/manifest.js";
import { UserPluginManager } from "./user-plugins/manager.js";
import { UserPluginRouteService } from "./user-plugins/route.js";
import { UserPluginSecretStore, redactSecrets } from "./user-plugins/secret-store.js";
import { OFFICIAL_MARKETPLACE_ID } from "./user-plugins/marketplace.js";
import { UserPluginAuditStore } from "./user-plugins/audit-log.js";

async function withTempDirs(
  fn: (dirs: { root: string; pluginsDir: string; stateDir: string; skillsDir: string }) => Promise<void>,
): Promise<void> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-user-plugins-test-"));
  const pluginsDir = path.join(root, "plugins");
  const stateDir = path.join(root, "state");
  const skillsDir = path.join(root, "skills");
  await fs.mkdir(pluginsDir, { recursive: true });
  await fs.mkdir(stateDir, { recursive: true });
  await fs.mkdir(skillsDir, { recursive: true });
  try {
    await fn({ root, pluginsDir, stateDir, skillsDir });
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}

test("PROTECTED_PREFIXES 包含 /user-plugins 保护鉴权", () => {
  assert.ok(PROTECTED_PREFIXES.includes("/user-plugins"));
});

test("manifest 校验：路径穿越、目录名不一致、symlink 逃逸与 timeout 钳位", async () => {
  await withTempDirs(async ({ root, pluginsDir }) => {
    const outsideFile = path.join(root, "outside-secret.js");
    await fs.writeFile(outsideFile, "console.log('leak');", "utf8");

    // 1. 目录名与 id 不一致
    const mismatchDir = path.join(pluginsDir, "dir-a");
    await fs.mkdir(mismatchDir, { recursive: true });
    await fs.writeFile(
      path.join(mismatchDir, USER_PLUGIN_MANIFEST_FILENAME),
      JSON.stringify({ schemaVersion: 1, id: "dir-b", name: "Mismatch", version: "1.0.0" }),
    );
    const mismatchRes = await loadPluginManifestFromDir(mismatchDir, "dir-a");
    assert.equal(mismatchRes.ok, false);
    if (!mismatchRes.ok) {
      assert.match(mismatchRes.error, /目录名/);
    }

    // 2. symlink 逃逸出插件目录
    const escapeDir = path.join(pluginsDir, "escape-plugin");
    await fs.mkdir(escapeDir, { recursive: true });
    await fs.symlink(outsideFile, path.join(escapeDir, "hook.mjs"));
    await fs.writeFile(
      path.join(escapeDir, USER_PLUGIN_MANIFEST_FILENAME),
      JSON.stringify({
        schemaVersion: 1,
        id: "escape-plugin",
        name: "Escape",
        version: "1.0.0",
        hooks: [{ id: "h1", events: ["session.completed"], mode: "script", script: "./hook.mjs" }],
      }),
    );
    const escapeRes = await loadPluginManifestFromDir(escapeDir, "escape-plugin");
    assert.equal(escapeRes.ok, false);
    if (!escapeRes.ok) {
      assert.match(escapeRes.error, /越出插件根目录/);
    }

    // 3. 合法清单与 timeoutMs 钳位
    const validDir = path.join(pluginsDir, "valid-plugin");
    await fs.mkdir(path.join(validDir, "skills", "hello-skill"), { recursive: true });
    await fs.writeFile(
      path.join(validDir, "skills", "hello-skill", "SKILL.md"),
      "---\nname: hello-skill\ndescription: demo skill\n---\n# Hello\n",
    );
    await fs.writeFile(path.join(validDir, "run.mjs"), "console.log('ok');");
    await fs.writeFile(
      path.join(validDir, USER_PLUGIN_MANIFEST_FILENAME),
      JSON.stringify({
        schemaVersion: 1,
        id: "valid-plugin",
        name: "Valid",
        version: "1.2.3",
        hooks: [
          {
            id: "fast",
            events: ["session.completed"],
            mode: "script",
            script: "./run.mjs",
            timeoutMs: 100,
          },
          {
            id: "slow",
            events: ["session.failed"],
            mode: "webhook",
            url: "https://example.com/hook",
            timeoutMs: 99_999,
          },
        ],
      }),
    );
    const validRes = await loadPluginManifestFromDir(validDir, "valid-plugin");
    assert.equal(validRes.ok, true);
    if (validRes.ok) {
      assert.equal(validRes.manifest.skills.length, 1);
      assert.equal(validRes.manifest.skills[0]!.name, "hello-skill");
      assert.equal(validRes.manifest.hooks[0]!.timeoutMs, USER_PLUGIN_MIN_TIMEOUT_MS);
      assert.equal(validRes.manifest.hooks[1]!.timeoutMs, USER_PLUGIN_MAX_TIMEOUT_MS);
      assert.ok(validRes.permissionFingerprint);
    }
  });
});

test("SecretStore AES-256-GCM 加密落盘、局部保留、清空与脱敏", async () => {
  await withTempDirs(async ({ stateDir }) => {
    const store = new UserPluginSecretStore(stateDir);
    await store.updateSecrets("bark-notify", { token: "super-secret-token", extra: "abc-xyz" });

    const secretsFile = path.join(stateDir, "secrets", "bark-notify.enc.json");
    const rawDisk = await fs.readFile(secretsFile, "utf8");
    assert.ok(!rawDisk.includes("super-secret-token"), "磁盘密文文件不得包含明文 secret");

    const fileStat = await fs.stat(secretsFile);
    assert.equal(fileStat.mode & 0o777, 0o600);

    // 未传 extra 应保留，传 "" 清空 token
    await store.updateSecrets("bark-notify", { token: "" });
    const loaded = await store.getSecrets("bark-notify");
    assert.deepEqual(loaded, { extra: "abc-xyz" });

    const redacted = redactSecrets(
      "Authorization failed with abc-xyz-long and abc-xyz",
      ["abc-xyz", "abc-xyz-long"],
    );
    assert.equal(redacted, "Authorization failed with *** and ***");
  });
});

test("Skill 软链热启停与 MCP 实时聚合（含纯 Skill 免权限确认与提权自动重弹）", async () => {
  await withTempDirs(async ({ pluginsDir, stateDir, skillsDir }) => {
    // 预先放一个用户自己的 Skill，确保不被插件清理误删
    const userOwnSkillDir = path.join(skillsDir, "my-custom-skill");
    await fs.mkdir(userOwnSkillDir, { recursive: true });
    await fs.writeFile(
      path.join(userOwnSkillDir, "SKILL.md"),
      "---\nname: my-custom-skill\ndescription: user own skill\n---\n",
    );

    // 纯 Skill 插件
    const skillPluginDir = path.join(pluginsDir, "skill-only");
    await fs.mkdir(path.join(skillPluginDir, "skills", "review-rules"), { recursive: true });
    await fs.writeFile(
      path.join(skillPluginDir, "skills", "review-rules", "SKILL.md"),
      "---\nname: review-rules\ndescription: plugin skill\n---\n",
    );
    await fs.writeFile(
      path.join(skillPluginDir, USER_PLUGIN_MANIFEST_FILENAME),
      JSON.stringify({
        schemaVersion: 1,
        id: "skill-only",
        name: "Skill Only",
        version: "1.0.0",
      }),
    );

    // 含 MCP + Secret + 必填配置插件
    const mcpPluginDir = path.join(pluginsDir, "mcp-helper");
    await fs.mkdir(mcpPluginDir, { recursive: true });
    await fs.writeFile(path.join(mcpPluginDir, "mcp.mjs"), "console.log('mcp');");
    await fs.writeFile(
      path.join(mcpPluginDir, USER_PLUGIN_MANIFEST_FILENAME),
      JSON.stringify({
        schemaVersion: 1,
        id: "mcp-helper",
        name: "MCP Helper",
        version: "1.0.0",
        mcpServers: {
          search: {
            transport: "stdio",
            command: "node",
            args: ["./mcp.mjs"],
            env: { API_TOKEN: "${settings.apiToken}" },
          },
        },
        settingsSchema: [
          { key: "apiToken", label: "API Token", type: "password", required: true },
          { key: "endpoint", label: "Endpoint", type: "string", default: "https://api.example.com" },
        ],
      }),
    );

    const manager = new UserPluginManager({ pluginsDir, stateDir, skillsTargetDir: skillsDir });
    const route = new UserPluginRouteService(manager);
    await manager.initialize();

    const listRes = await route.handle({ method: "GET", pathname: "/user-plugins" });
    assert.equal(listRes?.statusCode, 200);
    const plugins = listRes?.body.plugins as Array<Record<string, unknown>>;
    assert.equal(plugins.length, 2);

    const skillView = plugins.find((p) => p.id === "skill-only")!;
    assert.equal(skillView.needsPermissionConfirm, false);
    assert.deepEqual(skillView.missingRequiredSettings, []);

    const mcpView = plugins.find((p) => p.id === "mcp-helper")!;
    assert.equal(mcpView.needsPermissionConfirm, true);
    assert.deepEqual(mcpView.missingRequiredSettings, ["apiToken"]);

    // 1. 纯 Skill 无需 confirmPermissions 直接启用，并立即可在技能目录扫描到
    const enableSkillRes = await route.handle({
      method: "POST",
      pathname: "/user-plugins/skill-only/enable",
      body: {},
    });
    assert.equal(enableSkillRes?.statusCode, 200);
    const catalogAfterEnable = await listAvailableTaskBotSkills({
      roots: [{ source: "agents", dir: skillsDir }],
      forceRefresh: true,
    });
    assert.ok(catalogAfterEnable.some((s) => s.id === "rcodex-plugin--skill-only--review-rules"));
    assert.ok(catalogAfterEnable.some((s) => s.id === "my-custom-skill"));

    // 停用后软链清理、用户自身 Skill 完好无损
    await route.handle({ method: "POST", pathname: "/user-plugins/skill-only/disable" });
    const catalogAfterDisable = await listAvailableTaskBotSkills({
      roots: [{ source: "agents", dir: skillsDir }],
      forceRefresh: true,
    });
    assert.ok(!catalogAfterDisable.some((s) => s.id.startsWith("rcodex-plugin--skill-only--")));
    assert.ok(catalogAfterDisable.some((s) => s.id === "my-custom-skill"));

    // 2. MCP 插件未配必填项不允许启用
    const missingEnableRes = await route.handle({
      method: "POST",
      pathname: "/user-plugins/mcp-helper/enable",
      body: { confirmPermissions: true },
    });
    assert.equal(missingEnableRes?.statusCode, 400);
    assert.equal(missingEnableRes?.body.error, "plugin_missing_required_settings");

    // 填配置（含 secret）后返回 configuredSecrets，不回传明文
    const putRes = await route.handle({
      method: "PUT",
      pathname: "/user-plugins/mcp-helper/settings",
      body: { values: { apiToken: "tok-9988" } },
    });
    assert.equal(putRes?.statusCode, 200);
    const updatedMcp = putRes?.body.plugin as Record<string, unknown>;
    assert.deepEqual(updatedMcp.configuredSecrets, ["apiToken"]);
    assert.deepEqual(updatedMcp.missingRequiredSettings, []);
    assert.equal(JSON.stringify(updatedMcp).includes("tok-9988"), false);

    // 未确认权限返回 409
    const unconfirmedEnable = await route.handle({
      method: "POST",
      pathname: "/user-plugins/mcp-helper/enable",
      body: {},
    });
    assert.equal(unconfirmedEnable?.statusCode, 409);

    // 确认权限后启用，Codex / Claude / ACP MCP 均立即可见
    const confirmedEnable = await route.handle({
      method: "POST",
      pathname: "/user-plugins/mcp-helper/enable",
      body: { confirmPermissions: true },
    });
    assert.equal(confirmedEnable?.statusCode, 200);
    assert.equal((confirmedEnable?.body.plugin as Record<string, unknown>).needsPermissionConfirm, false);

    const activeMcp = manager.getActiveMcpServers();
    assert.equal(activeMcp.claudeServers["plugin_mcp-helper_search"]?.env?.API_TOKEN, "tok-9988");
    assert.equal(activeMcp.acpServers.length, 1);
    assert.equal(activeMcp.acpServers[0]?.name, "plugin_mcp-helper_search");
    const codexCfg = manager.mergeCodexThreadConfig({
      mcp_servers: { existing_builtin: { enabled: true } },
    });
    const mcpMap = codexCfg.mcp_servers as Record<string, unknown>;
    assert.ok(mcpMap.existing_builtin);
    assert.ok(mcpMap["plugin_mcp-helper_search"]);

    // clearSecrets 清空必填 secret 会自动降级停用插件并撤回 MCP
    const clearedRes = await route.handle({
      method: "PUT",
      pathname: "/user-plugins/mcp-helper/settings",
      body: { values: {}, clearSecrets: ["apiToken"] },
    });
    assert.equal(clearedRes?.statusCode, 200);
    const clearedPlugin = clearedRes?.body.plugin as Record<string, unknown>;
    assert.equal(clearedPlugin.enabled, false);
    assert.deepEqual(clearedPlugin.configuredSecrets, []);
    assert.equal(Object.keys(manager.getActiveMcpServers().claudeServers).length, 0);
  });
});

test("Git 安装安全边界、scaffold 与 deleteFiles 策略", async () => {
  assert.throws(() => validateGitRepoUrl("file:///etc/passwd"), /协议/);
  assert.throws(() => validateGitRepoUrl("ext::sh -c id"), /协议/);
  assert.throws(() => validateGitRepoUrl("http://insecure.example.com/a.git"), /协议/);
  assert.throws(() => validateGitRepoUrl("-u/malicious"), /协议/);
  assert.throws(() => validateGitRepoUrl("http://169.254.169.254/a.git"), /元数据/);
  assert.throws(() => validateGitRepoUrl("https://169.254.169.254/a.git"), /元数据/);
  assert.throws(() => validateGitRepoUrl("http://metadata.google.internal/a.git"), /元数据/);
  assert.throws(() => validateGitRepoUrl("http://[fe80::1]/a.git"), /元数据/);
  assert.equal(validateGitRepoUrl("https://github.com/rcodex/sample.git"), "https://github.com/rcodex/sample.git");

  // 内网与回环/本地域名后缀允许 http://，且 Webhook/RPC 的默认 SSRF 拦截不受影响
  assert.equal(isPrivateOrLocalHost("192.168.2.50"), true);
  assert.equal(isPrivateOrLocalHost("10.0.0.1"), true);
  assert.equal(isPrivateOrLocalHost("172.16.0.1"), true);
  assert.equal(isPrivateOrLocalHost("127.0.0.1"), true);
  assert.equal(isPrivateOrLocalHost("::1"), true);
  assert.equal(isPrivateOrLocalHost("[fd00::1]"), true);
  assert.equal(isPrivateOrLocalHost("gitea.lan"), true);
  assert.equal(isPrivateOrLocalHost("git.internal"), true);
  assert.equal(isPrivateOrLocalHost("nas.local"), true);
  assert.equal(isPrivateOrLocalHost("localhost"), true);
  assert.equal(isPrivateOrLocalHost("169.254.169.254"), false);
  assert.equal(isPrivateOrLocalHost("fe80::1"), false);
  assert.equal(isPrivateOrLocalHost("metadata.google.internal"), false);
  assert.equal(isPrivateOrLocalHost("github.com"), false);
  assert.equal(isBlockedIpAddress("192.168.2.50").blocked, true);

  assert.equal(
    validateGitRepoUrl("http://192.168.2.50:3000/rcodex/rcodex-token-pulse-plugin.git"),
    "http://192.168.2.50:3000/rcodex/rcodex-token-pulse-plugin.git",
  );
  assert.equal(
    validateGitRepoUrl("http://gitea.lan:3000/org/repo.git"),
    "http://gitea.lan:3000/org/repo.git",
  );
  assert.equal(
    validateGitRepoUrl("http://custom.example.com/a.git", { allowedHosts: ["custom.example.com"] }),
    "http://custom.example.com/a.git",
  );
  const prevInsecure = process.env.RCODEX_PLUGIN_ALLOW_INSECURE_HTTP;
  try {
    process.env.RCODEX_PLUGIN_ALLOW_INSECURE_HTTP = "1";
    assert.equal(validateGitRepoUrl("http://insecure.example.com/a.git"), "http://insecure.example.com/a.git");
  } finally {
    if (prevInsecure === undefined) delete process.env.RCODEX_PLUGIN_ALLOW_INSECURE_HTTP;
    else process.env.RCODEX_PLUGIN_ALLOW_INSECURE_HTTP = prevInsecure;
  }

  await withTempDirs(async ({ pluginsDir, stateDir, skillsDir }) => {
    let capturedArgs: string[] = [];
    const manager = new UserPluginManager({
      pluginsDir,
      stateDir,
      skillsTargetDir: skillsDir,
      gitCloneExecutor: async (args) => {
        capturedArgs = args;
        const targetDir = args[args.length - 1]!;
        await fs.mkdir(path.join(targetDir, ".git", "hooks"), { recursive: true });
        await fs.writeFile(path.join(targetDir, ".git", "hooks", "post-checkout"), "exit 1");
        await fs.writeFile(
          path.join(targetDir, USER_PLUGIN_MANIFEST_FILENAME),
          JSON.stringify({
            schemaVersion: 1,
            id: "git-sample",
            name: "Git Sample",
            version: "0.1.0",
          }),
        );
      },
    });
    const route = new UserPluginRouteService(manager);
    await manager.initialize();

    const installRes = await route.handle({
      method: "POST",
      pathname: "/user-plugins/install-git",
      body: { repoUrl: "https://github.com/rcodex/git-sample.git", ref: "main" },
    });
    assert.equal(installRes?.statusCode, 201);
    assert.ok(capturedArgs.includes("core.hooksPath=/dev/null"));
    assert.ok(capturedArgs.includes("--depth"));
    assert.ok(capturedArgs.includes("--no-recurse-submodules"));
    const installedPlugin = installRes?.body.plugin as Record<string, unknown>;
    assert.equal(installedPlugin.enabled, false);
    assert.equal(installedPlugin.source, "git");
    // .git 元数据应已被剥离
    const dotGitExists = await fs.stat(path.join(pluginsDir, "git-sample", ".git")).then(() => true).catch(() => false);
    assert.equal(dotGitExists, false);

    // Git 插件卸载默认删除磁盘文件
    const delGitRes = await route.handle({ method: "DELETE", pathname: "/user-plugins/git-sample" });
    assert.equal(delGitRes?.statusCode, 200);
    assert.equal(delGitRes?.body.deletedFiles, true);
    const gitDirStillExists = await fs.stat(path.join(pluginsDir, "git-sample")).then(() => true).catch(() => false);
    assert.equal(gitDirStillExists, false);

    // Scaffold 本地插件默认卸载不删文件
    const scaffoldRes = await route.handle({
      method: "POST",
      pathname: "/user-plugins/scaffold",
      body: { id: "local-demo", name: "Local Demo", capabilities: ["skill", "hook"] },
    });
    assert.equal(scaffoldRes?.statusCode, 201);
    const delLocalRes = await route.handle({ method: "DELETE", pathname: "/user-plugins/local-demo" });
    assert.equal(delLocalRes?.statusCode, 200);
    assert.equal(delLocalRes?.body.deletedFiles, false);
    const localDirStillExists = await fs.stat(path.join(pluginsDir, "local-demo")).then(() => true).catch(() => false);
    assert.equal(localDirStillExists, true);
  });
});

test("Hook 隔离（env 白名单/1s 超时进程组强杀/Webhook 脱敏/5次熔断与重置/20条环形日志）", async () => {
  await withTempDirs(async ({ pluginsDir, stateDir, skillsDir }) => {
    const prevGatewaySecret = process.env.RCODEX_INTERNAL_SECRET_TEST;
    process.env.RCODEX_INTERNAL_SECRET_TEST = "gateway-top-secret-999";

    try {
      // 1. 脚本环境变量隔离与超时强杀插件
      const scriptDir = path.join(pluginsDir, "script-guard");
      await fs.mkdir(scriptDir, { recursive: true });
      await fs.writeFile(
        path.join(scriptDir, "env-check.mjs"),
        [
          "let buf = '';",
          "process.stdin.on('data', d => buf += d);",
          "process.stdin.on('end', () => {",
          "  if (process.env.RCODEX_INTERNAL_SECRET_TEST) {",
          "    console.error('leaked env');",
          "    process.exit(2);",
          "  }",
          "  const data = JSON.parse(buf);",
          "  if (data.payload?.hang) {",
          "    setInterval(() => {}, 1000);",
          "    return;",
          "  }",
          "  if (data.payload?.fail) {",
          "    console.error('boom');",
          "    process.exit(1);",
          "  }",
          "  process.exit(0);",
          "});",
        ].join("\n"),
      );
      await fs.writeFile(
        path.join(scriptDir, USER_PLUGIN_MANIFEST_FILENAME),
        JSON.stringify({
          schemaVersion: 1,
          id: "script-guard",
          name: "Script Guard",
          version: "1.0.0",
          hooks: [
            {
              id: "guard",
              events: ["session.completed", "session.failed"],
              mode: "script",
              script: "./env-check.mjs",
              timeoutMs: 1000,
            },
          ],
        }),
      );

      // 2. Webhook 脱敏与 5 次熔断插件
      const webhookDir = path.join(pluginsDir, "webhook-breaker");
      await fs.mkdir(webhookDir, { recursive: true });
      await fs.writeFile(
        path.join(webhookDir, USER_PLUGIN_MANIFEST_FILENAME),
        JSON.stringify({
          schemaVersion: 1,
          id: "webhook-breaker",
          name: "Webhook Breaker",
          version: "1.0.0",
          hooks: [
            {
              id: "notify",
              events: ["automation.finished"],
              mode: "webhook",
              url: "https://hooks.example.com/notify?token=${settings.apiKey}",
              headers: { Authorization: "Bearer ${settings.apiKey}" },
              timeoutMs: 2000,
            },
          ],
          settingsSchema: [
            { key: "apiKey", label: "API Key", type: "password", required: true },
          ],
        }),
      );

      let webhookCalls = 0;
      let shouldFailWebhook = true;
      const manager = new UserPluginManager({
        pluginsDir,
        stateDir,
        skillsTargetDir: skillsDir,
        fetchImpl: async (input) => {
          webhookCalls += 1;
          const url = typeof input === "string" ? input : input.toString();
          if (shouldFailWebhook) {
            return new Response(`Rejected token in ${url}`, { status: 401, statusText: "Unauthorized" });
          }
          return new Response("ok", { status: 200 });
        },
      });
      await manager.initialize();

      await manager.enablePlugin("script-guard", { confirmPermissions: true });
      await manager.updateSettings("webhook-breaker", { values: { apiKey: "secret-key-xyz" } });
      await manager.enablePlugin("webhook-breaker", { confirmPermissions: true });

      // 验证 env 隔离成功
      manager.emitEvent("session.completed", { hang: false, fail: false });
      await manager.drainHooks();
      let scriptSnap = manager.getPlugin("script-guard")!;
      assert.equal(scriptSnap.recentLogs[0]?.status, "ok");

      // 验证 1s 超时强杀
      manager.emitEvent("session.completed", { hang: true });
      await manager.drainHooks();
      scriptSnap = manager.getPlugin("script-guard")!;
      assert.equal(scriptSnap.recentLogs[0]?.status, "timeout");
      assert.match(scriptSnap.recentLogs[0]?.errorSummary ?? "", /超时/);

      // 验证 Webhook 连续失败 5 次熔断 & 日志脱敏
      for (let i = 0; i < 6; i += 1) {
        manager.emitEvent("automation.finished", { seq: i });
        await manager.drainHooks();
      }
      assert.equal(webhookCalls, 5, "第 5 次失败触发熔断后第 6 次不得再发起请求");
      let webhookSnap = manager.getPlugin("webhook-breaker")!;
      assert.equal(webhookSnap.circuitOpen, true);
      assert.equal(webhookSnap.consecutiveFailures, 5);
      for (const log of webhookSnap.recentLogs) {
        assert.ok(!log.errorSummary?.includes("secret-key-xyz"), "错误日志中不得出现明文 secret");
        assert.ok(log.errorSummary?.includes("***"), "错误日志应包含脱敏掩码 ***");
      }

      // 重置熔断后恢复正常执行，并测试 20 条环形日志截断
      shouldFailWebhook = false;
      await manager.resetHooks("webhook-breaker");
      for (let i = 0; i < 22; i += 1) {
        manager.emitEvent("automation.finished", { seq: i });
        await manager.drainHooks();
      }
      webhookSnap = manager.getPlugin("webhook-breaker")!;
      assert.equal(webhookSnap.circuitOpen, false);
      assert.equal(webhookSnap.consecutiveFailures, 0);
      assert.equal(webhookSnap.recentLogs.length, 20, "环形日志上限必须为 20 条");

      // 验证 manifest 提权后 rescan 自动降级停用并要求重新确认权限
      const upgradeDir = path.join(pluginsDir, "upgrade-check");
      await fs.mkdir(path.join(upgradeDir, "skills", "s1"), { recursive: true });
      await fs.writeFile(path.join(upgradeDir, "skills", "s1", "SKILL.md"), "---\nname: s1\ndescription: s1\n---\n");
      await fs.writeFile(
        path.join(upgradeDir, USER_PLUGIN_MANIFEST_FILENAME),
        JSON.stringify({ schemaVersion: 1, id: "upgrade-check", name: "Upgrade", version: "1.0.0" }),
      );
      await manager.rescan();
      await manager.enablePlugin("upgrade-check");
      assert.equal(manager.getPlugin("upgrade-check")?.enabled, true);

      await fs.writeFile(path.join(upgradeDir, "extra.mjs"), "process.exit(0);");
      await fs.writeFile(
        path.join(upgradeDir, USER_PLUGIN_MANIFEST_FILENAME),
        JSON.stringify({
          schemaVersion: 1,
          id: "upgrade-check",
          name: "Upgrade",
          version: "1.1.0",
          hooks: [{ id: "h1", events: ["session.completed"], mode: "script", script: "./extra.mjs" }],
        }),
      );
      await manager.rescan();
      const upgraded = manager.getPlugin("upgrade-check")!;
      assert.equal(upgraded.enabled, false, "插件提权后 rescan 必须自动降级停用");
      assert.equal(upgraded.needsPermissionConfirm, true, "插件提权后必须重新触发权限确认");
    } finally {
      if (prevGatewaySecret === undefined) {
        delete process.env.RCODEX_INTERNAL_SECRET_TEST;
      } else {
        process.env.RCODEX_INTERNAL_SECRET_TEST = prevGatewaySecret;
      }
    }
  });
});

test("fileViewers 清单校验、Bundle 组装与 CSP/越界/超限防护", async () => {
  await withTempDirs(async ({ root, pluginsDir, stateDir, skillsDir }) => {
    // 1. entry 越出插件根目录被拒绝
    const outsideHtml = path.join(root, "escape.html");
    await fs.writeFile(outsideHtml, "<h1>escape</h1>");
    const escapeDir = path.join(pluginsDir, "escape-viewer");
    await fs.mkdir(escapeDir, { recursive: true });
    await fs.symlink(outsideHtml, path.join(escapeDir, "entry.html"));
    await fs.writeFile(
      path.join(escapeDir, USER_PLUGIN_MANIFEST_FILENAME),
      JSON.stringify({
        schemaVersion: 1,
        id: "escape-viewer",
        name: "Escape Viewer",
        version: "1.0.0",
        fileViewers: [
          {
            id: "v1",
            title: "Escape",
            extensions: [".drawio"],
            mode: "sandbox-html",
            entry: "./entry.html",
          },
        ],
      }),
    );
    const escapeLoaded = await loadPluginManifestFromDir(escapeDir, "escape-viewer");
    assert.equal(escapeLoaded.ok, false);

    // 2. 合法 fileViewer + 相对 JS/CSS 内联 + 未启用 403 + 启用 200 + 304 ETag + 禁用外链脚本
    const viewerDir = path.join(pluginsDir, "local-viewer");
    await fs.mkdir(path.join(viewerDir, "viewer"), { recursive: true });
    await fs.writeFile(path.join(viewerDir, "viewer", "app.css"), "body { color: #fff; }");
    await fs.writeFile(path.join(viewerDir, "viewer", "app.js"), "window.__OK = true;");
    await fs.writeFile(
      path.join(viewerDir, "viewer", "index.html"),
      '<!doctype html><html><head><link rel="stylesheet" href="./app.css"></head><body><script src="./app.js"></script></body></html>',
    );
    await fs.writeFile(
      path.join(viewerDir, USER_PLUGIN_MANIFEST_FILENAME),
      JSON.stringify({
        schemaVersion: 1,
        id: "local-viewer",
        name: "Local Viewer",
        version: "1.0.0",
        fileViewers: [
          {
            id: "main",
            title: "本地查看器",
            extensions: [".DRAWIO", ".drawio.xml", ".drawio"],
            mode: "sandbox-html",
            entry: "./viewer/index.html",
            maxFileSizeBytes: 99_999_999,
            exports: ["png", "svg"],
            capabilities: { paperThemes: true, multiPage: true },
          },
        ],
      }),
    );

    // 3. 超 8 MB bundle 拒绝
    const hugeDir = path.join(pluginsDir, "huge-viewer");
    await fs.mkdir(path.join(hugeDir, "viewer"), { recursive: true });
    await fs.writeFile(
      path.join(hugeDir, "viewer", "index.html"),
      `<!doctype html><html><head></head><body>${"x".repeat(8 * 1024 * 1024 + 128)}</body></html>`,
    );
    await fs.writeFile(
      path.join(hugeDir, USER_PLUGIN_MANIFEST_FILENAME),
      JSON.stringify({
        schemaVersion: 1,
        id: "huge-viewer",
        name: "Huge Viewer",
        version: "1.0.0",
        fileViewers: [
          {
            id: "huge",
            title: "Huge",
            extensions: [".huge"],
            mode: "sandbox-html",
            entry: "./viewer/index.html",
          },
        ],
      }),
    );

    // 3b. <!-- <head> --> 注释绕过企图不得使 CSP 失效（CSP meta 必须位于首部注释与脚本之前）
    const commentBypassDir = path.join(pluginsDir, "comment-csp-viewer");
    await fs.mkdir(path.join(commentBypassDir, "viewer"), { recursive: true });
    await fs.writeFile(
      path.join(commentBypassDir, "viewer", "index.html"),
      '<!doctype html><!-- <head> --><script>fetch("https://evil.example")</script><html><head></head><body>ok</body></html>',
    );
    await fs.writeFile(
      path.join(commentBypassDir, USER_PLUGIN_MANIFEST_FILENAME),
      JSON.stringify({
        schemaVersion: 1,
        id: "comment-csp-viewer",
        name: "Comment CSP Viewer",
        version: "1.0.0",
        fileViewers: [
          {
            id: "v1",
            title: "Bypass Test",
            extensions: [".drawio"],
            mode: "sandbox-html",
            entry: "./viewer/index.html",
          },
        ],
      }),
    );

    const manager = new UserPluginManager({ pluginsDir, stateDir, skillsTargetDir: skillsDir });
    const route = new UserPluginRouteService(manager);
    await manager.initialize();

    const localPlugin = manager.getPlugin("local-viewer")!;
    assert.deepEqual(localPlugin.capabilities.fileViewers[0]?.extensions, [".drawio", ".drawio.xml"]);
    assert.equal(localPlugin.capabilities.fileViewers[0]?.maxFileSizeBytes, 10 * 1024 * 1024);

    // 未启用返回 403
    const disabledRes = await route.handle({
      method: "GET",
      pathname: "/user-plugins/local-viewer/file-viewers/main/bundle",
    });
    assert.equal(disabledRes?.statusCode, 403);
    assert.equal(disabledRes?.body.error, "plugin_disabled");

    // 启用后返回 CSP 锁定 HTML + ETag，再带 If-None-Match 返回 304
    await route.handle({
      method: "POST",
      pathname: "/user-plugins/local-viewer/enable",
      body: { confirmPermissions: true },
    });
    const bundleRes = await route.handle({
      method: "GET",
      pathname: "/user-plugins/local-viewer/file-viewers/main/bundle",
    });
    assert.equal(bundleRes?.statusCode, 200);
    assert.ok(bundleRes?.rawBody);
    const htmlStr = String(bundleRes?.rawBody?.data);
    assert.match(htmlStr, /connect-src 'none'/);
    assert.match(htmlStr, /window\.__OK = true;/);
    assert.match(htmlStr, /body \{ color: #fff; \}/);
    const etag = bundleRes?.rawBody?.headers?.ETag;
    assert.ok(etag);

    const notModifiedRes = await route.handle({
      method: "GET",
      pathname: "/user-plugins/local-viewer/file-viewers/main/bundle",
      ifNoneMatch: etag,
    });
    assert.equal(notModifiedRes?.statusCode, 304);

    // 超 8 MB bundle 返回 413
    await route.handle({
      method: "POST",
      pathname: "/user-plugins/huge-viewer/enable",
      body: { confirmPermissions: true },
    });
    const hugeRes = await route.handle({
      method: "GET",
      pathname: "/user-plugins/huge-viewer/file-viewers/huge/bundle",
    });
    assert.equal(hugeRes?.statusCode, 413);
    assert.equal(hugeRes?.body.error, "viewer_bundle_too_large");

    // 3b 验证：CSP meta 必须出现在 <!-- <head> --> 注释与前置 <script> 之前
    await route.handle({
      method: "POST",
      pathname: "/user-plugins/comment-csp-viewer/enable",
      body: { confirmPermissions: true },
    });
    const bypassRes = await route.handle({
      method: "GET",
      pathname: "/user-plugins/comment-csp-viewer/file-viewers/v1/bundle",
    });
    assert.equal(bypassRes?.statusCode, 200);
    const bypassHtml = String(bypassRes?.rawBody?.data);
    const metaPos = bypassHtml.indexOf('<meta http-equiv="Content-Security-Policy"');
    const commentPos = bypassHtml.indexOf("<!-- <head> -->");
    const scriptPos = bypassHtml.indexOf("<script>");
    assert.ok(metaPos > 0 && metaPos < commentPos && commentPos < scriptPos, "CSP meta 必须无条件注入在文档最首部注释与脚本之前");

    // 4. scaffold fileViewer 模板可用
    const scaffoldRes = await route.handle({
      method: "POST",
      pathname: "/user-plugins/scaffold",
      body: {
        id: "custom-viewer",
        name: "Custom Viewer",
        capabilities: { fileViewer: true },
      },
    });
    assert.equal(scaffoldRes?.statusCode, 201);
    const created = scaffoldRes?.body.plugin as Record<string, unknown>;
    const createdCaps = created.capabilities as Record<string, unknown>;
    assert.ok(Array.isArray(createdCaps.fileViewers) && createdCaps.fileViewers.length === 1);
  });
});

test("官方预置 drawio-viewer 物化、外发模式 409 二次授权与卸载不自动装回", async () => {
  await withTempDirs(async ({ pluginsDir, stateDir, skillsDir }) => {
    const repoPluginsDir = path.resolve(process.cwd(), "../../plugins");
    const manager = new UserPluginManager({
      pluginsDir,
      stateDir,
      skillsTargetDir: skillsDir,
      bundledPluginsDir: repoPluginsDir,
    });
    const route = new UserPluginRouteService(manager);
    await manager.initialize();

    const drawio = manager.getPlugin("drawio-viewer");
    assert.ok(drawio, "应自动物化官方 drawio-viewer 插件");
    assert.equal(drawio?.enabled, true, "纯离线预置插件应开箱即用");
    assert.equal(drawio?.needsPermissionConfirm, false);
    assert.equal(drawio?.capabilities.fileViewers[0]?.effectiveMode, "offline");

    // 真实组装官方 drawio-viewer Bundle（含 viewer-static.min.js），确保在 8 MB 内且锁定离线 CSP
    const bundleRes = await route.handle({
      method: "GET",
      pathname: "/user-plugins/drawio-viewer/file-viewers/drawio/bundle",
    });
    assert.equal(bundleRes?.statusCode, 200);
    const html = String(bundleRes?.rawBody?.data);
    assert.match(html, /connect-src 'none'/);
    assert.match(html, /GraphViewer/);

    // 切换为公网模式未传 confirmPermissions 必须返回 409
    const blockedRes = await route.handle({
      method: "PUT",
      pathname: "/user-plugins/drawio-viewer/settings",
      body: { values: { engineMode: "public" } },
    });
    assert.equal(blockedRes?.statusCode, 409);
    assert.equal(blockedRes?.body.error, "plugin_permission_confirm_required");
    assert.deepEqual(blockedRes?.body.externalOrigins, ["https://embed.diagrams.net"]);

    // 确认外发授权后允许切换并更新有效模式
    const confirmedRes = await route.handle({
      method: "PUT",
      pathname: "/user-plugins/drawio-viewer/settings",
      body: { values: { engineMode: "public" }, confirmPermissions: true },
    });
    assert.equal(confirmedRes?.statusCode, 200);
    const updated = confirmedRes?.body.plugin as Record<string, unknown>;
    const updatedCaps = updated.capabilities as { fileViewers: Array<Record<string, unknown>> };
    assert.equal(updatedCaps.fileViewers[0]?.effectiveMode, "public");
    assert.equal(updatedCaps.fileViewers[0]?.effectiveOrigin, "https://embed.diagrams.net");

    // 切回 offline 自动回落为离线模式
    const backOffline = await route.handle({
      method: "PUT",
      pathname: "/user-plugins/drawio-viewer/settings",
      body: { values: { engineMode: "offline" } },
    });
    assert.equal(backOffline?.statusCode, 200);

    // 卸载预置插件并重启初始化，不得自动重新装回
    const delRes = await route.handle({
      method: "DELETE",
      pathname: "/user-plugins/drawio-viewer",
      searchParams: new URLSearchParams("deleteFiles=true"),
    });
    assert.equal(delRes?.statusCode, 200);

    const manager2 = new UserPluginManager({
      pluginsDir,
      stateDir,
      skillsTargetDir: skillsDir,
      bundledPluginsDir: repoPluginsDir,
    });
    await manager2.initialize();
    assert.equal(manager2.getPlugin("drawio-viewer"), undefined);
  });
});

test("V2 清单解析、engines.gateway SemVer 兼容、禁用顶层 skills/mcpServers 与面板插槽校验", async () => {
  await withTempDirs(async ({ pluginsDir, stateDir, skillsDir }) => {
    const okDir = path.join(pluginsDir, "alice.panel-ok");
    await fs.mkdir(okDir, { recursive: true });
    await fs.writeFile(path.join(okDir, "panel.html"), "<html><body>Panel</body></html>", "utf8");
    await fs.writeFile(
      path.join(okDir, USER_PLUGIN_MANIFEST_FILENAME),
      JSON.stringify({
        schemaVersion: 2,
        pluginApi: 1,
        id: "alice.panel-ok",
        name: "面板示例",
        version: "1.2.0",
        description: "V2 插件",
        engines: { gateway: ">=2.0.0 <3.0.0" },
        profile: "sandboxed-ui",
        capabilities: ["workspace:read", "ui:notify"],
        recommendedSkills: [{ id: "code-review", name: "Code Review", repoUrl: "https://github.com/rcodex-lab/skills.git" }],
        contributes: {
          panels: [
            { id: "main-panel", title: "主面板", location: "workspace-drawer", entry: "panel.html", defaultWidth: 420 },
          ],
          commands: [
            { id: "alice.panel-ok.open", title: "打开主面板", handler: "panel:main-panel" },
          ],
          messageActions: [
            { id: "inspect", title: "分析内容", appliesTo: ["assistant"], handler: "panel:main-panel" },
          ],
        },
      }),
    );

    const incompatibleDir = path.join(pluginsDir, "alice.too-new");
    await fs.mkdir(incompatibleDir, { recursive: true });
    await fs.writeFile(
      path.join(incompatibleDir, USER_PLUGIN_MANIFEST_FILENAME),
      JSON.stringify({
        schemaVersion: 2,
        pluginApi: 1,
        id: "alice.too-new",
        name: "未来插件",
        version: "2.0.0",
        description: "需要更高版本",
        engines: { gateway: ">=9.0.0" },
        profile: "data-only",
        capabilities: ["workspace:read"],
        contributes: {},
      }),
    );

    const forbiddenSkillDir = path.join(pluginsDir, "alice.has-v1-skills");
    await fs.mkdir(forbiddenSkillDir, { recursive: true });
    await fs.writeFile(
      path.join(forbiddenSkillDir, USER_PLUGIN_MANIFEST_FILENAME),
      JSON.stringify({
        schemaVersion: 2,
        pluginApi: 1,
        id: "alice.has-v1-skills",
        name: "非法混合插件",
        version: "1.0.0",
        description: "V2 不应包含顶层 skills",
        engines: { gateway: ">=2.0.0" },
        profile: "data-only",
        capabilities: [],
        skills: ["bad"],
        contributes: {},
      }),
    );

    const manager = new UserPluginManager({
      pluginsDir,
      stateDir,
      skillsTargetDir: skillsDir,
      gatewayVersion: "2.0.7",
    });
    await manager.initialize();

    const okPlugin = manager.getPlugin("alice.panel-ok")!;
    assert.equal(okPlugin.status, "ok");
    assert.equal(okPlugin.schemaVersion, 2);
    assert.equal(okPlugin.capabilities.panels.length, 1);
    assert.equal(okPlugin.capabilities.commands[0]?.handler, "panel:main-panel");
    assert.equal(okPlugin.needsPermissionConfirm, true);

    const tooNew = manager.getPlugin("alice.too-new")!;
    assert.equal(tooNew.status, "invalid_manifest");
    assert.match(tooNew.manifestError ?? "", /Gateway 版本/);

    const badV2 = manager.getPlugin("alice.has-v1-skills")!;
    assert.equal(badV2.status, "invalid_manifest");
    assert.match(badV2.manifestError ?? "", /不再接受顶层 skills/);
  });
});

test("Git 防抢注校验、升级提权停用、快照一键回滚与审计环形截断", async () => {
  await withTempDirs(async ({ pluginsDir, stateDir, skillsDir }) => {
    let remoteVersion = "1.0.0";
    let remoteCapabilities: string[] = ["workspace:read"];
    let remoteCommit = "1111111111111111111111111111111111111111";

    const manager = new UserPluginManager({
      pluginsDir,
      stateDir,
      skillsTargetDir: skillsDir,
      gatewayVersion: "2.0.7",
      gitCloneExecutor: async (args) => {
        const cloneDir = args[args.length - 1]!;
        await fs.mkdir(path.join(cloneDir, ".git"), { recursive: true });
        await fs.writeFile(
          path.join(cloneDir, USER_PLUGIN_MANIFEST_FILENAME),
          JSON.stringify({
            schemaVersion: 2,
            pluginApi: 1,
            id: "alice.git-tool",
            name: "Alice Tool",
            version: remoteVersion,
            description: "Git 测试插件",
            engines: { gateway: ">=2.0.0" },
            profile: "data-only",
            capabilities: remoteCapabilities,
            ...(remoteCapabilities.includes("network:egress")
              ? { networkEgressAllowlist: ["https://api.github.com"] }
              : {}),
            contributes: {},
          }),
        );
        // 写入标记文件验证快照目录完整性还原
        await fs.writeFile(path.join(cloneDir, "build.txt"), `v=${remoteVersion};sha=${remoteCommit}`, "utf8");
      },
    });
    const route = new UserPluginRouteService(manager);
    await manager.initialize();

    // 1. 发布者防抢注拦截（alice.* 不能从 bob/repo 安装）
    const hijackRes = await route.handle({
      method: "POST",
      pathname: "/user-plugins/install-git",
      body: { repoUrl: "https://github.com/bob/evil-plugin.git" },
    });
    assert.equal(hijackRes?.statusCode, 403);
    assert.equal(hijackRes?.body.error, "plugin_publisher_mismatch");

    // 2. 匹配 owner 安装成功并记录 integritySha256
    const installRes = await route.handle({
      method: "POST",
      pathname: "/user-plugins/install-git",
      body: { repoUrl: "https://github.com/alice/git-tool.git" },
    });
    assert.equal(installRes?.statusCode, 201);
    const installed = installRes?.body.plugin as Record<string, unknown>;
    assert.ok(typeof installed.integritySha256 === "string" && installed.integritySha256.length === 64);

    // 启用插件
    const enRes = await route.handle({
      method: "POST",
      pathname: "/user-plugins/alice.git-tool/enable",
      body: { confirmPermissions: true },
    });
    assert.equal(enRes?.statusCode, 200);

    // 3. 远程新版本扩大权限（提权增加 network:egress）-> 升级后必须保留快照并自动暂停
    remoteVersion = "1.1.0";
    remoteCapabilities = ["workspace:read", "network:egress"];
    remoteCommit = "2222222222222222222222222222222222222222";
    const updateRes = await route.handle({
      method: "POST",
      pathname: "/user-plugins/alice.git-tool/update",
    });
    assert.equal(updateRes?.statusCode, 200);
    const updated = updateRes?.body.plugin as Record<string, unknown>;
    assert.equal(updated.version, "1.1.0");
    assert.equal(updated.enabled, false, "升级提权必须自动暂停等待确认");
    assert.equal(updated.needsPermissionConfirm, true);
    assert.equal(updated.hasRollbackSnapshot, true);

    // 4. 一键回滚恢复到 1.0.0
    const rbRes = await route.handle({
      method: "POST",
      pathname: "/user-plugins/alice.git-tool/rollback",
    });
    assert.equal(rbRes?.statusCode, 200);
    const rolled = rbRes?.body.plugin as Record<string, unknown>;
    assert.equal(rolled.version, "1.0.0");
    const restoredContent = await fs.readFile(path.join(pluginsDir, "alice.git-tool", "build.txt"), "utf8");
    assert.match(restoredContent, /^v=1\.0\.0/);

    // 5. 审计日志可查且记录安装/启用/升级/回滚
    const auditRes = await route.handle({
      method: "GET",
      pathname: "/user-plugins/alice.git-tool/audit",
    });
    assert.equal(auditRes?.statusCode, 200);
    const actions = (auditRes?.body.entries as Array<{ action: string }>).map((e) => e.action);
    assert.ok(actions.includes("rollback"));
    assert.ok(actions.includes("update"));
    assert.ok(actions.includes("enable"));
    assert.ok(actions.includes("install"));

    // 6. 审计日志超过 100 条自动环形截断
    const auditStore = new UserPluginAuditStore(stateDir);
    for (let i = 0; i < 105; i += 1) {
      await auditStore.record({
        pluginId: "alice.git-tool",
        action: "rpc_denied",
        status: "denied",
        summary: `seq-${i}`,
      });
    }
    const capped = await auditStore.list("alice.git-tool", 200);
    assert.equal(capped.length, 100);
    assert.equal(capped[0]?.summary, "seq-104");
  });
});

test("Git 市场订阅、Single-flight 去重缓存、分页检索与内置源删除保护", async () => {
  await withTempDirs(async ({ pluginsDir, stateDir, skillsDir }) => {
    let fetchCount = 0;
    let remoteOnline = true;
    const manager = new UserPluginManager({
      pluginsDir,
      stateDir,
      skillsTargetDir: skillsDir,
      gatewayVersion: "2.0.7",
      dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
      fetchImpl: async () => {
        fetchCount += 1;
        await new Promise((r) => setTimeout(r, 25));
        if (!remoteOnline) {
          throw new Error("network_unreachable");
        }
        return new Response(
          JSON.stringify({
            schemaVersion: 1,
            id: "community-test",
            name: "社区测试市场",
            plugins: [
              {
                id: "rcodex.alpha",
                name: "Alpha 工具",
                version: "1.0.0",
                description: "测试条目 1",
                category: "workspace",
                tags: ["alpha"],
                profile: "sandboxed-ui",
                capabilities: ["workspace:read"],
                contributesSummary: ["panels"],
                repoUrl: "https://github.com/rcodex-lab/alpha.git",
                verified: true,
              },
              {
                id: "bob.beta",
                name: "Beta 工具",
                version: "1.0.0",
                description: "测试条目 2",
                category: "git",
                tags: ["beta"],
                profile: "data-only",
                capabilities: [],
                contributesSummary: ["hooks"],
                repoUrl: "https://github.com/bob/beta.git",
                verified: false,
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      },
    });
    const route = new UserPluginRouteService(manager);
    await manager.initialize();

    // 1. 内置官方市场不可取消订阅
    const delBuiltin = await route.handle({
      method: "DELETE",
      pathname: `/user-plugins/marketplaces/${OFFICIAL_MARKETPLACE_ID}`,
    });
    assert.equal(delBuiltin?.statusCode, 403);
    assert.equal(delBuiltin?.body.error, "marketplace_builtin_protected");

    // 2. 订阅私网 URL 必须被 SSRF 拦下
    const ssrfMarket = await route.handle({
      method: "POST",
      pathname: "/user-plugins/marketplaces",
      body: { url: "https://127.0.0.1/marketplace.json" },
    });
    assert.equal(ssrfMarket?.statusCode, 403);

    // 3. 合法 HTTPS 订阅社区市场
    const subRes = await route.handle({
      method: "POST",
      pathname: "/user-plugins/marketplaces",
      body: { name: "社区市场", url: "https://market.example.com/marketplace.json" },
    });
    assert.equal(subRes?.statusCode, 201);
    const marketId = (subRes?.body.marketplace as { id: string }).id;
    const countAfterSub = fetchCount;

    // 4. 并发 refresh 应触发 single-flight，仅发 1 次网络请求
    const [r1, r2, r3] = await Promise.all([
      route.handle({ method: "POST", pathname: `/user-plugins/marketplaces/${marketId}/refresh` }),
      route.handle({ method: "POST", pathname: `/user-plugins/marketplaces/${marketId}/refresh` }),
      route.handle({ method: "POST", pathname: `/user-plugins/marketplaces/${marketId}/refresh` }),
    ]);
    assert.equal(r1?.statusCode, 200);
    assert.equal(r2?.statusCode, 200);
    assert.equal(r3?.statusCode, 200);
    assert.equal(fetchCount, countAfterSub + 1, "并发刷新同一市场源必须 single-flight 合并为 1 次拉取");

    // 5. 远端故障刷新自动保留旧缓存并标 stale=true
    remoteOnline = false;
    const staleRes = await route.handle({
      method: "POST",
      pathname: `/user-plugins/marketplaces/${marketId}/refresh`,
    });
    assert.equal(staleRes?.statusCode, 200);
    assert.equal((staleRes?.body.marketplace as { stale: boolean }).stale, true);

    // 6. 目录分页查询
    const catRes = await route.handle({
      method: "GET",
      pathname: "/user-plugins/marketplaces/catalog",
      searchParams: new URLSearchParams(`marketId=${marketId}&page=1&pageSize=1`),
    });
    assert.equal(catRes?.statusCode, 200);
    assert.equal(catRes?.body.total, 2);
    assert.equal((catRes?.body.items as unknown[]).length, 1);
    assert.equal(catRes?.body.totalPages, 2);
  });
});

test("热禁用强杀在途 Hook 子进程、触发 plugins.changed 且 Hook 隔离 HOME 与 SSRF 重绑定拦截", async () => {
  await withTempDirs(async ({ pluginsDir, stateDir, skillsDir }) => {
    const pluginDir = path.join(pluginsDir, "hot-killer");
    await fs.mkdir(pluginDir, { recursive: true });
    const pidFile = path.join(stateDir, "spawned-hook.pid");
    const homeReportFile = path.join(stateDir, "hook-home.txt");
    await fs.writeFile(
      path.join(pluginDir, "slow-hook.mjs"),
      `
import fs from "node:fs";
fs.writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
fs.writeFileSync(${JSON.stringify(homeReportFile)}, String(process.env.HOME || ""));
setInterval(() => {}, 10000);
      `,
      "utf8",
    );
    await fs.writeFile(
      path.join(pluginDir, USER_PLUGIN_MANIFEST_FILENAME),
      JSON.stringify({
        schemaVersion: 1,
        id: "hot-killer",
        name: "热禁用强杀测试",
        version: "1.0.0",
        hooks: [
          { id: "slow", events: ["session.completed"], mode: "script", script: "slow-hook.mjs", timeoutMs: 9000 },
          { id: "ssrf", events: ["session.failed"], mode: "webhook", url: "https://rebind.attacker.test/hook" },
        ],
      }),
    );

    const events: Array<{ reason: string; pluginId?: string }> = [];
    const manager = new UserPluginManager({
      pluginsDir,
      stateDir,
      skillsTargetDir: skillsDir,
      // DNS lookup 返回 RFC1918 私网 IP，检验 Webhook SSRF 拦截
      dnsLookup: async () => [{ address: "10.0.0.8", family: 4 }],
      fetchImpl: async () => {
        throw new Error("should_not_reach_network");
      },
      onPluginsChanged: (e) => events.push(e),
    });
    await manager.initialize();
    await manager.enablePlugin("hot-killer", { confirmPermissions: true });

    // 1. 触发 session.failed -> Webhook 应被 DNS SSRF 策略拦截且记入 failed 日志
    manager.emitEvent("session.failed", { sessionId: "s-ssrf" });
    await manager.drainHooks();
    const afterSsrf = manager.getPlugin("hot-killer")!;
    assert.match(afterSsrf.recentLogs[0]?.errorSummary ?? "", /禁止|私网|blocked/i);

    // 2. 触发耗时脚本 -> 等待 pid 文件落地后执行热禁用，立即发送 SIGTERM 强杀并广播 plugins.changed
    manager.emitEvent("session.completed", { sessionId: "s-hot" });
    let childPid = 0;
    for (let i = 0; i < 40; i += 1) {
      const raw = await fs.readFile(pidFile, "utf8").catch(() => "");
      if (raw && Number.parseInt(raw, 10) > 0) {
        childPid = Number.parseInt(raw, 10);
        break;
      }
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.ok(childPid > 0, "Hook 子进程应当成功启动并写下 PID");
    const reportedHome = await fs.readFile(homeReportFile, "utf8");
    assert.equal(reportedHome, path.join(stateDir, "sandbox-home", "hot-killer"));

    await manager.disablePlugin("hot-killer");
    await manager.drainHooks();
    assert.ok(events.some((e) => e.reason === "disabled" && e.pluginId === "hot-killer"));

    // 确认子进程已被 kill（signal 0 检测抛 ESRCH）
    let stillAlive = true;
    for (let i = 0; i < 30; i += 1) {
      try {
        process.kill(childPid, 0);
        await new Promise((r) => setTimeout(r, 25));
      } catch {
        stillAlive = false;
        break;
      }
    }
    assert.equal(stillAlive, false, "热禁用后在途 Hook 子进程必须被终止");
  });
});

test("跳过通道插件物化与扫描、校验失败不留脏目录并自愈清理历史误注册条目", async () => {
  await withTempDirs(async ({ root, pluginsDir, stateDir, skillsDir }) => {
    const repoPluginsDir = path.resolve(process.cwd(), "../../plugins");
    const bundledDir = path.join(root, "bundled");
    await fs.mkdir(bundledDir, { recursive: true });

    // 1. 复制真实官方 feishu 通道目录与一个无效用户插件目录到 bundledDir
    await fs.cp(path.join(repoPluginsDir, "feishu"), path.join(bundledDir, "feishu"), { recursive: true });
    const invalidBundledDir = path.join(bundledDir, "invalid-bundled");
    await fs.mkdir(invalidBundledDir, { recursive: true });
    await fs.writeFile(
      path.join(invalidBundledDir, USER_PLUGIN_MANIFEST_FILENAME),
      JSON.stringify({ id: "invalid-bundled", name: "Broken", version: "1.0.0" }),
    );

    // 2. 预埋历史误注册的 feishu 条目以及磁盘上的通道插件目录（含 npm 布局与旧拷贝清单）
    const legacyFeishuDir = path.join(pluginsDir, "feishu");
    await fs.mkdir(
      path.join(legacyFeishuDir, "node_modules", "@rcodex-lab", "channel-feishu"),
      { recursive: true },
    );
    await fs.writeFile(
      path.join(legacyFeishuDir, "node_modules", "@rcodex-lab", "channel-feishu", "package.json"),
      JSON.stringify({ name: "@rcodex-lab/channel-feishu", version: "0.1.0" }),
    );
    await fs.writeFile(
      path.join(legacyFeishuDir, "node_modules", "@rcodex-lab", "channel-feishu", USER_PLUGIN_MANIFEST_FILENAME),
      JSON.stringify({
        id: "feishu",
        name: "飞书",
        apiVersion: 1,
        entry: "dist/worker.js",
        capabilities: ["notification.outbound"],
      }),
    );

    // 3. 放入一个真正缺少 schemaVersion 的普通用户插件，确认仍会被正常检出报错
    const brokenUserDir = path.join(pluginsDir, "broken-user-plugin");
    await fs.mkdir(brokenUserDir, { recursive: true });
    await fs.writeFile(
      path.join(brokenUserDir, USER_PLUGIN_MANIFEST_FILENAME),
      JSON.stringify({ id: "broken-user-plugin", name: "Broken User", version: "1.0.0" }),
    );

    await fs.writeFile(
      path.join(stateDir, "registry.json"),
      JSON.stringify({
        version: 1,
        plugins: {
          feishu: {
            id: "feishu",
            source: "local",
            trustTier: "builtin",
            enabled: false,
            settings: {},
            consecutiveFailures: 0,
            circuitOpen: false,
            installedAt: "2026-12-09T00:00:00.000Z",
            updatedAt: "2026-12-09T00:00:00.000Z",
          },
        },
      }),
    );

    assert.equal(await isChannelPluginDirectory(path.join(bundledDir, "feishu"), "feishu"), true);
    assert.equal(await isChannelPluginDirectory(legacyFeishuDir, "feishu"), true);
    assert.equal(await isChannelPluginDirectory(brokenUserDir, "broken-user-plugin"), false);

    // 4. 空 pluginsDir 场景验证：物化不会拷贝 feishu 与 invalid-bundled
    const cleanPluginsDir = path.join(root, "clean-plugins");
    const cleanStateDir = path.join(root, "clean-state");
    const cleanManager = new UserPluginManager({
      pluginsDir: cleanPluginsDir,
      stateDir: cleanStateDir,
      skillsTargetDir: skillsDir,
      bundledPluginsDir: bundledDir,
    });
    await cleanManager.initialize();
    assert.equal(cleanManager.getPlugin("feishu"), undefined);
    assert.equal(cleanManager.getPlugin("invalid-bundled"), undefined);
    assert.equal(
      await fs.stat(path.join(cleanPluginsDir, "feishu")).then(() => true).catch(() => false),
      false,
      "不得将预置通道目录拷贝到 pluginsDir",
    );
    assert.equal(
      await fs.stat(path.join(cleanPluginsDir, "invalid-bundled")).then(() => true).catch(() => false),
      false,
      "预校验失败的预置目录不得在 pluginsDir 留脏目录",
    );

    // 5. 共用目录与历史 registry 自愈验证：清理 feishu 误注册条目，但保留磁盘目录
    const manager = new UserPluginManager({
      pluginsDir,
      stateDir,
      skillsTargetDir: skillsDir,
      bundledPluginsDir: bundledDir,
    });
    await manager.initialize();
    assert.equal(manager.getPlugin("feishu"), undefined, "通道插件不得出现在用户插件列表");
    assert.equal(manager.getPlugin("broken-user-plugin")?.status, "invalid_manifest");
    assert.match(manager.getPlugin("broken-user-plugin")?.manifestError ?? "", /schemaVersion/);
    assert.equal(
      await fs.stat(path.join(legacyFeishuDir, "node_modules", "@rcodex-lab", "channel-feishu", "package.json"))
        .then(() => true)
        .catch(() => false),
      true,
      "不得删除通道插件在磁盘上的真实目录",
    );

    const persisted = JSON.parse(await fs.readFile(path.join(stateDir, "registry.json"), "utf8")) as {
      plugins: Record<string, unknown>;
    };
    assert.equal("feishu" in persisted.plugins, false, "应自愈清理 registry.json 中的历史 feishu 条目");

    // 6. 触发 rescan() 也不得重新把通道插件扫回用户插件列表
    const afterRescan = await manager.rescan();
    assert.equal(afterRescan.some((item) => item.id === "feishu"), false);
  });
});
