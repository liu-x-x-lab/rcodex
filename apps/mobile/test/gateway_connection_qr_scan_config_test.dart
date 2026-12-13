import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_zxing/flutter_zxing.dart' as zxing;
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/board_preferences.dart';
import 'package:remote_vibecoding_mobile/screens/board_pairing_screen.dart';
import 'package:remote_vibecoding_mobile/screens/gateway_connection_qr_scan_screen.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';

void main() {
  test('Gateway 登录扫码使用高分辨率和更宽识别区域', () {
    expect(gatewayQrScanResolution, zxing.ResolutionPreset.high);
    expect(gatewayQrScanCropPercent, 0.82);
    expect(gatewayQrScanGuideSize, 260);
    expect(gatewayQrScanShowNativeOverlay, isFalse);
  });

  final scanners = <String, Widget>{
    'Gateway 登录': const GatewayConnectionQrScanScreen(),
    '看板配对': BoardPairingScreen(
      config: const AuthConfig(
        baseUrl: 'https://example.com',
        username: '',
        token: '',
      ),
      gatewayApi: _BoardApi(),
    ),
  };
  for (final entry in scanners.entries) {
    testWidgets('${entry.key}没有可用相机时仍能从相册选图，取消后可以重试', (tester) async {
      final messenger = tester.binding.defaultBinaryMessenger;
      final calls = <MethodCall>[];
      messenger.setMockMethodCallHandler(
        const MethodChannel('plugins.flutter.io/camera'),
        (call) async => [],
      );
      messenger.setMockMethodCallHandler(
        const MethodChannel('plugins.flutter.io/image_picker'),
        (call) async {
          calls.add(call);
          return null; // 模拟用户取消选图。
        },
      );

      await tester.pumpWidget(MaterialApp(home: entry.value));
      await tester.pump();
      final gallery = find.byIcon(Icons.photo_library);
      await tester.tap(gallery);
      await tester.pump();
      await tester.tap(gallery);
      await tester.pump();

      expect(calls, hasLength(2));
      for (final call in calls) {
        expect(call.method, 'pickImage');
        // image_picker 的平台通道约定：0 为相机，1 为相册。
        expect(call.arguments, containsPair('source', 1));
      }
    });
  }
}

class _BoardApi extends GatewayApi {
  @override
  Future<BoardPreferencesModel> fetchBoardPreferences(
    AuthConfig config,
  ) async => BoardPreferencesModel.fromJson({});
}
