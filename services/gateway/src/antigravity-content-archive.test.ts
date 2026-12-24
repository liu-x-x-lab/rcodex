import assert from "node:assert/strict";
import test from "node:test";
import { AcpContentArchive } from "./acp/acp-content-archive.js";
import { AcpOutputProjector } from "./acp/acp-output-projector.js";
import type { AcpOutputEvent } from "./acp/acp-profile.js";
import { ANTIGRAVITY_ACP_PROFILE } from "./acp/profiles/antigravity-profile.js";
import { sessionMessageViews } from "./console-assets/console-utils.js";

test("同一长字段仅归档一次，清理轮次后不复用旧缓存", () => {
  let writes = 0;
  const archive = new AcpContentArchive({ capture() {
    writes++; return { contentRefs: { text: { contentRef: `ref-${writes}`, bytes: 5000 } } };
  } } as any);
  const saved: AcpOutputEvent[] = [];
  const output = new AcpOutputProjector(ANTIGRAVITY_ACP_PROFILE, "turn", (event) => saved.push(archive.project("s", "turn", event)));
  output.update({ sessionUpdate: "tool_call", toolCallId: "tool", title: "读取", rawOutput: "x".repeat(5000) });
  output.update({ sessionUpdate: "tool_call_update", toolCallId: "tool", status: "completed" });
  assert.equal(writes, 1);
  assert.ok(saved.every((event) => !event.fullFields && !event.fullText));
  archive.clear("s");
  output.update({ sessionUpdate: "tool_call_update", toolCallId: "tool", status: "completed" });
  assert.equal(writes, 2);
});

test("归档失败仍显示截断提示，不返回虚假的全文链接", () => {
  const archive = new AcpContentArchive({ capture() { throw new Error("disk full"); } } as any);
  const events: any[] = [];
  const output = new AcpOutputProjector(ANTIGRAVITY_ACP_PROFILE, "turn", (event) => events.push({ type: "session-output", sessionId: "s", timestamp: "now",
    payload: archive.project("s", "turn", event) }));
  output.update({ sessionUpdate: "tool_call", toolCallId: "tool", title: "读取", status: "completed", rawOutput: "x".repeat(5000) });
  const view = sessionMessageViews(events)[0];
  assert.ok(view.details.some((detail: any) => detail.body.includes("完整内容未保留")));
  assert.ok(view.details.every((detail: any) => !detail.agentContent));
});
