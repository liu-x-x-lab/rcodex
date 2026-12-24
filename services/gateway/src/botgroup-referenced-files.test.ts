import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { handleBotGroupFileRoute } from "./botgroup/botgroup-files.js";
import { createReferencedFilePolicy, isPathInsideDirectory, isSensitiveReferencedFilePath } from "./botgroup/botgroup-referenced-file-path.js";
import { MAX_REFERENCED_COPY_BYTES } from "./botgroup/botgroup-referenced-file-transfers.js";
import type { BotGroupService } from "./botgroup/botgroup-service.js";
import { BotGroupStore } from "./botgroup/botgroup-store.js";
import { isStrictDirectLoopback } from "./gateway-loopback-origin.js";
import { handleLocalFileOpenRoute } from "./local-file-open.js";
import { MAX_SESSION_FILE_PREVIEW_BYTES } from "./session-file-access.js";

const FIRST = "group-alpha";
const SECOND = "group-bravo";

async function setup(context: test.TestContext, maxSegmentLines = 100, managed = false) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-file-references-")));
  const allowedRoot = path.join(root, "allowed");
  await fs.mkdir(allowedRoot);
  const userInfo = os.userInfo();
  context.mock.method(os, "homedir", () => allowedRoot);
  context.mock.method(os, "userInfo", () => ({ ...userInfo, homedir: allowedRoot }));
  const data = managed ? path.join(allowedRoot, ".rcodex", "gateway", "data") : root;
  const custom = path.join(allowedRoot, ".rcodex", "managed");
  const store = new BotGroupStore(data, { maxSegmentLines, getManagedWorkspaceRoot: () => managed ? custom : undefined });
  for (const id of [FIRST, SECOND]) {
    await store.createGroup({ id, name: id, members: [{ botId: "worker", role: "lead" }] });
  }
  const service = { store } as BotGroupService;
  const allowedFilesystemRoots = [allowedRoot];
  const launched: Array<{ action: string; filePath: string }> = [];
  let allowLocalAppOpen = false;
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const shared = {
      req, res, method: req.method ?? "GET", pathname: url.pathname, service, allowedFilesystemRoots,
      authorized: req.headers.authorization === "Bearer test-token",
    };
    if (await handleBotGroupFileRoute({ ...shared, searchParams: url.searchParams })) return;
    if (await handleLocalFileOpenRoute({
      ...shared, allowLocalAppOpen,
      launch: async (action, filePath) => { launched.push({ action, filePath }); },
    })) return;
    res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert(address && typeof address === "object");
  context.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await fs.rm(root, { recursive: true, force: true });
    for (const entry of launched) await fs.rm(path.dirname(entry.filePath), { recursive: true, force: true });
  });

  const request = (uri: string, options?: RequestInit) => fetch(`http://127.0.0.1:${address.port}${uri}`, {
    ...options,
    headers: { Authorization: "Bearer test-token", ...options?.headers },
  });
  const resolveFile = (href: string, groupId = FIRST) => request(`/botgroups/${groupId}/files/resolve?${new URLSearchParams({ href })}`);
  const postMessage = (content: string, groupId = FIRST) => store.appendMessage(groupId, {
    senderType: "bot", senderName: "研发", kind: "chat", content,
  });
  const writeFile = async (relativePath: string, content: string | Buffer = "linked file\n") => {
    const filePath = path.join(allowedRoot, relativePath);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, content);
    return filePath;
  };
  const getToken = async (href: string): Promise<string> => {
    const response = await resolveFile(href);
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    return body.file.fileToken;
  };
  const postJson = (uri: string, body: unknown, headers?: Record<string, string>) => request(uri, {
    method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json", ...headers },
  });
  return { root, allowedRoot, allowedFilesystemRoots, store, request, resolveFile, postMessage, writeFile, getToken, postJson, launched,
    enableLocalOpen: () => { allowLocalAppOpen = true; },
  };
}

function tokenPath(action: string, token: string, groupId = FIRST): string {
  return `/api/botgroups/${groupId}/files/${action}?${new URLSearchParams({ fileToken: token })}`;
}

