import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { RelayE2eeClient } from "../../../apps/desktop/src/relay-e2ee-client.js";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");

let QRCode = null;
for (const modPath of [
  path.join(REPO_ROOT, "node_modules", "qrcode"),
  path.join(REPO_ROOT, "services", "gateway", "node_modules", "qrcode"),
  "qrcode",
]) {
  try {
    QRCode = require(modPath);
    break;
  } catch {}
}

const PORT = Number(process.env.REAR_BOARD_PORT || 18787);
const BOARD_ID = "mi17-pro-max-rear-board";
const BOARD_NAME = "Xiaomi 17 RearBoard";
const CONFIG_PATH = path.join(__dirname, "config.json");
const ASSET_HTML = path.resolve(__dirname, "../android/assets/index.html");
const SETUP_HTML = path.join(__dirname, "setup.html");

const e2eeClients = new Map();
let cachedSnapshot = null;
let cachedAtMs = 0;
let backoffUntilMs = 0;

function extractGatewayId(gatewayUrl) {
  try {
    const u = new URL(gatewayUrl);
    const segs = u.pathname.split("/").filter(Boolean);
    const gw = segs.find((s) => /^gw-[a-zA-Z0-9_-]+$/.test(s));
    if (gw) return gw;
    if (segs.length > 0) return segs[segs.length - 1];
    return u.hostname;
  } catch {
    return "gateway";
  }
}

function getRelayE2eeClient(gatewayUrl) {
  const key = gatewayUrl.replace(/\/+$/g, "");
  let client = e2eeClients.get(key);
  if (!client) {
    client = new RelayE2eeClient({
      gatewayId: extractGatewayId(key),
      relayOrigin: key,
      enabled: false,
      autoDetect426: true,
    });
    e2eeClients.set(key, client);
  }
  return client;
}

