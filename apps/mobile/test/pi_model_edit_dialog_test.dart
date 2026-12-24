import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/widgets/pi_model_edit_dialog.dart';
import 'package:remote_vibecoding_mobile/models/pi_model_metadata.dart';

void main() {
  testWidgets('Pi 模型详情窄屏校验额度，测试使用草稿且应用后才返回配置', (tester) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    Map<String, dynamic>? applied;
    Map<String, dynamic>? tested;
    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) => Scaffold(
            body: TextButton(
              onPressed: () async {
                applied = await Navigator.push(
                  context,
                  MaterialPageRoute<Map<String, dynamic>>(
                    builder: (_) => PiModelEditDialog(
                      id: 'custom',
                      definition: const {'id': 'custom', 'reasoning': false},
                      onTest: (draft) async {
                        tested = draft;
                        return '连接可用。';
                      },
                    ),
                  ),
                );
              },
              child: const Text('open'),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
    Future<void> fill(String key, String value) async {
      final field = find.byKey(ValueKey('pi-model-$key'));
      await tester.ensureVisible(field);
      await tester.pumpAndSettle();
      await tester.enterText(field, value);
    }

    await fill('name', '自定义模型');
    await fill('contextWindow', '8192');
    await fill('maxTokens', '16384');
    await tester.tap(find.byKey(const ValueKey('pi-model-apply')));
    await tester.pumpAndSettle();
    expect(find.text('最大输出不能超过上下文窗口'), findsOneWidget);
    expect(applied, isNull);
    await fill('maxTokens', '4096');
    await tester.ensureVisible(find.text('测试模型'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('测试模型'));
    await tester.pumpAndSettle();
    expect(tested?['id'], 'custom');
    expect(tested?['maxTokens'], 4096);
    expect(applied, isNull);
    await tester.tap(find.byKey(const ValueKey('pi-model-apply')));
    await tester.pumpAndSettle();
    expect(applied, {
      'id': 'custom',
      'name': '自定义模型',
      'reasoning': false,
      'contextWindow': 8192,
      'maxTokens': 4096,
    });
    expect(tester.takeException(), isNull);
  });

  testWidgets('Pi 自动填充保留查询期间编辑、false/0，重复查询后仍能撤销', (tester) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    Map<String, dynamic>? applied;
    var pending = Completer<PiModelMetadata>();
    var calls = 0;
    await _open(
      tester,
      (context) => PiModelEditDialog(
        id: 'custom',
        definition: const {
          'id': 'custom',
          'reasoning': false,
          'cost': {'input': 0},
        },
        onLookup: () {
          calls++;
          return pending.future;
        },
      ),
      (value) => applied = value,
    );
    final fill = find.byKey(const ValueKey('pi-model-autofill'));
    await tester.tap(fill);
    await tester.tap(fill);
    expect(calls, 1);
    await tester.pump();
    await tester.enterText(
      find.byKey(const ValueKey('pi-model-name')),
      '请求期间修改',
    );
    pending.complete(_metadata());
    await tester.pumpAndSettle();
    expect(_text(tester, 'name'), '请求期间修改');
    expect(_text(tester, 'contextWindow'), '128000');
    final prices = find.text('价格（美元 / 百万 Token）');
    await tester.ensureVisible(prices);
    await tester.pumpAndSettle();
    await tester.tap(prices);
    await tester.pumpAndSettle();
    expect(_text(tester, 'cost.input'), '0');
    expect(_text(tester, 'cost.output'), '0');
    expect(applied, isNull);
    pending = Completer<PiModelMetadata>();
    await tester.ensureVisible(fill);
    await tester.pumpAndSettle();
    await tester.tap(fill);
    pending.complete(_metadata());
    await tester.pumpAndSettle();
    expect(calls, 2);
    await tester.ensureVisible(
      find.byKey(const ValueKey('pi-model-maxTokens')),
    );
    await tester.enterText(
      find.byKey(const ValueKey('pi-model-maxTokens')),
      '4096',
    );
    final undo = find.byKey(const ValueKey('pi-model-autofill-undo'));
    await tester.ensureVisible(undo);
    await tester.pumpAndSettle();
    await tester.tap(undo);
    await tester.pumpAndSettle();
    expect(_text(tester, 'contextWindow'), '');
    expect(_text(tester, 'maxTokens'), '4096');
    await tester.tap(find.byKey(const ValueKey('pi-model-apply')));
    await tester.pumpAndSettle();
    expect(applied, {
      'id': 'custom',
      'name': '请求期间修改',
      'reasoning': false,
      'maxTokens': 4096,
      'cost': {'input': 0},
    });
    expect(tester.takeException(), isNull);
  });

  testWidgets('Pi 重置丢弃迟到资料，失败保持草稿且取消不改父配置', (tester) async {
    final pending = Completer<PiModelMetadata>();
    var fail = false;
    Map<String, dynamic>? applied;
    await _open(
      tester,
      (context) => PiModelEditDialog(
        id: 'custom',
        onLookup: () {
          if (fail) return Future.error(StateError('private failed'));
          return pending.future;
        },
      ),
      (value) => applied = value,
    );
    await tester.tap(find.byKey(const ValueKey('pi-model-autofill')));
    await tester.pump();
    await tester.tap(find.text('重置为自动'));
    await tester.pumpAndSettle();
    pending.complete(_metadata());
    await tester.pumpAndSettle();
    expect(_text(tester, 'contextWindow'), '');
    await tester.enterText(
      find.byKey(const ValueKey('pi-model-name')),
      'Manual',
    );
    fail = true;
    await tester.tap(find.byKey(const ValueKey('pi-model-autofill')));
    await tester.pumpAndSettle();
    expect(_text(tester, 'name'), 'Manual');
    expect(find.text('模型资料暂不可用，请稍后重试或手动填写。'), findsOneWidget);
    await tester.tap(find.text('取消'));
    await tester.pumpAndSettle();
    expect(applied, isNull);
    expect(tester.takeException(), isNull);
  });
}

String _text(WidgetTester tester, String key) => tester
    .widget<TextFormField>(find.byKey(ValueKey('pi-model-$key')))
    .controller!
    .text;

PiModelMetadata _metadata() => PiModelMetadata.fromJson({
  'source': 'models.dev',
  'fetchedAt': '2026-10-28T08:00:00Z',
  'stale': false,
  'recommendation': {
    'metadataMethod': 'provider',
    'matchedProviderName': 'Official',
    'preset': {
      'name': 'Catalog',
      'reasoning': true,
      'input': ['text', 'image'],
      'contextWindow': 128000,
      'maxTokens': 8192,
      'cost': {'input': 1, 'output': 0},
    },
    'price': {
      'status': 'reliable',
      'method': 'provider',
      'providerName': 'Official',
    },
  },
});

Future<void> _open(
  WidgetTester tester,
  WidgetBuilder dialog,
  void Function(Map<String, dynamic>?) onClose,
) async {
  await tester.pumpWidget(
    MaterialApp(
      home: Builder(
        builder: (context) => Scaffold(
          body: TextButton(
            onPressed: () async => onClose(
              await Navigator.push(
                context,
                MaterialPageRoute<Map<String, dynamic>>(builder: dialog),
              ),
            ),
            child: const Text('open'),
          ),
        ),
      ),
    ),
  );
  await tester.tap(find.text('open'));
  await tester.pumpAndSettle();
}
