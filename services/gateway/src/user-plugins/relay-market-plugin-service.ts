import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { RelayBundleService } from "../market/relay-bundle-service.js";
import { pluginInfo } from "../market/plugin-permissions.js";
import { guard } from "../market/ustar-bundle.js";
import { fail } from "../templates/market-transport.js";
import type { MarketService } from "../templates/market-service.js";
import type { UserPluginManager } from "./manager.js";
import {
  USER_PLUGIN_MANIFEST_FILENAME,
  USER_PLUGIN_ID_RE,
} from "./manifest.js";

export function relayPlugins(
  market: MarketService,
  manager: UserPluginManager,
) {
  return new RelayBundleService(market, {
    kind: "plugin",
    async directory(id) {
      await manager.initialize();
      if (!USER_PLUGIN_ID_RE.test(id) || !manager.getPlugin(id))
        fail("plugin_not_found", 404);
      return path.join(manager.pluginsDir, id);
    },
    prepare(files) {
      const manifest = files.get(USER_PLUGIN_MANIFEST_FILENAME);
      guard(manifest && !files.has("manifest.json"), "market_manifest_invalid");
      files.delete(USER_PLUGIN_MANIFEST_FILENAME);
      files.set("manifest.json", manifest);
    },
    inspect: pluginInfo,
    authorize(body, asset) {
      if (
        body.confirmRiskAcknowledged !== true ||
        typeof body.acknowledgedFingerprint !== "string"
      )
        fail("plugin_risk_confirmation_required");
      const permissions = asset.permissions as
        { fingerprint?: string } | undefined;
      if (
        !permissions?.fingerprint ||
        permissions.fingerprint !== body.acknowledgedFingerprint
      )
        fail("plugin_permission_changed", 409);
    },
    async install(files, body, asset) {
      const { id, permissions } = pluginInfo(files);
      if (
        !isDeepStrictEqual(permissions, asset.permissions) ||
        permissions.fingerprint !== body.acknowledgedFingerprint
      )
        fail("plugin_permission_changed", 409);
      files.set(USER_PLUGIN_MANIFEST_FILENAME, files.get("manifest.json")!);
      files.delete("manifest.json");
      return {
        plugin: await manager.installCommunity(
          id,
          String(asset.id),
          files,
          body.conflictMode === "upgrade",
        ),
      };
    },
  });
}
