import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  appendWorkspaceFileReferencePrompt,
  listWorkspaceDirectory,
  readWorkspaceFile,
  resolveWorkspaceDownloadFile,
  searchWorkspaceFiles,
  validateWorkspaceFileReferences,
} from "./workspace-file.js";

async function createWorkspace() {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-workspace-"));
  await fs.mkdir(path.join(workspace, "docs", "plans"), { recursive: true });
  await fs.mkdir(path.join(workspace, "docs", "ops"), { recursive: true });
  await fs.writeFile(
    path.join(workspace, "docs", "plans", "design.md"),
    "# 设计文档\n\n正文",
  );
  await fs.writeFile(path.join(workspace, "docs", "ops", "progress.log"), "日志正文");
  await fs.writeFile(path.join(workspace, "docs", "plans", "secret.env"), "TOKEN=1");
  await fs.mkdir(path.join(workspace, "apps", "mobile", "lib"), { recursive: true });
  await fs.writeFile(path.join(workspace, "apps", "mobile", "lib", "app.dart"), "void main() {}\n");
  await fs.mkdir(path.join(workspace, "node_modules", "pkg"), { recursive: true });
  await fs.writeFile(path.join(workspace, "node_modules", "pkg", "app.dart"), "ignored\n");
  return workspace;
}

test("readWorkspaceFile 读取当前 workspace 内的 Markdown 文档", async () => {
  const workspace = await createWorkspace();

  const document = await readWorkspaceFile({
    workspacePath: workspace,
    relativePath: "docs/plans/design.md",
    allowedFilesystemRoots: [workspace],
  });

  assert.equal(document.title, "设计文档");
  assert.match(document.markdown, /正文/);
  assert.equal(document.sourceUrl, "workspace://docs/plans/design.md");
});

test("readWorkspaceFile 支持 log 文档", async () => {
  const workspace = await createWorkspace();

  const document = await readWorkspaceFile({
    workspacePath: workspace,
    relativePath: "docs/ops/progress.log",
    allowedFilesystemRoots: [workspace],
  });

  assert.equal(document.title, "progress");
});

test("readWorkspaceFile 拒绝路径穿越", async () => {
  const workspace = await createWorkspace();

  await assert.rejects(
    () =>
      readWorkspaceFile({
        workspacePath: workspace,
        relativePath: "../secret.md",
        allowedFilesystemRoots: [workspace],
      }),
    /invalid_document_path/,
  );
});

test("readWorkspaceFile 支持当前 workspace 内的任意普通文件", async () => {
  const workspace = await createWorkspace();

  const document = await readWorkspaceFile({
    workspacePath: workspace,
    relativePath: "docs/plans/secret.env",
    allowedFilesystemRoots: [workspace],
  });

  assert.equal(document.title, "secret");
  assert.match(document.markdown, /TOKEN=1/);
});

test("listWorkspaceDirectory 列出当前 workspace 内的目录和普通文件", async () => {
  const workspace = await createWorkspace();

  const listing = await listWorkspaceDirectory({
    workspacePath: workspace,
    relativePath: "docs/plans",
    allowedFilesystemRoots: [workspace],
  });

  assert.equal(listing.path, "docs/plans");
  assert.equal(listing.parentPath, "docs");
  assert.deepEqual(
    listing.entries.map((entry) => entry.name),
    ["design.md", "secret.env"],
  );
  assert.equal(listing.entries[0]?.path, "docs/plans/design.md");
  assert.equal(listing.entries[1]?.path, "docs/plans/secret.env");
});

test("listWorkspaceDirectory 根目录不提供上探 parentPath", async () => {
  const workspace = await createWorkspace();

  const listing = await listWorkspaceDirectory({
    workspacePath: workspace,
    allowedFilesystemRoots: [workspace],
  });

  assert.equal(listing.path, "");
  assert.equal(listing.parentPath, null);
  assert.ok(listing.entries.some((entry) => entry.name === "docs" && entry.type === "directory"));
});

