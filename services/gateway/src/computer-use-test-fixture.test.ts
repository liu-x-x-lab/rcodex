import { Readable } from "node:stream";
import type { GatewayHttpRequestContext } from "./routes/gateway-route-context.js";
import { ComputerUseService, type ComputerUseServiceDeps } from "./computer-use/computer-use-service.js";
import { createComputerUseRoutes } from "./routes/computer-use-routes.js";
import { VmStreamService } from "./vm/vm-stream-service.js";
import { SessionStore } from "./session-store.js";
import { ApprovalStore } from "./approval-store.js";
import type { RemoteSession } from "./session.js";
import type { VmRuntime } from "./vm/vm-runtime.js";
import { vmLimits } from "./vm/vm-runtime.js";
import type { VmExecutor } from "./vm/vm-agent-client.js";
export function computerFixture(
  executorOverrides: Partial<VmExecutor> = {},
  serviceOverrides: Partial<ComputerUseServiceDeps> = {},
) {
  const store = new SessionStore([{ id: "gateway-one" }, { id: "gateway-two" }] as RemoteSession[]);
  let destroyed = 0, created = 0, frameSeq = 0;
  const actions: unknown[] = [];
  const runtime: VmRuntime = {
    capabilities: async () => ({ available: true, backend: "qemu-kvm", maxConcurrent: 2, transport: "virtio-serial" }),
    create: async () => ({ id: `vm-${++created}`, status: "created", persistent: false }),
    start: async id => ({ id, status: "running", persistent: false }), pause: async () => {}, resume: async () => {},
    stop: async () => {}, destroy: async () => { destroyed++; },
  };
  const approvals = new ApprovalStore();
  const service = new ComputerUseService({ runtime, enabled: true, limits: vmLimits({ maxConcurrent: 2 }), store,
    approvals, publisher: { emitApprovalRequested: () => {}, emitApprovalResolved: () => {} },
    canAccess: (owner, id) => owner === "user-one" && id === "gateway-one" || owner === "user-two" && id === "gateway-two",
    executorFactory: async (_vm, sessionId) => ({ health: async () => true, execute: async action => { actions.push(action); },
      screenshot: async () => ({ type: "screen-frame", sessionId, seq: ++frameSeq, width: 1280, height: 900,
        format: "jpeg", dataBase64: "YWJj" }), ...executorOverrides }), onCleanupFailure: () => {},
    ...serviceOverrides,
  });
  const streams = new VmStreamService(service);
  const route = createComputerUseRoutes(service, streams, ctx => ctx.req.headers["x-test-user"] as string);
  const request = async (pathname: string, method = "GET", body?: unknown, owner = "user-one", authorized = true) => {
    const req = Readable.from(body === undefined ? [] : [JSON.stringify(body)]) as unknown as GatewayHttpRequestContext["req"];
    req.headers = { "x-test-user": owner }; const headers: Record<string, string> = {};
    let status = 0, data = "";
    const res = { setHeader: (k: string, v: string) => { headers[k.toLowerCase()] = v; },
      writeHead: (s: number, h?: Record<string, string>) => { status = s; Object.assign(headers, h); },
      end: (d: string) => { data = d; } } as unknown as GatewayHttpRequestContext["res"];
    await route({ req, res, pathname, method, authorizedAsUser: authorized, authorizedAsBoard: false,
      url: pathname, requestUrl: new URL(pathname, "http://localhost") });
    return { status, body: JSON.parse(data), headers };
  };
  const create = (gatewaySessionId = "gateway-one", owner = "user-one") => request("/computer-use/sessions", "POST",
    { gatewaySessionId, prompt: "测试任务", providerId: "test-provider", model: "test-model",
      networkPolicy: { allowedHosts: [] }, persistentBrowserSpaceId: null }, owner);
  const peer = (id: string, owner = "user-one") => {
    const messages: any[] = [], closes: number[] = [];
    const connection = streams.open(owner, id, { send: raw => messages.push(JSON.parse(raw)), close: code => closes.push(code), bufferedBytes: () => 0 });
    return { ...connection, messages, closes };
  };
  return { service, streams, store, approvals, request, create, peer, actions, destroyed: () => destroyed };
}
