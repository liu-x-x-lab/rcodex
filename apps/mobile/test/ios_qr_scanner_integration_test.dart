import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/gateway_connection_qr.dart';
import 'package:remote_vibecoding_mobile/screens/gateway_connection_qr_scan_screen.dart';
import 'package:remote_vibecoding_mobile/widgets/platform_qr_scanner_view.dart';

void main() {
  test('iOS 原生扫码 Swift 文件已完整注册至 AppDelegate 与 Xcode 工程', () {
    expect(File('ios/Runner/IosQrScannerView.swift').existsSync(), isTrue);
    expect(File('ios/Runner/IosQrScannerTools.swift').existsSync(), isTrue);

    final appDelegate = File('ios/Runner/AppDelegate.swift').readAsStringSync();
    expect(
      appDelegate,
      contains('didInitializeImplicitFlutterEngine'),
    );
    expect(appDelegate, contains('rcodex/ios_qr_scanner'));
    expect(appDelegate, contains('IosQrScannerViewFactory'));
    expect(appDelegate, contains('IosQrScannerToolsChannel'));

    final pbxproj = File(
      'ios/Runner.xcodeproj/project.pbxproj',
    ).readAsStringSync();
    for (final fileName in const [
      'IosQrScannerView.swift',
      'IosQrScannerTools.swift',
    ]) {
      expect(
        RegExp('$fileName in Sources \\*/ = \\{isa = PBXBuildFile')
            .hasMatch(pbxproj),
        isTrue,
        reason: '$fileName 缺少 PBXBuildFile 条目',
      );
      expect(
        RegExp('$fileName \\*/ = \\{isa = PBXFileReference').hasMatch(pbxproj),
        isTrue,
        reason: '$fileName 缺少 PBXFileReference 条目',
      );
      expect(
        pbxproj.contains('/* $fileName */,\n') ||
            pbxproj.contains('/* $fileName */,'),
        isTrue,
        reason: '$fileName 缺少 PBXGroup 引用',
      );
      expect(
        pbxproj.contains('/* $fileName in Sources */,'),
        isTrue,
        reason: '$fileName 缺少 PBXSourcesBuildPhase 引用',
      );
    }
  });

  test('非 rCodex 二维码按内容与 1.5s 冷却期去重防抖', () {
    final debouncer = QrInvalidScanDebouncer();
    final t0 = DateTime(2026, 12, 13, 17, 0, 0);

    expect(debouncer.shouldReport('https://example.com', t0), isTrue);
    expect(
      debouncer.shouldReport(
        'https://example.com',
        t0.add(const Duration(milliseconds: 500)),
      ),
      isFalse,
    );
    expect(
      debouncer.shouldReport(
        'https://another.example.com',
        t0.add(const Duration(milliseconds: 700)),
      ),
      isTrue,
    );
    expect(
      debouncer.shouldReport(
        'https://another.example.com',
        t0.add(const Duration(milliseconds: 2300)),
      ),
      isTrue,
    );
  });

  testWidgets('扫码页支持粘贴配对链接、非 rCodex 码防抖提示与后置有效码自动登录', (
    tester,
  ) async {
    var currentNow = DateTime(2026, 12, 13, 17, 10, 0);
    late ValueChanged<String> emitScan;
    GatewayConnectionQrPayload? result;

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
                            now: () => currentNow,
                            scannerBuilder:
                                (_, _, onDetect, _) {
                                  emitScan = onDetect;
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

    // 1) 非法 QR 触发提示且 1.5s 内不重复打断
    emitScan('https://not-rcodex.invalid/qr');
    await tester.pump();
    expect(find.text('这不是 rCodex 连接二维码'), findsOneWidget);

    currentNow = currentNow.add(const Duration(milliseconds: 600));
    emitScan('https://not-rcodex.invalid/qr');
    await tester.pump();

    // 2) 紧接着扫描合法 rCodex 二维码可正常弹出成功结果
    emitScan(
      'rcodex-gateway://login?baseUrl=https%3A%2F%2Fgw.example.com&pairingToken=pair-123&lanBaseUrl=http%3A%2F%2F192.168.1.2%3A8787',
    );
    await tester.pumpAndSettle();
    expect(result, isNotNull);
    expect(result!.baseUrl, 'https://gw.example.com');
    expect(result!.lanBaseUrl, 'http://192.168.1.2:8787');
    expect(result!.pairingToken, 'pair-123');
  });

  testWidgets('粘贴链接弹窗支持解析有效 rcodex-gateway:// 链接', (tester) async {
    GatewayConnectionQrPayload? result;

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
                            scannerBuilder: (_, _, _, _) =>
                                const SizedBox.expand(),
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

    await tester.tap(find.byTooltip('粘贴链接'));
    await tester.pumpAndSettle();

    await tester.enterText(
      find.byType(TextField),
      'rcodex-gateway://login?baseUrl=https%3A%2F%2Fcode.example.com&pairingToken=tok-xyz',
    );
    await tester.tap(find.text('确认登录'));
    await tester.pumpAndSettle();

    expect(result, isNotNull);
    expect(result!.baseUrl, 'https://code.example.com');
    expect(result!.pairingToken, 'tok-xyz');
  });

  testWidgets(
    'iOS 权限拒绝时显示前往系统设置，且保持相册选图与粘贴链接可用',
    variant: TargetPlatformVariant.only(TargetPlatform.iOS),
    (tester) async {
    var settingsOpened = false;
    var pickCallCount = 0;
    const media=MethodChannel('rcodex/media_picker');
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(media,(call) async => [
      {'path':'${Directory.systemTemp.path}/qr-ios-mock.png','fileName':'qr.png','mimeType':'image/png','sizeBytes':3}
    ]);
    addTearDown(()=>tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(media,null));
    const toolsChannel = MethodChannel('rcodex/ios_qr_scanner_tools_test');
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
      toolsChannel,
      (call) async {
        if (call.method == 'openAppSettings') {
          settingsOpened = true;
          return true;
        }
        if (call.method == 'scanImagePath') {
          pickCallCount += 1;
          if (pickCallCount == 1) {
            throw PlatformException(code: 'qr_not_found');
          }
          return 'rcodex-gateway://login?baseUrl=https%3A%2F%2Fimg.example.com&pairingToken=img-tok';
        }
        return null;
      },
    );
    addTearDown(
      () => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
        toolsChannel,
        null,
      ),
    );

    late ValueChanged<PlatformQrScannerState> emitState;
    GatewayConnectionQrPayload? result;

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
                            tools: const PlatformQrScannerTools(
                              channel: toolsChannel,
                            ),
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
        status: PlatformQrScannerStateStatus.permissionDenied,
      ),
    );
    await tester.pump();

    expect(find.text('去设置'), findsOneWidget);
    expect(find.byTooltip('从相册选择'), findsOneWidget);
    expect(find.byTooltip('粘贴链接'), findsOneWidget);

    await tester.tap(find.text('去设置'));
    await tester.pump();
    expect(settingsOpened, isTrue);

    Future<void> pick() async {
      await tester.tap(find.byTooltip('从相册选择'));
      await tester.pump();
      // 原生通道返回的是临时文件，等待异步清理结束再验证扫码结果。
      for (var i = 0; i < 40; i++) {
        await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 10)));
        await tester.pump();
        if (find.text('图片中未识别到二维码').evaluate().isNotEmpty || result != null) break;
      }
    }
    await pick();
    expect(find.text('图片中未识别到二维码'), findsOneWidget);
    await pick();
    await tester.pumpAndSettle();
    expect(result, isNotNull);
    expect(result!.baseUrl, 'https://img.example.com');
    expect(result!.pairingToken, 'img-tok');
  });

  testWidgets(
    'iOS PlatformView 绑定通道后立即调用 syncState 回放状态，且变焦变化 < 0.03 时节流',
    variant: TargetPlatformVariant.only(TargetPlatform.iOS),
    (tester) async {
      // 模拟 UiKitView 平台视图创建与视图通道回调
      const viewsChannel = SystemChannels.platform_views;
      tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
        viewsChannel,
        (call) async {
          if (call.method == 'create') {
            return null;
          }
          return null;
        },
      );
      addTearDown(
        () => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
          viewsChannel,
          null,
        ),
      );

      final scannerController = PlatformQrScannerController();
      addTearDown(scannerController.dispose);
      final states = <PlatformQrScannerState>[];
      final zoomCalls = <double>[];
      var syncCount = 0;

      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: PlatformQrScannerView(
              controller: scannerController,
              onDetect: (_) {},
              onStateChanged: states.add,
            ),
          ),
        ),
      );

      // 挂载测试视图通道处理器并模拟 UiKitView.onPlatformViewCreated(viewId: 42)
      const viewChannel = MethodChannel('rcodex/ios_qr_scanner_42');
      tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
        viewChannel,
        (call) async {
          if (call.method == 'syncState') {
            syncCount += 1;
            return <String, dynamic>{
              'status': 'ready',
              'hasTorch': true,
              'maxZoom': 4.0,
              'torchEnabled': true,
            };
          }
          if (call.method == 'setZoom') {
            final factor =
                ((call.arguments as Map<dynamic, dynamic>)['factor'] as num)
                    .toDouble();
            zoomCalls.add(factor);
            return factor;
          }
          return null;
        },
      );
      addTearDown(
        () => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
          viewChannel,
          null,
        ),
      );

      final uiKitView = tester.widget<UiKitView>(find.byType(UiKitView));
      uiKitView.onPlatformViewCreated?.call(42);
      await tester.pumpAndSettle();

      expect(syncCount, 1);
      expect(states, isNotEmpty);
      expect(states.last.status, PlatformQrScannerStateStatus.ready);
      expect(states.last.hasTorch, isTrue);
      expect(states.last.maxZoom, 4.0);
      expect(scannerController.torchEnabled, isTrue);

      // 变焦变化 < 0.03 时不触发通道；>= 0.03 才发送 setZoom
      final throttler = PlatformQrZoomThrottler();
      throttler.begin(scannerController.zoomFactor);
      for (final scale in const [1.01, 1.02, 1.04, 1.05, 1.08]) {
        final next = throttler.nextZoom(
          scale,
          maxZoom: scannerController.maxZoom,
        );
        if (next != null) {
          await scannerController.setZoom(next);
        }
      }
      expect(zoomCalls, [1.04, 1.08]);
    },
  );
}
