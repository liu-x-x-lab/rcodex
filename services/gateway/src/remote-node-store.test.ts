import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { sshTargetArgs } from "./remote-nodes/remote-node-ssh.js";
import { RemoteNodeStore } from "./remote-nodes/remote-node-store.js";
import { MAX_REMOTE_NODES, toRemoteNodeSummary } from "./remote-nodes/types.js";

test("节点配置原子持久化，保持权限并通过摘要隐藏凭据", (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "rcodex-node-store-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new RemoteNodeStore(dir);
  const created = store.create({ id: "lab-node", sshHost: "lab", identityFile: "/tmp/my ssh identity" });
  assert.equal(created.remotePort, 8787);
  assert.equal(created.autoStartRemoteGateway, true);
  assert.match(created.remoteToken, /^[a-f0-9]{64}$/);
  const { hasRemoteToken, ...summary } = toRemoteNodeSummary(created, { status: "disconnected" });
  assert.equal(hasRemoteToken, true);
  assert.equal("remoteToken" in summary, false);
  assert.equal("identityFile" in summary, false);
  assert.equal(JSON.stringify(summary).includes(created.remoteToken), false);
  assert.deepEqual(sshTargetArgs(created), ["-i", "/tmp/my ssh identity", "--", "lab"]);
  const updated = store.update(created.id, { name: "Lab node", remoteToken: "", remotePort: 9876 });
  assert.equal(updated.remoteToken, created.remoteToken);
  assert.equal(updated.createdAt, created.createdAt);
  assert.deepEqual(new RemoteNodeStore(dir).get(created.id), updated);
  assert.deepEqual(readdirSync(dir), ["remote-nodes.json"]);
  if (process.platform !== "win32") assert.equal(statSync(path.join(dir, "remote-nodes.json")).mode & 0o777, 0o600);
  store.delete(created.id);
  assert.deepEqual(new RemoteNodeStore(dir).list(), []);
});

test("节点配置拒绝非法主机参数、保留 ID 和超量节点", (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "rcodex-node-limit-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new RemoteNodeStore(dir);
  for (const sshHost of ["-invalid", "lab with spaces", "lab\n", "lab;invalid"]) {
    assert.throws(() => store.create({ sshHost }), { code: "remote_node_invalid_config" });
  }
  assert.throws(() => store.create({ sshHost: "lab", remotePort: 1023 }), { code: "remote_node_invalid_config" });
  assert.throws(() => store.create({ sshHost: "lab", id: "local" }), { code: "remote_node_invalid_id" });
  for (let index = 0; index < MAX_REMOTE_NODES; index++) store.create({ id: `node-${index}`, sshHost: `lab-${index}` });
  assert.equal(new RemoteNodeStore(dir).list().length, MAX_REMOTE_NODES);
  assert.throws(() => store.create({ sshHost: "overflow" }), { code: "remote_node_limit_reached" });
});