test("落库 Markdown 引用才签发不透明票据，内容、Range、ETag 与 HEAD 都须同群鉴权", async (context) => {
  const fx = await setup(context);
  const filePath = await fx.writeFile("技术 图.drawio", "0123456789");
  await fx.postMessage(`普通文本 ${filePath}`);
  const unreferenced = await fx.resolveFile(filePath);
  assert.equal(unreferenced.status, 403);
  assert.equal((await unreferenced.json()).error, "botgroup_external_not_referenced");

  const href = `${pathToFileURL(filePath).href}#L2C4`;
  await fx.postMessage(`[原图](${href})`);
  const response = await fx.resolveFile(href);
  const { file } = await response.json();
  assert.equal(response.status, 200);
  assert.equal(file.accessMode, "referenced-readonly");
  assert.equal(file.readonly, true);
  assert.equal(file.canArchiveToDeliverables, true);
  assert.equal(file.displayName, "技术 图.drawio");
  assert.equal(file.previewKind, "text");
  assert.equal(file.line, 2);
  assert.equal(file.column, 4);
  assert.equal(file.absolutePath, undefined);
  assert.equal(file.scope, undefined);
  assert.match(file.fileToken, /^bgr_v1\.[\w-]+\.[\w-]+$/);
  assert.equal(Buffer.from(file.fileToken.split(".")[1], "base64url").includes(Buffer.from(filePath)), false);
  assert(Math.abs(Date.parse(file.expiresAt) - Date.now() - 15 * 60_000) < 5_000);
  assert.equal((await fx.resolveFile(href, SECOND)).status, 403);

  const preview = await fx.request(tokenPath("content", file.fileToken));
  assert.equal(preview.status, 200);
  assert.equal(preview.headers.get("x-rcodex-file-readonly"), "1");
  assert.equal(preview.headers.get("cache-control"), "private, no-store");
  assert.equal(await preview.text(), "0123456789");
  const download = tokenPath("download", file.fileToken);
  const range = await fx.request(download, { headers: { Range: "bytes=2-4" } });
  assert.equal(range.status, 206);
  assert.equal(range.headers.get("content-range"), "bytes 2-4/10");
  assert.equal(await range.text(), "234");
  const etag = range.headers.get("etag");
  assert(etag);
  assert.equal((await fx.request(download, { headers: { "If-None-Match": etag } })).status, 304);
  const head = await fx.request(download, { method: "HEAD" });
  assert.equal(head.headers.get("content-length"), "10");
  assert.equal(await head.text(), "");
  assert.equal((await fx.request(download, { headers: { Authorization: "" } })).status, 401);
  for (const action of ["content", "download"]) {
    assert.equal((await fx.request(tokenPath(action, file.fileToken, SECOND))).status, 403);
  }
  assert.equal((await fx.postJson(`/botgroups/${SECOND}/files/archive-referenced`, { fileToken: file.fileToken })).status, 403);
  assert.equal((await fx.request(`/botgroups/${FIRST}/files/download?scope=external&path=${encodeURIComponent(filePath)}`)).status, 400);
  assert.equal((await fx.request(`/botgroups/${FIRST}/files/content?scope=external&path=${encodeURIComponent(filePath)}`)).status, 400);
  assert.equal((await fx.request(`/botgroups/${FIRST}/files?scope=external`)).status, 400);
});

