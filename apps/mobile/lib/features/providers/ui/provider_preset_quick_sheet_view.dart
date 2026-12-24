import 'package:flutter/foundation.dart' show listEquals;
import 'dart:async';

import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../../l10n/app_text.dart';
import '../../../models/agent_provider_config.dart';
import '../../../models/auth_config.dart';
import '../../../models/provider_presets.dart';
import '../../../theme/app_settings_style.dart';
import '../../../widgets/app_floating_app_bar.dart';
import '../../../widgets/settings_scaffold.dart';
import '../../../widgets/provider_icon.dart';
import '../../../widgets/settings_ui.dart';
import '../state/provider_preset_quick_controller.dart';
import '../../../routing/app_router.dart';
import '../state/preset_quick_result.dart';
export '../state/preset_quick_result.dart';

part 'provider_preset_route.dart';

/// 推荐厂商预设「填 Key 启用」弹窗（对齐 Console `QuickConnectPresetDialog`）。
class ProviderPresetQuickSheet extends StatefulWidget {
  const ProviderPresetQuickSheet({
    super.key,
    required this.preset,
    required this.providers,
    required this.namespaceId,
    required this.config,
    required this.repository,
  });

  final ProviderPreset preset;
  final List<AgentProviderConfigModel> providers;
  final String namespaceId;
  final AuthConfig config;
  final AgentProviderRepository repository;

  @override
  State<ProviderPresetQuickSheet> createState() =>
      _ProviderPresetQuickSheetState();
}

class _ProviderPresetQuickSheetState extends State<ProviderPresetQuickSheet> {
  static const _piApiOptions = [
    'auto',
    'openai-completions',
    'openai-responses',
    'anthropic-messages',
    'google-generative-ai',
  ];

  late ProviderPresetQuickController _c;
  void _bind() {
    _c = ProviderPresetQuickController(
      preset: widget.preset,
      providers: widget.providers,
      namespaceId: widget.namespaceId,
      config: widget.config,
      repository: widget.repository,
      complete: (v) => Navigator.of(context).pop(v),
    );
    _c.start();
  }

