#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const MAX_FILE_BYTES = 50 * 1024 * 1024;
const MAX_TEXT_SCAN_BYTES = 2 * 1024 * 1024;

const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  ".dart_tool",
  "build",
  "dist",
  ".local",
  ".worktrees",
  ".claude",
  ".codex",
  ".codex-home",
  ".agents",
  ".aws",
  ".rcodex",
  ".superpowers",
  "__pycache__",
]);

const RUNTIME_IGNORED_PREFIXES = [
  "services/gateway/backups/",
  "services/gateway/plugins/store/",
  "services/gateway/data/",
  "services/gateway/sessions/",
];

// 本地 IDE 与工具链生成且已被 .gitignore 忽略的路径：repo 模式跳过，export 模式严禁存在。
const REPO_ONLY_IGNORED_DIR_NAMES = new Set([".idea"]);
const REPO_ONLY_IGNORED_FILES = new Set([
  "apps/desktop_flutter/.flutter-plugins-dependencies",
  "apps/mobile/.flutter-plugins",
  "apps/mobile/.flutter-plugins-dependencies",
  "apps/mobile/android/local.properties",
  "apps/mobile/android/key.properties",
  "apps/mobile/ios/Flutter/LocalSigning.xcconfig",
  "apps/mobile/ios/Flutter/Generated.xcconfig",
  "apps/mobile/ios/Flutter/flutter_export_environment.sh",
]);

const REPO_INTERNAL_PREFIXES = [
  "AGENTS.md",
  "AGENTS.local.md",
  "AGENTS.local.env",
  "PROJECT_DESIGN.md",
  "process_log.md",
  "docs/ops/",
  "docs/plans/",
  "docs/research/",
  "docs/archive/",
  "docs/internal/",
  "docs/superpowers/",
  "deploy/version/tests/",
];

// 导出到开源仓库时严禁保留的内部过程文档与私有基础设施脚本。
const EXPORT_FORBIDDEN_PATHS = [
  "AGENTS.md",
  "AGENTS.local.md",
  "AGENTS.local.env",
  "PROJECT_DESIGN.md",
  "process_log.md",
  "docs/ops",
  "docs/plans",
  "docs/research",
  "docs/archive",
  "docs/internal",
  "docs/superpowers",
  "deploy/version/releases",
  "deploy/version/tests",
  "apps/desktop_flutter",
  "packages/rcodex_desktop_host",
  "scripts/build_desktop_flutter_local.sh",
  "scripts/build_desktop_flutter_local.ps1",
  "scripts/package_desktop_gateway_runtime.sh",
  "scripts/package_desktop_gateway_runtime.ps1",
  "docs/deploy/desktop-release-runbook.md",
  "docs/deploy/private-docker-distribution.md",
  "config/desktop-build.env.example",
  "scripts/release_ios_app.sh",
  "scripts/release_android_app.sh",
  "scripts/remote_pull_repo.sh",
  "scripts/publish_desktop_r2.sh",
  "scripts/publish_r2_assets.sh",
  "scripts/publish_r2_assets_plan.mjs",
  "scripts/build_desktop_macos_remote.sh",
  "scripts/build_desktop_windows_remote.sh",
  "scripts/build_desktop_release.sh",
  "scripts/lib/desktop_macos_remote_runner.sh",
  "scripts/lib/desktop_windows_remote_runner.sh",
  "scripts/lib/load_local_secrets.sh",
  "scripts/gateway_dev_service.sh",
  "scripts/git_commit.sh",
  "scripts/export_opensource_repo.sh",
  "scripts/review",
  "apps/website",
  "services/relay",
  "docs/deploy/relay-internal-beta.md",
  "scripts/relay_internal_beta_smoke.mjs",
  "scripts/archive_logs.py",
  "scripts/test_archive_logs.py",
  "scripts/recover_usage_ledger_history.mjs",
  "scripts/export_usage_history_supplement.mjs",
  "scripts/lib/usage_ledger_recovery.mjs",
  "scripts/usage_ledger_recovery.test.mjs",
  "scripts/openai-image-mcp",
  "scripts/android_local_device.ps1",
  "scripts/generate_mobile_app_icons.py",
  "scripts/build_skill_marketplace_index.mjs",
  "scripts/skill-marketplace-sources.json",
  "scripts/gateway_service.sh",
  "scripts/gateway_watchdog.sh",
  "scripts/gateway_watchdog.test.mjs",
  "design/rcodex-logo-redraw",
  ".agents",
];

