export { runGuestAgent } from "./guest-agent-main.js";
import { lstat, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { VirtioSerialTransport } from "./virtio-serial-transport.js";
import { VmAgentClient } from "./vm-agent-client.js";
import { validComputerId } from "../computer-use/computer-action.js";
import { ComputerUseError } from "../computer-use/computer-use-errors.js";
// 执行器由独立镜像携带；本机只连接已验证的任务私有Unix socket，不向来宾执行Shell。
export class VmAgentLauncher {
  private readonly clients = new Map<string, { client: VmAgentClient; transport: VirtioSerialTransport; sessionId: string }>();
  constructor(private readonly root: string) {}
  async manifestReady(file: string, imageSha256: string): Promise<boolean> {
    try {
      const stat = await lstat(file);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 4096 || (stat.mode & 0o022)) return false;
      const manifest = JSON.parse(await readFile(file, "utf8"));
      return manifest.version === 1 && manifest.agentProtocol === 1 && manifest.transport === "virtio-serial"
        && manifest.imageSha256 === imageSha256 && manifest.browserInteractive === true;
    } catch { return false; }
  }
  async client(vmId: string, sessionId: string): Promise<VmAgentClient> {
    if (!validComputerId(vmId) || !validComputerId(sessionId)) throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
    const existing = this.clients.get(vmId); if (existing) return new VmAgentClient(existing.transport, { width: 1280, height: 900 }, sessionId, existing.sessionId);
    if (this.clients.size >= 2) throw new ComputerUseError("COMPUTER_USE_BUSY");
    const socket = path.join(path.resolve(this.root), vmId, "agent.sock");
    // 连接前校验私有目录；来宾不能把此路径替换为宿主任意文件。
    const dir = path.dirname(socket);
    if (await realpath(dir) !== dir || (await lstat(dir)).isSymbolicLink()) throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
    const transport = new VirtioSerialTransport(socket, sessionId);
    const client = new VmAgentClient(transport, { width: 1280, height: 900 }, sessionId);
    this.clients.set(vmId, { client, transport, sessionId }); return client;
  }
  async health(socket: string, signal: AbortSignal): Promise<boolean> {
    const vmId = path.basename(path.dirname(socket));
    const sessionId = createHash("sha256").update(vmId).digest("hex");
    // 会话ID由VM唯一身份派生，健康检查与后续动作复用同一通道凭据。
    const existing = this.clients.get(vmId);
    return (existing?.client ?? await this.client(vmId, sessionId)).health(signal);
  }
  async close(vmId: string): Promise<void> { await this.clients.get(vmId)?.transport.close(); this.clients.delete(vmId); }
  async shutdown(): Promise<void> { for (const id of this.clients.keys()) await this.close(id); }
}
