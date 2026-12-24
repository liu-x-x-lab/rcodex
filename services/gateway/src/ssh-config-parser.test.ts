import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { readSshCandidateHosts } from "./remote-nodes/ssh-config-parser.js";

test("SSH 候选只列出可用别名，单层展开 Include 并跳过环路和密钥", async (t) => {
  const home = await mkdtemp(path.join(os.tmpdir(), "rcodex-ssh-config-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const dir = path.join(home, ".ssh");
  const config = path.join(dir, "config");
  await mkdir(path.join(dir, "conf.d"), { recursive: true });
  await writeFile(config, [
    "Include conf.d/*.conf config conf.d/lab-signing.conf", "Host * dev-? !excluded", "  User ignored",
    "Host mini Mini-Alt", "  HostName=mini.example.test", "  User operator", "  Port 2222",
    '  IdentityFile "~/.ssh/conf.d/lab-signing.conf"', "  ProxyJump jump", "Match user ignored", "  User not-a-host",
  ].join("\n"));
  await writeFile(path.join(dir, "conf.d", "build.conf"), "Include nested\nHost build\n  HostName build.example.test\n");
  await writeFile(path.join(dir, "conf.d", "lab-signing.conf"), "Host should-not-read\n");
  await writeFile(path.join(dir, "nested"), "Host nested\n");
  const hosts = await readSshCandidateHosts(config, new Set(["mini"]), home);
  assert.deepEqual(hosts.map(({ alias }) => alias), ["build", "mini", "Mini-Alt"]);
  assert.deepEqual(hosts[1], {
    alias: "mini", alreadyImported: true, hostname: "mini.example.test", user: "operator", port: 2222,
    identityFile: "~/.ssh/conf.d/lab-signing.conf", proxyJump: "jump",
  });
  assert.deepEqual(await readSshCandidateHosts(path.join(dir, "missing")), []);
});
