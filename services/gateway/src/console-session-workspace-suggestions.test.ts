import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { readConsoleCoreJs } from "./test-support/console-asset-helpers.test.js";
import {
  createSessionWorkspaceSuggestionsController,
  normalizeSessionWorkspaceOptions,
  selectSessionWorkspaceSuggestions,
} from "./console-assets/console-session-workspace-suggestions.js";

function renderWorkspaceInput(value: string) {
  const source = readConsoleCoreJs();
  const renderSource = source.slice(source.indexOf("function renderSessionCreatePanel()"), source.indexOf("function captureCreateDraftFields()"));
  const input = { value, selectionStart: value.length, selectionEnd: value.length };
  const node = () => ({ dataset: {}, classList: { toggle() {}, remove() {} }, setAttribute() {} });
  const elements = new Proxy({ sessionCreateWorkspace: input }, {
    get(target: any, name) { return target[name] ??= node(); },
  });
  const noop = () => {};
  const context = {
    elements,
    state: { sessionTabs: { byId: new Map() }, sessionCreateOpen: true, sessionCreateType: "development", sessionCreateLoading: false },
    CREATE_DRAFT_TAB_ID: "fixture-create-draft",
    currentAssistantSessionCapability: () => ({ supported: true }),
    normalizeSessionType: (value: string) => value || "development",
    sessionAgentPresetController: { isLoading: () => false, render: noop },
    workspacePickerController: { render: noop },
    renderCreateModelPicker: noop,
    sessionCreateControls: { render: noop },
    document: { getElementById: () => node() },
    workspaceSuggestionsController: { render: noop },
    renderSessionCreateProviderOptions: noop,
    renderSessionCreatePermissionOptions: noop,
    renderSessionCreateModelOptions: noop,
    renderSessionCreateReasoningOptions: noop,
    renderSessionCreateSpeedOptions: noop,
    selectedSessionCreateProvider: noop,
    defaultCreateWorkspace: () => "/default/project",
    t: (text: string) => text,
  };
  (context as Record<string, unknown>).ctx = context;
  runInNewContext(`${renderSource}\nrenderSessionCreatePanel()`, context);
  return input;
}

test("新建会话清空工作区后，后台刷新不得自动补回默认目录", () => {
  assert.equal(renderWorkspaceInput("").value, "");
  assert.equal(renderWorkspaceInput(" ").value, " ");
});

test("新建会话刷新保留正在删除的目录和光标", () => {
  const input = renderWorkspaceInput("/data/project/par");
  assert.equal(input.value, "/data/project/par");
  assert.equal(input.selectionStart, input.value.length);
  assert.equal(input.selectionEnd, input.value.length);
});

class FakeEvent {
  defaultPrevented = false;
  stopped = false;
  constructor(public type: string, properties: Record<string, any> = {}) { Object.assign(this, properties); }
  preventDefault() { this.defaultPrevented = true; }
  stopPropagation() { this.stopped = true; }
}

class FakeNode {
  value = "";
  textContent = "";
  title = "";
  id = "";
  hidden = false;
  disabled = false;
  scrollTop = 0;
  replacements = 0;
  selectionStart = 0;
  selectionEnd = 0;
  children: FakeNode[] = [];
  parent: FakeNode | null = null;
  dataset: Record<string, string> = {};
  attributes = new Map<string, string>();
  classes = new Set<string>();
  classList = { toggle: (name: string, enabled: boolean) => enabled ? this.classes.add(name) : this.classes.delete(name) };
  listeners = new Map<string, ((event: any) => void)[]>();
  constructor(public ownerDocument: any) {}
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  getAttribute(name: string) { return this.attributes.get(name) ?? null; }
  removeAttribute(name: string) { this.attributes.delete(name); }
  append(child: FakeNode) { this.children.push(child); child.parent = this; }
  replaceChildren() { this.children = []; this.replacements++; }
  contains(node: FakeNode | null): boolean { return node === this || this.children.some(child => child.contains(node)); }
  closest() { return this.dataset.workspaceIndex !== undefined ? this : this.parent?.closest() ?? null; }
  getBoundingClientRect() { return { top: 0, bottom: 50 }; }
  addEventListener(type: string, listener: (event: any) => void) {
    const listeners = this.listeners.get(type) || [];
    listeners.push(listener); this.listeners.set(type, listeners);
  }
  dispatchEvent(event: FakeEvent) { for (const listener of this.listeners.get(event.type) || []) listener(event); return !event.defaultPrevented; }
  emit(type: string, properties: Record<string, any> = {}) {
    const event = new FakeEvent(type, { target: this, ...properties });
    this.dispatchEvent(event); return event;
  }
  focus() {
    if (this.ownerDocument.activeElement === this) return;
    const previous = this.ownerDocument.activeElement;
    this.ownerDocument.activeElement = this;
    previous?.emit("blur", { relatedTarget: this });
    this.emit("focus");
  }
}

