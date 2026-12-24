import { resolve } from "node:path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

const consoleBuildId = Date.now().toString(36)
const GATEWAY_TARGET = "http://127.0.0.1:8787"

const GATEWAY_PROXY = {
  "/auth": GATEWAY_TARGET,
  "/healthz": GATEWAY_TARGET,
  "/taskbots": GATEWAY_TARGET,
  "/botgroups": GATEWAY_TARGET,
  "/console-api": GATEWAY_TARGET,
  "/sessions": GATEWAY_TARGET,
  "/importable-threads": GATEWAY_TARGET,
  "/approval-rules": GATEWAY_TARGET,
  "/models": GATEWAY_TARGET,
  "/diagnostics": GATEWAY_TARGET,
  "/providers": GATEWAY_TARGET,
  "/provider": GATEWAY_TARGET,
  "/runtimes": GATEWAY_TARGET,
  "/codex": GATEWAY_TARGET,
  "/claude-code": GATEWAY_TARGET,
  "/extensions": GATEWAY_TARGET,
  "/schedules": GATEWAY_TARGET,
  "/schedule-runs": GATEWAY_TARGET,
  "/schedule-options": GATEWAY_TARGET,
  "/notification-channels": GATEWAY_TARGET,
  "/channel-plugins": GATEWAY_TARGET,
  "/memory": GATEWAY_TARGET,
  "/filesystem": GATEWAY_TARGET,
  "/local-apps/candidates": GATEWAY_TARGET,
  "/files/open-local": GATEWAY_TARGET,
  "/boards": GATEWAY_TARGET,
  "/nodes": { target: GATEWAY_TARGET, ws: true },
  "/console-ws": { target: GATEWAY_TARGET, ws: true },
}

// 使用相对路径 ./ 使构建产物同时兼容直连与带 Gateway ID 前缀的中继访问。
export default defineConfig({
  base: "./",
  define: { __CONSOLE_BUILD_ID__: JSON.stringify(consoleBuildId) },
  build: {
    // 默认关闭 Source Map；仅按需显式设置 RCODEX_CONSOLE_SOURCEMAP=hidden 时产出隐藏映射供构建后立即移出归档。
    sourcemap: process.env.RCODEX_CONSOLE_SOURCEMAP === "hidden" ? "hidden" : false,
    modulePreload: {
      resolveDependencies(_file, deps, { hostType }) {
        // 只限制 HTML 的提示，保留动态视图自己的样式与依赖。
        return hostType === "html"
          ? deps
              .filter(
                (path) =>
                  !/(?:novnc|shiki|rfb-|[-/]view-|[-/]views\/)/i.test(path)
              )
              .slice(0, 8)
          : deps
      },
    },
    rolldownOptions: {
      output: {
        codeSplitting: {
          // 仅合并静态入口可达模块，避免把异步视图的独占依赖带入首页。
          includeDependenciesRecursively: false,
          groups: [
            {
              name: "vendor-react",
              tags: ["$initial"],
              test: /node_modules\/(?:react|react-dom|scheduler)\//,
            },
            {
              name: "vendor-ui",
              includeDependenciesRecursively: true,
              tags: ["$initial"],
              test: /node_modules\/(?:@base-ui|@shadcn|@floating-ui|class-variance-authority|clsx|tailwind-merge|cn)\//,
            },
            {
              name: "vendor-icons",
              tags: ["$initial"],
              test: /node_modules\/lucide-react\//,
            },
            {
              name: "vendor-markdown",
              includeDependenciesRecursively: true,
              tags: ["$initial"],
              test: /node_modules\/(?:react-markdown|remark[^/]*|micromark[^/]*|mdast[^/]*|hast[^/]*|unist[^/]*|vfile[^/]*)\//,
            },
            {
              name: "app-shared",
              tags: ["$initial"],
              minShareCount: 2,
              minSize: 20_000,
            },
          ],
        },
      },
    },
  },
  plugins: [
    {
      name: "console-entry-budget",
      apply: "build",
      enforce: "post",
      transformIndexHtml: {
        order: "post",
        handler(html) {
          const requests = html.match(/<(?:link\b[^>]*rel="(?:modulepreload|stylesheet)"|script\b[^>]*type="module")[^>]*>/gi) ?? []
          if (requests.length > 12) throw new Error("首屏静态请求超过 12 个")
        },
      },
      generateBundle(_, bundle) {
        // 遍历真实静态依赖，避免只裁掉 preload 标签却仍由浏览器发起大量请求。
        const seen = new Set<string>()
        const visit = (file: string) => {
          const chunk = bundle[file]
          if (seen.has(file) || chunk?.type !== "chunk") return
          seen.add(file)
          for (const id of chunk.moduleIds) {
            if (
              /\/(?:@novnc\/novnc|@shikijs|shiki)\/|\/src\/views\/(?!sessions-view\.)/.test(
                id
              )
            ) {
              this.error("首屏包含懒加载模块 " + id)
            }
          }
          chunk.imports.forEach(visit)
        }
        for (const chunk of Object.values(bundle)) {
          if (chunk.type === "chunk" && chunk.isEntry) visit(chunk.fileName)
        }
        if (seen.size > 9) this.error("首屏静态脚本超过 9 个")
      },
    },
    react(),
    tailwindcss(),
    {
      name: "console-build-id",
      transformIndexHtml: (html) =>
        html.replace("__CONSOLE_BUILD_ID__", consoleBuildId),
    },
  ],
  resolve: {
    alias: {
      "@": resolve(import.meta.dirname, "./src"),
    },
  },
  server: {
    port: 5178,
    proxy: GATEWAY_PROXY,
  },
  preview: {
    port: 5178,
    proxy: GATEWAY_PROXY,
  },
})
