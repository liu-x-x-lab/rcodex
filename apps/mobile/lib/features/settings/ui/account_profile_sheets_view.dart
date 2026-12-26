import 'dart:async';

import 'package:flutter/material.dart';

import '../../../widgets/settings_ui.dart';
import '../../../l10n/app_text.dart';
import '../../../models/account_profile.dart';
import '../../../models/auth_config.dart';
import '../../../theme/app_layout_tokens.dart';
import '../../../widgets/settings_scaffold.dart';
import '../../../widgets/app_floating_app_bar.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/account_avatar.dart';

import '../../../widgets/taskbots/taskbot_avatar.dart';
import '../state/account_profile_editor_controller.dart';
import '../../usage/leaderboard/data/leaderboard_avatar_service.dart';
import '../../usage/leaderboard/data/leaderboard_repository.dart';
import '../../../di/app_scope.dart';
import '../../../routing/app_router.dart';
import '../state/account_image_picker.dart';
export '../state/account_image_picker.dart';

part 'account_profile_route.dart';

class AccountProfileScreen extends StatefulWidget {
  const AccountProfileScreen({
    super.key,
    required this.config,
    required this.initialProfile,
    required this.gatewayApi,
    required this.cacheService,
    required this.store,
    this.pickAlbumImage,
    this.namespaceId,
    this.leaderboardRepository,
    this.leaderboardAvatarService,
  });

  final AuthConfig config;
  final AccountProfileModel initialProfile;
  final GatewayApi gatewayApi;
  final BotAvatarCacheService cacheService;
  final AccountProfileStore store;
  final AccountAlbumImagePicker? pickAlbumImage;
  final String? namespaceId;
  final LeaderboardRepository? leaderboardRepository;
  final LeaderboardAvatarService? leaderboardAvatarService;

  @override
  State<AccountProfileScreen> createState() => _AccountProfileScreenState();
}

class _AccountProfileScreenState extends State<AccountProfileScreen> {
  late AccountProfileEditorController _c;
  void _bind() {
    final deps = context.getInheritedWidgetOfExactType<AppScope>()?.dependencies;
    _c = AccountProfileEditorController(
      config: widget.config,
      gatewayApi: widget.gatewayApi,
      initialProfile: widget.initialProfile,
      cacheService: widget.cacheService,
      store: widget.store,
      pickAlbumImage: widget.pickAlbumImage,
      namespaceId: widget.namespaceId,
      leaderboardRepository:
          widget.leaderboardRepository ?? deps?.leaderboardRepository,
      leaderboardAvatarService:
          widget.leaderboardAvatarService ?? deps?.leaderboardAvatarService,
      complete: (v) => Navigator.pop(context, v),
    );
    _c.start();
  }

  @override
  void initState() {
    super.initState();
    _bind();
  }

