import type {
  MemoryRuleApplicability,
  MemoryRulePlatform,
} from "./memory-governance-types.js";

export type RuleApplicabilityVerdict =
  | "matched_full"
  | "uncertain_pointer"
  | "skipped_inapplicable"
  | "legacy_conservative";

export interface RuleApplicabilityMatchResult {
  verdict: RuleApplicabilityVerdict;
  matchedSignals: string[];
}

export interface RcodexPinnedRulePreset {
  uriSuffix: string;
  titlePattern: RegExp;
  applicability: MemoryRuleApplicability;
}

/**
 * rCodex（remote_vibecoding_app-ab81dcde）现存 4 条项目置顶规则冻结分类清单。
 * 对齐 arch-memory-pr2-contract.md 第 1.3 节。
 */
export const RCODEX_PINNED_RULE_PRESETS: readonly RcodexPinnedRulePreset[] = [
  {
    uriSuffix: "decisions/git-b6f2d7.md",
    titlePattern: /跨项目\s*Git\s*分支管理/i,
    applicability: {
      mode: "conditional",
      taskTypes: ["git_release"],
      pathPrefixes: [".git", "scripts/release_"],
      keywords: [
        "git",
        "branch",
        "merge",
        "rebase",
        "pull",
        "push",
        "commit",
        "worktree",
        "合入",
        "分支",
        "发版",
        "发布",
        "主干",
        "回滚",
        "快进",
        "pr",
      ],
      antiExamples: ["只读记忆/代码评审", "纯文案/视觉讨论"],
    },
  },
  {
    uriSuffix: "decisions/ui-prd-a74157.md",
    titlePattern: /UI\s*文案防废话/i,
    applicability: {
      mode: "conditional",
      taskTypes: ["ui_copy", "console_ui", "mobile_ui"],
      platforms: ["console", "mobile"],
      pathPrefixes: [
        "apps/console/src/",
        "apps/mobile/lib/",
        "services/gateway/src/console-assets/",
      ],
      keywords: [
        "文案",
        "副标题",
        "提示语",
        "弹窗",
        "空状态",
        "按钮",
        "ui",
        "ux",
        "交互",
        "页面",
        "卡片",
        "表单",
        "placeholder",
        "label",
        "copy",
        "prd",
      ],
      antiExamples: ["后端存储/缓存改造", "后台蒸馏", "运维脚本排查"],
    },
  },
  {
    uriSuffix: "pitfalls/android-android_user_home-xdg_config-537a70.md",
    titlePattern: /Android\s*打包签名/i,
    applicability: {
      mode: "conditional",
      taskTypes: ["android_build"],
      platforms: ["android"],
      pathPrefixes: [
        "scripts/build_android_apk.sh",
        "scripts/release_android_app.sh",
        "apps/mobile/android/",
      ],
      keywords: [
        "android",
        "apk",
        "gradle",
        "apksigner",
        "keystore",
        "签名",
        "测试包",
        "打个包",
        "打包",
        "versioncode",
        "build-number",
        "arm64",
      ],
      antiExamples: ["Gateway 记忆检索优化", "Console Web 开发", "纯 iOS 构建"],
    },
  },
  {
    uriSuffix: "decisions/rcodex-mobile-ui-rcodex-mobile-ui-skill-22b7e6.md",
    titlePattern: /rCodex\s*Mobile\s*原生\s*UI/i,
    applicability: {
      mode: "conditional",
      taskTypes: ["mobile_ui"],
      platforms: ["mobile", "android", "ios"],
      pathPrefixes: [
        "apps/mobile/lib/screens/",
        "apps/mobile/lib/widgets/",
        "apps/mobile/lib/theme/",
      ],
      keywords: [
        "flutter",
        "dart",
        "mobile",
        "移动端",
        "手机端",
        "app界面",
        "appthemetokens",
        "appfloatingsurface",
        "胶囊",
        "顶栏",
        "bottomsheet",
        "cupertino",
      ],
      antiExamples: ["服务端存储/接口改造", "Console Web 改动", "Git 分支合并"],
    },
  },
];

