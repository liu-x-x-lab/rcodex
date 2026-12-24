import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const sourceRoot = fileURLToPath(new URL(".", import.meta.url));
const productionEntries = [
  "index.ts",
  "cli.ts",
  // 桌面内置 Worker 由 rcodex_desktop_host 直接拉起，属于独立运行入口。
  "desktop-worker-launcher.ts",
  "agent-timeline-migration-worker.ts",
  // 记忆 worker 由 new Worker(URL) 启动，不会出现在静态 import 边中。
  "gateway-memory-worker.ts",
  // 分别由 botgroup-action-tool-policy 动态拉起和 build-guest-agent 独立打包。
  "botgroup/botgroup-action-mcp-server.ts",
  // web-tool-policy 通过 stdio 动态启动。
  "web-tools/web-mcp-server.ts",
  "vm/guest-stdio-main.ts",
];

function listProductionSources(directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const absolutePath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...listProductionSources(absolutePath));
      continue;
    }
    if (
      entry.name.endsWith(".ts") &&
      !entry.name.endsWith(".test.ts") &&
      !entry.name.endsWith(".d.ts")
    ) {
      files.push(path.relative(sourceRoot, absolutePath));
    }
  }
  return files.sort();
}

function resolveSourceImport(fromFile: string, specifier: string): string | null {
  if (!specifier.startsWith(".")) {
    return null;
  }
  const cleanSpecifier = specifier.replace(/[?#].*$/, "");
  let resolved = path.normalize(path.join(path.dirname(fromFile), cleanSpecifier));
  if (resolved.endsWith(".js")) {
    resolved = `${resolved.slice(0, -3)}.ts`;
  } else if (!path.extname(resolved)) {
    resolved = `${resolved}.ts`;
  }
  return resolved;
}

function sourceImports(relativePath: string): string[] {
  const source = readFileSync(path.join(sourceRoot, relativePath), "utf8");
  const specifiers = new Set<string>();
  const staticImportPattern =
    /\b(?:import|export)\s+(?:type\s+)?(?:[^;"']*?\s+from\s+)?["']([^"']+)["']/g;
  const dynamicImportPattern = /\bimport\(\s*["']([^"']+)["']\s*\)/g;

  for (const pattern of [staticImportPattern, dynamicImportPattern]) {
    for (const match of source.matchAll(pattern)) {
      const resolved = resolveSourceImport(relativePath, match[1]);
      if (resolved) {
        specifiers.add(resolved);
      }
    }
  }
  return [...specifiers];
}

test("Gateway 生产 TypeScript 都能从运行入口到达", () => {
  const productionSources = listProductionSources(sourceRoot);
  const sourceSet = new Set(productionSources);
  const reachable = new Set<string>();
  const queue = [...productionEntries];

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || reachable.has(current) || !sourceSet.has(current)) {
      continue;
    }
    reachable.add(current);
    queue.push(...sourceImports(current));
  }

  const unreachable = productionSources.filter((file) => !reachable.has(file));
  assert.deepEqual(
    unreachable,
    [],
    `发现无生产入口引用的源码：\n${unreachable.join("\n")}`,
  );
});
