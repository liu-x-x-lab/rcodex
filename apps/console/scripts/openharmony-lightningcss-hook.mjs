// OpenHarmony PC 构建兼容钩子：lightningcss 未提供 openharmony-arm64 原生 .node，
// 仅在 openharmony 平台将 lightningcss 透明重定向到官方同版本同步 WASM 实现（lightningcss-wasm）。
import module, { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

if (process.platform === "openharmony") {
  const require = createRequire(import.meta.url);
  let wasmCjsPath;
  try {
    wasmCjsPath = require.resolve("lightningcss-wasm");
  } catch (cause) {
    throw new Error(
      "OpenHarmony 平台缺少 lightningcss 原生二进制，请在 apps/console 下安装可选依赖：npm install --no-save lightningcss-wasm",
      { cause },
    );
  }
  const wasmUrl = pathToFileURL(wasmCjsPath).href;

  if (typeof module.registerHooks === "function") {
    module.registerHooks({
      resolve(specifier, context, nextResolve) {
        if (specifier === "lightningcss") {
          return { shortCircuit: true, url: wasmUrl };
        }
        return nextResolve(specifier, context);
      },
    });
  }

  // 同时兼容 CommonJS require("lightningcss")
  const origResolveFilename = module._resolveFilename;
  module._resolveFilename = function patchedResolveFilename(request, parent, isMain, options) {
    if (request === "lightningcss") {
      return wasmCjsPath;
    }
    return origResolveFilename.call(this, request, parent, isMain, options);
  };
}
