import '../features/auth/state/app_shell_controller.dart'
    show LocalStorageService;
import 'dart:async';

import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../models/gateway_connection_qr.dart';
import '../theme/app_motion.dart';
import '../widgets/app_floating_app_bar.dart';
import '../widgets/app_toast.dart';
import '../widgets/login/login_hero.dart';
import '../theme/app_theme_tokens.dart';
import '../widgets/settings_scaffold.dart';
import 'gateway_connection_qr_scan_screen.dart';
import '../routing/app_router.dart';
import '../features/auth/state/login_controller.dart';
import '../features/auth/ui/login_form_sections.dart';

class LoginScreen extends StatelessWidget {
  const LoginScreen({
    super.key,
    required this.storageService,
    required this.onLoginSuccess,
    this.persistAuthConfig = true,
    this.settingsFlow = false,
    AuthService? authService,
  }) : authService = authService ?? const AuthService();

  final LocalStorageService storageService;
  final ValueChanged<AuthConfig> onLoginSuccess;
  final bool persistAuthConfig;
  final bool settingsFlow;
  final AuthService authService;

  // 主登录与添加空间对凭据持久化的要求不同，切换入口时隔离表单和在途请求。
  @override
  Widget build(BuildContext context) =>
      _LoginPage(this, key: ValueKey((settingsFlow, persistAuthConfig)));
}

