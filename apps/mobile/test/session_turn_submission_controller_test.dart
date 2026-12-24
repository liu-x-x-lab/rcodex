import 'package:remote_vibecoding_mobile/models/session_attachment.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/di/app_scope.dart';
import 'package:remote_vibecoding_mobile/features/session_detail/state/session_turn_submission_controller.dart';
import 'session_detail_controller_fixture.dart';

void main() {
  late DetailFixture f;
  late SessionTurnSubmissionController c;
  late String prompt;
  late List<String> opened;
  setUp(() {
    f = DetailFixture();
    prompt = '继续';
    opened = [];
    c = SessionTurnSubmissionController(
      f.data,
      f.live,
      f.cache,
      writer: AppDependencies.live().attachmentWriteThrough,
      readPrompt: () => prompt,
      clearPrompt: () => prompt = '',
      followSubmitted: (_) {},
      canSubmit: () => true,
      canInterrupt: () => true,
      forking: () => false,
      openSession: (s) async => opened.add(s.id),
      showError: fail,
    );
    addTearDown(f.dispose);
  });
  test('日常助手已有会话只发文件也会上传并提交，空草稿不发送', () async {
    addTearDown(c.dispose);
    f.data.session = RemoteSessionModel.fromJson({
      ...detailSession().toJson(),
      'sessionType': 'assistant',
    });
    prompt = '';
    await c.submitFollowUp();
    expect(f.api.calls, isEmpty);
    f.data.attachments.addAttachments(const [
      PendingSessionAttachmentModel(name: 'spec.md', path: '/spec.md', size: 3),
    ]);
    f.api.result.complete(f.data.session);
    await c.submitFollowUp();
    expect(f.api.calls.map((i) => i.memberName), [
      #uploadSessionAttachments,
      #continueSession,
    ]);
    final args = f.api.calls.last.namedArguments;
    expect(args[#prompt], isEmpty);
    expect(
      (args[#attachments] as List<SessionAttachmentModel>).single.id,
      'file',
    );
    expect(args[#workspaceFileRefs], isEmpty);
    expect(f.data.attachments.pendingAttachments, isEmpty);
  });
  test('快速连发和中断互斥，回执保留发送后的编辑', () async {
    addTearDown(c.dispose);
    final submit = c.submitFollowUp();
    await c.submitFollowUp();
    expect(await c.interruptCurrentTurn(), isFalse);
    expect(c.submittingPrompt, isTrue);
    expect(f.api.calls.single.memberName, #continueSession);
    expect(f.data.conversationMessages, hasLength(2));
    prompt = '下一条';
    f.api.result.complete(detailSession());
    await submit;
    expect(prompt, '下一条');
    expect(c.submittingPrompt, isFalse);
    expect(f.changes, hasLength(1));
  });
  for (final confirmed in [true, false]) {
    test(confirmed ? '响应丢失后已接收则清草稿，不重复发送' : '无权威接收记录时保留草稿和错误', () async {
      addTearDown(c.dispose);
      f.onSync = () {
        if (confirmed) f.data.pendingPromptMessageId = null;
      };
      final submit = c.submitFollowUp();
      f.api.result.completeError(Exception('网络异常'));
      await submit;
      expect(f.api.calls, hasLength(1));
      expect(f.api.reads, 1);
      expect(f.requests.single.events, isTrue);
      expect(prompt, confirmed ? '' : '继续');
      expect(f.data.errorMessage, confirmed ? isNull : contains('网络异常'));
      expect(c.submittingPrompt, isFalse);
    });
  }
  test('同回合中断保持锁直到轮次变化', () async {
    addTearDown(c.dispose);
    f.data.session = detailSession(turn: 't');
    final pending = c.interruptCurrentTurn();
    expect(await c.interruptCurrentTurn(), isFalse);
    f.api.result.complete(f.data.session);
    expect(await pending, isTrue);
    expect(c.interruptRequested, isTrue);
    expect(await c.interruptCurrentTurn(), isFalse);
    c.syncInterruptRequestState(detailSession(turn: 'next'));
    expect(c.interruptRequested, isFalse);
    expect(f.api.calls, hasLength(1));
  });
  test('中断异常时以对账终态为准', () async {
    addTearDown(c.dispose);
    f.data.session = detailSession(turn: 't');
    final pending = c.interruptCurrentTurn();
    f.api.result.completeError(Exception('超时'));
    expect(await pending, isTrue);
    expect(f.data.errorMessage, isNull);
    expect(c.showInterruptProgress, isFalse);
    expect(f.api.reads, 1);
  });
  test('斜杠新建单飞，只提交命令后的描述', () async {
    addTearDown(c.dispose);
    prompt = '/new 任务';
    final pending = c.submitFollowUp();
    await c.submitFollowUp();
    expect(c.creatingSessionFromSlash, isTrue);
    expect(f.api.calls.single.namedArguments[#prompt], '任务');
    f.api.result.complete(detailSession(id: 'new'));
    await pending;
    expect(opened, ['new']);
    expect(prompt, isEmpty);
  });
  test('释放后斜杠响应不清输入也不跳转', () async {
    prompt = '/new';
    final pending = c.submitFollowUp();
    c.dispose();
    f.api.result.complete(detailSession(id: 'new'));
    await pending;
    expect(prompt, '/new');
    expect(opened, isEmpty);
  });
}
