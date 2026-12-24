import { normalizeBoardId } from "../board-device.js";
import { readJsonBody } from "../http-json-body.js";
import { hasString, isRecord, writeJson } from "./gateway-http-utils.js";
import type { GatewayHttpRequestContext, GatewayRouteDeps } from "./gateway-route-context.js";

/** 处理 ESP32 桌面看板设备列表、偏好设置、配对绑定与撤销路由。 */
export async function handleBoardRoutes(
  ctx: GatewayHttpRequestContext,
  deps: GatewayRouteDeps,
): Promise<boolean> {
  const { req, res, pathname, method, authorizedAsUser } = ctx;

  if (method === "GET" && pathname === "/boards") {
    writeJson(res, 200, {
      devices: deps.boardDeviceStore.listDevices(),
    });
    return true;
  }

  if (method === "GET" && pathname === "/boards/preferences") {
    // 兼容旧版未升级客户端：已下线看板天气配置，返回空对象且不读盘/不请求外网。
    writeJson(res, 200, {});
    return true;
  }

  if (method === "PUT" && pathname === "/boards/preferences") {
    if (!authorizedAsUser) {
      writeJson(res, 403, {
        error: "forbidden",
        message: "只有 App 登录凭证可以修改桌面看板设置。",
      });
      return true;
    }

    // 消耗并忽略旧版客户端提交的偏好请求体，返回 200 空对象保持兼容。
    await readJsonBody(req).catch(() => undefined);
    writeJson(res, 200, {});
    return true;
  }

  if (method === "POST" && pathname === "/boards/pairings") {
    if (!authorizedAsUser) {
      writeJson(res, 403, {
        error: "forbidden",
        message: "只有 App 登录凭证可以绑定新的桌面看板。",
      });
      return true;
    }

    try {
      const body = await readJsonBody(req);
      if (!isRecord(body) || !hasString(body.boardId)) {
        writeJson(res, 400, {
          error: "invalid_request",
          message: "需要提供 boardId",
        });
        return true;
      }

      const pairing = deps.boardDeviceStore.createPairing({
        boardId: body.boardId,
        name: hasString(body.name) ? body.name : undefined,
        boardUrl: hasString(body.boardUrl) ? body.boardUrl : undefined,
      });
      writeJson(res, 200, pairing);
    } catch (error) {
      writeJson(res, 400, {
        error: "invalid_request",
        message: error instanceof Error ? error.message : "请求体不是合法 JSON",
      });
    }
    return true;
  }

  if (method === "DELETE") {
    const boardMatch = pathname.match(/^\/boards\/([^/]+)$/);
    if (boardMatch) {
      const boardId = normalizeBoardId(decodeURIComponent(boardMatch[1] ?? ""));
      if (!deps.boardDeviceStore.revokeDevice(boardId)) {
        writeJson(res, 404, {
          error: "board_not_found",
          message: "看板不存在或已经撤销。",
          boardId,
        });
        return true;
      }
      writeJson(res, 200, { ok: true, boardId });
      return true;
    }
  }

  return false;
}
