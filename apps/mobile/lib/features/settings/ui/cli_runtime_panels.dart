part of '../../../screens/cli_runtime_screen.dart';

extension on _CliRuntimeScreenState {
  Widget _buildConcurrencyPanel(BuildContext context) {
    final tokens = context.appThemeTokens;
    final bounds =
        _c.runtimeSettings ??
        const SystemRuntimeSettingsModel(acpMaxProcesses: 16);
    final currentDraft = int.tryParse(_c.concurrencyController.text.trim());

    if (_c.loadingSettings && _c.runtimeSettings == null) {
      return SettingsPanel(
        children: [
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 16),
            child: Center(
              child: Text(
                context.tr('正在读取并发上限…'),
                style: Theme.of(
                  context,
                ).textTheme.bodySmall?.copyWith(color: tokens.textMuted),
              ),
            ),
          ),
        ],
      );
    }

    return SettingsPanel(
      children: [
        if (_c.settingsError != null) ...[
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 12, 12, 0),
            child: SettingsNotice(
              title: context.tr('读取并发设置失败'),
              message: _c.settingsError!,
              tone: SettingsNoticeTone.warning,
            ),
          ),
        ],
        Padding(
          padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                crossAxisAlignment: CrossAxisAlignment.center,
                children: [
                  Expanded(
                    child: TextField(
                      key: const ValueKey('cli-concurrency-input'),
                      controller: _c.concurrencyController,
                      enabled: !_c.savingSettings,
                      scrollPadding: const EdgeInsets.only(bottom: 72),
                      keyboardType: TextInputType.number,
                      inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                      onChanged: (_) => _c.update(() {}),
                      decoration: InputDecoration(
                        labelText: context.tr(
                          '并发上限 (${bounds.minAcpMaxProcesses}-${bounds.maxAcpMaxProcesses})',
                        ),
                        isDense: true,
                      ),
                    ),
                  ),
                  const SizedBox(width: 10),
                  FilledButton(
                    style: AppButtonStyle.compact,
                    key: const ValueKey('cli-concurrency-save-button'),
                    onPressed: _c.savingSettings
                        ? null
                        : () => unawaited(_c.saveConcurrency()),
                    child: _c.savingSettings
                        ? const SizedBox.square(
                            dimension: 16,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          )
                        : Text(context.tr('保存')),
                  ),
                ],
              ),
              const SizedBox(height: 10),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: _CliRuntimeScreenState._presetValues
                    .map((value) {
                      final selected = currentDraft == value;
                      return ChoiceChip(
                        key: ValueKey('cli-concurrency-preset-$value'),
                        label: Text('$value'),
                        selected: selected,
                        onSelected: _c.savingSettings
                            ? null
                            : (_) => _c.update(() {
                                _c.concurrencyController.text = '$value';
                              }),
                      );
                    })
                    .toList(growable: false),
              ),
              const SizedBox(height: 10),
              Text(
                context.tr(
                  '默认 ${bounds.defaultAcpMaxProcesses}。每个任务约占用 150~300 MB 内存，保存后立即生效。',
                ),
                style: Theme.of(
                  context,
                ).textTheme.bodySmall?.copyWith(color: tokens.textMuted),
              ),
            ],
          ),
        ),
      ],
    );
  }

  Widget _buildRuntimesPanel(BuildContext context) {
    final tokens = context.appThemeTokens;
    if (_c.loadingRuntimes && _c.runtimes.isEmpty) {
      return SettingsPanel(
        children: [
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 18),
            child: Center(
              child: Text(
                context.tr('正在读取内置工具状态…'),
                style: Theme.of(
                  context,
                ).textTheme.bodySmall?.copyWith(color: tokens.textMuted),
              ),
            ),
          ),
        ],
      );
    }

    if (_c.runtimesError != null && _c.runtimes.isEmpty) {
      return SettingsPanel(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                SettingsNotice(
                  title: context.tr('加载工具状态失败'),
                  message: _c.runtimesError!,
                  tone: SettingsNoticeTone.danger,
                ),
                const SizedBox(height: 10),
                Align(
                  alignment: Alignment.centerRight,
                  child: FilledButton.tonal(
                    onPressed: () =>
                        unawaited(_c.loadRuntimes(checkUpdate: false)),
                    child: Text(context.tr('重试')),
                  ),
                ),
              ],
            ),
          ),
        ],
      );
    }

    if (_c.runtimes.isEmpty) {
      return SettingsPanel(
        children: [
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 16),
            child: Center(
              child: Text(
                context.tr('暂未发现内置工具'),
                style: Theme.of(
                  context,
                ).textTheme.bodySmall?.copyWith(color: tokens.textMuted),
              ),
            ),
          ),
        ],
      );
    }

    return SettingsPanel(
      children: [
        if (_c.runtimesError != null) ...[
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 12, 12, 10),
            child: SettingsNotice(
              title: context.tr('检查更新失败'),
              message: _c.runtimesError!,
              tone: SettingsNoticeTone.warning,
            ),
          ),
          const SettingsItemGap(),
        ],
        for (var i = 0; i < _c.runtimes.length; i++) ...[
          if (i > 0) const SettingsItemGap(),
          Padding(
            padding: const EdgeInsets.fromLTRB(14, 10, 14, 10),
            child: _ManagedRuntimeTile(
              runtime: _c.runtimes[i],
              busy:
                  _c.mutatingRuntimeIds.contains(_c.runtimes[i].id) ||
                  _c.runtimes[i].installing,
              onInstall: () =>
                  unawaited(_confirmRuntime(_c.runtimes[i], isUpdate: false)),
              onUpdate: () =>
                  unawaited(_confirmRuntime(_c.runtimes[i], isUpdate: true)),
            ),
          ),
        ],
      ],
    );
  }
}
