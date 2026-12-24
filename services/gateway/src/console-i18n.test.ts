import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import {
  consoleLocaleStorageKey,
  createConsoleI18n,
  normalizeConsoleLocale,
} from "./console-assets/console-i18n.js";
import {
  localizeSessionEventDetailBody,
  localizeSessionEventSummary,
} from "./console-assets/console-session-event-i18n.js";
import { localizeDefaultSessionQuickPrompt } from "./console-assets/console-quick-prompts.js";
import { createConsoleBranchTranslator } from "./console-assets/console-session-branch-view.js";
import { CONSOLE_CORE_JS_FILES, readConsoleCoreJs } from "./test-support/console-asset-helpers.test.js";

class FakeStorage {
  readonly values = new Map<string, string>();

  getItem(key: string) {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string) {
    this.values.set(key, value);
  }
}

class FakeDocument extends EventTarget {
  readonly documentElement = {
    lang: "zh-CN",
  };

  querySelectorAll() {
    return [];
  }
}

test("Console locale 仅接受中英文并按 Gateway origin 隔离", () => {
  assert.equal(normalizeConsoleLocale("zh"), "zh");
  assert.equal(normalizeConsoleLocale("zh-CN"), "zh");
  assert.equal(normalizeConsoleLocale("en"), "en");
  assert.equal(normalizeConsoleLocale("en-US"), "en");
  assert.equal(normalizeConsoleLocale("ja"), "zh");
  assert.equal(normalizeConsoleLocale(null), "zh");
  assert.equal(
    consoleLocaleStorageKey({ location: { origin: "https://code.rcodex.org" } }),
    "rcodexConsoleLocale:https://code.rcodex.org",
  );
  assert.equal(
    consoleLocaleStorageKey({ location: { origin: "null" } }),
    "rcodexConsoleLocale:unknown-origin",
  );
});

test("Console locale 切换即时更新语言、模板和持久化状态", () => {
  const localStorage = new FakeStorage();
  const document = new FakeDocument();
  const globalScope = {
    location: { origin: "https://gateway-a.example" },
    localStorage,
    document,
  };
  const i18n = createConsoleI18n(globalScope);
  const changes: string[] = [];
  const unsubscribe = i18n.subscribe((locale) => changes.push(locale));

  assert.equal(i18n.locale, "zh");
  assert.equal(i18n.t("会话"), "会话");
  assert.equal(document.documentElement.lang, "zh-CN");

  i18n.toggle();

  assert.equal(i18n.locale, "en");
  assert.equal(i18n.t("会话"), "Sessions");
  assert.equal(i18n.tf("已选 {count} 项", { count: 3 }), "3 selected");
  assert.equal(document.documentElement.lang, "en");
  assert.equal(
    localStorage.getItem("rcodexConsoleLocale:https://gateway-a.example"),
    "en",
  );
  assert.deepEqual(changes, ["en"]);

  unsubscribe();
  i18n.setLocale("zh");
  assert.deepEqual(changes, ["en"]);
});

test("Console locale 在存储异常时仍可完成当前页面切换", () => {
  const document = new FakeDocument();
  const i18n = createConsoleI18n({
    location: { origin: "https://gateway-b.example" },
    document,
    localStorage: {
      getItem() {
        throw new Error("blocked");
      },
      setItem() {
        throw new Error("blocked");
      },
    },
  });

  assert.doesNotThrow(() => i18n.setLocale("en"));
  assert.equal(i18n.t("登录"), "Sign in");
  assert.equal(document.documentElement.lang, "en");
  assert.equal(i18n.t("未收录词条"), "未收录词条");
});

test("会话事件只翻译产品摘要并保留命令与服务端正文", () => {
  const i18n = createConsoleI18n({
    location: { origin: "https://gateway.example" },
    localStorage: { getItem: () => "en", setItem() {} },
  });

  assert.equal(
    localizeSessionEventSummary({
      id: "finish-session-1",
      label: "状态",
      text: "本次会话已完成",
    }, i18n),
    "This session is complete",
  );
  assert.equal(
    localizeSessionEventSummary({
      id: "approval-requested-1",
      label: "授权申请",
      text: "检测到新的授权申请，请先确认后再继续执行。\n待确认内容：删除 temp\n触发原因：需要清理空间",
    }, i18n),
    "A new approval request requires confirmation before execution can continue.\nRequested action: 删除 temp\nReason: 需要清理空间",
  );
  assert.equal(
    localizeSessionEventSummary({
      id: "file-change-1",
      label: "代码变更",
      text: "console.js、console.css 等 4 个文件",
    }, i18n),
    "4 files changed: console.js, console.css",
  );
  assert.equal(
    localizeSessionEventSummary({
      id: "command-1",
      label: "命令",
      text: "状态",
    }, i18n),
    "状态",
  );
  assert.equal(
    localizeSessionEventSummary({
      id: "system-1",
      label: "错误",
      text: "服务端返回的错误正文",
    }, i18n),
    "服务端返回的错误正文",
  );
});

