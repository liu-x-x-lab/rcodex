import { once } from "node:events";
import type { Readable, Writable } from "node:stream";
import { VmAgentServer, type GuestActionDriver } from "./agent-server.js";
import { VM_AGENT_MAX_MESSAGE_BYTES } from "./agent-protocol.js";

// 标准输出只传协议帧，逐条处理并等待下游排空；采用流动模式监听断链，防止输入关闭后继续写回残留帧。
export async function serveStdio(input: Readable, output: Writable, driver: GuestActionDriver) {
  const server = new VmAgentServer(driver, { width: 1280, height: 900 }, Date.now, "ssh-stdio");
  let rest: Buffer = Buffer.alloc(0);
  let inputEnded = false;
  let disconnected = false;
  let processing = false;
  let settled = false;
  let pendingError: unknown;
  let closing: Promise<void> | undefined;
  const disconnectAbort = new AbortController();

  const closeServer = () => {
    if (!closing) closing = server.close().catch(() => {});
    return closing;
  };

  await new Promise<void>((resolve, reject) => {
    const finish = (err?: unknown) => {
      if (settled) return;
      settled = true;
      input.off("data", onData);
      input.off("end", onEnd);
      input.off("close", onDisconnect);
      input.off("error", onInputError);
      output.off("close", onDisconnect);
      output.off("error", onDisconnect);
      void closeServer().then(
        () => (err !== undefined ? reject(err) : resolve()),
        (closeErr) => reject(err ?? closeErr),
      );
    };

    const onDisconnect = () => {
      if (disconnected) return;
      disconnected = true;
      disconnectAbort.abort();
      void closeServer();
      if (!processing) finish(pendingError ?? (rest.length ? new Error("agent_incomplete") : undefined));
    };

    const onEnd = () => {
      inputEnded = true;
      onDisconnect();
    };

    const onInputError = (err: unknown) => {
      if (pendingError === undefined) pendingError = err;
      onDisconnect();
    };

    const processQueue = async () => {
      if (processing) return;
      processing = true;
      try {
        while (!disconnected) {
          const end = rest.indexOf(10);
          if (end < 0) break;
          if (end > 65536) throw new Error("agent_input_limit");
          const rawLine = rest.subarray(0, end).toString();
          rest = rest.subarray(end + 1);
          let response: unknown;
          try {
            response = await server.handle(JSON.parse(rawLine));
          } catch (error) {
            if (disconnected) break;
            throw error;
          }
          if (disconnected || !response) continue;
          const line = Buffer.from(JSON.stringify(response) + "\n");
          if (line.length > VM_AGENT_MAX_MESSAGE_BYTES) throw new Error("agent_frame_limit");
          if (disconnected || output.destroyed || output.writableEnded) break;
          if (!output.write(line)) {
            try {
              await once(output, "drain", { signal: disconnectAbort.signal });
            } catch (error) {
              if (disconnected) break;
              throw error;
            }
          }
        }
        processing = false;
        if (pendingError !== undefined) {
          finish(pendingError);
        } else if (disconnected || inputEnded) {
          finish(rest.length ? new Error("agent_incomplete") : undefined);
        }
      } catch (err) {
        processing = false;
        finish(err);
      }
    };

    const onData = (chunk: Buffer | string) => {
      if (disconnected || settled) return;
      const bytes = Buffer.from(chunk);
      const newline = bytes.indexOf(10);
      const lineHeadLength = newline < 0 ? bytes.length : newline;
      if (rest.length + lineHeadLength > 65536 || rest.length + bytes.length > 256 * 1024) {
        pendingError = new Error("agent_input_limit");
        onDisconnect();
        return;
      }
      rest = Buffer.concat([rest, bytes]);
      void processQueue();
    };

    input.on("data", onData);
    input.on("end", onEnd);
    input.on("close", onDisconnect);
    input.on("error", onInputError);
    output.on("close", onDisconnect);
    output.on("error", onDisconnect);

    if (input.destroyed || input.readableEnded || output.destroyed || output.writableEnded) {
      onDisconnect();
    }
  });
}
