import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {readConsoleBaseCss, readConsoleCoreJs } from "./test-support/console-asset-helpers.test.js";
import { runInNewContext } from "node:vm";
import { createSessionMessagePositionController } from "./console-assets/console-session-message-position.js";
import { adoptUnchangedMarkdownBlocks } from "./console-assets/console-markdown.js";

const source = readConsoleCoreJs();

function block(from: string, to: string) {
  const start = source.indexOf(from);
  assert.ok(start >= 0, `未找到真实函数 ${from}`);
  const end = source.indexOf(to, start + from.length);
  assert.ok(end > start, `未找到函数边界 ${to}`);
  return source.slice(start, end);
}

test("Console 加载历史后滚回底部不查询或重置当前数据集", () => {
  const tab = { id: "session", loaded: true, historyMode: true, scrollTop: 800, events: Array.from({ length: 700 }), hasMoreOlderEvents: true };
  const stream = { scrollTop: 1000, scrollHeight: 1500, clientHeight: 500 };
  const loads: unknown[] = [];
  const optionalReset = source.includes("function resetSessionHistoryAtLatest(")
    ? block("function resetSessionHistoryAtLatest(", "function handleSessionMessagesScroll(") : "";
  const scrollSandbox: Record<string, unknown> = {
    state: { selectedSessionId: tab.id },
    elements: { sessionMessages: stream },
    activeSessionTab: () => tab,
    loadSessionTabData: (...args: unknown[]) => { loads.push(args); },
    loadOlderSessionEvents: () => { throw new Error("底部不应请求更早历史"); },
    isSessionMessagesNearBottom: () => true,
    shouldResetSessionHistoryAtLatest: (options: any) => options.historyMode && options.movingTowardLatest && options.nearBottom,
    sessionMessageScrollController: { observeScroll() {} },
    SESSION_HISTORY_TOP_THRESHOLD_PX: 160,
    SESSION_HISTORY_SCROLL_COOLDOWN_MS: 300,
  };
  scrollSandbox.ctx = scrollSandbox;
  const handler = runInNewContext(`${optionalReset}\n${block("function handleSessionMessagesScroll(", "async function requestAgentTimelinePage(")}\nhandleSessionMessagesScroll`, scrollSandbox);
  handler();
  assert.equal(loads.length, 0, "滚回底部触发了最新查询与历史复位");
  assert.equal(tab.events.length, 700);
  assert.equal(tab.historyMode, true);
});

test("Console 实时刷新在 rAF 执行前读取位置，保留等待期间的手动滚动", () => {
  const state: any = { selectedSessionId: "session" };
  let scrollTop = 200;
  let renderedTop: number | undefined;
  const frames: (() => void)[] = [];
  const schedSandbox: Record<string, unknown> = {
    state,
    captureSessionMessageViewport: () => ({ scrollTop }),
    requestAnimationFrame: (callback: () => void) => { frames.push(callback); return frames.length; },
    renderSessionRealtimeUpdate: (viewport: any) => { renderedTop = viewport.scrollTop; },
    renderSessionList() {},
  };
  schedSandbox.ctx = schedSandbox;
  const schedule = runInNewContext(`${block("function scheduleSessionRealtimeRender(", "function closeSessionSocket(")}\nscheduleSessionRealtimeRender`, schedSandbox);
  schedule("session", { refreshMessages: true });
  scrollTop = 450;
  frames.shift()!();
  assert.equal(renderedTop, 450, "旧的实时视口快照覆盖了用户新位置");
});

test("Console 最新查询仅首次初始化，不提供覆盖已加载历史的 resetHistory 路径", () => {
  const load = block("async function loadSessionTabData(", "function cancelSessionRealtimeRender(");
  assert.doesNotMatch(load, /options\.resetHistory|scrollSessionMessagesToBottom\(\)/);
  assert.match(load, /mergeHistorySessionEvents\(tab\.events, latestEvents\)/);
});

