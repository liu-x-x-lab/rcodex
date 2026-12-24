import { requestManifest, diagnoseUpdateFailure, publicManifestUrl, UpdateCheckError } from "./update-network.js";
import fs from "node:fs/promises";
import path from "node:path";

const MAX_GATEWAY_RELEASE_HIGHLIGHTS = 5;
const MAX_GATEWAY_RELEASE_HIGHLIGHT_LENGTH = 160;

export interface UpdateManifest {
  channel?: string;
  publishedAt?: string;
  gateway?: {
    latestVersion?: string;
    image?: string;
    upgradeDocUrl?: string;
    releaseNotesUrl?: string;
    releaseHighlights?: string[];
  };
  app?: {
    latestVersion?: string;
    apkUrl?: string;
    ipaUrl?: string;
    releaseNotesUrl?: string;
  };
  compatibility?: {
    minAppVersion?: string;
    minGatewayVersion?: string;
  };
}

export interface GatewayUpdateStatus {
  latestVersion: string;
  hasUpdate: boolean;
  image: string;
  upgradeDocUrl: string;
  releaseHighlights: string[];
  publishedAt?: string;
  releaseNotesUrl?: string;
  lastCheckedAt: string;
  errorMessage?: string;
  errorCode?: string;
  sourceUrl?: string;
  hint?: string;
}

export interface AppCompatibilityStatus {
  latestVersion: string;
  minSupportedVersion: string;
  recommendedUpgrade: boolean;
  forceUpgrade: boolean;
}

export interface UpdateSnapshot {
  updateSourceUrl: string;
  gatewayUpdate: GatewayUpdateStatus | null;
  appCompatibility: AppCompatibilityStatus | null;
}

interface FetchUpdateSnapshotArgs {
  manifestUrl: string;
  currentGatewayVersion: string;
  fetchFn?: typeof fetch;
}

interface UpdateManifestServiceOptions {
  manifestUrl: string;
  currentGatewayVersion: string;
  manifestFilePath?: string;
  cacheTtlMs?: number;
  fetchFn?: typeof fetch;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function hasString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

// 仅允许 http/https 协议的外链，防止恶意清单通过 javascript:/data: 等协议注入。
function normalizeHttpUrl(value: unknown): string | undefined {
  if (!hasString(value)) {
    return undefined;
  }

  const trimmed = value.trim();
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return trimmed;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function parseReleaseHighlights(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim().slice(0, MAX_GATEWAY_RELEASE_HIGHLIGHT_LENGTH))
    .filter(Boolean)
    .slice(0, MAX_GATEWAY_RELEASE_HIGHLIGHTS);
}

function parseVersionParts(version: string): number[] {
  const normalized = version.trim().replace(/^v/i, "").split("-")[0];
  return normalized.split(".").map((item) => Number.parseInt(item, 10) || 0);
}

// 这里只做三段式语义版本比较，足够覆盖当前 rCodex 的发布命名规则。
export function compareVersions(left: string, right: string): number {
  const leftParts = parseVersionParts(left);
  const rightParts = parseVersionParts(right);
  const maxLength = Math.max(leftParts.length, rightParts.length);

  for (let index = 0; index < maxLength; index += 1) {
    const leftValue = leftParts[index] ?? 0;
    const rightValue = rightParts[index] ?? 0;
    if (leftValue > rightValue) {
      return 1;
    }

    if (leftValue < rightValue) {
      return -1;
    }
  }

  return 0;
}

export function parseUpdateManifest(payload: unknown): UpdateManifest | null {
  if (!isRecord(payload)) {
    return null;
  }

  return {
    channel: hasString(payload.channel) ? payload.channel : undefined,
    publishedAt: hasString(payload.publishedAt) ? payload.publishedAt.trim() : undefined,
    gateway: isRecord(payload.gateway)
      ? {
          latestVersion: hasString(payload.gateway.latestVersion)
            ? payload.gateway.latestVersion
            : undefined,
          image: hasString(payload.gateway.image) ? payload.gateway.image : undefined,
          upgradeDocUrl: hasString(payload.gateway.upgradeDocUrl)
            ? payload.gateway.upgradeDocUrl
            : undefined,
          releaseNotesUrl: normalizeHttpUrl(payload.gateway.releaseNotesUrl),
          releaseHighlights: parseReleaseHighlights(payload.gateway.releaseHighlights),
        }
      : undefined,
    app: isRecord(payload.app)
      ? {
          latestVersion: hasString(payload.app.latestVersion)
            ? payload.app.latestVersion
            : undefined,
          apkUrl: hasString(payload.app.apkUrl) ? payload.app.apkUrl : undefined,
          ipaUrl: hasString(payload.app.ipaUrl) ? payload.app.ipaUrl : undefined,
          releaseNotesUrl: hasString(payload.app.releaseNotesUrl)
            ? payload.app.releaseNotesUrl
            : undefined,
        }
      : undefined,
    compatibility: isRecord(payload.compatibility)
      ? {
          minAppVersion: hasString(payload.compatibility.minAppVersion)
            ? payload.compatibility.minAppVersion
            : undefined,
          minGatewayVersion: hasString(payload.compatibility.minGatewayVersion)
            ? payload.compatibility.minGatewayVersion
            : undefined,
        }
      : undefined,
  };
}

export function buildUpdateSnapshot(
  manifest: UpdateManifest,
  currentGatewayVersion: string,
  manifestUrl: string,
  checkedAt = new Date().toISOString(),
): UpdateSnapshot {
  const gatewayLatestVersion = manifest.gateway?.latestVersion ?? "";
  const publishedAt = hasString(manifest.publishedAt) ? manifest.publishedAt.trim() : undefined;
  const releaseNotesUrl = normalizeHttpUrl(manifest.gateway?.releaseNotesUrl);
  const appLatestVersion = manifest.app?.latestVersion ?? "";
  const minGatewayVersion = manifest.compatibility?.minGatewayVersion ?? "";
  const minAppVersion = manifest.compatibility?.minAppVersion ?? "";

  return {
    updateSourceUrl: manifestUrl,
    gatewayUpdate: gatewayLatestVersion
      ? {
          latestVersion: gatewayLatestVersion,
          hasUpdate: compareVersions(gatewayLatestVersion, currentGatewayVersion) > 0,
          image: manifest.gateway?.image ?? "",
          upgradeDocUrl: manifest.gateway?.upgradeDocUrl ?? "",
          releaseHighlights: manifest.gateway?.releaseHighlights ?? [],
          ...(publishedAt ? { publishedAt } : {}),
          ...(releaseNotesUrl ? { releaseNotesUrl } : {}),
          lastCheckedAt: checkedAt,
        }
      : null,
    appCompatibility:
      appLatestVersion || minAppVersion
        ? {
            latestVersion: appLatestVersion,
            minSupportedVersion: minAppVersion,
            recommendedUpgrade: Boolean(
              appLatestVersion && compareVersions(appLatestVersion, minAppVersion || "0.0.0") >= 0,
            ),
            forceUpgrade: Boolean(
              minGatewayVersion && compareVersions(currentGatewayVersion, minGatewayVersion) < 0,
            ),
          }
        : null,
  };
}

export async function fetchUpdateSnapshot({
  manifestUrl,
  currentGatewayVersion,
  fetchFn = fetch,
}: FetchUpdateSnapshotArgs): Promise<UpdateSnapshot> {
  if (!hasString(manifestUrl)) {
    return {
      updateSourceUrl: "",
      gatewayUpdate: null,
      appCompatibility: null,
    };
  }

  const payload = await requestManifest(manifestUrl, fetchFn);
  const manifest = parseUpdateManifest(payload);
  if (!manifest) {
    throw new UpdateCheckError("update_invalid", "版本清单格式不合法", publicManifestUrl(manifestUrl), "请核对更新源地址。");
  }

  return buildUpdateSnapshot(manifest, currentGatewayVersion, publicManifestUrl(manifestUrl));
}

export class UpdateManifestService {
  private readonly manifestUrl: string;

