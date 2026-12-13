import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_zxing/flutter_zxing.dart' as zxing;

import '../widgets/app_floating_app_bar.dart';
import '../widgets/settings_scaffold.dart';
import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../models/board_pairing.dart';
import '../models/board_preferences.dart';
import '../services/board_discovery_service.dart';
import '../services/gateway_api.dart';
import '../services/gateway_connection_resolver.dart';
import '../services/gateway_endpoint.dart';
import '../theme/app_theme_tokens.dart';
import '../widgets/app_modal_bottom_sheet.dart';
import '../widgets/app_dialog.dart';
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

class _BoardPairingScreenState extends State<BoardPairingScreen> {
  bool _pairing = false;
  bool _discovering = false;
  bool _loadingPreferences = true;
  bool _savingCity = false;
  BoardPreferencesModel? _preferences;
  String? _message;
  String? _error;

  @override
  void initState() {
    super.initState();
    unawaited(_loadPreferences());
  }

  Future<void> _loadPreferences() async {
    setState(() {
      _loadingPreferences = true;
    });
    try {
      final preferences = await widget.gatewayApi.fetchBoardPreferences(
        widget.config,
      );
      if (!mounted) {
        return;
      }
      setState(() {
        _preferences = preferences;
        _loadingPreferences = false;
      });
    } catch (error) {
      if (!mounted) {
        return;
      }
      setState(() {
        _loadingPreferences = false;
        _error = error.toString().replaceFirst('Exception: ', '');
      });
    }
  }

  Future<void> _handleScan(zxing.Code code) async {
    final value = code.text?.trim();
    if (!mounted || value == null || value.isEmpty || _pairing) {
      return;
    }
    await _pairWithRawValue(value);
  }

  void _handleScannerCreated(Object? controller, Exception? error) {
    if (!mounted || error == null) {
      return;
    }
    setState(() {
      _error = _scannerErrorMessage(error);
    });
  }

  Future<void> _pairWithRawValue(String rawValue) async {
    setState(() {
      _pairing = true;
      _message = null;
      _error = null;
    });

    try {
      final payload = BoardPairingPayload.parse(rawValue);
      await _pairWithPayload(payload);
    } catch (error) {
      if (!mounted) {
        return;
      }
      setState(() {
        _error = error.toString().replaceFirst('Exception: ', '');
      });
    } finally {
      if (mounted) {
        setState(() {
          _pairing = false;
        });
      }
    }
  }

  Future<void> _pairWithPayload(BoardPairingPayload payload) async {
    try {
      final effectiveConfig = await widget.resolver.resolve(widget.config);
      final boardGatewayUrl = GatewayEndpoint.normalizeBaseUrl(
        widget.config.baseUrl,
      );
      final pairing = await widget.gatewayApi.createBoardPairing(
        effectiveConfig,
        payload,
      );

      await widget.gatewayApi.configureBoardPairing(
        payload: payload,
        // Board 不能复用 App 的自动 LAN 选择结果；它所在 WiFi 的可达路径可能不同。
        // 默认写入用户配置的主地址，避免手机能访问 LAN 但小看板访问不到。
        gatewayUrl: boardGatewayUrl,
        boardToken: pairing.token,
      );

      if (!mounted) {
        return;
      }
      setState(() {
        _message = AppText.boardPaired(pairing.name);
      });
    } catch (error) {
      if (!mounted) {
        return;
      }
      setState(() {
        _error = error.toString().replaceFirst('Exception: ', '');
      });
    } finally {
      if (mounted) {
        setState(() {
          _pairing = false;
        });
      }
    }
  }

