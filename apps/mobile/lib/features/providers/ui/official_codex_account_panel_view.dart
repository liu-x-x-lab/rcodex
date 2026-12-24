import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../../l10n/app_text.dart';
import '../../../models/auth_config.dart';
import '../../../models/codex_official_account.dart';
import '../../../models/provider_quota_summary.dart';
import '../../../theme/app_settings_style.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/account_cooldown_controls.dart';
import '../../../widgets/account_slot_header.dart';
import '../../../widgets/account_actions.dart';
import '../../../widgets/provider_quota_card.dart';
import '../../../widgets/settings_ui.dart';

import '../state/official_codex_account_controller.dart';
part 'official_codex_quota_section.dart';

class OfficialCodexAccountPanel extends StatefulWidget {
  const OfficialCodexAccountPanel({
    super.key,
    required this.config,
    required this.providerId,
    required this.repository,
    this.providerEnabled = true,
    this.pendingEnableSave = false,
  });
  final AuthConfig config;
  final String providerId;
  final OfficialAccountRepository repository;
  final bool providerEnabled;
  final bool pendingEnableSave;

  @override
  State<OfficialCodexAccountPanel> createState() =>
      _OfficialCodexAccountPanelState();
}

class _OfficialCodexAccountPanelState extends State<OfficialCodexAccountPanel> {
  late OfficialCodexAccountController _c;
  void _initAccount() {
    _c = OfficialCodexAccountController(
      config: widget.config,
      providerId: widget.providerId,
      repository: widget.repository,
      providerEnabled: widget.providerEnabled,
      confirmRemoval: (remove, label) => showSettingsConfirmDialog(
        context: context,
        title: AppText.current(remove ? '移除账号' : '退出登录'),
        message: accountRemovalMessage(label),
        confirmLabel: AppText.current(remove ? '移除' : '退出'),
        icon: remove ? Icons.delete_outline_rounded : Icons.logout_rounded,
        destructive: true,
      ),
    );
  }

  @override
  void initState() {
    super.initState();
    _initAccount();
  }

