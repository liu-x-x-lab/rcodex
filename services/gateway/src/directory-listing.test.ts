import assert from "node:assert/strict";
import fs, { mkdtemp, mkdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { listFilesystemDirectory } from "./directory-listing.js";

test("directory listing 仅返回授权根内的直接子目录并稳定排序", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "rcodex-directory-listing-"));
  const outside = await mkdtemp(path.join(os.tmpdir(), "rcodex-directory-outside-"));

  try {
    await mkdir(path.join(root, "zeta"));
    await mkdir(path.join(root, "alpha"));
    await writeFile(path.join(root, "notes.txt"), "notes");
    await symlink(outside, path.join(root, "outside-link"));

    const listing = await listFilesystemDirectory({
      requestedPath: root,
      allowedRoots: [root],
      directoriesOnly: true,
      limit: 500,
    });

    assert.equal(listing.path, await realpath(root));
    assert.equal(listing.isWithinAllowedRoots, true);
    assert.equal(listing.parentPath, null);
    assert.equal(listing.truncated, false);
    assert.equal(listing.limit, 500);
    assert.deepEqual(
      listing.entries.map((entry) => ({ name: entry.name, type: entry.type })),
      [
        { name: "alpha", type: "directory" },
        { name: "zeta", type: "directory" },
      ],
    );
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});

test("directory listing 对目录结果执行有界截断", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "rcodex-directory-limit-"));

  try {
    await Promise.all(
      ["delta", "alpha", "charlie", "bravo"].map((name) =>
        mkdir(path.join(root, name)),
      ),
    );

    const listing = await listFilesystemDirectory({
      requestedPath: root,
      allowedRoots: [root],
      directoriesOnly: true,
      limit: 2,
    });

    assert.equal(listing.truncated, true);
    assert.equal(listing.limit, 2);
    assert.deepEqual(
      listing.entries.map((entry) => entry.name),
      ["alpha", "bravo"],
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("directory listing 拒绝授权根之外的目录", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "rcodex-directory-root-"));
  const outside = await mkdtemp(path.join(os.tmpdir(), "rcodex-directory-denied-"));

  try {
    await assert.rejects(
      listFilesystemDirectory({
        requestedPath: outside,
        allowedRoots: [root],
        directoriesOnly: true,
      }),
      /workspace_not_allowed/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});

test("directory listing 子目录可返回授权范围内的上级目录", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "rcodex-directory-parent-"));
  const child = path.join(root, "child");

  try {
    await mkdir(child);
    const listing = await listFilesystemDirectory({
      requestedPath: child,
      allowedRoots: [root],
      directoriesOnly: true,
    });

    assert.equal(listing.parentPath, await realpath(root));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("外部目录选择器按真实路径标记授权状态，可从授权根一直上行至盘根", async (t) => {
  const base = await realpath(await mkdtemp(path.join(os.tmpdir(), "rcodex-picker-parent-")));
  t.after(() => rm(base, { recursive: true, force: true }));
  const root = path.join(base, "root");
  const outside = path.join(base, "outside");
  await mkdir(root);
  await mkdir(outside);
  const link = path.join(root, "alias");
  await symlink(outside, link, "dir");
  const browse = (requestedPath: string) => listFilesystemDirectory({
    requestedPath, allowedRoots: [root], allowOutsideRoots: true, directoriesOnly: true,
  });
  let listing = await browse(root);
  assert.equal(listing.isWithinAllowedRoots, true);
  while (listing.path !== path.parse(root).root) {
    assert.equal(listing.parentPath, path.dirname(listing.path));
    listing = await browse(listing.parentPath!);
    assert.equal(listing.isWithinAllowedRoots, false);
  }
  assert.equal(listing.parentPath, null);

  const viaLink = await browse(link);
  assert.equal(viaLink.path, outside);
  assert.equal(viaLink.isWithinAllowedRoots, false);
  await assert.rejects(listFilesystemDirectory({
    requestedPath: link, allowedRoots: [root], directoriesOnly: true,
  }), /workspace_not_allowed/);
  for (const requestedPath of [root, outside]) {
    for (const directoriesOnly of [undefined, false]) {
      await assert.rejects(listFilesystemDirectory({
        requestedPath, allowedRoots: [root], allowOutsideRoots: true, directoriesOnly,
      }), /outside_roots_requires_directories_only/);
    }
  }
});

test("外部仅列目录，排序后最多返回 500 项，文件与链接不占名额也不读取元数据", async (t) => {
  const outside = await mkdtemp(path.join(os.tmpdir(), "rcodex-picker-large-"));
  t.after(() => rm(outside, { recursive: true, force: true }));
  const names = Array.from({ length: 501 }, (_, i) => String(i).padStart(3, "0"));
  await Promise.all(names.map((name) => mkdir(path.join(outside, name))));
  await writeFile(path.join(outside, "000-file"), "");
  await symlink(path.join(outside, "000"), path.join(outside, "000-link"), "dir");
  const stat = t.mock.method(fs, "stat");
  const listing = await listFilesystemDirectory({
    requestedPath: outside, allowedRoots: [], directoriesOnly: true, allowOutsideRoots: true, limit: 999,
  });
  assert.equal(stat.mock.callCount(), 0);
  assert.equal(listing.isWithinAllowedRoots, false);
  assert.equal(listing.limit, 500);
  assert.equal(listing.truncated, true);
  assert.deepEqual(listing.entries.map((entry) => entry.name), names.slice(0, 500));
  assert.ok(listing.entries.every((entry) =>
    entry.type === "directory" && entry.size === null && entry.modifiedAt === null));
});