const workspaceCatalog = () => Array.from({ length: 12 }, (_, index) => ({ id: `/data/project-${index}`, label: `项目 ${index}` }));

function suggestions() {
  const documentRef: any = { activeElement: null, defaultView: { Event: FakeEvent } };
  documentRef.createElement = () => new FakeNode(documentRef);
  const input = new FakeNode(documentRef), list = new FakeNode(documentRef), preview = new FakeNode(documentRef);
  const dropdown = new FakeNode(documentRef), search = new FakeNode(documentRef);
  dropdown.append(search); dropdown.append(list);
  list.id = "workspace-suggestions";
  let available = true;
  const controller = createSessionWorkspaceSuggestionsController({ input, list, dropdown, search, preview, documentRef, isAvailable: () => available });
  controller.sync(workspaceCatalog());
  return { input, list, dropdown, search, preview, controller, setAvailable: (value: boolean) => { available = value; } };
}

test("目录缓存最多处理200条、去重，全部可滚动选择并可按Windows路径和名称过滤", () => {
  const options = normalizeSessionWorkspaceOptions([{ id: "" }, { id: "/data/a", label: "项目甲" }, { id: "/data/a" }, { id: "C:\\Users\\Wei\\Project", label: "Windows" }]);
  assert.equal(options.length, 2);
  assert.equal(selectSessionWorkspaceSuggestions(options, "项目甲")[0].path, "/data/a");
  assert.equal(selectSessionWorkspaceSuggestions(options, "c:/users/wei")[0].path, "C:\\Users\\Wei\\Project");
  const large = normalizeSessionWorkspaceOptions(Array.from({ length: 2000 }, (_, index) => ({ id: `/data/${index}` })));
  assert.equal(large.length, 200);
  assert.equal(selectSessionWorkspaceSuggestions(large, "").length, 200);
  assert.equal(selectSessionWorkspaceSuggestions(large, "/data/1999").length, 0);
});

test("重复概要和表单刷新保持候选节点、列表滚动和输入光标", () => {
  const { input, list, controller } = suggestions();
  input.value = "/data/"; input.selectionStart = 3; input.selectionEnd = 3; input.focus();
  const first = list.children[0], replacements = list.replacements;
  list.scrollTop = 37;
  for (let index = 0; index < 20; index++) { controller.sync(workspaceCatalog()); controller.render(); }
  assert.equal(list.children[0], first);
  assert.equal(list.replacements, replacements);
  assert.equal(list.scrollTop, 37);
  assert.equal(input.value, "/data/");
  assert.equal(input.selectionStart, 3);
  assert.equal(input.selectionEnd, 3);
});

test("路径手工修改不筛掉选项，下拉搜索不改路径，重新展开恢复全部", () => {
  const { input, list, search, dropdown, preview, controller } = suggestions();
  input.focus(); input.value = "/手工目录/" + "长路径".repeat(200); input.emit("input");
  assert.equal(preview.textContent, input.value);
  assert.equal(list.children.length, 12);
  search.focus(); search.value = "project-11"; search.emit("input");
  assert.equal(list.children.length, 1);
  assert.equal(list.children[0].title, "/data/project-11");
  assert.equal(input.value, preview.textContent);
  search.value = "no-match"; search.emit("input");
  assert.equal(list.children.length, 1);
  assert.equal(list.children[0].getAttribute("role"), null);
  // 搜索 Enter 即使没有候选也不能穿透到表单发送。
  assert.equal(search.emit("keydown", { key: "Enter" }).defaultPrevented, true);
  search.emit("keydown", { key: "Escape" });
  assert.equal(dropdown.hidden, true);
  input.emit("click");
  assert.equal(search.value, "");
  assert.equal(list.children.length, 12);
  input.value = ""; input.emit("input"); controller.render();
  assert.equal(input.value, "");
  assert.equal(preview.hidden, true);
  assert.equal(list.children.length, 12);
});

test("上下键和Enter只选择候选，Esc先收起列表，Tab正常移动焦点", () => {
  const { input, list, search, preview } = suggestions();
  let changes = 0; input.addEventListener("change", () => changes++);
  input.focus();
  assert.equal(input.emit("keydown", { key: "ArrowDown" }).defaultPrevented, true);
  assert.equal(input.getAttribute("aria-activedescendant"), list.children[0].id);
  const enter = input.emit("keydown", { key: "Enter" });
  assert.equal(enter.defaultPrevented, true); assert.equal(enter.stopped, true);
  assert.equal(input.value, "/data/project-0"); assert.equal(preview.textContent, input.value);
  assert.equal(changes, 1); assert.equal(list.hidden, true);
  input.value = ""; input.emit("input"); input.emit("keydown", { key: "ArrowUp" });
  assert.equal(input.getAttribute("aria-activedescendant"), list.children[11].id);
  const escape = input.emit("keydown", { key: "Escape" });
  assert.equal(escape.stopped, true); assert.equal(list.hidden, true);
  assert.equal(input.emit("keydown", { key: "Escape" }).stopped, false);
  input.emit("keydown", { key: "ArrowDown" });
  assert.equal(input.emit("keydown", { key: "Tab" }).defaultPrevented, true);
  assert.equal(input.ownerDocument.activeElement, search);
  assert.equal(list.hidden, false);
});

