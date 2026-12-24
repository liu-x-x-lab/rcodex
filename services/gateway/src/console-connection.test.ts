import assert from "node:assert/strict";
import { test } from "node:test";
import QRCode from "qrcode";
import { buildConsoleConnectionSnapshot } from "./console-connection.js";
import type { GatewayConfig } from "./config.js";

function testConfig(overrides: Partial<GatewayConfig> = {}): GatewayConfig {
  return {
    host: "0.0.0.0",
    port: 8787,
    gatewayName: "rcodex-gateway",
    gatewayVersion: "1.3.21",
    dataDir: "/data/rcodex",
    updateManifestFilePath: "/data/version.json",
    appReleaseDirectory: "/data/releases",
    allowedFilesystemRoots: ["/data"],
    codexCommand: "codex",
    codexDefaultArgs: [],
    codexAvailableModels: [],
    codexConfigPath: "/home/user/.codex/config.toml",
    codexAppServerPort: 8899,
    codexAppServerStartupTimeoutMs: 60_000,
    enableClaudeCode: false,
    claudeCommand: "claude",
    claudeHomePath: "/home/user/.claude",
    claudeDefaultModel: "",
    claudeAvailableModels: [],
    claudePermissionMode: "default",
    claudeAutoApprove: false,
    authUsername: "admin",
    authPassword: "secret-password",
    authToken: "secret-token",
    updateManifestUrl: "https://dl.rcodex.org/rcodex/version.json",
    ...overrides,
  };
}

