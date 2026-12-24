import { normalizeGatewayOrigin, relayGatewayId } from "./gateway-url.js";
import { createHash, randomUUID } from "node:crypto";
import { normalizeConsoleVersion } from "./console-version.js";

export const MAX_GATEWAYS = 20;
export const MAX_MENU_GATEWAYS = 8;
export const MAX_GATEWAY_NAME_LENGTH = 60;

export class GatewayProfileError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "GatewayProfileError";
    this.code = code;
  }
}

function normalizedName(value) {
  return String(value || "").trim().slice(0, MAX_GATEWAY_NAME_LENGTH);
}

function normalizedOrigin(value) {
  return String(value || "").trim();
}

function normalizedTimestamp(value) {
  return Number.isFinite(value) && value >= 0 ? Math.round(value) : 0;
}

function comparisonKey(value) {
  return String(value || "").trim().toLowerCase();
}

export function gatewayNameFromOrigin(origin) {
  try {
    return new URL(origin).host || "Gateway";
  } catch {
    return "Gateway";
  }
}

function legacyGatewayId(origin) {
  return `legacy-${createHash("sha256").update(origin).digest("hex").slice(0, 16)}`;
}

// 不给旧配置补写空字段，未配置局域网时沿用原入口。
export function connectionFields(input) {
  if (!String(input.lanOrigin ?? "").trim()) return {};
  const lanOrigin = normalizeGatewayOrigin(input.lanOrigin);
  if (relayGatewayId(lanOrigin)) throw new GatewayProfileError("invalid_lan", "请填写局域网直连地址。");
  const connectionMode = ["primary_only", "lan_only"].includes(input.connectionMode)
    ? input.connectionMode : "auto";
  return { lanOrigin, connectionMode };
}

export function proxyId(profile) {
  return relayGatewayId(profile.origin) || (profile.lanOrigin
    ? "gw-" + createHash("sha256").update(profile.origin).digest("hex").slice(0, 16)
    : "");
}

export function createGatewayProfile(input = {}) {
  const origin = normalizedOrigin(input.origin);
  const name = normalizedName(input.name) || gatewayNameFromOrigin(origin);
  const consoleVersion = normalizeConsoleVersion(input.consoleVersion);
  return {
    id: String(input.id || "").trim().slice(0, 80) || randomUUID(),
    name,
    origin,
    ...connectionFields(input),
    lastUsedAt: normalizedTimestamp(input.lastUsedAt),
    ...(consoleVersion ? { consoleVersion } : {}),
  };
}

export function normalizeGatewayProfile(raw) {
  const id = String(raw?.id || "").trim().slice(0, 80);
  const name = normalizedName(raw?.name);
  const origin = normalizedOrigin(raw?.origin);
  if (!id || !name || !origin) return null;
  let connection;
  try {
    connection = connectionFields(raw);
  } catch {
    // 损坏的可选地址只影响本空间的备用通道。
    connection = {};
  }
  const consoleVersion = normalizeConsoleVersion(raw?.consoleVersion);
  return {
    id,
    name,
    origin,
    ...connection,
    lastUsedAt: normalizedTimestamp(raw?.lastUsedAt),
    ...(consoleVersion ? { consoleVersion } : {}),
  };
}

function normalizeStoredProfiles(rawProfiles) {
  const profiles = [];
  const ids = new Set();
  const names = new Set();
  const origins = new Set();
  for (const raw of Array.isArray(rawProfiles) ? rawProfiles : []) {
    if (profiles.length >= MAX_GATEWAYS) break;
    const profile = normalizeGatewayProfile(raw);
    if (!profile) continue;
    const nameKey = comparisonKey(profile.name);
    const originKey = comparisonKey(profile.origin);
    if (ids.has(profile.id) || names.has(nameKey) || origins.has(originKey)) continue;
    ids.add(profile.id);
    names.add(nameKey);
    origins.add(originKey);
    profiles.push(profile);
  }
  return profiles;
}

export function normalizeGatewayState(raw = {}) {
  let gateways = normalizeStoredProfiles(raw.gateways);
  if (gateways.length === 0) {
    const legacyOrigin = normalizedOrigin(raw.gatewayOrigin);
    if (legacyOrigin) {
      gateways = [createGatewayProfile({
        id: legacyGatewayId(legacyOrigin),
        name: gatewayNameFromOrigin(legacyOrigin),
        origin: legacyOrigin,
        lastUsedAt: 0,
      })];
    }
  }
  const requestedActiveId = String(raw.activeGatewayId || "").trim();
  const activeGatewayId = gateways.some((item) => item.id === requestedActiveId)
    ? requestedActiveId
    : gateways[0]?.id || null;
  return {
    version: 2,
    gateways,
    activeGatewayId,
    ...(raw.window ? { window: raw.window } : {}),
  };
}

