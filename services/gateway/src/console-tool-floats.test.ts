import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
// @ts-expect-error Console 前端模块以纯 ESM JS 编写。
import {
  TOOL_FLOAT_STORAGE_KEY,
  clampToolFloatSize,
  createSessionToolFloatController,
  loadToolFloatSizes,
  saveToolFloatSizes,
} from "./console-assets/console-tool-floats.js";

function createFakeElement(tag: string) {
  const attrs = new Map<string, string>();
  const classes = new Set<string>();
  const styles = new Map<string, string>();
  const listeners = new Map<string, Array<(event: any) => void>>();
  const children: any[] = [];
  const node: any = {
    tagName: tag.toUpperCase(),
    dataset: {} as Record<string, string>,
    hidden: false,
    title: "",
    innerHTML: "",
    parentElement: null,
    children,
    classList: {
      add(...names: string[]) { for (const name of names) classes.add(name); },
      remove(...names: string[]) { for (const name of names) classes.delete(name); },
      toggle(name: string, force?: boolean) {
        const next = force === undefined ? !classes.has(name) : Boolean(force);
        if (next) classes.add(name); else classes.delete(name);
        return next;
      },
      contains(name: string) { return classes.has(name); },
    },
    style: {
      setProperty(name: string, value: string) { styles.set(name, value); },
      getPropertyValue(name: string) { return styles.get(name) || ""; },
      removeProperty(name: string) { styles.delete(name); },
    },
    setAttribute(name: string, value: string) { attrs.set(name, value); },
    getAttribute(name: string) { return attrs.get(name) ?? null; },
    addEventListener(type: string, fn: (event: any) => void) {
      listeners.set(type, [...(listeners.get(type) ?? []), fn]);
    },
    removeEventListener(type: string, fn: (event: any) => void) {
      listeners.set(type, (listeners.get(type) ?? []).filter((item) => item !== fn));
    },
    dispatch(type: string, event: any = {}) {
      for (const fn of listeners.get(type) ?? []) {
        fn({ preventDefault() {}, stopPropagation() {}, ...event });
      }
    },
    append(...nodes: any[]) {
      for (const child of nodes) {
        child.parentElement = node;
        children.push(child);
      }
    },
    insertBefore(child: any, ref: any) {
      child.parentElement = node;
      const idx = children.indexOf(ref);
      if (idx >= 0) children.splice(idx, 0, child);
      else children.push(child);
    },
    querySelector(selector: string): any {
      if (selector === ".header") return children.find((c) => c.className === "header") || null;
      if (selector === "#closeBtn") {
        for (const c of children) {
          if (c.id === "closeBtn") return c;
          const found = c.querySelector?.(selector);
          if (found) return found;
        }
      }
      return null;
    },
    querySelectorAll(selector: string) {
      if (selector === ".session-float-resize-handle") {
        return children.filter((c) => String(c.className || "").includes("session-float-resize-handle"));
      }
      return [];
    },
    getBoundingClientRect: () => ({ width: 400, height: 420 }),
  };
  return node;
}

test("Console 悬浮工具窗尺寸限幅与 localStorage 持久化安全有界", () => {
  assert.deepEqual(
    clampToolFloatSize({ width: 120, height: 2400 }, { minWidth: 280, minHeight: 260, maxWidth: 1000, maxHeight: 720 }),
    { width: 280, height: 720 },
  );

  const store = new Map<string, string>();
  const storage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
  };
  saveToolFloatSizes(storage, {
    files: { width: 420, height: 640 },
    "file-reader": { width: 960, height: 700 },
  });
  assert.deepEqual(loadToolFloatSizes(storage), {
    files: { width: 420, height: 640 },
    "file-reader": { width: 960, height: 700 },
  });

  store.set(TOOL_FLOAT_STORAGE_KEY, "{invalid");
  assert.deepEqual(loadToolFloatSizes(storage), {});
});

