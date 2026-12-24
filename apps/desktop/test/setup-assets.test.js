import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function source(relativePath) {
  return readFile(new URL(relativePath, import.meta.url), "utf8");
}

test("空间管理模态层使用严格 CSP 且不收集 Gateway 凭据", async () => {
  const html = await source("../src/space-modal/index.html");
  const styles = await source("../src/space-modal/space-modal.css");

  assert.match(html, /Content-Security-Policy/);
  assert.match(html, /connect-src 'none'/);
  for (const id of [
    "gatewayList",
    "gatewayName",
    "gatewayOrigin", "lanOrigin", "connectionMode", "testGateway", "testResult",
    "spaceModalCloseButton",
    "newGatewayButton",
    "saveGatewayButton",
    "cancelCreateButton",
    "removeGatewayButton",
    "inlineRetryBtn",
    "errorBanner",
    "managerError",
    "deleteConfirmBar",
    "confirmDeleteButton",
    "cancelDeleteButton",
  ]) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  assert.doesNotMatch(html, /type="password"/);
  assert.doesNotMatch(html, /token|用户名|密码/i);
  assert.match(html, />空间管理</);
  assert.match(html, />新增空间</);
  assert.match(html, />主地址</);
  assert.match(html, /class="workspace-screen"/);
  assert.match(html, /class="brand-showcase"/);
  assert.match(html, /class="brand-meridian-svg"/);
  assert.equal(html.match(/<line transform="rotate\(/g)?.length, 48);
  assert.match(html, /随时随地，指挥你的 AI 团队/);
  assert.match(html, /多场景适配 · 私有可控 · 多端直连/);
  assert.doesNotMatch(html, /horizon-svg|随时随地，驾驭研发。/);
  assert.doesNotMatch(html, /poster-rc-cutout|brand-specs|多空间秒切|凭据隔离不落盘/);
  assert.match(styles, /\.workspace-screen\s*\{[\s\S]*grid-template-columns:\s*minmax\(0,\s*1\.4fr\)\s+minmax\(420px,\s*488px\)/);
  assert.match(styles, /\.space-list-rail\s*\{[\s\S]*overflow:\s*auto/);
  for (const token of ["--background", "--foreground", "--card", "--sidebar", "--border", "--primary", "--stage-bg", "--stage-ink", "--stage-border", "--brand-dot"]) {
    assert.match(styles, new RegExp(token));
  }
  assert.match(styles, /@media\s*\(max-width:\s*820px\)[\s\S]*\.workspace-screen\s*\{[\s\S]*grid-template-columns:\s*1fr/);
  assert.match(styles, /@media\s*\(max-width:\s*820px\)[\s\S]*\.brand-showcase\s*\{[\s\S]*display:\s*none/);
  assert.match(styles, /prefers-color-scheme:\s*dark/);
  assert.match(styles, /prefers-reduced-motion: reduce[\s\S]*?\.brand-orbit-spin-cw,[\s\S]*?\.brand-radar-ring-pulse,[\s\S]*?animation: none/);
  assert.doesNotMatch(styles.slice(styles.indexOf(".space-panel {")), /gradient\(/);
});

test("空间管理模态层 renderer 只使用受限 Desktop API", async () => {
  const renderer = await source("../src/space-modal/space-modal.js");
  const preload = await source("../src/space-modal-preload.cjs");

  assert.match(renderer, /window\.rcodexDesktop\.getGatewayState\(\)/);
  assert.match(renderer, /window\.rcodexDesktop\.saveGateway\(/);
  assert.match(renderer, /window\.rcodexDesktop\.activateGateway\(/);
  assert.match(renderer, /window\.rcodexDesktop\.removeGateway\(/);
  assert.match(renderer, /window\.rcodexDesktop\.closeSpaceModal\(\)/);
  assert.match(renderer, /!state\.dismissible/);
  assert.match(renderer, /"重新连接"/);
  assert.match(renderer, /"重试连接"/);
  assert.match(renderer, /"保存并连接"/);
  assert.match(renderer, /"切换至此空间"/);
  assert.match(renderer, /event\.key !== "Escape"/);
  assert.doesNotMatch(renderer, /innerHTML|fetch\(|WebSocket|require\(|process\.|confirm\(/);
  assert.match(preload, /contextBridge\.exposeInMainWorld/);
  assert.match(preload, /require\("electron"\)/);
  assert.match(preload, /getGatewayState/);
  assert.match(preload, /saveGateway/);
  assert.match(preload, /activateGateway/);
  assert.match(preload, /removeGateway/);
  assert.match(preload, /closeSpaceModal/);
  assert.match(preload, /desktop:close-space-modal/);
  assert.match(preload, /onBeginNewGateway/);
  assert.doesNotMatch(preload, /getInitialState|connectGateway/);
  assert.doesNotMatch(preload, /^import\s/m);
  assert.doesNotMatch(preload, /sendSync|sendTo|postMessage/);
  assert.doesNotMatch(preload, /ipcRenderer\s*[,}]/);
});

test("本地标题栏使用严格 CSP 和稳定的窗口控件布局", async () => {
  const html = await source("../src/titlebar/index.html");
  const styles = await source("../src/titlebar/titlebar.css");

  assert.match(html, /Content-Security-Policy/);
  assert.match(html, /connect-src 'none'/);
  assert.match(html, /id="titlebarMenuButton"/);
  assert.match(html, /id="pillDot"/);
  assert.match(html, /id="pillLabel"/);
  assert.match(html, /id="pillSub"/);
  assert.match(html, /aria-label="切换空间或打开菜单"/);
  assert.match(html, /title="切换空间或打开菜单"/);
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/);
  assert.match(styles, /height:\s*40px/);
  assert.match(styles, /\.space-pill\s*\{[\s\S]*height:\s*28px/);
  assert.match(styles, /env\(titlebar-area-x/);
  assert.match(styles, /env\(titlebar-area-width/);
  assert.match(styles, /\[data-platform="darwin"\][\s\S]*padding-left:\s*84px/);
  assert.match(styles, /-webkit-app-region:\s*drag/);
  assert.match(styles, /-webkit-app-region:\s*no-drag/);
  assert.match(styles, /prefers-color-scheme:\s*dark/);
  assert.doesNotMatch(styles, /gradient\(/);
});

test("标题栏 renderer 只能通过固定 IPC 切换菜单", async () => {
  const renderer = await source("../src/titlebar/titlebar.js");
  const preload = await source("../src/titlebar-preload.cjs");

  assert.match(renderer, /window\.rcodexTitlebar\.toggleMenu\(\)/);
  assert.match(renderer, /window\.rcodexTitlebar\.getTitlebarState\(\)/);
  assert.match(renderer, /window\.rcodexTitlebar\.onTitlebarStateChanged\(/);
  assert.match(renderer, /connectionLatencyMs/);
  assert.match(renderer, /connectionPath/);
  assert.match(renderer, /p2pRttMs/);
  assert.match(renderer, /· P2P/);
  assert.match(renderer, /· 正在连接 P2P/);
  assert.match(renderer, /· 中继/);
  assert.match(renderer, /document\.documentElement\.dataset\.platform/);
  assert.doesNotMatch(renderer, /innerHTML|fetch\(|WebSocket|require\(|process\./);
  assert.match(preload, /contextBridge\.exposeInMainWorld\("rcodexTitlebar"/);
  assert.match(preload, /getTitlebarState:\s*\(\)\s*=>\s*ipc\.invoke\(/);
  assert.match(preload, /toggleMenu:\s*\(\)\s*=>\s*ipc\.send\(/);
  assert.match(preload, /onTitlebarStateChanged/);
  assert.match(preload, /desktop:get-titlebar-state/);
  assert.match(preload, /desktop:toggle-titlebar-menu/);
  assert.match(preload, /desktop:titlebar-state-changed/);
  assert.match(preload, /platform:\s*process\.platform/);
  assert.doesNotMatch(preload, /sendSync|sendTo|postMessage/);
  assert.doesNotMatch(preload, /^import\s/m);
  assert.doesNotMatch(preload, /ipcRenderer\s*[,}]/);
});

test("远程 Console 主题 preload 只上报固定主题并暴露最小只读路径解析", async () => {
  const preload = await source("../src/console-theme-preload.cjs");

  assert.match(preload, /desktop:console-theme-changed/);
  assert.match(preload, /data-theme-mode/);
  assert.match(preload, /data-resolved-theme/);
  assert.match(preload, /process\.isMainFrame/);
  assert.match(preload, /contextBridge\.exposeInMainWorld\(\s*"rcodexDesktopShell"/);
  assert.match(preload, /electronWebUtils\?\.getPathForFile/);
  assert.doesNotMatch(preload, /ipcRenderer\s*[,}]/);
  assert.doesNotMatch(preload, /webUtils\s*[,}]/);
  assert.doesNotMatch(preload, /sendSync|sendTo|postMessage/);
  assert.doesNotMatch(preload, /^import\s/m);
});

test("标题栏菜单复用 Console token 且只在空间列表内部滚动", async () => {
  const html = await source("../src/menu/index.html");
  const styles = await source("../src/menu/menu.css");

  assert.match(html, /Content-Security-Policy/);
  assert.match(html, /connect-src 'none'/);
  assert.match(html, /id="gatewayList"/);
  assert.match(html, /id="connectionSection"/);
  assert.match(html, /id="connectionSummary"/);
  assert.match(html, /id="retryP2pButton"/);
  assert.match(html, /data-action="retry-p2p"/);
  assert.match(html, />\s*重试直连\s*</);
  assert.match(html, /id="zoomValue"/);
  assert.match(html, /data-action="new"/);
  assert.match(html, /data-action="manage"/);
  assert.match(html, /data-action="checkUpdate"/);
  assert.match(html, />检查更新</);
  assert.match(html, /data-action="quit"/);
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/);
  for (const token of ["--popover", "--popover-foreground", "--muted", "--accent", "--border"]) {
    assert.match(styles, new RegExp(token));
  }
  assert.match(styles, /\.gateway-list\s*\{[\s\S]*max-height:\s*188px[\s\S]*overflow:\s*auto/);
  assert.match(styles, /border-radius:\s*(?:7|12)px/);
  assert.match(styles, /prefers-color-scheme:\s*dark/);
  assert.doesNotMatch(styles, /gradient\(/);
});

test("菜单 renderer 只使用清洗状态和固定动作 API", async () => {
  const renderer = await source("../src/menu/menu.js");
  const preload = await source("../src/menu-preload.cjs");

  assert.match(renderer, /window\.rcodexMenu\.getState\(\)/);
  assert.match(renderer, /window\.rcodexMenu\.runAction\(/);
  assert.match(renderer, /window\.rcodexMenu\.dismiss\(\)/);
  assert.match(renderer, /connectionPath/);
  assert.match(renderer, /canRetryP2p/);
  assert.match(renderer, /P2P 直连/);
  assert.match(renderer, /中继连接/);
  assert.match(renderer, /textContent/);
  assert.doesNotMatch(renderer, /innerHTML|fetch\(|WebSocket|require\(|process\./);
  assert.match(preload, /contextBridge\.exposeInMainWorld\("rcodexMenu"/);
  assert.match(preload, /getState/);
  assert.match(preload, /runAction/);
  assert.match(preload, /dismiss/);
  assert.doesNotMatch(preload, /sendSync|sendTo|postMessage/);
  assert.doesNotMatch(preload, /^import\s/m);
  assert.doesNotMatch(preload, /ipcRenderer\s*[,}]/);
});
