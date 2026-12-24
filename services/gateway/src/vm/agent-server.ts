import { timingSafeEqual } from "node:crypto";
import { record, exactKeys, validComputerId, type DisplaySize, type ComputerAction } from "../computer-use/computer-action.js";
import { parseVmAgentRequest } from "./agent-protocol.js";
import { ComputerUseError } from "../computer-use/computer-use-errors.js";
const PERSISTENT_SPACE_ID_RE = /^bot-[A-Za-z0-9][A-Za-z0-9_-]{1,96}$/;
export interface GuestActionDriver {
  health(): Promise<boolean>;
  execute(action: ComputerAction): Promise<unknown>;
  stop(): Promise<void>;
  initialize?(initialUrl: string, options?: { persistentBrowserSpaceId?: string; incognito?: boolean }): Promise<void>;
  clearProfile?(spaceId: string): Promise<void>;
}
// 来宾执行器不提供JS、Shell、路径或任意CDP；只收经过白名单解析的结构化动作。
export class VmAgentServer {
  private binding?: { token: string; sessionId: string; expiresAt: number; seq: number };
  private busy = false;
  private dead = false;
  constructor(private readonly driver: GuestActionDriver, private readonly display: DisplaySize, private readonly now = Date.now,
    private readonly transport: "virtio-serial" | "ssh-stdio" = "virtio-serial") {}
  async handle(raw: unknown): Promise<unknown | undefined> {
    const fail = async (): Promise<never> => { this.dead = true; this.binding = undefined; await this.driver.stop(); throw new ComputerUseError("COMPUTER_USE_VM_FAILED"); };
    if (this.dead || this.busy) return fail();
    if (!this.binding) {
      if (this.transport === "ssh-stdio" && record(raw) && raw.type === "clear-profile") {
        if (!exactKeys(raw, ["version", "type", "persistentBrowserSpaceId"])
          || raw.version !== 1
          || typeof raw.persistentBrowserSpaceId !== "string"
          || !PERSISTENT_SPACE_ID_RE.test(raw.persistentBrowserSpaceId)
          || !this.driver.clearProfile) {
          return fail();
        }
        this.busy = true;
        try {
          await this.driver.clearProfile(raw.persistentBrowserSpaceId);
          // 单次维护指令执行后锁定通道，阻止同一 stdio 会话继续执行 bind 或后续动作。
          this.dead = true;
          return { version: 1, type: "clear-profile", ok: true };
        } catch {
          return await fail();
        } finally {
          this.busy = false;
        }
      }
      const keys = ["version", "type", "sessionId", "token", "expiresAt"];
      if (this.transport === "ssh-stdio" && record(raw)) {
        if (typeof raw.initialUrl === "string") keys.push("initialUrl");
        if (typeof raw.persistentBrowserSpaceId === "string") keys.push("persistentBrowserSpaceId");
        if (typeof raw.incognito === "boolean") keys.push("incognito");
      }
      if (!record(raw) || !exactKeys(raw, keys) || raw.version !== 1 || raw.type !== "bind"
        || !validComputerId(raw.sessionId) || typeof raw.token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(raw.token)
        || !Number.isSafeInteger(raw.expiresAt) || Number(raw.expiresAt) <= this.now()
        || Number(raw.expiresAt) > this.now() + 30 * 60_000) return fail();
      const initialUrl = typeof raw.initialUrl === "string" ? raw.initialUrl : "about:blank";
      if (!/^https?:\/\/[A-Za-z0-9.-]{1,253}(?::\d{1,5})?(?:[/?#][^\r\n]*)?$/.test(initialUrl) && initialUrl !== "about:blank") return fail();
      const persistentBrowserSpaceId = typeof raw.persistentBrowserSpaceId === "string" ? raw.persistentBrowserSpaceId : undefined;
      if (persistentBrowserSpaceId !== undefined && !PERSISTENT_SPACE_ID_RE.test(persistentBrowserSpaceId)) return fail();
      const incognito = raw.incognito === true;
      this.binding = { token: raw.token, sessionId: raw.sessionId, expiresAt: Number(raw.expiresAt), seq: 0 };
      this.busy = true;
      try {
        const initOpts = (persistentBrowserSpaceId && !incognito) || incognito
          ? {
              ...(persistentBrowserSpaceId && !incognito ? { persistentBrowserSpaceId } : {}),
              ...(incognito ? { incognito: true } : {}),
            }
          : undefined;
        await (initOpts ? this.driver.initialize?.(initialUrl, initOpts) : this.driver.initialize?.(initialUrl));
      }
      catch { return await fail(); }
      finally { this.busy = false; }
      return undefined;
    }
    this.busy = true;
    try {
      const request = parseVmAgentRequest(raw, this.display), binding = this.binding;
      if (this.now() >= binding.expiresAt || request.sessionId !== binding.sessionId || request.seq !== binding.seq + 1
        || !timingSafeEqual(Buffer.from(request.token), Buffer.from(binding.token))) return await fail();
      binding.seq = request.seq;
      let result = request.operation === "health" ? { ready: await this.driver.health(), transport: this.transport }
        : await this.driver.execute(request.action!);
      if (request.action?.type === "screenshot" || request.action?.type === "zoom") {
        if (!record(result)) return await fail();
        result = { ...result, type: "screen-frame", sessionId: binding.sessionId, seq: request.seq };
      }
      if (this.dead) return undefined;
      return { version: 1, sessionId: binding.sessionId, token: binding.token, seq: request.seq, ok: true, result: result ?? null };
    } catch { return await fail(); }
    finally { this.busy = false; }
  }
  async close(): Promise<void> { this.dead = true; this.binding = undefined; await this.driver.stop(); }
}