const BINARY_EXTENSIONS = new Set([
  ".ttf",
  ".otf",
  ".woff",
  ".woff2",
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".exe",
  ".so",
  ".dylib",
  ".dll",
  ".a",
  ".o",
  ".jar",
  ".zip",
  ".tar",
  ".gz",
  ".br",
  ".pdf",
  ".apk",
  ".ipa",
]);

const REQUIRED_GOVERNANCE_FILES = [
  "LICENSE",
  "agents-dev.md",
  "THIRD_PARTY_NOTICES.md",
  "CONTRIBUTING.md",
  "SECURITY.md",
  "CODE_OF_CONDUCT.md",
  "README.md",
  "README.en.md",
  "services/gateway/LICENSE",
  "plugins/feishu/LICENSE",
];

const SUBPACKAGE_JSON_PATHS = [
  "services/gateway/package.json",
  "apps/desktop/package.json",
  "plugins/feishu/package.json",
];

// 通用高风险凭据模式（不含任何个人或内网专属标识；私有词表通过 .local/audit-private-patterns.json 在本机注入）。
const SECRET_PATTERNS = [
  {
    label: "私钥块",
    regex: new RegExp("-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE " + "KEY-----"),
  },
  {
    label: "npm Token",
    regex: new RegExp("\\bnpm_" + "[A-Za-z0-9]{20,}\\b"),
  },
  {
    label: "GitHub Token",
    regex: new RegExp("\\bghp_" + "[A-Za-z0-9]{20,}\\b"),
  },
  {
    label: "AWS Access Key",
    regex: new RegExp("\\bAKIA" + "[0-9A-Z]{16}\\b"),
  },
];

function findMainRepoPrivatePatterns(startDir) {
  try {
    const commonDir = execFileSync("git", ["rev-parse", "--git-common-dir"], {
      cwd: startDir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (!commonDir) return "";
    const resolvedCommonDir = path.resolve(startDir, commonDir);
    const mainRoot = path.dirname(resolvedCommonDir);
    const candidate = path.join(mainRoot, ".local/audit-private-patterns.json");
    return existsSync(candidate) ? candidate : "";
  } catch {
    return "";
  }
}

async function loadPrivatePatterns(privatePatternsPath) {
  if (!privatePatternsPath || !existsSync(privatePatternsPath)) {
    return [];
  }
  const raw = JSON.parse(await fs.readFile(privatePatternsPath, "utf8"));
  const entries = Array.isArray(raw) ? raw : Array.isArray(raw?.patterns) ? raw.patterns : [];
  return entries
    .filter((entry) => entry && typeof entry.label === "string" && typeof entry.pattern === "string")
    .map((entry) => ({
      label: entry.label,
      regex: new RegExp(entry.pattern, typeof entry.flags === "string" ? entry.flags : ""),
    }));
}

const CREDENTIAL_URL_REGEX = /https?:\/\/[^/\s:@"'`<>]+:[^/\s:@"'`<>]{6,}@[^\s/"'`<>]+/g;
const SYNTHETIC_SK_REGEX = new RegExp("\\bsk-" + "[A-Za-z0-9]{20,}\\b", "g");
const SYNTHETIC_SK_ALLOWED_FILES = new Set([
  "services/gateway/scripts/memory-extraction-eval-fixtures.ts",
]);

function normalizeRel(relPath) {
  return relPath.split(path.sep).join("/");
}

function isUnderPrefix(relPath, prefix) {
  if (prefix.endsWith("/")) {
    return relPath.startsWith(prefix);
  }
  return relPath === prefix || relPath.startsWith(`${prefix}/`);
}

function isAllowedCredentialUrl(match) {
  return (
    /example\.(?:com|org|net|test)|\.invalid\b/i.test(match)
    || /127\.0\.0\.1|localhost/.test(match)
    || /<[^>]+>/.test(match)
    || /user:token@|password@/i.test(match)
  );
}

async function collectFiles(rootDir, mode) {
  const files = [];
  const queue = [""];

  while (queue.length > 0) {
    const relDir = queue.pop();
    const absDir = relDir ? path.join(rootDir, relDir) : rootDir;
    const entries = await fs.readdir(absDir, { withFileTypes: true });
    for (const entry of entries) {
      const relPath = relDir ? `${relDir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue;
        if (mode === "repo" && REPO_ONLY_IGNORED_DIR_NAMES.has(entry.name)) continue;
        if (RUNTIME_IGNORED_PREFIXES.some((prefix) => isUnderPrefix(relPath, prefix.slice(0, -1)))) {
          continue;
        }
        if (mode === "repo" && REPO_INTERNAL_PREFIXES.some((prefix) => isUnderPrefix(relPath, prefix.replace(/\/$/, "")))) {
          continue;
        }
        queue.push(relPath);
      } else if (entry.isFile()) {
        const normalized = normalizeRel(relPath);
        if (mode === "repo") {
          if (REPO_INTERNAL_PREFIXES.some((prefix) => isUnderPrefix(normalized, prefix))) continue;
          if (REPO_ONLY_IGNORED_FILES.has(normalized) || normalized.endsWith(".log")) continue;
        }
        files.push(relPath);
      }
    }
  }

  return files.sort();
}

