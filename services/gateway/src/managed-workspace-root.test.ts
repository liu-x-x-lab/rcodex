import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AssistantSessionRuntime } from "./assistant-session-runtime.js";
import { BotGroupService } from "./botgroup/botgroup-service.js";
import { listBotGroupDirectory, readBotGroupTextFile } from "./botgroup/botgroup-files.js";
import { archiveReferencedFile } from "./botgroup/botgroup-referenced-file-transfers.js";
import { openVerifiedGroupFile } from "./botgroup/botgroup-referenced-files.js";
import { BotGroupStore } from "./botgroup/botgroup-store.js";
import { handleManagedWorkspaceRootRoute } from "./managed-workspace-root-route.js";
import {
  ManagedWorkspaceRootError,
  ManagedWorkspaceRootStore,
} from "./managed-workspace-root-store.js";
import { PROTECTED_PREFIXES } from "./routes/gateway-http-utils.js";
import { sessionFileETag } from "./session-file-access.js";
import {
  listTaskBotDirectory,
  readTaskBotTextFile,
  resolveTaskBotFileLink,
} from "./taskbot-files.js";
import { buildTaskBotHiddenInstructions } from "./taskbot-prompt.js";
import { TaskBotService } from "./taskbot-service.js";
import { TaskBotStore } from "./taskbot-store.js";
import { TaskBotValidationError } from "./taskbot-types.js";
import { isPathWithinAllowedRoots } from "./workspace-path.js";

async function withWorkspaceRootSandbox(
  fn: (ctx: {
    tmpRoot: string;
    dataDir: string;
    diskA: string;
    diskB: string;
    allowedFilesystemRoots: string[];
    storeFile: string;
  }) => Promise<void>,
): Promise<void> {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-managed-root-test-"));
  const dataDir = path.join(tmpRoot, "gateway-data");
  const diskA = path.join(tmpRoot, "disk-a", "rcodex");
  const diskB = path.join(tmpRoot, "disk-b", "rcodex");
  await fs.mkdir(dataDir, { recursive: true });
  const allowedFilesystemRoots = [dataDir];
  const storeFile = path.join(dataDir, "managed-workspace-root.json");
  try {
    await fn({ tmpRoot, dataDir, diskA, diskB, allowedFilesystemRoots, storeFile });
  } finally {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  }
}

