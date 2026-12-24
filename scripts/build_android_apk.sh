#!/usr/bin/env bash
set -euo pipefail

# Android APK 统一构建入口。
# prod 分发包只生成 arm64-v8a，并在进入完整 Flutter 构建前串行完成 ZXing 原生目标，
# 避免 Android Gradle Plugin 直接并行调用 Ninja 时触发已知的 NDK Clang 偶发崩溃。

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_DIR="$ROOT_DIR/apps/mobile"
VERSION=""
BUILD_NUMBER=""
FLAVOR="prod"
RUN_CLEAN=1

START_TIME=$SECONDS

usage() {
  cat <<'EOF'
用法:
  ./scripts/build_android_apk.sh --version <版本> --build-number <编号> [选项]

选项:
  --version <版本>          APK versionName
  --build-number <编号>     APK versionCode
  --flavor <名称>           Flutter flavor，默认 prod
  --app-dir <路径>          Flutter App 目录，默认 apps/mobile
  --skip-clean              保留当前 Flutter build 目录，默认执行 clean
  -h, --help                显示帮助

环境变量:
  PUB_CACHE                         Flutter Pub Cache 路径
  RCODEX_ANDROID_JAVA_TOOL_OPTIONS  覆盖构建 JVM 参数
  RCODEX_ANDROID_GRADLE_OPTS        覆盖 Gradle 参数
  RCODEX_ANDROID_GRADLE_DAEMON      设为 0 禁用默认空闲 5 分钟退出的 Daemon
EOF
}

log() {
  printf '[build-android] %s\n' "$*"
}

warn() {
  printf '[build-android] WARN: %s\n' "$*" >&2
}

fail() {
  printf '[build-android] ERROR: %s\n' "$*" >&2
  exit 1
}

require_command() {
  if ! command -v "$1" >/dev/null 2>&1; then
    fail "未找到命令: $1"
  fi
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --version)
      VERSION="${2:-}"
      shift 2
      ;;
    --build-number)
      BUILD_NUMBER="${2:-}"
      shift 2
      ;;
    --flavor)
      FLAVOR="${2:-}"
      shift 2
      ;;
    --app-dir)
      APP_DIR="${2:-}"
      shift 2
      ;;
    --skip-clean)
      RUN_CLEAN=0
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

if [ -z "$VERSION" ]; then
  fail "必须传入 --version"
fi
if ! [[ "$BUILD_NUMBER" =~ ^[0-9]+$ ]]; then
  fail "--build-number 必须是数字"
fi
if ! [[ "$FLAVOR" =~ ^[A-Za-z0-9_-]+$ ]]; then
  fail "--flavor 格式非法: $FLAVOR"
fi
if [ ! -d "$APP_DIR" ]; then
  fail "App 目录不存在: $APP_DIR"
fi

APP_DIR="$(cd "$APP_DIR" && pwd)"
GRADLE_PROPERTIES="$APP_DIR/android/gradle.properties"
GRADLEW="$APP_DIR/android/gradlew"

require_command flutter
require_command find
require_command grep
require_command stat
require_command tee
require_command unzip

if [ ! -f "$GRADLE_PROPERTIES" ]; then
  fail "缺少 Gradle 配置: $GRADLE_PROPERTIES"
fi
if ! grep -q '^org\.gradle\.vfs\.watch=false$' "$GRADLE_PROPERTIES"; then
  fail "Gradle 配置缺少 org.gradle.vfs.watch=false"
fi

memory_kib="$(awk '/^MemTotal:/ {print $2}' /proc/meminfo 2>/dev/null || true)"
cores="$(nproc 2>/dev/null || true)"
workers=1
java_opts="-XX:TieredStopAtLevel=1 -XX:ReservedCodeCacheSize=256m"
heap_opts=""
gradle_args=(--console=plain)
flutter_args=(--no-pub)
if [[ "$memory_kib" =~ ^[0-9]+$ && "$cores" =~ ^[1-9][0-9]*$ ]] && (( memory_kib >= 12*1024*1024 )); then
  workers=$((cores / 4))
  if (( workers < 2 )); then workers=2; fi
  if (( workers > 4 )); then workers=4; fi
  java_opts="-XX:ReservedCodeCacheSize=256m"
  # gradlew 对 GRADLE_OPTS 二次分词，整个 jvmargs 必须作为单个系统属性。
  heap_opts='"-Dorg.gradle.jvmargs=-Xmx2048m -XX:MaxMetaspaceSize=640m -XX:ReservedCodeCacheSize=256m"'
  case "$(uname -s)" in
    Linux|Darwin)
      gradle_args+=(-Pkotlin.incremental=true)
      flutter_args+=(--android-project-arg=kotlin.incremental=true)
      ;;
  esac
