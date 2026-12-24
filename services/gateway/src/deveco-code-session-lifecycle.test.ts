import assert from "node:assert/strict";
import test from "node:test";
import { ApprovalStore } from "./approval-store.js";
import type { ApprovalDecision, ApprovalRequest } from "./approval.js";
import { AcpSessionLifecycle } from "./acp/acp-session-lifecycle.js";
import {
  assertDevecoCodeTurnConfig,
  DEVECO_CODE_ACP_PROFILE,
} from "./acp/profiles/deveco-code-profile.js";
import type { DevecoCodeRuntimeClient, DevecoCodeRuntimeEvent } from "./deveco-code-runtime-client.js";
import type { RemoteSession } from "./session.js";
import { SessionStore } from "./session-store.js";

function createFakeRuntime() {
  const listeners = new Set<(event: DevecoCodeRuntimeEvent) => void>();
  const resolvedCalls: Array<{ requestId: string; decision: ApprovalDecision; useAlways: boolean }> = [];
  let supportsNativeAlways = false;
  let supportsNativeAllow = true;

  const runtime = {
    onEvent(listener: (event: DevecoCodeRuntimeEvent) => void) {
      listeners.add(listener);
    },
    resolvePermission(
      _sessionId: string,
      _turnId: string | undefined,
      requestId: string,
      decision: ApprovalDecision,
      useAlways = false,
    ): boolean {
      if (decision === "approved" && (useAlways ? !supportsNativeAlways : !supportsNativeAllow)) {
        return false;
      }
      resolvedCalls.push({ requestId, decision, useAlways });
      return true;
    },
  } as unknown as DevecoCodeRuntimeClient;

  return {
    runtime,
    resolvedCalls,
    setCapabilities(allow: boolean, always: boolean) {
      supportsNativeAllow = allow;
      supportsNativeAlways = always;
    },
    emit(event: DevecoCodeRuntimeEvent) {
      for (const listener of listeners) listener(event);
    },
  };
}

function seedSession(sessions: SessionStore, workspacePath: string): RemoteSession {
  return sessions.saveSession({
    id: "sess-deveco-1",
    title: "DevEco Code 审批测试",
    provider: "deveco-code",
    providerConfigId: "prov-deveco",
    providerSessionId: "native-1",
    workspacePath,
    prompt: "test",
    status: "running",
    activeTurnId: "turn-1",
    createdAt: "2026-11-26T00:00:00.000Z",
    lastUpdatedAt: "2026-11-26T00:00:00.000Z",
  });
}

