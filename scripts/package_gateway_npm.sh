#!/usr/bin/env bash
set -euo pipefail

PUBLISH=false
TAG="latest"

while [ "$#" -gt 0 ]; do
  case "$1" in
    --publish)
      PUBLISH=true
      shift
      ;;
    --tag)
      TAG="${2:?缺少 --tag 参数值}"
      shift 2
      ;;
    *)
      echo "未知参数: $1" >&2
      exit 1
      ;;
  esac
done

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CONSOLE_DIR="$ROOT_DIR/apps/console"
GATEWAY_DIR="$ROOT_DIR/services/gateway"
DIST_DIR="$ROOT_DIR/dist/npm"

# NPM_TOKEN 未设置时从本机 AGENTS.local.env（不进仓库）读取。
# shellcheck source=lib/load_local_secrets.sh
source "$ROOT_DIR/scripts/lib/load_local_secrets.sh"
load_local_secrets "$ROOT_DIR"

require_command() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "未找到命令: $1" >&2
    exit 1
  fi
}

require_command npm
require_command node
require_command tar
require_command sha256sum

# 解析 pnpm（优先 PATH，其次本机 pnpm 工具目录）
resolve_pnpm() {
  if command -v pnpm >/dev/null 2>&1; then
    command -v pnpm
    return
  fi
  local candidate
  for candidate in "$HOME/.local/share/pnpm/pnpm" "$HOME"/.local/share/pnpm/.tools/pnpm/*/bin/pnpm; do
    if [ -x "$candidate" ]; then
      printf '%s\n' "$candidate"
      return
    fi
  done
  echo "未找到命令: pnpm" >&2
  exit 1
}

PNPM_BIN="$(resolve_pnpm)"
export PATH="$(dirname "$PNPM_BIN"):$PATH"

mkdir -p "$DIST_DIR"

# 先干净构建 Console v2，缺失 dist/index.html 时立刻阻断打包，避免静默产出不含 v2 的 npm 包。
(
  cd "$CONSOLE_DIR"
  CI=true "$PNPM_BIN" install --frozen-lockfile --config.minimum-release-age=0
  rm -rf dist
  "$PNPM_BIN" run build
)

if [ ! -f "$CONSOLE_DIR/dist/index.html" ]; then
  echo "缺少 Console v2 构建入口: $CONSOLE_DIR/dist/index.html" >&2
  exit 1
fi

npm_publish() {
  local package_path="$1"
  local tag="$2"

  if [ -z "${NPM_TOKEN:-}" ]; then
    npm publish "$package_path" --access public --tag "$tag"
    return
  fi

  local temporary_npmrc
  temporary_npmrc="$(mktemp)"
  trap 'rm -f "$temporary_npmrc"' RETURN
  {
    printf '%s\n' 'registry=https://registry.npmjs.org/'
    printf '%s\n' "//registry.npmjs.org/:_authToken=${NPM_TOKEN}"
  } >"$temporary_npmrc"

  npm publish "$package_path" --access public --tag "$tag" --userconfig "$temporary_npmrc"
}

(
  cd "$GATEWAY_DIR"
  npm ci
  rm -rf dist
  RCODEX_SKIP_CONSOLE_V2_BUILD=1 npm run build
  leaked_maps="$(find "$GATEWAY_DIR/dist/console-v2" -type f -name '*.map' 2>/dev/null || true)"
  if [ -n "$leaked_maps" ]; then
    echo "dist/console-v2 包含禁止分发的 Source Map 文件:" >&2
    printf '%s\n' "$leaked_maps" >&2
    exit 1
  fi
  package_name="$(npm pack --ignore-scripts=false --pack-destination "$DIST_DIR" | tail -n 1)"
  package_path="$DIST_DIR/$package_name"

  entries="$(tar -tf "$package_path")"
  blocked="$(printf '%s\n' "$entries" | grep -E '^package/(src|native|runtime)/|\.(ts|cts|mts|map|go|ps1|sh|pyc|pyo)$|\.(qcow2|img|raw|vmdk|iso|zst)(\.|$)|\.test\.|(^|/)(test|tests|__tests__|__pycache__|docs/plans|tmp)(/|$)|(^|/)\.env$|(^|/)\.git(/|$)|(^|/)AGENTS\.md$' || true)"
  if [ -n "$blocked" ]; then
    echo "npm 包包含禁止分发内容:" >&2
    printf '%s\n' "$blocked" >&2
    exit 1
  fi

  # 直接传入清单，避免 grep -q 命中后提前退出，导致 pipefail 将写端断管视为未命中。
  if grep -Eq '^package/dist/console-assets(/|$)' <<< "$entries"; then
    echo "npm 包不应包含已封存的 Console V1 构建产物 (dist/console-assets)" >&2
    exit 1
  fi

  if grep -Eq '^package/dist/provider-reasoning-policy(-route)?\.js$' <<< "$entries"; then
    echo "npm 包包含已移除的 Provider 推理配置资源" >&2
    exit 1
  fi

  if grep -Eq '^package/dist/(.*/)?voucher-(builtin-keys|crypto)(\.|$)' <<< "$entries"; then
    echo "npm 包包含旧体验码解密产物" >&2
    exit 1
  fi

  # 防止增量构建重新带入已撤下的搜索资源或旧自动安装器。
  if grep -Eq '^package/dist/(runtime-skills/houhoukang-search(/|$)|bundled-codex-skills\.js$)' <<< "$entries"; then
    echo "npm 包包含已移除的 Houhoukang Search 资源" >&2
    exit 1
  fi

  unexpected_executables="$(
    printf '%s\n' "$entries" |
      grep -E '\.exe$' |
      grep -Ev '^package/dist/windows-launcher/windows-(x64|arm64)/rcodex-windows-launcher\.exe$' ||
      true
  )"
  if [ -n "$unexpected_executables" ]; then
    echo "npm 包包含未授权的 Windows 可执行文件:" >&2
    printf '%s\n' "$unexpected_executables" >&2
    exit 1
  fi

  for pattern in \
    '^package/dist/index\.js$' \
    '^package/dist/cli\.js$' \
    '^package/dist/retired-codex-skills\.js$' \
    '^package/dist/model-reasoning-policy\.json$' \
    '^package/dist/builtin-templates/manifest\.json$' \
    '^package/dist/third-party-notices/OpenMausBot/LICENSE$' \
    '^package/dist/third-party-notices/OpenMausBot/NOTICE$' \
    '^package/dist/model-reasoning-policy-store\.js$' \
    '^package/dist/model-reasoning-policy-route\.js$' \
    '^package/dist/console-v2/index\.html$' \
    '^package/dist/vm-agent-runtime/rcodex-guest\.cjs$' \
    '^package/dist/windows-launcher/windows-x64/rcodex-windows-launcher\.exe$' \
    '^package/dist/windows-launcher/windows-arm64/rcodex-windows-launcher\.exe$' \
    '^package/package\.json$' \
    '^package/README\.md$' \
    '^package/LICENSE$'; do
    if ! printf '%s\n' "$entries" | grep -E "$pattern" >/dev/null; then
      echo "npm 包缺少必要内容: $pattern" >&2
      exit 1
    fi
  done

  non_json_builtin_templates="$(
    printf '%s\n' "$entries" |
      grep -E '^package/dist/builtin-templates/' |
      grep -Ev '(/|\.json)$' ||
      true
  )"
  if [ -n "$non_json_builtin_templates" ]; then
    echo "npm 包 dist/builtin-templates/ 包含非 JSON 文件:" >&2
    printf '%s\n' "$non_json_builtin_templates" >&2
    exit 1
  fi

  # 校验 Console v2 index.html 引用的哈希 JS/CSS 资源全部打入包内，且达到压缩阈值的资源均带 .br/.gz。
  node -e '
    const fs = require("node:fs");
    const path = require("node:path");
    const v2Dir = process.argv[1];
    const entries = new Set(process.argv[2].split(/\r?\n/).filter(Boolean));
    const html = fs.readFileSync(path.join(v2Dir, "index.html"), "utf8");
    const refs = [...html.matchAll(/(?:src|href)=["'"'"']\.\/(assets\/[^"'"'"']+\.(?:js|css))["'"'"']/g)].map((m) => m[1]);
    if (refs.length === 0) {
      console.error("Console v2 index.html 未找到引用的哈希 JS/CSS 资源");
      process.exit(1);
    }
    for (const rel of refs) {
      const pkgEntry = `package/dist/console-v2/${rel}`;
      if (!entries.has(pkgEntry)) {
        console.error(`npm 包缺少 Console v2 引用资源: ${pkgEntry}`);
        process.exit(1);
      }
      const stat = fs.statSync(path.join(v2Dir, rel));
      if (stat.size >= 1024) {
        for (const ext of [".br", ".gz"]) {
          if (!entries.has(`${pkgEntry}${ext}`)) {
            console.error(`npm 包缺少 Console v2 压缩资源: ${pkgEntry}${ext}`);
            process.exit(1);
          }
        }
      }
    }
  ' "$GATEWAY_DIR/dist/console-v2" "$entries"

  v2_font_count="$(
    printf '%s\n' "$entries" \
      | grep -E '^package/dist/console-v2/assets/[^/]+\.woff2$' \
      | wc -l \
      | tr -d ' '
  )"
  if [ "$v2_font_count" -lt 1 ]; then
    echo "npm 包缺少 Console v2 内嵌字体资源 (dist/console-v2/assets/*.woff2)" >&2
    exit 1
  fi

  unexpected_vm_runtime="$(
    printf '%s\n' "$entries" |
      grep -E '^package/dist/vm-agent-runtime/.+' |
      grep -Ev '^package/dist/vm-agent-runtime/rcodex-guest\.cjs$' ||
      true
  )"
  if [ -n "$unexpected_vm_runtime" ]; then
    echo "npm 包 dist/vm-agent-runtime/ 包含非预期文件:" >&2
    printf '%s\n' "$unexpected_vm_runtime" >&2
    exit 1
  fi

  guest_bundle_bytes="$(wc -c < "$GATEWAY_DIR/dist/vm-agent-runtime/rcodex-guest.cjs" | tr -d ' ')"
  if [ -z "$guest_bundle_bytes" ] || [ "$guest_bundle_bytes" -le 0 ] || [ "$guest_bundle_bytes" -gt 1572864 ]; then
    echo "npm 包 rcodex-guest.cjs 体积超限或无效: ${guest_bundle_bytes:-0} bytes (上限 1572864 bytes)" >&2
    exit 1
  fi

  echo "npm 包已生成: $package_path"
  sha256sum "$package_path"

  if [ "$PUBLISH" = true ]; then
    npm_publish "$package_path" "$TAG"
  fi
)
