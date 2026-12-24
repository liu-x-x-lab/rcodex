import 'dart:async';
import '../../../widgets/field_clear_action.dart';
import 'package:flutter/material.dart';
import '../../../l10n/app_text.dart';
import '../../../theme/app_layout_tokens.dart';
import '../../../theme/app_motion.dart';
import '../../../theme/app_settings_style.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/app_motion_switcher.dart';
import '../../../widgets/settings_ui.dart';
import '../state/login_controller.dart';
import 'login_credential_section.dart';

class LoginFormSections {
  LoginFormSections(this.c, this._formKey, this._scanGatewayConnection);
  final LoginController c;
  final GlobalKey<FormState> _formKey;
  final Future<void> Function() _scanGatewayConnection;
  final _gatewayAddressControllerFocus = FocusNode();
  final _tokenControllerFocus = FocusNode();
  final _usernameControllerFocus = FocusNode();
  final _passwordControllerFocus = FocusNode();

  void dispose() {
    _gatewayAddressControllerFocus.dispose();
    _tokenControllerFocus.dispose();
    _usernameControllerFocus.dispose();
    _passwordControllerFocus.dispose();
  }

  Widget _buildLegacyFallbackCard(BuildContext context) {
    final tokens = context.appThemeTokens;
    final isDark = Theme.of(context).brightness == Brightness.dark;
    return Container(
      key: const ValueKey('login-token-unsupported-card'),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: tokens.warningSoft,
        borderRadius: AppSettingsStyle.panelRadius,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Icon(Icons.info_outline_rounded, size: 18, color: tokens.warning),
              const SizedBox(width: 10),
              Expanded(
                child: Text(
                  context.tr('当前网关版本较旧，暂不支持令牌登录'),
                  style: Theme.of(context).textTheme.bodySmall?.copyWith(
                    fontWeight: FontWeight.w600,
                    color: tokens.warning,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),
          SizedBox(
            height: 44,
            child: FilledButton.tonal(
              key: const ValueKey('login-fallback-password-btn'),
              style: FilledButton.styleFrom(
                shape: const StadiumBorder(),
                backgroundColor: isDark ? tokens.surfaceRaised : tokens.surface,
                foregroundColor: tokens.textPrimary,
              ),
              onPressed: () => c.switchAuthMode(AuthMode.password),
              child: Text(
                context.tr('改用账号密码登录'),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(
                  fontSize: 13,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildStatusSlot(BuildContext context) {
    Widget child;
    if (c.tokenUnsupported) {
      child = _buildLegacyFallbackCard(context);
    } else if (c.cooldownSec > 0) {
      child = SettingsNotice(
        key: const ValueKey('login-rate-limit-message'),
        message: context.tr('尝试过于频繁，请 ${c.cooldownSec} 秒后重试'),
        tone: SettingsNoticeTone.warning,
      );
    } else if (c.errorMessage != null && !c.demoPassword) {
      child = SettingsNotice(
        key: const ValueKey('login-error-message'),
        message: c.errorMessage!,
        tone: SettingsNoticeTone.danger,
      );
    } else if (c.connectionMessage != null) {
      child = SettingsNotice(
        key: const ValueKey('login-connection-message'),
        message: c.connectionMessage!,
        tone: SettingsNoticeTone.success,
      );
    } else {
      child = const SizedBox.shrink(key: ValueKey('login-no-message'));
    }

    final hasContent =
        c.tokenUnsupported ||
        c.cooldownSec > 0 ||
        c.errorMessage != null ||
        c.connectionMessage != null;

    return AnimatedSize(
      duration: AppMotion.resolve(context, AppMotion.standard),
      curve: AppMotion.stateCurve,
      alignment: Alignment.topCenter,
      child: Padding(
        padding: EdgeInsets.only(top: hasContent ? AppLayoutTokens.spaceMd : 0),
        child: AppMotionSwitcher(duration: AppMotion.standard, child: child),
      ),
    );
  }

  Widget actions(BuildContext context, VoidCallback expand) {
    final t = context.appThemeTokens;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        FilledButton.icon(
          key: const ValueKey('login-scan-primary-card'),
          style: FilledButton.styleFrom(
            minimumSize: const Size(0, 52),
            maximumSize: const Size(double.infinity, 52),
            shape: const StadiumBorder(),
            backgroundColor: t.primary,
            foregroundColor: t.onDarkAction,
          ),
          onPressed: c.submitting ? null : _scanGatewayConnection,
          icon: const Icon(Icons.qr_code_scanner_rounded, size: 19),
          label: Text(context.tr('扫码登录')),
        ),
        const SizedBox(height: 12),
        OutlinedButton(
          style: OutlinedButton.styleFrom(
            minimumSize: const Size(0, 52),
            maximumSize: const Size(double.infinity, 52),
            shape: const StadiumBorder(),
            backgroundColor: t.surface,
            foregroundColor: t.textPrimary,
            side: BorderSide(color: t.border),
          ),
          onPressed: c.submitting ? null : expand,
          child: Text(context.tr('手动连接服务器')),
        ),
      ],
    );
  }

  Widget buildTryDemoEntry(BuildContext context) => Center(
    child: TextButton(
      key: const ValueKey('login-try-demo-btn'),
      onPressed: c.submitting ? null : c.enterDemoMode,
      style: TextButton.styleFrom(
        minimumSize: const Size(0, 44),
        foregroundColor: context.appThemeTokens.textSecondary,
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Flexible(
            child: Text(
              context.tr('体验演示模式'),
              style: const TextStyle(
                fontSize: 13.5,
                fontWeight: FontWeight.w500,
              ),
            ),
          ),
          const Icon(Icons.chevron_right_rounded, size: 16),
        ],
      ),
    ),
  );

  Widget _modes(BuildContext context) {
    final t = context.appThemeTokens;
    final dark = Theme.of(context).brightness == Brightness.dark;
    return Container(
      padding: const EdgeInsets.all(3),
      decoration: BoxDecoration(
        color: dark ? t.surfaceRaised.withValues(alpha: .5) : t.surfaceRaised,
        borderRadius: BorderRadius.circular(12),
      ),
      child: Stack(
        children: [
          Positioned.fill(
            child: AnimatedAlign(
              duration: AppMotion.resolve(context, AppMotion.fast),
              alignment: c.mode == AuthMode.token
                  ? Alignment.centerLeft
                  : Alignment.centerRight,
              child: FractionallySizedBox(
                widthFactor: .5,
                heightFactor: 1,
                child: DecoratedBox(
                  decoration: BoxDecoration(
                    color: dark
                        ? Color.lerp(t.surface, t.primary, .08)
                        : t.surface,
                    borderRadius: BorderRadius.circular(10),
                    border: Border.all(
                      color: t.textPrimary.withValues(alpha: .09),
                      width: .5,
                    ),
                    boxShadow: [
                      BoxShadow(
                        color: t.shadow.withValues(alpha: .07),
                        blurRadius: 4,
                        offset: const Offset(0, 1),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
          Row(
            children: [
              for (final mode in AuthMode.values)
                Expanded(
                  child: Semantics(
                    selected: c.mode == mode,
                    child: TextButton(
                      key: ValueKey(
                        mode == AuthMode.password
                            ? 'login-mode-toggle-btn'
                            : 'login-token-mode',
                      ),
                      style: TextButton.styleFrom(
                        minimumSize: const Size(0, 44),
                        padding: const EdgeInsets.symmetric(horizontal: 4),
                        foregroundColor: c.mode == mode
                            ? t.textPrimary
                            : t.textSecondary,
                      ),
                      onPressed: c.submitting
                          ? null
                          : () {
                              if (mode != c.mode) c.switchAuthMode(mode);
                            },
                      child: Text(
                        context.tr(mode == AuthMode.password ? '账号密码' : '访问令牌'),
                        textAlign: TextAlign.center,
                      ),
                    ),
                  ),
                ),
            ],
          ),
        ],
      ),
    );
  }

  Widget buildLoginForm(BuildContext context) {
    final tokens = context.appThemeTokens;
    final submitDisabled =
        c.submitting ||
        c.cooldownSec > 0 ||
        (c.mode == AuthMode.password && c.loadingCaptcha && !c.demoPassword);
    final readyLabel = c.settingsFlow
        ? context.tr('连接并保存')
        : context.tr('登录并进入');

    return Form(
      key: _formKey,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          TextFormField(
            readOnly: c.submitting,
            focusNode: _gatewayAddressControllerFocus,
            controller: c.gatewayAddressController,
            decoration: loginInputDecoration(
              context,
              labelText: context.tr('Gateway 地址'),
              hintText: 'http://192.168.1.10:8787',
              suffixIcon: FieldClearAction(
                c.gatewayAddressController,
                _gatewayAddressControllerFocus,
                enabled: !c.submitting,
                onClear: c.scheduleCaptchaReload,
                trailing: SizedBox(
                  width: 44,
                  height: 44,
                  child: IconButton(
                    key: const ValueKey('login-check-connection-btn'),
                    tooltip: context.tr('连接自检'),
                    onPressed: (c.submitting || c.checkingConnection)
                        ? null
                        : c.checkConnection,
                    icon: c.checkingConnection
                        ? SizedBox.square(
                            dimension: 16,
                            child: CircularProgressIndicator(
                              strokeWidth: 2,
                              color: tokens.textSecondary,
                            ),
                          )
                        : Icon(
                            Icons.wifi_tethering_rounded,
                            size: 19,
                            color: tokens.textSecondary,
                          ),
                  ),
                ),
              ),
            ).copyWith(counterText: ''),
            keyboardType: TextInputType.url,
            textInputAction: TextInputAction.next,
            maxLength: LoginController.addressLimit,
            onChanged: (_) => c.scheduleCaptchaReload(),
            validator: (value) {
              final address = value?.trim() ?? '';
              if (address.isEmpty) {
                return context.tr('请输入 Gateway 地址');
              }
              try {
                LoginController.normalize(address);
                return null;
              } on FormatException catch (error) {
                return error.message;
              }
            },
          ),
          const SizedBox(height: 14),
          _modes(context),
          const SizedBox(height: 10),
          AnimatedSize(
            duration: AppMotion.resolve(context, AppMotion.standard),
            curve: AppMotion.stateCurve,
            alignment: Alignment.topCenter,
            child: buildCredentialSection(
              context,
              c,
              _tokenControllerFocus,
              _usernameControllerFocus,
              _passwordControllerFocus,
            ),
          ),
          _buildStatusSlot(context),
          const SizedBox(height: AppLayoutTokens.spaceXl),
          SizedBox(
            width: double.infinity,
            height: 52,
            child: FilledButton(
              key: const ValueKey('login-submit-btn'),
              style: FilledButton.styleFrom(
                shape: const StadiumBorder(),
                backgroundColor: tokens.primary,
                foregroundColor: tokens.onDarkAction,
              ),
              onPressed: submitDisabled ? null : c.submit,
              child: AnimatedSwitcher(
                duration: AppMotion.resolve(context, AppMotion.fast),
                child: c.submitting
                    ? Row(
                        key: const ValueKey('login-submitting'),
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          const SizedBox.square(
                            dimension: 17,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          ),
                          const SizedBox(width: AppLayoutTokens.spaceSm),
                          Flexible(
                            child: Text(
                              context.tr('登录中...'),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                        ],
                      )
                    : c.cooldownSec > 0
                    ? Text(
                        key: const ValueKey('login-cooldown'),
                        context.tr('请 ${c.cooldownSec} 秒后重试'),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      )
                    : Row(
                        key: const ValueKey('login-ready'),
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Flexible(
                            child: Text(
                              readyLabel,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                          const SizedBox(width: AppLayoutTokens.spaceSm),
                          const Icon(Icons.arrow_forward_rounded, size: 18),
                        ],
                      ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