class _LoginPage extends StatefulWidget {
  const _LoginPage(this.options, {required super.key});
  final LoginScreen options;
  @override
  State<_LoginPage> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<_LoginPage> {
  bool manual = false;
  final _formKey = GlobalKey<FormState>();

  late final LoginController c;
  late final LoginFormSections form;
  @override
  void initState() {
    super.initState();
    c = LoginController(
      authService: widget.options.authService,
      storageService: widget.options.storageService,
      settingsFlow: widget.options.settingsFlow,
      persistAuthConfig: widget.options.persistAuthConfig,
      onLoginSuccess: (config) => widget.options.onLoginSuccess(config),
      validate: () => _formKey.currentState?.validate() ?? false,
      unfocus: () => FocusScope.of(context).unfocus(),
      notice: (text) => AppToast.show(context, text),
    );
    form = LoginFormSections(c, _formKey, _scanGatewayConnection);
  }

  @override
  void dispose() {
    form.dispose();
    c.dispose();
    super.dispose();
  }

  Future<void> _scanGatewayConnection() async {
    final payload =
        await AppRouter.openGatewayQrScan<GatewayConnectionQrPayload>(
          context,
          (_) => const GatewayConnectionQrScanScreen(),
        );
    if (mounted && payload != null) {
      await c.applyScan(payload);
      if (mounted && c.errorMessage != null) setState(() => manual = true);
    }
  }

  @override
  Widget build(BuildContext context) =>
      ListenableBuilder(listenable: c, builder: (context, _) => _page(context));
  Widget _page(BuildContext context) {
    final size = MediaQuery.sizeOf(context);
    final keyboard = MediaQuery.viewInsetsOf(context).bottom > 0;
    final wide =
        !c.settingsFlow && size.width >= 720 && size.height >= 520 && !keyboard;
    final compact = size.width <= 380;
    final expanded = manual || c.settingsFlow;
    final duration = AppMotion.isReduced(context)
        ? Duration.zero
        : const Duration(milliseconds: 200);
    void collapse() {
      FocusScope.of(context).unfocus();
      setState(() => manual = false);
    }

    final back = Align(
      alignment: Alignment.centerLeft,
      child: TextButton.icon(
        onPressed: c.submitting ? null : collapse,
        icon: const Icon(Icons.arrow_back_rounded, size: 18),
        label: Text(context.tr('扫码登录')),
      ),
    );
    return PopScope(
      canPop: !manual || c.settingsFlow,
      onPopInvokedWithResult: (popped, _) {
        if (!popped && !c.submitting) collapse();
      },
      child: SettingsScaffold(
        appBar: c.settingsFlow
            ? AppFloatingAppBar(
                title: Text(context.tr('连接网关')),
                actions: [
                  IconButton(
                    key: const ValueKey('settings-flow-scan-button'),
                    tooltip: context.tr('扫码连接'),
                    onPressed: (c.submitting || c.checkingConnection)
                        ? null
                        : () => unawaited(_scanGatewayConnection()),
                    icon: const Icon(Icons.qr_code_scanner_rounded),
                  ),
                ],
              )
            : null,
        body: SafeArea(
          child: LayoutBuilder(
            builder: (context, bounds) {
              final h = bounds.maxHeight;
              final w = bounds.maxWidth;
              final left = wide ? w * .46 : 0.0;
              final heroHeight = c.settingsFlow || keyboard
                  ? 0.0
                  : wide
                  ? h
                  : manual
                  ? 122.0
                  : (h * .48).clamp(h < 560 ? 200.0 : 340.0, double.infinity);
              return SingleChildScrollView(
                child: ConstrainedBox(
                  constraints: BoxConstraints(minHeight: h),
                  child: Align(
                    alignment: manual && !wide && !c.settingsFlow
                        ? Alignment.topCenter
                        : Alignment.center,
                    // 保持两个槽位和控制器不变，折叠与键盘切换只改变约束。
                    child: Flex(
                      direction: wide ? Axis.horizontal : Axis.vertical,
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        SizedBox(
                          width: wide ? 0 : w,
                          height: manual && !wide && !c.settingsFlow ? 48 : 0,
                          child: manual && !wide && !c.settingsFlow
                              ? back
                              : null,
                        ),
                        SizedBox(
                          width: wide ? left : w,
                          child: AnimatedContainer(
                            duration: duration,
                            curve: Curves.easeOutCubic,
                            height: heroHeight,
                            decoration: BoxDecoration(
                              border: wide
                                  ? Border(
                                      right: BorderSide(
                                        color: context.appThemeTokens.border,
                                        width: .5,
                                      ),
                                    )
                                  : null,
                            ),
                            child: c.settingsFlow
                                ? null
                                : ClipRect(
                                    child: OverflowBox(
                                      minHeight: 0,
                                      maxHeight: double.infinity,
                                      child: SizedBox(
                                        height: keyboard ? 122 : heroHeight,
                                        child: AnimatedOpacity(
                                          duration: duration,
                                          opacity: keyboard ? 0 : 1,
                                          child: LoginHero(
                                            wide: wide,
                                            manual: manual,
                                          ),
                                        ),
                                      ),
                                    ),
                                  ),
                          ),
                        ),
                        SizedBox(
                          width: w - left,
                          child: Padding(
                            padding: EdgeInsets.fromLTRB(
                              compact ? 16 : 24,
                              expanded ? 8 : 0,
                              compact ? 16 : 24,
                              24,
                            ),
                            child: Center(
                              child: ConstrainedBox(
                                key: const ValueKey('login-actions'),
                                constraints: const BoxConstraints(
                                  maxWidth: 392,
                                ),
                                child: Column(
                                  crossAxisAlignment:
                                      CrossAxisAlignment.stretch,
                                  children: [
                                    if (manual && wide) back,
                                    if (expanded)
                                      form.buildLoginForm(context)
                                    else
                                      form.actions(
                                        context,
                                        () => setState(() => manual = true),
                                      ),
                                    if (!c.settingsFlow)
                                      AnimatedSize(
                                        duration: duration,
                                        curve: Curves.easeOutCubic,
                                        child: keyboard
                                            ? const SizedBox.shrink()
                                            : Padding(
                                                padding: const EdgeInsets.only(
                                                  top: 16,
                                                ),
                                                child: form.buildTryDemoEntry(
                                                  context,
                                                ),
                                              ),
                                      ),
                                  ],
                                ),
                              ),
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              );
            },
          ),
        ),
      ),
    );
  }
}