export function findRcodexCanonicalApplicability(
  uri: string,
  title?: string,
): MemoryRuleApplicability | undefined {
  const normalizedUri = uri.trim().toLowerCase();
  for (const preset of RCODEX_PINNED_RULE_PRESETS) {
    if (normalizedUri.endsWith(preset.uriSuffix)) {
      return cloneApplicability(preset.applicability);
    }
    if (title && preset.titlePattern.test(title)) {
      return cloneApplicability(preset.applicability);
    }
  }
  return undefined;
}

export function cloneApplicability(app: MemoryRuleApplicability): MemoryRuleApplicability {
  return {
    mode: app.mode,
    ...(app.taskTypes ? { taskTypes: [...app.taskTypes] } : {}),
    ...(app.platforms ? { platforms: [...app.platforms] } : {}),
    ...(app.pathPrefixes ? { pathPrefixes: [...app.pathPrefixes] } : {}),
    ...(app.keywords ? { keywords: [...app.keywords] } : {}),
    ...(app.antiExamples ? { antiExamples: [...app.antiExamples] } : {}),
  };
}

function escapeRegExp(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizePathText(raw: string): string {
  return raw.replace(/\\/g, "/").replace(/^\.\//, "").trim().toLowerCase();
}

function extractQueryPaths(query: string): string[] {
  const matches = query.match(/(?:\.?\/)?(?:[a-zA-Z0-9._-]+\/)+[a-zA-Z0-9._-]*/g) ?? [];
  const gitHidden = /\.git\b/i.test(query) ? [".git"] : [];
  return [...new Set([...matches.map(normalizePathText), ...gitHidden])];
}

function matchesKeyword(queryLower: string, keyword: string): boolean {
  const kw = keyword.trim().toLowerCase();
  if (!kw) return false;
  // 纯 ASCII 短词（如 pr / ui / ux / git）必须按词边界匹配，避免误命中 prompt/build/require。
  if (/^[a-z0-9._-]+$/i.test(kw)) {
    const re = new RegExp(`(?:^|[^a-z0-9_])${escapeRegExp(kw)}(?:$|[^a-z0-9_])`, "i");
    return re.test(queryLower);
  }
  return queryLower.includes(kw);
}

function detectExplicitPlatforms(queryLower: string, paths: readonly string[]): Set<MemoryRulePlatform> {
  const platforms = new Set<MemoryRulePlatform>();
  if (
    /\bandroid\b|\.apk\b|gradle|apksigner|keystore|build-number|versioncode|arm64|build_android_apk/i.test(queryLower)
    || paths.some((p) => p.includes("apps/mobile/android") || p.includes("build_android_apk"))
  ) {
    platforms.add("android");
    platforms.add("mobile");
  }
  if (
    /\bios\b|\.ipa\b|xcode|testflight|cocoapods|release_ios_app/i.test(queryLower)
    || paths.some((p) => p.includes("apps/mobile/ios") || p.includes("release_ios_app"))
  ) {
    platforms.add("ios");
    platforms.add("mobile");
  }
  if (
    /\bmobile\b|flutter|dart|移动端|手机端|app\s*界面|appthemetokens|appfloatingsurface/i.test(queryLower)
    || paths.some((p) => p.startsWith("apps/mobile/"))
  ) {
    platforms.add("mobile");
  }
  if (
    /\bconsole\b|控制台|web\s*端|console-assets/i.test(queryLower)
    || paths.some((p) => p.startsWith("apps/console/") || p.includes("console-assets"))
  ) {
    platforms.add("console");
  }
  if (
    /\bgateway\b|服务端|后端|记忆系统|记忆架构|记忆治理|记忆检索|token\s*预算|v2\s*轨迹|蒸馏|memory-bridge|taskbot|botgroup/i.test(queryLower)
    || paths.some((p) => p.startsWith("services/gateway/src/") && !p.includes("console-assets"))
  ) {
    platforms.add("gateway");
  }
  return platforms;
}

function isPlatformIncompatible(
  rulePlatforms: readonly MemoryRulePlatform[] | undefined,
  detectedPlatforms: Set<MemoryRulePlatform>,
): boolean {
  if (!rulePlatforms || rulePlatforms.length === 0 || detectedPlatforms.size === 0) {
    return false;
  }
  // 若输入显式声明了平台信号，且没有任何一个命中规则要求的平台，则判定为跨平台不适用
  return !rulePlatforms.some((p) => detectedPlatforms.has(p));
}

function detectAmbiguousMatch(
  applicability: MemoryRuleApplicability,
  queryLower: string,
): boolean {
  const tasks = new Set(applicability.taskTypes ?? []);
  if (tasks.has("git_release") && /(?:交付|上线|同步代码|发个版|发版|提测)/i.test(queryLower)) {
    return true;
  }
  if (tasks.has("android_build") && /(?:出包|打个包|发个版|提测包)/i.test(queryLower)) {
    return true;
  }
  if (
    (tasks.has("ui_copy") || tasks.has("mobile_ui") || tasks.has("console_ui"))
    && /(?:调一下界面|改下界面|界面文案|产品讨论|界面优化|弹窗设计)/i.test(queryLower)
  ) {
    return true;
  }
  return false;
}

/**
 * 确定性规则适用性匹配器（0 模型调用）：
 * - 调用方必须先完成 scope 权限与 active 状态过滤；
 * - 未配置 applicability 的历史置顶项返回 `legacy_conservative`；
 * - `conditional` 命中路径/关键词（且未跨平台互斥）返回 `matched_full`；
 * - 信号模糊或空查询返回 `uncertain_pointer`；明确无关域返回 `skipped_inapplicable`。
 */
export function evaluateRuleApplicability(input: {
  applicability?: MemoryRuleApplicability;
  query: string;
  targetPaths?: readonly string[];
}): RuleApplicabilityMatchResult {
  const { applicability, query } = input;
  if (!applicability) {
    return { verdict: "legacy_conservative", matchedSignals: [] };
  }
  if (applicability.mode === "always") {
    return { verdict: "matched_full", matchedSignals: ["mode:always"] };
  }

  const normalizedQuery = query.normalize("NFKC").trim();
  if (!normalizedQuery && (!input.targetPaths || input.targetPaths.length === 0)) {
    return { verdict: "uncertain_pointer", matchedSignals: ["empty_query"] };
  }

  const queryLower = normalizedQuery.toLowerCase();
  const normalizedPaths = [
    ...extractQueryPaths(normalizedQuery),
    ...(input.targetPaths ?? []).map(normalizePathText),
  ].filter(Boolean);
  const detectedPlatforms = detectExplicitPlatforms(queryLower, normalizedPaths);

  if (isPlatformIncompatible(applicability.platforms, detectedPlatforms)) {
    return { verdict: "skipped_inapplicable", matchedSignals: [] };
  }

  const matchedSignals: string[] = [];
  for (const prefix of applicability.pathPrefixes ?? []) {
    const p = normalizePathText(prefix);
    if (!p) continue;
    if (normalizedPaths.some((item) => item.startsWith(p) || item.includes(p)) || queryLower.includes(p)) {
      matchedSignals.push(`path:${prefix}`);
    }
  }
  for (const kw of applicability.keywords ?? []) {
    if (matchesKeyword(queryLower, kw)) {
      matchedSignals.push(`kw:${kw}`);
    }
  }

  if (matchedSignals.length > 0) {
    return { verdict: "matched_full", matchedSignals };
  }

  if (detectAmbiguousMatch(applicability, queryLower)) {
    return { verdict: "uncertain_pointer", matchedSignals: ["ambiguous"] };
  }

  return { verdict: "skipped_inapplicable", matchedSignals: [] };
}

/**
 * 为 `searchCache` 生成与适用性信号一致的稳定签名（不含敏感正文，仅含平台/路径桶标签）。
 */
export function computeRecallSignalSignature(
  query: string,
  targetPaths?: readonly string[],
): string {
  const normalizedQuery = query.normalize("NFKC").trim().toLowerCase();
  const paths = [
    ...extractQueryPaths(normalizedQuery),
    ...(targetPaths ?? []).map(normalizePathText),
  ].filter(Boolean);
  const platforms = [...detectExplicitPlatforms(normalizedQuery, paths)].sort();
  const pathHeads = [...new Set(paths.map((p) => p.split("/").slice(0, 3).join("/")))].sort().slice(0, 6);
  return `p=${platforms.join(",")}|d=${pathHeads.join(",")}`;
}
