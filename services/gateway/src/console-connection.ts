import fs from "node:fs/promises";
import os, { type NetworkInterfaceInfo } from "node:os";
import path from "node:path";
import QRCode from "qrcode";
import type { GatewayConfig } from "./config.js";
import {
  createQrLoginTicket,
  type QrLoginTicketConnection,
} from "./qr-login-ticket.js";
import type { UpdateManifestService } from "./update-manifest.js";

export type ConsoleConnectionStatus = "ok" | "missing" | "unavailable";

export interface ConsoleConnectionRelayE2eeInfo {
  enabled: boolean;
  gatewayId: string;
  publicKey: string;
  safetyNumber: string;
}

export interface ConsoleConnectionSnapshot {
  gateway: {
    name: string;
    version: string;
    host: string;
    port: number;
  };
  urls: {
    primary: string;
    current: string;
    local: string;
    lan: string[];
    all: string[];
  };
  downloads: {
    androidApkUrl: string;
    iosIpaUrl: string;
    releaseNotesUrl: string;
    manifestUrl: string;
  };
  qr: {
    gatewayConnectUri: string;
    gatewayConnectSvg: string;
    expiresAt: string;
    androidApkSvg: string;
    iosIpaSvg: string;
  };
  status: {
    health: "ok";
    manifest: ConsoleConnectionStatus;
    androidApk: ConsoleConnectionStatus;
    iosIpa: ConsoleConnectionStatus;
    releaseNotes: ConsoleConnectionStatus;
  };
  files: {
    androidApkSizeBytes: number;
    iosIpaSizeBytes: number;
  };
  relayE2ee?: ConsoleConnectionRelayE2eeInfo;
  sampledAt: string;
}

export interface BuildConsoleConnectionSnapshotInput {
  config: GatewayConfig;
  currentOrigin: string;
  appReleaseDirectoryPath: string;
  versionDirectoryPath: string;
  updateManifestService: Pick<UpdateManifestService, "readLocalManifest">;
  relayPublicBaseUrl?: string;
  relayE2ee?: ConsoleConnectionRelayE2eeInfo;
  now?: Date;
  networkInterfaces?: () => NodeJS.Dict<NetworkInterfaceInfo[]>;
  statFile?: (
    filePath: string,
  ) => Promise<{ isFile: () => boolean; size: number }>;
  createQrLoginTicket?: (
    connection: QrLoginTicketConnection,
  ) => { token: string; expiresInSeconds: number };
}

const ANDROID_LATEST_FILE = "rCodex-latest.apk";
const IOS_LATEST_FILE = "rCodex-latest.ipa";
const PUBLIC_DOWNLOAD_BASE_URL = "https://dl.rcodex.org";
const PUBLIC_ANDROID_APK_URL = `${PUBLIC_DOWNLOAD_BASE_URL}/rcodex/${ANDROID_LATEST_FILE}`;
const PUBLIC_IOS_IPA_URL = `${PUBLIC_DOWNLOAD_BASE_URL}/rcodex/${IOS_LATEST_FILE}`;
const PUBLIC_RELEASE_NOTES_URL = `${PUBLIC_DOWNLOAD_BASE_URL}/rcodex/releases/latest.html`;
const PUBLIC_MANIFEST_URL = `${PUBLIC_DOWNLOAD_BASE_URL}/rcodex/version.json`;