fi
daemon_opts="-Dorg.gradle.daemon=true -Dorg.gradle.daemon.idletimeout=300000"
if [ "${RCODEX_ANDROID_GRADLE_DAEMON:-1}" = 0 ]; then
  daemon_opts="-Dorg.gradle.daemon=false"
  gradle_args+=(--no-daemon)
  flutter_args+=(--no-android-gradle-daemon)
fi
JAVA_TOOL_OPTIONS_VALUE="${RCODEX_ANDROID_JAVA_TOOL_OPTIONS:-$java_opts}"
GRADLE_OPTS_VALUE="${RCODEX_ANDROID_GRADLE_OPTS:--Dorg.gradle.workers.max=$workers $heap_opts $daemon_opts}"
export CMAKE_BUILD_PARALLEL_LEVEL=1
log "内存=${memory_kib:-未知}KiB CPU=${cores:-未知} 默认 workers=$workers"

find_current_zxing_cmake_dir() {
  local cache_root="${PUB_CACHE:-${HOME:-}/.pub-cache}"
  local build_ninja candidate_mtime newest_mtime=0 newest_dir=""

  if [ ! -d "$cache_root" ]; then
    return 1
  fi
  # Linux 发布机的 ~/.pub-cache 可能是指向独立缓存盘的符号链接；GNU find 默认不会
  # 从作为起点的符号链接继续遍历，因此先解析为真实目录再查找 CMake 配置。
  cache_root="$(cd "$cache_root" && pwd -P)"

  while IFS= read -r -d '' build_ninja; do
    # Pub Cache 由多个 worktree 共享，只接受明确指向当前 App build 目录的配置。
    if ! grep -Fq "$APP_DIR/build/flutter_zxing" "$build_ninja"; then
      continue
    fi
    candidate_mtime="$(stat -c '%Y' "$build_ninja")"
    if [ "$candidate_mtime" -ge "$newest_mtime" ]; then
      newest_mtime="$candidate_mtime"
      newest_dir="$(dirname "$build_ninja")"
    fi
  done < <(
    find "$cache_root" -type f \
      -path '*/flutter_zxing-*/android/.cxx/RelWithDebInfo/*/arm64-v8a/build.ninja' \
      -print0 2>/dev/null
  )

  if [ -z "$newest_dir" ]; then
    return 1
  fi
  printf '%s\n' "$newest_dir"
}

resolve_ninja() {
  local cmake_dir="$1"
  local cmake_cache="$cmake_dir/CMakeCache.txt"
  local configured_ninja=""

  if [ -f "$cmake_cache" ]; then
    # 不同 AGP/NDK 组合可能写成 FILEPATH 或 UNINITIALIZED，只按变量名取值。
    configured_ninja="$(sed -n 's/^CMAKE_MAKE_PROGRAM:[^=]*=//p' "$cmake_cache" | head -n 1)"
  fi
  if [ -n "$configured_ninja" ] && [ -x "$configured_ninja" ]; then
    printf '%s\n' "$configured_ninja"
    return 0
  fi
  command -v ninja
}

serial_build_zxing() {
  local cmake_dir="${1:-}" ninja_command

  if [ -z "$cmake_dir" ] && ! cmake_dir="$(find_current_zxing_cmake_dir)"; then
    warn "未找到当前工作树的 ZXing arm64 CMake 目录"
    return 2
  fi
  if ! ninja_command="$(resolve_ninja "$cmake_dir")"; then
    warn "未找到 Ninja，无法串行编译 ZXing"
    return 2
  fi

  log "串行编译 ZXing arm64 原生目标"
  "$ninja_command" -C "$cmake_dir" -j1 flutter_zxing || return 1
}

configure_and_prebuild_zxing() {
  local cmake_dir
  if [ "$RUN_CLEAN" = 0 ] && cmake_dir="$(find_current_zxing_cmake_dir)"; then
    log "复用当前工作树的 ZXing CMake 配置"
    serial_build_zxing "$cmake_dir"
    return $?
  fi
  if [ ! -x "$GRADLEW" ]; then
    warn "Gradle wrapper 不可执行，跳过 ZXing 预编译"
    return 2
  fi

  log "配置 ZXing arm64 原生目标"
  if ! (
    cd "$APP_DIR/android"
    env \
      JAVA_TOOL_OPTIONS="$JAVA_TOOL_OPTIONS_VALUE" \
      GRADLE_OPTS="$GRADLE_OPTS_VALUE" \
      ./gradlew ':flutter_zxing:configureCMakeRelWithDebInfo[arm64-v8a]' \
        "${gradle_args[@]}"
  ); then
    warn "ZXing arm64 预配置失败"
    return 1
  fi

  serial_build_zxing
}

run_flutter_build() {
  local output_file="$1"
  local build_status

  if (
    cd "$APP_DIR"
    env \
      JAVA_TOOL_OPTIONS="$JAVA_TOOL_OPTIONS_VALUE" \
      GRADLE_OPTS="$GRADLE_OPTS_VALUE" \
      flutter build apk \
        --release "${flutter_args[@]}" \
        --flavor "$FLAVOR" \
        --target-platform android-arm64 \
        --build-name "$VERSION" \
        --build-number "$BUILD_NUMBER"
  ) 2>&1 | tee "$output_file"; then
    build_status=0
  else
    build_status="${PIPESTATUS[0]}"
  fi
  return "$build_status"
}

