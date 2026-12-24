import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const dist = fileURLToPath(new URL("../dist/", import.meta.url));
const legacyModule = /^voucher-(?:builtin-keys|crypto)(?:\.|$)/;
const staleFiles = existsSync(dist) ? readdirSync(dist).filter((name) => legacyModule.test(name)) : [];

if (process.argv[2] === "--clean") {
  for (const name of staleFiles) rmSync(join(dist, name));
} else {
  try {
    if (staleFiles.length) throw new Error();
    for (const name of ["index.js", "voucher-service.js", "config.js"]) {
      const source = readFileSync(join(dist, name), "utf8");
      if (/voucher-(?:builtin-keys|crypto)|BUILTIN_VOUCHER_KEY_HEXES|GATEWAY_VOUCHER_SECRET/.test(source)) throw new Error();
    }
  } catch {
    console.error("禁止打包：Gateway 产物缺失或仍含旧体验码解密接线，请重新构建");
    process.exitCode = 1;
  }
}