  Future<void> _discoverBoards() async {
    if (_pairing || _discovering) {
      return;
    }
    setState(() {
      _discovering = true;
      _message = null;
      _error = null;
    });

    try {
      final results = await widget.discoveryService.discover(widget.config);
      if (!mounted) {
        return;
      }
      if (results.isEmpty) {
        setState(() {
          _error = AppText.current(
            '没有找到桌面看板。请确认手机、Gateway 和看板在同一个局域网，并且看板已经连上 WiFi。',
          );
        });
        return;
      }

      if (results.length == 1) {
        setState(() {
          _pairing = true;
        });
        await _pairWithPayload(results.first.payload);
        return;
      }

      _showBoardPicker(results);
    } catch (error) {
      if (!mounted) {
        return;
      }
      setState(() {
        _error = error.toString().replaceFirst('Exception: ', '');
      });
    } finally {
      if (mounted) {
        setState(() {
          _discovering = false;
        });
      }
    }
  }

  void _showBoardPicker(List<BoardDiscoveryResult> results) {
    unawaited(
      showAppModalBottomSheet<void>(
        context: context,
        builder: (context) {
          return SettingsBottomSheetFrame(
            title: context.tr('选择桌面看板'),
            scrollable: false,
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxHeight: 420),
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
                      Navigator.of(context).pop();
                      setState(() {
                        _pairing = true;
                      });
                      unawaited(_pairWithPayload(result.payload));
                    },
                  );
                },
              ),
            ),
          );
        },
      ),
    );
  }

  Future<void> _showWeatherCityDialog() async {
    final controller = TextEditingController(
      text: _preferences?.weather.city ?? '',
    );
    final city = await showDialog<String>(
      context: context,
      builder: (context) {
        return AppDialog(
          icon: Icons.location_city_outlined,
          title: Text(context.tr('天气城市')),
          content: SettingsFormBlock(
            padding: EdgeInsets.zero,
            child: TextField(
              controller: controller,
              autofocus: true,
              textInputAction: TextInputAction.done,
              decoration: InputDecoration(
                labelText: context.tr('城市'),
                hintText: context.tr('例如：杭州'),
              ),
              onSubmitted: (value) => Navigator.of(context).pop(value),
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.of(context).pop(),
              child: Text(context.tr('取消')),
            ),
            TextButton(
              onPressed: () => Navigator.of(context).pop(''),
              child: Text(context.tr('清空')),
            ),
            FilledButton(
              onPressed: () => Navigator.of(context).pop(controller.text),
              child: Text(context.tr('保存')),
            ),
          ],
        );
      },
    );
    controller.dispose();
    if (city == null) {
      return;
    }
    await _saveWeatherCity(city);
  }

  Future<void> _saveWeatherCity(String city) async {
    if (_savingCity) {
      return;
    }
    setState(() {
      _savingCity = true;
      _message = null;
      _error = null;
    });
    try {
      final preferences = await widget.gatewayApi.updateBoardPreferences(
        widget.config,
        weatherCity: city,
      );
      if (!mounted) {
        return;
      }
      setState(() {
        _preferences = preferences;
        _message = preferences.weather.configured
            ? AppText.boardWeatherCitySaved(preferences.weather.displayName)
            : AppText.current('已清空天气城市');
      });
    } catch (error) {
      if (!mounted) {
        return;
      }
      setState(() {
        _error = error.toString().replaceFirst('Exception: ', '');
      });
    } finally {
      if (mounted) {
        setState(() {
          _savingCity = false;
        });
      }
    }
  }

  String _weatherSubtitle(BuildContext context) {
    if (_loadingPreferences) {
      return context.tr('正在读取设置');
    }
    final weather = _preferences?.weather;
    if (weather == null || !weather.configured) {
      return context.tr('未配置，待机屏会显示天气待配置');
    }
    return weather.displayName.isNotEmpty ? weather.displayName : weather.city;
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;

    return SettingsScaffold(
      scrollBodyBehindAppBar: true,
      appBar: AppFloatingAppBar(
        title: Text(context.tr('桌面看板')),
        actions: [
          IconButton(
            tooltip: context.trCompact('查找看板'),
            onPressed: (_pairing || _discovering) ? null : _discoverBoards,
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
              color: Colors.black,
              borderRadius: BorderRadius.circular(24),
            ),
            child: Stack(
              fit: StackFit.expand,
              children: [
                zxing.ReaderWidget(
                  onScan: (code) => unawaited(_handleScan(code)),
                  onControllerCreated: _handleScannerCreated,
                  codeFormat: zxing.Format.qrCode,
                  tryHarder: true,
                  tryDownscale: true,
                  tryRotate: true,
                  scanDelay: const Duration(milliseconds: 450),
                  scanDelaySuccess: const Duration(milliseconds: 900),
                  cropPercent: 0.68,
                  resolution: zxing.ResolutionPreset.medium,
                  lensDirection: zxing.CameraLensDirection.back,
                  showGallery: true,
                  showToggleCamera: false,
                  actionButtonsAlignment: Alignment.bottomRight,
                  actionButtonsBackgroundColor: Colors.black.withValues(
                    alpha: 0.46,
                  ),
                  loading: const ColoredBox(
                    color: Colors.black,
                    child: Center(child: CircularProgressIndicator()),
                  ),
                ),
                Center(
                  child: IgnorePointer(
                    child: Container(
                      width: 220,
                      height: 220,
                      decoration: BoxDecoration(
                        borderRadius: BorderRadius.circular(16),
                        border: Border.all(color: tokens.warning, width: 3),
                      ),
                    ),
                  ),
                ),
                if (_pairing || _discovering)
                  Container(
                    color: Colors.black.withValues(alpha: 0.54),
                    child: Center(
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          const CircularProgressIndicator(),
                          const SizedBox(height: 12),
                          Text(
                            _discovering
                                ? context.tr('正在查找看板...')
                                : context.tr('正在绑定...'),
                            style: const TextStyle(color: Colors.white),
                          ),
                        ],
                      ),
                    ),
                  ),
              ],
            ),
          ),
          const SizedBox(height: 18),
          SettingsNotice(
            icon: Icons.qr_code_scanner_rounded,
            title: context.tr('扫描小看板上的二维码'),
            message: context.tr(
              '扫码后会把当前 Gateway 地址写入看板。扫不到时可以点查找看板，在同一局域网内自动完成绑定。',
            ),
          ),
          const SizedBox(height: 12),
          FilledButton.icon(
            onPressed: (_pairing || _discovering) ? null : _discoverBoards,
            icon: const Icon(Icons.search_rounded),
            label: Text(
              _discovering ? context.tr('正在查找看板') : context.tr('查找看板'),
            ),
          ),
          const SettingsSectionGap(),
          SettingsSectionLabel(context.tr('陪伴信息')),
          SettingsActionRow(
            icon: Icons.location_on_rounded,
            title: context.tr('天气城市'),
            subtitle: _weatherSubtitle(context),
            trailing: _savingCity || _loadingPreferences
                ? const SizedBox(
                    width: 20,
                    height: 20,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : const Icon(Icons.chevron_right_rounded),
            onTap: (_savingCity || _loadingPreferences)
                ? null
                : () => unawaited(_showWeatherCityDialog()),
          ),
          if (_message != null) ...[
            const SizedBox(height: 12),
            SettingsNotice(
              icon: Icons.check_circle_rounded,
              title: context.tr('已保存'),
              message: _message!,
              tone: SettingsNoticeTone.success,
            ),
          ],
          if (_error != null) ...[
            const SizedBox(height: 12),
            SettingsNotice(
              icon: Icons.error_outline_rounded,
              title: context.tr('需要处理'),
              message: _error!,
              tone: SettingsNoticeTone.danger,
            ),
          ],
        ],
      ),
    );
  }
}

String _scannerErrorMessage(Object error) {
  final text = error.toString();
  if (text.contains('Attempt to invoke virtual method') ||
      text.contains('null object reference') ||
      text.contains('BarcodeScanning.getClient')) {
    return AppText.current('扫码组件初始化失败。请点“查找看板”，App 会在局域网内自动找到小看板并完成绑定。');
  }
  if (text.contains('permission') || text.contains('Permission')) {
    return AppText.current('相机权限未开启。请在系统设置里允许 rCodex 使用相机，或使用“查找看板”完成绑定。');
  }
  return AppText.current('扫码暂不可用。请使用“查找看板”完成绑定。');
}