test("listWorkspaceDirectory 拒绝路径穿越", async () => {
  const workspace = await createWorkspace();

  await assert.rejects(
    () =>
      listWorkspaceDirectory({
        workspacePath: workspace,
        relativePath: "../",
        allowedFilesystemRoots: [workspace],
      }),
    /invalid_document_path/,
  );
});

test("readWorkspaceFile 拒绝 workspace 逃逸", async () => {
  const workspace = await createWorkspace();

  await assert.rejects(
    () =>
      readWorkspaceFile({
        workspacePath: workspace,
        relativePath: "docs/plans/../../secret.md",
        allowedFilesystemRoots: [workspace],
      }),
    /invalid_document_path/,
  );
});

test("searchWorkspaceFiles 按当前 workspace 内的相对路径搜索文件", async () => {
  const workspace = await createWorkspace();

  const results = await searchWorkspaceFiles({
    workspacePath: workspace,
    query: "app.dart",
    allowedFilesystemRoots: [workspace],
  });

  assert.deepEqual(results.map((item) => item.path), ["apps/mobile/lib/app.dart"]);
});

test("searchWorkspaceFiles 跳过重目录", async () => {
  const workspace = await createWorkspace();

  const results = await searchWorkspaceFiles({
    workspacePath: workspace,
    query: "node_modules",
    allowedFilesystemRoots: [workspace],
  });

  assert.equal(results.length, 0);
});

test("validateWorkspaceFileReferences 校验并去重当前工作区文件", async () => {
  const workspace = await createWorkspace();

  const references = await validateWorkspaceFileReferences({
    workspacePath: workspace,
    references: [
      { path: "apps/mobile/lib/app.dart" },
      { path: "apps/mobile/lib/app.dart" },
    ],
    allowedFilesystemRoots: [workspace],
  });

  assert.equal(references.length, 1);
  assert.equal(references[0]?.name, "app.dart");
  assert.equal(references[0]?.path, "apps/mobile/lib/app.dart");
});

test("validateWorkspaceFileReferences 支持任意普通文件", async () => {
  const workspace = await createWorkspace();

  const references = await validateWorkspaceFileReferences({
    workspacePath: workspace,
    references: [{ path: "docs/plans/secret.env" }],
    allowedFilesystemRoots: [workspace],
  });

  assert.equal(references.length, 1);
  assert.equal(references[0]?.name, "secret.env");
  assert.equal(references[0]?.path, "docs/plans/secret.env");
});

test("validateWorkspaceFileReferences 空数组不触发工作区白名单校验", async () => {
  const workspace = await createWorkspace();

  const references = await validateWorkspaceFileReferences({
    workspacePath: workspace,
    references: [],
    allowedFilesystemRoots: [],
  });

  assert.deepEqual(references, []);
});

test("validateWorkspaceFileReferences 继续拒绝非法类型和白名单外非空引用", async () => {
  const workspace = await createWorkspace();

  await assert.rejects(
    () =>
      validateWorkspaceFileReferences({
        workspacePath: workspace,
        references: null,
        allowedFilesystemRoots: [workspace],
      }),
    /invalid_workspace_file_refs/,
  );

  await assert.rejects(
    () =>
      validateWorkspaceFileReferences({
        workspacePath: workspace,
        references: [{ path: "apps/mobile/lib/app.dart" }],
        allowedFilesystemRoots: [],
      }),
    /workspace_not_allowed/,
  );
});

test("validateWorkspaceFileReferences 拒绝路径穿越", async () => {
  const workspace = await createWorkspace();

  await assert.rejects(
    () =>
      validateWorkspaceFileReferences({
        workspacePath: workspace,
        references: [{ path: "../outside.dart" }],
        allowedFilesystemRoots: [workspace],
      }),
    /invalid_document_path/,
  );
});

test("validateWorkspaceFileReferences 拒绝超大文件", async () => {
  const workspace = await createWorkspace();

  await assert.rejects(
    () =>
      validateWorkspaceFileReferences({
        workspacePath: workspace,
        references: [{ path: "apps/mobile/lib/app.dart" }],
        allowedFilesystemRoots: [workspace],
        maxFileBytes: 4,
      }),
    /workspace_file_ref_too_large/,
  );
});

