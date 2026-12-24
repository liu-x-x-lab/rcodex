import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/provider_capabilities.dart';

void main() {
  test('完整解析服务端能力并过滤未知和重复列表项', () {
    final capabilities = ProviderCapabilitiesModel.resolve(
      providerType: 'deepseek-harness',
      sessionProvider: 'deepseek-harness',
      json: {
        'sessionTypes': ['development', 'assistant', 'development', 'unknown'],
        'actions': {
          'continue': true,
          'interrupt': true,
          'steer': false,
          'fork': false,
          'rebuild': true,
          'updateRuntimeConfig': true,
        },
        'runtimeConfig': {
          'model': true,
          'reasoningEffort': false,
          'serviceTier': false,
          'permissionModes': ['ask', 'full', 'auto', 'ask', 'unknown'],
        },
        'features': {
          'memory': false,
          'agentPresets': true,
          'contextUsage': true,
          'accountUsage': false,
          'extensions': true,
          'extensionAccess': 'context-required',
          'externalSessionImport': false,
          'diagnostics': true,
        },
      },
    );

    expect(capabilities.sessionTypes, ['development', 'assistant']);
    expect(capabilities.actions.canContinue, isTrue);
    expect(capabilities.actions.canSteer, isFalse);
    expect(capabilities.runtimeConfig.permissionModes, ['ask', 'full', 'auto']);
    expect(capabilities.features.agentPresets, isTrue);
    expect(capabilities.features.contextUsage, isTrue);
    expect(
      capabilities.features.extensionAccess,
      ProviderExtensionAccess.contextRequired,
    );
    expect(capabilities.features.externalSessionImport, isFalse);
  });

  test('服务端返回能力对象时异常字段按关闭处理而非放大权限', () {
    final capabilities = ProviderCapabilitiesModel.resolve(
      providerType: 'codex',
      sessionProvider: 'codex',
      json: {
        'sessionTypes': 'development',
        'actions': {'continue': 'true'},
        'runtimeConfig': {'model': 1, 'permissionModes': 'ask'},
        'features': {'memory': 'yes'},
      },
    );

    expect(capabilities.sessionTypes, isEmpty);
    expect(capabilities.actions.canContinue, isFalse);
    expect(capabilities.actions.canInterrupt, isFalse);
    expect(capabilities.runtimeConfig.model, isFalse);
    expect(capabilities.runtimeConfig.permissionModes, isEmpty);
    expect(capabilities.features.memory, isFalse);
    expect(
      capabilities.features.extensionAccess,
      ProviderExtensionAccess.unavailable,
    );
    expect(capabilities.features.externalSessionImport, isFalse);
  });

  test('缺少服务端能力时按已知 Provider 使用保守回退', () {
    final codex = ProviderCapabilitiesModel.resolve(
      providerType: 'openai-compatible',
      sessionProvider: 'codex',
    );
    final claude = ProviderCapabilitiesModel.resolve(
      providerType: 'claude-code',
      sessionProvider: 'claude-code',
    );
    final pi = ProviderCapabilitiesModel.resolve(
      providerType: 'pi-agent',
      sessionProvider: 'pi-agent',
    );
    final deepSeek = ProviderCapabilitiesModel.resolve(
      providerType: 'deepseek-harness',
      sessionProvider: 'deepseek-harness',
    );
    final antigravity = ProviderCapabilitiesModel.resolve(
      providerType: 'antigravity',
      sessionProvider: 'antigravity',
    );
    final devecoCode = ProviderCapabilitiesModel.resolve(
      providerType: 'deveco-code',
      sessionProvider: 'deveco-code',
    );
    final unknown = ProviderCapabilitiesModel.resolve(
      providerType: 'future-provider',
      sessionProvider: 'future-provider',
    );

    expect(codex.runtimeConfig.permissionModes, ['ask', 'auto', 'full']);
    expect(codex.actions.canFork, isTrue);
    expect(codex.features.extensionAccess, ProviderExtensionAccess.manage);
    expect(codex.features.externalSessionImport, isTrue);
    expect(claude.runtimeConfig.permissionModes, isEmpty);
    expect(claude.actions.canContinue, isTrue);
    expect(claude.features.extensionAccess, ProviderExtensionAccess.isolated);
    expect(pi.actions.canContinue, isTrue);
    expect(pi.actions.canSteer, isTrue);
    expect(pi.actions.canUpdateRuntimeConfig, isTrue);
    expect(pi.runtimeConfig.reasoningEffort, isTrue);
    expect(pi.actions.canInterrupt, isTrue);
    expect(pi.actions.canRebuild, isTrue);
    expect(pi.features.extensionAccess, ProviderExtensionAccess.read);
    expect(deepSeek.runtimeConfig.permissionModes, ['ask', 'full']);
    expect(deepSeek.features.agentPresets, isTrue);
    expect(
      deepSeek.features.extensionAccess,
      ProviderExtensionAccess.contextRequired,
    );
    expect(deepSeek.features.externalSessionImport, isFalse);
    expect(antigravity.runtimeConfig.model, isTrue);
    expect(antigravity.runtimeConfig.reasoningEffort, isTrue);
    expect(antigravity.runtimeConfig.permissionModes, ['ask', 'auto', 'full']);
    expect(antigravity.actions.canSteer, isTrue);
    expect(antigravity.actions.canUpdateRuntimeConfig, isTrue);
    expect(antigravity.sessionTypes, ['development', 'assistant']);
    expect(claude.sessionTypes, ['development', 'assistant']);
    expect(pi.sessionTypes, ['development', 'assistant']);
    expect(deepSeek.sessionTypes, ['development', 'assistant']);
    expect(devecoCode.sessionTypes, ['development', 'assistant']);
    expect(unknown.sessionTypes, ['development']);
    expect(devecoCode.runtimeConfig.model, isTrue);
    expect(devecoCode.runtimeConfig.reasoningEffort, isTrue);
    expect(devecoCode.runtimeConfig.permissionModes, ['ask', 'auto', 'full']);
    expect(devecoCode.actions.canContinue, isTrue);
    expect(devecoCode.actions.canInterrupt, isTrue);
    expect(devecoCode.actions.canSteer, isTrue);
    expect(devecoCode.actions.canUpdateRuntimeConfig, isTrue);
    expect(devecoCode.features.contextUsage, isTrue);
    expect(unknown.actions.canRebuild, isFalse);
    expect(unknown.runtimeConfig.model, isFalse);
    expect(
      unknown.features.extensionAccess,
      ProviderExtensionAccess.unavailable,
    );
  });

  test('能力列表均不可变', () {
    final capabilities = ProviderCapabilitiesModel.resolve(
      providerType: 'codex',
      sessionProvider: 'codex',
    );

    expect(
      () => capabilities.sessionTypes.add('assistant'),
      throwsUnsupportedError,
    );
    expect(
      () => capabilities.runtimeConfig.permissionModes.add('full'),
      throwsUnsupportedError,
    );
  });
}
