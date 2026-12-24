import 'dart:async';
import 'package:flutter/material.dart';
import '../../../widgets/app_floating_app_bar.dart';
import '../../../widgets/settings_scaffold.dart';
import '../../../l10n/app_text.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/app_toast.dart';
import '../../../widgets/settings_ui.dart';
import '../state/experience_preferences_controller.dart';
import '../../../theme/app_density_tokens.dart';
import '../../../theme/app_text_scale.dart';

class FontSettings extends StatefulWidget {
  const FontSettings({
    super.key,
    required this.initial,
    required this.density,
    required this.follow,
    required this.save,
  });
  final AppTextScalePreset initial;
  final AppDisplayDensity density;
  final bool follow;
  final Future<void> Function(AppTextScalePreset, AppDisplayDensity, bool) save;
  @override
  State<FontSettings> createState() => _FontSettingsState();
}

class _FontSettingsState extends State<FontSettings> {
  late var _draft = widget.initial;
  late var density = widget.density;
  late var follow = widget.follow;
  bool get dirty =>
      _draft != widget.initial ||
      density != widget.density ||
      follow != widget.follow;
  bool _saving = false;
  Future<void> _apply() async {
    setState(() => _saving = true);
    try {
      await widget.save(_draft, density, follow);
      if (mounted) {
        Navigator.pop(context);
      }
    } catch (_) {
      if (mounted) {
        setState(() => _saving = false);
        AppToast.showError(context, context.tr('保存失败，请重试。'));
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final system = MediaQueryData.fromView(View.of(context)).textScaler;
    final ratio = (system.scale(1) * 100).round();
    final tokens = context.appThemeTokens;
    final d = AppDensityTokens(density);
    const options = AppTextScalePreset.values;
    void select(AppTextScalePreset value) {
      if (!_saving) {
        setState(() => _draft = value);
      }
    }

    return SettingsDraftGuard(
      dirty: () => dirty,
      busy: _saving,
      child: MediaQuery.withClampedTextScaling(
        maxScaleFactor: 1.10,
        child: SettingsScaffold(
          appBar: AppFloatingAppBar(
            title: Text(context.tr('字体与显示')),
            actions: [
              FilledButton(
                onPressed: _saving || !dirty ? null : _apply,
                child: Text(context.tr('应用')),
              ),
            ],
          ),
          body: SafeArea(
            top: false,
            child: Column(
              children: [
                Expanded(
                  child: SingleChildScrollView(
                    child: Theme(
                      data: d.apply(Theme.of(context)),
                      child: AppTextScale.apply(
                        MediaQuery.of(context).copyWith(textScaler: system),
                        _draft.scale,
                        Padding(
                          padding: d.formBlockPadding,
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              SettingsSectionLabel(context.tr('对话预览')),
                              SettingsPanel(
                                children: [
                                  Padding(
                                    padding: d.formBlockPadding,
                                    child: Column(
                                      crossAxisAlignment:
                                          CrossAxisAlignment.start,
                                      children: [
                                        for (final user in [true, false])
                                          Align(
                                            alignment: user
                                                ? Alignment.centerRight
                                                : Alignment.centerLeft,
                                            child: Container(
                                              margin: const EdgeInsets.only(
                                                bottom: 6,
                                              ),
                                              padding: EdgeInsets.symmetric(
                                                horizontal: d.compact ? 10 : 12,
                                                vertical: d.compact ? 7 : 9,
                                              ),
                                              decoration: BoxDecoration(
                                                color: user
                                                    ? tokens.primarySoft
                                                    : tokens.surfaceSoft,
                                                borderRadius:
                                                    BorderRadius.circular(12),
                                              ),
                                              child: Builder(
                                                builder: (ctx) => Text(
                                                  user
                                                      ? context.tr(
                                                          '帮我看看这个接口为什么超时',
                                                        )
                                                      : context.tr(
                                                          '排查到网关未配置外网代理，启用后即可恢复连接。',
                                                        ),
                                                  textScaler:
                                                      AppTextScale.bodyOf(ctx),
                                                ),
                                              ),
                                            ),
                                          ),
                                        Text(
                                          context.tr('148 ms · 204'),
                                          style: TextStyle(
                                            fontSize: 11.5,
                                            color: tokens.textMuted,
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                ],
                              ),
                              const SizedBox(height: 10),
                              SettingsSectionLabel(context.tr('界面密度预览')),
                              IgnorePointer(
                                child: SettingsPanel(
                                  children: [
                                    SettingsSwitchRow(
                                      icon: Icons.tune_rounded,
                                      title: context.tr('自动重连'),
                                      value: true,
                                      onChanged: (_) {},
                                    ),
                                    SettingsFormBlock(
                                      label: context.tr('代理地址'),
                                      child: const TextField(
                                        readOnly: true,
                                        canRequestFocus: false,
                                        decoration: InputDecoration(
                                          hintText: 'http://127.0.0.1:7890',
                                        ),
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                            ],
                          ),
                        ),
                        followSystemTextScale: follow,
                      ),
                    ),
                  ),
                ),
                Flexible(
                  fit: FlexFit.loose,
                  child: SingleChildScrollView(
                    child: Container(
                      decoration: BoxDecoration(
                        color: tokens.surface,
                        borderRadius: const BorderRadius.vertical(
                          top: Radius.circular(20),
                        ),
                      ),
                      padding: const EdgeInsets.symmetric(
                        horizontal: 16,
                        vertical: 8,
                      ),
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Align(
                            alignment: Alignment.centerLeft,
                            child: Text(context.tr('界面密度')),
                          ),
                          Row(
                            children: [
                              for (final value in AppDisplayDensity.values)
                                Expanded(
                                  child: Semantics(
                                    selected: density == value,
                                    child: TextButton(
                                      style: TextButton.styleFrom(
                                        minimumSize: const Size(44, 44),
                                        backgroundColor: density == value
                                            ? tokens.primary
                                            : tokens.surfaceSoft,
                                        foregroundColor: density == value
                                            ? Theme.of(
                                                context,
                                              ).colorScheme.onPrimary
                                            : tokens.textSecondary,
                                      ),
                                      onPressed: _saving
                                          ? null
                                          : () =>
                                                setState(() => density = value),
                                      child: Text(
                                        context.tr(
                                          value == AppDisplayDensity.compact
                                              ? '紧凑'
                                              : '标准',
                                        ),
                                      ),
                                    ),
                                  ),
                                ),
                            ],
                          ),
                          Slider(
                            value: _draft.index.toDouble(),
                            divisions: options.length - 1,
                            max: (options.length - 1).toDouble(),
                            semanticFormatterCallback: (v) =>
                                options[v.round()].label,
                            onChanged: _saving
                                ? null
                                : (v) => select(options[v.round()]),
                          ),
                          Row(
                            children: [
                              for (final option in options)
                                Expanded(
                                  child: Semantics(
                                    selected: option == _draft,
                                    child: TextButton(
                                      style: TextButton.styleFrom(
                                        padding: EdgeInsets.zero,
                                        minimumSize: const Size(44, 44),
                                        backgroundColor: _draft == option
                                            ? context.appThemeTokens.primarySoft
                                            : null,
                                      ),
                                      onPressed: () => select(option),
                                      child: Text(option.label),
                                    ),
                                  ),
                                ),
                            ],
                          ),
                          SettingsSwitchRow(
                            icon: Icons.text_fields,
                            title: context.tr('跟随系统字号'),
                            value: follow,
                            onChanged: _saving
                                ? null
                                : (v) => setState(() => follow = v),
                          ),
                          if (follow && ratio != 100)
                            Text(
                              '${context.tr("当前系统字号")} $ratio% · ${context.tr("关闭后仅按上方档位生效")}',
                              style: TextStyle(
                                fontSize: 12,
                                color: tokens.textMuted,
                              ),
                            ),
                        ],
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
