part of '../../../screens/agent_provider_edit_screen.dart';

extension _ProviderSections on _AgentProviderEditScreenState {
  List<Widget> _typeFields() {
    final common = <Widget>[
      if (_c.baseUrlController != null)
        _field(
          key: 'agent-provider-base-url-field',
          controller: _c.baseUrlController!,
          label: 'Base URL',
          keyboardType: TextInputType.url,
          helperText: _c.type == AgentProviderType.piAgent
              ? AppText.current('填写模型 API 地址，留空使用提供方默认地址。')
              : null,
        ),
    ];
    switch (_c.type) {
      case AgentProviderType.codex:
        return [
          if (_provider != null)
            OfficialCodexAccountPanel(
              key: ValueKey((widget.config, _provider!.id, _provider!.enabled)),
              config: widget.config,
              providerId: _provider!.id,
              repository: widget.repository,
              providerEnabled: _provider!.enabled,
              pendingEnableSave: _c.enabled != _provider!.enabled,
            ),
        ];
      case AgentProviderType.openAiCompatible:
        return [
          ...common,
          _field(
            key: 'agent-provider-provider-name-field',
            controller: _c.providerNameController!,
            label: AppText.current('模型服务标识'),
          ),
        ];
      case AgentProviderType.claudeCode:
      case AgentProviderType.deepSeekHarness:
      case AgentProviderType.devecoCode:
        return common;
      case AgentProviderType.antigravity:
        return [
          ...common,
          if (_provider != null)
            SettingsFormBlock(
              child: AntigravityAccountPanel(
                controller: _account,
                hideError:
                    _mergedError != null &&
                    (_sameError || _network(_account?.errorMessage)),
                key: ValueKey((
                  widget.config,
                  _provider!.id,
                  _provider!.enabled,
                )),
                config: widget.config,
                providerId: _provider!.id,
                repository: widget.repository,
                providerEnabled: _provider!.enabled,
                pendingEnableSave: _c.enabled != _provider!.enabled,
              ),
            ),
        ];
      case AgentProviderType.piAgent:
        return [
          ...common,
          _field(
            key: 'agent-provider-model-provider-field',
            controller: _c.modelProviderController!,
            label: AppText.current('模型厂商'),
          ),
          _dropdown(
            key: 'agent-provider-model-api-field',
            label: AppText.current('API 协议'),
            value: _c.modelApi,
            values: piModelApis,
            labels: const {'auto': '自动'},
            onChanged: (value) => _c.change(() => _c.modelApi = value),
          ),
          Padding(
            padding: const EdgeInsets.all(12),
            child: Text(
              AppText.current(
                '自定义 OpenAI 地址默认使用 Chat Completions；也可明确选择 Responses。',
              ),
            ),
          ),
        ];
    }
  }

  List<Widget> _advancedFields() {
    switch (_c.type) {
      case AgentProviderType.codex:
      case AgentProviderType.openAiCompatible:
      case AgentProviderType.antigravity:
      case AgentProviderType.devecoCode:
        return const [];
      case AgentProviderType.claudeCode:
        return [
          _field(
            key: 'agent-provider-command-field',
            controller: _c.commandController!,
            label: AppText.current('命令'),
          ),
          _field(
            key: 'agent-provider-home-path-field',
            controller: _c.homePathController!,
            label: AppText.current('运行目录'),
          ),
          _dropdown(
            key: 'agent-provider-permission-mode-field',
            label: AppText.current('权限模式'),
            value: _c.permissionMode,
            values: const [
              'default',
              'acceptEdits',
              'bypassPermissions',
              'plan',
              'dontAsk',
              'auto',
            ],
            onChanged: (value) => _c.change(() => _c.permissionMode = value),
          ),
        ];
      case AgentProviderType.piAgent:
        return [
          _dropdown(
            key: 'agent-provider-thinking-level-field',
            label: AppText.current('推理强度'),
            value: _c.thinkingLevel,
            values: const [
              'off',
              'minimal',
              'low',
              'medium',
              'high',
              'xhigh',
              'max',
            ],
            onChanged: (value) => _c.change(() => _c.thinkingLevel = value),
          ),
          _field(
            key: 'agent-provider-session-dir-field',
            controller: _c.sessionDirController!,
            label: AppText.current('会话目录'),
          ),
          _dropdown(
            key: 'agent-provider-trust-mode-field',
            label: AppText.current('信任模式'),
            value: _c.trustMode,
            values: const ['ask', 'always', 'never'],
            labels: const {'ask': '询问', 'always': '始终信任', 'never': '从不信任'},
            onChanged: (value) => _c.change(() => _c.trustMode = value),
          ),
          _field(
            key: 'agent-provider-approved-tools-field',
            controller: _c.approvedToolsController!,
            label: AppText.current('允许工具'),
            minLines: 3,
            maxLines: 7,
            helperText: AppText.current('每行一个工具。'),
          ),
          PiCompatibilityEditor(
            value: _c.modelCompat,
            enabled: !_c.busy,
            onChanged: (value) => _c.change(() => _c.modelCompat = value),
          ),
        ];
      case AgentProviderType.deepSeekHarness:
        return [
          _field(
            key: 'agent-provider-command-field',
            controller: _c.commandController!,
            label: AppText.current('命令'),
          ),
          _field(
            key: 'agent-provider-home-path-field',
            controller: _c.homePathController!,
            label: AppText.current('运行目录'),
          ),
          _field(
            key: 'agent-provider-plugins-field',
            controller: _c.pluginsController!,
            label: AppText.current('插件'),
            minLines: 3,
            maxLines: 7,
            helperText: AppText.current('每行一个插件。'),
          ),
        ];
    }
  }

  Widget _enabledSwitch() {
    return SettingsSwitchRow(
      icon: Icons.power_settings_new_rounded,
      title: AppText.current('启用模型服务'),
      value: _c.enabled,
      onChanged: _c.busy
          ? null
          : (value) => _c.change(() => _c.enabled = value),
    );
  }

  Widget _field({
    required String key,
    required TextEditingController controller,
    required String label,
    String? helperText,
    bool obscureText = false,
    int minLines = 1,
    int maxLines = 1,
    TextInputType? keyboardType,
  }) {
    return SettingsFormBlock(
      label: label,
      description: helperText,
      child: TextField(
        key: ValueKey(key),
        controller: controller,
        enabled: !_c.busy,
        scrollPadding: const EdgeInsets.only(bottom: 72),
        obscureText: obscureText,
        minLines: obscureText ? 1 : minLines,
        maxLines: obscureText ? 1 : maxLines,
        keyboardType: keyboardType,
        decoration: const InputDecoration(isDense: true),
      ),
    );
  }

  Widget _dropdown({
    required String key,
    required String label,
    required String value,
    required List<String> values,
    required ValueChanged<String> onChanged,
    Map<String, String> labels = const {},
  }) {
    final safeValue = values.contains(value) ? value : values.first;
    return SettingsFormBlock(
      label: label,
      child: DropdownButtonFormField<String>(
        key: ValueKey(key),
        initialValue: safeValue,
        isExpanded: true,
        decoration: const InputDecoration(isDense: true),
        items: [
          for (final item in values)
            DropdownMenuItem(
              value: item,
              child: Text(AppText.current(labels[item] ?? item)),
            ),
        ],
        onChanged: _c.busy
            ? null
            : (value) {
                if (value != null) {
                  onChanged(value);
                }
              },
      ),
    );
  }
}