  private readonly currentGatewayVersion: string;

  private readonly manifestFilePath: string;

  private readonly cacheTtlMs: number;

  private readonly fetchFn: typeof fetch;

  private cachedSnapshot: UpdateSnapshot | null = null;

  private cachedAt = 0;

  private inflight: Promise<UpdateSnapshot> | null = null;

  constructor(options: UpdateManifestServiceOptions) {
    this.manifestUrl = options.manifestUrl;
    this.currentGatewayVersion = options.currentGatewayVersion;
    this.manifestFilePath = options.manifestFilePath ?? "";
    this.cacheTtlMs = options.cacheTtlMs ?? 5 * 60 * 1000;
    this.fetchFn = options.fetchFn ?? fetch;
  }

  async readLocalManifest(): Promise<UpdateManifest | null> {
    if (!hasString(this.manifestFilePath)) {
      return null;
    }

    try {
      const resolvedPath = path.resolve(process.cwd(), this.manifestFilePath);
      const content = await fs.readFile(resolvedPath, "utf-8");
      return parseUpdateManifest(JSON.parse(content));
    } catch {
      return null;
    }
  }

  async getSnapshot(): Promise<UpdateSnapshot> {
    if (!hasString(this.manifestUrl)) {
      const localManifest = await this.readLocalManifest();
      if (localManifest) {
        return buildUpdateSnapshot(localManifest, this.currentGatewayVersion, "");
      }

      return {
        updateSourceUrl: "",
        gatewayUpdate: null,
        appCompatibility: null,
      };
    }

    const now = Date.now();
    if (this.cachedSnapshot && now - this.cachedAt < this.cacheTtlMs) {
      return this.cachedSnapshot;
    }

    if (this.inflight) {
      return this.inflight;
    }

    this.inflight = fetchUpdateSnapshot({
      manifestUrl: this.manifestUrl,
      currentGatewayVersion: this.currentGatewayVersion,
      fetchFn: this.fetchFn,
    })
      .catch((error) => {
        const diagnostic = diagnoseUpdateFailure(error, this.manifestUrl);
        return {
          updateSourceUrl: diagnostic.sourceUrl,
          gatewayUpdate: {
            latestVersion: "",
            hasUpdate: false,
            image: "",
            upgradeDocUrl: "",
            releaseHighlights: [],
            lastCheckedAt: new Date().toISOString(),
            errorMessage: diagnostic.message,
            errorCode: diagnostic.errorCode,
            sourceUrl: diagnostic.sourceUrl,
            hint: diagnostic.hint,
          },
          appCompatibility: null,
        } satisfies UpdateSnapshot;
      })
      .then((snapshot) => {
        this.cachedSnapshot = snapshot;
        this.cachedAt = Date.now();
        this.inflight = null;
        return snapshot;
      });

    return this.inflight;
  }
}
