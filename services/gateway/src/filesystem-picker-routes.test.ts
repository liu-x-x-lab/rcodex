import assert from "node:assert/strict";
import fs from "node:fs/promises";
import type http from "node:http";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import { handleFilesystemRoutes } from "./routes/filesystem-routes.js";
import type { GatewayRouteDeps } from "./routes/gateway-route-context.js";
import { WorkspaceGitBrowserService } from "./workspace-git-browser.js";
import { WorkspaceGitHistoryService } from "./workspace-git-history.js";
import { WorkspaceGitStatusService } from "./workspace-git-status.js";

async function fixture(t: test.TestContext) {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-picker-routes-")));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const inside = path.join(base, "inside");
  const outside = path.join(base, "outside");
  for (const directory of [inside, outside]) {
    await fs.mkdir(path.join(directory, "folder"), { recursive: true });
    await fs.writeFile(path.join(directory, "notes.txt"), "notes");
  }
  const roots = [inside];
  const deps = {
    config: { allowLocalAppOpen: false },
    allowedFilesystemRoots: roots,
    workspaceGitBrowserService: new WorkspaceGitBrowserService(roots),
    workspaceGitHistoryService: new WorkspaceGitHistoryService(roots),
    workspaceGitStatusService: new WorkspaceGitStatusService(roots),
  } as GatewayRouteDeps;
  async function request(pathname: string, params: Record<string, string>,
    authorizedAsUser = true, postBody?: Record<string, string>) {
    const requestUrl = new URL(pathname, "http://localhost");
    requestUrl.search = new URLSearchParams(params).toString();
    const req = Object.assign(Readable.from(postBody ? [JSON.stringify(postBody)] : []), {
      headers: { host: "localhost" },
    }) as unknown as http.IncomingMessage;
    let status = 0;
    let json = "";
    const res = {
      writeHead: (value: number) => { status = value; },
      end: (value: Buffer) => { json = value.toString(); },
    } as unknown as http.ServerResponse;
    assert.ok(await handleFilesystemRoutes({
      req, res, pathname, url: pathname + requestUrl.search, requestUrl,
      method: postBody ? "POST" : "GET", authorizedAsUser, authorizedAsBoard: !authorizedAsUser,
    }, deps));
    return { status, body: JSON.parse(json) };
  }
  return { inside, outside, request };
}

test("只有用户认证与精确的两个选择器开关能读取外部子目录", async (t) => {
  const { inside, outside, request } = await fixture(t);
  const list = "/filesystem/list";
  const params = { path: outside, allowOutsideRoots: "1", directoriesOnly: "1" };
  for (const directoriesOnly of ["0", "1"]) {
    assert.deepEqual(await request(list, { ...params, directoriesOnly }, false), {
      status: 401, body: { error: "unauthorized", message: "缺少有效认证信息" },
    });
  }
  for (const directoriesOnly of ["", "true", "0"]) {
    assert.deepEqual(await request(list, { ...params, directoriesOnly }), {
      status: 400, body: { error: "invalid_request", message: "仅支持在只列目录模式下浏览授权工作区以外的目录。" },
    });
  }
  for (const allowOutsideRoots of ["", "true", "0"]) {
    assert.equal((await request(list, { ...params, allowOutsideRoots })).status, 403);
  }
  const selected = await request(list, params);
  assert.equal(selected.status, 200);
  assert.equal(selected.body.isWithinAllowedRoots, false);
  assert.deepEqual(selected.body.entries, [{
    name: "folder", path: path.join(outside, "folder"), type: "directory", size: null, modifiedAt: null,
  }]);
  assert.equal((await request(list, { ...params, path: inside })).body.isWithinAllowedRoots, true);
  const regular = await request(list, { path: inside });
  assert.equal(regular.status, 200);
  assert.equal(regular.body.isWithinAllowedRoots, true);
  assert.equal(regular.body.entries.find((entry: { name: string }) => entry.name === "notes.txt").size, 5);
});

test("跨根浏览后，普通列表、工作区文件操作与所有 Git 路由保留白名单", async (t) => {
  const { outside, request } = await fixture(t);
  const flags = { directoriesOnly: "1", allowOutsideRoots: "1" };
  assert.equal((await request("/filesystem/list", { path: outside, ...flags })).status, 200);
  assert.equal((await request("/filesystem/list", { path: outside })).status, 403);
  assert.equal((await request("/filesystem/list", { path: outside, directoriesOnly: "1" })).status, 403);
  const params = { ...flags, workspacePath: outside, path: "notes.txt", query: "notes" };
  for (const pathname of ["/filesystem/read", "/filesystem/workspace/list", "/filesystem/workspace/search",
    ...["git-status", "git-history", "git-branches", "git-commit-files", "git-diff"]
      .map((name) => "/filesystem/workspace/" + name)]) {
    assert.equal((await request(pathname, params)).status, 403, pathname);
  }
  const switched = await request("/filesystem/workspace/git-switch", flags, true, { workspacePath: outside, ref: "main" });
  assert.equal(switched.status, 403);
});

test("目录选择器为相对路径、缺失路径、普通文件及权限错误返回中文提示", async (t) => {
  const { outside, request } = await fixture(t);
  const list = (directory: string) => request("/filesystem/list", {
    path: directory, directoriesOnly: "1", allowOutsideRoots: "1",
  });
  for (const [directory, status, message] of [
    ["relative", 400, /绝对路径/],
    [path.join(outside, "missing"), 404, /不存在/],
    [path.join(outside, "notes.txt"), 400, /不是目录/],
  ] as const) {
    const result = await list(directory);
    assert.equal(result.status, status);
    assert.match(result.body.message, message);
  }
  // chmod 在管理员或 Windows 环境下不一定拒绝访问，注入 readdir 错误固定覆盖两种权限码。
  for (const code of ["EACCES", "EPERM"]) {
    const readdir = t.mock.method(fs, "readdir", async () => { throw Object.assign(new Error(), { code }); });
    const result = await list(outside);
    readdir.mock.restore();
    assert.equal(result.status, 403);
    assert.match(result.body.message, /无权访问/);
  }
});
