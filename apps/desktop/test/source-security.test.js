import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { runSourceChecks } from "../scripts/check-source.js";
import { startMockGateway } from "./mock-gateway.js";
import { buildConsoleViewOptions } from "../src/window-factory.js";

test("Desktop 源码通过 Electron 禁止模式和语法检查", async () => {
  const result = await runSourceChecks();
  assert.equal(result.checkedFiles >= 10, true);
  assert.deepEqual(result.violations, []);
});

test("Console 窗口只允许固定主题与只读路径 preload，打包白名单不包含测试和配置", async () => {
  const options = buildConsoleViewOptions();
  assert.match(options.webPreferences.preload, /console-theme-preload\.cjs$/);
  const preload = await readFile(options.webPreferences.preload, "utf8");
  assert.match(preload, /if\s*\(process\.isMainFrame\)/);
  assert.match(preload, /contextBridge\.exposeInMainWorld\(\s*"rcodexDesktopShell"/);
  assert.match(preload, /Object\.freeze\(\{\s*getPathForFile:/);
  assert.doesNotMatch(preload, /ipcRenderer\s*[,}]|webUtils\s*[,}]/);
  assert.doesNotMatch(preload, /node:fs|child_process|process\.env/);

  const packageUrl = new URL("../package.json", import.meta.url);
  const pkg = JSON.parse(await readFile(packageUrl, "utf8"));
  assert.deepEqual(pkg.build.files, ["src/**/*", "assets/**/*", "package.json"]);
  const files = pkg.build.files.join("\n");
  for (const forbidden of ["test", "docs", ".env", ".git", "services/gateway"]) {
    assert.equal(files.includes(forbidden), false);
  }
});

test("证书错误只使用统一拒绝策略", async () => {
  const mainSource = await readFile(new URL("../src/main.js", import.meta.url), "utf8");
  const securitySource = await readFile(
    new URL("../src/electron-security.js", import.meta.url),
    "utf8",
  );
  assert.match(mainSource, /installCertificateRejection\(app\)/);
  assert.doesNotMatch(mainSource, /callback\s*\(\s*true\s*\)/);
  assert.doesNotMatch(securitySource, /certificate-error[\s\S]{0,400}callback\s*\(\s*true\s*\)/);
});

test("产品改名后继续使用旧的内部用户数据目录", async () => {
  const mainSource = await readFile(new URL("../src/main.js", import.meta.url), "utf8");
  const setPathIndex = mainSource.indexOf('app.setPath("userData"');
  const singleInstanceIndex = mainSource.indexOf("app.requestSingleInstanceLock()");

  assert.notEqual(setPathIndex, -1);
  assert.match(
    mainSource,
    /app\.setPath\("userData", path\.join\(app\.getPath\("appData"\), "rCodex Desktop"\)\)/,
  );
  assert.equal(setPathIndex < singleInstanceIndex, true);
});

test("原生应用菜单已移除且菜单、右键操作和快捷键保持窗口内作用域", async () => {
  const mainSource = await readFile(new URL("../src/main.js", import.meta.url), "utf8");
  const contextMenuSource = await readFile(
    new URL("../src/context-menu.js", import.meta.url),
    "utf8",
  );

  assert.match(mainSource, /Menu\.setApplicationMenu\(null\)/);
  assert.match(mainSource, /TitlebarMenuController/);
  assert.match(mainSource, /createTitlebarMenuWindow/);
  assert.match(mainSource, /installDesktopShortcuts/);
  assert.match(mainSource, /installContextMenu/);
  assert.match(mainSource, /createSpaceModalView/);
  assert.match(mainSource, /attachConsoleView/);
  assert.match(mainSource, /Menu\.buildFromTemplate\(template\)\.popup\(\)/);
  assert.match(mainSource, /controller\.commandWebContents\(\)/);
  assert.doesNotMatch(mainSource, /installApplicationMenu|globalShortcut/);
  assert.doesNotMatch(mainSource, /createSetupWindow|setup-preload/);
  assert.doesNotMatch(
    contextMenuSource,
    /clipboard|ipcMain|ipcRenderer|contextBridge|preload/i,
  );
});

test("Mock Gateway 只提供健康检查和最小 Console", async (t) => {
  const gateway = await startMockGateway();
  t.after(() => gateway.close());

  const health = await fetch(`${gateway.origin}/healthz`).then((response) => response.json());
  assert.deepEqual(health, { ok: true, gatewayName: "Mock rCodex" });

  const consoleResponse = await fetch(`${gateway.origin}/console`);
  assert.equal(consoleResponse.status, 200);
  assert.match(await consoleResponse.text(), /data-testid="mock-console"/);

  assert.equal((await fetch(`${gateway.origin}/other`)).status, 404);
});

test("Electron smoke 脚本存在且使用真实 Electron 进程", async () => {
  const source = await readFile(
    new URL("../scripts/smoke-electron.js", import.meta.url),
    "utf8",
  );
  assert.match(source, /from "electron"/);
  assert.match(source, /--smoke/);
  assert.match(source, /--secondary-gateway-origin/);
  assert.match(source, /sessionStoragePreserved/);
  assert.match(source, /expectedSpaceModal/);
  assert.match(source, /horizontalOverflow/);
  assert.match(source, /SKIP: Electron GUI unavailable/);
});
