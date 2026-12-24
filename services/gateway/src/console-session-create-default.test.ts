import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { resetSessionCreationRuntime, reconcileSessionCreationProvider, sessionCreationModelChoices } from "./console-assets/console-session-create-default.js";
import { readConsoleCoreJs } from "./test-support/console-asset-helpers.test.js";

test("新建临时模型/推理/Fast可以统一重置，不改 Provider 和工作区", () => {
  const elements = { sessionCreateModel: { value: "temporary", dataset: {} },
    sessionCreateReasoning: { value: "high" }, sessionCreateSpeed: { value: "fast" },
    sessionCreateProvider: { value: "one" }, sessionCreateWorkspace: { value: "/project" } };
  resetSessionCreationRuntime(elements);
  assert.equal(elements.sessionCreateModel.value, "");
  assert.equal(elements.sessionCreateReasoning.value, "");
  assert.equal(elements.sessionCreateSpeed.value, "");
  assert.equal(elements.sessionCreateProvider.value, "one");
  assert.equal(elements.sessionCreateWorkspace.value, "/project");
});
test("Provider ID改变即使模型同名也清选择，同Provider目录刷新保留本次手选", () => {
  const elements = { sessionCreateModel: { value: "shared", dataset: { creationProvider: "one" } },
    sessionCreateReasoning: { value: "high" }, sessionCreateSpeed: { value: "fast" } };
  assert.equal(reconcileSessionCreationProvider(elements, "one"), false);
  assert.equal(elements.sessionCreateModel.value, "shared");
  assert.equal(reconcileSessionCreationProvider(elements, "two"), true);
  assert.equal(elements.sessionCreateModel.value, "");
  assert.equal(elements.sessionCreateModel.dataset.creationProvider, "two");
});
test("同Provider刷新暂缺本次型号仍保留，不退回默认；名单只增加一项临时选择", () => {
  const initial = [{ id: "fixed", label: "Fixed" }];
  assert.deepEqual(sessionCreationModelChoices(initial, "temporary"), {
    models: [...initial, { id: "temporary", label: "temporary" }], currentValue: "temporary",
  });
  assert.deepEqual(initial, [{ id: "fixed", label: "Fixed" }]);
  assert.equal(sessionCreationModelChoices(Array.from({ length: 300 }, (_, i) => ({ id: `m${i}` })), "temporary").models.length, 257);
  assert.equal(sessionCreationModelChoices(initial, "").currentValue, "");
});
test("实际Console新建/丢弃/切Provider使用共享重置，不改既有会话配置控制器", () => {
  const source = readConsoleCoreJs();
  assert.match(source.slice(source.indexOf("function openSessionCreatePanel"), source.indexOf("function closeSessionCreatePanel")), /resetSessionCreationRuntime/);
  // 草稿成功后转为正式标签，表单在关闭/下次新建时统一重置，不再提交成功即清空另一份草稿。
  assert.match(source.slice(source.indexOf("async function closeSessionCreatePanel"), source.indexOf("function providerLabel")), /resetSessionCreationRuntime/);
  assert.match(source.slice(source.indexOf("function renderSessionCreateModelOptions"), source.indexOf("function renderSessionCreatePermissionOptions")), /reconcileSessionCreationProvider/);
});
