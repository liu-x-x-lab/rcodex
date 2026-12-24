import assert from "node:assert/strict";
import { once } from "node:events";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { handlePlatformRoutes } from "./routes/platform-routes.js";
import { BotGroupStore } from "./botgroup/botgroup-store.js";
import { handleFilesystemRoutes } from "./routes/filesystem-routes.js";
import type { GatewayRouteDeps } from "./routes/gateway-route-context.js";
import { TaskBotStore } from "./taskbot-store.js";
import { MAX_WORKSPACE_UPLOAD_BYTES } from "./workspace-upload.js";

async function fixture(t: test.TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-upload-"));
  const data = path.join(root, "state");
  const repo = path.join(root, "workspace");
  const outside = path.join(root, "other");
  await fs.mkdir(path.join(repo, "子目录"), { recursive: true });
  await fs.mkdir(outside);
  const bots = new TaskBotStore(data);
  const groups = new BotGroupStore(data);
  await bots.ensureRoot();
  await groups.ensureRoot();
  await bots.createBot({ id: "dev", name: "开发", provider: "codex", workspacePath: repo });
  await bots.createBot({ id: "solo", name: "助手", provider: "codex" });
  await groups.createGroup({ id: "team", name: "团队", workspacePath: repo, members: [{ botId: "dev", role: "lead" }] });
  await groups.createGroup({ id: "free", name: "咨询", members: [{ botId: "dev", role: "lead" }] });
  const tree = path.join(groups.worktreesDir, "team");
  await fs.mkdir(tree, { recursive: true });
  // 不提供任何会话、推理、发消息或聊天附件服务。
  const groupService = { store: groups, getActiveGroupWorktreePath: async () => tree as string | undefined };
  const deps = {
    config: { allowLocalAppOpen: false },
    taskBotService: { store: bots }, botGroupService: groupService,
    allowedFilesystemRoots: [repo, bots.rootDir, groups.rootDir],
  } as unknown as GatewayRouteDeps;
  const server = http.createServer(async (req, res) => {
    const url = req.url!;
    const requestUrl = new URL(url, "http://localhost");
    const { pathname } = requestUrl;
    const method = req.method!;
    const authorized = req.headers.authorization === "test";
    const ctx = { req, res, pathname, method, requestUrl, url, authorizedAsUser: authorized, authorizedAsBoard: !authorized };
    if (!pathname.startsWith("/filesystem/") && await handlePlatformRoutes(ctx, deps)) return;
    if (await handleFilesystemRoutes(ctx, deps)) return;
    res.writeHead(404).end();
  });
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3 });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  const base = "http://127.0.0.1:" + addr.port;
  const workspace = (dir = repo) => base + "/filesystem/workspace/upload?workspacePath=" + encodeURIComponent(dir);
  const bot = base + "/taskbots/dev/workspace-files/upload?scope=workspace";
  const group = base + "/botgroups/team/files/upload?scope=workspace";
  return { repo, tree, outside, groups, bots, groupService, base, workspace, bot, group };
}

async function post(url: string, name: string, data = Buffer.from([0, 255, 17]), auth = true) {
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(data)]), name);
  return fetch(url, { method: "POST", body: form, headers: auth ? { authorization: "test" } : {} });
}

test("直传：工作区、智能体、群活动工作树及交付目录均不触发会话", async t => {
  const { repo, tree, groups, workspace, bot, group, base } = await fixture(t);
  const data = Buffer.from([0, 1, 10, 13, 252, 253, 254, 255]);
  const res = await post(workspace() + "&path=子目录", "样本 α.bin", data);
  assert.equal(res.status, 201);
  assert.deepEqual(await res.json(), { ok: true, name: "样本 α.bin", relativePath: "子目录/样本 α.bin", size: data.length });
  assert.deepEqual(await fs.readFile(path.join(repo, "子目录/样本 α.bin")), data);
  assert.equal((await post(bot, "空文件.txt", Buffer.alloc(0))).status, 201);
  assert.equal((await fs.stat(path.join(repo, "空文件.txt"))).size, 0);
  assert.equal((await post(group, "work.bin", data)).status, 201);
  assert.deepEqual(await fs.readFile(path.join(tree, "work.bin")), data);
  await assert.rejects(fs.stat(path.join(repo, "work.bin")), { code: "ENOENT" });
  assert.equal((await post(base + "/api/botgroups/team/files/upload?scope=deliverables", "out.bin", data)).status, 201);
  assert.deepEqual(await fs.readFile(path.join(groups.workspaceDir("team"), "out.bin")), data);
  assert.equal((await post(base + "/botgroups/free/files/upload", "report.bin", data)).status, 201);
  assert.deepEqual(await fs.readFile(path.join(groups.workspaceDir("free"), "report.bin")), data);
  assert.equal((await groups.queryMessages("team", { limit: 1 })).messages.length, 0);
});