test("PROTECTED_PREFIXES 覆盖 /console-api 且路由严格校验认证与路径边界", async () => {
  assert.ok(PROTECTED_PREFIXES.includes("/console-api"));
  await withWorkspaceRootSandbox(async ({ tmpRoot, dataDir, diskA, allowedFilesystemRoots, storeFile }) => {
    const store = new ManagedWorkspaceRootStore(storeFile, {
      defaultDataDir: dataDir,
      allowedFilesystemRoots,
    });
    await store.load();

    // 未认证返回 401
    const unauth = await handleManagedWorkspaceRootRoute(
      {
        method: "GET",
        pathname: "/console-api/system/managed-workspace-root",
        authorized: false,
        readBody: async () => ({}),
      },
      store,
    );
    assert.equal(unauth?.statusCode, 401);

    // 默认查询状态
    const defGet = await handleManagedWorkspaceRootRoute(
      {
        method: "GET",
        pathname: "/console-api/system/managed-workspace-root",
        authorized: true,
        readBody: async () => ({}),
      },
      store,
    );
    assert.equal(defGet?.statusCode, 200);
    assert.equal(defGet?.body.isDefault, true);
    assert.equal(defGet?.body.managedWorkspaceRoot, null);
    assert.equal(defGet?.body.effectiveRoot, path.resolve(dataDir));
    assert.equal(defGet?.body.writable, true);
    assert.ok((defGet?.body.disk as { freeBytes: number } | undefined)?.freeBytes! > 0);

    // 拦截非法路径、系统敏感根目录、纯盘符、套娃 dataDir、软链逃逸与普通文件
    const badInputs: Array<[unknown, string]> = [
      ["relative/path", "managed_root_invalid_path"],
      ["\\\\bare-unc-host", "managed_root_invalid_path"],
      ["/", "managed_root_forbidden_system_dir"],
      ["/etc", "managed_root_forbidden_system_dir"],
      ["/usr/local/data", "managed_root_forbidden_system_dir"],
      ["/var/rcodex", "managed_root_forbidden_system_dir"],
      ["C:\\", "managed_root_forbidden_system_dir"],
      ["D:\\", "managed_root_forbidden_system_dir"],
      ["C:\\Windows\\Temp", "managed_root_forbidden_system_dir"],
      ["C:\\Program Files\\rCodex", "managed_root_forbidden_system_dir"],
      [dataDir, "managed_root_inside_data_dir"],
      [path.join(dataDir, "nested", "dir"), "managed_root_inside_data_dir"],
    ];
    for (const [candidate, expectedCode] of badInputs) {
      const res = await handleManagedWorkspaceRootRoute(
        {
          method: "PUT",
          pathname: "/console-api/system/managed-workspace-root",
          authorized: true,
          readBody: async () => ({ managedWorkspaceRoot: candidate }),
        },
        store,
      );
      assert.equal(res?.statusCode, 400, `期望拒绝输入 ${String(candidate)}`);
      assert.equal(res?.body.error, expectedCode);
    }

    // 软链接回指 dataDir 也必须被拦截
    const linkToData = path.join(tmpRoot, "symlink-to-data");
    await fs.symlink(dataDir, linkToData, "dir");
    const symRes = await handleManagedWorkspaceRootRoute(
      {
        method: "PUT",
        pathname: "/console-api/system/managed-workspace-root",
        authorized: true,
        readBody: async () => ({ managedWorkspaceRoot: path.join(linkToData, "sub") }),
      },
      store,
    );
    assert.equal(symRes?.statusCode, 400);
    assert.equal(symRes?.body.error, "managed_root_inside_data_dir");

    // 指向普通文件返回 managed_root_not_directory
    const regularFile = path.join(tmpRoot, "plain-file.txt");
    await fs.writeFile(regularFile, "x", "utf8");
    const fileRes = await handleManagedWorkspaceRootRoute(
      {
        method: "PUT",
        pathname: "/console-api/system/managed-workspace-root",
        authorized: true,
        readBody: async () => ({ managedWorkspaceRoot: regularFile }),
      },
      store,
    );
    assert.equal(fileRes?.statusCode, 400);
    assert.equal(fileRes?.body.error, "managed_root_not_directory");

    // 写入探针失败返回 managed_root_not_writable
    const readOnlyStore = new ManagedWorkspaceRootStore(storeFile, {
      defaultDataDir: dataDir,
      allowedFilesystemRoots: [...allowedFilesystemRoots],
      probeWrite: async () => {
        throw new Error("EACCES: permission denied");
      },
    });
    await readOnlyStore.load();
    await assert.rejects(
      () => readOnlyStore.update({ managedWorkspaceRoot: path.join(tmpRoot, "ro-dir") }),
      (err: unknown) => err instanceof ManagedWorkspaceRootError && err.code === "managed_root_not_writable",
    );

    // 正常设置：自动创建目录、真实探针、0o600 落盘并热注入共享 allowedFilesystemRoots
    assert.equal(isPathWithinAllowedRoots(diskA, allowedFilesystemRoots), false);
    const saveRes = await handleManagedWorkspaceRootRoute(
      {
        method: "PUT",
        pathname: "/console-api/system/managed-workspace-root",
        authorized: true,
        readBody: async () => ({ managedWorkspaceRoot: diskA }),
      },
      store,
    );
    assert.equal(saveRes?.statusCode, 200);
    assert.equal(saveRes?.body.isDefault, false);
    assert.equal(saveRes?.body.addedToAllowedRoots, true);
    const canonicalDiskA = await fs.realpath(diskA);
    assert.equal(saveRes?.body.managedWorkspaceRoot, canonicalDiskA);
    assert.equal(isPathWithinAllowedRoots(canonicalDiskA, allowedFilesystemRoots), true);
    const fileStat = await fs.stat(storeFile);
    assert.equal(fileStat.mode & 0o777, 0o600);

    // 清空恢复默认：保留 historicalRoots 并在重启重加载后仍放行历史盘
    const resetRes = await handleManagedWorkspaceRootRoute(
      {
        method: "PUT",
        pathname: "/console-api/system/managed-workspace-root",
        authorized: true,
        readBody: async () => ({ managedWorkspaceRoot: null }),
      },
      store,
    );
    assert.equal(resetRes?.statusCode, 200);
    assert.equal(resetRes?.body.isDefault, true);
    assert.equal(resetRes?.body.managedWorkspaceRoot, null);
    assert.deepEqual(resetRes?.body.historicalRoots, [canonicalDiskA]);

    const coldRoots = [dataDir];
    const reloaded = new ManagedWorkspaceRootStore(storeFile, {
      defaultDataDir: dataDir,
      allowedFilesystemRoots: coldRoots,
    });
    await reloaded.load();
    assert.equal(reloaded.getActiveRoot(), undefined);
    assert.equal(isPathWithinAllowedRoots(canonicalDiskA, coldRoots), true);
  });
});

