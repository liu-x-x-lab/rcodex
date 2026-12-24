import fs from "node:fs/promises";
import path from "node:path";
import { build } from "esbuild";

const gatewayRoot = path.resolve(import.meta.dirname, "..");
const entryPath = path.join(gatewayRoot, "src", "vm", "guest-stdio-main.ts");
const outputPath = path.join(gatewayRoot, "dist", "vm-agent-runtime", "rcodex-guest.cjs");
const maxBundleBytes = 1.5 * 1_048_576;

await fs.mkdir(path.dirname(outputPath), { recursive: true });
await build({
  entryPoints: [entryPath],
  outfile: outputPath,
  bundle: true,
  format: "cjs",
  platform: "node",
  target: ["node22"],
  minify: false,
  sourcemap: false,
});

const stats = await fs.stat(outputPath);
if (stats.size <= 0 || stats.size > maxBundleBytes) {
  throw new Error(`rcodex-guest.cjs 产物体积异常: ${stats.size} bytes`);
}
console.log(`rcodex-guest.cjs ${stats.size} bytes`);