test("Console 悬浮窗支持三向拖拽缩放、双击还原与一键放大/还原切换", () => {
  const doc = { createElement: (tag: string) => createFakeElement(tag) };
  const layer = createFakeElement("div");
  layer.getBoundingClientRect = () => ({ width: 1280, height: 820 });
  const panel = createFakeElement("section");
  const header = createFakeElement("div");
  header.className = "header";
  const closeBtn = createFakeElement("button");
  closeBtn.id = "closeBtn";
  header.append(closeBtn);
  panel.append(header);
  layer.append(panel);

  const store = new Map<string, string>();
  const storage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
  };
  const expandEvents: Array<{ key: string; expanded: boolean }> = [];
  const controller = createSessionToolFloatController({
    layer,
    document: doc,
    storage,
    onExpandChange: ({ key, expanded }: { key: string; expanded: boolean }) => {
      expandEvents.push({ key, expanded });
    },
    translate: (s: string) => s,
    isEnglish: () => false,
  });

  controller.attachPanel(panel, {
    key: "file-reader",
    minWidth: 420,
    minHeight: 320,
    headerSelector: ".header",
    insertBeforeSelector: "#closeBtn",
  });

  // 放大按钮插在关闭按钮之前，点击可切换放大/还原并同步 layer 状态。
  assert.equal(header.children.length, 2);
  const expandBtn = header.children[0];
  assert.equal(expandBtn.dataset.floatExpandKey, "file-reader");
  expandBtn.dispatch("click");
  assert.equal(panel.classList.contains("is-expanded"), true);
  assert.equal(layer.classList.contains("has-expanded-float"), true);
  assert.deepEqual(expandEvents, [{ key: "file-reader", expanded: true }]);
  expandBtn.dispatch("click");
  assert.equal(panel.classList.contains("is-expanded"), false);
  assert.equal(layer.classList.contains("has-expanded-float"), false);

  // 拖拽左下角手柄（向左拉 180px、向下拉 120px）应同步增大宽高并持久化。
  const handles = panel.querySelectorAll(".session-float-resize-handle");
  assert.equal(handles.length, 3);
  const corner = handles.find((item: any) => item.dataset.resizeEdge === "corner");
  assert.ok(corner);
  corner.dispatch("pointerdown", { button: 0, clientX: 600, clientY: 500, pointerId: 1 });
  corner.dispatch("pointermove", { clientX: 420, clientY: 620 });
  corner.dispatch("pointerup", {});
  assert.equal(panel.style.getPropertyValue("--tool-float-w"), "580px");
  assert.equal(panel.style.getPropertyValue("--tool-float-h"), "540px");
  assert.deepEqual(loadToolFloatSizes(storage)["file-reader"], { width: 580, height: 540 });

  // 双击手柄一键恢复默认尺寸。
  corner.dispatch("dblclick");
  assert.equal(panel.style.getPropertyValue("--tool-float-w"), "");
  assert.equal(panel.style.getPropertyValue("--tool-float-h"), "");
  assert.equal(loadToolFloatSizes(storage)["file-reader"], undefined);
  controller.destroy();
});

test("Console 悬浮窗样式与 HTML 接入文件阅读器目录栏、紧凑行高和缩放手柄", () => {
  const html = readFileSync(new URL("./console-assets/index.html", import.meta.url), "utf8");
  const floatsCss = readFileSync(new URL("./console-assets/console-tool-floats.css", import.meta.url), "utf8");
  const filePaneJs = readFileSync(new URL("./console-assets/console-file-pane.js", import.meta.url), "utf8");

  assert.match(html, /console\/console-tool-floats\.css\?v=tool-floats-resize-20261201/);
  assert.match(html, /id="sessionFileReaderTreeToggle"/);
  assert.match(html, /id="sessionFileReaderSidebarSlot"/);
  assert.match(floatsCss, /\.session-workbench \.session-tool-layer \.session-file-drawer[\s\S]*--tool-float-h/);
  assert.match(floatsCss, /\.session-file-reader\.has-tree-sidebar \.session-file-reader-content/);
  assert.match(floatsCss, /\.session-float-resize-handle\.is-corner/);
  assert.match(filePaneJs, /toggleSessionFileReaderTree/);
});
