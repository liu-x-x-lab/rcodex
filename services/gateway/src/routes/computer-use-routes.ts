import type { GatewayHttpRequestContext } from "./gateway-route-context.js";
import { readJsonBody } from "../http-json-body.js";
import { exactKeys, record, validComputerId } from "../computer-use/computer-action.js";
import { ComputerUseError, computerUseErrorResponse } from "../computer-use/computer-use-errors.js";
import { validTaskBotOrThreadId, type ComputerUseService } from "../computer-use/computer-use-service.js";
import type { VmStreamService } from "../vm/vm-stream-service.js";
import type { VncProxyService } from "../vm/vnc-proxy-service.js";
import { writeJson } from "./gateway-http-utils.js";

export function createComputerUseRoutes(
  service: ComputerUseService,
  streams: VmStreamService,
  owner: (ctx: GatewayHttpRequestContext) => string | undefined,
  vncProxy?: VncProxyService,
) {
  return async (ctx: GatewayHttpRequestContext): Promise<boolean> => {
    const approvalRoute = /^\/sessions\/([A-Za-z0-9_-]{3,128})\/approvals\/([A-Za-z0-9_-]{3,128})\/resolve$/.exec(ctx.pathname);
    if (!ctx.pathname.startsWith("/computer-use") && !approvalRoute) return false;
    const { req, res, pathname, method } = ctx;
    res.setHeader("Cache-Control", "no-store");
    const ownerId = ctx.authorizedAsUser ? owner(ctx) : undefined;
    if (!ownerId) { writeJson(res, 401, { error: "unauthorized" }); return true; }
    try {
      if (approvalRoute) {
        const approval = service.humanApproval(ownerId, approvalRoute[1], approvalRoute[2]);
        if (!approval) return false;
        if (method !== "POST" || approval.status !== "pending") throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
        const body = await readJsonBody(req, 1024);
        if (!record(body) || !["approved", "rejected"].includes(String(body.decision))) throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
        if (body.decision === "rejected") writeJson(res, 200, { approval: await service.rejectHuman(ownerId, approval.itemId!, approval.id) });
        else {
          const session = service.get(ownerId, approval.itemId!).session;
          const lease = await session.takeover(ownerId);
          try {
            if (streams.hasConnection(ownerId, approval.itemId!) || !vncProxy?.hasOwnerConnection(ownerId, approval.itemId!)) {
              streams.bindLease(ownerId, approval.itemId!, lease.leaseId);
            }
          } catch (error) { await session.revokeInput(); throw error; }
          writeJson(res, 200, { ...session.snapshot(), lease });
        }
        return true;
      }
      if (pathname === "/computer-use/capabilities" && method === "GET") {
        writeJson(res, 200, await service.capabilities()); return true;
      }
      if (pathname === "/computer-use/sessions" && method === "POST") {
        writeJson(res, 201, await service.create(ownerId, await readJsonBody(req, 64 * 1024))); return true;
      }
      if (pathname === "/computer-use/sessions/active" && method === "GET") {
        const gatewaySessionId = ctx.requestUrl.searchParams.get("gatewaySessionId")?.trim() || undefined;
        const taskBotId = ctx.requestUrl.searchParams.get("taskBotId")?.trim() || undefined;
        const threadId = ctx.requestUrl.searchParams.get("threadId")?.trim() || undefined;
        if (Boolean(gatewaySessionId) === Boolean(taskBotId) || (threadId && !taskBotId)) {
          throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
        }
        if (gatewaySessionId) {
          if (!validComputerId(gatewaySessionId)) throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
          writeJson(res, 200, { session: service.getActive(ownerId, gatewaySessionId) });
          return true;
        }
        if (!validTaskBotOrThreadId(taskBotId) || (threadId !== undefined && !validTaskBotOrThreadId(threadId))) {
          throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
        }
        writeJson(res, 200, { session: await service.getActiveByTaskBot(ownerId, taskBotId, threadId) });
        return true;
      }
      const clearStateMatch = /^\/computer-use\/taskbots\/([A-Za-z0-9_-]{2,128})\/browser-state$/.exec(pathname);
      if (clearStateMatch) {
        if (method !== "DELETE") throw new ComputerUseError("COMPUTER_USE_NOT_FOUND");
        const taskBotId = clearStateMatch[1];
        if (!validTaskBotOrThreadId(taskBotId)) throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
        try {
          await service.clearTaskBotBrowserState(ownerId, taskBotId);
          writeJson(res, 200, { cleared: true, taskBotId });
        } catch (error) {
          if (error instanceof ComputerUseError && error.code === "COMPUTER_USE_BUSY") {
            writeJson(res, 409, { error: "COMPUTER_USE_BUSY" });
            return true;
          }
          throw error;
        }
        return true;
      }
      const match = /^\/computer-use\/sessions\/([A-Za-z0-9_-]{3,128})(?:\/(start|takeover|stop|vnc\/bind-lease|lease\/(?:renew|release)))?$/.exec(pathname);
      if (!match || !validComputerId(match[1])) throw new ComputerUseError("COMPUTER_USE_NOT_FOUND");
      const id = match[1], action = match[2], h = service.get(ownerId, id);
      if (!action && method === "GET") { writeJson(res, 200, h.session.snapshot()); return true; }
      if (!action && method === "DELETE") { await service.remove(ownerId, id); writeJson(res, 200, { sessionId: id, deleted: true }); return true; }
      if (method !== "POST") throw new ComputerUseError("COMPUTER_USE_NOT_FOUND");
      if (action === "start") await service.start(ownerId, id);
      else if (action === "stop") await h.session.finish();
      else if (action === "takeover") {
        const lease = await h.session.takeover(ownerId);
        try {
          if (streams.hasConnection(ownerId, id) || !vncProxy?.hasOwnerConnection(ownerId, id)) {
            streams.bindLease(ownerId, id, lease.leaseId);
          }
        } catch (error) { await h.session.revokeInput(); throw error; }
        writeJson(res, 200, { ...h.session.snapshot(), lease }); return true;
      } else if (action === "vnc/bind-lease") {
        if (!vncProxy) throw new ComputerUseError("COMPUTER_USE_UNAVAILABLE");
        const body = await readJsonBody(req, 1024);
        if (!record(body) || !Object.keys(body).every((k) => k === "leaseId" || k === "vncConnectionId")
          || !validComputerId(body.leaseId)
          || (body.vncConnectionId !== undefined && !validComputerId(body.vncConnectionId))) {
          throw new ComputerUseError("COMPUTER_USE_LEASE_INVALID");
        }
        const bound = vncProxy.bindLease(
          ownerId,
          id,
          body.leaseId,
          typeof body.vncConnectionId === "string" ? body.vncConnectionId : undefined,
        );
        writeJson(res, 200, { bound: true, sessionId: id, vncConnectionId: bound.vncConnectionId });
        return true;
      } else if (action === "lease/renew" || action === "lease/release") {
        const body = await readJsonBody(req, 1024);
        if (!record(body) || !exactKeys(body, ["leaseId"]) || !validComputerId(body.leaseId)) throw new ComputerUseError("COMPUTER_USE_LEASE_INVALID");
        if (action === "lease/renew") { writeJson(res, 200, h.session.renew(ownerId, body.leaseId)); return true; }
        await h.session.release(ownerId, body.leaseId);
      } else throw new ComputerUseError("COMPUTER_USE_NOT_FOUND");
      writeJson(res, 200, h.session.snapshot());
    } catch (error) {
      const response = computerUseErrorResponse(error); writeJson(res, response.status, response.body);
    }
    return true;
  };
}