test("协作群：新建群快照固化托管根目录、二次换盘/老群零失联、归档与删群联动清理", async () => {
  await withWorkspaceRootSandbox(async ({ tmpRoot, dataDir, diskA, diskB, allowedFilesystemRoots, storeFile }) => {
    const rootStore = new ManagedWorkspaceRootStore(storeFile, {
      defaultDataDir: dataDir,
      allowedFilesystemRoots,
    });
    await rootStore.load();

    const taskBotStore = new TaskBotStore(dataDir, {
      getManagedWorkspaceRoot: () => rootStore.getActiveRoot(),
    });
    const groupStore = new BotGroupStore(dataDir, {
      getManagedWorkspaceRoot: () => rootStore.getActiveRoot(),
    });
    await taskBotStore.ensureRoot();
    await groupStore.ensureRoot();
    await taskBotStore.createBot({ id: "lead-bot", name: "负责人" });
    const members = [{ botId: "lead-bot", handle: "lead", role: "lead" as const }];

    // 1. 切换前建立老群 g-old -> 落默认 dataDir
    const oldGroup = await groupStore.createGroup({ id: "g-old", name: "老协作群", members });
    assert.equal(oldGroup.managedDataRoot, undefined);
    await fs.mkdir(groupStore.workspaceDir("g-old"), { recursive: true });
    await fs.writeFile(path.join(groupStore.workspaceDir("g-old"), "legacy.md"), "legacy-content", "utf8");

    // 2. 热切换到 diskA -> 新建群 g-disk-a 固化 diskA
    await rootStore.update({ managedWorkspaceRoot: diskA });
    const canonicalDiskA = rootStore.getActiveRoot()!;
    const groupA = await groupStore.createGroup({ id: "g-disk-a", name: "A盘群", members });
    assert.equal(groupA.managedDataRoot, canonicalDiskA);
    assert.equal(
      groupStore.workspaceDir("g-disk-a"),
      path.join(canonicalDiskA, "botgroups", "g-disk-a", "workspace"),
    );
    assert.equal(
      groupStore.attachmentsDir("g-disk-a"),
      path.join(canonicalDiskA, "botgroups", "g-disk-a", "attachments"),
    );
    assert.equal(
      groupStore.worktreesDirForGroup("g-disk-a"),
      path.join(canonicalDiskA, "botgroups", "_worktrees"),
    );
    assert.equal(
      groupStore.worktreesDirForGroup("g-old"),
      path.join(dataDir, "botgroups", "_worktrees"),
    );
    await fs.mkdir(groupStore.workspaceDir("g-disk-a"), { recursive: true });
    await fs.writeFile(path.join(groupStore.workspaceDir("g-disk-a"), "note-a.md"), "from-disk-a", "utf8");

    // 3. 再次切换到 diskB 并模拟冷重启重新加载 BotGroupStore -> g-old 与 g-disk-a 均不失联，新群 g-disk-b 落 diskB
    await rootStore.update({ managedWorkspaceRoot: diskB });
    const canonicalDiskB = rootStore.getActiveRoot()!;
    const coldGroupStore = new BotGroupStore(dataDir, {
      getManagedWorkspaceRoot: () => rootStore.getActiveRoot(),
    });
    const fakeService = { store: coldGroupStore, getActiveGroupWorktreePath: async () => undefined } as unknown as BotGroupService;

    const oldGroupList = await listBotGroupDirectory({
      service: fakeService,
      groupId: "g-old",
      scope: "workspace",
      relativePath: "",
      allowedFilesystemRoots,
    });
    assert.ok(oldGroupList.entries.some((e) => e.name === "legacy.md"));

    const groupAText = await readBotGroupTextFile({
      service: fakeService,
      groupId: "g-disk-a",
      scope: "deliverables",
      relativePath: "note-a.md",
      allowedFilesystemRoots,
    });
    assert.equal(groupAText.content, "from-disk-a");

    // 引用文件归档同步落盘到 diskA/botgroups/g-disk-a/workspace
    const extSrcDir = path.join(tmpRoot, "external-ref");
    await fs.mkdir(extSrcDir, { recursive: true });
    const extFile = path.join(extSrcDir, "spec.txt");
    await fs.writeFile(extFile, "external-ref-data", "utf8");
    allowedFilesystemRoots.push(extSrcDir);
    const stat = await fs.stat(extFile);
    const opened = await openVerifiedGroupFile(extFile, sessionFileETag(stat));
    try {
      const archived = await archiveReferencedFile({
        store: coldGroupStore,
        groupId: "g-disk-a",
        file: opened,
        targetName: "archived-spec.txt",
      });
      assert.equal(archived.relativePath, "archived-spec.txt");
      const archivedBytes = await fs.readFile(
        path.join(canonicalDiskA, "botgroups", "g-disk-a", "workspace", "archived-spec.txt"),
        "utf8",
      );
      assert.equal(archivedBytes, "external-ref-data");
    } finally {
      await opened.handle.close();
    }

    const groupB = await coldGroupStore.createGroup({ id: "g-disk-b", name: "B盘群", members });
    assert.equal(groupB.managedDataRoot, canonicalDiskB);
    assert.equal(
      coldGroupStore.workspaceDir("g-disk-b"),
      path.join(canonicalDiskB, "botgroups", "g-disk-b", "workspace"),
    );

    // 4. 删除托管群同步清理其 managedDataRoot 目录
    const deleted = await coldGroupStore.deleteGroup("g-disk-a");
    assert.equal(deleted, true);
    await assert.rejects(() => fs.stat(path.join(canonicalDiskA, "botgroups", "g-disk-a")));
  });
});

