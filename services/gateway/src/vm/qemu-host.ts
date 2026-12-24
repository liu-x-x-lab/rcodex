import { inspectQemuProcess, writeQemuIdentity, recoverQemuOrphans } from "./qemu-process-registry.js";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { access, lstat, mkdir, realpath, rename, rm, statfs } from "node:fs/promises";
import { constants } from "node:fs";
import net from "node:net";
import { freemem } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { ComputerUseError } from "../computer-use/computer-use-errors.js";
import { validComputerId } from "../computer-use/computer-action.js";
import type { QemuVmHost } from "./qemu-kvm-vm-runtime.js";
import type { CreateVmInput, VmCapabilities, VmResourceLimits } from "./vm-runtime.js";
const exec = promisify(execFile);
export interface QemuHostOptions {
  root: string; image: string; imageSha256: string;
  // 由 Task 4 的可信镜像清单与 virtio-serial 客户端提供；不能用配置布尔值伪造健康。
  agentHealth?: (socketPath: string, signal: AbortSignal) => Promise<boolean>;
  agentReady?: () => Promise<boolean>;
  closeAgent?: (vmId: string) => Promise<void>;
}
export class QemuHost implements QemuVmHost {
  private readonly processes = new Map<string, ChildProcess>();
  private reserved = 0;
  private readonly disks = new Map<string, number>();
  constructor(private readonly options: QemuHostOptions) {}
  async capabilities(): Promise<VmCapabilities["reason"] | undefined> {
    if (!this.options.agentHealth || this.options.agentReady && !await this.options.agentReady()) return "agent-missing";
    if (process.platform !== "linux" || process.arch !== "x64") return "host-unavailable";
    try {
      await access("/dev/kvm", constants.R_OK | constants.W_OK);
      await exec("qemu-system-x86_64", ["--version"], { timeout: 5000, maxBuffer: 4096 });
      await exec("qemu-img", ["--version"], { timeout: 5000, maxBuffer: 4096 });
      const root = await this.root();
      // 不盲目删除重启后来源未知的旧目录/进程，保留现场并阻止新建。
      try { await recoverQemuOrphans(root, new Set(this.disks.keys())); }
      catch { return "cleanup-pending"; }
    } catch { return "host-unavailable"; }
    if (!this.options.agentHealth || this.options.agentReady && !await this.options.agentReady()) return "agent-missing";
    try { await this.verifyImage(); } catch { return "image-invalid"; }
    return undefined;
  }
  private async root(): Promise<string> {
    const p = path.resolve(this.options.root);
    if (p === path.parse(p).root || /[,\r\n]/.test(p)) throw new Error("vm_root_invalid");
    await mkdir(p, { recursive: true, mode: 0o700 });
    if (await realpath(p) !== p || (await lstat(p)).isSymbolicLink()) throw new Error("vm_root_invalid");
    return p;
  }
  private async directory(id: string, exists = true): Promise<string> {
    if (!validComputerId(id)) throw new Error("vm_id_invalid");
    const p = path.join(await this.root(), id);
    if (exists && (await realpath(p) !== p || !(await lstat(p)).isDirectory())) throw new Error("vm_path_invalid");
    return p;
  }
  private async verifyImage(): Promise<void> {
    const image = path.resolve(this.options.image);
    if (!/^[a-f0-9]{64}$/.test(this.options.imageSha256) || (await lstat(image)).isSymbolicLink()
      || !(await lstat(image)).isFile()) throw new Error("vm_image_invalid");
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(image)) hash.update(chunk);
    if (hash.digest("hex") !== this.options.imageSha256) throw new Error("vm_image_invalid");
    const { stdout } = await exec("qemu-img", ["info", "--output=json", image], { timeout: 5000, maxBuffer: 16384 });
    const info = JSON.parse(stdout);
    if (info.format !== "qcow2" || info["backing-filename"] || !Number.isSafeInteger(info["virtual-size"]))
      throw new Error("vm_image_invalid");
  }
  async prepare(id: string, input: CreateVmInput, limits: VmResourceLimits): Promise<void> {
    // 加密 Browser Space 尚属后续依赖，禁止把登录态写到未加密的持久盘。
    if (input.persistentBrowserSpaceId) throw new ComputerUseError("COMPUTER_USE_UNAVAILABLE");
    const root = await this.root();
    if (freemem() < limits.memoryMiB * 1024 ** 2) throw new ComputerUseError("COMPUTER_USE_BUSY");
    const diskBytes = limits.diskGiB * 1024 ** 3;
    const free = await statfs(root);
    if (Number(free.bavail) * Number(free.bsize) < this.reserved + diskBytes)
      throw new ComputerUseError("COMPUTER_USE_BUSY");
    const dir = await this.directory(id, false);
    await mkdir(dir, { mode: 0o700 });
    this.disks.set(id, diskBytes); this.reserved += diskBytes;
    const image = path.resolve(this.options.image);
    const { stdout } = await exec("qemu-img", ["info", "--output=json", image], { timeout: 5000, maxBuffer: 16384 });
    if (JSON.parse(stdout)["virtual-size"] > diskBytes) throw new Error("vm_disk_quota");
    // 原盘仅作为 backing file；差分盘先写临时名，完成后同目录原子改名。
    await exec("qemu-img", ["create", "-f", "qcow2", "-F", "qcow2", "-b", image, path.join(dir, "disk.tmp")],
      { timeout: 15000, maxBuffer: 4096 });
    await rename(path.join(dir, "disk.tmp"), path.join(dir, "disk.qcow2"));
  }
  async start(id: string, limits: VmResourceLimits): Promise<void> {
    if (this.processes.has(id)) throw new Error("vm_already_running");
    const dir = await this.directory(id);
    if (Buffer.byteLength(path.join(dir, "agent.sock")) > 100) throw new Error("vm_socket_path_invalid");
    const args = ["-enable-kvm", "-cpu", "host", "-smp", String(limits.cpus), "-m", String(limits.memoryMiB),
      "-vga", "virtio", "-display", "none", "-monitor", "none", "-nic", "none", "-no-reboot",
      "-drive", `file=${path.join(dir, "disk.qcow2")},if=virtio,format=qcow2`,
      "-qmp", `unix:${path.join(dir, "qmp.sock")},server=on,wait=off`,
      "-device", "virtio-serial-pci", "-chardev", `socket,id=agent,path=${path.join(dir, "agent.sock")},server=on,wait=off`,
      "-device", "virtserialport,chardev=agent,name=org.rcodex.vm-agent"];
    const child = spawn("qemu-system-x86_64", args, { stdio: "ignore", shell: false });
    this.processes.set(id, child);
    await new Promise<void>((resolve, reject) => { child.once("spawn", resolve); child.once("error", reject); });
    await writeQemuIdentity(dir, await inspectQemuProcess(child.pid!, id, dir));
  }
  async health(id: string): Promise<boolean> {
    const child = this.processes.get(id);
    if (!child || child.exitCode !== null || child.signalCode !== null || !this.options.agentHealth) return false;
    const signal = AbortSignal.timeout(15000);
    return Promise.race([this.options.agentHealth(path.join(await this.directory(id), "agent.sock"), signal),
      new Promise<boolean>(resolve => signal.addEventListener("abort", () => resolve(false), { once: true }))]);
  }
  async pause(id: string): Promise<void> { await this.qmp(id, "stop"); }
  async resume(id: string): Promise<void> { await this.qmp(id, "cont"); }
  private async qmp(id: string, command: "stop" | "cont"): Promise<void> {
    const socketPath = path.join(await this.directory(id), "qmp.sock");
    await new Promise<void>((resolve, reject) => {
      const socket = net.createConnection(socketPath); let buffer = ""; let stage = 0;
      const timer = setTimeout(() => finish(new Error("qmp_timeout")), 5000);
      const finish = (error?: Error) => { clearTimeout(timer); socket.destroy(); error ? reject(error) : resolve(); };
      socket.on("error", () => finish(new Error("qmp_failed")));
      socket.on("end", () => finish(new Error("qmp_closed")));
      socket.on("data", chunk => {
        buffer += chunk.toString(); if (buffer.length > 16384) { finish(new Error("qmp_limit")); return; }
        let end: number;
        while ((end = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
          let message: Record<string, unknown>; try { message = JSON.parse(line); } catch { finish(new Error("qmp_invalid")); return; }
          if (message.error) { finish(new Error("qmp_error")); return; }
          if (stage === 0 && message.QMP) { stage = 1; socket.write('{"execute":"qmp_capabilities","id":"hello"}\n'); }
          else if (stage === 1 && message.id === "hello" && "return" in message) {
            stage = 2; socket.write(JSON.stringify({ execute: command, id: "action" }) + "\n");
          } else if (stage === 2 && message.id === "action" && "return" in message) finish();
        }
      });
    });
  }
  async stop(id: string): Promise<void> {
    const child = this.processes.get(id);
    if (!child) { await this.options.closeAgent?.(id); return; }
    if (child.exitCode !== null || child.signalCode !== null || !child.pid) {
      this.processes.delete(id); await this.options.closeAgent?.(id); return;
    }
    await new Promise<void>((resolve, reject) => {
      const kill = setTimeout(() => child.kill("SIGKILL"), 2000);
      const fail = setTimeout(() => { clearTimeout(kill); reject(new Error("vm_stop_failed")); }, 5000);
      child.once("exit", () => { clearTimeout(kill); clearTimeout(fail); resolve(); });
      child.kill("SIGTERM");
    });
    this.processes.delete(id);
    await this.options.closeAgent?.(id);
  }
  async cleanup(id: string): Promise<void> {
    if (this.processes.has(id)) throw new Error("vm_still_running");
    const dir = await this.directory(id, false);
    try { if (await realpath(dir) !== dir) throw new Error("vm_path_invalid"); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    await rm(dir, { recursive: true, force: true });
    this.reserved -= this.disks.get(id) ?? 0; this.disks.delete(id);
  }
}