function positionFixture(top = 900) {
  let tab: any = { id: "a", loaded: true };
  let scrollTop = top;
  const listeners = new Map<string, (event: any) => void>();
  const stream = {
    scrollHeight: 1400, clientHeight: 500,
    get scrollTop() { return scrollTop; },
    set scrollTop(value: number) { scrollTop = Math.max(0, Math.min(value, this.scrollHeight - this.clientHeight)); },
    getBoundingClientRect: () => ({ top: 100, bottom: 600 }),
    addEventListener(type: string, callback: any) { listeners.set(type, callback); },
    removeEventListener(type: string) { listeners.delete(type); },
  };
  const rows = Array.from({ length: 14 }, (_, index) => ({
    dataset: { messageId: `row-${index}` },
    getBoundingClientRect: () => ({ top: 100 + index * 100 - stream.scrollTop, bottom: 200 + index * 100 - stream.scrollTop }),
  }));
  const frames: (() => void)[] = [];
  const controller = createSessionMessagePositionController({
    getTab: () => tab, getStream: () => stream, getList: () => ({ children: rows }),
    onReadHistory: (current: any) => { current.historyMode = true; },
    requestAnimationFrame: (callback: () => void) => { frames.push(callback); return frames.length; },
  });
  return { controller, stream, frames, listeners, getTab: () => tab, switchTab: () => { tab = { id: "b", loaded: true }; } };
}

test("Console 在底部刚开始上滑时立即暂停跟随，96px 内也不抢位置", () => {
  const { controller, stream, getTab } = positionFixture();
  assert.equal(controller.capture().nearBottom, true);
  controller.beginUserScroll(-1);
  // 浏览器尚未提交滚动时，也不能因 still-near-bottom 恢复跟随。
  assert.equal(controller.capture().preserveVisibleMessageAnchor, true);
  stream.scrollTop = 880;
  controller.observeScroll();
  const viewport = controller.capture();
  stream.scrollHeight += 100;
  controller.restore(viewport);
  assert.equal(stream.scrollTop, 880);
  assert.equal(getTab().historyMode, true);
});

test("Console 延迟底部定位在用户开始阅读后失效", () => {
  const { controller, stream } = positionFixture();
  const request = controller.capture();
  controller.beginUserScroll(-1);
  stream.scrollTop = 700;
  controller.observeScroll();
  stream.scrollHeight += 200;
  assert.equal(controller.scrollToLatest(request), false);
  controller.restore(request);
  assert.equal(stream.scrollTop, 700);
});

test("Console 首次详情查询结束后的滚底请求尊重请求期间的用户操作", async () => {
  const { controller, stream } = positionFixture();
  let complete!: () => void;
  const pending = new Promise<void>((resolve) => { complete = resolve; });
  const loadSandbox: Record<string, unknown> = {
    state: { selectedSessionId: "a" },
    beginSessionDetailRequest: () => 1,
    isCurrentSessionDetailRequest: () => true,
    captureSessionMessageViewport: controller.capture,
    loadSessionTabData: () => pending,
    scrollSessionMessagesToBottom: controller.scrollToLatest,
    showSessionNotice: (message: string) => { throw new Error(message); },
    t: (message: string) => message,
  };
  loadSandbox.ctx = loadSandbox;
  const load = runInNewContext(`${block("async function loadSelectedSession(", "async function loadOlderSessionEvents(")}\nloadSelectedSession`, loadSandbox);
  const result = load();
  controller.beginUserScroll(-1);
  stream.scrollTop = 700;
  controller.observeScroll();
  complete();
  await result;
  assert.equal(stream.scrollTop, 700);
});

test("Console 用户主动向下到达底部才恢复跟随，历史继续保留", () => {
  const { controller, stream, getTab } = positionFixture();
  controller.beginUserScroll(-1);
  stream.scrollTop = 700;
  controller.observeScroll();
  controller.beginUserScroll(1);
  stream.scrollTop = 880;
  controller.observeScroll();
  assert.equal(controller.capture().preserveVisibleMessageAnchor, true);
  stream.scrollTop = 900;
  controller.observeScroll();
  const viewport = controller.capture();
  assert.equal(viewport.nearBottom, true);
  stream.scrollHeight += 200;
  controller.restore(viewport);
  assert.equal(stream.scrollTop, 1100);
  assert.equal(getTab().historyMode, true);
});

test("Console 程序性滚到底部不把暂停阅读误判为恢复跟随", () => {
  const { controller, stream } = positionFixture();
  controller.beginUserScroll(-1);
  stream.scrollTop = 700;
  controller.observeScroll();
  controller.restore({ ...controller.capture(), preserveVisibleMessageAnchor: false, nearBottom: false, scrollTop: 900 });
  controller.observeScroll();
  assert.equal(controller.capture().preserveVisibleMessageAnchor, true);
});

