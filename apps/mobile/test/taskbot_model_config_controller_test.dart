import 'dart:async';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/taskbots/state/taskbot_model_config_controller.dart';
import 'package:remote_vibecoding_mobile/models/taskbot.dart';
import 'package:remote_vibecoding_mobile/models/runtime_model_catalog.dart';
import 'package:remote_vibecoding_mobile/models/session_provider_model_selection.dart';

void main() {
  testWidgets('慢保存串行合并最新意图，成功和反馈时间都满足才关闭', (tester) async {
    final catalog = RuntimeModelCatalogModel.fromJson({
      'providers': [
        {
          'provider': 'codex',
          'providerConfigId': 'p',
          'models': [
            for (final id in ['a', 'b', 'c']) {'id': id, 'label': id},
          ],
        },
      ],
    });
    final provider = catalog.providers.single;
    TaskBotModel model(String? id) => TaskBotModel.fromJson({
      'id': 'bot',
      'provider': 'codex',
      'providerConfigId': 'p',
      'model': id,
    });
    var current = model(null);
    var open = true;
    final writes = <String?>[];
    final warm = Completer<RuntimeModelCatalogModel>();
    final gate = Completer<void>();
    final c = TaskBotModelConfigController(
      bot: () => current,
      peek: () => catalog,
      load: ({forceRefresh = false}) async =>
          forceRefresh ? catalog : warm.future,
      save:
          ({
            required provider,
            providerConfigId,
            model,
            reasoningEffort,
          }) async {
            writes.add(model);
            await gate.future;
            return TaskBotModel.fromJson({
              'id': 'bot',
              'provider': provider,
              'providerConfigId': providerConfigId,
              'model': model,
            });
          },
      onSaved: (b) => current = b,
      sending: () => false,
      menuOpen: () => open,
      openMenu: () => open = true,
      closeMenu: () => open = false,
      errorToast: fail,
    );
    addTearDown(c.dispose);
    final warming = c.warmProviderModelCatalog();
    await c.refreshModelCatalog();
    warm.complete(RuntimeModelCatalogModel.fromJson({'providers': []}));
    await warming;
    expect(c.modelCatalog, same(catalog));
    for (final option in provider.models) {
      c.handleModelSelection(
        SessionProviderModelSelection(provider: provider, model: option),
        closeAfterSelection: true,
      );
    }
    await tester.pump(const Duration(milliseconds: 150));
    expect(writes, ['a']);
    expect(open, isTrue);
    gate.complete();
    await tester.pump();
    expect(writes, ['a', 'c']);
    expect(current.model, 'c');
    expect(open, isFalse);
    expect(c.savingModel, isFalse);
  });
}