  @override
  void initState() {
    super.initState();
    _bind();
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) =>
      ListenableBuilder(listenable: _c, builder: _content);
  Widget _content(BuildContext context, Widget? child) {
    final colors = Theme.of(context).colorScheme;
    final textTheme = Theme.of(context).textTheme;
    final connectedTypes = findProvidersForPreset(
      widget.preset,
      widget.providers,
    ).map((p) => p.type).toSet();
    final selected = _c.orderedSelectedRuntimes;
    final includesOpenAi = selected.contains(
      PresetRuntimeKind.openAiCompatible,
    );
    final includesPi = selected.contains(PresetRuntimeKind.piAgent);
    final singleSelected = selected.length == 1;

    return SettingsDraftGuard(
      changes: Listenable.merge(_c.inputs),
      dirty: () => !listEquals(_c.draft(), _c.initial),
      busy: _c.submitting,
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Container(
                    width: 38,
                    height: 38,
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                      color: colors.surfaceContainerLow,
                      borderRadius: AppSettingsStyle.controlRadius,
                      border: Border.all(color: colors.outlineVariant),
                    ),
                    child: ProviderIcon(
                      providerKey: widget.preset.brandKey,
                      size: 20,
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          '${AppText.current('启用')} ${widget.preset.name}',
                          style: textTheme.titleMedium?.copyWith(
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                        Text(
                          widget.preset.desc,
                          style: textTheme.bodySmall?.copyWith(
                            color: colors.onSurfaceVariant,
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
              if (_c.errorText != null) ...[
                const SizedBox(height: 12),
                SettingsNotice(
                  message: _c.errorText!,
                  tone: SettingsNoticeTone.danger,
                ),
              ],
              const SizedBox(height: 14),
              Row(
                children: [
                  Text(
                    'API Key',
                    style: textTheme.labelLarge?.copyWith(
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  const Spacer(),
                  TextButton.icon(
                    onPressed: () {
                      final uri = Uri.tryParse(widget.preset.keyUrl);
                      if (uri != null) {
                        unawaited(
                          launchUrl(uri, mode: LaunchMode.externalApplication),
                        );
                      }
                    },
                    icon: const Icon(Icons.open_in_new_rounded, size: 14),
                    label: Text(AppText.current('获取 Key')),
                  ),
                ],
              ),
              TextField(
                key: const Key('preset-quick-apikey-field'),
                controller: _c.apiKeyController,
                enabled: !_c.submitting,
                obscureText: _c.obscureKey,
                onChanged: (_) => _c.update(() {
                  if (_c.keyError != null) _c.keyError = null;
                }),
                decoration: InputDecoration(
                  hintText: 'sk-...',
                  errorText: _c.keyError,
                  helperText: AppText.current('凭据仅保存在本地 Gateway'),
                  suffixIcon: IconButton(
                    onPressed: _c.submitting
                        ? null
                        : () => _c.update(() => _c.obscureKey = !_c.obscureKey),
                    icon: Icon(
                      _c.obscureKey
                          ? Icons.visibility_outlined
                          : Icons.visibility_off_outlined,
                    ),
                  ),
                ),
              ),
              const SizedBox(height: 14),
              Row(
                children: [
                  Text(
                    AppText.current('接入运行时（至少选 1 项）'),
                    style: textTheme.labelLarge?.copyWith(
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  const Spacer(),
                  Text(
                    selected.isEmpty
                        ? AppText.current('请至少选择 1 项')
                        : '${AppText.current('已选')} ${selected.length}',
                    style: textTheme.labelSmall?.copyWith(
                      color: selected.isEmpty
                          ? colors.error
                          : colors.onSurfaceVariant,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              for (final rt in widget.preset.supportedRuntimes) ...[
                CheckboxListTile(
                  key: Key('preset-quick-runtime-${rt.id}'),
                  value: _c.selectedRuntimes.contains(rt),
                  enabled: !_c.submitting,
                  dense: true,
                  contentPadding: const EdgeInsets.symmetric(horizontal: 6),
                  controlAffinity: ListTileControlAffinity.leading,
                  title: Row(
                    children: [
                      Flexible(child: Text(rt.label)),
                      if (connectedTypes.contains(rt.providerType)) ...[
                        const SizedBox(width: 6),
                        Text(
                          AppText.current('已接入'),
                          style: textTheme.labelSmall?.copyWith(
                            color: colors.primary,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                      ],
                    ],
                  ),
                  subtitle: Text(rt.summary),
                  onChanged: (_) => _c.toggleRuntime(rt),
                ),
              ],
              SwitchListTile(
                value: _c.autoFetch,
                dense: true,
                contentPadding: const EdgeInsets.symmetric(horizontal: 6),
                title: Text(AppText.current('启用后自动拉取可用模型列表')),
                onChanged: _c.submitting
                    ? null
                    : (value) => _c.update(() => _c.autoFetch = value),
              ),
              ExpansionTile(
                tilePadding: const EdgeInsets.symmetric(horizontal: 6),
                title: Text(
                  AppText.current('高级选项 · 查看或微调各运行时接口地址'),
                  style: textTheme.bodySmall?.copyWith(
                    color: colors.onSurfaceVariant,
                  ),
                ),
                childrenPadding: const EdgeInsets.fromLTRB(6, 0, 6, 12),
                children: [
                  for (final rt in selected) ...[
                    const SizedBox(height: 8),
                    TextField(
                      controller: _c.urlControllers[rt],
                      enabled: !_c.submitting,
                      keyboardType: TextInputType.url,
                      decoration: InputDecoration(
                        labelText: rt.urlLabel,
                        suffixIcon: IconButton(
                          tooltip: AppText.current('恢复默认'),
                          onPressed: _c.submitting
                              ? null
                              : () {
                                  _c.urlControllers[rt]?.text = widget.preset
                                      .endpointFor(rt)
                                      .baseUrl;
                                },
                          icon: const Icon(Icons.restore_rounded, size: 18),
                        ),
                      ),
                    ),
                  ],
                  if (includesPi) ...[
                    const SizedBox(height: 10),
                    TextField(
                      controller: _c.piProviderController,
                      enabled: !_c.submitting,
                      decoration: InputDecoration(
                        labelText: AppText.current('PI 模型 Provider'),
                      ),
                    ),
                    const SizedBox(height: 10),
                    DropdownButtonFormField<String>(
                      initialValue: _piApiOptions.contains(_c.piModelApi)
                          ? _c.piModelApi
                          : 'auto',
                      decoration: InputDecoration(
                        labelText: AppText.current('PI 默认协议'),
                      ),
                      items: [
                        for (final item in _piApiOptions)
                          DropdownMenuItem(value: item, child: Text(item)),
                      ],
                      onChanged: _c.submitting
                          ? null
                          : (value) {
                              if (value != null) {
                                _c.update(() => _c.piModelApi = value);
                              }
                            },
                    ),
                  ],
                  if (singleSelected) ...[
                    const SizedBox(height: 10),
                    TextField(
                      controller: _c.displayNameController,
                      enabled: !_c.submitting,
                      decoration: InputDecoration(
                        labelText: AppText.current('显示名称'),
                      ),
                    ),
                  ],
                  if (includesOpenAi) ...[
                    const SizedBox(height: 10),
                    TextField(
                      controller: _c.providerNameController,
                      enabled: !_c.submitting,
                      decoration: InputDecoration(
                        labelText: AppText.current('Provider 标识'),
                      ),
                    ),
                  ],
                ],
              ),
              const SizedBox(height: 14),
              Row(
                mainAxisAlignment: MainAxisAlignment.end,
                children: [
                  OutlinedButton(
                    onPressed: _c.submitting
                        ? null
                        : () => Navigator.of(context).maybePop(),
                    child: Text(AppText.current('取消')),
                  ),
                  const SizedBox(width: 10),
                  FilledButton(
                    key: const Key('preset-quick-submit-btn'),
                    onPressed:
                        _c.submitting ||
                            _c.apiKeyController.text.trim().isEmpty ||
                            selected.isEmpty
                        ? null
                        : () => unawaited(_c.submit()),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        if (_c.submitting) ...[
                          const SizedBox.square(
                            dimension: 14,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          ),
                          const SizedBox(width: 8),
                        ],
                        Text(
                          AppText.current(
                            _c.phase == 'creating'
                                ? '正在创建…'
                                : _c.phase == 'fetching'
                                ? '正在拉取模型…'
                                : '启用并接入',
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}
