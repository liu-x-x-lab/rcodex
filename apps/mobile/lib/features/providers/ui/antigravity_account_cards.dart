part of 'antigravity_account_panel_view.dart';

extension _AccountCards on _AntigravityAccountPanelState {
  Widget _buildPendingLoginCard(
    BuildContext context,
    AntigravityPendingLogin pending,
  ) {
    final colors = Theme.of(context).colorScheme;
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: colors.surfaceContainerLow,
        borderRadius: AppSettingsStyle.controlRadius,
        border: Border.all(color: colors.outlineVariant),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  pending.isNewMode
                      ? AppText.current('正在授权新增账号')
                      : (_c.pendingTargetLabel != null &&
                            _c.pendingTargetLabel!.isNotEmpty)
                      ? '${AppText.current('正在授权登录')} · ${_c.pendingTargetLabel}'
                      : AppText.current('正在授权登录当前账号'),
                  style: Theme.of(
                    context,
                  ).textTheme.labelLarge?.copyWith(fontWeight: FontWeight.w700),
                ),
              ),
              TextButton(
                onPressed: _c.anyBusy
                    ? null
                    : () => unawaited(_c.cancelLogin()),
                child: Text(AppText.current('取消授权')),
              ),
            ],
          ),
          const SizedBox(height: 4),
          Text(
            AppText.current('打开授权页面完成 Google 登录后，将页面显示的授权码或完整回调链接粘贴到下方并提交。'),
            style: Theme.of(
              context,
            ).textTheme.bodySmall?.copyWith(color: colors.onSurfaceVariant),
          ),
          const SizedBox(height: 10),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              OutlinedButton(
                onPressed: () async {
                  final uri = Uri.tryParse(pending.verificationUrl);
                  if (uri != null &&
                      uri.scheme == 'https' &&
                      uri.host == 'accounts.google.com') {
                    final opened = await launchUrl(
                      uri,
                      mode: LaunchMode.externalApplication,
                    );
                    if (!opened && mounted) {
                      _c.reportError(AppText.current('无法打开授权页面，请在浏览器中完成授权。'));
                    }
                  }
                },
                child: Text(AppText.current('打开授权页面')),
              ),
              OutlinedButton(
                onPressed: () => unawaited(
                  Clipboard.setData(
                    ClipboardData(text: pending.verificationUrl),
                  ),
                ),
                child: Text(AppText.current('复制授权链接')),
              ),
            ],
          ),
          const SizedBox(height: 10),
          TextField(
            key: const Key('antigravity-account-pending-label-field'),
            controller: _c.pendingLabelController,
            enabled: !_c.anyBusy && widget.providerEnabled,
            maxLength: 64,
            decoration: InputDecoration(
              labelText: AppText.current('账号备注'),
              hintText: AppText.current('可选：为该账号设置备注（如个人号 / 工作号）'),
              counterText: '',
            ),
          ),
          const SizedBox(height: 10),
          TextField(
            key: const Key('antigravity-account-code-field'),
            controller: _c.codeController,
            enabled: !_c.anyBusy && widget.providerEnabled,
            decoration: InputDecoration(
              labelText: AppText.current('授权码或回调链接'),
              hintText: AppText.current('粘贴授权码或授权落地页链接'),
            ),
          ),
          const SizedBox(height: 10),
          FilledButton(
            key: const Key('antigravity-account-submit-btn'),
            onPressed: _c.anyBusy || !widget.providerEnabled
                ? null
                : () => unawaited(_c.submitCode()),
            child: Text(AppText.current(_c.busy ? '处理中...' : '提交授权码')),
          ),
        ],
      ),
    );
  }

  Widget _buildAccountList(
    BuildContext context,
    AntigravityAccountState state,
    List<AntigravityAccountItem> accounts,
    bool installed,
    bool globalLoggedIn,
  ) {
    final colors = Theme.of(context).colorScheme;
    return Container(
      decoration: BoxDecoration(
        color: colors.surfaceContainerLowest,
        borderRadius: AppSettingsStyle.controlRadius,
        border: Border.all(color: colors.outlineVariant),
      ),
      child: Column(
        children: [
          for (var i = 0; i < accounts.length; i++) ...[
            if (i > 0) Divider(height: 1, color: colors.outlineVariant),
            _buildAccountRow(
              context,
              state: state,
              account: accounts[i],
              installed: installed,
              globalLoggedIn: globalLoggedIn,
            ),
          ],
        ],
      ),
    );
  }

  Widget _buildAccountRow(
    BuildContext context, {
    required AntigravityAccountState state,
    required AntigravityAccountItem account,
    required bool installed,
    required bool globalLoggedIn,
  }) {
    final isActive =
        state.activeAccountId != null &&
        state.activeAccountId!.isNotEmpty &&
        account.id == state.activeAccountId;
    final accLoggedIn = account.resolveLoggedIn(
      globalLoggedIn: globalLoggedIn,
      activeAccountId: state.activeAccountId,
    );
    final isEditing = _c.editingLabelAccountId == account.id;

    final locked =
        _c.anyBusy ||
        !widget.providerEnabled ||
        !installed ||
        _c.pendingLogin != null ||
        _c.editingLabelAccountId != null;
    void login() => unawaited(
      _c.startLogin(
        mode: 'active',
        accountId: account.id,
        initialLabel: account.rawNote,
        targetLabel: account.effectiveLabel,
      ),
    );

    final cooldowns = account.resolveActiveCooldowns();
    final clearingScopeForRow =
        (_c.clearingCooldownKey?.startsWith('${account.id}:') == true)
        ? _c.clearingCooldownKey!.substring(account.id.length + 1)
        : null;
    return Padding(
      key: ValueKey('antigravity-account-row-${account.id}'),
      padding: const EdgeInsets.all(12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (isEditing)
            AccountNoteEditor(
              prefix: 'antigravity-note-${account.id}',
              controller: _c.rowLabelController,
              busy: _c.anyBusy,
              onSave: () => unawaited(_c.saveRowLabel(account.id)),
              onCancel: () => _c.change(() => _c.editingLabelAccountId = null),
            )
          else
            AccountSlotHeader(
              id: account.id,
              name: account.effectiveLabel,
              plan: account.tierName,
              active: isActive,
              loggedIn: accLoggedIn,
              isDefault: account.isDefault,
              cooling: cooldowns.isNotEmpty,
              switchKey: Key('antigravity-account-switch-${account.id}'),
              switching: _c.switchingAccountId == account.id,
              onSwitch: locked
                  ? null
                  : () => unawaited(_c.switchAccount(account.id)),
              login: AccountLoginButton(
                key: Key('antigravity-account-login-${account.id}'),
                onPressed: locked ? null : login,
              ),
              more: AccountActions(
                prefix: 'antigravity-${account.id}',
                loggedIn: accLoggedIn,
                logoutOnly: account.isDefault || state.accounts.length == 1,
                enabled: !locked && account.id.isNotEmpty,
                onAction: (action) {
                  switch (action) {
                    case AccountAction.edit:
                      _c.rowLabelController.text = account.rawNote;
                      _c.change(() => _c.editingLabelAccountId = account.id);
                    case AccountAction.login:
                      login();
                    case AccountAction.refresh:
                      unawaited(_c.refreshQuotas(accountId: account.id));
                    case AccountAction.remove:
                      unawaited(_removeAccount(account));
                    case AccountAction.logout:
                      unawaited(_logout(account));
                  }
                },
              ),
            ),
          if (cooldowns.isNotEmpty) ...[
            const SizedBox(height: 8),
            AccountCooldownBadgeList(
              cooldowns: cooldowns,
              clearingScopeKey: clearingScopeForRow,
              disabled: locked,
              onClearCooldown: (scopeKey) =>
                  unawaited(_c.clearCooldown(account.id, scopeKey)),
            ),
          ],
          AntigravityQuotaRowGrid(
            quota: account.quota,
            quotaCheckedAt: account.quotaCheckedAt,
            loggedIn: accLoggedIn,
            reloginEnabled: !_c.anyBusy && widget.providerEnabled,
          ),
        ],
      ),
    );
  }
}