test("归档分片与结构化附件可授权；删除引用或修改分片后不会沿用缓存", async (context) => {
  const fx = await setup(context, 2);
  const filePath = await fx.writeFile("reference.md");
  const alias = path.join(fx.allowedRoot, "alias.md");
  await fs.symlink(filePath, alias);
  await fx.postMessage(`[链接](<${alias}>)`);
  await fx.store.appendMessage(FIRST, {
    senderType: "bot", senderName: "研发", kind: "chat", content: "附件引用",
    attachments: [{ id: "att_reference", kind: "file", originalName: "alias.md", mimeType: "text/plain", size: 12, relativePath: "alias.md", absolutePath: alias }],
  });
  const index = await fx.store.getMessageIndex(FIRST);
  assert.equal(index.segments.length, 1);
  assert.equal((await fx.resolveFile(filePath)).status, 200);
  await fs.writeFile(path.join(fx.store.groupDir(FIRST), index.segments[0].fileName), "");
  assert.equal((await fx.resolveFile(filePath)).status, 403);
  await fx.store.appendMessage(FIRST, {
    senderType: "bot", senderName: "研发", kind: "chat", content: "仅结构化文件引用",
    attachments: [{ id: "att_reference", kind: "file", originalName: "alias.md", mimeType: "text/plain", size: 12, relativePath: "alias.md", absolutePath: alias }],
  });
  assert.equal((await fx.resolveFile(filePath)).status, 200);
  await fs.unlink(alias);
  await fs.symlink(await fx.writeFile("renamed.md"), alias);
  assert.equal((await fx.resolveFile(filePath)).status, 403);
});

test("归档引用扫描超过分片预算时拒绝，不影响近期引用", async (context) => {
  const fx = await setup(context, 1);
  const early = await fx.writeFile("old.md");
  const recent = await fx.writeFile("recent.md");
  await fx.postMessage(`[早期](${pathToFileURL(early).href})`);
  for (let index = 0; index < 23; index += 1) await fx.postMessage(`历史消息 ${index}`);
  await fx.postMessage(`[近期](${pathToFileURL(recent).href})`);
  assert.equal((await fx.resolveFile(early)).status, 403);
  assert.equal((await fx.resolveFile(recent)).status, 200);
});

test("群外门禁阻断全部敏感目录、凭据和数据库文件，以及软链实际目标", async (context) => {
  const fx = await setup(context);
  const blocked = [
    ".rcodex/state.txt", ".ssh/config", ".aws/default", ".gnupg/state.txt", ".kube/config", ".docker/config.json",
    ".config/state.txt", ".codex/auth.json", ".gemini/state.txt", ".npmrc", ".netrc", ".gitconfig", ".git-credentials",
    ".zsh_history", ".bash_history", "Library/Keychains/state.txt", "nested/.secrets/state.txt", "nested/.env/state.txt",
    "nested/.env.prod", "cert.PEM", "host.key", "cert.p12", "cert.pfx", "cert.jks", "cert.keystore", "keep.kdbx",
    "data.sqlite", "data.sqlite3", "data.db", "data.db-wal", "data.db-shm", "id_rsa.pub", "id_ed25519.pub",
    "auth.json", "credentials.json", "token.json", "secrets.md", "work.local.env", "AGENTS.local.env",
    "nested/.SSH/config", "nested/.aws/config", "nested/.kube/config", "nested/Keychains/login.keychain",
    "nested/.npmrc", "nested/.netrc", "nested/.pypirc", "nested/.ENV.production", "user-plugins/secrets/token.txt",
    "nested/id_ecdsa.pub", "nested/Credentials-backup.txt", "nested/my-Secret-keys.json",
  ];
  const absolute = await Promise.all(blocked.map((name) => fx.writeFile(name, "test fixture")));
  for (const system of ["/etc/passwd", "/proc/test", "/sys/test", "/private/etc/test"]) {
    assert.equal(isSensitiveReferencedFilePath(system), true);
  }
  const alias = path.join(fx.allowedRoot, "not-sensitive.md");
  await fs.symlink(absolute[0], alias);
  const outside = path.join(fx.root, "outside.md");
  await fs.writeFile(outside, "test fixture");
  const outsideAlias = path.join(fx.allowedRoot, "outside-alias.md");
  await fs.symlink(outside, outsideAlias);
  const publicFile = await fx.writeFile("nested/.env.example");
  const sensitiveAlias = path.join(fx.allowedRoot, ".aws", "alias.md");
  await fs.symlink(publicFile, sensitiveAlias);
  const directory = path.join(fx.allowedRoot, "nested");
  await fx.postMessage([...absolute, alias, sensitiveAlias, outsideAlias, outside, directory, publicFile].map((name) => `[文件](${pathToFileURL(name).href})`).join("\n"));
  for (const target of [...absolute, alias, sensitiveAlias, outsideAlias, outside, directory]) {
    const response = await fx.resolveFile(pathToFileURL(target).href);
    assert.equal(response.status, 403, target);
    assert.equal((await response.json()).error, "botgroup_external_forbidden");
  }
  assert.equal((await fx.resolveFile(publicFile)).status, 200);
});

