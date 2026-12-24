import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { allowedApprovalDecisions, approvalPermissionMetadata, appendPermissionDeniedNotice } from './console-assets/console-tool-permissions.js';
import { agentToolCallView } from './console-assets/console-agent-tool-detail.js';
import { readConsoleCoreJs } from "./test-support/console-asset-helpers.test.js";

const approval = (rawEvent?: unknown, status = 'pending') => ({ status, rawEvent });

test('审批只展示pending允许操作，兼容旧协议及JSON rawEvent', () => {
  assert.deepEqual(allowedApprovalDecisions(approval()), ['approved', 'always', 'rejected']);
  for (const raw of [{ allowedDecisions: ['approved', 'rejected'], permissionMode: 'default' }, JSON.stringify({ allowedDecisions: ['approved', 'rejected'], permissionMode: 'default' })]) {
    assert.deepEqual(allowedApprovalDecisions(approval(raw)), ['approved', 'rejected']);
    assert.equal(approvalPermissionMetadata(approval(raw)).permissionMode, 'default');
  }
  const sanitized = {
    ...approval(undefined),
    permissionMetadata: { allowedDecisions: ['approved', 'rejected'], permissionMode: 'default' },
  };
  assert.deepEqual(allowedApprovalDecisions(sanitized), ['approved', 'rejected']);
  assert.equal(approvalPermissionMetadata(sanitized).permissionMode, 'default');
  assert.deepEqual(allowedApprovalDecisions(approval({ allowedDecisions: [] })), []);
  assert.deepEqual(allowedApprovalDecisions(approval({ allowedDecisions: ['always', 'unknown'] })), ['always']);
  assert.deepEqual(allowedApprovalDecisions(approval(undefined, 'rejected')), []);
  assert.deepEqual(allowedApprovalDecisions(undefined), []);
});

test('工具终态后补发拒绝信息会重绘旧节点', () => {
  const source = readConsoleCoreJs();
  const equality = source.slice(source.indexOf('function sessionMessageViewsEqual('), source.indexOf('async function loadSessionMessageImage('));
  const equal = runInNewContext(`${equality}\nsessionMessageViewsEqual`, {
    sameBySignature: () => true,
    turnFileChangesSignature() {}, agentContentReferenceSignature() {},
    assistantContentBlocksSignature() {}, memoryCitationSignature() {},
    generatedImageViewSignature() {}, scheduleDraftViewSignature() {},
    scheduleRunResultViewSignature() {}, messageContextSignature() {},
  });
  const original = { kind: 'event', text: '失败', details: [] };
  assert.equal(equal(original, { ...original }), true);
  assert.equal(equal(original, { ...original, permissionDenied: { reason: 'not allowed' } }), false);
});

test('实际审批渲染只展示允许按钮，提交前拦截失效或越界决策', async () => {
  const source = readConsoleCoreJs();
  const renderSource = source.slice(source.indexOf('function renderApprovalRequest('), source.indexOf('function renderInputRequest('));
  const resolveSource = source.slice(source.indexOf('async function resolveApproval('), source.indexOf('async function resolveInputRequest('));
  const current = { ...approval(JSON.stringify({ allowedDecisions: ['approved', 'rejected'] })), id: 'a' };
  const state = { sessionApprovals: [current] };
  let requests = 0;
  const sandbox: Record<string, unknown> = {
    allowedApprovalDecisions, approvalPermissionMetadata, state,
    t: (text: string) => text,
    el: (tag: string, cls: string, text: string) => new Node(tag, cls, text),
    infoCard: () => new Node('div'), selectedSession: () => ({ id: 's' }),
    requestJson: async () => { requests++; return { approval: { ...current, status: 'approved' } }; },
    renderSessionWorkbench() {}, showSessionNotice() {},
  };
  sandbox.ctx = sandbox;
  const api = runInNewContext(`${renderSource}\n${resolveSource}\n({renderApprovalRequest, resolveApproval})`, sandbox);
  const texts = (node: Node): string[] => [node.text, ...node.children.flatMap(texts)];
  const nodes = (node: Node): Node[] => [node, ...node.children.flatMap(nodes)];
  const limited = texts(api.renderApprovalRequest(current));
  assert.ok(limited.includes('请选择处理方式'));
  assert.ok(!limited.includes('仅处理本次请求'));
  assert.ok(limited.includes('允许本次'));
  assert.ok(limited.includes('拒绝'));
  assert.ok(!limited.includes('以后允许同类请求'));
  const full = api.renderApprovalRequest({ id: 'old', status: 'pending' });
  assert.ok(texts(full).includes('以后允许同类请求'));
  assert.ok(!texts(full).includes('允许并创建规则'));
  assert.equal(nodes(full).some((node) => node.tag === 'details'), false);
  assert.ok(!texts(api.renderApprovalRequest({ ...current, status: 'rejected' })).includes('允许本次'));
  await api.resolveApproval('a', 'always');
  assert.equal(requests, 0);
  await api.resolveApproval('a', 'approved');
  assert.equal(requests, 1);
  await api.resolveApproval('a', 'rejected');
  assert.equal(requests, 1);
});

class Node {
  children: Node[] = [];
  type = '';
  click?: () => void;
  constructor(public tag: string, public className = '', public text = '') {}
  append(...nodes: Node[]) { this.children.push(...nodes); }
  addEventListener(_event: string, handler: () => void) { this.click = handler; }
}

test('工具view传递明确拒绝元数据，详情按钮只发起设置说明', () => {
  const permissionDenied = { mode: 'plan', reason: '<script>不允许写入</script>', source: 'sdk' };
  const view = agentToolCallView({ status: 'failed', permissionDenied, detail: { type: 'write' } }, {});
  assert.deepEqual(view.permissionDenied, permissionDenied);
  assert.equal(agentToolCallView({ status: 'failed', error: '网络失败' }, {}).permissionDenied, undefined);
  const root = new Node('div');
  let opened = 0;
  const options = { el: (tag: string, cls: string, text: string) => new Node(tag, cls, text), t: (text: string) => text, onManage: () => { opened++; } };
  appendPermissionDeniedNotice(root, view.permissionDenied, options);
  assert.deepEqual(root.children[0].children.map((node) => node.text), ['未获授权', '权限模式：plan', permissionDenied.reason, '处理权限']);
  assert.equal(opened, 0);
  root.children[0].children[3].click?.();
  assert.equal(opened, 1);
  const ordinary = new Node('div');
  appendPermissionDeniedNotice(ordinary, undefined, options);
  assert.equal(ordinary.children.length, 0);
});
