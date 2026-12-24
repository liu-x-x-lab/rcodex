import '../routing/app_router.dart';
import '../features/settings/state/board_pairing_controller.dart';
import '../widgets/target_controller_state.dart';
import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_zxing/flutter_zxing.dart' as zxing;

import '../widgets/app_floating_app_bar.dart';
import '../widgets/platform_qr_scanner_view.dart';
import '../widgets/settings_scaffold.dart';
import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../theme/app_settings_style.dart';
import '../theme/app_theme_tokens.dart';

import '../widgets/settings_ui.dart';

class BoardPairingScreen extends StatefulWidget {
  const BoardPairingScreen({
    super.key,
    required this.config,
    this.gatewayApi = const GatewayApi(),
    this.resolver = const GatewayConnectionResolver(),
    this.discoveryService = const BoardDiscoveryService(),
  });

  final AuthConfig config;
  final GatewayApi gatewayApi;
  final GatewayConnectionResolver resolver;
  final BoardDiscoveryService discoveryService;

  @override
  State<BoardPairingScreen> createState() => _BoardPairingScreenState();
}

class _BoardPairingScreenState extends State<BoardPairingScreen>
    with TargetControllerState<BoardPairingScreen, BoardPairingController> {
  @override
  Object identityOf(BoardPairingScreen page) =>
      (page.config, page.gatewayApi, page.resolver, page.discoveryService);
  @override
  BoardPairingController createController() => BoardPairingController(
    config: widget.config,
    gatewayApi: widget.gatewayApi,
    resolver: widget.resolver,
    discoveryService: widget.discoveryService,
    choose: _choose,
  );
  Future<BoardDiscoveryResult?> _choose(List<BoardDiscoveryResult> results) =>
      AppRouter.pushPage<BoardDiscoveryResult>(context, (context) {
        return SettingsScaffold(
          appBar: AppFloatingAppBar(title: Text(context.tr('选择桌面看板'))),
          body: Padding(
            padding: const EdgeInsets.all(16),
            child: ListView.separated(
              shrinkWrap: true,
              itemCount: results.length,
              separatorBuilder: (_, _) => const SettingsItemGap(),
              itemBuilder: (context, index) {
                final result = results[index];
                return SettingsActionRow(
                  icon: result.paired
                      ? Icons.link_rounded
                      : Icons.developer_board_rounded,
                  title: result.payload.name ?? 'rCodex Board',
                  subtitle:
                      '${result.payload.boardId}\n${result.payload.boardUrl}',
                  onTap: () {
                    Navigator.of(context).pop(result);
                  },
                );
              },
            ),
          ),
        );
      });
  @override
  Widget buildPage(BuildContext context, BoardPairingController controller) {
    if (widget.config.isDemo) {
      return SettingsScaffold(
        scrollBodyBehindAppBar: true,
        appBar: AppFloatingAppBar(title: Text(context.tr('桌面看板配对'))),
        body: SettingsDemoUnavailableState(
          message: demoUnavailableMessage(),
          actionLabel: context.tr('连接空间'),
          onAction: () {
            Navigator.of(context).popUntil((route) => route.isFirst);
            DemoModeConfig.requestExitDemo();
          },
        ),
      );
    }

    final tokens = context.appThemeTokens;

    return SettingsScaffold(
      scrollBodyBehindAppBar: true,
      appBar: AppFloatingAppBar(
        title: Text(context.tr('桌面看板配对')),
        actions: [
          IconButton(
            tooltip: context.trCompact('查找看板'),
            onPressed: (controller.pairing || controller.discovering)
                ? null
                : controller.discoverBoards,
            icon: const Icon(Icons.search_rounded),
          ),
        ],
      ),
      body: SettingsPageBody(
        children: [
          SettingsSectionLabel(context.tr('看板绑定')),
          Container(
            height: 300,
            clipBehavior: Clip.antiAlias,
            decoration: BoxDecoration(
              color: tokens.surfaceSoft,
              borderRadius: AppSettingsStyle.panelRadius,
            ),
            child: Stack(
              fit: StackFit.expand,
              children: [
                PlatformQrScannerView(
                  onDetect: (raw) => unawaited(controller.handleRawCode(raw)),
                  onStateChanged: controller.handleScannerStateChanged,
                  cropPercent: 0.68,
                  resolution: zxing.ResolutionPreset.medium,
                  showAndroidFlashlight: true,
                ),
                Center(
                  child: Container(
                    width: 220,
                    height: 220,
                    decoration: BoxDecoration(
                      borderRadius: BorderRadius.circular(16),
                      border: Border.fromBorderSide(
                        BorderSide(color: tokens.warning, width: 3),
                      ),
                    ),
                  ),
                ),
                if (controller.pairing || controller.discovering)
                  Container(
                    color: tokens.surface,
                    child: Center(
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          const CircularProgressIndicator(),
                          const SizedBox(height: 12),
                          Text(
                            controller.discovering
                                ? context.tr('正在查找看板...')
                                : context.tr('正在绑定...'),
                            style: TextStyle(color: tokens.textPrimary),
                          ),
                        ],
                      ),
                    ),
                  ),
              ],
            ),
          ),
          const SettingsSectionGap(),
          SettingsSectionLabel(context.tr('扫描小看板上的二维码')),
          const SizedBox(height: 10),
          FilledButton.icon(
            onPressed: (controller.pairing || controller.discovering)
                ? null
                : controller.discoverBoards,
            icon: const Icon(Icons.search_rounded),
            label: Text(
              controller.discovering
                  ? context.tr('正在查找看板')
                  : context.tr('查找看板'),
            ),
          ),
          if (controller.message != null) ...[
            const SizedBox(height: 12),
            SettingsNotice(
              icon: Icons.check_circle_rounded,
              title: context.tr('已保存'),
              message: controller.message!,
              tone: SettingsNoticeTone.success,
            ),
          ],
          if (controller.error != null) ...[
            const SizedBox(height: 12),
            SettingsNotice(
              icon: Icons.error_outline_rounded,
              title: context.tr('需要处理'),
              message: controller.error!,
              tone: SettingsNoticeTone.danger,
            ),
          ],
        ],
      ),
    );
  }
}
