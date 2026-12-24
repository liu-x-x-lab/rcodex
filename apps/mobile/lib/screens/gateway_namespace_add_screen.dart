import '../routing/app_router.dart';
import '../features/auth/state/gateway_namespace_add_controller.dart';
import '../widgets/target_controller_state.dart';
import 'dart:async';

import '../widgets/field_clear_action.dart';
import 'package:flutter/material.dart';

import '../widgets/app_floating_app_bar.dart';
import '../widgets/settings_scaffold.dart';
import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../models/gateway_connection_qr.dart';
import '../widgets/settings_ui.dart';
import '../widgets/settings_surface.dart';
import 'gateway_connection_qr_scan_screen.dart';
import 'login_screen.dart';

class GatewayNamespaceAddScreen extends StatefulWidget {
  const GatewayNamespaceAddScreen({
    super.key,
    required this.namespaceRepository,
    required this.storageService,
    AuthService? authService,
  }) : authService = authService ?? const AuthService();

  final GatewayNamespaceRepository namespaceRepository;
  final LocalStorageService storageService;
  final AuthService authService;

  @override
  State<GatewayNamespaceAddScreen> createState() =>
      _GatewayNamespaceAddScreenState();
}

class _GatewayNamespaceAddScreenState extends State<GatewayNamespaceAddScreen>
    with
        TargetControllerState<
          GatewayNamespaceAddScreen,
          GatewayNamespaceAddController
        > {
  @override
  Object identityOf(GatewayNamespaceAddScreen page) =>
      (page.namespaceRepository, page.storageService, page.authService);
  @override
  GatewayNamespaceAddController createController() =>
      GatewayNamespaceAddController(
        namespaceRepository: widget.namespaceRepository,
        authService: widget.authService,
      );
  final _nameControllerFocus = FocusNode();
  final TextEditingController _nameController = TextEditingController();
  @override
  void dispose() {
    _nameControllerFocus.dispose();
    _nameController.dispose();
    super.dispose();
  }

  bool _scanning = false;
  Future<void> _scanAndAdd() async {
    final controller = this.controller;
    if (_scanning || controller.submitting) return;
    _scanning = true;
    GatewayConnectionQrPayload? payload;
    try {
      payload = await AppRouter.pushPage<GatewayConnectionQrPayload>(
        context,
        (_) => const GatewayConnectionQrScanScreen(),
      );
    } finally {
      _scanning = false;
    }
    if (!mounted || !controller.active || payload == null) return;

    if (_nameController.text.trim().isEmpty) {
      final suggestedName = payload.name?.trim();
      _nameController.text = suggestedName == null || suggestedName.isEmpty
          ? Uri.parse(payload.baseUrl).host
          : suggestedName;
    }

    await _add(payload);
  }

  Future<void> _add([GatewayConnectionQrPayload? payload]) async {
    final controller = this.controller;
    final result = await controller.add(
      name: _nameController.text,
      payload: payload,
      login: () => AppRouter.pushPage<AuthConfig>(
        context,
        (loginContext) => LoginScreen(
          storageService: widget.storageService,
          persistAuthConfig: false,
          settingsFlow: true,
          onLoginSuccess: (config) {
            Navigator.of(loginContext).pop(config);
          },
        ),
      ),
    );
    if (mounted && controller.active && result != null) {
      Navigator.of(context).pop(result);
    }
  }

  @override
  Widget buildPage(
    BuildContext context,
    GatewayNamespaceAddController controller,
  ) {
    return SettingsDraftGuard(
      busy: controller.submitting,
      changes: _nameController,
      dirty: () => _nameController.text.isNotEmpty,
      child: SettingsScaffold(
        scrollBodyBehindAppBar: true,
        appBar: AppFloatingAppBar(title: Text(context.tr('添加空间'))),
        body: SettingsPageBody(
          children: [
            SettingsSectionLabel(context.tr('空间')),
            SettingsSurface(
              padding: EdgeInsets.zero,
              child: SettingsFormBlock(
                child: TextField(
                  key: const ValueKey('new-namespace-name-field'),
                  focusNode: _nameControllerFocus,
                  controller: _nameController,
                  enabled: !controller.submitting,
                  scrollPadding: const EdgeInsets.only(bottom: 72),
                  textInputAction: TextInputAction.done,
                  maxLength: 40,
                  decoration: InputDecoration(
                    suffixIcon: FieldClearAction(
                      _nameController,
                      _nameControllerFocus,
                    ),
                    labelText: context.tr('空间名称'),
                    hintText: context.tr('例如：家庭电脑'),
                  ),
                ),
              ),
            ),
            if (controller.errorMessage != null) ...[
              const SizedBox(height: 10),
              SettingsNotice(
                message: controller.errorMessage!,
                tone: SettingsNoticeTone.danger,
              ),
            ],
            const SettingsSectionGap(),
            SettingsSectionLabel(context.tr('连接方式')),
            SettingsPanel(
              children: [
                SettingsActionRow(
                  icon: Icons.qr_code_scanner_rounded,
                  title: context.tr('扫描二维码添加'),
                  enabled: !controller.submitting,
                  loading: controller.submitting,
                  onTap: () => unawaited(_scanAndAdd()),
                ),
                const SettingsItemGap(),
                SettingsActionRow(
                  icon: Icons.password_rounded,
                  title: context.tr('手动输入地址登录'),
                  enabled: !controller.submitting,
                  onTap: () => unawaited(_add()),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