test("智能体：新建智能体持久化 managedDataRoot、交付/附件/worktree 路由、防泄密黑名单与删号清理", async () => {
  await withWorkspaceRootSandbox(async ({ dataDir, diskA, diskB, allowedFilesystemRoots, storeFile }) => {
    const rootStore = new ManagedWorkspaceRootStore(storeFile, {
      defaultDataDir: dataDir,
      allowedFilesystemRoots,
    });
    await rootStore.load();

    const taskBotStore = new TaskBotStore(dataDir, {
      getManagedWorkspaceRoot: () => rootStore.getActiveRoot(),
    });
    await taskBotStore.ensureRoot();

    // 1. 默认态创建未绑定智能体
    await taskBotStore.createBot({ id: "bot-old", name: "老助手" });
    assert.equal(
      taskBotStore.outputsDir("bot-old"),
      path.join(dataDir, "managed-workspaces", "taskbots", "bot-old", "outputs"),
    );

    // 2. 切换 diskA 创建 bot-a
    await rootStore.update({ managedWorkspaceRoot: diskA });
    const canonicalDiskA = rootStore.getActiveRoot()!;
    const { bot: createdBotA } = await taskBotStore.createBot({ id: "bot-a", name: "A盘助手" });
    assert.equal(createdBotA.managedDataRoot, canonicalDiskA);
    const botAOutputs = taskBotStore.outputsDir("bot-a");
    assert.equal(botAOutputs, path.join(canonicalDiskA, "taskbots", "bot-a", "outputs"));
    assert.equal(
      taskBotStore.chatAttachmentsDir("bot-a"),
      path.join(canonicalDiskA, "taskbots", "bot-a", "attachments"),
    );
    assert.equal(
      taskBotStore.worktreesDirForBot("bot-a"),
      path.join(canonicalDiskA, "taskbots", "_worktrees"),
    );

    // 验证 prompt 注入新 outputsDir
    const botAConfig = await taskBotStore.requireBot("bot-a");
    const coreFiles = await taskBotStore.readCoreFiles("bot-a");
    const hiddenPrompt = buildTaskBotHiddenInstructions({
      bot: botAConfig,
      botHomeDir: taskBotStore.botDir("bot-a"),
      outputsDir: botAOutputs,
      coreFiles,
      knowledgeFiles: [],
      stage: "direct",
      taskId: "t-1",
    });
    assert.ok(hiddenPrompt.includes(`默认交付目录: ${botAOutputs}${path.sep}`));

    // 在 botAOutputs 写入报告产物
    await fs.mkdir(botAOutputs, { recursive: true });
    const reportPath = path.join(botAOutputs, "summary.md");
    await fs.writeFile(reportPath, "# Report\nOK", "utf8");

    // 3. 二次切换 diskB 且冷加载 TaskBotStore -> bot-a 仍可读 outputs/summary.md，secrets.json 仍被禁止
    await rootStore.update({ managedWorkspaceRoot: diskB });
    const coldBotStore = new TaskBotStore(dataDir, {
      getManagedWorkspaceRoot: () => rootStore.getActiveRoot(),
    });
    const fakeBotService = { store: coldBotStore } as unknown as TaskBotService;

    const homeListing = await listTaskBotDirectory({
      service: fakeBotService,
      botId: "bot-a",
      scope: "home",
      relativePath: "",
      allowedFilesystemRoots,
    });
    assert.ok(homeListing.entries.some((e) => e.name === "outputs" && e.type === "directory"));

    const outputsListing = await listTaskBotDirectory({
      service: fakeBotService,
      botId: "bot-a",
      scope: "home",
      relativePath: "outputs",
      allowedFilesystemRoots,
    });
    assert.ok(outputsListing.entries.some((e) => e.name === "summary.md" && e.path === "outputs/summary.md"));

    const readText = await readTaskBotTextFile({
      service: fakeBotService,
      botId: "bot-a",
      scope: "home",
      relativePath: "outputs/summary.md",
      allowedFilesystemRoots,
    });
    assert.equal(readText.content, "# Report\nOK");

    const linkResolved = await resolveTaskBotFileLink({
      service: fakeBotService,
      botId: "bot-a",
      href: `file://${reportPath}`,
      allowedFilesystemRoots,
    });
    assert.equal(linkResolved.relativePath, "outputs/summary.md");

    await assert.rejects(
      () =>
        readTaskBotTextFile({
          service: fakeBotService,
          botId: "bot-a",
          scope: "home",
          relativePath: "secrets.json",
          allowedFilesystemRoots,
        }),
      (err: unknown) => err instanceof TaskBotValidationError && err.code === "taskbot_file_forbidden",
    );

    // 4. 删除智能体时一并清理托管目录
    await coldBotStore.deleteBot("bot-a");
    await assert.rejects(() => fs.stat(path.join(canonicalDiskA, "taskbots", "bot-a")));
  });
});