test("Console 历史前插的第二帧补偿不能覆盖新的手动滚动", () => {
  const { controller, stream, frames } = positionFixture(700);
  const viewport = controller.capture({ preservePrependAnchor: true });
  stream.scrollHeight += 400;
  controller.restore(viewport);
  assert.equal(stream.scrollTop, 1100);
  controller.beginUserScroll(-1);
  stream.scrollTop = 950;
  controller.observeScroll();
  frames.shift()!();
  assert.equal(stream.scrollTop, 950);
});

test("Console 在原生滚动事件到达前也不覆盖已经变化的位置", () => {
  const { controller, stream, frames } = positionFixture(700);
  const viewport = controller.capture({ preservePrependAnchor: true });
  stream.scrollHeight += 400;
  controller.restore(viewport);
  stream.scrollTop = 1000;
  frames.shift()!();
  assert.equal(stream.scrollTop, 1000);
});

test("Console 切换 Tab 后旧的历史补偿失效且跟随状态独立", () => {
  const { controller, stream, frames, switchTab } = positionFixture(700);
  controller.beginUserScroll(-1);
  const viewport = controller.capture({ preservePrependAnchor: true });
  stream.scrollHeight += 400;
  controller.restore(viewport);
  switchTab();
  stream.scrollTop = 200;
  frames.shift()!();
  assert.equal(stream.scrollTop, 200);
  stream.scrollTop = 1300;
  assert.equal(controller.capture().nearBottom, true);
});

test("Console wheel、触摸、键盘和滚动条手势都暂停阅读且监听可释放", () => {
  for (const gesture of ["wheel", "touch", "keyboard", "scrollbar"]) {
    const { controller, stream, listeners } = positionFixture();
    controller.attach();
    controller.attach();
    if (gesture === "wheel") listeners.get("wheel")!({ deltaY: -1 });
    if (gesture === "touch") {
      listeners.get("touchstart")!({ touches: [{ clientY: 100 }] });
      listeners.get("touchmove")!({ touches: [{ clientY: 150 }] });
    }
    if (gesture === "keyboard") listeners.get("keydown")!({ key: "PageUp", target: stream });
    if (gesture === "scrollbar") listeners.get("pointerdown")!({ pointerType: "mouse", target: stream });
    assert.equal(controller.capture().preserveVisibleMessageAnchor, true, gesture);
    controller.destroy();
    assert.equal(listeners.size, 0);
  }
});

test("Console 滚到最新后跟随状态下多帧补贴底，用户滚动后停止", () => {
  const { controller, stream, frames } = positionFixture(0);
  controller.scrollToLatest();
  assert.equal(stream.scrollTop, 900);
  // 视口外消息估算高度被真实高度替换，列表在下一帧变高。
  stream.scrollHeight += 300;
  frames.shift()!();
  assert.equal(stream.scrollTop, 1200);
  stream.scrollHeight += 100;
  controller.beginUserScroll(-1);
  frames.shift()!();
  assert.equal(stream.scrollTop, 1200, "用户开始阅读后不能再被贴底");
});

test("Console 内容变高时只在原本贴底且跟随时继续贴底", () => {
  const { controller, stream } = positionFixture(900);
  controller.observeScroll();
  stream.scrollHeight += 240;
  controller.followLatestAfterResize();
  assert.equal(stream.scrollTop, 1140);
  controller.beginUserScroll(-1);
  stream.scrollTop = 500;
  controller.observeScroll();
  stream.scrollHeight += 240;
  controller.followLatestAfterResize();
  assert.equal(stream.scrollTop, 500);
});

test("Console 切换标签记住可视消息锚点，回来时首次渲染直接定位", () => {
  const { controller, stream, switchTab } = positionFixture(900);
  controller.beginUserScroll(-1);
  stream.scrollTop = 450;
  controller.observeScroll();
  controller.rememberTab();
  const leaving = controller.entryViewport();
  assert.equal(leaving.preserveVisibleMessageAnchor, true);
  // 第一个顶边落在视口内的消息作为锚点。
  assert.equal(leaving.messageId, "row-5");
  switchTab();
  // 新标签没有离开记录，默认贴底。
  assert.equal(controller.entryViewport().nearBottom, true);
});