test("Console 连接接口生成当前地址、本机地址和局域网地址", async () => {
  const pairingToken = "A".repeat(43);
  let ticketConnection: { lanBaseUrl?: string } | undefined;
  const snapshot = await buildConsoleConnectionSnapshot({
    config: testConfig(),
    currentOrigin: "http://192.168.1.10:8787/console",
    appReleaseDirectoryPath: "/release",
    versionDirectoryPath: "/version",
    updateManifestService: {
      readLocalManifest: async () => ({
        app: {
          latestVersion: "1.3.20",
          apkUrl: "http://code.rcodex.org/rcodex/rCodex-latest.apk",
          ipaUrl: "http://code.rcodex.org/rcodex/rCodex-latest.ipa",
          releaseNotesUrl: "https://dl.rcodex.org/rcodex/releases/latest.html",
        },
      }),
    },
    now: new Date("2026-07-02T08:00:00.000Z"),
    networkInterfaces: () => ({
      eth0: [
        {
          address: "192.168.1.10",
          family: "IPv4",
          internal: false,
        } as never,
      ],
      lo: [
        {
          address: "127.0.0.1",
          family: "IPv4",
          internal: true,
        } as never,
      ],
    }),
    statFile: async () => ({ isFile: () => true, size: 1234 }),
    createQrLoginTicket: (connection) => {
      ticketConnection = connection;
      return {
        token: pairingToken,
        expiresInSeconds: 120,
      };
    },
  });

  assert.equal(snapshot.gateway.name, "rcodex-gateway");
  assert.equal(snapshot.gateway.version, "1.3.21");
  assert.equal(snapshot.urls.current, "http://192.168.1.10:8787");
  assert.equal(snapshot.urls.primary, "http://192.168.1.10:8787");
  assert.equal(snapshot.urls.local, "http://127.0.0.1:8787");
  assert.deepEqual(snapshot.urls.lan, ["http://192.168.1.10:8787"]);
  assert.equal(
    snapshot.downloads.androidApkUrl,
    "https://dl.rcodex.org/rcodex/rCodex-latest.apk",
  );
  assert.equal(
    snapshot.downloads.iosIpaUrl,
    "https://dl.rcodex.org/rcodex/rCodex-latest.ipa",
  );
  assert.equal(
    snapshot.downloads.releaseNotesUrl,
    "https://dl.rcodex.org/rcodex/releases/latest.html",
  );
  assert.equal(
    snapshot.downloads.manifestUrl,
    "https://dl.rcodex.org/rcodex/version.json",
  );
  assert.match(
    snapshot.qr.gatewayConnectUri,
    /^rcodex-gateway:\/\/login\?baseUrl=http%3A%2F%2F192\.168\.1\.10%3A8787/,
  );
  assert.deepEqual(ticketConnection, {
    lanBaseUrl: "http://192.168.1.10:8787",
  });
  assert.doesNotMatch(snapshot.qr.gatewayConnectUri, /lanBaseUrl=/);
  assert.doesNotMatch(snapshot.qr.gatewayConnectUri, /(?:^|[?&])name=/);
  assert.doesNotMatch(snapshot.qr.gatewayConnectUri, /username=/);
  assert.equal(
    new URL(snapshot.qr.gatewayConnectUri).searchParams.get("pairingToken"),
    pairingToken,
  );
  assert.ok(snapshot.qr.gatewayConnectUri.length <= 130);
  const loginQr = QRCode.create(snapshot.qr.gatewayConnectUri, {
    errorCorrectionLevel: "L",
  });
  assert.ok(loginQr.modules.size <= 45);
  const svgSize = Number(
    snapshot.qr.gatewayConnectSvg.match(/viewBox="0 0 (\d+) \d+"/)?.[1],
  );
  const svgWidth = Number(
    snapshot.qr.gatewayConnectSvg.match(/width="(\d+)"/)?.[1],
  );
  assert.equal(svgSize, loginQr.modules.size + 8);
  assert.equal(svgWidth, svgSize * 6);
  const androidQrM = QRCode.create(snapshot.downloads.androidApkUrl, {
    errorCorrectionLevel: "M",
  });
  const androidSvgSize = Number(
    snapshot.qr.androidApkSvg.match(/viewBox="0 0 (\d+) \d+"/)?.[1],
  );
  assert.equal(androidSvgSize, androidQrM.modules.size + 2);
  assert.match(snapshot.qr.gatewayConnectSvg, /<svg/);
  assert.match(snapshot.qr.androidApkSvg, /<svg/);
  assert.match(snapshot.qr.iosIpaSvg, /<svg/);
  assert.equal(snapshot.status.manifest, "ok");
  assert.equal(snapshot.status.androidApk, "ok");
  assert.equal(snapshot.status.iosIpa, "ok");
  assert.equal(snapshot.files.androidApkSizeBytes, 1234);
  assert.equal(snapshot.sampledAt, "2026-07-02T08:00:00.000Z");
  assert.equal(snapshot.qr.expiresAt, "2026-07-02T08:02:00.000Z");
});

test("Console 连接接口在本机地址打开时优先生成局域网扫码地址", async () => {
  const snapshot = await buildConsoleConnectionSnapshot({
    config: testConfig(),
    currentOrigin: "http://127.0.0.1:8787/console",
    appReleaseDirectoryPath: "/release",
    versionDirectoryPath: "/version",
    updateManifestService: {
      readLocalManifest: async () => ({
        app: { latestVersion: "1.3.17" },
      }),
    },
    networkInterfaces: () => ({
      eth0: [
        {
          address: "192.168.1.10",
          family: "IPv4",
          internal: false,
        } as never,
      ],
    }),
    statFile: async () => ({ isFile: () => true, size: 1234 }),
    createQrLoginTicket: () => ({
      token: "local-pairing-token",
      expiresInSeconds: 120,
    }),
  });

  assert.equal(snapshot.urls.current, "http://127.0.0.1:8787");
  assert.equal(snapshot.urls.primary, "http://192.168.1.10:8787");
  assert.equal(
    snapshot.downloads.androidApkUrl,
    "https://dl.rcodex.org/rcodex/rCodex-latest.apk",
  );
  assert.equal(
    snapshot.downloads.iosIpaUrl,
    "https://dl.rcodex.org/rcodex/rCodex-latest.ipa",
  );
  assert.match(
    snapshot.qr.gatewayConnectUri,
    /^rcodex-gateway:\/\/login\?baseUrl=http%3A%2F%2F192\.168\.1\.10%3A8787/,
  );
  assert.match(snapshot.qr.gatewayConnectUri, /pairingToken=local-pairing-token/);
});