test("直传：跨入口同名并发只发布一次，不覆盖已有文件", async t => {
  const { workspace, bot, repo } = await fixture(t);
  const bodies = [Buffer.alloc(120000, 1), Buffer.alloc(80000, 2)];
  const responses = await Promise.all([post(bot, "原件", bodies[0]), post(workspace(), "原件", bodies[1])]);
  assert.deepEqual(responses.map(r => r.status).sort(), [201, 409]);
  const winner = bodies[responses.findIndex(r => r.status === 201)];
  assert.equal((await post(bot, "原件")).status, 409);
  assert.deepEqual(await fs.readFile(path.join(repo, "原件")), winner);
  assert.deepEqual((await fs.readdir(repo)).sort(), ["原件", "子目录"]);
});

test("直传：用户鉴权、所属目录、保留路径及软链保护", async t => {
  const { repo, outside, workspace, bot, group, base, groups, bots, groupService } = await fixture(t);
  for (const url of [workspace(), bot, group]) {
    assert.equal((await post(url, "file", undefined, false)).status, 401);
    for (const dir of ["../other", "/tmp", "子目录/../", "..\\other", ".git"]) {
      assert.equal((await post(url + "&path=" + encodeURIComponent(dir), "file")).status, 403);
    }
  }
  for (const name of ["../outside", "sub/path", "C:\\file", ".env", "AGENTS.md", "secrets.json", "gateway.env", "bot.json"]) {
    assert.equal((await post(workspace(), name)).status, 403, name);
  }
  for (const url of [workspace(outside), workspace(bots.botDir("dev")), workspace(groups.groupDir("team")),
    bot.replace("scope=workspace", "scope=home"),
    base + "/taskbots/solo/workspace-files/upload", group.replace("scope=workspace", "scope=attachments")]) {
    assert.equal((await post(url, "file")).status, 403, url);
  }
  assert.equal((await post(base + "/taskbots/gone/workspace-files/upload", "file")).status, 404);
  assert.equal((await post(base + "/botgroups/gone/files/upload", "file")).status, 404);
  await fs.symlink(outside, path.join(repo, "alias"), "dir");
  assert.equal((await post(workspace() + "&path=alias", "file")).status, 403);
  assert.equal((await post(workspace(), "alias")).status, 403);
  assert.equal((await post(workspace(path.join(repo, "alias")), "file")).status, 403);
  groupService.getActiveGroupWorktreePath = async () => outside;
  assert.equal((await post(group, "file")).status, 403);
  groupService.getActiveGroupWorktreePath = async () => undefined;
  await fs.mkdir(path.join(repo, ".git"));
  assert.equal((await post(group, "file")).status, 403);
  assert.deepEqual(await fs.readdir(outside), []);
});

test("直传：单文件协议、空请求、精确上限和超限清理", async t => {
  const { repo, workspace } = await fixture(t);
  const url = workspace();
  const headers = { authorization: "test" };
  for (const kind of ["none", "extra", "multiple", "wrong"]) {
    const form = new FormData();
    if (kind !== "none") form.append(kind === "wrong" ? "other" : "file", new Blob(["a"]), "a.txt");
    if (kind === "extra") form.append("name", "a");
    if (kind === "multiple") form.append("file", new Blob(["b"]), "b.txt");
    assert.equal((await fetch(url, { method: "POST", headers, body: form })).status, 400, kind);
  }
  const broken = await fetch(url, {
    method: "POST", headers: { ...headers, "content-type": "multipart/form-data; boundary=sample" },
    body: '--sample\r\nContent-Disposition: form-data; name="file"; filename="broken.txt"\r\n\r\nnot-finished',
  });
  assert.equal(broken.status, 400);
  assert.equal((await post(url, "1.bin", Buffer.alloc(MAX_WORKSPACE_UPLOAD_BYTES + 1))).status, 413);
  assert.equal((await post(url, "2.bin", Buffer.alloc(MAX_WORKSPACE_UPLOAD_BYTES))).status, 201);
  assert.equal((await fs.stat(path.join(repo, "2.bin"))).size, MAX_WORKSPACE_UPLOAD_BYTES);
  assert.deepEqual((await fs.readdir(repo)).sort(), ["2.bin", "子目录"]);
});