test("DevEco Code 仅返回 allow_once 时也开放以后允许，并由 Gateway 工作区规则自动同意后续同类请求", () => {
  const fake = createFakeRuntime();
  fake.setCapabilities(true, false);
  const sessions = new SessionStore([]);
  const approvals = new ApprovalStore();
  const workspacePath = "d:/learn/remote_vibecoding_app";
  const session = seedSession(sessions, workspacePath);

  const emittedApprovals: ApprovalRequest[] = [];
  const emittedResolved: Array<{ approval: ApprovalRequest; decision: ApprovalDecision }> = [];
  const lifecycle = new AcpSessionLifecycle(DEVECO_CODE_ACP_PROFILE, 
    fake.runtime,
    sessions,
    approvals,
    {
      started() {},
      status() {},
      finished() {},
      input() {},
      output() {},
      plan() {},
      approval(_sessionId, approval) { emittedApprovals.push(approval); },
      resolved(_sessionId, approval, decision) { emittedResolved.push({ approval, decision }); },
    },
    [workspacePath],
  );

  // 1. 首次同类请求（仅 allow_once，无 allow_always）：应给出 3 个按钮。
  fake.emit({
    type: "approval",
    sessionId: session.id,
    turnId: "turn-1",
    providerSessionId: "native-1",
    requestId: "req-1",
    summary: "Read README.md",
    toolKind: "read",
    canApprove: true,
    canAlwaysApprove: false,
  });

  assert.equal(emittedApprovals.length, 1);
  assert.deepEqual(
    emittedApprovals[0]!.permissionMetadata?.allowedDecisions,
    ["approved", "always", "rejected"],
  );

  // 2. 用户点击“以后允许同类请求”：应回退 allow_once 放行本次，并在 Gateway 持久化工作区规则。
  const latestSession = sessions.getSessionById(session.id)!;
  const resolved = lifecycle.resolveApproval(latestSession, emittedApprovals[0]!, "always");
  assert.equal(resolved?.status, "approved");
  assert.equal(resolved?.decisionNote, "always-approved-for-workspace");
  assert.deepEqual(fake.resolvedCalls, [
    { requestId: "req-1", decision: "approved", useAlways: false },
  ]);
  assert.equal(approvals.listRules().length, 1);
  assert.equal(approvals.listRules()[0]!.requestMethod, "deveco-code/request_permission:read");

  // 3. 再次收到同工作区同工具类别请求：Gateway 直接自动放行，不再弹窗。
  fake.emit({
    type: "approval",
    sessionId: session.id,
    turnId: "turn-1",
    providerSessionId: "native-1",
    requestId: "req-2",
    summary: "Read package.json",
    toolKind: "read",
    canApprove: true,
    canAlwaysApprove: false,
  });

  assert.equal(emittedApprovals.length, 1, "命中工作区规则后不应再次向用户弹授权卡片");
  assert.deepEqual(fake.resolvedCalls.at(-1), {
    requestId: "req-2",
    decision: "approved",
    useAlways: false,
  });
  assert.equal(emittedResolved.at(-1)?.approval.decisionNote, "auto-approved-for-workspace");

  // 4. 不同工具类别（execute）不受 read 规则影响，仍需人工确认。
  fake.emit({
    type: "approval",
    sessionId: session.id,
    turnId: "turn-1",
    providerSessionId: "native-1",
    requestId: "req-3",
    summary: "Run npm test",
    toolKind: "execute",
    command: "npm test",
    canApprove: true,
    canAlwaysApprove: false,
  });

  assert.equal(emittedApprovals.length, 2);
  assert.equal(emittedApprovals[1]!.requestMethod, "deveco-code/request_permission:execute");
});

test("DevEco Code 拒绝类安全请求不开放 always，且原生支持 allow_always 时优先透传", () => {
  const fake = createFakeRuntime();
  const sessions = new SessionStore([]);
  const approvals = new ApprovalStore();
  const workspacePath = "d:/learn/remote_vibecoding_app";
  const session = seedSession(sessions, workspacePath);

  const emittedApprovals: ApprovalRequest[] = [];
  const lifecycle = new AcpSessionLifecycle(DEVECO_CODE_ACP_PROFILE, 
    fake.runtime,
    sessions,
    approvals,
    {
      started() {},
      status() {},
      finished() {},
      input() {},
      output() {},
      plan() {},
      approval(_sessionId, approval) { emittedApprovals.push(approval); },
      resolved() {},
    },
    [workspacePath],
  );

  // 不可批准的请求只能拒绝，不能开放 always。
  fake.setCapabilities(false, false);
  fake.emit({
    type: "approval",
    sessionId: session.id,
    turnId: "turn-1",
    providerSessionId: "native-1",
    requestId: "req-unsafe",
    summary: "Dangerous action",
    toolKind: "execute",
    canApprove: false,
    canAlwaysApprove: false,
  });
  assert.deepEqual(emittedApprovals[0]!.permissionMetadata?.allowedDecisions, ["rejected"]);

  // 原生提供 allow_always 时优先使用 useAlways=true。
  fake.setCapabilities(true, true);
  fake.emit({
    type: "approval",
    sessionId: session.id,
    turnId: "turn-1",
    providerSessionId: "native-1",
    requestId: "req-native-always",
    summary: "Edit foo.ts",
    toolKind: "edit",
    canApprove: true,
    canAlwaysApprove: true,
  });
  const resolved = lifecycle.resolveApproval(sessions.getSessionById(session.id)!, emittedApprovals[1]!, "always");
  assert.equal(resolved?.status, "approved");
  assert.deepEqual(fake.resolvedCalls, [
    { requestId: "req-native-always", decision: "approved", useAlways: true },
  ]);
});