test("appendWorkspaceFileReferencePrompt 拼接带文件边界的引用内容", async () => {
  const workspace = await createWorkspace();
  const references = await validateWorkspaceFileReferences({
    workspacePath: workspace,
    references: [{ path: "apps/mobile/lib/app.dart" }],
    allowedFilesystemRoots: [workspace],
  });

  const prompt = await appendWorkspaceFileReferencePrompt("请检查", workspace, references);

  assert.match(prompt, /本轮引用了以下工作区文件/);
  assert.match(prompt, /--- 文件：apps\/mobile\/lib\/app\.dart ---/);
  assert.match(prompt, /void main\(\)/);
  assert.match(prompt, /--- 结束：apps\/mobile\/lib\/app\.dart ---/);
});

test("resolveWorkspaceDownloadFile 校验合法文件并拒绝符号链接与路径穿越", async () => {
  const workspace = await createWorkspace();
  const outsideDir = path.join(path.dirname(workspace), `outside-dir-${Date.now()}`);
  await fs.mkdir(outsideDir, { recursive: true });
  const outsideFile = path.join(outsideDir, "outside.txt");
  await fs.writeFile(outsideFile, "secret", "utf8");
  await fs.symlink(outsideFile, path.join(workspace, "sym.txt"));
  await fs.symlink(outsideDir, path.join(workspace, "sym-dir"));

  const valid = await resolveWorkspaceDownloadFile({
    workspacePath: workspace,
    relativePath: "apps/mobile/lib/app.dart",
    allowedFilesystemRoots: [workspace],
  });
  assert.equal(valid.displayName, "app.dart");
  assert.ok(valid.size > 0);
  assert.ok(valid.etag);

  await assert.rejects(
    () =>
      resolveWorkspaceDownloadFile({
        workspacePath: workspace,
        relativePath: "../outside.txt",
        allowedFilesystemRoots: [workspace],
      }),
    /invalid_document_path/,
  );

  await assert.rejects(
    () =>
      resolveWorkspaceDownloadFile({
        workspacePath: workspace,
        relativePath: "sym.txt",
        allowedFilesystemRoots: [workspace],
      }),
    /document_path_escape|document_not_found/,
  );

  await assert.rejects(
    () =>
      resolveWorkspaceDownloadFile({
        workspacePath: workspace,
        relativePath: "sym-dir/outside.txt",
        allowedFilesystemRoots: [workspace],
      }),
    /document_path_escape/,
  );

  await assert.rejects(
    () =>
      readWorkspaceFile({
        workspacePath: workspace,
        relativePath: "sym-dir/outside.txt",
        allowedFilesystemRoots: [workspace],
      }),
    /document_path_escape/,
  );
});

test("文件引用允许 10 份、单文件 2 MiB、总计 6 MiB，超限拒绝", async t => {
  const workspacePath = await createWorkspace();
  t.after(() => fs.rm(workspacePath, { recursive: true, force: true }));
  const references = Array.from({ length: 10 }, (_, i) => ({ path: i + ".txt" }));
  const validate = () => validateWorkspaceFileReferences({
    workspacePath, references, allowedFilesystemRoots: [workspacePath],
  });
  const limit = 2 * 1024 * 1024;
  for (const { path: name } of references) await fs.writeFile(path.join(workspacePath, name), "");
  for (const { path: name } of references.slice(0, 3)) await fs.truncate(path.join(workspacePath, name), limit);
  assert.equal((await validate()).length, 10);
  references.push({ path: "extra.txt" });
  await assert.rejects(validate(), /too_many_workspace_file_refs/);
  references.pop();
  await fs.truncate(path.join(workspacePath, "3.txt"), 1);
  await assert.rejects(validate(), /workspace_file_refs_too_large/);
  await fs.truncate(path.join(workspacePath, "0.txt"), limit + 1);
  await assert.rejects(validate(), /workspace_file_ref_too_large/);
});