async function waitFor(check: () => Promise<boolean>) {
  for (let i = 0; i < 150; i++) {
    if (await check()) return;
    await delay(10);
  }
  assert.fail("未在预期时间内完成临时文件操作");
}

function pending(url: string) {
  const req = http.request(url, {
    method: "POST",
    headers: { authorization: "test", "content-type": "multipart/form-data; boundary=sample" },
  });
  req.on("error", err => assert.equal((err as NodeJS.ErrnoException).code, "ECONNRESET"));
  req.write('--sample\r\nContent-Disposition: form-data; name="file"; filename="blob.bin"\r\n\r\n');
  req.write(Buffer.alloc(4096));
  return req;
}

test("直传：断开清理、限制并发、提交前复核群工作树", async t => {
  const { tree, repo, group, workspace, groupService } = await fixture(t);
  const requests = Array.from({ length: 4 }, () => pending(workspace()));
  await waitFor(async () => (await fs.readdir(repo)).length === 5);
  assert.equal((await post(group, "blocked")).status, 429);
  requests.forEach(req => req.destroy());
  await waitFor(async () => (await fs.readdir(repo)).length === 1);
  const req = pending(group);
  await waitFor(async () => (await fs.readdir(tree)).length === 1);
  groupService.getActiveGroupWorktreePath = async () => undefined;
  const result = once(req, "response");
  req.end("\r\n--sample--\r\n");
  const [res] = await result;
  res.resume();
  assert.equal(res.statusCode, 403);
  assert.deepEqual(await fs.readdir(tree), []);
  assert.deepEqual(await fs.readdir(repo), ["子目录"]);
});

test("直传：上传期间替换父目录不会跟随软链或留下半文件", async t => {
  if (process.platform !== "linux") return t.skip("Linux 文件描述符固定目录");
  const { repo, workspace, outside } = await fixture(t);
  const old = path.join(repo, "子目录");
  const moved = path.join(repo, "moved");
  const req = pending(workspace() + "&path=" + encodeURIComponent("子目录"));
  await waitFor(async () => (await fs.readdir(old)).length === 1);
  await fs.rename(old, moved);
  await fs.symlink(outside, old, "dir");
  const result = once(req, "response");
  req.end("\r\n--sample--\r\n");
  const [res] = await result;
  res.resume();
  assert.equal(res.statusCode, 403);
  assert.deepEqual(await fs.readdir(moved), []);
  assert.deepEqual(await fs.readdir(outside), []);
});

test("直传：空间不足时拒绝写入并释放并发名额", async t => {
  const { repo, workspace } = await fixture(t);
  const budget = t.mock.method(fs, "statfs", async () => ({ bavail: 0, bsize: 4096 }));
  for (let n = 0; n < 5; n++) assert.equal((await post(workspace(), "full")).status, 507);
  assert.deepEqual(await fs.readdir(repo), ["子目录"]);
  budget.mock.restore();
  assert.equal((await post(workspace(), "ok")).status, 201);
});

test("直传：接收中不对列表和下载公开暂存内容，发布后旧客户端可下载原始字节", async t => {
  const { repo, workspace, bot } = await fixture(t);
  const headers = { authorization: "test" };
  const req = pending(workspace());
  await waitFor(async () => (await fs.readdir(repo)).length === 2);
  const stage = (await fs.readdir(repo)).find(name => name.startsWith(".rcodex-upload-"))!;
  const listing = workspace().replace("/upload?", "/list?");
  const download = workspace().replace("/workspace/upload?", "/download?");
  for (const url of [listing, bot.replace("/upload?", "?")]) {
    const response = await fetch(url, { headers });
    assert.equal(response.status, 200);
    const json = await response.text();
    assert.match(json, /子目录/);
    assert.ok(!json.includes(stage));
  }
  assert.notEqual((await fetch(download + "&path=" + stage + "/payload", { headers })).status, 200);
  const uploaded = once(req, "response");
  req.end("\r\n--sample--\r\n");
  const [res] = await uploaded;
  res.resume();
  assert.equal(res.statusCode, 201);
  const response = await fetch(download + "&path=blob.bin", { headers });
  assert.equal(response.status, 200);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), Buffer.alloc(4096));
});
