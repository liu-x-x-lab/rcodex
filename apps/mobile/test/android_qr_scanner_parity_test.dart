import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_zxing/flutter_zxing.dart' as zxing;
import 'package:remote_vibecoding_mobile/models/gateway_connection_qr.dart';
import 'package:remote_vibecoding_mobile/screens/gateway_connection_qr_scan_screen.dart';
import 'package:remote_vibecoding_mobile/widgets/platform_qr_scanner_view.dart';

List<Map<String,Object>> _pickedImage(){
 final file=File('${Directory.systemTemp.path}/qr-test-${DateTime.now().microsecondsSinceEpoch}.png')..writeAsBytesSync([1,2,3]);
 return [{'path':file.path,'fileName':'qr.png','sizeBytes':3,'mimeType':'image/png'}];
}

void main() {
  test('Android MainActivity 已注册扫码权限、系统设置与相册通道', () {
    final mainActivity = File(
      'android/app/src/main/kotlin/com/liuwei/remote_vibecoding_mobile/MainActivity.kt',
    ).readAsStringSync();
    expect(mainActivity, contains('rcodex/android_qr_scanner_tools'));
    expect(mainActivity, contains('getCameraPermissionStatus'));
    expect(mainActivity, contains('openAppSettings'));
    expect(mainActivity, contains('rcodex/image_gallery'));
    expect(mainActivity, contains('rcodex/media_picker'));
  });

  group('PlatformQrScannerTools Android 端能力', () {
    const androidToolsChannel = MethodChannel(
      'rcodex/android_qr_scanner_tools_unit',
    );
    const galleryChannel = MethodChannel('rcodex/image_gallery_unit');

    tearDown(() {
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(androidToolsChannel, null);
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(galleryChannel, null);
    });

    test('getCameraPermissionStatus 与 openAppSettings 走 Android 原生通道', () async {
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(androidToolsChannel, (call) async {
            if (call.method == 'getCameraPermissionStatus') {
              return 'denied';
            }
            if (call.method == 'openAppSettings') {
              return true;
            }
            return null;
          });

      const tools = PlatformQrScannerTools(
        androidChannel: androidToolsChannel,
        galleryChannel: galleryChannel,
      );
      expect(await tools.getCameraPermissionStatus(), 'denied');
      expect(await tools.openAppSettings(), isTrue);
    });

    test('pickAndScanImage 取消选图返回 null 且不触发解码', () async {
      MethodCall? capturedCall;
      var decoderCalled = false;
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(galleryChannel, (call) async {
            capturedCall = call;
            return null;
          });

      final tools = PlatformQrScannerTools(
        androidChannel: androidToolsChannel,
        galleryChannel: galleryChannel,
        decodeImagePath: (_, _) async {
          decoderCalled = true;
          return zxing.Code();
        },
      );

      expect(await tools.pickAndScanImage(), isNull);
      expect(capturedCall?.method, 'pickImages');
      expect(capturedCall?.arguments, {
        'maxBytes': 8 * 1024 * 1024, 'maxCount':1,'preserveGif':false,
        'maxSide': 2048,
      });
      expect(decoderCalled, isFalse);
    });

    test('pickAndScanImage 使用高分辨率与强化参数离线解码并清理临时文件', () async {
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(galleryChannel, (call) async {
            return _pickedImage();
          });

      String? tempPathDuringDecode;
      bool? existedDuringDecode;
      zxing.DecodeParams? capturedParams;
      final tools = PlatformQrScannerTools(
        androidChannel: androidToolsChannel,
        galleryChannel: galleryChannel,
        decodeImagePath: (path, params) async {
          tempPathDuringDecode = path;
          existedDuringDecode = await File(path).exists();
          capturedParams = params;
          return zxing.Code(
            isValid: true,
            format: zxing.Format.qrCode,
            text:
                '  rcodex-gateway://login?baseUrl=https%3A%2F%2Fgw.example.com&pairingToken=pair-1  ',
          );
        },
      );

      final result = await tools.pickAndScanImage();
      expect(
        result,
        'rcodex-gateway://login?baseUrl=https%3A%2F%2Fgw.example.com&pairingToken=pair-1',
      );
      expect(tempPathDuringDecode, isNotNull);
      expect(tempPathDuringDecode, endsWith('.png'));
      expect(existedDuringDecode, isTrue);
      expect(await File(tempPathDuringDecode!).exists(), isFalse);
      expect(capturedParams?.format, zxing.Format.qrCode);
      expect(capturedParams?.tryHarder, isTrue);
      expect(capturedParams?.tryRotate, isTrue);
      expect(capturedParams?.tryInverted, isTrue);
      expect(capturedParams?.tryDownscale, isTrue);
      expect(capturedParams?.maxSize, 2048);
    });

    test('pickAndScanImage 在未识别到二维码时抛 PlatformQrImageNotFoundException 且删除临时文件', () async {
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(galleryChannel, (call) async {
            return _pickedImage();
          });

      String? capturedPath;
      final tools = PlatformQrScannerTools(
        androidChannel: androidToolsChannel,
        galleryChannel: galleryChannel,
        decodeImagePath: (path, _) async {
          capturedPath = path;
          return zxing.Code(isValid: false, error: 'No barcode found');
        },
      );

      await expectLater(
        tools.pickAndScanImage(),
        throwsA(isA<PlatformQrImageNotFoundException>()),
      );
      expect(capturedPath, isNotNull);
      expect(await File(capturedPath!).exists(), isFalse);
    });

    test('pickAndScanImage 在图片损坏时抛 StateError 且删除临时文件', () async {
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(galleryChannel, (call) async {
            return _pickedImage();
          });

      String? capturedPath;
      final tools = PlatformQrScannerTools(
        androidChannel: androidToolsChannel,
        galleryChannel: galleryChannel,
        decodeImagePath: (path, _) async {
          capturedPath = path;
          return zxing.Code(
            isValid: false,
            error: 'Failed to decode image',
          );
        },
      );

      await expectLater(tools.pickAndScanImage(), throwsStateError);
      expect(capturedPath, isNotNull);
      expect(await File(capturedPath!).exists(), isFalse);
    });
  });

  group('GatewayConnectionQrScanScreen Android 体验拉齐', () {
    const androidToolsChannel = MethodChannel(
      'rcodex/android_qr_scanner_tools_widget',
    );
    const galleryChannel = MethodChannel('rcodex/image_gallery_widget');

    tearDown(() {
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(androidToolsChannel, null);
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(galleryChannel, null);
    });

    testWidgets('Android 显示从相册选择并覆盖取消、未识别、坏图、非 rCodex 码与成功识别分支', (
      tester,
    ) async {
      var pickAttempt = 0;
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(galleryChannel, (call) async {
            pickAttempt += 1;
            if (pickAttempt == 1) {
              return null;
            }
            return _pickedImage();
          });

      var decodeAttempt = 0;
      final tools = PlatformQrScannerTools(
        androidChannel: androidToolsChannel,
        galleryChannel: galleryChannel,
        decodeImagePath: (_, _) async {
          decodeAttempt += 1;
          switch (decodeAttempt) {
            case 1:
              return zxing.Code(isValid: false);
            case 2:
              return zxing.Code(
                isValid: false,
                error: 'Failed to decode image',
              );
            case 3:
              return zxing.Code(
                isValid: true,
                format: zxing.Format.qrCode,
                text: 'https://example.com/not-rcodex',
              );
            default:
              return zxing.Code(
                isValid: true,
                format: zxing.Format.qrCode,
                text:
                    'rcodex-gateway://login?baseUrl=https%3A%2F%2Fgw.example.com&pairingToken=android-pair-99',
              );
          }
        },
      );

      GatewayConnectionQrPayload? result;
      late ValueChanged<PlatformQrScannerState> emitState;

      await tester.pumpWidget(
        MaterialApp(
          home: Builder(
            builder: (context) => Scaffold(
              body: Center(
                child: ElevatedButton(
                  onPressed: () async {
                    result = await Navigator.of(context)
                        .push<GatewayConnectionQrPayload>(
                          MaterialPageRoute(
                            builder: (_) => GatewayConnectionQrScanScreen(
                              tools: tools,
                              scannerBuilder: (_, _, _, onState) {
                                emitState = onState;
                                return const SizedBox.expand();
                              },
                            ),
                          ),
                        );
                  },
                  child: const Text('open'),
                ),
              ),
            ),
          ),
        ),
      );

      await tester.tap(find.text('open'));
      await tester.pumpAndSettle();
      emitState(
        const PlatformQrScannerState(
          status: PlatformQrScannerStateStatus.ready,
          maxZoom: 4.0,
        ),
      );
      await tester.pump();

      final albumButton = find.widgetWithIcon(
        IconButton,
        Icons.photo_library_outlined,
      );
      expect(albumButton, findsOneWidget);
      expect(find.byTooltip('从相册选择'), findsOneWidget);
      expect(tester.getSize(albumButton).width, greaterThanOrEqualTo(48));
      expect(tester.getSize(albumButton).height, greaterThanOrEqualTo(48));

      Future<void> triggerAlbumPick({bool settle = false}) async {
        await tester.tap(albumButton);
        await tester.pump();
        for (var i = 0; i < 60; i++) {
          if (albumButton.evaluate().isEmpty) {
            break;
          }
          final buttonFinder = find.widgetWithIcon(
            IconButton,
            Icons.photo_library_outlined,
          );
          if (buttonFinder.evaluate().isNotEmpty &&
              tester.widget<IconButton>(buttonFinder).onPressed != null) {
            break;
          }
          await tester.runAsync(
            () => Future<void>.delayed(const Duration(milliseconds: 15)),
          );
          await tester.pump();
        }
        if (settle) {
          await tester.pumpAndSettle();
        }
      }

      // 1) 取消选图：静默返回扫码页
      await triggerAlbumPick();
      expect(find.byTooltip('从相册选择'), findsOneWidget);
      expect(find.text('图片中未识别到二维码'), findsNothing);

      // 2) 图片无二维码
      await triggerAlbumPick();
      expect(find.text('图片中未识别到二维码'), findsOneWidget);

      // 3) 图片无法解码
      await triggerAlbumPick();
      expect(find.text('无法读取所选图片'), findsOneWidget);

      // 4) 非 rCodex 二维码
      await triggerAlbumPick();
      expect(find.text('这不是 rCodex 连接二维码'), findsOneWidget);

      // 5) 有效 rCodex 登录二维码：成功解析并返回
      await triggerAlbumPick(settle: true);
      expect(result, isNotNull);
      expect(result?.baseUrl, 'https://gw.example.com');
      expect(result?.pairingToken, 'android-pair-99');
    });

    testWidgets('Android 相机权限拒绝后支持前往系统设置及回到前台自动重试', (tester) async {
      var settingsOpened = false;
      var permissionStatus = 'denied';

      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(androidToolsChannel, (call) async {
            if (call.method == 'openAppSettings') {
              settingsOpened = true;
              return true;
            }
            if (call.method == 'getCameraPermissionStatus') {
              return permissionStatus;
            }
            return null;
          });

      late ValueChanged<PlatformQrScannerState> emitState;
      final tools = PlatformQrScannerTools(
        androidChannel: androidToolsChannel,
        galleryChannel: galleryChannel,
      );

      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: GatewayConnectionQrScanScreen(
              tools: tools,
              scannerBuilder: (_, _, _, onState) {
                emitState = onState;
                return const SizedBox.expand();
              },
            ),
          ),
        ),
      );

      emitState(
        const PlatformQrScannerState(
          status: PlatformQrScannerStateStatus.permissionDenied,
        ),
      );
      await tester.pump();

      expect(find.text('去设置'), findsOneWidget);
      expect(find.byTooltip('从相册选择'), findsOneWidget);

      await tester.tap(find.text('去设置'));
      await tester.pump();
      expect(settingsOpened, isTrue);

      permissionStatus = 'authorized';
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await tester.pumpAndSettle();

      // 权限恢复后不再停留于拒绝卡片
      expect(find.text('去设置'), findsNothing);
    });
  });
}
