import assert from "node:assert/strict";
import test from "node:test";
import {
  CONSOLE_BASE_CSS_FILES,
  CONSOLE_CORE_JS_FILES,
  readConsoleAsset,
} from "./test-support/console-asset-helpers.test.js";

test("Console 基础样式拆分文件均存在、按级联顺序加载且单文件不超过 1000 行", () => {
  const html = readConsoleAsset("index.html");
  const linkedCss = [
    ...html.matchAll(/<link[^>]+rel="stylesheet"[^>]+href="(?:\/)?console\/([^?"]+\.css)/g),
  ].map((match) => match[1]!);

  const expected = [...CONSOLE_BASE_CSS_FILES];
  const matchedOrder = linkedCss.filter((name) => expected.includes(name as typeof CONSOLE_BASE_CSS_FILES[number]));
  assert.deepEqual(matchedOrder, expected);

  // 确保全部拆分后的基础样式仍在后续覆写样式（如 console-session-cockpit.css）之前加载。
  const lastBaseIndex = linkedCss.indexOf(expected[expected.length - 1]!);
  const cockpitIndex = linkedCss.indexOf("console-session-cockpit.css");
  assert.ok(lastBaseIndex >= 0 && cockpitIndex > lastBaseIndex);

  for (const fileName of CONSOLE_BASE_CSS_FILES) {
    const content = readConsoleAsset(fileName);
    const lineCount = content.split("\n").length;
    assert.ok(lineCount <= 1_000, `${fileName} 行数为 ${lineCount}，超出 1000 行上限`);
  }
});

test("Console 核心脚本拆分模块均被 console.js 导入且单文件不超过 800 行", () => {
  const entry = readConsoleAsset("console.js");
  for (const fileName of CONSOLE_CORE_JS_FILES) {
    const content = readConsoleAsset(fileName);
    const lineCount = content.split("\n").length;
    assert.ok(lineCount <= 800, `${fileName} 行数为 ${lineCount}，超出 800 行上限`);
    if (fileName !== "console.js") {
      assert.ok(
        entry.includes(`"./${fileName}?v=`),
        `console.js 未导入核心模块 ${fileName}`,
      );
    }
  }
});
