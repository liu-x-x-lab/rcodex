import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const preloadSource = await readFile(
  new URL("../src/console-theme-preload.cjs", import.meta.url),
  "utf8",
);

function runPreload(options = {}) {
  const sends = [];
  const invocations = [];
  const ipcHandlers = new Map();
  const listeners = new Map();
  const exposed = new Map();
  const root = {
    dataset: {
      themeMode: "system",
      resolvedTheme: "light",
      ...options.dataset,
    },
  };
  let observer = null;

  class FakeMutationObserver {
    constructor(callback) {
      this.callback = callback;
      this.disconnected = false;
      observer = this;
    }

    observe(target, observerOptions) {
      this.target = target;
      this.options = observerOptions;
    }

    disconnect() {
      this.disconnected = true;
    }
  }

  const context = {
    document: {
      readyState: options.readyState || "complete",
      documentElement: root,
    },
    process: { isMainFrame: options.isMainFrame !== false },
    location: { origin: "http://127.0.0.1:48787" },
    localStorage: {
      getItem(key) {
        assert.equal(key, "rcodexConsoleToken:http://127.0.0.1:48787");
        return options.token ?? null;
      },
    },
    MutationObserver: FakeMutationObserver,
    require(name) {
      assert.equal(name, "electron");
      return {
        contextBridge: {
          exposeInMainWorld(key, api) {
            exposed.set(key, api);
          },
        },
        ipcRenderer: {
          send(channel, value) {
            sends.push({ channel, value });
          },
          async invoke(...args) {
            invocations.push(args);
          },
          on(channel, handler) {
            if (!ipcHandlers.has(channel)) ipcHandlers.set(channel, new Set());
            ipcHandlers.get(channel).add(handler);
          },
          removeListener(channel, handler) {
            ipcHandlers.get(channel)?.delete(handler);
          },
        },
        webUtils: {
          getPathForFile(file) {
            if (options.throwOnPath) throw new Error("boom");
            return file?.__resolvedPath ?? "";
          },
        },
      };
    },
    addEventListener(name, handler) {
      listeners.set(name, handler);
    },
  };
  vm.runInNewContext(preloadSource, context, {
    filename: "console-theme-preload.cjs",
  });
  return { sends, invocations, ipcHandlers, listeners, observer, root, exposed };
}

test("Console 主题 preload 初始上报并只观察两个根属性", () => {
  const runtime = runPreload({
    dataset: { themeMode: "dark", resolvedTheme: "dark" },
  });

  assert.equal(runtime.root.dataset.desktopShell, "1");
  assert.deepEqual(JSON.parse(JSON.stringify(runtime.sends)), [{
    channel: "desktop:console-theme-changed",
    value: { mode: "dark", resolvedMode: "dark" },
  }]);
  assert.equal(runtime.observer.target, runtime.root);
  assert.deepEqual(JSON.parse(JSON.stringify(runtime.observer.options)), {
    attributes: true,
    attributeFilter: ["data-theme-mode", "data-resolved-theme"],
  });
});

test("Console 主题 preload 对变更去重并忽略非法状态", () => {
  const runtime = runPreload();
  runtime.observer.callback();
  assert.equal(runtime.sends.length, 1);

  runtime.root.dataset.themeMode = "dark";
  runtime.root.dataset.resolvedTheme = "dark";
  runtime.observer.callback();
  assert.deepEqual(JSON.parse(JSON.stringify(runtime.sends.at(-1)?.value)), {
    mode: "dark",
    resolvedMode: "dark",
  });

  runtime.root.dataset.themeMode = "dark";
  runtime.root.dataset.resolvedTheme = "light";
  runtime.observer.callback();
  assert.equal(runtime.sends.length, 2);

  runtime.listeners.get("pagehide")?.();
  assert.equal(runtime.observer.disconnected, true);
});

test("Console preload 只在主 frame 暴露冻结的文件桥接并复用该来源的登录态", async () => {
  const mainRuntime = runPreload({ token: " test-console-token " });
  const bridge = mainRuntime.exposed.get("rcodexDesktopShell");
  assert.equal(mainRuntime.exposed.size, 1);
  assert.equal(Object.isFrozen(bridge), true);
  assert.deepEqual(Object.keys(bridge), [
    "getPathForFile",
    "getCapabilities",
    "openRemoteOrLocalFile",
    "onLowPowerMode",
  ]);
  const powerEvents = [];
  const stopListening = bridge.onLowPowerMode((payload) => powerEvents.push(payload));
  for (const handler of mainRuntime.ipcHandlers.get("desktop:low-power-mode") || []) {
    handler({ sender: "mock-event" }, { active: true, reason: "background_idle" });
  }
  assert.deepEqual(JSON.parse(JSON.stringify(powerEvents)), [
    { active: true, reason: "background_idle" },
  ]);
  assert.equal("sender" in (powerEvents[0] || {}), false);
  stopListening();
  assert.equal(mainRuntime.ipcHandlers.get("desktop:low-power-mode")?.size ?? 0, 0);

  const stopPagehide = bridge.onLowPowerMode((payload) => powerEvents.push(payload));
  assert.equal(typeof stopPagehide, "function");
  assert.equal(mainRuntime.ipcHandlers.get("desktop:low-power-mode")?.size ?? 0, 1);
  mainRuntime.listeners.get("pagehide")?.();
  assert.equal(mainRuntime.ipcHandlers.get("desktop:low-power-mode")?.size ?? 0, 0);
  assert.equal(bridge.getPathForFile({ __resolvedPath: "/Users/demo/my project" }), "/Users/demo/my project");
  assert.equal(bridge.getPathForFile(null), "");
  const request = { action: "reveal", downloadPath: "/botgroups/group-a/files/download?path=map.drawio", fileName: "map.drawio" };
  await bridge.getCapabilities();
  await bridge.openRemoteOrLocalFile(request, "ignored-caller-token");
  assert.deepEqual(mainRuntime.invocations, [
    ["desktop:get-file-capabilities"],
    ["desktop:open-remote-or-local-file", request, "test-console-token"],
  ]);

  const errorRuntime = runPreload({ throwOnPath: true });
  assert.equal(errorRuntime.exposed.get("rcodexDesktopShell").getPathForFile({ __resolvedPath: "/x" }), "");

  const childRuntime = runPreload({ isMainFrame: false });
  assert.equal(childRuntime.observer, null);
  assert.equal(childRuntime.root.dataset.desktopShell, undefined);
  assert.equal(childRuntime.exposed.size, 0);
  assert.deepEqual(childRuntime.sends, []);
  assert.match(preloadSource, /contextBridge\.exposeInMainWorld\(\s*"rcodexDesktopShell"/);
  assert.match(preloadSource, /electronWebUtils\?\.getPathForFile/);
  assert.doesNotMatch(preloadSource, /ipcRenderer\s*[,}]/);
  assert.doesNotMatch(preloadSource, /webUtils\s*[,}]/);
  assert.doesNotMatch(preloadSource, /window\.[A-Za-z_$][\w$]*\s*=/);
  assert.doesNotMatch(preloadSource, /node:fs|child_process|process\.env/);
});