test("拒绝篡改、过期、版本变化及已删除的票据目标", async (context) => {
  const fx = await setup(context);
  const filePath = await fx.writeFile("revision.md");
  await fx.postMessage(`[文件](${pathToFileURL(filePath).href})`);
  const token = await fx.getToken(filePath);
  const modified = `${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`;
  assert.equal((await fx.request(tokenPath("content", modified))).status, 403);
  assert.equal((await fx.request(tokenPath("content", `${token}\n`))).status, 403);
  const future = Date.now() + 15 * 60_000 + 1000;
  const clock = context.mock.method(Date, "now", () => future);
  try {
    assert.equal((await fx.request(tokenPath("content", token))).status, 403);
  } finally {
    clock.mock.restore();
  }
  await fs.writeFile(filePath, "new version with different size");
  assert.equal((await fx.request(tokenPath("download", token))).status, 412);
  const newToken = await fx.getToken(filePath);
  await fs.unlink(filePath);
  assert.equal((await fx.request(tokenPath("download", newToken))).status, 404);
});

test("只内联真实光栅图；SVG 和 HTML 始终下载，文本预览受上限约束", async (context) => {
  const fx = await setup(context);
  const png = await fx.writeFile("image.png", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]));
  const downloads = await Promise.all([
    fx.writeFile("graph.drawio.svg", "<svg/>"), fx.writeFile("page.html", "<p>文档</p>"), fx.writeFile("plain.png", "not a raster"),
  ]);
  const largeText = await fx.writeFile("large.md");
  await fs.truncate(largeText, MAX_SESSION_FILE_PREVIEW_BYTES + 1);
  await fx.postMessage([png, ...downloads, largeText].map((name) => `[文件](${pathToFileURL(name).href})`).join("\n"));
  for (const filePath of [png, ...downloads]) {
    const token = await fx.getToken(filePath);
    const response = await fx.request(`${tokenPath("download", token)}&inline=1`, { method: "HEAD" });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.match(response.headers.get("content-disposition") ?? "", filePath === png ? /^inline;/ : /^attachment;/);
    assert.equal(response.headers.get("content-type"), filePath === png ? "image/png" : "application/octet-stream");
  }
  assert.equal((await fx.request(tokenPath("content", await fx.getToken(largeText)))).status, 413);
});

test("流式归档并发重名不覆盖，可正常读取副本，且拒绝越界名称和超大文件", async (context) => {
  const fx = await setup(context);
  const expected = `<mxfile>图${"x".repeat(128 * 1024)}</mxfile>`;
  const filePath = await fx.writeFile("diagram.drawio.xml", expected);
  const large = await fx.writeFile("too-large.md");
  await fs.truncate(large, MAX_REFERENCED_COPY_BYTES + 1);
  await fx.postMessage(`[图](${pathToFileURL(filePath).href}) [大文件](${pathToFileURL(large).href})`);
  const token = await fx.getToken(filePath);
  const archive = (fileToken: string, targetName?: string) => fx.postJson(`/botgroups/${FIRST}/files/archive-referenced`, { fileToken, targetName });
  assert.equal((await archive(token, "../outside.md")).status, 400);
  assert.equal((await archive(await fx.getToken(large))).status, 413);
  const results = await Promise.all([archive(token), archive(token)]);
  const names = [];
  for (const result of results) {
    const { file } = await result.json();
    assert.equal(result.status, 200);
    assert.equal(file.scope, "deliverables");
    assert.equal(file.readonly, false);
    assert.equal(file.absolutePath, undefined);
    names.push(file.relativePath);
    const content = await fx.request(`/botgroups/${FIRST}/files/content?scope=deliverables&path=${encodeURIComponent(file.relativePath)}`);
    assert.equal(await content.text(), expected);
  }
  assert.deepEqual(new Set(names), new Set(["diagram.drawio.xml", "diagram-2.drawio.xml"]));
  await fs.rm(fx.store.workspaceDir(FIRST), { recursive: true });
  await fs.symlink(fx.allowedRoot, fx.store.workspaceDir(FIRST), "dir");
  assert.equal((await archive(token)).status, 403);
  assert.deepEqual((await fs.readdir(fx.allowedRoot)).sort(), ["diagram.drawio.xml", "too-large.md"]);
});