  @override
  void didUpdateWidget(covariant OfficialCodexAccountPanel oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.providerId != widget.providerId ||
        oldWidget.config != widget.config ||
        oldWidget.repository != widget.repository ||
        oldWidget.providerEnabled != widget.providerEnabled) {
      _c.dispose();
      _initAccount();
    }
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  Widget _buildAccountSlotRow(
    BuildContext context,
    CodexOfficialAccountState state,
    CodexOfficialAccountSlot slot,
  ) {
    final isActive = state.activeAccountId?.isNotEmpty == true
        ? slot.id == state.activeAccountId
        : slot.isActive;
    final accLoggedIn = slot.resolveLoggedIn(
      globalLoggedIn: state.loggedIn,
      activeAccountId: state.activeAccountId,
    );
    final cooldowns = slot.resolveActiveCooldowns();
    final clearingScopeForRow =
        (_c.clearingCooldownKey?.startsWith('${slot.id}:') == true)
        ? _c.clearingCooldownKey!.substring(slot.id.length + 1)
        : null;
    final item = matchCodexRateLimitItem(
      _c.quota.summary?.items ?? const [],
      providerId: widget.providerId,
      slotId: slot.id,
      isDefaultSlot: slot.isDefault,
    );
    void login() => unawaited(_c.startLogin(accountId: slot.id));
    final tokens = context.appThemeTokens;
    return Container(
      margin: const EdgeInsets.only(top: 8),
      decoration: BoxDecoration(
        color: isActive ? tokens.primarySoft : tokens.surface,
        borderRadius: AppSettingsStyle.controlRadius,
      ),
      key: ValueKey('codex-account-row-${slot.id}'),
      padding: const EdgeInsets.all(12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (_c.editing == slot.id)
            AccountNoteEditor(
              prefix: 'codex-note-${slot.id}',
              controller: _c.note,
              busy: _c.anyBusy,
              onSave: () => unawaited(_c.changeAccount('label', slot)),
              onCancel: () => _c.change(() => _c.editing = null),
            )
          else
            AccountSlotHeader(
              id: slot.id,
              name: slot.effectiveLabel,
              plan: slot.planType,
              active: isActive,
              loggedIn: accLoggedIn,
              isDefault: slot.isDefault,
              cooling: cooldowns.isNotEmpty,
              switchKey: Key('codex-account-switch-${slot.id}'),
              switching: _c.switchingAccountId == slot.id,
              onSwitch: _c.locked
                  ? null
                  : () => unawaited(_c.switchAccount(slot.id)),
              login: AccountLoginButton(onPressed: _c.locked ? null : login),
              more: AccountActions(
                prefix: 'codex-${slot.id}',
                loggedIn: accLoggedIn,
                logoutOnly: slot.isDefault || state.accounts.length == 1,
                enabled: !_c.locked && slot.id.isNotEmpty,
                canRefresh: item != null && _c.quota.supported(item),
                onAction: (action) {
                  switch (action) {
                    case AccountAction.edit:
                      _c.note.text = slot.label ?? slot.accountLabel ?? '';
                      _c.change(() => _c.editing = slot.id);
                    case AccountAction.login:
                      login();
                    case AccountAction.refresh:
                      if (item != null) {
                        unawaited(_c.quota.refreshAccount(item));
                      }
                    case AccountAction.remove:
                      unawaited(_c.changeAccount('remove', slot));
                    case AccountAction.logout:
                      unawaited(_c.changeAccount('logout', slot));
                  }
                },
              ),
            ),
          if (cooldowns.isNotEmpty) ...[
            const SizedBox(height: 8),
            AccountCooldownBadgeList(
              cooldowns: cooldowns,
              clearingScopeKey: clearingScopeForRow,
              disabled: _c.locked,
              onClearCooldown: (scopeKey) =>
                  unawaited(_c.clearCooldown(slot.id, scopeKey)),
            ),
          ],
          _buildQuotaSection(
            context,
            slotId: slot.id,
            matched: item,
            isDefaultSlot: slot.isDefault,
            accLoggedIn: accLoggedIn,
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: _c,
    builder: (context, _) => _body(context),
  );
  Widget _body(BuildContext context) {
    final loggedIn = _c.account?['loggedIn'] == true;
    final state = _c.accountState;
    final disabledNotice = !widget.providerEnabled
        ? AppText.current(
            widget.pendingEnableSave
                ? '启用设置尚未保存，请先点击“保存”后再登录。'
                : '官方 Codex 未启用，请先开启“启用模型服务”并点击保存。',
          )
        : null;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (state != null && state.accounts.isNotEmpty)
          AccountToolbar(
            prefix: 'codex',
            count: state.loggedInCount,
            total: state.accounts.length,
            refreshing: _c.quota.refreshing,
            onRefresh: _c.locked
                ? null
                : () {
                    unawaited(_c.refresh());
                    unawaited(_c.quota.load(refresh: true));
                  },
            onAdd: _c.locked ? null : () => unawaited(_c.startLogin(add: true)),
          ),
        if (disabledNotice != null) ...[
          const SizedBox(height: 8),
          SettingsNotice(message: disabledNotice),
        ],
        if (loggedIn &&
            state?.accounts.isNotEmpty != true &&
            _c.account?['email'] != null)
          Text(_c.account!['email'].toString()),
        if (state != null && state.loggedInCount >= 2) ...[
          const SizedBox(height: 10),
          AutoFailoverToggleRow(
            enabled: state.autoFailoverEnabled ?? true,
            busy: _c.togglingAutoFailover,
            disabled: _c.locked,
            onChanged: (next) => unawaited(_c.toggleAutoFailover(next)),
          ),
        ],
        if (state != null && state.accounts.isNotEmpty) ...[
          const SizedBox(height: 10),
          _buildAccountSlotsList(context, state),
        ] else if (loggedIn) ...[
          const SizedBox(height: 10),
          Container(
            width: double.infinity,
            padding: const EdgeInsets.fromLTRB(12, 2, 12, 12),
            decoration: BoxDecoration(
              color: Theme.of(context).colorScheme.surfaceContainerLowest,
              borderRadius: AppSettingsStyle.controlRadius,
              border: Border.all(
                color: Theme.of(context).colorScheme.outlineVariant,
              ),
            ),
            child: _buildQuotaSection(
              context,
              slotId: _c.account?['activeAccountId']?.toString() ?? 'default',
              isDefaultSlot: true,
              accLoggedIn: true,
            ),
          ),
        ],
        if (_c.login != null) ...[
          const SizedBox(height: 12),
          Text(AppText.current('打开授权页面并输入以下代码：')),
          const SizedBox(height: 8),
          SelectableText(_c.login!['userCode']?.toString() ?? ''),
          const SizedBox(height: 12),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              OutlinedButton(
                onPressed: () => unawaited(
                  Clipboard.setData(
                    ClipboardData(text: _c.login!['userCode'].toString()),
                  ),
                ),
                child: Text(AppText.current('复制授权码')),
              ),
              OutlinedButton(
                onPressed: () => _c.openAuthorization(
                  (uri) => launchUrl(uri, mode: LaunchMode.externalApplication),
                ),
                child: Text(AppText.current('打开授权页面')),
              ),
              TextButton(
                onPressed: _c.busy ? null : () => unawaited(_c.cancelLogin()),
                child: Text(AppText.current('取消授权')),
              ),
            ],
          ),
          const SizedBox(height: 12),
          SelectableText(_c.login!['verificationUrl']?.toString() ?? ''),
        ],
        if (_c.error != null) ...[
          const SizedBox(height: 8),
          SettingsNotice(message: _c.error!, tone: SettingsNoticeTone.danger),
        ],
        if (state?.accounts.isNotEmpty != true && _c.login == null)
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              FilledButton(
                onPressed: _c.locked
                    ? null
                    : () => unawaited(
                        loggedIn ? _c.changeAccount('logout') : _c.startLogin(),
                      ),
                child: Text(
                  AppText.current(
                    _c.busy
                        ? '处理中...'
                        : loggedIn
                        ? '退出官方账号'
                        : '登录官方账号',
                  ),
                ),
              ),
            ],
          ),
      ],
    );
  }
}