test("通用对话：新建落活动根、二次换盘不失联、老会话无字段回退默认目录", async () => {
  await withWorkspaceRootSandbox(async ({ dataDir, diskA, diskB, allowedFilesystemRoots, storeFile }) => {
    const rootStore = new ManagedWorkspaceRootStore(storeFile, {
      defaultDataDir: dataDir,
      allowedFilesystemRoots,
    });
    await rootStore.load();

    const defaultAssistantRoot = path.join(dataDir, "assistant-sessions");
    const persistedBySession = new Map<string, string | undefined>();
    const createRuntime = () =>
      new AssistantSessionRuntime(defaultAssistantRoot, {
        getActiveRootPath: () => {
          const active = rootStore.getActiveRoot();
          return active ? path.join(active, "assistant-sessions") : defaultAssistantRoot;
        },
        getAllowedRootPaths: () => [
          defaultAssistantRoot,
          ...rootStore.getKnownRoots().map((r) => path.join(r, "assistant-sessions")),
        ],
        getPersistedWorkspacePath: (id) => persistedBySession.get(id),
      });

    // 1. 老会话创建在默认根且无持久化字段
    const runtime1 = createRuntime();
    const oldSessionDir = await runtime1.ensureWorkspace("sess-old");
    assert.equal(oldSessionDir, path.join(defaultAssistantRoot, "sess-old"));

    // 2. 切换到 diskA，新会话 sess-a 落盘到 diskA/assistant-sessions/sess-a
    await rootStore.update({ managedWorkspaceRoot: diskA });
    const canonicalDiskA = rootStore.getActiveRoot()!;
    const sessADir = await runtime1.ensureWorkspace("sess-a");
    persistedBySession.set("sess-a", sessADir);
    assert.equal(sessADir, path.join(canonicalDiskA, "assistant-sessions", "sess-a"));
    const attDirA = await runtime1.ensureAttachmentDirectory("sess-a", {
      existingSession: true,
      persistedWorkspacePath: sessADir,
    });
    const attFileA = path.join(attDirA, "photo.png");
    await fs.writeFile(attFileA, "png-bytes", "utf8");

    // 3. 再次切换到 diskB 并新建全新 AssistantSessionRuntime（模拟重启）：
    //    - sess-old 仍走默认根
    //    - sess-a 通过持久化路径+白名单仍定位到 diskA，附件安全可读
    //    - sess-b 新建在 diskB
    await rootStore.update({ managedWorkspaceRoot: diskB });
    const canonicalDiskB = rootStore.getActiveRoot()!;
    const runtime2 = createRuntime();

    assert.equal(
      runtime2.workspacePath("sess-old"),
      path.join(defaultAssistantRoot, "sess-old"),
    );
    assert.equal(
      await runtime2.ensureWorkspace("sess-old", { existingSession: true }),
      path.join(defaultAssistantRoot, "sess-old"),
    );
    assert.equal(
      runtime2.workspacePath("sess-a", sessADir),
      sessADir,
    );
    assert.equal(
      runtime2.resolveAttachmentPath("sess-a", "photo.png", sessADir),
      attFileA,
    );

    const sessBDir = await runtime2.ensureWorkspace("sess-b");
    persistedBySession.set("sess-b", sessBDir);
    assert.equal(sessBDir, path.join(canonicalDiskB, "assistant-sessions", "sess-b"));

    // 即使重启后 persistedBySession 已清空（模拟 DELETE 先删 store 记录再清目录），removeWorkspace 仍能清理 diskA 上的 sess-a
    persistedBySession.delete("sess-a");
    await runtime2.removeWorkspace("sess-a");
    await assert.rejects(() => fs.stat(sessADir));
  });
});