test("Console 连接接口启用 Relay 后扫码使用公网主地址并保留局域网地址", async () => {
  let ticketConnection: { lanBaseUrl?: string } | undefined;
  const snapshot = await buildConsoleConnectionSnapshot({
    config: testConfig({
      relay: {
        url: "wss://relay.example.com/relay/gateway",
        gatewayId: "gw-1234567890abcdef",
        gatewayToken: "gateway-token-value",
        publicBaseUrl: "https://relay.rcodex.org/gw-1234567890abcdef",
      },
    }),
    relayPublicBaseUrl: "https://relay.rcodex.org/gw-1234567890abcdef",
    currentOrigin: "http://127.0.0.1:8787/console",
    appReleaseDirectoryPath: "/release",
    versionDirectoryPath: "/version",
    updateManifestService: {
      readLocalManifest: async () => null,
    },
    networkInterfaces: () => ({
      eth0: [
        {
          address: "192.168.1.10",
          family: "IPv4",
          internal: false,
        } as never,
      ],
    }),
    statFile: async () => {
      throw new Error("missing");
    },
    createQrLoginTicket: (connection) => {
      ticketConnection = connection;
      return {
        token: "relay-pairing-token",
        expiresInSeconds: 120,
      };
    },
  });

  const qrUrl = new URL(snapshot.qr.gatewayConnectUri);
  assert.equal(
    qrUrl.searchParams.get("baseUrl"),
    "https://relay.rcodex.org/gw-1234567890abcdef",
  );
  assert.equal(qrUrl.searchParams.get("pairingToken"), "relay-pairing-token");
  assert.deepEqual(ticketConnection, {
    lanBaseUrl: "http://192.168.1.10:8787",
  });
  assert.equal(snapshot.urls.primary, "http://192.168.1.10:8787");
});

test("Console 连接接口已配置但未开启 Relay 时扫码仍使用局域网地址", async () => {
  const snapshot = await buildConsoleConnectionSnapshot({
    config: testConfig({
      relay: {
        url: "wss://relay.example.com/relay/gateway",
        gatewayId: "gw-1234567890abcdef",
        gatewayToken: "gateway-token-value",
        publicBaseUrl: "https://relay.rcodex.org/gw-1234567890abcdef",
      },
    }),
    currentOrigin: "http://127.0.0.1:8787/console",
    appReleaseDirectoryPath: "/release",
    versionDirectoryPath: "/version",
    updateManifestService: {
      readLocalManifest: async () => null,
    },
    networkInterfaces: () => ({
      eth0: [
        {
          address: "192.168.1.10",
          family: "IPv4",
          internal: false,
        } as never,
      ],
    }),
    statFile: async () => {
      throw new Error("missing");
    },
    createQrLoginTicket: () => ({
      token: "disabled-relay-pairing-token",
      expiresInSeconds: 120,
    }),
  });

  const qrUrl = new URL(snapshot.qr.gatewayConnectUri);
  assert.equal(qrUrl.searchParams.get("baseUrl"), "http://192.168.1.10:8787");
  assert.equal(
    snapshot.urls.primary,
    "http://192.168.1.10:8787",
  );
});

