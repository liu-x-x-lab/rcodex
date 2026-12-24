import 'dart:async';

import 'package:flutter/material.dart';
import '../state/provider_draft_helpers.dart' show sameProviderConnection;
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../../l10n/app_text.dart';
import '../../../models/antigravity_account.dart';
import '../../../models/auth_config.dart';
import '../../../theme/app_settings_style.dart';
import '../../../widgets/account_cooldown_controls.dart';
import '../../../widgets/account_slot_header.dart';
import '../../../widgets/account_actions.dart';
import '../../../widgets/antigravity_quota_grid.dart';
import '../../../widgets/settings_ui.dart';
import '../state/antigravity_account_controller.dart';

part 'antigravity_account_cards.dart';

/// Antigravity CLI（Google 多账号）OAuth 授权、账号切换、备注维护与同屏额度对比面板。
class AntigravityAccountPanel extends StatefulWidget {
  const AntigravityAccountPanel({
    super.key,
    required this.config,
    required this.providerId,
    required this.repository,
    this.providerEnabled = true,
    this.pendingEnableSave = false,
    this.onAccountChanged,
    this.controller,
    this.hideError = false,
  });

  final AuthConfig config;
  final String providerId;
  final AntigravityRepository repository;
  final bool providerEnabled;
  final bool pendingEnableSave;
  final VoidCallback? onAccountChanged;
  final AntigravityAccountController? controller;
  final bool hideError;

  @override
  State<AntigravityAccountPanel> createState() =>
      _AntigravityAccountPanelState();
}

class _AntigravityAccountPanelState extends State<AntigravityAccountPanel> {
  late AntigravityAccountController _c;

  void _attach() {
    if (widget.controller != null) {
      _c = widget.controller!;
      return;
    }
    _c = AntigravityAccountController(
      config: widget.config,
      providerId: widget.providerId,
      repository: widget.repository,
      providerEnabled: widget.providerEnabled,
      onAccountChanged: () => widget.onAccountChanged?.call(),
    );
    unawaited(_c.refresh(forceRefresh: false));
  }

  @override
  void initState() {
    super.initState();
    _attach();
  }

  @override
  void didUpdateWidget(AntigravityAccountPanel oldWidget) {
    super.didUpdateWidget(oldWidget);
    // 每代控制器只持有一个网关和服务，旧回包不能更新新账号。
    if (oldWidget.controller != widget.controller ||
        oldWidget.providerId != widget.providerId ||
        oldWidget.providerEnabled != widget.providerEnabled ||
        !sameProviderConnection(oldWidget.config, widget.config) ||
        oldWidget.repository != widget.repository) {
      if (oldWidget.controller == null) {
        _c.dispose();
      }
      _attach();
    }
  }

  @override
  void dispose() {
    if (widget.controller == null) {
      _c.dispose();
    }
    super.dispose();
  }

  Future<void> _logout([AntigravityAccountItem? target]) async {
    final current = _c;
    final confirmed = await showSettingsConfirmDialog(
      context: context,
      title: AppText.current('退出登录'),
      destructive: true,
      message: accountRemovalMessage(
        target?.effectiveLabel ?? _c.state?.accountLabel ?? 'Antigravity',
      ),
      confirmLabel: AppText.current('退出'),
      icon: Icons.logout_rounded,
    );
    if (confirmed && mounted && identical(current, _c)) {
      await current.logout(target);
    }
  }

