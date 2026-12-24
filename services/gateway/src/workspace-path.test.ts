import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import {
  isPathWithinAllowedRoots,
  normalizeAllowedFilesystemRoots,
  normalizeWorkspacePath,
} from "./workspace-path.js";

test("normalizeWorkspacePath 清理尾部斜杠和相对片段", () => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "rcodex-workspace-"));
  const nested = path.join(workspace, "repo");
  fs.mkdirSync(nested);

  assert.equal(
    normalizeWorkspacePath(path.join(nested, "..", "repo", path.sep)),
    fs.realpathSync.native(nested),
  );
});

test("normalizeWorkspacePath 对不存在路径退回到 path.resolve", () => {
  const missing = path.join(os.tmpdir(), "rcodex-missing", "..", "rcodex-next");
  assert.equal(normalizeWorkspacePath(missing), path.resolve(missing));
});

test("isPathWithinAllowedRoots 使用规范路径判断目录边界", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "rcodex-root-"));
  const child = path.join(root, "project");
  const sibling = `${root}-other`;
  fs.mkdirSync(child);
  fs.mkdirSync(sibling);

  const allowedRoots = normalizeAllowedFilesystemRoots([`${root}${path.sep}`]);

  assert.equal(isPathWithinAllowedRoots(child, allowedRoots), true);
  assert.equal(isPathWithinAllowedRoots(sibling, allowedRoots), false);
});

test("Windows 白名单忽略盘符和目录大小写，保留目录边界和 POSIX 大小写", () => {
  const roots = ["C:\\Projects\\Demo\\"];
  assert.equal(isPathWithinAllowedRoots("c:\\PROJECTS\\demo\\src\\main.kt", roots, "win32"), true);
  assert.equal(isPathWithinAllowedRoots("C:/projects/Demo2/main.kt", roots, "win32"), false);
  assert.equal(isPathWithinAllowedRoots("d:/Projects/Demo/main.kt", roots, "win32"), false);
  assert.equal(isPathWithinAllowedRoots("/tmp/Demo/main.kt", ["/tmp/demo"], "posix"), false);
});