test("Console 连接接口经 Relay 访问时保留 /gw 前缀", async () => {
  const snapshot = await buildConsoleConnectionSnapshot({
    config: testConfig({}),
    currentOrigin: "https://relay.rcodex.org/gw-1234567890abcdef",
    appReleaseDirectoryPath: "/release",
    versionDirectoryPath: "/version",
    updateManifestService: {
      readLocalManifest: async () => null,
    },
    networkInterfaces: () => ({}),
    statFile: async () => {
      throw new Error("missing");
    },
  });
  assert.equal(snapshot.urls.current, "https://relay.rcodex.org/gw-1234567890abcdef");
  assert.equal(snapshot.urls.primary, "https://relay.rcodex.org/gw-1234567890abcdef");
});

test("Console 连接接口不返回密码、token 或 API key", async () => {
  const snapshot = await buildConsoleConnectionSnapshot({
    config: testConfig({
      gatewayName: "prod-gateway",
      authPassword: "do-not-leak-password",
      authToken: "do-not-leak-token",
    }),
    currentOrigin: "http://127.0.0.1:8787",
    appReleaseDirectoryPath: "/release",
    versionDirectoryPath: "/version",
    updateManifestService: {
      readLocalManifest: async () => null,
    },
    networkInterfaces: () => ({}),
    statFile: async () => {
      throw new Error("missing");
    },
    createQrLoginTicket: () => ({
      token: "short-lived-pairing-token",
      expiresInSeconds: 120,
    }),
  });

  const serialized = JSON.stringify(snapshot);
  assert.equal(snapshot.status.manifest, "missing");
  assert.equal(snapshot.status.androidApk, "missing");
  assert.equal(snapshot.status.iosIpa, "missing");
  assert.doesNotMatch(serialized, /do-not-leak-password/);
  assert.doesNotMatch(serialized, /do-not-leak-token/);
  assert.doesNotMatch(serialized, /authPassword|authToken|apiKey/i);
});

test("Console 连接二维码采用 L 级容错降密且 Relay 长链接模块数严格对齐 1:1 比例", async () => {
  const pairingToken = "R".repeat(43);
  const e2eePk = "B".repeat(43);
  const snapshot = await buildConsoleConnectionSnapshot({
    config: testConfig(),
    relayPublicBaseUrl: "https://relay.rcodex.org/gw-1234567890abcdef",
    relayE2ee: {
      enabled: true,
      gatewayId: "gw-1234567890abcdef",
      publicKey: e2eePk,
      safetyNumber: "12345-67890",
    },
    currentOrigin: "http://127.0.0.1:8787/console",
    appReleaseDirectoryPath: "/release",
    versionDirectoryPath: "/version",
    updateManifestService: { readLocalManifest: async () => null },
    networkInterfaces: () => ({}),
    statFile: async () => {
      throw new Error("missing");
    },
    createQrLoginTicket: () => ({
      token: pairingToken,
      expiresInSeconds: 120,
    }),
  });

  const uri = new URL(snapshot.qr.gatewayConnectUri);
  assert.equal(uri.protocol, "rcodex-gateway:");
  assert.equal(uri.hostname, "login");
  assert.equal(uri.searchParams.get("baseUrl"), "https://relay.rcodex.org/gw-1234567890abcdef");
  assert.equal(uri.searchParams.get("pairingToken"), pairingToken);
  assert.equal(uri.searchParams.get("e2eePk"), e2eePk);

  const qrL = QRCode.create(snapshot.qr.gatewayConnectUri, { errorCorrectionLevel: "L" });
  const qrM = QRCode.create(snapshot.qr.gatewayConnectUri, { errorCorrectionLevel: "M" });
  assert.ok(qrL.modules.size < qrM.modules.size);

  const viewBoxSize = Number(
    snapshot.qr.gatewayConnectSvg.match(/viewBox="0 0 (\d+) \d+"/)?.[1],
  );
  const widthAttr = Number(
    snapshot.qr.gatewayConnectSvg.match(/width="(\d+)"/)?.[1],
  );
  assert.equal(viewBoxSize, qrL.modules.size + 8);
  assert.equal(widthAttr, viewBoxSize * 6);
});