/**
 * 审计仓库或导出的开源快照是否满足 AGPL-3.0 合规与脱敏要求。
 * 单次线性遍历目录，大文件（>2MiB）与二进制资产跳过正则扫描，保证有界内存开销。
 */
export async function auditOpensourceReadiness({
  rootDir,
  mode = "repo",
  privatePatternsFile = "",
}) {
  if (mode !== "repo" && mode !== "export") {
    throw new Error(`不支持的审计模式: ${mode}`);
  }

  const resolvedRoot = path.resolve(rootDir);
  const defaultLocalPatterns = path.join(resolvedRoot, ".local/audit-private-patterns.json");
  const scriptRoot = path.resolve(import.meta.dirname, "..");
  const scriptLocalPatterns = path.join(scriptRoot, ".local/audit-private-patterns.json");
  const resolvedPrivatePatterns = privatePatternsFile
    ? path.resolve(privatePatternsFile)
    : existsSync(defaultLocalPatterns)
      ? defaultLocalPatterns
      : existsSync(scriptLocalPatterns)
        ? scriptLocalPatterns
        : findMainRepoPrivatePatterns(resolvedRoot) || findMainRepoPrivatePatterns(scriptRoot);
  const privatePatterns = await loadPrivatePatterns(resolvedPrivatePatterns);
  const errors = [];

  for (const relPath of REQUIRED_GOVERNANCE_FILES) {
    if (!existsSync(path.join(resolvedRoot, relPath))) {
      errors.push(`缺少必要开源文档: ${relPath}`);
    }
  }

  const licensePath = path.join(resolvedRoot, "LICENSE");
  if (existsSync(licensePath)) {
    const licenseText = await fs.readFile(licensePath, "utf8");
    if (!licenseText.includes("GNU AFFERO GENERAL PUBLIC LICENSE") || !licenseText.includes("Version 3")) {
      errors.push("根目录 LICENSE 不是完整的 GNU AGPL-3.0 协议文本");
    }
  }

  for (const relPkg of SUBPACKAGE_JSON_PATHS) {
    const absPkg = path.join(resolvedRoot, relPkg);
    if (!existsSync(absPkg)) {
      errors.push(`缺少子包清单: ${relPkg}`);
      continue;
    }
    const pkg = JSON.parse(await fs.readFile(absPkg, "utf8"));
    if (pkg.license !== "AGPL-3.0-only") {
      errors.push(`${relPkg}: license 必须声明为 AGPL-3.0-only（当前为 ${pkg.license ?? "未声明"}）`);
    }
    if (relPkg === "services/gateway/package.json") {
      if (pkg.dependencies?.gsap || pkg.devDependencies?.gsap) {
        errors.push("services/gateway/package.json 仍包含不兼容 AGPL-3.0 的 gsap 依赖");
      }
    }
  }

  for (const forbiddenVendor of [
    "apps/website/vendor/gsap.min.js",
    "apps/website/vendor/ScrollTrigger.min.js",
    "services/gateway/src/console-assets/vendor/gsap-3.12.5.min.js",
  ]) {
    if (existsSync(path.join(resolvedRoot, forbiddenVendor))) {
      errors.push(`仍存在禁止的 GSAP 产物: ${forbiddenVendor}`);
    }
  }

  if (mode === "export") {
    for (const forbiddenPath of EXPORT_FORBIDDEN_PATHS) {
      if (existsSync(path.join(resolvedRoot, forbiddenPath))) {
        errors.push(`export 模式不得包含内部文件或目录: ${forbiddenPath}`);
      }
    }
    for (const localOnlyFile of REPO_ONLY_IGNORED_FILES) {
      if (existsSync(path.join(resolvedRoot, localOnlyFile))) {
        errors.push(`export 模式不得包含本机生成或私有文件: ${localOnlyFile}`);
      }
    }
  }

  const files = await collectFiles(resolvedRoot, mode);
  let skippedFiles = 0;

  for (const rawRelPath of files) {
    const relPath = normalizeRel(rawRelPath);
    const absPath = path.join(resolvedRoot, rawRelPath);
    const stat = await fs.stat(absPath);

    if (stat.size > MAX_FILE_BYTES) {
      errors.push(`${relPath}: 文件体积 ${(stat.size / (1024 * 1024)).toFixed(2)} MiB 超过 50 MiB 上限`);
    }

    const ext = path.extname(relPath).toLowerCase();
    if (
      BINARY_EXTENSIONS.has(ext)
      || stat.size > MAX_TEXT_SCAN_BYTES
      || relPath.endsWith("package-lock.json")
      || relPath.endsWith("pubspec.lock")
    ) {
      skippedFiles += 1;
      continue;
    }

    const text = await fs.readFile(absPath, "utf8");

    if (
      (relPath.startsWith("services/gateway/src/") || relPath.startsWith("apps/website/"))
      && !relPath.endsWith("check-site.mjs")
      && !relPath.endsWith(".test.ts")
      && /\bgsap\b/i.test(text)
    ) {
      errors.push(`${relPath}: 源码中仍引用 gsap`);
    }

    for (const rule of privatePatterns) {
      if (rule.regex.test(text)) {
        errors.push(`${relPath}: 命中私有敏感规则 [${rule.label}]`);
      }
    }

    for (const rule of SECRET_PATTERNS) {
      if (rule.regex.test(text)) {
        errors.push(`${relPath}: 命中高风险凭据规则 [${rule.label}]`);
      }
    }

    for (const match of text.match(CREDENTIAL_URL_REGEX) ?? []) {
      if (!isAllowedCredentialUrl(match)) {
        errors.push(`${relPath}: 疑似包含带明文账号密码的 URL (${match.slice(0, 32)}...)`);
      }
    }

    if (!SYNTHETIC_SK_ALLOWED_FILES.has(relPath)) {
      const skMatches = text.match(SYNTHETIC_SK_REGEX) ?? [];
      if (skMatches.length > 0) {
        errors.push(`${relPath}: 疑似包含 sk-* API 密钥`);
      }
    }
  }

  return {
    ok: errors.length === 0,
    mode,
    rootDir: resolvedRoot,
    scannedFiles: files.length,
    skippedFiles,
    privatePatternsFile: resolvedPrivatePatterns || null,
    privatePatternsCount: privatePatterns.length,
    errors,
  };
}

