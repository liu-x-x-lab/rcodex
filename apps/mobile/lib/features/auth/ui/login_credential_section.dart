import 'dart:async';
import '../../../widgets/field_clear_action.dart';
import 'package:flutter/material.dart';
import '../../../l10n/app_text.dart';
import '../../../theme/app_layout_tokens.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/captcha_challenge_panel.dart';
import '../state/login_controller.dart';

InputDecoration loginInputDecoration(
  BuildContext context, {
  required String labelText,
  String? hintText,
  Widget? suffixIcon,
}) {
  final t = context.appThemeTokens;
  final edge = OutlineInputBorder(
    borderRadius: BorderRadius.circular(14),
    borderSide: BorderSide(color: t.border),
  );
  return InputDecoration(
    filled: true,
    fillColor: t.surface,
    enabledBorder: edge,
    focusedBorder: edge.copyWith(
      borderSide: BorderSide(color: t.primary, width: 1.5),
    ),
    contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 16),
    labelText: labelText,
    hintText: hintText,
    helperMaxLines: 3,
    errorMaxLines: 3,
    suffixIcon: suffixIcon,
  );
}

Widget buildCredentialSection(
  BuildContext context,
  LoginController c,
  FocusNode tokenControllerFocus,
  FocusNode usernameControllerFocus,
  FocusNode passwordControllerFocus,
) {
  final tokens = context.appThemeTokens;
  final monoStyle = Theme.of(context).textTheme.bodyMedium?.copyWith(
    fontFamily: 'monospace',
    fontSize: 13.5,
    color: tokens.textPrimary,
  );

  if (c.mode == AuthMode.token) {
    return TextFormField(
      readOnly: c.submitting,
      key: const ValueKey('login-token-field'),
      focusNode: tokenControllerFocus,
      controller: c.tokenController,
      obscureText: !c.showToken,
      style: monoStyle,
      autocorrect: false,
      enableSuggestions: false,
      textInputAction: TextInputAction.done,
      onFieldSubmitted: (_) {
        if (!c.submitting && c.cooldownSec == 0) {
          unawaited(c.submit());
        }
      },
      decoration: loginInputDecoration(
        context,
        labelText: context.tr('访问令牌'),
        hintText: context.tr('粘贴访问令牌或直登链接'),
        suffixIcon: FieldClearAction(
          c.tokenController,
          tokenControllerFocus,
          token: true,
          enabled: !c.submitting,
          paste: SizedBox(
            width: 44,
            height: 44,
            child: IconButton(
              key: const ValueKey('login-token-paste-btn'),
              tooltip: context.tr('粘贴'),
              onPressed: c.submitting ? null : c.pasteTokenFromClipboard,
              icon: Icon(
                Icons.content_paste_rounded,
                size: 18,
                color: tokens.textSecondary,
              ),
            ),
          ),
          trailing: SizedBox(
            width: 44,
            height: 44,
            child: IconButton(
              key: const ValueKey('login-token-visibility-btn'),
              tooltip: context.tr(c.showToken ? '隐藏访问令牌' : '显示访问令牌'),
              onPressed: () => c.toggleToken(),
              icon: Icon(
                c.showToken
                    ? Icons.visibility_off_outlined
                    : Icons.visibility_outlined,
                size: 18,
                color: tokens.textSecondary,
              ),
            ),
          ),
        ),
      ),
      validator: (value) {
        final valid = LoginController.hasToken(value);
        if (!valid) {
          return context.tr('请输入访问令牌');
        }
        return null;
      },
    );
  }

  return Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      TextFormField(
        readOnly: c.submitting,
        key: const ValueKey('login-username-field'),
        focusNode: usernameControllerFocus,
        controller: c.usernameController,
        decoration: loginInputDecoration(
          context,
          suffixIcon: FieldClearAction(
            c.usernameController,
            usernameControllerFocus,
            enabled: !c.submitting,
          ),
          labelText: context.tr('账号'),
        ),
        textInputAction: TextInputAction.next,
        validator: (value) =>
            value == null || value.trim().isEmpty ? context.tr('请输入账号') : null,
      ),
      const SizedBox(height: AppLayoutTokens.spaceMd),
      TextFormField(
        readOnly: c.submitting,
        key: const ValueKey('login-password-field'),
        focusNode: passwordControllerFocus,
        controller: c.passwordController,
        decoration: loginInputDecoration(
          context,
          labelText: context.tr('密码'),
          suffixIcon: FieldClearAction(
            c.passwordController,
            passwordControllerFocus,
            enabled: !c.submitting,
            trailing: SizedBox(
              width: 44,
              height: 44,
              child: IconButton(
                key: const ValueKey('login-password-visibility-btn'),
                tooltip: context.tr(c.showPassword ? '隐藏密码' : '显示密码'),
                onPressed: () => c.togglePassword(),
                icon: Icon(
                  c.showPassword
                      ? Icons.visibility_off_outlined
                      : Icons.visibility_outlined,
                  size: 18,
                  color: tokens.textSecondary,
                ),
              ),
            ),
          ),
        ),
        obscureText: !c.showPassword,
        textInputAction: c.demoPassword
            ? TextInputAction.done
            : TextInputAction.next,
        onFieldSubmitted: (_) {
          if (c.demoPassword) unawaited(c.submit());
        },
        validator: (value) =>
            value == null || value.trim().isEmpty ? context.tr('请输入密码') : null,
      ),
      if (!c.demoPassword) ...[
        const SizedBox(height: AppLayoutTokens.spaceMd),
        CaptchaChallengePanel(
          challenge: c.captchaChallenge,
          controller: c.captchaController,
          loading: c.loadingCaptcha,
          enabled: !c.submitting,
          onRefresh: () => c.refreshCaptchaNow(),
          onSubmitted: (_) {
            if (!c.submitting && c.cooldownSec == 0) {
              unawaited(c.submit());
            }
          },
        ),
      ],
    ],
  );
}
