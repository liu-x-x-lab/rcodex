import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { findSystemCodexInPath } from "./codex-command.js";
import { macServicePath } from "./macos-service-path.js";

test("macOS 服务保留 PATH 优先级，重复调用不重复添加，缺省时保留系统工具", () => {
  const node = "/test/node/bin/node";
  const custom = "/test/custom:/usr/bin:/test/node/bin:/bin";
  assert.equal(macServicePath(custom, node), custom);
  assert.equal(macServicePath("/test/custom:/bin", node), "/test/custom:/bin:/test/node/bin");
  assert.equal(macServicePath(undefined, node), "/usr/bin:/bin:/usr/sbin:/sbin:/test/node/bin");
});

test("精简 PATH 下可检测并启动与 Node 同目录的 Codex npm 命令", { skip: process.platform === "win32" }, (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gateway node "));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const node = path.join(root, "node");
  const codex = path.join(root, "codex");
  fs.symlinkSync(process.execPath, node);
  fs.writeFileSync(codex, "#!/usr/bin/env node\nconsole.log('codex-cli fixture');\n", { mode: 0o755 });
  const restricted = path.join(root, "empty");
  assert.equal(findSystemCodexInPath({ PATH: restricted }, "darwin"), undefined);
  const env = { PATH: macServicePath(restricted, node) };
  assert.equal(findSystemCodexInPath(env, "darwin"), codex);
  assert.equal(execFileSync(codex, ["--version"], { env, encoding: "utf8" }).trim(), "codex-cli fixture");
});
