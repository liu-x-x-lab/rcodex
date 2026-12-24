import type { RemoteSession } from "../session.js";

type Lookup = { getSessionById(id: string): Pick<RemoteSession, "internalOrigin"> | undefined };

// 增量事件通常只有 sessionId。始终查内存索引，不依赖事件顺序或标题。
export function isGroupEvent(manager: Lookup, event: { sessionId?: string; payload?: unknown }): boolean {
  const payload = event.payload as { session?: RemoteSession; sessionId?: string; approval?: { sessionId?: string } } | undefined;
  if (payload?.session?.internalOrigin === "botgroup") return true;
  const id = event.sessionId || payload?.sessionId || payload?.session?.id || payload?.approval?.sessionId;
  return !!id && manager.getSessionById(id)?.internalOrigin === "botgroup";
}

export function groupSessionRoute(method: string, path: string) {
  const match = /^\/(?:api\/)?botgroups\/([^/]+)\/sessions\/([^/]+)\/(approvals|images|approvals\/[^/]+\/resolve)$/.exec(path);
  if (!match || method !== (match[3].endsWith("/resolve") ? "POST" : "GET")) return;
  return { group: decodeURIComponent(match[1]), id: decodeURIComponent(match[2]), path: `/sessions/${match[2]}/${match[3]}` };
}

// 读写路由在分派前共用同一判断，兼容按原始 URL 和 pathname 匹配的处理器。
export function blockedGroupSession(manager: Lookup, pathname: string, url: string): string | undefined {
  const match = /^\/sessions\/([^/?]+)/.exec(pathname);
  if (match) {
    const id = decodeURIComponent(match[1]);
    if (isGroupEvent(manager, { sessionId: id })) return id;
  }
  if (url.startsWith("/sessions/") && url.split("?")[0] !== pathname) {
    const raw = /^\/sessions\/([^/?]+)/.exec(url);
    if (raw) {
      const id = decodeURIComponent(raw[1]);
      if (isGroupEvent(manager, { sessionId: id })) return id;
    }
  }
  return undefined;
}
