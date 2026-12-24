import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/provider_quota_summary.dart';
import 'package:remote_vibecoding_mobile/widgets/provider_quota_controller.dart';

void main() {
  testWidgets('五账号先到先显示，单号失败倒计时重试，重叠全量不覆盖，关闭取消', (t) async {
    final requests = <QuotaQuery>[];
    final replies = <Completer<ProviderQuotaSummaryModel>>[];
    final c = ProviderQuotaSummaryController(
      config: const AuthConfig(
        baseUrl: 'http://localhost',
        username: 'test',
        token: 't',
      ),
      loader: (_, {refresh = false, query}) {
        requests.add(query!);
        final response = Completer<ProviderQuotaSummaryModel>();
        replies.add(response);
        return response.future;
      },
    );
    void send(
      int i,
      int rev, {
      bool single = false,
      bool fail = false,
      bool pending = true,
    }) {
      replies[i].complete(
        ProviderQuotaSummaryModel.fromJson({
          'batchId': single ? 'one' : 'all',
          'revision': rev,
          'supportsAccountRefresh': true,
          'pending': pending,
          'items': [
            for (int n in single ? [5] : [1, 2, 3, 4, 5])
              {
                'providerId': 'p',
                'accountId': '$n',
                'kind': 'rate-limits',
                'refreshing': pending && n != 5,
                if (fail) ...{'error': 'failed', 'retryAfterMs': 1000},
                'snapshot': {
                  'windows': ifEmpty(fail || pending && n != 5, single),
                },
              },
          ],
        }),
      );
    }

    await t.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ListenableBuilder(
            listenable: c,
            builder: (context, _) => Column(
              children: [
                for (final item
                    in c.summary?.items ?? <ProviderQuotaSummaryItem>[])
                  Row(
                    children: [
                      Text(
                        item.refreshing
                            ? 'pending'
                            : '${item.windows.first.usedPercent}',
                      ),
                      QuotaAccountButton(c, item),
                    ],
                  ),
              ],
            ),
          ),
        ),
      ),
    );
    unawaited(c.load());
    send(0, 0);
    await t.pump();
    expect(find.text('pending'), findsNWidgets(4));
    expect(find.text('15.0'), findsOneWidget);
    expect(requests[1].after, 0);
    final button = find.byKey(const ValueKey('quota-refresh-p:5'));
    await t.tap(button);
    await t.tap(button);
    expect(requests.length, 3);
    expect(requests.last.target?.accountId, '5');
    send(2, 0, single: true, fail: true, pending: false);
    await t.pump();
    expect(find.text('1s'), findsOneWidget);
    expect(find.text('15.0'), findsOneWidget);
    await t.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 1050)),
    );
    await t.pump(const Duration(seconds: 1));
    await t.tap(button);
    send(3, 0, single: true);
    await t.pump();
    expect(requests.last.batchId, 'one');
    expect(requests.last.target?.accountId, '5');
    send(4, 1, single: true, pending: false);
    await t.pump();
    send(1, 1, pending: false);
    await t.pump();
    expect(find.text('66.0'), findsOneWidget);
    unawaited(c.load());
    bool stopped = false;
    requests.last.abort!.then((_) {
      stopped = true;
    });
    await t.pumpWidget(const SizedBox.shrink());
    c.dispose();
    send(5, 0);
    await t.pump();
    expect(stopped, true);
  });
}

List ifEmpty(bool empty, bool single) => empty
    ? []
    : [
        {'usedPercent': single ? 66 : 15},
      ];
