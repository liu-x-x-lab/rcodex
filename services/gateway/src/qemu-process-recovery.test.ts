import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, stat, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { recoverQemuOrphans, writeQemuIdentity, inspectQemuProcess, type QemuProcessIdentity } from "./vm/qemu-process-registry.js";
async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), "cu-orphan-")), id = "vm-one", dir = path.join(root, id); await mkdir(dir);
  const identity: QemuProcessIdentity = { version: 1, vmId: id, pid: process.pid,
    bootId: (await readFile("/proc/sys/kernel/random/boot_id", "utf8")).trim(), startTicks: "123", executable: "/usr/bin/qemu-system-x86_64", argvSha256: "a".repeat(64), uid: process.getuid!(), owner: { pid: 2147483647, startTicks: "0" } };
  return { root, id, dir, identity };
}
test("只回收身份全部匹配的旧VM，回收临时盘但不触碰其他路径", async () => {
  const f = await fixture(); let stopped = 0;
  try {
    await writeQemuIdentity(f.dir, f.identity);
    await recoverQemuOrphans(f.root, new Set(), { inspect: async () => f.identity, stop: async () => { stopped++; } });
    assert.equal(stopped, 1); await assert.rejects(() => stat(f.dir), { code: "ENOENT" });
  } finally { await rm(f.root, { recursive: true, force: true }); }
});
test("PID复用、身份不符或身份文件缺失时保留现场且禁止继续", async () => {
  const f = await fixture(); let stopped = 0;
  try {
    await assert.rejects(() => recoverQemuOrphans(f.root, new Set()));
    await writeQemuIdentity(f.dir, f.identity);
    await assert.rejects(() => recoverQemuOrphans(f.root, new Set(), { inspect: async () => ({ ...f.identity, startTicks: "456" }), stop: async () => { stopped++; } }));
    assert.equal(stopped, 0); assert.ok((await stat(f.dir)).isDirectory());
    await assert.rejects(() => inspectQemuProcess(process.pid, f.id, f.dir));
  } finally { await rm(f.root, { recursive: true, force: true }); }
});
