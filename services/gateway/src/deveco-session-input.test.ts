import assert from "node:assert/strict";
import test from "node:test";
import { ApprovalStore } from "./approval-store.js";
import { AcpSessionLifecycle } from "./acp/acp-session-lifecycle.js";
import { DEVECO_CODE_ACP_PROFILE } from "./acp/profiles/deveco-code-profile.js";
import type { AcpRuntimeClient, AcpRuntimeEvent } from "./acp/acp-runtime-client.js";
import type { RemoteSession } from "./session.js";
import { SessionStore } from "./session-store.js";

function createFakeRuntime() {
  const listeners = new Set<(event: AcpRuntimeEvent) => void>();
  const elicitationResolutions: Array<{ requestId: string; cancelled: boolean }> = [];
  const runtime = {
    onEvent(listener: (event: AcpRuntimeEvent) => void) {
      listeners.add(listener);
    },
    resolveElicitation(_sessionId: string, _turnId: string | undefined, requestId: string,
      _answers: Record<string, string[]>, _skippedQuestionIds: string[], cancelled: boolean) {
      elicitationResolutions.push({ requestId, cancelled });
      return true;
    },
  } as unknown as AcpRuntimeClient;
  return {
    runtime,
    elicitationResolutions,
    emit(event: AcpRuntimeEvent) {
      for (const listener of listeners) listener(event);
    },
  };
}

function seedSession(sessions: SessionStore, workspacePath: string): RemoteSession {
  return sessions.saveSession({
    id: "sess-deveco-1",
    title: "DevEco 提问测试",
    provider: "deveco-code",
    providerConfigId: "prov-deveco",
    providerSessionId: "native-1",
    workspacePath,
    prompt: "test",
    status: "running",
    activeTurnId: "turn-1",
    createdAt: "2026-12-12T00:00:00.000Z",
    lastUpdatedAt: "2026-12-12T00:00:00.000Z",
  });
}

test("DevEco elicitation 提问会挂起会话并交给 inputRequested 回调", () => {
  const fake = createFakeRuntime();
  const sessions = new SessionStore([]);
  const approvals = new ApprovalStore();
  const workspacePath = "/tmp/deveco-ws";
  const session = seedSession(sessions, workspacePath);
  const received: Array<{ summary: string; questions: unknown }> = [];
  const lifecycle = new AcpSessionLifecycle(DEVECO_CODE_ACP_PROFILE, fake.runtime, sessions, approvals, {
    started() {}, status() {}, finished() {}, input() {}, output() {}, plan() {},
    approval() {}, resolved() {},
    inputRequested(input) {
      received.push({ summary: input.summary, questions: input.questions });
      return true;
    },
  }, [workspacePath]);

  fake.emit({
    type: "input-requested",
    sessionId: session.id,
    providerSessionId: "native-1",
    turnId: "turn-1",
    requestId: "elicit-1",
    summary: "饮品偏好",
    questions: [{ id: "question_0", header: "", question: "饮品偏好", options: [{ label: "咖啡" }] }],
  } as AcpRuntimeEvent);

  assert.equal(received.length, 1);
  assert.equal(received[0]!.summary, "饮品偏好");
  assert.equal(sessions.getSessionById(session.id)?.status, "waiting-approval");
  assert.deepEqual(fake.elicitationResolutions, []);
});

test("DevEco elicitation 未被前端接收时按取消处理，避免会话卡死", () => {
  const fake = createFakeRuntime();
  const sessions = new SessionStore([]);
  const approvals = new ApprovalStore();
  const workspacePath = "/tmp/deveco-ws";
  const session = seedSession(sessions, workspacePath);
  const lifecycle = new AcpSessionLifecycle(DEVECO_CODE_ACP_PROFILE, fake.runtime, sessions, approvals, {
    started() {}, status() {}, finished() {}, input() {}, output() {}, plan() {},
    approval() {}, resolved() {},
    inputRequested() { return false; },
  }, [workspacePath]);

  fake.emit({
    type: "input-requested",
    sessionId: session.id,
    providerSessionId: "native-1",
    turnId: "turn-1",
    requestId: "elicit-2",
    summary: "饮品偏好",
    questions: [],
  } as AcpRuntimeEvent);

  assert.deepEqual(fake.elicitationResolutions, [{ requestId: "elicit-2", cancelled: true }]);
  assert.notEqual(sessions.getSessionById(session.id)?.status, "waiting-approval");
});
