import assert from "node:assert/strict"
import test from "node:test"
import {
  DEFAULT_DREAM_CONFIG,
  DREAM_GRAY_ZONE_MAX_BOUND,
  DREAM_GRAY_ZONE_MIN_BOUND,
  DREAM_MAX_CLUSTERS_OPTIONS,
  classifyDreamSimilarityZone,
  clampDreamThresholds,
  createEmptyDreamOverview,
  formatDreamDurationMs,
  formatDreamTokenCompact,
  formatDreamTrendDateLabel,
  hasDreamOverviewActivity,
  parseDreamBucketRange,
  resolveDreamDisplayModel,
} from "../src/components/memory-governance/memory-dream-helpers.ts"
import { translateConsoleText } from "../src/lib/i18n-en.ts"

test("dream defaults and threshold bounds follow 0.25~0.35 gray-zone and maxClusters 12..32", () => {
  assert.equal(DEFAULT_DREAM_CONFIG.grayZoneMin, 0.3)
  assert.equal(DEFAULT_DREAM_CONFIG.maxClustersPerRun, 12)
  assert.equal(DEFAULT_DREAM_CONFIG.model, "")
  assert.equal(DREAM_GRAY_ZONE_MIN_BOUND, 0.25)
  assert.equal(DREAM_GRAY_ZONE_MAX_BOUND, 0.35)
  assert.ok(DREAM_MAX_CLUSTERS_OPTIONS.includes(12))
  assert.equal(Math.max(...DREAM_MAX_CLUSTERS_OPTIONS), 32)

  assert.deepEqual(clampDreamThresholds("low", 0.2, 0.3, 0.85), {
    grayZoneMin: 0.25,
    autoMergeMin: 0.85,
  })
  assert.deepEqual(clampDreamThresholds("low", 0.42, 0.3, 0.85), {
    grayZoneMin: 0.35,
    autoMergeMin: 0.85,
  })
  assert.deepEqual(clampDreamThresholds("high", 0.78, 0.3, 0.85), {
    grayZoneMin: 0.3,
    autoMergeMin: 0.78,
  })
})

test("resolveDreamDisplayModel prefers backend resolved model and falls back cleanly", () => {
  const overview = createEmptyDreamOverview()
  assert.equal(resolveDreamDisplayModel(overview), "跟随群模型")

  overview.config.model = "auto"
  assert.equal(resolveDreamDisplayModel(overview), "跟随群模型")

  overview.runtime.effectiveModel = "deepseek-chat"
  assert.equal(resolveDreamDisplayModel(overview), "deepseek-chat")

  overview.resolvedModel = "gpt-5.4-mini"
  assert.equal(resolveDreamDisplayModel(overview), "gpt-5.4-mini")
})

test("formatters, bucket parser, and activity check handle boundary inputs cleanly", () => {
  assert.equal(formatDreamTokenCompact(0), "0")
  assert.equal(formatDreamTokenCompact(650), "650")
  assert.equal(formatDreamTokenCompact(18_420), "18.4k")
  assert.equal(formatDreamTokenCompact(120_000), "120k")

  assert.equal(formatDreamDurationMs(null), "")
  assert.equal(formatDreamDurationMs(2400), "2.4s")
  assert.equal(formatDreamDurationMs(42_000), "42s")
  assert.equal(formatDreamDurationMs(75_000), "1m 15s")

  assert.equal(formatDreamTrendDateLabel("2026-12-07"), "12/07")
  assert.equal(formatDreamTrendDateLabel("12/07"), "12/07")

  assert.deepEqual(parseDreamBucketRange({ bucket: "0.30-0.60", count: 5, mergedCount: 0 }), {
    min: 0.3,
    max: 0.6,
  })
  assert.equal(classifyDreamSimilarityZone(0.26, 0.3, 0.85), "idle")
  assert.equal(classifyDreamSimilarityZone(0.55, 0.3, 0.85), "gray")
  assert.equal(classifyDreamSimilarityZone(0.9, 0.3, 0.85), "high")

  const empty = createEmptyDreamOverview()
  assert.equal(hasDreamOverviewActivity(empty), false)
  assert.equal(empty.config.grayZoneMin, 0.3)
  assert.equal(empty.config.autoMergeMin, 0.85)
  assert.equal(empty.similarityHistogram.length, 4)

  empty.kpi.totalRuns = 1
  assert.equal(hasDreamOverviewActivity(empty), true)
})

test("dream consolidation exact and dynamic English translations cover key UI templates", () => {
  assert.equal(translateConsoleText("记忆整理", "en"), "Memory Consolidation")
  assert.equal(translateConsoleText("所用模型", "en"), "Model")
  assert.equal(translateConsoleText("跟随群模型", "en"), "Follow group model")
  assert.equal(translateConsoleText("待同步", "en"), "Sync pending")
  assert.equal(translateConsoleText("保持独立 (<0.30)", "en"), "Separate (<0.30)")
  assert.equal(translateConsoleText("模型复核 (0.30–0.85)", "en"), "Model review (0.30–0.85)")
  assert.equal(translateConsoleText("自动合并 (≥0.85)", "en"), "Auto-merge (≥0.85)")
  assert.equal(translateConsoleText("3 条 → 1 组", "en"), "3 items → 1 group")
  assert.equal(translateConsoleText("撤销率 2.3%", "en"), "Rollback 2.3%")
  assert.equal(translateConsoleText("撤销率 0%", "en"), "Rollback 0%")
})