test("本机打开显式关闭时拒绝请求，启用后也只接受鉴权直连、受支持的动作并打开独立只读副本", async (context) => {
  const fx = await setup(context);
  const filePath = await fx.writeFile("diagram.drawio");
  await fx.postMessage(`[图](${pathToFileURL(filePath).href})`);
  const fileToken = await fx.getToken(pathToFileURL(filePath).href);
  const htmlPath = await fx.writeFile("preview.html", "<h1>本机预览</h1>");
  const blocked = await fx.writeFile("diagram.command.txt");
  await fx.postMessage(`[网页](${pathToFileURL(htmlPath).href})`);
  await fx.postMessage(`[文件](${pathToFileURL(blocked).href})`);
  const body = { action: "default", groupId: FIRST, fileToken };
  const open = (payload: unknown, headers?: Record<string, string>) => fx.postJson("/files/open-local", payload, headers);
  const disabled = await open(body);
  assert.equal(disabled.status, 403);
  assert.equal((await disabled.json()).error, "local_app_open_disabled");
  fx.enableLocalOpen();
  for (const header of ["x-rcodex-relay", "x-forwarded-for", "x-forwarded-custom", "x-rcodex-desktop-proxy", "x-rcodex-remote-node", "forwarded"]) {
    assert.equal((await open(body, { [header]: "" })).status, 403);
  }
  assert.equal((await open(body, { Origin: "https://example.test" })).status, 403);
  assert.equal((await open(body, { Authorization: "" })).status, 401);
  assert.equal((await open({ ...body, action: "app" })).status, 400);
  assert.equal((await open({ ...body, appId: "drawio" })).status, 400);
  assert.equal((await open({ action: "default", groupId: FIRST, scope: "external", path: filePath })).status, 400);
  assert.equal((await open({ action: "default", groupId: FIRST, absolutePath: filePath })).status, 400);
  assert.equal((await open({ ...body, groupId: SECOND })).status, 403);
  const dangerous = { ...body, fileToken: await fx.getToken(pathToFileURL(blocked).href) };
  assert.equal((await open(dangerous)).status, 403);
  assert.equal((await open({ ...body, fileToken: await fx.getToken(pathToFileURL(htmlPath).href) })).status, 200);
  assert.equal((await fx.request("/local-apps/candidates")).status, 404);
  assert.equal(fx.launched.length, 1);
  assert.equal((await fx.postJson("/api/files/open-local", body)).status, 200);
  assert.equal((await open({ ...dangerous, action: "reveal" })).status, 200);
  assert.equal(fx.launched.length, 3);
  const [htmlOpened, opened, revealed] = fx.launched;
  assert.equal(opened.action, "default");
  assert.equal(htmlOpened.action, "default");
  assert.equal(revealed.action, "reveal");
  assert.equal(path.basename(htmlOpened.filePath), "preview.html");
  assert.notEqual(opened.filePath, filePath);
  assert.equal(path.basename(opened.filePath), "diagram.drawio");
  assert.deepEqual(await fs.readFile(opened.filePath), await fs.readFile(filePath));
  assert.equal((await fs.stat(opened.filePath)).mode & 0o222, 0);
  assert.notEqual((await fs.stat(filePath)).mode & 0o222, 0);
  const groupWorkspace = await fx.store.ensureGroupWorkspace(FIRST);
  await fs.writeFile(path.join(groupWorkspace, "local.md"), "群内文件");
  assert.equal((await open({ action: "default", groupId: FIRST, scope: "deliverables", path: "local.md" })).status, 200);
  await fs.rm(groupWorkspace, { recursive: true });
  await fs.symlink(fx.allowedRoot, groupWorkspace, "dir");
  assert.equal((await open({ action: "default", groupId: FIRST, scope: "deliverables", path: "diagram.drawio" })).status, 403);
  assert.equal(isStrictDirectLoopback({ headers: {}, socket: { remoteAddress: "192.0.2.2" } as http.IncomingMessage["socket"] }), false);
});

