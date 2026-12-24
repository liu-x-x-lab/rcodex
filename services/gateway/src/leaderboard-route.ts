import { RelayBoardError, type TokenTelemetryScheduler } from "./token-telemetry-scheduler.js";
import { JsonBodyReadError } from "./http-json-body.js";

const root = "/console-api/leaderboard";
const methods = new Map([
  [root, "GET"],
  [root + "/badges", "GET"],
  [root + "/freeze", "POST"],
  [root + "/sync", "POST"],
  [root + "/profile", "PATCH"],
]);

export async function leaderboardRoute(
  request: {
    pathname: string;
    method: string;
    authorizedAsUser: boolean;
    searchParams: URLSearchParams;
    readBody: () => Promise<unknown>;
  },
  service?: TokenTelemetryScheduler,
) {
  const { pathname, method, authorizedAsUser, searchParams } = request;
  if (!methods.has(pathname)) return;
  try {
    if (!authorizedAsUser) throw new RelayBoardError(401, "unauthorized");
    if (methods.get(pathname) !== method) throw new RelayBoardError(405, "method_not_allowed");
    if (!service) throw new RelayBoardError(503, "relay_unavailable");
    let body: unknown;
    if (method === "PATCH") {
      const data = await request.readBody();
      if (
        !data ||
        typeof data !== "object" ||
        Array.isArray(data) ||
        Object.keys(data).some(
          (k) =>
            ![
              "enableTelemetry",
              "displayName",
              "publicOptIn",
              "equippedBadgeIds",
              "syncFromAccountProfile",
            ].includes(k),
        )
      )
        throw new RelayBoardError(400, "invalid_request");
      body = await service.patch(data as Record<string, unknown>);
    } else if (pathname === root + "/freeze") {
      if (!service.status().telemetryEnabled) throw new RelayBoardError(409, "telemetry_disabled");
      body = await service.relay("/relay/leaderboard/freeze", "POST", {});
    } else if (method === "POST") body = await service.sync(true);
    else if (pathname === root) {
      const params = new URLSearchParams();
      for (const key of ["period", "page", "pageSize"])
        if (searchParams.has(key)) params.set(key, searchParams.get(key)!);
      const identified = service.status().telemetryEnabled;
      const data = await service.relay("/relay/leaderboard?" + params, "GET", undefined, identified);
      const status = service.status();
      const me = identified && status.telemetryEnabled ? data.me : null;
      if (me) service.profile.observe(me.publicOptIn);
      const avatar = (item: Record<string, unknown>) => ({
        ...item,
        avatarUrl:
          item.avatarMode === "custom" &&
          typeof item.avatarHash === "string" &&
          /^[a-f0-9]{64}$/.test(item.avatarHash)
            ? root + "/avatars/" + item.avatarHash
            : null,
      });
      body = {
        ...data,
        ...status,
        lostCrowns: me ? (data.lostCrowns ?? []) : [],
        crowns: Array.isArray(data.crowns)
          ? data.crowns.map((c: Record<string, unknown>) => ({
              ...c,
              myHistory: me ? c.myHistory : null,
              holders: Array.isArray(c.holders) ? c.holders.map(avatar) : [],
            }))
          : [],
        items: Array.isArray(data.items) ? data.items.map(avatar) : [],
        me: me ? avatar(me) : null,
      };
    } else {
      if (!service.status().telemetryEnabled) throw new RelayBoardError(409, "telemetry_disabled");
      body = await service.relay("/relay/badges", "GET");
    }
    return { status: 200, body };
  } catch (error) {
    if (error instanceof RelayBoardError)
      return { status: error.status, body: { error: error.message, retryAfterSec: error.retryAfterSec } };
    if (error instanceof JsonBodyReadError)
      return { status: error.code === "request_body_too_large" ? 413 : 400, body: { error: error.code } };
    console.warn("[leaderboard] 排行榜服务暂不可用");
    return { status: 503, body: { error: "relay_unavailable" } };
  }
}
