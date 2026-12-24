import 'dart:async';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/botgroups/state/botgroup_conversation.dart';
import 'package:remote_vibecoding_mobile/features/botgroups/state/botgroup_ask_action_controller.dart';
import 'package:remote_vibecoding_mobile/models/botgroup.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';

void main() {
  test('同一拍板回复与忽略互斥，审批与中断防重，切群不回写', () async {
    var active = true;
    final chat = BotGroupConversation(
      BotGroupModel.fromJson({'id': 'g'}),
      () => active,
    );
    final reply = Completer<BotGroupSendResult>();
    final dismiss = Completer<BotGroupDismissAskResult>();
    final done = Completer<void>();
    var approvals = 0;
    var stops = 0;
    var saves = 0;
    var syncs = 0;
    final c = BotGroupAskActionController(
      chat: chat,
      api: const GatewayApi(),
      config: AuthConfig(
        baseUrl: 'http://localhost',
        username: 'test',
        token: 'test',
      ),
      reply: (_, _, _) => reply.future,
      dismiss: (_) => dismiss.future,
      interrupt: (_) {
        stops++;
        return done.future;
      },
      approve: (_, _, _) {
        approvals++;
        return done.future;
      },
      validApproval: (_, key) => key == 'id',
      validInput: (_) => false,
      stopHaptic: () {},
      notice: (_) {},
      errorToast: fail,
      sync: () async {
        syncs++;
      },
      scroll: () {},
      saveCache: () {
        saves++;
      },
    );
    addTearDown(c.dispose);
    final first = c.sendAskReply('yes', askSeq: 1);
    expect(await c.dismissAsk(1), isFalse);
    expect(await c.sendAskReply('yes', askSeq: 1), isFalse);
    final ignore = c.dismissAsk(2);
    expect(await c.sendAskReply('no', askSeq: 2), isFalse);
    expect(await c.dismissAsk(2), isFalse);
    dismiss.complete(const BotGroupDismissAskResult());
    expect(await ignore, isTrue);
    expect(saves, 1);
    final approve = c.resolveLiveApproval('s', 'id', 'approved');
    await expectLater(
      c.resolveLiveApproval('s', 'id', 'approved'),
      throwsException,
    );
    final stop = c.interruptCollaboration();
    await c.interruptCollaboration();
    expect(stops, 1);
    expect(approvals, 1);
    done.complete();
    await Future.wait([approve, stop]);
    expect(syncs, 2);
    active = false;
    reply.complete(
      BotGroupSendResult.fromJson({
        'userMessage': {'seq': 8},
      }),
    );
    expect(await first, isFalse);
    expect(chat.latestSeq, 0);
    expect(saves, 1);
  });
}