export async function buildConsoleConnectionSnapshot(
  input: BuildConsoleConnectionSnapshotInput,
): Promise<ConsoleConnectionSnapshot> {
  const now = input.now ?? new Date();
  const statFile = input.statFile ?? fs.stat;
  const currentOrigin = normalizeOrigin(input.currentOrigin, input.config.port);
  const urls = buildConnectionUrls({
    host: input.config.host,
    port: input.config.port,
    currentOrigin,
    networkInterfaces: input.networkInterfaces ?? os.networkInterfaces,
  });
  const manifest = await input.updateManifestService.readLocalManifest();
  const androidFile = await readPublishedFileStatus(
    path.resolve(input.appReleaseDirectoryPath, ANDROID_LATEST_FILE),
    statFile,
  );
  const iosFile = await readPublishedFileStatus(
    path.resolve(input.appReleaseDirectoryPath, IOS_LATEST_FILE),
    statFile,
  );
  const releaseNotesStatus = manifest?.app?.latestVersion
    ? await readPublishedFileStatus(
        path.resolve(
          input.versionDirectoryPath,
          "releases",
          `${manifest.app.latestVersion}.md`,
        ),
        statFile,
      )
    : { status: "missing" as const, sizeBytes: 0 };

  const downloads = {
    // App 安装包只走官方 R2 稳定入口，避免 manifest 污染或用户本机 Gateway 被误当成下载源。
    androidApkUrl: PUBLIC_ANDROID_APK_URL,
    iosIpaUrl: PUBLIC_IOS_IPA_URL,
    releaseNotesUrl:
      normalizePublicUrl(manifest?.app?.releaseNotesUrl) ??
      PUBLIC_RELEASE_NOTES_URL,
    manifestUrl:
      normalizePublicUrl(input.config.updateManifestUrl) ?? PUBLIC_MANIFEST_URL,
  };
  const qrLoginLanBaseUrl = selectQrLoginLanBaseUrl(urls);
  const qrLoginTicket = (input.createQrLoginTicket ?? createQrLoginTicket)({
    lanBaseUrl: qrLoginLanBaseUrl,
  });
  const gatewayConnectUri = buildGatewayLoginUri({
    baseUrl: input.relayPublicBaseUrl ?? urls.primary,
    pairingToken: qrLoginTicket.token,
    e2eePk: input.relayE2ee?.publicKey,
  });

  return {
    gateway: {
      name: input.config.gatewayName,
      version: input.config.gatewayVersion,
      host: input.config.host,
      port: input.config.port,
    },
    urls,
    downloads,
    qr: {
      gatewayConnectUri,
      gatewayConnectSvg: await renderQrSvg(gatewayConnectUri, {
        errorCorrectionLevel: "L",
        margin: 4,
        // 固定整数模块比例，避免浏览器把二维码栅格压到非整数像素后降低跨屏识别率。
        scale: 6,
      }),
      expiresAt: new Date(
        now.getTime() + qrLoginTicket.expiresInSeconds * 1000,
      ).toISOString(),
      androidApkSvg: await renderQrSvg(downloads.androidApkUrl),
      iosIpaSvg: await renderQrSvg(downloads.iosIpaUrl),
    },
    status: {
      health: "ok",
      manifest: manifest ? "ok" : "missing",
      androidApk: androidFile.status,
      iosIpa: iosFile.status,
      releaseNotes: releaseNotesStatus.status,
    },
    files: {
      androidApkSizeBytes: androidFile.sizeBytes,
      iosIpaSizeBytes: iosFile.sizeBytes,
    },
    ...(input.relayE2ee ? { relayE2ee: input.relayE2ee } : {}),
    sampledAt: now.toISOString(),
  };
}

function buildConnectionUrls(input: {
  host: string;
  port: number;
  currentOrigin: string;
  networkInterfaces: () => NodeJS.Dict<NetworkInterfaceInfo[]>;
}): ConsoleConnectionSnapshot["urls"] {
  const urls = new Set<string>();
  const listensOnAllInterfaces =
    input.host === "0.0.0.0" || input.host === "::";
  const local = `http://${listensOnAllInterfaces ? "127.0.0.1" : hostForUrl(input.host)}:${input.port}`;
  const lan: string[] = [];

  urls.add(input.currentOrigin);
  urls.add(local);

  if (listensOnAllInterfaces) {
    for (const entries of Object.values(input.networkInterfaces())) {
      for (const entry of entries ?? []) {
        if (!isUsableLanAddress(entry)) {
          continue;
        }
        const url = `http://${entry.address}:${input.port}`;
        if (!lan.includes(url)) {
          lan.push(url);
        }
        urls.add(url);
      }
    }
  }

  const primary = selectPrimaryConnectionUrl(input.currentOrigin, lan, local);
  urls.add(primary);

  return {
    primary,
    current: input.currentOrigin,
    local,
    lan,
    all: [...urls],
  };
}