test("会话事件详情只翻译产品占位和摘要", () => {
  const i18n = createConsoleI18n({
    location: { origin: "https://gateway.example" },
    localStorage: { getItem: () => "en", setItem() {} },
  });

  assert.equal(localizeSessionEventDetailBody({ title: "摘要", body: "3 个文件变更" }, i18n), "3 files changed");
  assert.equal(localizeSessionEventDetailBody({ title: "输出", body: "无输出" }, i18n), "No output");
  assert.equal(localizeSessionEventDetailBody({ title: "输出", body: "原始命令输出" }, i18n), "原始命令输出");
  assert.equal(localizeSessionEventDetailBody({ title: "原始事件", body: "" }, i18n), "No content");
});

test("统一时间线动态摘要只翻译产品语义", () => {
  const i18n = createConsoleI18n({
    location: { origin: "https://gateway.example" },
    localStorage: { getItem: () => "en", setItem() {} },
  });

  assert.equal(
    localizeSessionEventSummary({ label: "思考过程", text: "正在思考" }, i18n),
    "Reasoning",
  );
  assert.equal(
    localizeSessionEventSummary({ label: "任务清单", text: "2/3 已完成" }, i18n),
    "Completed 2/3",
  );
  assert.equal(
    localizeSessionEventSummary({ label: "上下文", text: "上下文已压缩" }, i18n),
    "Context compacted",
  );
  assert.equal(
    localizeSessionEventSummary({
      label: "Bash",
      text: "执行中 · npm test · 1.0s",
      details: [{ title: "命令", body: "npm test" }],
    }, i18n),
    "Running · npm test · 1.0s",
  );
  assert.equal(
    localizeSessionEventSummary({ label: "信息", text: "用户提供的正在思考" }, i18n),
    "用户提供的正在思考",
  );
});

test("默认快捷指令只翻译显示标签并保留发送值", () => {
  const i18n = createConsoleI18n({
    location: { origin: "https://gateway.example" },
    localStorage: { getItem: () => "en", setItem() {} },
  });

  assert.deepEqual(
    localizeDefaultSessionQuickPrompt("继续", i18n.t),
    { prompt: "继续", label: "Continue" },
  );
  assert.deepEqual(
    localizeDefaultSessionQuickPrompt("用户自定义", i18n.t),
    { prompt: "用户自定义", label: "用户自定义" },
  );
});