function loadLocalGatewayEnv() {
  const candidates = [
    path.join(process.env.ProgramData || "C:\\ProgramData", "rCodex", "Gateway", "gateway.env"),
    path.join(process.env.LOCALAPPDATA || "", "rCodex", "Gateway", "gateway.env"),
    path.join(os.homedir(), ".rcodex", "gateway", "gateway.env"),
  ];
  for (const p of candidates) {
    if (!fs.existsSync(p)) continue;
    try {
      const txt = fs.readFileSync(p, "utf8");
      const map = {};
      for (const line of txt.split(/\r?\n/)) {
        const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
        if (m) map[m[1]] = m[2].replace(/^['"]|['"]$/g, "");
      }
      const port = map.GATEWAY_PORT || map.PORT || "8787";
      return {
        gatewayUrl: `http://127.0.0.1:${port}`,
        token: map.GATEWAY_AUTH_TOKEN || "",
      };
    } catch {}
  }
  return { gatewayUrl: "http://127.0.0.1:8787", token: "" };
}

function loadConfig() {
  const localDefault = loadLocalGatewayEnv();
  let fileCfg = {};
  if (fs.existsSync(CONFIG_PATH)) {
    try {
      fileCfg = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
    } catch {
      fileCfg = {};
    }
  }
  const mode = fileCfg.mode || "local";
  const customUrl = (fileCfg.gatewayUrl || "").trim().replace(/\/+$/g, "");
  const customToken = (fileCfg.token || "").trim();

  if (mode === "custom" && customUrl) {
    return {
      mode: "custom",
      gatewayUrl: customUrl,
      token: customToken,
      deviceName: fileCfg.deviceName || BOARD_NAME,
    };
  }
  return {
    mode: "local",
    gatewayUrl: localDefault.gatewayUrl,
    token: localDefault.token,
    deviceName: fileCfg.deviceName || BOARD_NAME,
  };
}

function saveConfig(patch) {
  let prev = {};
  if (fs.existsSync(CONFIG_PATH)) {
    try {
      prev = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
    } catch {
      prev = {};
    }
  }
  const next = { ...prev, ...patch };
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(next, null, 2), "utf8");
  cachedSnapshot = null;
  cachedAtMs = 0;
  backoffUntilMs = 0;
  return loadConfig();
}

function getLanIps() {
  const ips = [];
  const nets = os.networkInterfaces();
  for (const list of Object.values(nets)) {
    for (const n of list || []) {
      if (n.family === "IPv4" && !n.internal) ips.push(n.address);
    }
  }
  const score = (ip) => {
    if (ip.startsWith("192.168.")) return 0;
    if (ip.startsWith("10.")) return 1;
    if (ip.startsWith("172.")) return 2;
    if (ip.startsWith("198.18.")) return 8;
    if (ip.startsWith("169.254.")) return 9;
    return 5;
  };
  return ips.sort((a, b) => score(a) - score(b));
}

function buildPairingInfo() {
  const cfg = loadConfig();
  const ip = getLanIps()[0] || "127.0.0.1";
  const boardUrl = `http://${ip}:${PORT}`;
  const pairingUri =
    `rcodex-board://pair?boardId=${encodeURIComponent(BOARD_ID)}` +
    `&boardUrl=${encodeURIComponent(boardUrl)}` +
    `&name=${encodeURIComponent(BOARD_NAME)}`;
  return {
    boardId: BOARD_ID,
    boardUrl,
    pairingUri,
    name: BOARD_NAME,
    paired: Boolean(cfg.mode === "custom" && cfg.gatewayUrl && cfg.token),
    ip,
  };
}

async function fetchGatewayJson(gatewayUrl, endpointPath, headers, timeoutMs = 10000) {
  const base = gatewayUrl.replace(/\/+$/g, "");
  const isRelay = /\/gw-[a-zA-Z0-9_-]+/.test(base) || /relay\./i.test(base);
  if (isRelay) {
    const client = getRelayE2eeClient(base);
    const res = await client.fetchJson(endpointPath, { method: "GET", headers, timeoutMs });
    return {
      ok: res.status >= 200 && res.status < 300,
      status: res.status,
      json: res.json,
      e2ee: client.isEnabled(),
    };
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${base}${endpointPath}`, { headers, signal: ctrl.signal });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    if (res.status === 426) {
      const client = getRelayE2eeClient(base);
      const r2 = await client.fetchJson(endpointPath, { method: "GET", headers, timeoutMs });
      return {
        ok: r2.status >= 200 && r2.status < 300,
        status: r2.status,
        json: r2.json,
        e2ee: client.isEnabled(),
      };
    }
    return { ok: res.ok, status: res.status, json, e2ee: false };
  } finally {
    clearTimeout(timer);
  }
}

async function buildSnapshot(force = false) {
  const now = Date.now();
  let uiVersion = "1";
  try { uiVersion = String(fs.statSync(ASSET_HTML).mtimeMs); } catch {}

  if (!force && cachedSnapshot) {
    if (cachedSnapshot.ok && now - cachedAtMs < 3500) return { ...cachedSnapshot, uiVersion };
    if (!cachedSnapshot.ok && now < backoffUntilMs) return { ...cachedSnapshot, uiVersion };
  }

  const cfg = loadConfig();
  const headers = cfg.token ? { Authorization: `Bearer ${cfg.token}` } : {};
  const nowIso = new Date().toISOString();

  try {
    const widgetRes = await fetchGatewayJson(cfg.gatewayUrl, "/widget/summary", headers, 12000);
    if (!widgetRes.ok || !widgetRes.json) {
      backoffUntilMs = Date.now() + (widgetRes.status === 401 || widgetRes.status === 429 ? 60_000 : 8_000);
      cachedSnapshot = {
        ok: false,
        uiVersion,
        error: widgetRes.status === 401 ? "unauthorized" : `http_${widgetRes.status}`,
        message: widgetRes.status === 401
          ? "Token 无效，请扫码配对或填写 rboard_ / Gateway Token"
          : widgetRes.json?.message || `Gateway 返回 HTTP ${widgetRes.status}`,
        gatewayUrl: cfg.gatewayUrl,
        fetchedAt: nowIso,
      };
      cachedAtMs = Date.now();
      return cachedSnapshot;
    }

    let usageToday = null;
    try {
      const uRes = await fetchGatewayJson(cfg.gatewayUrl, "/api/usage/summary?period=today", headers, 5000);
      if (uRes.ok && uRes.json) usageToday = uRes.json;
    } catch {}

    cachedSnapshot = {
      ok: true,
      uiVersion,
      e2ee: Boolean(widgetRes.e2ee),
      gatewayUrl: cfg.gatewayUrl,
      fetchedAt: nowIso,
      widget: widgetRes.json,
      usageToday,
    };
    cachedAtMs = Date.now();
    backoffUntilMs = 0;
    return cachedSnapshot;
  } catch (err) {
    backoffUntilMs = Date.now() + 8_000;
    cachedSnapshot = {
      ok: false,
      uiVersion,
      error: "network_error",
      message: err instanceof Error ? err.message : String(err),
      gatewayUrl: cfg.gatewayUrl,
      fetchedAt: nowIso,
    };
    cachedAtMs = Date.now();
    return cachedSnapshot;
  }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (c) => {
      data += c;
      if (data.length > 65536) reject(new Error("Body too large"));
    });
    req.on("end", () => resolve(data));
    req.on("error", reject);
  });
}

function sendJson(res, status, obj) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
  });
  res.end(JSON.stringify(obj));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);
  const pathname = url.pathname;

  if (req.method === "GET" && pathname === "/status") {
    const info = buildPairingInfo();
    sendJson(res, 200, { ready: true, device: BOARD_NAME, ...info });
    return;
  }

  if (req.method === "GET" && pathname === "/pairing-info") {
    sendJson(res, 200, buildPairingInfo());
    return;
  }

  if (req.method === "POST" && pathname === "/pairing/configure") {
    try {
      const body = JSON.parse((await readBody(req)) || "{}");
      const gatewayUrl = String(body.gatewayUrl || "").trim().replace(/\/+$/g, "");
      const token = String(body.token || "").trim();
      const deviceName = String(body.deviceName || "").trim();
      if (!gatewayUrl || !token) {
        sendJson(res, 400, { ok: false, error: "Missing gatewayUrl or token" });
        return;
      }
      saveConfig({ mode: "custom", gatewayUrl, token, ...(deviceName ? { deviceName } : {}) });
      sendJson(res, 200, { ok: true });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : "Invalid JSON" });
    }
    return;
  }

  if (req.method === "GET" && pathname === "/api/pairing-qr.svg") {
    const info = buildPairingInfo();
    if (!QRCode) {
      sendJson(res, 501, { error: "qrcode_package_not_installed", pairingUri: info.pairingUri });
      return;
    }
    const svg = await QRCode.toString(info.pairingUri, {
      type: "svg",
      margin: 2,
      width: 240,
      color: { dark: "#0f172a", light: "#ffffff" },
    });
    res.writeHead(200, { "Content-Type": "image/svg+xml; charset=utf-8", "Cache-Control": "no-store" });
    res.end(svg);
    return;
  }

  if (req.method === "GET" && pathname === "/api/snapshot") {
    sendJson(res, 200, await buildSnapshot(url.searchParams.get("force") === "1"));
    return;
  }

  if (req.method === "GET" && pathname === "/api/config") {
    const cfg = loadConfig();
    const pair = buildPairingInfo();
    sendJson(res, 200, {
      mode: cfg.mode,
      gatewayUrl: cfg.gatewayUrl,
      hasToken: Boolean(cfg.token),
      tokenPreview: cfg.token ? `${cfg.token.slice(0, 8)}...${cfg.token.slice(-4)}` : "",
      pairingUri: pair.pairingUri,
      boardUrl: pair.boardUrl,
    });
    return;
  }

  if (req.method === "POST" && pathname === "/api/config") {
    try {
      const body = JSON.parse((await readBody(req)) || "{}");
      const patch = {};
      if (body.mode === "local" || body.mode === "custom") patch.mode = body.mode;
      if (typeof body.gatewayUrl === "string") patch.gatewayUrl = body.gatewayUrl.trim();
      if (typeof body.token === "string" && body.token.trim().length > 0) patch.token = body.token.trim();
      const next = saveConfig(patch);
      sendJson(res, 200, { ok: true, mode: next.mode, gatewayUrl: next.gatewayUrl, hasToken: Boolean(next.token) });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  if (req.method === "GET" && (pathname === "/" || pathname === "/index.html")) {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    fs.createReadStream(ASSET_HTML).pipe(res);
    return;
  }

  if (req.method === "GET" && pathname === "/setup") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    fs.createReadStream(SETUP_HTML).pipe(res);
    return;
  }

  sendJson(res, 404, { error: "not_found" });
});

server.listen(PORT, "0.0.0.0", () => {
  const pair = buildPairingInfo();
  console.log(`[rCodex RearBoard Helper] http://127.0.0.1:${PORT}/setup`);
  console.log(`[rCodex RearBoard Helper] Pairing URI: ${pair.pairingUri}`);
});
