import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
);
const installerPath = path.join(repositoryRoot, "scripts", "install_gateway.sh");

test("install_gateway.sh 使用 POSIX sh 并固定 Node.js 22 官方版本", async () => {
  await execFileAsync("sh", ["-n", installerPath]);
  const source = await readFile(installerPath, "utf8");

  assert.match(source, /^#!\/bin\/sh$/m);
  assert.match(source, /DEFAULT_NODE_VERSION="22\.23\.1"/);
  assert.match(source, /https:\/\/nodejs\.org\/dist\/v\$\{node_version\}/);
  assert.match(source, /SHASUMS256\.txt/);
  assert.match(source, /gzip is required to install Node\.js/);
  assert.match(source, /Download failed, retrying/);
  assert.doesNotMatch(source, /\bsudo\b|\bapt(?:-get)?\b|\byum\b|\bdnf\b|\bbrew\b/);

  const publishScriptPath = path.join(repositoryRoot, "scripts", "publish_r2_assets.sh");
  const publishPlanPath = path.join(repositoryRoot, "scripts", "publish_r2_assets_plan.mjs");
  if (existsSync(publishScriptPath) && existsSync(publishPlanPath)) {
    const publishSource = await readFile(publishScriptPath, "utf8");
    assert.match(publishSource, /publish_r2_assets_plan\.mjs/);
    assert.match(publishSource, /text\/x-shellscript/);

    const publishPlanSource = await readFile(publishPlanPath, "utf8");
    assert.match(publishPlanSource, /gatewayInstaller/);
    assert.match(publishPlanSource, /"rcodex\/install\.sh"/);
  }
});

test("install_gateway.sh 规范化支持的平台、架构和 Node 主版本", async () => {
  const result = await execFileAsync(
    "sh",
    [
      "-c",
      [
        'RCODEX_INSTALLER_SOURCE_ONLY=1 . "$1"',
        'printf "%s\\n" "$(normalize_platform Linux)"',
        'printf "%s\\n" "$(normalize_platform Darwin)"',
        'printf "%s\\n" "$(normalize_arch x86_64)"',
        'printf "%s\\n" "$(normalize_arch aarch64)"',
        'printf "%s\\n" "$(node_major v22.23.1)"',
      ].join("; "),
      "sh",
      installerPath,
    ],
  );

  assert.deepEqual(result.stdout.trim().split("\n"), [
    "linux",
    "darwin",
    "x64",
    "arm64",
    "22",
  ]);
});

test("install_gateway.sh 严格检查官方 Node.js 所需的 glibc 版本", async () => {
  const result = await execFileAsync(
    "sh",
    [
      "-c",
      [
        'RCODEX_INSTALLER_SOURCE_ONLY=1 . "$1"',
        'version_at_least "2.28" "2.28"',
        'version_at_least "2.31" "2.28"',
        'if version_at_least "2.17" "2.28"; then exit 9; fi',
      ].join("; "),
      "sh",
      installerPath,
    ],
  );

  assert.equal(result.stderr, "");

  const source = await readFile(installerPath, "utf8");
  assert.match(source, /Automatic Node\.js installation requires glibc 2\.28 or newer/);
  assert.match(source, /ensure_official_node_compatible "\$platform"/);
});

test("install_gateway.sh 在安装前检查 Linux systemd 用户服务", async () => {
  const tempHome = await mkdtemp(path.join(os.tmpdir(), "rcodex-installer-systemd-"));
  const fakeBin = path.join(tempHome, "fake-bin");

  try {
    await mkdir(fakeBin, { recursive: true });
    await writeExecutable(path.join(fakeBin, "systemctl"), "#!/bin/sh\nexit 1\n");

    await assert.rejects(
      () =>
        execFileAsync(
          "sh",
          [
            "-c",
            'RCODEX_INSTALLER_SOURCE_ONLY=1 . "$1"; ensure_service_manager linux',
            "sh",
            installerPath,
          ],
          { env: { ...process.env, PATH: `${fakeBin}:/usr/bin:/bin`, USER: "alice" } },
        ),
      (error: unknown) => {
        const stderr = (error as { stderr?: string }).stderr ?? "";
        assert.match(stderr, /systemd user services are not available/);
        assert.match(stderr, /loginctl enable-linger alice/);
        return true;
      },
    );
  } finally {
    await rm(tempHome, { recursive: true, force: true });
  }
});

test("install_gateway.sh PATH 配置重复执行保持单个标记块", async () => {
  const tempHome = await mkdtemp(path.join(os.tmpdir(), "rcodex-installer-profile-"));
  const profilePath = path.join(tempHome, ".profile");

  try {
    await execFileAsync(
      "sh",
      [
        "-c",
        [
          'RCODEX_INSTALLER_SOURCE_ONLY=1 . "$1"',
          'ensure_profile_path "$2"',
          'ensure_profile_path "$2"',
        ].join("; "),
        "sh",
        installerPath,
        profilePath,
      ],
      { env: { ...process.env, HOME: tempHome } },
    );

    const profile = await readFile(profilePath, "utf8");
    assert.equal((profile.match(/# >>> rCodex PATH >>>/g) ?? []).length, 1);
    assert.equal((profile.match(/# <<< rCodex PATH <<</g) ?? []).length, 1);
  } finally {
    await rm(tempHome, { recursive: true, force: true });
  }
});

test("install_gateway.sh 使用现有 Node 完成用户态 npm 与服务安装", async () => {
  const tempHome = await mkdtemp(path.join(os.tmpdir(), "rcodex-installer-flow-"));
  const fakeBin = path.join(tempHome, "fake-bin");
  const commandLog = path.join(tempHome, "commands.log");
  const npmLog = path.join(tempHome, "npm.log");

  try {
    await mkdir(fakeBin, { recursive: true });
    const gatewayConfigDir = path.join(tempHome, ".rcodex", "gateway");
    await mkdir(gatewayConfigDir, { recursive: true });
    await writeFile(
      path.join(gatewayConfigDir, "gateway.env"),
      [
        "GATEWAY_AUTH_USERNAME=operator-test",
        "GATEWAY_AUTH_PASSWORD=password-test",
        "GATEWAY_AUTH_TOKEN=token-must-not-be-printed",
        "",
      ].join("\n"),
      "utf8",
    );
    await writeExecutable(
      path.join(fakeBin, "id"),
      '#!/bin/sh\n[ "${1:-}" = "-u" ] && { echo 1000; exit 0; }\nexec /usr/bin/id "$@"\n',
    );
    await writeExecutable(
      path.join(fakeBin, "uname"),
      '#!/bin/sh\n[ "${1:-}" = "-s" ] && { echo Linux; exit 0; }\n[ "${1:-}" = "-m" ] && { echo x86_64; exit 0; }\nexit 1\n',
    );
    await writeExecutable(
      path.join(fakeBin, "node"),
      '#!/bin/sh\n[ "${1:-}" = "--version" ] && { echo v22.23.1; exit 0; }\nexit 1\n',
    );
    await writeExecutable(
      path.join(fakeBin, "npm"),
      [
        "#!/bin/sh",
        '[ "${1:-}" = "--version" ] && { echo 10.9.4; exit 0; }',
        'printf "%s\\n" "$*" >> "$RCODEX_TEST_NPM_LOG"',
        'prefix=""',
        'while [ "$#" -gt 0 ]; do',
        '  if [ "$1" = "--prefix" ]; then prefix="$2"; shift 2; continue; fi',
        '  shift',
        'done',
        'mkdir -p "$prefix/bin"',
        'cat > "$prefix/bin/rcodex-gateway" <<\'GATEWAY\'',
        "#!/bin/sh",
        'printf "%s\\n" "$*" >> "$RCODEX_TEST_COMMAND_LOG"',
        '[ "${1:-}" = "--version" ] && echo 1.4.6',
        "exit 0",
        "GATEWAY",
        'chmod +x "$prefix/bin/rcodex-gateway"',
        "",
      ].join("\n"),
    );
    await writeExecutable(path.join(fakeBin, "systemctl"), "#!/bin/sh\nexit 0\n");

    const env = {
      ...process.env,
      HOME: tempHome,
      // 宿主机可能指定了实际服务配置，安装测试只能读取临时账号。
      RCODEX_GATEWAY_ENV: path.join(gatewayConfigDir, "gateway.env"),
      SHELL: "/bin/sh",
      PATH: `${fakeBin}:/usr/bin:/bin`,
      RCODEX_TEST_COMMAND_LOG: commandLog,
      RCODEX_TEST_NPM_LOG: npmLog,
    };
    const firstRun = await execFileAsync("sh", [installerPath], { env });
    await execFileAsync("sh", [installerPath], { env });

    assert.match(firstRun.stdout, /rCodex Gateway/);
    assert.match(firstRun.stdout, /Install \| Setup \| Start/);
    assert.match(firstRun.stdout, /\[1\/7\] 检查系统与架构/);
    assert.match(firstRun.stdout, /\[4\/7\] 安装 Gateway npm 包/);
    assert.match(firstRun.stdout, /\[7\/7\] 启动并检查 Gateway/);
    assert.match(firstRun.stdout, /rCodex Gateway 安装完成/);
    assert.match(firstRun.stdout, /版本：1\.4\.6/);
    assert.match(firstRun.stdout, /服务：运行正常/);
    assert.match(firstRun.stdout, /管理员账号：operator-test/);
    assert.match(firstRun.stdout, /管理员密码：password-test/);
    assert.doesNotMatch(firstRun.stdout, /token-must-not-be-printed/);

    const commands = (await readFile(commandLog, "utf8")).trim().split("\n");
    assert.deepEqual(commands, [
      "--version",
      "setup",
      "service install",
      "service start",
      "service status",
      "--version",
      "setup",
      "service install",
      "service start",
      "service status",
    ]);
    const npmCommands = await readFile(npmLog, "utf8");
    assert.match(
      npmCommands,
      new RegExp(
        `install --global --prefix ${escapeRegExp(path.join(tempHome, ".local", "share", "rcodex", "npm"))} @rcodex-lab/gateway@latest`,
      ),
    );
    const profile = await readFile(path.join(tempHome, ".profile"), "utf8");
    assert.equal((profile.match(/# >>> rCodex PATH >>>/g) ?? []).length, 1);
    assert.match(firstRun.stdout, /请重新打开终端/);
    assert.doesNotMatch(firstRun.stdout, /关闭最后一个终端窗口/);

    await writeExecutable(
      path.join(fakeBin, "uname"),
      '#!/bin/sh\ncase "$1" in -s) echo HarmonyOS ;; -m) echo aarch64 ;; esac\n',
    );
    const ohosRun = await execFileAsync("sh", [installerPath], { env });
    assert.match(ohosRun.stdout, /最小化.*关闭最后一个终端窗口会停止 Gateway/);
    assert.doesNotMatch(ohosRun.stdout, /请重新打开终端/);
  } finally {
    await rm(tempHome, { recursive: true, force: true });
  }
});

test("install_gateway.sh 服务失败时显示阶段、systemd 状态和 journal", async () => {
  const tempHome = await mkdtemp(path.join(os.tmpdir(), "rcodex-installer-diagnostics-"));
  const fakeBin = path.join(tempHome, "fake-bin");
  const fakeGateway = path.join(fakeBin, "rcodex-gateway");

  try {
    await mkdir(fakeBin, { recursive: true });
    await writeExecutable(
      fakeGateway,
      '#!/bin/sh\necho "Gateway start 原始错误" >&2\nexit 42\n',
    );
    await writeExecutable(
      path.join(fakeBin, "systemctl"),
      '#!/bin/sh\necho "systemd status: failed" >&2\nexit 3\n',
    );
    await writeExecutable(
      path.join(fakeBin, "journalctl"),
      '#!/bin/sh\necho "journal: WorkingDirectory invalid" >&2\nexit 0\n',
    );

    await assert.rejects(
      () =>
        execFileAsync(
          "sh",
          [
            "-c",
            [
              'RCODEX_INSTALLER_SOURCE_ONLY=1 . "$1"',
              'run_gateway_service_step linux "$2" 7 "启动并检查 Gateway" start',
            ].join("; "),
            "sh",
            installerPath,
            fakeGateway,
          ],
          {
            env: {
              ...process.env,
              PATH: `${fakeBin}:/usr/bin:/bin`,
            },
          },
        ),
      (error: unknown) => {
        const stderr = (error as { stderr?: string }).stderr ?? "";
        assert.match(stderr, /Gateway start 原始错误/);
        assert.match(stderr, /\[7\/7\] 异常：启动并检查 Gateway/);
        assert.match(stderr, /systemd status: failed/);
        assert.match(stderr, /journal: WorkingDirectory invalid/);
        assert.match(stderr, /Gateway 后台服务 start 失败/);
        return true;
      },
    );
  } finally {
    await rm(tempHome, { recursive: true, force: true });
  }
});

test("install_gateway.sh 支持 HarmonyOS 归一化且 OpenHarmony 无 systemd 也可放行", async () => {
  const tempHome = await mkdtemp(path.join(os.tmpdir(), "rcodex-installer-openharmony-"));
  const fakeBin = path.join(tempHome, "fake-bin");
  try {
    await mkdir(fakeBin, { recursive: true });
    // systemctl/journalctl 一律直接失败：OpenHarmony 分支若误用服务管理器，本测试会立即失败。
    await writeExecutable(path.join(fakeBin, "systemctl"), "#!/bin/sh\nexit 1\n");
    await writeExecutable(path.join(fakeBin, "journalctl"), "#!/bin/sh\nexit 1\n");
    const result = await execFileAsync(
      "sh",
      [
        "-c",
        [
          'RCODEX_INSTALLER_SOURCE_ONLY=1 . "$1"',
          'printf "%s\\n" "$(normalize_platform HarmonyOS)"',
          'ensure_service_manager openharmony',
          'ensure_official_node_compatible openharmony',
          'printf "%s\\n" ok',
        ].join("; "),
        "sh",
        installerPath,
      ],
      { env: { ...process.env, PATH: `${fakeBin}:/usr/bin:/bin` } },
    );
    assert.deepEqual(result.stdout.trim().split("\n"), ["openharmony", "ok"]);
  } finally {
    await rm(tempHome, { recursive: true, force: true });
  }
});

test("install_gateway.sh OpenHarmony 无系统 Node 22+ 时拦截并提示 HNP 来源", async () => {
  await assert.rejects(
    () =>
      execFileAsync(
        "sh",
        [
          "-c",
          [
            'RCODEX_INSTALLER_SOURCE_ONLY=1 . "$1"',
            'ensure_openharmony_system_node openharmony 0',
          ].join("; "),
          "sh",
          installerPath,
        ],
      ),
    (error: unknown) => {
      assert.match((error as { stderr?: string }).stderr ?? "", /OpenHarmony 需要系统自带的 Node\.js 22/);
      assert.match((error as { stderr?: string }).stderr ?? "", /HNP/);
      return true;
    },
  );

  const pass = await execFileAsync(
    "sh",
    [
      "-c",
      [
        'RCODEX_INSTALLER_SOURCE_ONLY=1 . "$1"',
        'ensure_openharmony_system_node linux 0',
        'ensure_openharmony_system_node openharmony 1',
        'printf "%s\\n" ok',
      ].join("; "),
      "sh",
      installerPath,
    ],
  );
  assert.equal(pass.stdout.trim(), "ok");
});

test("install_gateway.sh 无 id 命令时兜底放行且 root 仍被拦截", async () => {
  const tempHome = await mkdtemp(path.join(os.tmpdir(), "rcodex-installer-noid-"));
  const fakeBin = path.join(tempHome, "fake-bin");
  try {
    await mkdir(fakeBin, { recursive: true });
    // id/whoami/logname 全部置为不可用，模拟极简环境缺失这些命令；普通用户兜底放行。
    for (const command of ["id", "whoami", "logname"]) {
      await writeExecutable(path.join(fakeBin, command), "#!/bin/sh\nexit 127\n");
    }
    const pass = await execFileAsync(
      "sh",
      [
        "-c",
        ['RCODEX_INSTALLER_SOURCE_ONLY=1 . "$1"', 'assert_not_root', 'printf "%s\\n" ok'].join("; "),
        "sh",
        installerPath,
      ],
      { env: { ...process.env, EUID: "1000", PATH: `${fakeBin}:/usr/bin:/bin` } },
    );
    assert.equal(pass.stdout.trim(), "ok");

    // 有 id 且为 root：依旧拦截。
    await writeExecutable(
      path.join(fakeBin, "id"),
      '#!/bin/sh\n[ "${1:-}" = "-u" ] && { echo 0; exit 0; }\nexit 1\n',
    );
    await assert.rejects(
      () =>
        execFileAsync(
          "sh",
          ["-c", ['RCODEX_INSTALLER_SOURCE_ONLY=1 . "$1"', 'assert_not_root'].join("; "), "sh", installerPath],
          { env: { ...process.env, PATH: `${fakeBin}:/usr/bin:/bin` } },
        ),
      (error: unknown) => {
        assert.match((error as { stderr?: string }).stderr ?? "", /not root/);
        return true;
      },
    );
  } finally {
    await rm(tempHome, { recursive: true, force: true });
  }
});

test("install_gateway.sh OpenHarmony 服务失败时打印 service.log 最近 80 行", async () => {
  const tempHome = await mkdtemp(path.join(os.tmpdir(), "rcodex-installer-ohos-diag-"));
  const fakeBin = path.join(tempHome, "fake-bin");
  try {
    await mkdir(fakeBin, { recursive: true });
    const serviceLog = path.join(tempHome, ".rcodex", "gateway", "data", "logs", "service.log");
    await mkdir(path.dirname(serviceLog), { recursive: true });
    await writeFile(
      serviceLog,
      `${Array.from({ length: 100 }, (_, index) => `log-line-${index}`).join("\n")}\n`,
      "utf8",
    );
    const fakeGateway = path.join(fakeBin, "rcodex-gateway");
    await writeExecutable(fakeGateway, '#!/bin/sh\necho "Gateway start 原始错误" >&2\nexit 42\n');

    await assert.rejects(
      () =>
        execFileAsync(
          "sh",
          [
            "-c",
            [
              'RCODEX_INSTALLER_SOURCE_ONLY=1 . "$1"',
              'run_gateway_service_action openharmony "$2" start',
            ].join("; "),
            "sh",
            installerPath,
            fakeGateway,
          ],
          { env: { ...process.env, HOME: tempHome, PATH: `${fakeBin}:/usr/bin:/bin` } },
        ),
      (error: unknown) => {
        const failure = error as { stdout?: string; stderr?: string };
        const stderr = failure.stderr ?? "";
        // 诊断日志经 log() 输出到 stdout；原始错误与 fail() 走 stderr。
        const stdout = failure.stdout ?? "";
        assert.match(stderr, /Gateway start 原始错误/);
        assert.match(stdout, /service\.log 最近 80 行/);
        assert.match(stdout, /log-line-99/);
        assert.doesNotMatch(stdout, /log-line-5\b/);
        assert.match(stderr, /Gateway 后台服务 start 失败/);
        return true;
      },
    );
  } finally {
    await rm(tempHome, { recursive: true, force: true });
  }
});

async function writeExecutable(filePath: string, content: string): Promise<void> {
  await writeFile(filePath, content, "utf8");
  await chmod(filePath, 0o755);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