test("仅放行托管交付和工作树，跨群引用支持行号范围及本机只读打开", async context => {
  const fx = await setup(context, 100, true);
  const paths = [
    ".rcodex/gateway/data/botgroups/group-bravo/workspace/CraftFormModel.kt",
    ".rcodex/gateway/data/taskbots/worker/workspace/output.md",
    ".rcodex/gateway/data/botgroups/_worktrees/group-bravo/src/index.kt",
    ".rcodex/managed/botgroups/group-bravo/workspace/plan.md",
    ".rcodex/managed/taskbots/worker/workspace/code.kt",
    ".rcodex/managed/botgroups/_worktrees/group-bravo/file.md",
  ];
  fx.enableLocalOpen();
  for (const [i, name] of paths.entries()) {
    const file = await fx.writeFile(name);
    const href = i % 2 ? file + ":10-20" : pathToFileURL(file).href + "#L10C2-L20C8";
    await fx.postMessage(`[交付](${href})`);
    const response = await fx.resolveFile(href);
    const data = await response.json();
    assert.equal(response.status, 200, JSON.stringify(data));
    assert.equal(data.file.line, 10);
    if (!i) {
      const open = await fx.postJson("/files/open-local", { groupId: FIRST, action: "default", fileToken: data.file.fileToken });
      assert.equal(open.status, 200);
    }
  }
  for (const name of ["group.json", "messages.ndjson", "messages.index.json", "messages-meta.ndjson",
    "attachments/a.meta.json", "workspace/.env", "workspace/.ssh/config", "workspace/token.json",
    "workspace/messages-archive-0000001-0000002.ndjson.gz", "workspace/.rcodex/private.txt"]) {
    const file = await fx.writeFile(".rcodex/gateway/data/botgroups/another/" + name);
    await fx.postMessage(`[拒绝](${file})`);
    const response = await fx.resolveFile(file);
    const data = await response.json();
    assert.equal(response.status, 403, name);
    assert.equal(data.error, "botgroup_external_forbidden", name);
    assert.equal(data.suggestedRoot, undefined);
  }
});

test("只为当前群引用且存在的普通文件建议安全父目录，追加授权后可重试", async context => {
  const fx = await setup(context);
  const dir = path.join(fx.root, "other", "src");
  await fs.mkdir(dir, {recursive:true});
  const file = path.join(dir, "CraftFormModel.kt");
  await fs.writeFile(file, "class Model");
  const href = file + "#L10-L20";
  await fx.postMessage(`[代码](${href})`, SECOND);
  const unreferenced = await (await fx.resolveFile(href)).json();
  assert.equal(unreferenced.error, "botgroup_external_not_referenced");
  assert.equal(unreferenced.suggestedRoot, undefined);
  await fx.postMessage(`[代码](${href})`);
  const response = await fx.resolveFile(href);
  const data = await response.json();
  assert.equal(response.status, 403);
  assert.equal(data.error, "botgroup_external_root_not_allowed");
  assert.equal(data.suggestedRoot, dir);
  assert.equal(data.fileName, path.basename(file));
  const alias = path.join(fx.allowedRoot, "alias.kt");
  await fs.symlink(file, alias);
  const secret = path.join(dir, "token.json");
  await fs.writeFile(secret, "{}");
  for (const blocked of [alias, secret]) {
    await fx.postMessage(`[拒绝](${blocked})`);
    const denied = await fx.resolveFile(blocked);
    assert.equal(denied.status, 403);
    assert.equal((await denied.json()).suggestedRoot, undefined);
  }
  fx.allowedFilesystemRoots.push(dir);
  assert.equal((await fx.resolveFile(href)).status, 200);
  await fs.unlink(file);
  assert.equal((await fx.resolveFile(href)).status, 404);
});

