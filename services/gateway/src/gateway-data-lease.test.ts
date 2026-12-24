import assert from "node:assert/strict";
import { mkdtemp, rm, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { acquireGatewayDataLease, GatewayDataInUseError } from "./gateway-data-lease.js";

test("不同路径指向同一 Gateway 数据目录时只允许一个写入者", async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "rcodex-data-lease-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  const directory = path.join(root, "data");
  const alias = path.join(root, "alias");
  const owner = await acquireGatewayDataLease(directory);
  try {
    await symlink(directory, alias, process.platform === "win32" ? "junction" : "dir");
    await assert.rejects(acquireGatewayDataLease(alias), GatewayDataInUseError);
    const independent = await acquireGatewayDataLease(path.join(root, "independent"));
    independent.close();
  } finally {
    owner.close();
  }
  const replacement = await acquireGatewayDataLease(alias);
  replacement.close();
});