function selectPrimaryConnectionUrl(
  currentOrigin: string,
  lan: string[],
  local: string,
): string {
  if (isLoopbackOrigin(currentOrigin)) {
    return lan[0] || local;
  }
  return currentOrigin;
}

function isLoopbackOrigin(origin: string): boolean {
  try {
    const hostname = new URL(origin).hostname.toLowerCase();
    return hostname === "localhost" ||
      hostname === "127.0.0.1" ||
      hostname === "::1" ||
      hostname === "[::1]" ||
      hostname === "0.0.0.0";
  } catch {
    return true;
  }
}

function isUsableLanAddress(entry: NetworkInterfaceInfo): boolean {
  return entry.family === "IPv4" && !entry.internal && Boolean(entry.address);
}

function hostForUrl(host: string): string {
  return host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
}

function normalizeOrigin(origin: string, fallbackPort: number): string {
  try {
    const parsed = new URL(origin);
    // 经 Relay 访问时保留 /gw-xxx 前缀，否则得到的地址无法回到本 Gateway。
    const relayPrefix = parsed.pathname.match(/^\/gw-[a-f0-9]{16}(?=\/|$)/)?.[0] ?? "";
    parsed.pathname = "";
    parsed.search = "";
    parsed.hash = "";
    return `${parsed.origin}${relayPrefix}`;
  } catch {
    return `http://127.0.0.1:${fallbackPort}`;
  }
}

function joinUrl(origin: string, route: string): string {
  return new URL(route, `${origin}/`).toString();
}

function normalizePublicUrl(value: string | undefined): string | undefined {
  if (!value?.trim()) {
    return undefined;
  }
  try {
    return new URL(value.trim()).toString();
  } catch {
    return undefined;
  }
}

function selectQrLoginLanBaseUrl(
  urls: ConsoleConnectionSnapshot["urls"],
): string | undefined {
  if (urls.lan.length > 0) {
    return urls.lan[0];
  }
  if (isLanOrigin(urls.primary)) {
    return urls.primary;
  }
  return undefined;
}

function isLanOrigin(origin: string): boolean {
  try {
    const hostname = new URL(origin).hostname.toLowerCase();
    return (
      hostname.startsWith("10.") ||
      hostname.startsWith("192.168.") ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(hostname)
    );
  } catch {
    return false;
  }
}

function buildGatewayLoginUri(input: {
  baseUrl: string;
  pairingToken: string;
  e2eePk?: string;
}): string {
  const params = new URLSearchParams();
  params.set("baseUrl", input.baseUrl);
  params.set("pairingToken", input.pairingToken);
  if (input.e2eePk) {
    params.set("e2eePk", input.e2eePk);
  }
  return `rcodex-gateway://login?${params.toString()}`;
}

async function renderQrSvg(
  value: string,
  options: {
    margin?: number;
    width?: number;
    scale?: number;
    errorCorrectionLevel?: "L" | "M" | "Q" | "H";
  } = {},
): Promise<string> {
  const margin = options.margin ?? 1;
  const errorCorrectionLevel = options.errorCorrectionLevel ?? "M";
  const width = options.scale
    // qrcode 的 SVG 渲染器会忽略 scale，需先按真实模块数计算整数像素宽度。
    ? (
      QRCode.create(value, { errorCorrectionLevel }).modules.size +
      margin * 2
    ) * options.scale
    : options.width ?? 240;
  return QRCode.toString(value, {
    type: "svg",
    errorCorrectionLevel,
    margin,
    width,
  });
}

async function readPublishedFileStatus(
  filePath: string,
  statFile: NonNullable<BuildConsoleConnectionSnapshotInput["statFile"]>,
): Promise<{ status: ConsoleConnectionStatus; sizeBytes: number }> {
  try {
    const stats = await statFile(filePath);
    if (!stats.isFile()) {
      return { status: "missing", sizeBytes: 0 };
    }
    return { status: "ok", sizeBytes: Math.max(0, Math.trunc(stats.size)) };
  } catch {
    return { status: "missing", sizeBytes: 0 };
  }
}
