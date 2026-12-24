import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, symlink, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { QemuKvmVmRuntime, type QemuVmHost } from "./qemu-kvm-vm-runtime.js";
import { QemuHost } from "./qemu-host.js";
function setup() {
  let failing = ""; const calls: string[] = [], alarms: unknown[] = [];
  const call = async (name: string) => { calls.push(name); if (failing === name) throw new Error("TOPSECRET /host/path"); };
  const host: QemuVmHost = { capabilities: async () => undefined, prepare: async () => call("prepare"), start: async () => call("start"),
    health: async () => { await call("health"); return true; }, pause: async () => call("pause"), resume: async () => call("resume"),
    stop: async () => call("stop"), cleanup: async () => call("cleanup") };
  const runtime = new QemuKvmVmRuntime(host, true, {}, event => { alarms.push(event); });
  return { host, runtime, calls, alarms, fail: (name: string) => { failing = name; } };
}
test("默认关闭且v1缺执行器不可用", async () => {
  const f = setup(); const disabled = new QemuKvmVmRuntime(f.host); assert.equal((await disabled.capabilities()).reason, "disabled");
  const host = new QemuHost({ root: "/unused", image: "/unused", imageSha256: "x" });
  assert.equal(await host.capabilities(), "agent-missing");
  const runtime = new QemuKvmVmRuntime(host, true); await assert.rejects(() => runtime.create({ ownerId: "user-one" }), { code: "COMPUTER_USE_UNAVAILABLE" });
});
test("并发创建不超卖、暂停恢复、停止和销毁幂等", async () => {
  const f = setup(); const result = await Promise.allSettled([f.runtime.create({ ownerId: "user-one" }), f.runtime.create({ ownerId: "user-one" })]);
  assert.equal(result.filter(v => v.status === "fulfilled").length, 1);
  const vm = (result.find(v => v.status === "fulfilled") as PromiseFulfilledResult<Awaited<ReturnType<QemuKvmVmRuntime["create"]>>>).value;
  assert.equal((await f.runtime.start(vm.id)).status, "running");
  await f.runtime.pause(vm.id); await f.runtime.pause(vm.id); await f.runtime.resume(vm.id);
  await f.runtime.stop(vm.id); await f.runtime.stop(vm.id); await f.runtime.destroy(vm.id); await f.runtime.destroy(vm.id);
  assert.equal(f.calls.filter(v => v === "cleanup").length, 1);
  await f.runtime.create({ ownerId: "user-one" });
});
for (const failing of ["prepare", "start", "health", "pause", "resume"]) test(`异常路径 ${failing} 必须回收`, async () => {
  const f = setup(); if (failing === "prepare") { f.fail(failing); await assert.rejects(() => f.runtime.create({ ownerId: "user-one" })); }
  else {
    const vm = await f.runtime.create({ ownerId: "user-one" });
    if (["pause", "resume"].includes(failing)) await f.runtime.start(vm.id);
    if (failing === "resume") await f.runtime.pause(vm.id);
    f.fail(failing);
    await assert.rejects(() => failing === "pause" ? f.runtime.pause(vm.id) : failing === "resume" ? f.runtime.resume(vm.id) : f.runtime.start(vm.id), { message: "COMPUTER_USE_VM_FAILED" });
  }
  assert.ok(f.calls.includes("cleanup")); assert.equal(f.runtime.janitor.blocked, false);
});
test("回收失败告警并阻止下一台，重试成功才释放名额", async () => {
  const f = setup(); const vm = await f.runtime.create({ ownerId: "user-one" }); f.fail("cleanup");
  await assert.rejects(() => f.runtime.destroy(vm.id)); assert.equal(f.alarms.length, 1);
  assert.equal((await f.runtime.capabilities()).reason, "cleanup-pending");
  await assert.rejects(() => f.runtime.create({ ownerId: "user-two" }), { code: "COMPUTER_USE_BUSY" });
  assert.ok(!JSON.stringify(f.alarms).includes("TOPSECRET"));
  f.fail(""); await f.runtime.janitor.retry(); await f.runtime.create({ ownerId: "user-two" });
});
test("停止失败保留清理项，不能静默遗忘运行进程", async () => {
  const f = setup(); const vm = await f.runtime.create({ ownerId: "user-one" }); await f.runtime.start(vm.id); f.fail("stop");
  await assert.rejects(() => f.runtime.stop(vm.id)); assert.equal(f.runtime.janitor.blocked, true); assert.equal(f.calls.includes("cleanup"), false);
});
test("路径穿越和符号链接目录不能被清理", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "rcodex-vm-test-"));
  const outside = await mkdtemp(path.join(os.tmpdir(), "rcodex-vm-outside-"));
  try {
    const host = new QemuHost({ root, image: "unused", imageSha256: "x" });
    await symlink(outside, path.join(root, "vm-link"));
    await assert.rejects(() => host.cleanup("../outside")); await assert.rejects(() => host.cleanup("vm-link"));
    await mkdir(path.join(outside, "still-present"));
    await host.cleanup("vm-absent");
  } finally { await rm(root, { recursive: true, force: true }); await rm(outside, { recursive: true, force: true }); }
});

test("硬上限两台与运行时关闭共同约束创建", async () => {
  const f = setup(); const runtime = new QemuKvmVmRuntime(f.host, true, { maxConcurrent: 2 });
  await runtime.create({ ownerId: "user-one" }); await runtime.create({ ownerId: "user-two" });
  await assert.rejects(() => runtime.create({ ownerId: "user-three" }), { code: "COMPUTER_USE_BUSY" });
  await runtime.shutdown(); assert.equal(f.calls.filter(v => v === "cleanup").length, 2);
  await assert.rejects(() => runtime.create({ ownerId: "user-one" }), { code: "COMPUTER_USE_UNAVAILABLE" });
});

test("未接加密存储时拒绝持久空间，绝不删除或改写基础盘", async () => {
  const host = new QemuHost({ root: "/unused", image: "/unused-base", imageSha256: "x" });
  const { DEFAULT_VM_LIMITS } = await import("./vm-runtime.js");
  await assert.rejects(() => host.prepare("vm-one", { ownerId: "user-one", persistentBrowserSpaceId: "space-one" },
    DEFAULT_VM_LIMITS), { code: "COMPUTER_USE_UNAVAILABLE" });
});