  Future<void> _removeAccount(AntigravityAccountItem target) async {
    final current = _c;
    final confirmed = await showSettingsConfirmDialog(
      context: context,
      title: AppText.current('移除账号'),
      destructive: true,
      message: accountRemovalMessage(target.effectiveLabel),
      confirmLabel: AppText.current('移除'),
      icon: Icons.delete_outline_rounded,
    );
    if (confirmed && mounted && identical(current, _c)) {
      await current.removeAccount(target);
    }
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: _c,
    builder: (context, _) => _panel(context),
  );
  Widget _panel(BuildContext context) {
    final state = _c.state;
    final installed = state?.installed != false;
    final loggedIn = state?.loggedIn == true;
    final accounts = state?.accounts ?? const <AntigravityAccountItem>[];
    final tierName = state?.tierName?.trim();
    final version = state?.version?.trim();
    final disabledNotice = !widget.providerEnabled
        ? AppText.current(
            widget.pendingEnableSave
                ? '启用设置尚未保存，请先点击“保存”后再登录。'
                : 'Antigravity CLI 未启用，请先开启“启用模型服务”并点击保存。',
          )
        : null;
    final locked =
        _c.anyBusy ||
        _c.pendingLogin != null ||
        !widget.providerEnabled ||
        _c.editingLabelAccountId != null;
    final signedInParts = [
      AppText.current('Antigravity 账号已登录'),
      if (tierName != null && tierName.isNotEmpty) tierName,
      if (version != null && version.isNotEmpty) 'v$version',
    ];
    final statusText = !installed
        ? AppText.current('尚未安装 Antigravity CLI，请先安装后再登录。')
        : loggedIn
        ? signedInParts.join(' · ')
        : AppText.current('使用 Google 账号登录 Antigravity CLI。');

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (accounts.isNotEmpty && installed)
          AccountToolbar(
            prefix: 'antigravity',
            count: state!.loggedInCount,
            total: accounts.length,
            refreshing: _c.refreshingQuotaTarget != null,
            onRefresh: locked ? null : () => unawaited(_c.refreshQuotas()),
            onAdd: locked ? null : () => unawaited(_c.startLogin(mode: 'new')),
          ),
        if (accounts.isEmpty || !installed)
          Text(
            statusText,
            style: Theme.of(context).textTheme.bodySmall?.copyWith(
              color: Theme.of(context).colorScheme.onSurfaceVariant,
            ),
          ),
        if ((state?.loggedInCount ?? 0) >= 2) ...[
          const SizedBox(height: 10),
          AutoFailoverToggleRow(
            enabled: state?.autoFailoverEnabled ?? true,
            busy: _c.togglingAutoFailover,
            disabled: locked,
            onChanged: (next) => unawaited(_c.toggleAutoFailover(next)),
          ),
        ],
        if (disabledNotice != null) ...[
          const SizedBox(height: 8),
          SettingsNotice(message: disabledNotice),
        ],
        if (_c.busyWarning != null) ...[
          const SizedBox(height: 8),
          SettingsNotice(
            message: _c.busyWarning!,
            tone: SettingsNoticeTone.warning,
          ),
        ],
        if (_c.pendingLogin != null) ...[
          const SizedBox(height: 12),
          _buildPendingLoginCard(context, _c.pendingLogin!),
        ],
        if (accounts.isNotEmpty) ...[
          const SizedBox(height: 12),
          _buildAccountList(context, state!, accounts, installed, loggedIn),
        ] else if (_c.pendingLogin == null && loggedIn && installed) ...[
          const SizedBox(height: 12),
          TextField(
            key: const Key('antigravity-account-label-field'),
            controller: _c.singleLabelController,
            enabled: !_c.anyBusy && widget.providerEnabled,
            maxLength: 64,
            decoration: InputDecoration(
              labelText: AppText.current('当前账号备注'),
              hintText: AppText.current('可选：当前账号备注（如个人号/工作号）'),
              counterText: '',
            ),
          ),
          const SizedBox(height: 8),
          OutlinedButton(
            key: const Key('antigravity-account-save-label-btn'),
            onPressed: _c.anyBusy || !widget.providerEnabled
                ? null
                : () => unawaited(_c.saveSingleLabel()),
            child: Text(AppText.current('保存备注')),
          ),
        ],
        if (_c.notice != null) ...[
          const SizedBox(height: 8),
          SettingsNotice(message: _c.notice!, tone: SettingsNoticeTone.success),
        ],
        if (!widget.hideError && _c.errorMessage != null) ...[
          const SizedBox(height: 8),
          SettingsNotice(
            message: _c.errorMessage!,
            tone: SettingsNoticeTone.danger,
          ),
        ],
        if (accounts.isEmpty) ...[
          const SizedBox(height: 14),
          _buildFooterActions(installed, loggedIn),
        ],
      ],
    );
  }

  Widget _buildFooterActions(bool installed, bool loggedIn) {
    return Wrap(
      spacing: 8,
      runSpacing: 8,
      children: [
        if (_c.pendingLogin == null)
          FilledButton(
            key: const Key('antigravity-account-login-btn'),
            onPressed: _c.anyBusy || !installed || !widget.providerEnabled
                ? null
                : () => unawaited(_c.startLogin(mode: 'active')),
            child: Text(
              AppText.current(
                _c.busy
                    ? '处理中...'
                    : loggedIn
                    ? '切换账号'
                    : '登录 Google 账号',
              ),
            ),
          ),
        if (_c.pendingLogin == null && loggedIn && installed)
          OutlinedButton(
            key: const Key('antigravity-account-logout-btn'),
            onPressed: _c.anyBusy || !widget.providerEnabled
                ? null
                : () => unawaited(_logout()),
            child: Text(AppText.current('退出账号')),
          ),
      ],
    );
  }
}