test("DevEco Code 重启恢复时过期未决审批并把运行中会话收敛为失败", () => {
  const fake = createFakeRuntime();
  const sessions = new SessionStore([]);
  const approvals = new ApprovalStore();
  const workspacePath = "d:/learn/remote_vibecoding_app";
  const session = seedSession(sessions, workspacePath);
  approvals.createApproval({
    sessionId: session.id,
    turnId: "turn-1",
    threadId: "native-1",
    backendRequestId: "req-pending",
    itemId: "req-pending",
    requestMethod: "deveco-code/request_permission:read",
    summary: "Read pending.txt",
    cwd: workspacePath,
    reason: "DevEco Code 请求执行此操作",
    source: "event",
    permissionMetadata: { allowedDecisions: ["approved", "rejected"] },
  });

  const emittedResolved: Array<{ approval: ApprovalRequest; decision: ApprovalDecision }> = [];
  const finishedSessions: RemoteSession[] = [];
  const lifecycle = new AcpSessionLifecycle(DEVECO_CODE_ACP_PROFILE, 
    fake.runtime,
    sessions,
    approvals,
    {
      started() {},
      status() {},
      finished(finished) { finishedSessions.push(finished); },
      input() {},
      output() {},
      plan() {},
      approval() {},
      resolved(_sessionId, approval, decision) { emittedResolved.push({ approval, decision }); },
    },
    [workspacePath],
  );

  lifecycle.restore(session);
  assert.equal(emittedResolved.at(-1)?.approval.status, "rejected");
  assert.equal(emittedResolved.at(-1)?.decision, "rejected");
  const restored = sessions.getSessionById(session.id)!;
  assert.equal(restored.status, "failed");
  assert.equal(finishedSessions.length, 1);
  assert.equal(restored.resumeStatus, "resumable");
});

test("assertDevecoCodeTurnConfig 显式拒绝 Skill 与速度档，权限模式由网关代答放行", () => {
  assertDevecoCodeTurnConfig({});
  assertDevecoCodeTurnConfig({ runtimeConfig: { model: "model-a" } });
  assertDevecoCodeTurnConfig({ runtimeConfig: { permissionMode: "full" } });
  assert.throws(() => assertDevecoCodeTurnConfig({ skillName: "review" }), /不支持/);
  assert.throws(() => assertDevecoCodeTurnConfig({ runtimeConfig: { serviceTier: "priority" } }), /不支持/);
});

test("ACP continue 在 onReady 前失败仍通知唯一终态并保留上轮标识", async () => {
  const { runtime } = createFakeRuntime();
  runtime.startTurn = async () => { throw new Error("start failed"); };
  const sessions = new SessionStore([]);
  const session = sessions.saveSession({...seedSession(sessions,process.cwd()),status:"starting",
    activeTurnId:undefined,lastCompletedTurnId:"old"});
  const finished: RemoteSession[] = [];
  const lifecycle = new AcpSessionLifecycle(DEVECO_CODE_ACP_PROFILE,runtime,sessions,new ApprovalStore(),{
    started(){},status(){},finished(s){finished.push(s);},input(){},output(){},plan(){},approval(){},resolved(){},
  },[process.cwd()]);
  await assert.rejects(lifecycle.continue(session,{sessionId:session.id,prompt:"next"},()=>{}),/start failed/);
  assert.equal(finished.length,1);
  assert.equal(finished[0].status,"failed");
  assert.equal(finished[0].lastCompletedTurnId,"old");
  assert.ok(finished[0].finishedAt);
});
