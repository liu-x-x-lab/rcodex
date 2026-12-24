import { open } from "node:fs/promises";
import { VmAgentServer } from "./agent-server.js";
import { GuestBrowserDriver } from "./guest-browser-driver.js";
import { GuestX11BrowserDriver } from "./guest-x11-driver.js";
// 仅由来宾systemd启动；固定virtio设备，禁止从参数传入宿主路径或命令。
export async function runGuestAgent(): Promise<void> {
  const driver = process.env.RCODEX_VM_DRIVER === "cdp" ? new GuestBrowserDriver() : new GuestX11BrowserDriver();
  const server = new VmAgentServer(driver, { width: 1280, height: 900 });
  const port = await open("/dev/virtio-ports/org.rcodex.vm-agent", "r+");
  let buffer = Buffer.alloc(0);
  try {
    await driver.start();
    const chunk = Buffer.alloc(16384);
    for (;;) {
      const { bytesRead } = await port.read(chunk, 0, chunk.length, null);
      if (!bytesRead) break;
      if (buffer.length + bytesRead > 64 * 1024) throw new Error("agent_input_limit");
      buffer = Buffer.concat([buffer, chunk.subarray(0, bytesRead)]);
      let end: number;
      while ((end = buffer.indexOf(10)) >= 0) {
        const line = buffer.subarray(0, end); buffer = buffer.subarray(end + 1);
        const response = await server.handle(JSON.parse(line.toString()));
        if (response) {
          const raw = Buffer.from(JSON.stringify(response) + "\n");
          if (raw.length > 2 * 1024 * 1024) throw new Error("agent_frame_limit");
          let offset = 0; while (offset < raw.length) offset += (await port.write(raw, offset, raw.length - offset, null)).bytesWritten;
        }
      }
    }
  } finally { await server.close(); await port.close(); buffer = Buffer.alloc(0); }
}