test("Console 贴底离开的标签回来仍贴底", () => {
  const { controller } = positionFixture(900);
  controller.rememberTab();
  assert.equal(controller.entryViewport().nearBottom, true);
});

test("Console 切换已加载标签只定位一次，未加载标签显示骨架而非空状态", () => {
  const select = block("async function selectSession(", "async function loadSelectedSession(");
  assert.match(select, /renderSessionWorkbench\(\{ messageViewport: entryViewport \}\)/);
  assert.doesNotMatch(select, /restoreSessionMessageViewport\(viewport\)/);
  const render = block("function renderSessionMessages(", "function sessionMessageLoadingSkeleton(");
  assert.match(render, /!tab\.loaded && tab\.connectionStatus !== "error"[\s\S]*?sessionMessageLoadingSkeleton\(\)/);
  const css = readConsoleBaseCss();
  assert.match(css, /\.session-message:nth-last-child\(-n \+ 20\)\s*\{\s*content-visibility:\s*visible/);
  assert.match(css, /\.markdown-local-image\s*\{[^}]*aspect-ratio:\s*16 \/ 10/);
});

function fakeMarkdownRoot(sources: string[]) {
  const root: any = { children: [] as any[] };
  for (const source of sources) {
    const block: any = {
      rcodexMarkdownSource: source,
      replaceWith(other: any) { root.children[root.children.indexOf(block)] = other; },
    };
    root.children.push(block);
  }
  return root;
}

test("Console 流式重建消息时沿用未变化的 Markdown 块，只替换变化的末尾", () => {
  const oldRoot = fakeMarkdownRoot(["<p>甲</p>", "<p><span data-markdown-image-path=\"a.png\"></span></p>", "<p>丙</p>"]);
  const newRoot = fakeMarkdownRoot(["<p>甲</p>", "<p><span data-markdown-image-path=\"a.png\"></span></p>", "<p>丙丁</p>", "<p>新</p>"]);
  const [oldFirst, oldImage, oldTail] = oldRoot.children;
  const newTail = newRoot.children[2];
  adoptUnchangedMarkdownBlocks(
    { querySelectorAll: () => [oldRoot] },
    { querySelectorAll: () => [newRoot] },
  );
  assert.equal(newRoot.children[0], oldFirst);
  assert.equal(newRoot.children[1], oldImage, "已加载的图片块不能被重建");
  assert.equal(newRoot.children[2], newTail);
  assert.notEqual(newRoot.children[2], oldTail);
  assert.equal(newRoot.children.length, 4);
});

test("Console 阶段原地更新同步助手说明，行替换前复用旧块", () => {
  const reconcile = block("function reconcileSessionMessageRows(", "function reconcileSessionMessageViews(");
  assert.match(reconcile, /syncSessionStageAssistant\(stage, row\.rcodexMessageView\?\.assistant, view\.assistant, options\)/);
  assert.match(reconcile, /adoptUnchangedMarkdownBlocks\(row, replacement\);\s*const replacesInsertionPoint/);
  assert.match(reconcile, /sessionMessagePredecessorKey\(view, key\)/);
  const markdown = readFileSync(new URL("./console-assets/console-markdown.js", import.meta.url), "utf8");
  assert.match(markdown, /rememberSessionMarkdownImageBlob\(sessionId, file\.relativePath, blob, file\.worktreePath\)/);
  assert.doesNotMatch(markdown, /addEventListener\("load", \(\) => URL\.revokeObjectURL\(objectUrl\)/);
});

test("Console 说明阶段转为过程阶段时能找到原助手消息行", () => {
  const predecessor = runInNewContext(`${block("function sessionMessagePredecessorKey(", "function reconcileSessionMessageRows(")}\nsessionMessagePredecessorKey`);
  assert.equal(predecessor({ kind: "stage", id: "stage-item-1" }, "stage-item-1"), "item-1");
  assert.equal(predecessor({ kind: "assistant", id: "item-1" }, "item-1"), "stage-item-1");
  assert.equal(predecessor({ kind: "event", id: "cmd-1" }, "cmd-1"), "");
});
