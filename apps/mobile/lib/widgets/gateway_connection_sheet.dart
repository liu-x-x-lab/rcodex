import 'field_clear_action.dart';
import 'package:flutter/material.dart';

import '../features/auth/state/connection_access.dart';
import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import 'settings_ui.dart';
import 'settings_segmented_control.dart';

String gatewayConnectionModeLabel(GatewayConnectionMode mode) {
  switch (mode) {
    case GatewayConnectionMode.autoLan:
      return AppText.current('自动优先局域网');
    case GatewayConnectionMode.primaryOnly:
      return AppText.current('只用主地址');
    case GatewayConnectionMode.lanOnly:
      return AppText.current('只用局域网');
  }
}

String gatewayConnectionModeShortLabel(GatewayConnectionMode mode) {
  switch (mode) {
    case GatewayConnectionMode.autoLan:
      return AppText.current('自动');
    case GatewayConnectionMode.primaryOnly:
      return AppText.current('主地址');
    case GatewayConnectionMode.lanOnly:
      return AppText.current('局域网');
  }
}

class GatewayConnectionSheet extends StatelessWidget {
  const GatewayConnectionSheet({
    super.key,
    required this.config,
    required this.storageService,
    required this.onConfigChanged,
  });

  final AuthConfig config;
  final LocalStorageService storageService;
  final ValueChanged<AuthConfig> onConfigChanged;

  @override
  Widget build(BuildContext context) {
    return SettingsBottomSheetFrame(
      title: context.tr('网关连接'),
      subtitle: context.tr('同一局域网内可优先使用内网地址，外出时自动回到主地址。'),
      child: GatewayConnectionPanel(
        config: config,
        storageService: storageService,
        onConfigChanged: onConfigChanged,
        showHeader: false,
      ),
    );
  }
}

class GatewayConnectionPanel extends StatefulWidget {
  const GatewayConnectionPanel({
    super.key,
    required this.config,
    required this.storageService,
    required this.onConfigChanged,
    this.onSave,
    this.popOnSave = true,
    this.guardDraft = false,
    this.externalDirty,
    this.externalChanges,
    this.externalBusy = false,
    this.showHeader = true,
    this.enabled = true,
  });

  final AuthConfig config;
  final LocalStorageService storageService;
  final ValueChanged<AuthConfig> onConfigChanged;
  final Future<void> Function(AuthConfig config)? onSave;
  final bool popOnSave, guardDraft, externalBusy;
  final bool Function()? externalDirty;
  final Listenable? externalChanges;
  final bool showHeader;
  final bool enabled;

  @override
  State<GatewayConnectionPanel> createState() => _GatewayConnectionPanelState();
}

class _GatewayConnectionPanelState extends State<GatewayConnectionPanel> {
  final GatewayConnectionResolver _resolver = const GatewayConnectionResolver();
  final _primaryControllerFocus = FocusNode();
  late final TextEditingController _primaryController;
  final _lanControllerFocus = FocusNode();
  late final TextEditingController _lanController;
  late GatewayConnectionMode _selectedMode;
  bool _saving = false;
  bool _testing = false;
  String? _errorMessage;
  String? _testMessage;

  bool get _busy => !widget.enabled || _saving || _testing;

  @override
  void initState() {
    super.initState();
    _primaryController = TextEditingController(text: widget.config.baseUrl);
    _lanController = TextEditingController(
      text: widget.config.lanBaseUrl ?? '',
    );
    _selectedMode = widget.config.connectionMode;
  }

  @override
  void didUpdateWidget(covariant GatewayConnectionPanel oldWidget) {
    super.didUpdateWidget(oldWidget);
    // 列表重载会生成新配置对象；仅实际值变化时同步，保留其他空间的草稿。
    if (oldWidget.config.baseUrl != widget.config.baseUrl) {
      _primaryController.text = widget.config.baseUrl;
    }
    if (oldWidget.config.lanBaseUrl != widget.config.lanBaseUrl) {
      _lanController.text = widget.config.lanBaseUrl ?? '';
    }
    if (oldWidget.config.connectionMode != widget.config.connectionMode) {
      _selectedMode = widget.config.connectionMode;
    }
  }

