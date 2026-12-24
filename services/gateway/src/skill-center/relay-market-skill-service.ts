import path from "node:path";
import { skillInfo } from "../market/bundle-risk-scanner.js";
import { RelayBundleService } from "../market/relay-bundle-service.js";
import type { MarketService } from "../templates/market-service.js";
import { fail } from "../templates/market-transport.js";
import type { SkillCenterManager } from "./manager.js";
export function relaySkills(
  market: MarketService,
  manager: SkillCenterManager,
) {
  return new RelayBundleService(market, {
    kind: "skill",
    async directory(id) {
      await manager.initialize();
      if (!manager.findByLocalId(id)) fail("skill_not_found", 404);
      return path.join(manager.skillsDir, id);
    },
    inspect(files) {
      return {
        ...skillInfo(files),
        markdown: files.get("SKILL.md")!.toString("utf8"),
      };
    },
    async install(files, body, asset) {
      await manager.initialize();
      const info = skillInfo(files),
        mode = body.conflictMode ?? body.conflictStrategy;
      const suggestedSkillId =
        info.name.slice(0, 46) + "-" + String(asset.id).slice(4);
      const id =
        mode === "rename"
          ? (body.newId ?? body.targetId ?? suggestedSkillId)
          : info.name;
      if (typeof id !== "string" || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id))
        fail("skill_id_invalid");
      const existing = manager.findByLocalId(id);
      if (existing && mode !== "overwrite")
        fail("skill_id_conflict", 409, {
          suggestedSkillId,
          existingSkillId: id,
        });
      const input = {
        ...info,
        bundle: files,
        markdown: files.get("SKILL.md")!.toString("utf8"),
        marketMeta: {
          marketSourceId: "relay",
          marketId: String(asset.id),
          marketVersion: String(asset.version),
        },
      };
      const skill = existing
        ? await manager.replaceSkillFromMarketUpdate(id, {
            ...input,
            expectedEntry: existing,
          })
        : await manager.createSkill({ ...input, id, enabled: true });
      return { skill };
    },
  });
}