is_known_zxing_clang_failure() {
  local output_file="$1"

  grep -Fq 'flutter_zxing' "$output_file" \
    && grep -Fq 'arm64-v8a' "$output_file" \
    && grep -Eq \
      'clang frontend command failed with exit code (134|139)|corrupted double-linked list|PLEASE submit a bug report to https://github.com/android-ndk/ndk/issues' \
      "$output_file"
}

verify_arm64_apk() {
  local apk_file="$APP_DIR/build/app/outputs/flutter-apk/app-${FLAVOR}-release.apk"
  local apk_entries apk_size

  if [ ! -f "$apk_file" ]; then
    apk_file="$APP_DIR/build/app/outputs/apk/${FLAVOR}/release/rCodex-${VERSION}.apk"
  fi
  if [ ! -f "$apk_file" ]; then
    fail "构建完成但未找到 APK 产物"
  fi

  if ! apk_entries="$(unzip -Z1 "$apk_file")"; then
    fail "无法读取 APK 内容: $apk_file"
  fi
  if ! printf '%s\n' "$apk_entries" | grep -q '^lib/arm64-v8a/libapp\.so$'; then
    fail "APK 缺少 arm64-v8a/libapp.so"
  fi
  if printf '%s\n' "$apk_entries" | grep -Eq '^lib/(armeabi-v7a|x86|x86_64)/'; then
    fail "APK 混入了已停用 ABI（armeabi-v7a|x86|x86_64）"
  fi

  apk_size="$(stat -c '%s' "$apk_file")"
  log "APK ABI 校验通过: arm64-v8a，${apk_size} 字节"
}

log "目标版本: ${VERSION}+${BUILD_NUMBER}，flavor=${FLAVOR}，ABI=arm64-v8a"
log "JAVA_TOOL_OPTIONS=$JAVA_TOOL_OPTIONS_VALUE"
log "GRADLE_OPTS=$GRADLE_OPTS_VALUE"

stage=$SECONDS
if [ "$RUN_CLEAN" -eq 1 ]; then
  log "执行 flutter clean"
  (cd "$APP_DIR" && flutter clean)
fi

clean=$((SECONDS-stage))
stage=$SECONDS
config="$APP_DIR/.dart_tool/package_config.json"
if [ "$RUN_CLEAN" = 1 ] || [ ! -f "$config" ] || [ ! -f "$APP_DIR/pubspec.lock" ] ||
   [ "$APP_DIR/pubspec.lock" -nt "$config" ] || [ "$APP_DIR/pubspec.yaml" -nt "$config" ]; then
  log "执行 flutter pub get"
  (cd "$APP_DIR" && flutter pub get)
else
  log "复用 Flutter 依赖"
fi
pub_get=$((SECONDS-stage))
stage=$SECONDS

first_build_log="$(mktemp "${TMPDIR:-/tmp}/rcodex-android-build.XXXXXX.log")"
second_build_log="$(mktemp "${TMPDIR:-/tmp}/rcodex-android-build-retry.XXXXXX.log")"
cleanup() {
  rm -f "$first_build_log" "$second_build_log"
}
trap cleanup EXIT

# 预编译与 Flutter 构建共用一次 Clang 恢复机会。
retried=0
if configure_and_prebuild_zxing 2>&1 | tee "$first_build_log"; then
  :
else
  prebuild_status=${PIPESTATUS[0]}
  if [ "$prebuild_status" = 1 ] && is_known_zxing_clang_failure "$first_build_log"; then
    retried=1
    log "识别到 ZXing/Clang 预编译崩溃，串行恢复一次"
    serial_build_zxing
  elif [ "$prebuild_status" != 2 ]; then
    exit 1
  fi
fi
zxing=$((SECONDS-stage))
stage=$SECONDS
log "执行 Flutter arm64 release 构建"
if run_flutter_build "$first_build_log"; then
  first_build_status=0
else
  first_build_status=$?
fi

if [ "$first_build_status" -ne 0 ]; then
  if [ "$retried" = 1 ] || ! is_known_zxing_clang_failure "$first_build_log"; then
    exit "$first_build_status"
  fi
  log "识别到 ZXing/Clang arm64 构建崩溃，串行恢复后重试一次"
  serial_build_zxing
  run_flutter_build "$second_build_log"
fi

flutter_build=$((SECONDS-stage))
stage=$SECONDS
verify_arm64_apk
log "Android arm64 APK 构建完成"
log "timing: clean=${clean}s pub_get=${pub_get}s zxing=${zxing}s flutter_build=${flutter_build}s verify=$((SECONDS-stage))s total=$((SECONDS-START_TIME))s"