  @override
  void dispose() {
    _primaryControllerFocus.dispose();
    _primaryController.dispose();
    _lanControllerFocus.dispose();
    _lanController.dispose();
    super.dispose();
  }

  AuthConfig _buildConfigFromInput() {
    final primaryBaseUrl = GatewayEndpoint.normalizeUserInput(
      _primaryController.text,
    );
    final rawLanBaseUrl = _lanController.text.trim();
    final lanBaseUrl = rawLanBaseUrl.isEmpty
        ? null
        : GatewayEndpoint.normalizeBaseUrl(rawLanBaseUrl);
    if (_selectedMode == GatewayConnectionMode.lanOnly && lanBaseUrl == null) {
      throw FormatException(AppText.current('只用局域网时，需要先填写局域网地址。'));
    }

    return widget.config.copyWith(
      baseUrl: primaryBaseUrl,
      lanBaseUrl: lanBaseUrl,
      connectionMode: _selectedMode,
    );
  }

  Future<void> _runSelfTest() async {
    if (_busy) return;
    setState(() {
      _testing = true;
      _errorMessage = null;
      _testMessage = null;
    });

    try {
      final result = await _resolver.selfTest(_buildConfigFromInput());
      if (!mounted) {
        return;
      }
      setState(() {
        _testMessage = [
          _formatProbeResult(context.tr('主地址'), result.primary),
          if (result.lan != null)
            _formatProbeResult(context.tr('局域网'), result.lan!),
          '${context.tr('当前推荐：')}${result.recommendedBaseUrl}',
        ].join('\n');
      });
    } on FormatException catch (error) {
      if (!mounted) {
        return;
      }
      setState(() {
        _errorMessage = error.message;
      });
    } catch (error) {
      if (!mounted) {
        return;
      }
      setState(() {
        _errorMessage = error.toString().replaceFirst('Exception: ', '');
      });
    } finally {
      if (mounted) {
        setState(() {
          _testing = false;
        });
      }
    }
  }

  Future<void> _saveConfig() async {
    if (_busy) return;
    setState(() {
      _saving = true;
      _errorMessage = null;
    });

    try {
      final config = _buildConfigFromInput();
      final onSave = widget.onSave;
      if (onSave == null) {
        await widget.storageService.saveAuthConfig(config);
      } else {
        await onSave(config);
      }
      if (!mounted) {
        return;
      }
      _primaryController.text = config.baseUrl;
      _lanController.text = config.lanBaseUrl ?? '';
      widget.onConfigChanged(config);
      if (widget.popOnSave) {
        Navigator.of(context).maybePop();
      }
    } on FormatException catch (error) {
      if (!mounted) {
        return;
      }
      setState(() {
        _errorMessage = error.message;
      });
    } catch (error) {
      if (!mounted) {
        return;
      }
      setState(() {
        _errorMessage = error.toString().replaceFirst('Exception: ', '');
      });
    } finally {
      if (mounted) {
        setState(() {
          _saving = false;
        });
      }
    }
  }

  String _formatProbeResult(String label, GatewayProbeResult result) {
    if (result.reachable) {
      final latency = result.latency?.inMilliseconds;
      return '${AppText.current(label)}: ${AppText.current('可达')}${latency == null ? '' : ', ${latency}ms'}';
    }

    final message = result.message?.trim();
    return '${AppText.current(label)}: ${AppText.current('不可达')}${message == null || message.isEmpty ? '' : ', $message'}';
  }

  @override
  Widget build(BuildContext context) {
    final panel = _panel(context);
    if (!widget.guardDraft) return panel;
    return SettingsDraftGuard(
      busy: _saving || widget.externalBusy,
      changes: Listenable.merge([
        _primaryController,
        _lanController,
        widget.externalChanges,
      ]),
      dirty: () =>
          (widget.externalDirty?.call() ?? false) ||
          _primaryController.text != widget.config.baseUrl ||
          _lanController.text != (widget.config.lanBaseUrl ?? '') ||
          _selectedMode != widget.config.connectionMode,
      child: panel,
    );
  }

