import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'session_screen_sources.dart';

void main() {
  test('SessionsScreen 新建会话通过专用单飞闸门提交', () {
    final source = File(
      'lib/features/sessions/state/session_creation_controller.dart',
    ).readAsStringSync();
    expect(
      source,
      contains('final _sessionCreationGate = SingleFlightGate();'),
    );
    expect(
      source,
      contains(
        'await _sessionCreationGate.run(() => _createSessionOnce(prompt, onCreated))',
      ),
    );
    expect(sessionsSourceCode(), contains('await draft.createSession(prompt,'));
  });
  test('切换 Provider 与草稿时隔离目录和旧弹层，仅成功后清理临时配置', () {
    final settings = File(
      'lib/features/sessions/state/session_creation_settings.dart',
    ).readAsStringSync();
    final controller = File(
      'lib/features/sessions/state/session_creation_controller.dart',
    ).readAsStringSync();
    final composer = File(
      'lib/features/sessions/ui/session_inline_composer.dart',
    ).readAsStringSync();
    final select = settings
        .split('void selectSessionProvider(')
        .last
        .split('void setSessionProviderSelectionReady(')
        .first;
    expect(
      select,
      contains('if (providerChanged) selectedProviderModels = const [];'),
    );
    expect(select, contains('newSessionRuntimeConfig.forNewSession()'));
    expect(select, contains('newSessionRuntimeGeneration += 1'));
    expect(
      composer,
      contains('creation.setRuntime(config, runtimeGeneration)'),
    );
    expect(controller, contains('generation != newSessionRuntimeGeneration'));
    expect(settings, contains('provider == selectedProvider'));
    expect(settings, contains('selectedProviderConfigId?.trim()'));
    final submit = controller.split('await api.createSession(').last;
    expect(
      submit.split('} catch (e)').first,
      contains('newSessionRuntimeConfig.forNewSession()'),
    );
    expect(
      submit.split('} catch (e)').last,
      isNot(contains('forNewSession()')),
    );
    for (final method in ['openDraft', 'restart']) {
      expect(
        controller
            .split('void $method(')
            .last
            .split('  void ')
            .first
            .split('Future<void> createSession')
            .first,
        contains('newSessionRuntimeConfig.forNewSession()'),
      );
    }
  });
}