function parseArgs(argv) {
  let rootDir = path.resolve(import.meta.dirname, "..");
  let mode = "repo";
  let privatePatternsFile = "";
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--root") {
      rootDir = argv[i + 1] ?? "";
      i += 1;
    } else if (argv[i] === "--mode") {
      mode = argv[i + 1] ?? "";
      i += 1;
    } else if (argv[i] === "--private-patterns") {
      privatePatternsFile = argv[i + 1] ?? "";
      i += 1;
    } else if (argv[i] === "-h" || argv[i] === "--help") {
      console.log(
        "用法: node scripts/audit_opensource_readiness.mjs [--root <dir>] [--mode repo|export] [--private-patterns <file>]",
      );
      process.exit(0);
    } else {
      throw new Error(`未知参数: ${argv[i]}`);
    }
  }
  return { rootDir, mode, privatePatternsFile };
}

const entryPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : "";
if (import.meta.url === entryPath) {
  const args = parseArgs(process.argv.slice(2));
  const result = await auditOpensourceReadiness(args);
  if (result.privatePatternsCount === 0) {
    console.warn(
      `[WARN] 未加载任何私有敏感规则（.local/audit-private-patterns.json 未找到或为空），当前仅执行通用凭据与边界校验。`,
    );
  }
  if (!result.ok) {
    console.error(`开源就绪审计失败 (${result.mode})，共 ${result.errors.length} 项问题:`);
    for (const error of result.errors) {
      console.error(`- ${error}`);
    }
    process.exitCode = 1;
  } else {
    console.log(
      `开源就绪审计通过 (${result.mode})：共检查 ${result.scannedFiles} 个文件（跳过二进制/大文件/lockfile ${result.skippedFiles} 个），0 违规。`,
    );
  }
}