  Widget _panel(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (widget.showHeader) ...[
          Text(
            context.tr('网关连接'),
            style: Theme.of(
              context,
            ).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w800),
          ),
          const SizedBox(height: 4),
          Text(
            context.tr('同一局域网内可优先使用内网地址，外出时自动回到主地址。'),
            style: Theme.of(context).textTheme.bodySmall?.copyWith(
              color: colorScheme.onSurfaceVariant,
              height: 1.35,
            ),
          ),
          const SizedBox(height: 16),
        ],
        TextField(
          focusNode: _primaryControllerFocus,
          controller: _primaryController,
          enabled: !_busy,
          keyboardType: TextInputType.url,
          maxLength: GatewayEndpoint.maxUserInputLength,
          decoration: InputDecoration(
            suffixIcon: FieldClearAction(
              _primaryController,
              _primaryControllerFocus,
            ),
            labelText: context.tr('主地址'),
            hintText: 'https://gateway.example.com',
            helperText: context.tr('支持域名、局域网 IP 和 Relay 地址。'),
            counterText: '',
          ),
        ),
        const SizedBox(height: 12),
        TextField(
          focusNode: _lanControllerFocus,
          controller: _lanController,
          enabled: !_busy,
          keyboardType: TextInputType.url,
          decoration: InputDecoration(
            suffixIcon: FieldClearAction(_lanController, _lanControllerFocus),
            labelText: context.tr('局域网地址'),
            hintText: 'http://192.168.1.10:8787',
          ),
        ),
        const SizedBox(height: 14),
        Text(
          context.tr('连接方式'),
          style: Theme.of(
            context,
          ).textTheme.labelLarge?.copyWith(fontWeight: FontWeight.w800),
        ),
        const SizedBox(height: 8),
        SizedBox(
          width: double.infinity,
          child: SettingsSegmentedControl<GatewayConnectionMode>(
            segments: GatewayConnectionMode.values
                .map(
                  (mode) => ButtonSegment<GatewayConnectionMode>(
                    value: mode,
                    label: Text(gatewayConnectionModeShortLabel(mode)),
                  ),
                )
                .toList(),
            selected: {_selectedMode},
            onSelectionChanged: _busy
                ? null
                : (values) {
                    setState(() {
                      _selectedMode = values.first;
                    });
                  },
          ),
        ),
        const SizedBox(height: 6),
        Text(
          gatewayConnectionModeLabel(_selectedMode),
          style: Theme.of(context).textTheme.bodySmall?.copyWith(
            color: colorScheme.onSurfaceVariant,
            height: 1.28,
          ),
        ),
        if (_errorMessage != null) ...[
          const SizedBox(height: 12),
          SettingsNotice(
            message: _errorMessage!,
            tone: SettingsNoticeTone.danger,
          ),
        ],
        if (_testMessage != null) ...[
          const SizedBox(height: 12),
          SettingsNotice(message: _testMessage!),
        ],
        const SizedBox(height: 18),
        Wrap(
          spacing: 12,
          runSpacing: 12,
          children: [
            OutlinedButton.icon(
              onPressed: _busy ? null : _runSelfTest,
              icon: _testing
                  ? const SizedBox(
                      width: 16,
                      height: 16,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : const Icon(Icons.network_check_rounded),
              label: Text(_testing ? context.tr('检测中...') : context.tr('连接自检')),
            ),
            FilledButton.icon(
              onPressed: _busy ? null : _saveConfig,
              icon: _saving
                  ? const SizedBox(
                      width: 16,
                      height: 16,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : const Icon(Icons.save_outlined),
              label: Text(_saving ? context.tr('保存中...') : context.tr('保存')),
            ),
          ],
        ),
      ],
    );
  }
}