  @override
  void didUpdateWidget(covariant AccountProfileScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.config != widget.config ||
        oldWidget.gatewayApi != widget.gatewayApi ||
        oldWidget.store != widget.store ||
        oldWidget.cacheService != widget.cacheService) {
      _c.dispose();
      _bind();
    }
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
    final tokens = context.appThemeTokens;
    return PopScope<AccountProfileModel>(
      canPop: !_c.dirty && !_c.saving && !_c.uploading,
      onPopInvokedWithResult: (didPop, _) async {
        if (!didPop &&
            !_c.saving &&
            !_c.uploading &&
            await confirmDiscardSettings(context) &&
            mounted) {
          Navigator.pop(this.context);
        }
      },
      child: SettingsScaffold(
        appBar: AppFloatingAppBar(
          title: Text(context.tr('个人资料')),
          actions: [
            FilledButton(
              key: const ValueKey('account-display-name-save-button'),
              onPressed: _c.dirty && !_c.saving && !_c.uploading
                  ? _c.submit
                  : null,
              child: Text(context.tr(_c.saving ? '保存中...' : '保存')),
            ),
          ],
        ),
        body: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            if (_c.error != null)
              SettingsNotice(
                tone: SettingsNoticeTone.danger,
                message: _c.error!,
              ),
            Center(
              child: _c.image != null
                  ? ClipOval(
                      child: Image.memory(
                        _c.image!.bytes,
                        width: 76,
                        height: 76,
                        fit: BoxFit.cover,
                        cacheWidth: 228,
                        errorBuilder: (_, _, _) =>
                            const Icon(Icons.broken_image_outlined),
                      ),
                    )
                  : AccountUserAvatar(
                      size: 76,
                      authConfig: widget.config,
                      profileOverride: _c.preview,
                      gatewayApi: widget.gatewayApi,
                      cacheService: widget.cacheService,
                      store: widget.store,
                    ),
            ),
            Center(
              child: Text(
                '@${_c.saved.username}',
                style: TextStyle(color: tokens.textMuted),
              ),
            ),
            const SizedBox(height: 12),
            TextField(
              key: const ValueKey('account-display-name-input'),
              controller: _c.controller,

              maxLength: kMaxAccountDisplayNameLength,
              textInputAction: TextInputAction.done,
              enabled: !_c.saving,
              decoration: InputDecoration(
                labelText: context.tr('显示昵称'),
                hintText: context.tr('输入显示昵称'),
                errorText: _c.validationError,
                filled: true,
                fillColor: tokens.surfaceSoft,
                border: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(
                    AppLayoutTokens.radiusControl,
                  ),
                  borderSide: BorderSide.none,
                ),
              ),
              onChanged: (_) {
                _c.update(() {
                  _c.validationError = null;
                  _c.error = null;
                });
              },
              onSubmitted: (_) => unawaited(_c.submit()),
            ),
            Wrap(
              alignment: WrapAlignment.center,
              spacing: 12,
              children: [
                FilledButton.tonalIcon(
                  key: const ValueKey('account-avatar-upload-button'),
                  onPressed: _c.uploading || _c.saving
                      ? null
                      : () => unawaited(_c.pickImage()),
                  icon: _c.uploading
                      ? const SizedBox.square(
                          dimension: 14,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      : const Icon(Icons.photo_library_outlined, size: 18),
                  label: Text(context.tr('从相册选择')),
                ),
                IconButton(
                  tooltip: context.tr('拍照'),
                  onPressed: _c.uploading || _c.saving
                      ? null
                      : () => _c.pickImage(camera: true),
                  icon: const Icon(Icons.camera_alt_outlined),
                ),
              ],
            ),
            const SizedBox(height: 12),
            SizedBox(
              child: _c.loadingPresets
                  ? const Center(
                      child: Padding(
                        padding: EdgeInsets.all(24),
                        child: CircularProgressIndicator(),
                      ),
                    )
                  : _c.presetError != null && _c.presets.isEmpty
                  ? Center(
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text(_c.presetError!, textAlign: TextAlign.center),
                          const SizedBox(height: 8),
                          TextButton(
                            onPressed: () =>
                                unawaited(_c.loadPresets(forceRefresh: true)),
                            child: Text(context.tr('重试')),
                          ),
                        ],
                      ),
                    )
                  : GridView.builder(
                      shrinkWrap: true,
                      physics: const NeverScrollableScrollPhysics(),
                      itemCount: _c.presets.length,
                      gridDelegate:
                          const SliverGridDelegateWithFixedCrossAxisCount(
                            crossAxisCount: 4,
                            mainAxisSpacing: 10,
                            crossAxisSpacing: 10,
                            mainAxisExtent: 92,
                          ),
                      itemBuilder: (context, index) {
                        final preset = _c.presets[index];
                        final selected =
                            _c.preview.avatarMode == AccountAvatarMode.preset &&
                            _c.selectedPresetId == preset.id;
                        return InkWell(
                          key: ValueKey('account-preset-avatar-${preset.id}'),
                          borderRadius: BorderRadius.circular(12),
                          onTap: _c.saving || _c.uploading
                              ? null
                              : () => _c.update(() {
                                  _c.image = null;
                                  _c.selectedPresetId = preset.id;
                                  _c.preview = _c.preview.copyWith(
                                    avatarMode: AccountAvatarMode.preset,
                                    avatarPresetId: preset.id,
                                    avatarUrl: preset.mediaUrl,
                                  );
                                }),
                          child: Container(
                            padding: const EdgeInsets.all(6),
                            decoration: BoxDecoration(
                              color: selected
                                  ? tokens.primarySoft
                                  : tokens.surfaceSoft,
                              borderRadius: BorderRadius.circular(12),
                            ),
                            child: Column(
                              mainAxisAlignment: MainAxisAlignment.center,
                              children: [
                                Stack(
                                  clipBehavior: Clip.none,
                                  children: [
                                    TaskBotAvatar(
                                      avatar: preset.toAvatarConfig(),
                                      size: 42,
                                      authConfig: widget.config,
                                      gatewayApi: widget.gatewayApi,
                                      cacheService: widget.cacheService,
                                    ),
                                    if (selected)
                                      Positioned(
                                        right: -3,
                                        bottom: -3,
                                        child: Container(
                                          width: 20,
                                          height: 20,
                                          padding: const EdgeInsets.all(2),
                                          decoration: BoxDecoration(
                                            border: Border.fromBorderSide(
                                              BorderSide(
                                                width: 2,
                                                color: tokens.surface,
                                              ),
                                            ),
                                            color: tokens.primary,
                                            shape: BoxShape.circle,
                                          ),
                                          child: Icon(
                                            Icons.check_rounded,
                                            size: 11,
                                            color: Theme.of(
                                              context,
                                            ).colorScheme.onPrimary,
                                          ),
                                        ),
                                      ),
                                  ],
                                ),
                                const SizedBox(height: 4),
                                Text(
                                  preset.name,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: Theme.of(context).textTheme.labelSmall
                                      ?.copyWith(
                                        color: selected
                                            ? tokens.primary
                                            : tokens.textPrimary,
                                        fontWeight: selected
                                            ? FontWeight.w700
                                            : FontWeight.w500,
                                      ),
                                ),
                              ],
                            ),
                          ),
                        );
                      },
                    ),
            ),
          ],
        ),
      ),
    );
  }
}