test("鼠标选择恢复输入焦点，失焦及助手/加载状态关闭候选", () => {
  const { input, list, dropdown, controller, setAvailable } = suggestions();
  input.focus();
  const row = list.children[1];
  assert.equal(list.emit("mousedown", { target: row }).defaultPrevented, true);
  list.emit("click", { target: row });
  assert.equal(input.value, "/data/project-1"); assert.equal(input.ownerDocument.activeElement, input);
  input.value = ""; input.emit("input");
  input.emit("blur", { relatedTarget: list.children[0] }); assert.equal(list.hidden, false);
  dropdown.emit("focusout", { relatedTarget: new FakeNode(input.ownerDocument) }); assert.equal(list.hidden, true);
  input.emit("focus"); setAvailable(false); controller.render();
  assert.equal(list.hidden, true); assert.equal(input.emit("keydown", { key: "ArrowDown" }).defaultPrevented, false);
  setAvailable(true); input.disabled = true; controller.render();
  assert.equal(input.emit("keydown", { key: "ArrowDown" }).defaultPrevented, false);
});

test("输入法确认Enter不得选中目录或拦截输入", () => {
  const { input, list } = suggestions();
  input.focus(); input.emit("keydown", { key: "ArrowDown" });
  const event = input.emit("keydown", { key: "Enter", isComposing: true });
  assert.equal(event.defaultPrevented, false); assert.equal(event.stopped, false);
  assert.equal(input.value, ""); assert.equal(list.hidden, false);
});

test("用户先聚焦空目录框、工作区稍后到达时，候选自动显示且不覆盖输入", () => {
  const { input, list, controller } = suggestions();
  controller.sync([]); input.focus(); input.value = "/data/"; input.emit("input");
  assert.equal(list.hidden, true);
  controller.sync(workspaceCatalog());
  assert.equal(list.hidden, false); assert.equal(input.value, "/data/");
  input.emit("keydown", { key: "Escape" }); controller.sync(workspaceCatalog());
  assert.equal(list.hidden, true);
});

function openPanelFocus(manualFocus: boolean, closeBeforeFrame = false) {
  const source = readConsoleCoreJs();
  const openSource = source.slice(source.indexOf("function openSessionCreatePanel("), source.indexOf("async function closeSessionCreatePanel("));
  const documentRef: any = { activeElement: null };
  const input = new FakeNode(documentRef), prompt = new FakeNode(documentRef), dialog = new FakeNode(documentRef);
  dialog.append(input); dialog.append(prompt);
  documentRef.activeElement = new FakeNode(documentRef);
  let callback = () => {};
  const state: any = { sessionCreateOpen: false, sessionCreateLoading: false, sessionCreateType: "development", view: "sessions" };
  const noop = () => {};
  const draftTab = { id: "__create_session_draft__", kind: "draft" };
  const openCtx: Record<string, unknown> = {
    state, document: documentRef,
    elements: { sessionCreateWorkspace: input, sessionCreatePrompt: prompt, sessionCreateDialog: dialog,
      sessionCreatePermission: {}, sessionCreateAgentPreset: {}, sessionCreateError: {} },
    resetSessionCreationRuntime: noop, captureActiveSessionTab: noop, disposeSessionTab: noop,
    openCreateDraftTab: () => ({ ok: true, created: true, tab: draftTab }),
    // 激活草稿标签即进入新建页；聚焦判断依赖该状态。
    restoreSessionTab: () => { state.sessionCreateOpen = true; },
    renderSessionWorkbench: noop, persistSessionTabs: noop, applyView: noop, showSessionNotice: noop,
    createSessionCreateDraft: () => ({}), captureCreateDraftFields: () => ({}), t: (text: string) => text,
    defaultCreateWorkspace: () => "/default/project",
    sessionAgentPresetController: { sync: noop, reset: noop },
    requestAnimationFrame: (next: () => void) => { callback = next; },
  };
  openCtx.ctx = openCtx;
  runInNewContext(`${openSource}\nopenSessionCreatePanel()`, openCtx);
  if (manualFocus) documentRef.activeElement = input;
  if (closeBeforeFrame) state.sessionCreateOpen = false;
  callback();
  return { active: documentRef.activeElement, input, prompt };
}

test("打开新建草稿默认聚焦任务框，但用户已点击目录框后不得抢走焦点", () => {
  const initial = openPanelFocus(false);
  assert.equal(initial.active, initial.prompt);
  const editing = openPanelFocus(true);
  assert.equal(editing.active, editing.input);
});

test("草稿离开后迟到的初始聚焦不再跳到隐藏任务框", () => {
  const closed = openPanelFocus(false, true);
  assert.notEqual(closed.active, closed.prompt);
});
