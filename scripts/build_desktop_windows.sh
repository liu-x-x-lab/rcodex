#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DESKTOP_ROOT="$ROOT_DIR/apps/desktop"
BUILDER_DOCKERFILE="$DESKTOP_ROOT/build/windows/Dockerfile"
BUILDER_IMAGE="${RCODEX_DESKTOP_BUILDER_IMAGE:-rcodex-desktop-builder:node22-wine11}"
BUILDER_CACHE="${RCODEX_DESKTOP_BUILDER_CACHE:-${XDG_CACHE_HOME:-$HOME/.cache}/rcodex-desktop-builder}"
RUN_CHECKS=1
REBUILD_IMAGE=0

usage() {
  cat <<'EOF'
用法:
  ./scripts/build_desktop_windows.sh [--skip-checks] [--rebuild-image]

环境变量:
  RCODEX_DESKTOP_BUILDER_IMAGE  专用 Builder 镜像名
  RCODEX_DESKTOP_BUILDER_CACHE  Electron/electron-builder 用户缓存目录
EOF
}

log() {
  printf '[build-desktop-windows] %s\n' "$*"
}

fail() {
  printf '[build-desktop-windows] ERROR: %s\n' "$*" >&2
  exit 1
}

require_command() {
  command -v "$1" >/dev/null 2>&1 || fail "未找到命令: $1"
}

while [ $# -gt 0 ]; do
  case "$1" in
    --skip-checks)
      RUN_CHECKS=0
      shift
      ;;
    --rebuild-image)
      REBUILD_IMAGE=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      fail "未知参数: $1"
      ;;
  esac
done

for command_name in docker node npm stat file sha256sum; do
  require_command "$command_name"
done

cd "$ROOT_DIR"

version="$(node -p "require('$DESKTOP_ROOT/package.json').version")"
installer="$DESKTOP_ROOT/dist/rCodex-${version}-windows-x64-setup.exe"
installer_blockmap="$installer.blockmap"
update_metadata="$DESKTOP_ROOT/dist/latest.yml"
unpacked="$DESKTOP_ROOT/dist/win-unpacked/rCodex.exe"
asar="$DESKTOP_ROOT/dist/win-unpacked/resources/app.asar"
cache_electron="$BUILDER_CACHE/electron"
cache_builder="$BUILDER_CACHE/electron-builder"
host_uid="$(id -u)"
host_gid="$(id -g)"

mkdir -p "$cache_electron" "$cache_builder"

quarantine_invalid_installer() {
  if [ ! -f "$installer" ]; then
    return
  fi
  local bytes
  bytes="$(stat -c '%s' "$installer")"
  if [ "$bytes" -lt 10000000 ]; then
    local quarantine
    quarantine="$(mktemp "/tmp/rcodex-${version}-invalid-windows-XXXXXX.exe")"
    mv "$installer" "$quarantine"
    log "已隔离不完整安装器: $quarantine"
  fi
}

quarantine_invalid_installer

if [ "$RUN_CHECKS" -eq 1 ]; then
  log "安装依赖并运行 Desktop 检查"
  ELECTRON_CACHE="$cache_electron" \
    ELECTRON_BUILDER_CACHE="$cache_builder" \
    npm ci --prefix "$DESKTOP_ROOT"
  npm run check --prefix "$DESKTOP_ROOT"
  # 仅审计打包进客户端的运行时生产依赖，避免 devDependencies 构建工具链误拦发版
  npm audit --prefix "$DESKTOP_ROOT" --omit=dev --audit-level=low
fi

if [ "$REBUILD_IMAGE" -eq 1 ] || ! docker image inspect "$BUILDER_IMAGE" >/dev/null 2>&1; then
  log "构建固定 Builder 镜像: $BUILDER_IMAGE"
  docker build \
    --file "$BUILDER_DOCKERFILE" \
    --tag "$BUILDER_IMAGE" \
    "$ROOT_DIR"
fi

log "Builder 镜像: $(docker image inspect "$BUILDER_IMAGE" --format '{{.Id}}')"
log "开始 Windows x64 NSIS 构建"

set +e
docker run --rm --init \
  --user "$host_uid:$host_gid" \
  --tmpfs "/builder-home:uid=$host_uid,gid=$host_gid,mode=0700" \
  -e HOME=/builder-home \
  -e WINEPREFIX=/builder-home/.wine \
  -e XDG_RUNTIME_DIR=/builder-home/.runtime \
  -e WINEDLLOVERRIDES=mscoree,mshtml= \
  -e ELECTRON_CACHE=/cache/electron \
  -e ELECTRON_BUILDER_CACHE=/cache/electron-builder \
  -v "$ROOT_DIR:/project" \
  -v "$cache_electron:/cache/electron" \
  -v "$cache_builder:/cache/electron-builder" \
  -w /project/apps/desktop \
  "$BUILDER_IMAGE" \
  npm run pack:windows
build_status="$?"
set -e

if [ "$build_status" -ne 0 ]; then
  quarantine_invalid_installer
  fail "Windows 构建失败，退出码: $build_status"
fi

for required_file in \
  "$installer" \
  "$installer_blockmap" \
  "$update_metadata" \
  "$unpacked" \
  "$asar"; do
  [ -f "$required_file" ] || fail "缺少构建产物: $required_file"
done

node "$DESKTOP_ROOT/scripts/verify-update-metadata.js" --platform windows

installer_bytes="$(stat -c '%s' "$installer")"
if [ "$installer_bytes" -lt 10000000 ]; then
  quarantine_invalid_installer
  fail "Windows 安装包小于 10000000 字节，拒绝作为正式产物"
fi

installer_type="$(file "$installer")"
unpacked_type="$(file "$unpacked")"
printf '%s\n' "$installer_type" | grep -q 'PE32 executable' \
  || fail "Windows 安装包不是 PE32 NSIS 可执行文件"
printf '%s\n' "$unpacked_type" | grep -q 'PE32+ executable.*x86-64' \
  || fail "Windows 主程序不是 PE32+ x86-64"

asar_cli="$DESKTOP_ROOT/node_modules/@electron/asar/bin/asar.mjs"
if [ ! -f "$asar_cli" ]; then
  asar_cli="$DESKTOP_ROOT/node_modules/@electron/asar/bin/asar.js"
fi
[ -f "$asar_cli" ] || fail "缺少 ASAR 校验工具"
asar_list="$(node "$asar_cli" list "$asar")"
printf '%s\n' "$asar_list" | grep -q '^/src/main\.js$' \
  || fail "ASAR 缺少主进程入口"
printf '%s\n' "$asar_list" | grep -q '^/node_modules/electron-updater/' \
  || fail "ASAR 缺少 electron-updater 运行依赖"
if printf '%s\n' "$asar_list" | grep -Eq '(^|/)(test|tests|docs|\.git|\.env|AGENTS\.md|process_log\.md|gateway)(/|$)'; then
  fail "ASAR 包含禁止发布内容"
fi

log "installer-bytes=$installer_bytes"
log "installer-sha256=$(sha256sum "$installer" | awk '{print $1}')"
log "installer-blockmap-sha256=$(sha256sum "$installer_blockmap" | awk '{print $1}')"
log "latest-yml-sha256=$(sha256sum "$update_metadata" | awk '{print $1}')"
log "unpacked-sha256=$(sha256sum "$unpacked" | awk '{print $1}')"
log "asar-sha256=$(sha256sum "$asar" | awk '{print $1}')"
log "Windows 固定环境构建完成；当前包未签名，Windows 真机验收仍需单独执行"