export function activeGateway(state) {
  const normalized = normalizeGatewayState(state);
  return normalized.gateways.find((item) => item.id === normalized.activeGatewayId) || null;
}

export function recentGateways(state, limit = MAX_GATEWAYS) {
  return [...normalizeGatewayState(state).gateways]
    .sort((left, right) => (
      right.lastUsedAt - left.lastUsedAt
      || left.name.localeCompare(right.name)
    ))
    .slice(0, Math.max(0, limit));
}

function assertProfileAvailable(state, profile, excludeId = "") {
  const normalized = normalizeGatewayState(state);
  if (!profile.name) {
    throw new GatewayProfileError("invalid_name", "请填写 Gateway 名称。");
  }
  if (!profile.origin) {
    throw new GatewayProfileError("invalid_origin", "请填写 Gateway 地址。");
  }
  if (normalized.gateways.some((item) => (
    item.id !== excludeId && comparisonKey(item.name) === comparisonKey(profile.name)
  ))) {
    throw new GatewayProfileError("duplicate_name", "Gateway 名称已存在。");
  }
  if (normalized.gateways.some((item) => (
    item.id !== excludeId && comparisonKey(item.origin) === comparisonKey(profile.origin)
  ))) {
    throw new GatewayProfileError("duplicate_origin", "Gateway 地址已存在。");
  }
}

export function addGateway(state, input) {
  const normalized = normalizeGatewayState(state);
  if (normalized.gateways.length >= MAX_GATEWAYS) {
    throw new GatewayProfileError("limit_reached", "最多可以保存 20 个 Gateway。");
  }
  const profile = createGatewayProfile(input);
  assertProfileAvailable(normalized, profile);
  return {
    ...normalized,
    gateways: [...normalized.gateways, profile],
    activeGatewayId: profile.id,
  };
}

export function updateGateway(state, id, input) {
  const normalized = normalizeGatewayState(state);
  const current = normalized.gateways.find((item) => item.id === id);
  if (!current) {
    throw new GatewayProfileError("not_found", "找不到要编辑的 Gateway。");
  }
  const nextOrigin = normalizedOrigin(input.origin ?? current.origin);
  const profile = createGatewayProfile({
    ...current,
    ...input,
    id: current.id,
    lastUsedAt: current.lastUsedAt,
    // 地址改变后旧 Console 缓存版本不再代表新的服务端资源。
    consoleVersion: nextOrigin === current.origin ? current.consoleVersion : "",
  });
  assertProfileAvailable(normalized, profile, current.id);
  return {
    ...normalized,
    gateways: normalized.gateways.map((item) => item.id === id ? profile : item),
  };
}

export function setGatewayConsoleVersion(state, id, value) {
  const normalized = normalizeGatewayState(state);
  if (!normalized.gateways.some((item) => item.id === id)) {
    throw new GatewayProfileError("not_found", "找不到要更新的 Gateway。");
  }
  const consoleVersion = normalizeConsoleVersion(value);
  return {
    ...normalized,
    gateways: normalized.gateways.map((item) => {
      if (item.id !== id) return item;
      const next = { ...item };
      if (consoleVersion) {
        next.consoleVersion = consoleVersion;
      } else {
        delete next.consoleVersion;
      }
      return next;
    }),
  };
}

export function activateGateway(state, id, now = Date.now()) {
  const normalized = normalizeGatewayState(state);
  if (!normalized.gateways.some((item) => item.id === id)) {
    throw new GatewayProfileError("not_found", "找不到要切换的 Gateway。");
  }
  return {
    ...normalized,
    gateways: normalized.gateways.map((item) => item.id === id
      ? { ...item, lastUsedAt: normalizedTimestamp(now) }
      : item),
    activeGatewayId: id,
  };
}

export function removeGateway(state, id) {
  const normalized = normalizeGatewayState(state);
  if (!normalized.gateways.some((item) => item.id === id)) {
    throw new GatewayProfileError("not_found", "找不到要删除的 Gateway。");
  }
  const gateways = normalized.gateways.filter((item) => item.id !== id);
  const activeGatewayId = normalized.activeGatewayId === id
    ? recentGateways({ ...normalized, gateways, activeGatewayId: null }, 1)[0]?.id || null
    : normalized.activeGatewayId;
  return { ...normalized, gateways, activeGatewayId };
}
