import 'dart:async';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/taskbots/state/taskbot_action_controller.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';

void main() {
  test('重复清空仅确认一次，切换对象后旧确认不得刷新新对象', () async {
    var count = 0;
    var refresh = 0;
    final errors = <String>[];
    final gate = Completer<bool>();
    final c = TaskBotActionController(
      api: const GatewayApi(),
      config: AuthConfig(
        baseUrl: 'http://localhost',
        username: 'user',
        token: 'test',
      ),
      botId: 'bot',
      view: () => null,
      haptic: () {},
      stopHaptic: () {},
      noticeToast: fail,
      errorToast: errors.add,
      extracted: (_) {},
      confirmClear: (_) {
        count++;
        return gate.future;
      },
      reload:
          ({
            silent = false,
            scrollToBottom = false,
            resetHistory = false,
          }) async {
            refresh++;
          },
    );
    await c.reviseTask('t', '');
    expect(errors, ['请先填写修改意见']);
    final first = c.clearChat();
    await c.clearChat();
    expect(count, 1);
    c.dispose();
    gate.complete(true);
    await first;
    expect(refresh, 0);
  });
}
