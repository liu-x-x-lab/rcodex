import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { readFile, readlink, realpath, lstat, open, rename, rm, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { validComputerId } from "../computer-use/computer-action.js";
const exec = promisify(execFile);
export interface QemuProcessIdentity { version: 1; vmId: string; pid: number; bootId: string; startTicks: string; executable: string; argvSha256: string; uid: number; owner?: { pid: number; startTicks: string } }
export async function inspectQemuProcess(pid: number, vmId: string, dir: string): Promise<QemuProcessIdentity> {
  if (!Number.isSafeInteger(pid) || pid <= 1 || !validComputerId(vmId)) throw new Error("vm_process_invalid");
  const proc = `/proc/${pid}`;
  const [rawStat, cmdline, executable, bootId, owner] = await Promise.all([
    readFile(`${proc}/stat`, "utf8"), readFile(`${proc}/cmdline`), readlink(`${proc}/exe`),
    readFile("/proc/sys/kernel/random/boot_id", "utf8"), stat(proc),
  ]);
  const startTicks = rawStat.slice(rawStat.lastIndexOf(")") + 2).split(" ")[19];
  const args = cmdline.toString().split("\0");
  if (path.basename(executable) !== "qemu-system-x86_64" || owner.uid !== process.getuid?.()
    || !args.includes(`file=${path.join(dir, "disk.qcow2")},if=virtio,format=qcow2`)
    || !args.includes(`unix:${path.join(dir, "qmp.sock")},server=on,wait=off`) || !/^\d+$/.test(startTicks))
    throw new Error("vm_process_identity_mismatch");
  return { version: 1, vmId, pid, bootId: bootId.trim(), startTicks, executable,
    argvSha256: createHash("sha256").update(cmdline).digest("hex"), uid: owner.uid };
}
export async function writeQemuIdentity(dir: string, identity: QemuProcessIdentity): Promise<void> {
  const target = path.join(dir, "process.json"), temp = path.join(dir, "process.tmp");
  const self = await readFile("/proc/self/stat", "utf8");
  const owner = identity.owner ?? { pid: process.pid, startTicks: self.slice(self.lastIndexOf(")") + 2).split(" ")[19] };
  const fd = await open(temp, "wx", 0o600);
  try { await fd.writeFile(JSON.stringify({ ...identity, owner })); await fd.sync(); } finally { await fd.close(); }
  await rename(temp, target);
}
// pidfd锁定内核进程身份，复核后发信号；避免核验PID与kill之间被系统复用。
const STOP_VERIFIED = `import os,sys,json,hashlib,signal,select
v=json.loads(sys.argv[1]); p=v['pid']; fd=os.pidfd_open(p,0)
try:
 s=open('/proc/%d/stat'%p).read(); ticks=s[s.rfind(')')+2:].split()[19]
 cmd=open('/proc/%d/cmdline'%p,'rb').read()
 if (ticks!=v['startTicks'] or open('/proc/sys/kernel/random/boot_id').read().strip()!=v['bootId'] or os.readlink('/proc/%d/exe'%p)!=v['executable'] or hashlib.sha256(cmd).hexdigest()!=v['argvSha256'] or os.stat('/proc/%d'%p).st_uid!=v['uid']): raise RuntimeError('identity_mismatch')
 signal.pidfd_send_signal(fd,signal.SIGTERM,None,0)
 if not select.select([fd],[],[],2)[0]: signal.pidfd_send_signal(fd,signal.SIGKILL,None,0)
 if not select.select([fd],[],[],3)[0]: raise RuntimeError('stop_failed')
finally: os.close(fd)
`;
export async function stopVerifiedQemu(identity: QemuProcessIdentity): Promise<void> {
  await exec("python3", ["-c", STOP_VERIFIED, JSON.stringify(identity)], { timeout: 7000, maxBuffer: 4096 });
}
export interface OrphanRecoveryOps {
  inspect: typeof inspectQemuProcess; stop: typeof stopVerifiedQemu;
}
export async function recoverQemuOrphans(root: string, active: ReadonlySet<string>,
  ops: OrphanRecoveryOps = { inspect: inspectQemuProcess, stop: stopVerifiedQemu }): Promise<void> {
  const entries = await readdir(root);
  if (entries.length > 2) throw new Error("vm_unknown_resources");
  for (const id of entries) {
    if (active.has(id)) continue;
    if (!validComputerId(id)) throw new Error("vm_unknown_resources");
    const dir = path.join(root, id);
    if (await realpath(dir) !== dir || !(await lstat(dir)).isDirectory()) throw new Error("vm_path_invalid");
    const file = path.join(dir, "process.json"), metadata = await lstat(file);
    if (!metadata.isFile() || metadata.isSymbolicLink() || metadata.size > 4096 || (metadata.mode & 0o077)) throw new Error("vm_identity_invalid");
    const identity = JSON.parse(await readFile(file, "utf8")) as QemuProcessIdentity;
    if (identity.version !== 1 || identity.vmId !== id || !Number.isSafeInteger(identity.pid) || identity.pid <= 1) throw new Error("vm_identity_invalid");
    const boot = (await readFile("/proc/sys/kernel/random/boot_id", "utf8")).trim();
    if (identity.bootId === boot) {
      if (!identity.owner || !Number.isSafeInteger(identity.owner.pid) || identity.owner.pid <= 1) throw new Error("vm_owner_unknown");
      try {
        const owner = await readFile(`/proc/${identity.owner.pid}/stat`, "utf8");
        if (owner.slice(owner.lastIndexOf(")") + 2).split(" ")[19] === identity.owner.startTicks) throw new Error("vm_owner_active");
      } catch (error) { if ((error as Error).message === "vm_owner_active" || (error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
      try {
        const observed = await ops.inspect(identity.pid, id, dir);
        const { owner: _owner, ...expected } = identity;
        const { owner: _observedOwner, ...actual } = observed;
        if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error("vm_identity_mismatch");
        await ops.stop(identity);
      } catch (error) {
        // 只有明确进程已不存在才允许删盘；PID复用/权限不明保留现场。
        try { await lstat(`/proc/${identity.pid}`); }
        catch (missing) { if ((missing as NodeJS.ErrnoException).code === "ENOENT") { await rm(dir, { recursive: true, force: true }); continue; } }
        throw error;
      }
    }
    await rm(dir, { recursive: true, force: true });
  }
}
