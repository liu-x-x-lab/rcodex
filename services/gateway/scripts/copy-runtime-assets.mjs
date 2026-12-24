import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { statSync } from "node:fs";
import { copyFile, cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { compileModelReasoningPolicy, MAX_MODEL_REASONING_POLICY_BYTES } from "../dist/model-reasoning-policy-schema.js";
import { assertBuiltinMarketplaceValid, parseMarketplaceIndexDocument } from "../dist/skill-center/marketplace-types.js";
import { loadBuiltinTemplateCatalog } from "../dist/templates/template-builtin-loader.js";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const gatewayDirectory = path.resolve(scriptDirectory, "..");

// 与运行时共用纯校验器；缺失或无效规则直接让构建失败，禁止漏打策略资源。
const policySource = path.join(gatewayDirectory, "src", "model-reasoning-policy.json");
const policyContent = await readFile(policySource);
if (policyContent.byteLength > MAX_MODEL_REASONING_POLICY_BYTES) throw new Error("model_reasoning_policy_file_too_large");
compileModelReasoningPolicy(JSON.parse(policyContent.toString("utf8")));
await copyFile(policySource, path.join(gatewayDirectory, "dist", "model-reasoning-policy.json"));

// 记忆捕获适配的许可证随运行包保留；源文件缺失即让构建失败。
await cp(path.join(gatewayDirectory, "third-party-notices"), path.join(gatewayDirectory, "dist", "third-party-notices"), { recursive: true });

for (const architecture of ["windows-x64", "windows-arm64"]) {
  const sourcePath = path.join(
    gatewayDirectory,
    "runtime",
    architecture,
    "rcodex-windows-launcher.exe",
  );
  const targetDirectory = path.join(
    gatewayDirectory,
    "dist",
    "windows-launcher",
    architecture,
  );
  await mkdir(targetDirectory, { recursive: true });
  await copyFile(
    sourcePath,
    path.join(targetDirectory, "rcodex-windows-launcher.exe"),
  );
}

// 清理旧版自动安装器，避免增量构建把已移除的模块继续打入 npm。
await rm(path.join(gatewayDirectory, "dist", "bundled-codex-skills.js"), { force: true });

const runtimeSkillsTarget = path.join(gatewayDirectory, "dist", "runtime-skills");
await rm(runtimeSkillsTarget, { recursive: true, force: true });
await cp(
  path.join(gatewayDirectory, "src", "runtime-skills"),
  runtimeSkillsTarget,
  {
    recursive: true,
    // Python 执行缓存不属于技能资源，不能随 npm 分发。
    filter: (source) => path.basename(source) !== "__pycache__" && !/\.py[co]$/.test(source),
  },
);

// 内置拟人职能头像资源随 Gateway 与 npm 包一起分发，缺失直接失败防止漏打包。
const presetAvatarsTarget = path.join(gatewayDirectory, "dist", "preset-avatars");
await rm(presetAvatarsTarget, { recursive: true, force: true });
await cp(
  path.join(gatewayDirectory, "src", "preset-avatars"),
  presetAvatarsTarget,
  {
    recursive: true,
    filter: (source) => {
      if (source === path.join(gatewayDirectory, "src", "preset-avatars")) return true;
      return /\.(webp|png|jpg)$/i.test(source);
    },
  },
);

// 官方组织与角色内置黄金模板随 Gateway 与 npm 包一起分发；复制前与复制后均执行零泄漏脱敏门禁校验。
const builtinTemplatesSource = path.join(gatewayDirectory, "src", "builtin-templates");
loadBuiltinTemplateCatalog(builtinTemplatesSource);
const builtinTemplatesTarget = path.join(gatewayDirectory, "dist", "builtin-templates");
await rm(builtinTemplatesTarget, { recursive: true, force: true });
await cp(
  builtinTemplatesSource,
  builtinTemplatesTarget,
  {
    recursive: true,
    filter: (source) => {
      if (source === builtinTemplatesSource) return true;
      try {
        if (statSync(source).isDirectory()) return true;
      } catch {
        return false;
      }
      return /\.json$/i.test(source);
    },
  },
);
loadBuiltinTemplateCatalog(builtinTemplatesTarget);
const builtinTemplatesCatalog = loadBuiltinTemplateCatalog(builtinTemplatesTarget);

// L1 内置技能市场精选库随 Gateway 与 npm 包分发：强制校验 <=256KB、45~60 项、8 套 Starter Packs 及 100% 覆盖全部内置角色模板推荐技能。
const marketplaceBuiltinSource = path.join(gatewayDirectory, "src", "skill-center", "marketplace-builtin.json");
const marketplaceBuiltinBuf = await readFile(marketplaceBuiltinSource);
const marketplaceBuiltinDoc = parseMarketplaceIndexDocument(
  JSON.parse(marketplaceBuiltinBuf.toString("utf8")),
  { strictBuiltin: true },
);
const requiredTemplateSkillIds = [
  ...new Set(builtinTemplatesCatalog.roles.flatMap((role) => role.recommendedSkills ?? [])),
];
assertBuiltinMarketplaceValid(
  marketplaceBuiltinDoc,
  marketplaceBuiltinBuf.byteLength,
  requiredTemplateSkillIds,
);
const marketplaceBuiltinTarget = path.join(gatewayDirectory, "dist", "skill-center", "marketplace-builtin.json");
await mkdir(path.dirname(marketplaceBuiltinTarget), { recursive: true });
await copyFile(marketplaceBuiltinSource, marketplaceBuiltinTarget);

// 官方预置插件（如 drawio-viewer）随 Gateway 与 npm 包一起分发，缺失直接失败防止漏打包。
const repoRoot = path.resolve(gatewayDirectory, "..", "..");
const bundledPluginsSource = path.join(repoRoot, "plugins");
const bundledPluginsTarget = path.join(gatewayDirectory, "dist", "bundled-plugins");
await rm(bundledPluginsTarget, { recursive: true, force: true });
await cp(bundledPluginsSource, bundledPluginsTarget, {
  recursive: true,
  filter: (source) => {
    const base = path.basename(source);
    if (
      base === ".DS_Store" ||
      base === ".git" ||
      base === "node_modules" ||
      base === "src" ||
      base === "test" ||
      base === "tests" ||
      base === "__tests__"
    ) {
      return false;
    }
    return !/\.(ts|cts|mts|map)$/i.test(base);
  },
});

// 写入不可变构建印章 dist/.build-stamp.json，供运行态幂等比对；非 Git 环境静默降级不阻断打包。
let gitCommit;
try {
  const out = execFileSync("git", ["-C", repoRoot, "rev-parse", "HEAD"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 3000,
  }).trim();
  if (/^[a-f0-9]{7,40}$/i.test(out)) {
    gitCommit = out;
  }
} catch {
  // 非 Git 仓库（如 npm 安装产物）忽略 commit 提取
}

let consoleV2Hash;
try {
  const indexHtml = await readFile(path.join(gatewayDirectory, "dist", "console-v2", "index.html"));
  consoleV2Hash = createHash("sha256").update(indexHtml).digest("hex");
} catch {
  // Console V2 产物缺失时忽略哈希
}

const gatewayPkg = JSON.parse(await readFile(path.join(gatewayDirectory, "package.json"), "utf8"));
const buildStamp = {
  ...(gitCommit ? { gitCommit, shortCommit: gitCommit.slice(0, 8) } : {}),
  ...(consoleV2Hash ? { consoleV2Hash } : {}),
  builtAt: new Date().toISOString(),
  gatewayVersion: String(gatewayPkg.version ?? ""),
};
await writeFile(
  path.join(gatewayDirectory, "dist", ".build-stamp.json"),
  `${JSON.stringify(buildStamp, null, 2)}\n`,
  "utf8",
);

// 来宾单文件运行产物由 build-guest-agent.mjs 生成至 dist/vm-agent-runtime/rcodex-guest.cjs；此处仅清理旧版冗余文件确保不携带 VM 磁盘或过时入口。
const vmAgentRuntimeDir = path.join(gatewayDirectory, "dist", "vm-agent-runtime");
await mkdir(vmAgentRuntimeDir, { recursive: true });
for (const legacyFile of ["start.mjs", "rcodex-vm-agent.service", "README.md"]) {
  await rm(path.join(vmAgentRuntimeDir, legacyFile), { force: true });
}
