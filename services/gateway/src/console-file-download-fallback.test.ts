import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  acquireSaveFileWritable,
  canUseSaveFilePicker,
} from "./console-assets/console-file-download.js";

const filePaneSource = () =>
  readFileSync(new URL("./console-assets/console-file-pane.js", import.meta.url), "utf8");

test("Electron 与嵌套 iframe 或非安全上下文跳过 showSaveFilePicker，直接走单次浏览器下载", async () => {
  let pickerCalls = 0;
  const fakeWindow = {
    isSecureContext: true,
    self: {},
    top: null as unknown,
    showSaveFilePicker: async () => {
      pickerCalls += 1;
      throw new Error("should not be called");
    },
  };
  fakeWindow.top = fakeWindow.self;

  // Electron 桌面壳层：拒绝触发保存选择器
  assert.equal(
    canUseSaveFilePicker({
      windowRef: fakeWindow,
      navigatorRef: { userAgent: "Mozilla/5.0 Chrome/136.0.0.0 Electron/44.0.0 Safari/537.36" },
    }),
    false,
  );
  const electronWritable = await acquireSaveFileWritable({
    suggestedName: "report.md",
    windowRef: fakeWindow,
    navigatorRef: { userAgent: "Mozilla/5.0 Electron/44.0.0" },
  });
  assert.equal(electronWritable, undefined);
  assert.equal(pickerCalls, 0);

  // 嵌套 iframe：拒绝触发保存选择器
  assert.equal(
    canUseSaveFilePicker({
      windowRef: { ...fakeWindow, top: {} },
      navigatorRef: { userAgent: "Mozilla/5.0 Chrome/136.0.0.0 Safari/537.36" },
    }),
    false,
  );

  // 非安全上下文：拒绝触发保存选择器
  assert.equal(
    canUseSaveFilePicker({
      windowRef: { ...fakeWindow, isSecureContext: false },
      navigatorRef: { userAgent: "Mozilla/5.0 Chrome/136.0.0.0 Safari/537.36" },
    }),
    false,
  );
});

test("showSaveFilePicker 用户取消时透传 AbortError，其他选择器错误允许回退 Blob 下载", async () => {
  const selfRef = {};
  const chromeNav = { userAgent: "Mozilla/5.0 Chrome/136.0.0.0 Safari/537.36" };

  await assert.rejects(
    () => acquireSaveFileWritable({
      suggestedName: "demo.txt",
      navigatorRef: chromeNav,
      windowRef: {
        isSecureContext: true,
        self: selfRef,
        top: selfRef,
        showSaveFilePicker: async () => {
          throw new DOMException("The user aborted a request.", "AbortError");
        },
      },
    }),
    { name: "AbortError" },
  );

  const fallback = await acquireSaveFileWritable({
    suggestedName: "demo.txt",
    navigatorRef: chromeNav,
    windowRef: {
      isSecureContext: true,
      self: selfRef,
      top: selfRef,
      showSaveFilePicker: async () => {
        throw new DOMException("Security blocked", "SecurityError");
      },
    },
  });
  assert.equal(fallback, undefined);
});

test("createWritable 遭遇 NotAllowedError/SecurityError 时回退 Blob 下载并在本会话记忆跳过选择器", async () => {
  const selfRef = {};
  const chromeNav = { userAgent: "Mozilla/5.0 Chrome/136.0.0.0 Safari/537.36" };
  const state = { writeBlocked: false };
  let pickerCalls = 0;
  const windowRef = {
    isSecureContext: true,
    self: selfRef,
    top: selfRef,
    showSaveFilePicker: async () => {
      pickerCalls += 1;
      return {
        createWritable: async () => {
          throw new DOMException(
            "Failed to execute 'createWritable' on 'FileSystemFileHandle': The request is not allowed by the user agent or the platform in the current context.",
            "NotAllowedError",
          );
        },
      };
    },
  };

  const first = await acquireSaveFileWritable({
    suggestedName: "archive.zip",
    windowRef,
    navigatorRef: chromeNav,
    state,
  });
  assert.equal(first, undefined);
  assert.equal(state.writeBlocked, true);
  assert.equal(pickerCalls, 1);

  // 第二次下载直接跳过选择器，不再重复弹窗
  const second = await acquireSaveFileWritable({
    suggestedName: "archive2.zip",
    windowRef,
    navigatorRef: chromeNav,
    state,
  });
  assert.equal(second, undefined);
  assert.equal(pickerCalls, 1);
});

test("createWritable 遭遇非权限类 I/O 错误时不回退第二次保存，正常上下文返回可写流", async () => {
  const selfRef = {};
  const chromeNav = { userAgent: "Mozilla/5.0 Chrome/136.0.0.0 Safari/537.36" };

  await assert.rejects(
    () => acquireSaveFileWritable({
      suggestedName: "big.bin",
      navigatorRef: chromeNav,
      windowRef: {
        isSecureContext: true,
        self: selfRef,
        top: selfRef,
        showSaveFilePicker: async () => ({
          createWritable: async () => {
            throw new DOMException("No space left on device", "QuotaExceededError");
          },
        }),
      },
    }),
    { name: "QuotaExceededError" },
  );

  const mockWritable = { write: async () => {}, close: async () => {}, abort: async () => {} };
  const acquired = await acquireSaveFileWritable({
    suggestedName: "big.bin",
    navigatorRef: chromeNav,
    windowRef: {
      isSecureContext: true,
      self: selfRef,
      top: selfRef,
      showSaveFilePicker: async () => ({
        createWritable: async () => mockWritable,
      }),
    },
  });
  assert.equal(acquired, mockWritable);

  assert.match(filePaneSource(), /acquireSaveFileWritable\(/);
});
