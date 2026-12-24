import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_svg/flutter_svg.dart';

import '../features/auth/state/connection_access.dart';
import '../l10n/app_text.dart';
import '../theme/app_settings_style.dart';
import '../theme/app_theme_tokens.dart';

class CaptchaChallengePanel extends StatelessWidget {
  const CaptchaChallengePanel({
    super.key,
    required this.challenge,
    required this.controller,
    required this.loading,
    required this.onRefresh,
    this.enabled = true,
    this.onSubmitted,
    this.compact = false,
  });

  final AuthCaptchaChallenge? challenge;
  final TextEditingController controller;
  final bool loading;
  final VoidCallback onRefresh;
  final bool enabled;
  final ValueChanged<String>? onSubmitted;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
      builder: (context, constraints) {
        final useStackedLayout =
            constraints.maxWidth <
            360 * MediaQuery.textScalerOf(context).scale(1);
        if (useStackedLayout) {
          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Expanded(child: _CaptchaImageBox(challenge, loading)),
                  const SizedBox(width: 8),
                  _CaptchaRefreshButton(
                    enabled: enabled,
                    loading: loading,
                    onRefresh: onRefresh,
                  ),
                ],
              ),
              const SizedBox(height: 10),
              _CaptchaAnswerField(
                controller: controller,
                enabled: enabled,
                onSubmitted: onSubmitted,
              ),
            ],
          );
        }

        return Row(
          crossAxisAlignment: CrossAxisAlignment.end,
          children: [
            Expanded(
              child: _CaptchaAnswerField(
                controller: controller,
                enabled: enabled,
                onSubmitted: onSubmitted,
              ),
            ),
            SizedBox(width: compact ? 8 : 10),
            SizedBox(
              width: compact ? 108 : 112,
              child: _CaptchaImageBox(challenge, loading),
            ),
            SizedBox(width: compact ? 4 : 6),
            _CaptchaRefreshButton(
              enabled: enabled,
              loading: loading,
              onRefresh: onRefresh,
            ),
          ],
        );
      },
    );
  }
}

class _CaptchaAnswerField extends StatelessWidget {
  const _CaptchaAnswerField({
    required this.controller,
    required this.enabled,
    this.onSubmitted,
  });

  final TextEditingController controller;
  final bool enabled;
  final ValueChanged<String>? onSubmitted;

  @override
  Widget build(BuildContext context) {
    return TextFormField(
      key: const Key('captcha-answer-field'),
      controller: controller,
      enabled: enabled,
      decoration: InputDecoration(
        labelText: context.tr('算术验证'),
        prefixIcon: const Icon(Icons.calculate_outlined),
        counterText: '',
        errorMaxLines: 2,
      ),
      keyboardType: TextInputType.number,
      inputFormatters: [
        FilteringTextInputFormatter.digitsOnly,
        LengthLimitingTextInputFormatter(1),
      ],
      maxLength: 1,
      textInputAction: TextInputAction.done,
      validator: (value) {
        if (!RegExp(r'^[0-9]$').hasMatch((value ?? '').trim())) {
          return context.tr('请输入答案');
        }
        return null;
      },
      onFieldSubmitted: onSubmitted,
    );
  }
}

class _CaptchaImageBox extends StatelessWidget {
  const _CaptchaImageBox(this.challenge, this.loading);

  final AuthCaptchaChallenge? challenge;
  final bool loading;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final captcha = challenge;
    return SizedBox(
      key: const Key('captcha-image-box'),
      height: 52,
      child: DecoratedBox(
        decoration: BoxDecoration(
          color: context.appThemeTokens.surfaceSoft,
          borderRadius: AppSettingsStyle.controlRadius,
        ),
        child: ClipRRect(
          borderRadius: AppSettingsStyle.controlRadius,
          child: loading
              ? const Center(
                  child: SizedBox.square(
                    dimension: 16,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  ),
                )
              : captcha == null
              ? Center(
                  child: Icon(
                    Icons.image_outlined,
                    color: colorScheme.onSurfaceVariant.withValues(alpha: 0.55),
                  ),
                )
              : Padding(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 6,
                    vertical: 3,
                  ),
                  child: SvgPicture.string(
                    captcha.imageSvg,
                    fit: BoxFit.contain,
                  ),
                ),
        ),
      ),
    );
  }
}

class _CaptchaRefreshButton extends StatelessWidget {
  const _CaptchaRefreshButton({
    required this.enabled,
    required this.loading,
    required this.onRefresh,
  });

  final bool enabled;
  final bool loading;
  final VoidCallback onRefresh;

  @override
  Widget build(BuildContext context) {
    return IconButton(
      tooltip: context.tr('刷新验证码'),
      onPressed: enabled && !loading ? onRefresh : null,
      icon: const Icon(Icons.sync_rounded),
    );
  }
}
