part of '../../../screens/settings_screen.dart';

extension on _SettingsScreenState {
  Widget _content(BuildContext context) {
    final statusTone = _statusTone();
    final tokens = context.appThemeTokens;
    final profile = _c.accountProfileStore.profileFor(_c.config);
    final profileSupported = _c.accountProfileStore.isSupportedFor(_c.config);
    final count =
        _c.deps.agentProviderRepository
            .peek(_c.namespace.id, _c.config)
            ?.where((p) => p.enabled)
            .length ??
        0;
    void unavailable() => AppToast.show(context, context.tr('当前服务端暂不支持在线修改资料'));
    return SettingsScaffold(
      scrollBodyBehindAppBar: true,
      appBar: AppFloatingAppBar(title: Text(context.tr('设置'))),
      body: SettingsPageBody(
        children: [
          CompactSettingsWorkspaceCard(
            avatar: AccountUserAvatar(
              size: 48,
              authConfig: _c.config,
              store: _c.accountProfileStore,
            ),
            name: profile.effectiveDisplayName,
            username: _c.config.isDemo
                ? DemoModeConfig.demoUsername
                : profile.username,
            workspaceName: _c.config.isDemo
                ? context.tr('演示空间')
                : _c.namespace.name,
            editable: profileSupported,
            status: SettingsSummary(
              _c.config.isDemo ? context.tr('演示') : _statusPillLabel(),
              key: const ValueKey('settings-workspace-status-pill'),
              tone: _c.config.isDemo
                  ? CompactSettingsStatusTone.ok
                  : statusTone,
            ),
            onAvatar: profileSupported ? _openProfile : unavailable,
            onEdit: profileSupported ? _openProfile : unavailable,
            onSpace: _c.config.isDemo ? _exitDemoMode : _openGatewayConnection,
          ),
          const SettingsSectionGap(),
          SettingsSectionLabel(context.tr('模型与扩展')),
          SettingsPanel(
            children: [
              CompactSettingsRow(
                icon: Icons.hub_outlined,
                title: context.tr('模型服务'),
                trailingLabel: count == 0
                    ? null
                    : AppText.isCurrentEnglish
                    ? '$count'
                    : '$count 个',
                onTap: () async {
                  await _openAgentProviders();
                  if (mounted) _c.update(() {});
                },
              ),
              CompactSettingsRow(
                key: const ValueKey('settings-provider-quota-row'),
                icon: Icons.account_balance_wallet_outlined,
                title: context.trCompact('模型额度'),
                onTap: () => unawaited(
                  _push(ProviderQuotaSummaryScreen(config: _c.config)),
                ),
              ),
              CompactSettingsRow(
                icon: Icons.extension_outlined,
                title: context.tr('扩展能力'),
                onTap: () => unawaited(_openCodexExtensions()),
              ),
            ],
          ),
          const SettingsSectionGap(),
          SettingsSectionLabel(context.trCompact('智能与协作')),
          SettingsPanel(
            children: [
              CompactSettingsRow(
                key: const ValueKey('settings-memory-center-row'),
                icon: Icons.auto_awesome_motion_outlined,
                title: context.trCompact('记忆中心'),
                onTap: () =>
                    unawaited(_push(MemoryCenterScreen(config: _c.config))),
              ),
              CompactSettingsRow(
                icon: Icons.schedule_rounded,
                title: context.trCompact('定时任务'),
                onTap: () => _push(
                  SchedulesScreen(
                    repository: ScheduleRepository(
                      config: _c.config,
                      namespaceId: _c.namespace.id,
                    ),
                  ),
                ),
              ),
            ],
          ),
          const SettingsSectionGap(),
          SettingsSectionLabel(context.tr('体验与安全')),
          SettingsPanel(
            children: [
              CompactSettingsRow(
                icon: Icons.palette_outlined,
                title: context.tr('外观与显示'),
                trailingLabel: _c.deps.appearanceSettings.themePreset.label,
                onTap: () async {
                  await _push(const ExperiencePreferencesScreen());
                  if (mounted) _c.update(() {});
                },
              ),
              CompactSettingsRow(
                icon: Icons.notifications_none_rounded,
                title: context.tr('通知与提醒'),
                trailingLabel: _c.permissionMissing ? context.tr('未开启') : null,
                trailingTone: CompactSettingsStatusTone.relay,
                onTap: () async {
                  await _push(
                    const ExperiencePreferencesScreen(notifications: true),
                  );
                  if (mounted) await _c.readPermission();
                },
              ),
              CompactSettingsRow(
                icon: Icons.verified_user_outlined,
                title: context.tr('自动授权'),
                onTap: _openApprovalRules,
              ),
              CompactSettingsRow(
                key: const ValueKey('settings-leaderboard-privacy-row'),
                icon: Icons.emoji_events_outlined,
                title: context.tr('匿名统计与排行榜'),
                onTap: _openLeaderboardSettings,
              ),
            ],
          ),
          const SettingsSectionGap(),
          SettingsSectionLabel(context.tr('系统与关于')),
          SettingsPanel(
            children: [
              if (!_c.config.isDemo)
                GatewayProxyRow(
                  key: ValueKey(_c.config),
                  config: _c.config,
                  open: _push,
                ),
              CompactSettingsRow(
                key: const ValueKey('settings-storage-cache-action'),
                icon: Icons.storage_rounded,
                title: context.trCompact('存储与缓存'),

                trailingLabel: _c.cacheCompactTrailing(),
                onTap: () => unawaited(_openCacheManagement()),
              ),
              ListenableBuilder(
                listenable: _c.deps.appUpdate,
                builder: (context, _) {
                  final update = _c.deps.appUpdate;
                  String? trailing = _c.appVersion;
                  CompactSettingsStatusTone? tone;
                  if (update.isDownloading) {
                    final pct = update.progress == null
                        ? null
                        : (update.progress! * 100).round();
                    trailing = pct == null ? context.tr('正在下载更新') : '$pct%';
                    tone = CompactSettingsStatusTone.ok;
                  } else if (update.isReadyToInstall) {
                    trailing = context.tr('待安装');
                    tone = CompactSettingsStatusTone.ok;
                  } else if (update.isAndroid &&
                      (update.appStatus?.hasUpdate == true ||
                          update.appStatus?.forceUpgrade == true)) {
                    trailing = context.tr('有新版本');
                    tone = CompactSettingsStatusTone.ok;
                  }
                  return CompactSettingsRow(
                    icon: Icons.system_update_alt_rounded,
                    title: context.tr('关于 rCodex'),

                    trailingLabel: trailing,
                    trailingTone: tone,
                    onTap: () => unawaited(_openVersionUpgrade()),
                  );
                },
              ),
            ],
          ),
          const SettingsSectionGap(),
          Material(
            color: _c.config.isDemo ? tokens.primarySoft : tokens.surface,
            borderRadius: BorderRadius.circular(18),
            clipBehavior: Clip.antiAlias,
            child: InkWell(
              key: ValueKey(
                _c.config.isDemo
                    ? 'settings-exit-demo-card'
                    : 'settings-remove-namespace-button',
              ),
              onTap: _c.config.isDemo
                  ? _exitDemoMode
                  : _c.removingNamespace
                  ? null
                  : _confirmRemoveNamespace,
              child: Container(
                alignment: Alignment.center,
                constraints: const BoxConstraints(minHeight: 50),
                child: Text(
                  context.tr(
                    _c.config.isDemo
                        ? '退出演示并连接空间'
                        : _c.removingNamespace
                        ? '正在退出…'
                        : '退出当前空间',
                  ),
                  style: TextStyle(
                    color: _c.config.isDemo ? tokens.primary : tokens.danger,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
