import 'dart:async';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/sessions/state/session_mutation_controller.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';

class _Api extends Fake implements GatewayApi {
  final calls = <Symbol>[];
  final result = RemoteSessionModel.fromJson({'id': 's'});
  bool fail = false;
  @override
  dynamic noSuchMethod(Invocation invocation) {
    calls.add(invocation.memberName);
    expect(invocation.namedArguments[#sessionId], 's');
    if (invocation.memberName == #updateSessionDisplayName) {
      expect(invocation.namedArguments[#displayName], '新名称');
    }
    if (fail) throw Exception('暂不可用');
    if (invocation.memberName == #deleteSession) return Future<void>.value();
    return Future.value(result);
  }
}

void main() {
  const config = AuthConfig(
    baseUrl: 'http://localhost',
    username: 'user',
    token: '',
  );
  test('各动作调用对应接口，异常解锁，取消分叉不产生结果', () async {
    final api = _Api();
    final c = SessionMutationController(api, config, () => true);
    addTearDown(c.dispose);
    final actions = {
      #hideSession: () => c.hideSession('s'),
      #unhideSession: () => c.unhideSession('s'),
      #pinSession: () => c.pinSession('s'),
      #unpinSession: () => c.unpinSession('s'),
      #updateSessionDisplayName: () => c.renameSession('s', '新名称'),
      #deleteSession: () => c.deleteSession('s'),
    };
    for (final action in actions.entries) {
      api.fail = false;
      final result = await action.value();
      expect(api.calls.last, action.key);
      expect(result!.deleted, action.key == #deleteSession);
      if (!result.deleted) expect(result.session, same(api.result));
      api.fail = true;
      expect((await action.value())!.error, '暂不可用');
      expect(c.busy, isFalse);
    }
    expect(await c.branchFromDrawer(() async => null), isNull);
    expect(
      (await c.branchFromDrawer(() async => api.result))!.session,
      same(api.result),
    );
    expect(
      (await c.branchFromDrawer(() async => throw Exception('失败')))!.error,
      '失败',
    );
  });
  test('分叉和单条变更互斥，切空间或释放后不返回旧结果', () async {
    final api = _Api();
    var active = true;
    final c = SessionMutationController(api, config, () => active);
    final gate = Completer<RemoteSessionModel>();
    final branch = c.branchFromDrawer(() => gate.future);
    expect(c.branchingFromDrawer, isTrue);
    expect(await c.deleteSession('s'), isNull);
    expect(api.calls, isEmpty);
    active = false;
    gate.complete(api.result);
    expect(await branch, isNull);
    active = true;
    final pending = c.pinSession('s');
    expect(c.mutating, isTrue);
    final blocked = c.branchFromDrawer(() async => api.result);
    c.dispose();
    expect(await pending, isNull);
    expect(await blocked, isNull);
    expect(await c.hideSession('s'), isNull);
    expect(api.calls, [#pinSession]);
  });
}