test("普通数据根跨群授权可撤销，禁止建议系统根、家目录或通过软链间接授权", async context => {
  const fx = await setup(context);
  const policy = await createReferencedFilePolicy([], fx.store.rootDir);
  assert.equal(policy.suggestedRoot(path.join(path.parse(fx.root).root, "file.md")), undefined);
  assert.equal(policy.suggestedRoot(path.join(fx.allowedRoot, "file.md")), undefined);
  assert.equal(isPathInsideDirectory("d:\\WORK\\a.kt", "D:\\Work", path.win32), true);
  assert.equal(isPathInsideDirectory("d:\\work-other\\a.kt", "D:\\Work", path.win32), false);
  const workspace = await fx.store.ensureGroupWorkspace(SECOND);
  const file = path.join(workspace, "project.md");
  await fs.writeFile(file, "test");
  fx.allowedFilesystemRoots.push(fx.store.rootDir);
  await fx.postMessage(`[项目](${file})`);
  const token = await fx.getToken(file);
  assert.equal((await fx.request(tokenPath("download", token))).status, 200);
  fx.allowedFilesystemRoots.pop();
  assert.equal((await fx.request(tokenPath("download", token))).status, 403);

  const outside = path.join(fx.root, "unlisted");
  await fs.mkdir(outside);
  const unlisted = path.join(outside, "hidden.md");
  await fs.writeFile(unlisted, "test");
  const link = path.join(fx.allowedRoot, "link.md");
  await fs.symlink(unlisted, link);
  await fx.postMessage(`[别名](${link})`);
  const denied = await fx.resolveFile(unlisted);
  assert.equal(denied.status, 403);
  assert.equal((await denied.json()).suggestedRoot, undefined);
});

test("浏览器动作仅打开本群不可执行 HTML 的只读副本，附件、票据和路径互斥", async (context) => {
  const fx = await setup(context);
  const id = "att_0123456789abcdef";
  const dir = fx.store.attachmentsDir(FIRST);
  await fs.mkdir(dir, { recursive: true });
  const name = id + "-页面.HTM";
  const absolutePath = path.join(dir, name);
  await fs.writeFile(absolutePath, "<b>hello</b>");
  await fs.writeFile(path.join(dir, id + ".meta.json"), JSON.stringify({
    groupId: FIRST, attachment: { id, originalName: "页面.HTM", absolutePath },
  }));
  const open = (locator: object) => fx.postJson("/api/files/open-local", { groupId: FIRST, action: "browser", ...locator });
  const attachment = { attachmentId: id };
  assert.equal((await open(attachment)).status, 403);
  fx.enableLocalOpen();
  for (const extra of [{ path: name }, { scope: "attachments" }, { fileToken: "token" }, { absolutePath }, { appId: "app" }]) {
    assert.equal((await open({ ...attachment, ...extra })).status, 400);
  }
  assert.equal((await open({ ...attachment, groupId: SECOND })).status, 404);
  assert.equal((await open({ path: name })).status, 400);
  assert.equal((await open(attachment)).status, 200);
  assert.equal((await open({ scope: "attachments", path: name })).status, 200);
  await fs.chmod(absolutePath, 0o755);
  assert.equal((await open(attachment)).status, 403);
  for (const file of ["page.sh.html", "page.txt", "page.html"]) {
    const href = pathToFileURL(await fx.writeFile(file)).href;
    await fx.postMessage(`[网页](${href})`);
    const result = await open({ fileToken: await fx.getToken(href) });
    if (file === "page.html") assert.equal(result.status, 200);
    else assert.equal((await result.json()).error, "local_app_open_browser_html_only");
  }
  assert.equal(fx.launched.length, 3);
  for (const launch of fx.launched) {
    assert.equal(launch.action, "browser");
    assert.notEqual(launch.filePath, absolutePath);
    assert.equal((await fs.stat(launch.filePath)).mode & 0o777, 0o444);
  }
});