test("Console 顶部和登录页提供直接语言切换入口", () => {
  const html = readFileSync(
    new URL("./console-assets/index.html", import.meta.url),
    "utf8",
  );
  const source = readConsoleCoreJs();
  const actions = html.match(/<div class="topbar-actions">[\s\S]*?<\/div>/)?.[0] ?? "";
  const soundIndex = actions.indexOf('id="soundToggleButton"');
  const localeIndex = actions.indexOf('id="localeToggleButton"');
  const themeIndex = actions.indexOf('id="themeToggleButton"');

  assert.ok(soundIndex >= 0);
  assert.ok(localeIndex > soundIndex);
  assert.ok(themeIndex > localeIndex);
  assert.match(actions, /class="[^"\n]*locale-toggle[^"\n]*"/);
  assert.match(actions, /class="locale-toggle-label"[^>]*>中<\/span>/);
  assert.match(html, /id="loginLocaleToggleButton"/);
  assert.match(html, /class="[^"\n]*login-locale-toggle[^"\n]*"/);
  assert.match(source, /from "\.\/console-i18n\.js/);
  assert.match(source, /localeToggleButton\.addEventListener\("click"/);
  assert.match(source, /loginLocaleToggleButton\.addEventListener\("click"/);
});

test("Console 静态产品文案都有英文词条", () => {
  const html = readFileSync(
    new URL("./console-assets/index.html", import.meta.url),
    "utf8",
  );
  const i18n = createConsoleI18n({
    location: { origin: "https://gateway.example" },
    localStorage: { getItem: () => "en", setItem() {} },
  });
  const keys = [...html.matchAll(/data-i18n(?:-[a-z-]+)?="([^"]+)"/g)]
    .map((match) => match[1].replaceAll("&quot;", '"').replaceAll("&amp;", "&"));
  const missing = [...new Set(keys)]
    .filter((key) => /[\u3400-\u9fff]/.test(key) && i18n.t(key) === key);

  assert.ok(keys.length >= 300);
  assert.deepEqual(missing, []);
});

test("Console 动态模块共享同一个国际化状态实例", () => {
  const assetsDirectory = new URL("./console-assets/", import.meta.url);
  const imports = readdirSync(assetsDirectory)
    .filter((file) => file.endsWith(".js"))
    .flatMap((file) => {
      const source = readFileSync(new URL(file, assetsDirectory), "utf8");
      return [...source.matchAll(/from\s+["'](\.\/console-i18n\.js(?:\?v=[^"']+)?)['"]/g)]
        .map((match) => ({ file, specifier: match[1] }));
    });
  const specifiers = [...new Set(imports.map((item) => item.specifier))];

  assert.ok(imports.length >= 10, "应覆盖 Console 的动态国际化调用模块");
  assert.equal(
    specifiers.length,
    1,
    `不同查询参数会让浏览器创建多份国际化状态：\n${imports
      .map((item) => `${item.file}: ${item.specifier}`)
      .join("\n")}`,
  );
  assert.match(specifiers[0]!, /^\.\/console-i18n\.js\?v=[a-z0-9-]+$/);
});

test("Console 顶部导航、状态栏和会话主操作都纳入国际化", () => {
  const html = readFileSync(
    new URL("./console-assets/index.html", import.meta.url),
    "utf8",
  );
  const healthSource = readFileSync(
    new URL("./console-assets/console-health.js", import.meta.url),
    "utf8",
  );
  const topbar = html.match(/<header class="topbar[\s\S]*?<\/header>/)?.[0] ?? "";
  const sessionToolbar = html.match(/<div id="sessionListToolbar"[\s\S]*?<div id="sessionList" class="session-list"/)?.[0] ?? "";

  for (const key of ["会话", "模型", "自动化", "记忆", "系统"]) {
    assert.match(topbar, new RegExp(`data-i18n="${key}"`));
  }
  assert.match(topbar, /data-view="providers"[^>]*title="模型与扩展"[^>]*data-i18n-title="模型与扩展"/);
  assert.match(topbar, /data-i18n="客户端 --"/);
  assert.match(healthSource, /t\("客户端"\)/);
  assert.match(sessionToolbar, /id="sessionCreateToggle"[^>]*data-i18n-aria-label="新建会话"[^>]*data-i18n-title="新建会话"/);
  assert.match(sessionToolbar, /id="sessionImportToggle"[^>]*data-i18n-aria-label="导入会话"[^>]*data-i18n-title="导入会话"/);
});

test("Console 动态与缩写按钮提供稳定可访问名称", () => {
  const html = readFileSync(
    new URL("./console-assets/index.html", import.meta.url),
    "utf8",
  );

  assert.match(
    html,
    /id="sessionHistoryButton"[^>]*aria-label="历史记录"[^>]*data-i18n-aria-label="历史记录"/,
  );
  const cockpit = readFileSync(new URL("./console-assets/console-session-cockpit.js", import.meta.url), "utf8");
  assert.match(cockpit, /path\.title = t\("复制完整工作区路径"\)/);
  assert.match(cockpit, /path\.setAttribute\("aria-label", `\$\{path\.title\}: \$\{session\.workspacePath\}`\)/);
  for (const [status, label] of [
    ["added", "新增文件"],
    ["modified", "修改文件"],
    ["deleted", "删除文件"],
    ["renamed", "重命名文件"],
  ]) {
    assert.match(
      html,
      new RegExp(
        `data-change-status="${status}"[^>]*aria-label="${label}"[^>]*data-i18n-aria-label="${label}"`,
      ),
    );
  }
});

test("Console 用户可见静态产品文案不能绕过国际化标记", () => {
  const html = readFileSync(
    new URL("./console-assets/index.html", import.meta.url),
    "utf8",
  );
  const allowedVisibleText = /^(?:rCodex(?: Console)?|Console|Gateway(?: --)?|CPU --|Provider|Agent|App|API|Codex|Claude Code|OpenAI Compatible|PI Agent|DeepSeek Harness|Antigravity CLI|DevEco Code|CX|CC|PI|DH|AG|DC|A|M|D|R|Heartbeat|Cron|Skill|Feishu|App ID|App Secret|Lark|Max|Ultra)$/;
  const visibleTagPattern = /<(p|span|strong|h[1-6]|button|small|option|summary)\b([^>]*)>([^<>]+)<\/\1>/g;
  const missing: string[] = [];

  for (const match of html.matchAll(visibleTagPattern)) {
    const line = html.slice(0, match.index).split("\n").length;
    const attributes = match[2] || "";
    const text = String(match[3] || "").replace(/\s+/g, " ").trim();
    if (!text || !/[A-Za-z\u3400-\u9fff]/.test(text)) continue;
    if (/\bdata-i18n=/.test(attributes) || allowedVisibleText.test(text)) continue;
    missing.push(`index.html:${line}: ${text}`);
  }

  const attributePattern = /<[^>]+>/g;
  for (const match of html.matchAll(attributePattern)) {
    const tag = match[0];
    const line = html.slice(0, match.index).split("\n").length;
    for (const attribute of ["title", "aria-label", "placeholder", "alt"]) {
      const value = tag.match(new RegExp(`${attribute}="([^"]*[\\u3400-\\u9fff][^"]*)"`))?.[1];
      if (!value || tag.includes(`data-i18n-${attribute}=`)) continue;
      missing.push(`index.html:${line}: ${attribute}=${value}`);
    }
  }

  assert.deepEqual(missing, []);
});

test("Console 显式动态翻译调用都有英文词条", () => {
  const files = [
    "console-api-provider.js",
    "console-official-codex-account.js",
    "console-antigravity-account.js",
    "console-render-shell.js",
    "console-health.js",
    "console-quick-prompts.js",
    "console-confirm-dialog.js",
    "console-connection-qr.js",
    "console-provider-usage.js",
    "console-select.js",
    "console-session-type.js",
    "console-session-permission.js",
    "console-session-agent-preset.js",
    "console-session-runtime-config.js",
    "console-session-cockpit.js",
    "console-session-workspace-picker.js",
    "console-session-generated-images.js",
    "console-image-preview.js",
    "console-markdown.js",
    "console-session-message-context.js",
    "console-session-stages.js",
    "console-session-branch-view.js",
    "console-schedule-drafts.js",
    "console-schedule-run-results.js",
    "console-schedules.js",
    "console-schedule-runtime.js",
    "console-extensions.js",
    "console-import-panel.js",
    "console-notification-channels.js",
    "console-feishu-channel.js",
    "console-utils.js",
    "console-gateway-update.js",
    "console-feature-loader.js",
    "console-model-reasoning.js",
    "console-model-reasoning-data.js",
    "console-session-pagination.js",
    "console-session-event-i18n.js",
    "console-agent-content-view.js",
    "console-agent-tool-detail.js",
    "console-agent-timeline.js",
    ...CONSOLE_CORE_JS_FILES,
  ];
  const i18n = createConsoleI18n({
    location: { origin: "https://gateway.example" },
    localStorage: { getItem: () => "en", setItem() {} },
  });
  const branchI18n = createConsoleBranchTranslator(() => "en", i18n.t);
  const missing = files.flatMap((file) => {
    const source = readFileSync(new URL(`./console-assets/${file}`, import.meta.url), "utf8");
    return [...source.matchAll(/\b(sessionBranchView\.)?tf?\("([^"]*[\u3400-\u9fff][^"]*)"/g)]
      .filter((match) => {
        const translator = match[1] || file === "console-session-branch-view.js" ? branchI18n : i18n;
        return translator.t(match[2]) === match[2];
      })
      .map((match) => `${file}: ${match[2]}`);
  });
  assert.deepEqual(missing, []);
});

test("Console 会话驾驶舱固定产品文案都有英文词条", () => {
  const source = readFileSync(
    new URL("./session-cockpit.ts", import.meta.url),
    "utf8",
  );
  const i18n = createConsoleI18n({
    location: { origin: "https://gateway.example" },
    localStorage: { getItem: () => "en", setItem() {} },
  });
  const literalKeys = [...source.matchAll(/"([^"\n]*[\u3400-\u9fff][^"\n]*)"/g)]
    .map((match) => match[1]);
  const templateKeys = [
    "已完成 {completed}/{total}",
    "更新 {count} 个文件",
  ];
  const missing = [...new Set([...literalKeys, ...templateKeys])]
    .filter((key) => i18n.t(key) === key);

  assert.deepEqual(missing, []);
});

test("Console 执行过程动作汇总文案都有英文词条", () => {
  const i18n = createConsoleI18n({
    location: { origin: "https://gateway.example" },
    localStorage: { getItem: () => "en", setItem() {} },
  });
  const keys = [
    "执行命令",
    "处理文件",
    "搜索内容",
    "获取信息",
    "协作 Agent",
    "分析任务",
    "授权申请",
    "处理任务",
  ];
  const missing = keys.filter((key) => i18n.t(key) === key);
  assert.deepEqual(missing, []);
});
