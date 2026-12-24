import '../theme/app_density_tokens.dart';
import '../features/settings/state/settings_page_dependencies.dart';
import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import '../widgets/compact_settings_widgets.dart';

import '../widgets/app_floating_app_bar.dart';
import '../widgets/settings_scaffold.dart';

import '../l10n/app_locale_preset.dart';

import '../l10n/app_text.dart';
import 'chat_background_settings_screen.dart';
import '../widgets/app_icon_picker_sheet.dart';
import '../widgets/app_toast.dart';
import '../widgets/settings_ui.dart';
import '../routing/app_router.dart';
import '../di/app_scope.dart';

import '../features/settings/state/experience_preferences_controller.dart';
import '../features/settings/ui/experience_preferences_widgets.dart';
import '../features/settings/ui/font_settings.dart';

class ExperiencePreferencesScreen extends StatefulWidget {
  const ExperiencePreferencesScreen({
    super.key,
    this.liveService,
    this.notifications = false,
  });
  final bool notifications;

  final ApnsPushService? liveService;

  @override
  State<ExperiencePreferencesScreen> createState() =>
      _ExperiencePreferencesScreenState();
}

class _ExperiencePreferencesScreenState
    extends State<ExperiencePreferencesScreen>
    with WidgetsBindingObserver {
  late final ExperiencePreferencesController c;
  WidgetsBinding? _binding;
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) c.resume();
  }

  @override
  void initState() {
    super.initState();
    c = ExperiencePreferencesController(
      AppScope.read(context),
      notifications: widget.notifications,
      liveService: widget.liveService,
      onError: (text) => AppToast.showError(context, text),
      onSuccess: (text) => AppToast.showSuccess(context, text),
      notice: (text) => AppToast.show(context, text),
    );
    unawaited(c.loadPreferences());
    if (widget.notifications) {
      _binding = AppScope.read(context).binding..addObserver(this);
      c.resume(initial: true);
    }
  }

  @override
  void dispose() {
    _binding?.removeObserver(this);
    c.dispose();
    super.dispose();
  }

  Future<void> _openChatBackgroundSettings() async {
    await AppRouter.openChatBackgroundSettings(
      context,
      (_) => const ChatBackgroundSettingsScreen(),
    );
  }

  Future<void> _pickAppIconPreset() async {
    if (c.updatingAppIcon) return;
    final picked = await openAppIconPicker(
      context,
      currentPreset: c.appIconPreset,
    );
    if (mounted && picked != null) await c.saveIcon(picked);
  }

  String _backgroundGuardSubtitle(BuildContext context) {
    if (c.updatingBackgroundGuard) {
      return context.tr('正在更新后台连接…');
    }
    final status = c.backgroundGuardStatus;
    if (status == null) {
      return context.tr('开启后通知栏会常驻任务状态，锁屏后继续同步服务端。');
    }
    return status.message;
  }

  String _sessionOverlaySubtitle(BuildContext context) {
    if (c.updatingSessionOverlay) {
      return context.tr('正在更新系统悬浮状态...');
    }
    final status = c.sessionOverlayStatus;
    if (status == null) {
      return context.tr('离开 rCodex 后也能快速查看和打开近期会话。');
    }
    return status.message;
  }

  Widget _buildBody(BuildContext context) {
    if (c.loading) {
      return const SettingsLoadingState();
    }

    if (c.errorMessage != null) {
      return SettingsErrorState(
        title: context.tr('无法读取设置'),
        message: c.errorMessage,
        onRetry: c.loadPreferences,
      );
    }

    if (!widget.notifications) {
      return SettingsPageBody(
        children: [
          SettingsPanel(
            children: [
              CompactSettingsRow(
                icon: Icons.language,
                title: context.tr('界面语言'),
                trailingLabel: switch (c.localePreset) {
                  AppLocalePreset.system => context.tr('跟随系统'),
                  AppLocalePreset.zh => '简体中文',
                  AppLocalePreset.en => 'English',
                },
                onTap: () => choosePreference(
                  context,
                  c.textScalePreset,
                  '界面语言',
                  AppLocalePreset.values,
                  c.localePreset,
                  c.selectLocalePreset,
                  (v, selected, tap) => LocalePresetTile(
                    preset: v,
                    selected: selected,
                    onTap: tap,
                  ),
                ),
              ),
              CompactSettingsRow(
                icon: Icons.palette_outlined,
                title: context.tr('主题'),
                trailingLabel: c.themePreset.label,
                onTap: () => choosePreference(
                  context,
                  c.textScalePreset,
                  '主题',
                  AppThemePreset.values,
                  c.themePreset,
                  c.selectThemePreset,
                  (v, selected, tap) => ThemePresetTile(
                    preset: v,
                    selected: selected,
                    onTap: tap,
                  ),
                ),
              ),
              CompactSettingsRow(
                icon: Icons.apps_rounded,
                title: context.tr('应用图标'),
                trailingLabel: c.appIconPreset.displayName,
                onTap: _pickAppIconPreset,
              ),
              CompactSettingsRow(
                key: const ValueKey('settings-chat-background-row'),
                icon: Icons.wallpaper,
                title: context.tr('聊天背景'),
                trailingLabel: AppScope.of(context).chatBackgroundSettings
                    .configFor(Theme.of(context).brightness)
                    .displayName,
                onTap: _openChatBackgroundSettings,
              ),
              CompactSettingsRow(
                icon: Icons.format_size,
                title: context.tr('字体与显示'),
                trailingLabel: [
                  c.textScalePreset.label,
                  if (!c.deps.appearanceSettings.followSystemTextScale)
                    context.tr('固定字号')
                  else if (c.deps.appearanceSettings.displayDensity ==
                      AppDisplayDensity.compact)
                    context.tr('紧凑密度'),
                ].join(' · '),
                onTap: () => AppRouter.openPreferencePicker(
                  context,
                  (_) => FontSettings(
                    initial: c.textScalePreset,
                    density: c.deps.appearanceSettings.displayDensity,
                    follow: c.deps.appearanceSettings.followSystemTextScale,
                    save: c.selectDisplay,
                  ),
                ),
              ),
            ],
          ),
          const SettingsSectionGap(),
          SettingsPanel(
            children: [
              MotionStyleSegmentedSection(
                selected: c.motionStylePreset,
                onSelect: c.selectMotionStylePreset,
              ),
            ],
          ),
          const SettingsSectionGap(),
          SettingsPanel(
            children: [
              SettingsSwitchRow(
                key: const ValueKey('settings-enter-to-send-switch'),
                icon: Icons.keyboard_return_rounded,
                title: context.tr('回车直接发送'),
                subtitle: context.tr('键盘回车键改为发送，关闭则换行'),
                value: c.enterToSend,
                onChanged: c.toggleEnterToSend,
              ),
              SettingsSwitchRow(
                icon: Icons.image_outlined,
                title: context.tr('移动网络下自动加载图片'),
                subtitle: context.tr('关闭后仅在 Wi-Fi 下自动显示缩略图'),
                value: c.autoImages,
                onChanged: c.toggleAutoLoadImagesOnCellular,
              ),
            ],
          ),
        ],
      );
    }
    final permission = c.notificationPermissionStatus;
    return SettingsPageBody(
      children: [
        if (permission != null &&
            permission.required &&
            !permission.granted) ...[
          SettingsPanel(
            children: [
              SettingsActionRow(
                icon: Icons.notifications_off_outlined,
                title: context.tr('开启通知权限'),
                onTap: c.requestPermission,
              ),
            ],
          ),
          const SettingsSectionGap(),
        ],
        SettingsSectionLabel(context.tr('会话切换')),
        SettingsPanel(
          children: [
            SettingsSwitchRow(
              icon: Icons.swap_vert_circle_outlined,
              title: context.tr('会话快速切换'),
              subtitle: context.tr('在会话页边缘显示进行中和最近使用的会话。'),
              value: c.sessionEdgeEnabled,
              onChanged: c.toggleSessionEdge,
            ),
            if (c.supportsSystemOverlay) ...[
              const SettingsItemGap(),
              SettingsSwitchRow(
                icon: Icons.picture_in_picture_alt_outlined,
                title: context.tr('显示在其他应用上层'),
                subtitle: _sessionOverlaySubtitle(context),
                subtitleMaxLines: 4,
                value: c.sessionOverlayStatus?.enabled ?? false,
                onChanged:
                    c.updatingSessionOverlay ||
                        c.sessionOverlayStatus?.supported == false
                    ? null
                    : c.toggleSessionOverlay,
              ),
            ],
          ],
        ),
        const SettingsSectionGap(),
        SettingsSectionLabel(context.tr('提醒')),
        SettingsPanel(
          children: [
            SettingsInfoRow(
              icon: Icons.volume_up_outlined,
              title: context.tr('关键状态提示音'),
              trailing: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  IconButton(
                    tooltip: context.tr('试听通知音'),
                    onPressed: c.previewSoundCue,
                    icon: const Icon(Icons.play_arrow_rounded),
                  ),
                  const SizedBox(width: 12),
                  Switch(
                    value: c.soundCuesEnabled,
                    onChanged: c.toggleSoundCues,
                  ),
                ],
              ),
            ),
            if (defaultTargetPlatform == TargetPlatform.iOS ||
                c.androidLive) ...[
              const SettingsItemGap(),
              SettingsSwitchRow(
                icon: Icons.visibility_off_outlined,
                title: context.tr('锁屏隐藏详情'),
                value: c.hidden ?? false,
                onChanged: c.savingPrivacy || c.hidden == null
                    ? null
                    : c.setPrivacy,
              ),
            ],
            if (c.live.$1) ...[
              const SettingsItemGap(),
              SettingsSwitchRow(
                icon: Icons.dynamic_feed_outlined,
                title: context.tr(c.liveTitle),
                value: c.live.$3,
                onChanged: c.savingLive ? null : c.toggleLive,
              ),
              if (!c.live.$2 || c.livePromotionRestricted)
                SettingsActionRow(
                  icon: Icons.settings_outlined,
                  title: context.tr(
                    !c.androidLive
                        ? '系统已关闭实时活动，点此前往开启'
                        : !c.live.$2
                        ? '前往系统设置开启通知'
                        : '查看通知设置',
                  ),
                  subtitle: c.livePromotionRestricted
                      ? context.tr('系统暂未允许实时更新，仍可在通知栏查看任务进度。')
                      : null,
                  subtitleMaxLines: 4,
                  onTap: c.liveService.openLiveSettings,
                ),
            ],
            const SettingsItemGap(),
            SettingsSwitchRow(
              icon: Icons.shield_moon_outlined,
              title: context.tr('后台保持连接'),
              subtitle: _backgroundGuardSubtitle(context),
              subtitleMaxLines: 4,
              value: c.backgroundGuardStatus?.enabled ?? false,
              onChanged: c.updatingBackgroundGuard
                  ? null
                  : c.toggleBackgroundGuard,
            ),
          ],
        ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) =>
      ListenableBuilder(listenable: c, builder: (context, _) => _page(context));
  Widget _page(BuildContext context) {
    return SettingsScaffold(
      scrollBodyBehindAppBar: true,
      appBar: AppFloatingAppBar(
        title: Text(context.tr(widget.notifications ? '通知与提醒' : '外观与显示')),
      ),
      body: ListenableBuilder(
        listenable: AppScope.of(context).chatBackgroundSettings,
        builder: (context, _) => _buildBody(context),
      ),
    );
  }
}
