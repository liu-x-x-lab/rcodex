#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DESKTOP_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
version="$(node -p "require('$DESKTOP_ROOT/package.json').version")"
dmg_path="$DESKTOP_ROOT/dist/rCodex-${version}-macos-arm64.dmg"
zip_path="$DESKTOP_ROOT/dist/rCodex-${version}-macos-arm64.zip"
zip_blockmap="$zip_path.blockmap"
update_metadata="$DESKTOP_ROOT/dist/latest-mac.yml"
app_path="$DESKTOP_ROOT/dist/mac-arm64/rCodex.app"
executable_path="$app_path/Contents/MacOS/rCodex"
asar_path="$app_path/Contents/Resources/app.asar"
asar_cli="$DESKTOP_ROOT/node_modules/@electron/asar/bin/asar.mjs"
if [ ! -f "$asar_cli" ]; then
  asar_cli="$DESKTOP_ROOT/node_modules/@electron/asar/bin/asar.js"
fi

fail() {
  printf '[verify-macos] ERROR: %s\n' "$*" >&2
  exit 1
}

require_file() {
  [ -f "$1" ] || fail "缺少文件: $1"
}

sha256() {
  shasum -a 256 "$1" | awk '{print $1}'
}

require_file "$dmg_path"
require_file "$zip_path"
require_file "$zip_blockmap"
require_file "$update_metadata"
require_file "$executable_path"
require_file "$asar_path"
require_file "$asar_cli"

hdiutil verify "$dmg_path"
unzip -t "$zip_path" >/dev/null
node "$DESKTOP_ROOT/scripts/verify-update-metadata.js" --platform macos

executable_type="$(file "$executable_path")"
printf '[verify-macos] executable %s\n' "$executable_type"
printf '%s' "$executable_type" | grep -q 'arm64' || fail "主程序不是 ARM64。"

asar_list="$(node "$asar_cli" list "$asar_path")"
printf '%s\n' "$asar_list" | grep -q '^/src/main\.js$' || fail "ASAR 缺少主进程入口。"
printf '%s\n' "$asar_list" | grep -q '^/node_modules/electron-updater/' \
  || fail "ASAR 缺少 electron-updater 运行依赖。"
if printf '%s\n' "$asar_list" | grep -Eq '(^|/)(test|tests|docs|\.git|\.env|AGENTS\.md|process_log\.md|gateway)(/|$)'; then
  fail "ASAR 包含禁止发布内容。"
fi

codesign --verify --deep --strict --verbose=2 "$app_path"
signing_details="$(codesign -dv --verbose=4 "$app_path" 2>&1)"
printf '%s\n' "$signing_details" | grep -q 'Authority=Developer ID Application:' \
  || fail "应用未使用 Developer ID Application 签名。"
team_id="$(printf '%s\n' "$signing_details" | sed -n 's/^TeamIdentifier=//p' | head -n 1)"
[ -n "$team_id" ] || fail "签名缺少 TeamIdentifier。"

set +e
spctl_output="$(spctl --assess --type execute --verbose=4 "$app_path" 2>&1)"
spctl_status=$?
set -e

printf '[verify-macos] version=%s\n' "$version"
printf '[verify-macos] dmg=%s bytes=%s sha256=%s\n' \
  "$(basename "$dmg_path")" "$(stat -f '%z' "$dmg_path")" "$(sha256 "$dmg_path")"
printf '[verify-macos] zip=%s bytes=%s sha256=%s\n' \
  "$(basename "$zip_path")" "$(stat -f '%z' "$zip_path")" "$(sha256 "$zip_path")"
printf '[verify-macos] executable-bytes=%s sha256=%s\n' \
  "$(stat -f '%z' "$executable_path")" "$(sha256 "$executable_path")"
printf '[verify-macos] asar-bytes=%s sha256=%s\n' \
  "$(stat -f '%z' "$asar_path")" "$(sha256 "$asar_path")"
printf '[verify-macos] TeamIdentifier=%s\n' "$team_id"
printf '[verify-macos] spctl-status=%s %s\n' "$spctl_status" "$spctl_output"