test("托管根目录被删除后重启仍正常 load，snapshot().writable === false 且不误注入白名单", async () => {
  await withWorkspaceRootSandbox(async ({ dataDir, diskA, allowedFilesystemRoots, storeFile }) => {
    const initialStore = new ManagedWorkspaceRootStore(storeFile, {
      defaultDataDir: dataDir,
      allowedFilesystemRoots,
    });
    await initialStore.load();
    await initialStore.update({ managedWorkspaceRoot: diskA });
    const canonicalDiskA = initialStore.getActiveRoot()!;

    // 模拟外部删除或卸载托管根目录。
    await fs.rm(canonicalDiskA, { recursive: true, force: true });

    const coldRoots = [dataDir];
    const restarted = new ManagedWorkspaceRootStore(storeFile, {
      defaultDataDir: dataDir,
      allowedFilesystemRoots: coldRoots,
    });
    await restarted.load();
    const snap = await restarted.snapshot();
    assert.equal(snap.isDefault, false);
    assert.equal(snap.managedWorkspaceRoot, canonicalDiskA);
    assert.equal(snap.effectiveRoot, canonicalDiskA);
    assert.equal(snap.writable, false);
    assert.deepEqual(snap.historicalRoots, [canonicalDiskA]);
    assert.equal(isPathWithinAllowedRoots(canonicalDiskA, coldRoots), false);
  });
});
