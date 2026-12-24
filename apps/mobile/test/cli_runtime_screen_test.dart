import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/runtime_settings.dart';
import 'package:remote_vibecoding_mobile/screens/cli_runtime_screen.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/theme/app_text_scale.dart';

class _RuntimeTestGateway {
  _RuntimeTestGateway(this.server);

  final HttpServer server;
  int maxProcesses = 16;
  int putCount = 0;
  int checkUpdateCount = 0;
  int codexUpdateCount = 0;
  int piInstallCount = 0;
  bool updateChecked = false;

  static Future<_RuntimeTestGateway> start() async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    final fixture = _RuntimeTestGateway(server);
    unawaited(fixture._serve());
    return fixture;
  }

  AuthConfig get config => AuthConfig(
    baseUrl: 'http://${server.address.address}:${server.port}',
    username: 'tester',
    token: 'test-token',
  );

  List<Map<String, dynamic>> _buildRuntimes() => [
    {
      'id': 'codex',
      'label': 'Codex CLI',
      'installed': true,
      'source': 'managed',
      'version': '1.0.0',
      'latestVersion': updateChecked ? '1.1.0' : null,
      'displayCommand': 'codex',
      'installing': false,
      'canInstall': true,
      'canUpdate': true,
      'canRemove': true,
    },
    {
      'id': 'claude-code',
      'label': 'Claude Code CLI',
      'installed': true,
      'source': 'managed',
      'version': '2.1.0',
      'latestVersion': updateChecked ? '2.1.0' : null,
      'displayCommand': 'claude',
      'installing': false,
      'canInstall': true,
      'canUpdate': true,
      'canRemove': true,
    },
    {
      'id': 'pi-agent',
      'label': 'Pi Coding Agent',
      'installed': false,
      'source': 'missing',
      'latestVersion': updateChecked ? '0.9.0' : null,
      'displayCommand': 'pi',
      'installing': false,
      'canInstall': true,
      'canUpdate': false,
      'canRemove': false,
    },
    {
      'id': 'antigravity',
      'label': 'Antigravity CLI',
      'installed': true,
      'source': 'system',
      'version': '0.5.0',
      'displayCommand': 'antigravity',
      'installing': false,
      'canInstall': false,
      'canUpdate': false,
      'canRemove': false,
    },
    {
      'id': 'deveco-code',
      'label': 'DevEco Code CLI',
      'installed': false,
      'source': 'missing',
      'displayCommand': 'deveco',
      'installing': false,
      'canInstall': false,
      'canUpdate': false,
      'canRemove': false,
      'note': '请通过 DevEco Code 自身渠道安装或更新。',
    },
  ];

  Future<void> _serve() async {
    await for (final req in server) {
      final path = req.uri.path;
      if (path == '/console-api/system/runtime-settings' && req.method == 'GET') {
        await _json(req, HttpStatus.ok, {
          'acpMaxProcesses': maxProcesses,
          'defaultAcpMaxProcesses': 16,
          'minAcpMaxProcesses': 4,
          'maxAcpMaxProcesses': 64,
          'source': putCount > 0 ? 'settings_file' : 'default',
        });
      } else if (path == '/console-api/system/runtime-settings' &&
          req.method == 'PUT') {
        final raw = await utf8.decodeStream(req);
        final decoded = jsonDecode(raw) as Map<String, dynamic>;
        maxProcesses = (decoded['acpMaxProcesses'] as num).toInt();
        putCount += 1;
        await _json(req, HttpStatus.ok, {
          'ok': true,
          'acpMaxProcesses': maxProcesses,
          'defaultAcpMaxProcesses': 16,
          'minAcpMaxProcesses': 4,
          'maxAcpMaxProcesses': 64,
          'source': 'settings_file',
        });
      } else if (path == '/runtimes' && req.method == 'GET') {
        if (req.uri.queryParameters['checkUpdate'] == '1') {
          checkUpdateCount += 1;
          updateChecked = true;
        }
        await _json(req, HttpStatus.ok, {'runtimes': _buildRuntimes()});
      } else if (path == '/runtimes/codex/update' && req.method == 'POST') {
        codexUpdateCount += 1;
        await _json(req, HttpStatus.ok, {
          'ok': true,
          'runtime': {
            'id': 'codex',
            'label': 'Codex CLI',
            'installed': true,
            'source': 'managed',
            'version': '1.1.0',
            'latestVersion': '1.1.0',
            'displayCommand': 'codex',
            'installing': false,
            'canInstall': true,
            'canUpdate': true,
            'canRemove': true,
          },
        });
      } else if (path == '/runtimes/pi-agent/install' && req.method == 'POST') {
        piInstallCount += 1;
        await _json(req, HttpStatus.ok, {
          'ok': true,
          'runtime': {
            'id': 'pi-agent',
            'label': 'Pi Coding Agent',
            'installed': true,
            'source': 'managed',
            'version': '0.9.0',
            'latestVersion': '0.9.0',
            'displayCommand': 'pi',
            'installing': false,
            'canInstall': true,
            'canUpdate': true,
            'canRemove': true,
          },
        });
      } else {
        await _json(req, HttpStatus.notFound, {'error': 'not_found'});
      }
    }
  }

  Future<void> _json(
    HttpRequest req,
    int status,
    Map<String, dynamic> body,
  ) async {
    req.response.statusCode = status;
    req.response.headers.contentType = ContentType.json;
    req.response.headers.set(HttpHeaders.connectionHeader, 'close');
    req.response.write(jsonEncode(body));
    await req.response.close();
  }

  Future<void> close() => server.close(force: true);
}

void main() {
  final previousOverrides = HttpOverrides.current;
  setUpAll(() {
    TestWidgetsFlutterBinding.ensureInitialized();
    HttpOverrides.global = null;
  });
  tearDownAll(() {
    HttpOverrides.global = previousOverrides;
  });

  test('SystemRuntimeSettingsModel 与 ManagedRuntimeStatusModel 解析', () {
    final settings = SystemRuntimeSettingsModel.fromJson({
      'acpMaxProcesses': 24,
      'defaultAcpMaxProcesses': 16,
      'minAcpMaxProcesses': 4,
      'maxAcpMaxProcesses': 64,
      'source': 'settings_file',
    });
    expect(settings.acpMaxProcesses, 24);
    expect(settings.source, 'settings_file');

    final codex = ManagedRuntimeStatusModel.fromJson({
      'id': 'codex',
      'label': 'Codex CLI',
      'installed': true,
      'source': 'managed',
      'version': '1.0.0',
      'latestVersion': '1.1.0',
      'displayCommand': 'codex',
      'canUpdate': true,
    });
    expect(codex.hasAvailableUpdate, isTrue);
    expect(codex.requiresCodexRestartConfirm, isTrue);
  });

  testWidgets('320dp 系统双倍字号下并发上限与 CLI 操作保留独立热区', (tester) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(320, 780);
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    tester.platformDispatcher.textScaleFactorTestValue = 2;
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
    final gateway = await tester.runAsync(_RuntimeTestGateway.start);
    addTearDown(() => tester.runAsync(gateway!.close));
    gateway!.updateChecked = true;
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmCharcoal(),
        builder: (context, child) =>
            AppTextScale.apply(MediaQuery.of(context), 1, child!),
        home: CliRuntimeScreen(
          config: gateway.config,
          gatewayApi: const GatewayApi(requestTimeout: Duration(seconds: 2)),
        ),
      ),
    );
    for (var i = 0; i < 60 && find.text('Codex CLI').evaluate().isEmpty; i++) {
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 20)),
      );
      await tester.pump(const Duration(milliseconds: 16));
    }
    await tester.pumpAndSettle();
    final input = find.byKey(const ValueKey('cli-concurrency-input'));
    expect(MediaQuery.sizeOf(tester.element(input)).width, 320);
    expect(tester.getSize(input).width, greaterThan(120));
    expect(MediaQuery.textScalerOf(tester.element(input)).scale(1), 1.15);
    for (final key in [
      'cli-concurrency-save-button',
      'cli-runtime-update-codex',
      'cli-runtime-install-pi-agent',
    ]) {
      final button = find.byKey(ValueKey(key));
      await tester.ensureVisible(button);
      await tester.pumpAndSettle();
      expect(tester.getSize(button).height, inInclusiveRange(44, 48));
      expect(tester.getSize(button).width, inInclusiveRange(44, 112));
      final face = find
          .descendant(of: button, matching: find.byType(Material))
          .first;
      expect(tester.getSize(face).height, inInclusiveRange(36, 40));
    }
    for (final size in const [Size(320,640),Size(390,844),Size(760,780),Size(840,680)]) {
      tester.view.physicalSize = size;
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
    }
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(seconds: 11));
  });

  testWidgets('CliRuntimeScreen 支持并发上限校验保存、检查更新与 Codex 确认升级', (tester) async {
    final gateway = await tester.runAsync(_RuntimeTestGateway.start);
    addTearDown(() => tester.runAsync(gateway!.close));

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: CliRuntimeScreen(
          config: gateway!.config,
          gatewayApi: const GatewayApi(requestTimeout: Duration(seconds: 2)),
        ),
      ),
    );
    for (var i = 0; i < 60; i++) {
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 20)),
      );
      await tester.pump(const Duration(milliseconds: 16));
      if (find.byKey(const ValueKey('cli-concurrency-input')).evaluate().isNotEmpty &&
          find.text('Codex CLI').evaluate().isNotEmpty) {
        break;
      }
    }
    await tester.pumpAndSettle();

    expect(find.text('Codex CLI'), findsOneWidget);
    expect(find.text('Claude Code CLI'), findsOneWidget);
    expect(find.text('Pi Coding Agent'), findsOneWidget);
    await tester.scrollUntilVisible(
      find.text('DevEco Code CLI'),
      200,
      scrollable: find.byType(Scrollable).first,
    );
    expect(find.text('Antigravity CLI'), findsOneWidget);
    expect(find.text('DevEco Code CLI'), findsOneWidget);

    // 越界校验应阻断请求
    final input = find.byKey(const ValueKey('cli-concurrency-input'));
    await tester.ensureVisible(input);
    await tester.enterText(input, '99');
    final saveBtn = find.byKey(const ValueKey('cli-concurrency-save-button'));
    await tester.ensureVisible(saveBtn);
    await tester.tap(saveBtn);
    await tester.pump();
    expect(gateway.putCount, 0);

    // 选择快捷档位 24 并保存
    final preset24 = find.byKey(const ValueKey('cli-concurrency-preset-24'));
    await tester.ensureVisible(preset24);
    await tester.tap(preset24);
    await tester.pump();
    await tester.ensureVisible(saveBtn);
    await tester.tap(saveBtn);
    for (var i = 0; i < 40 && gateway.putCount == 0; i++) {
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 20)),
      );
      await tester.pump(const Duration(milliseconds: 16));
    }
    await tester.pumpAndSettle();
    expect(gateway.putCount, 1);
    expect(gateway.maxProcesses, 24);

    // 检查更新后显示 Codex 更新与 Pi 安装入口
    final checkBtn = find.byKey(const ValueKey('cli-runtime-check-updates-button'));
    await tester.ensureVisible(checkBtn);
    await tester.tap(checkBtn);
    for (var i = 0; i < 40 && find.text('1.0.0 → 1.1.0').evaluate().isEmpty; i++) {
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 20)),
      );
      await tester.pump(const Duration(milliseconds: 16));
    }
    await tester.pumpAndSettle();
    expect(gateway.checkUpdateCount, 1);
    expect(find.text('1.0.0 → 1.1.0'), findsOneWidget);

    // 点击更新 Codex 应弹出确认框，确认后才执行更新
    final codexUpdateBtn = find.byKey(const ValueKey('cli-runtime-update-codex'));
    await tester.ensureVisible(codexUpdateBtn);
    await tester.tap(codexUpdateBtn);
    await tester.pumpAndSettle();
    expect(find.text('更新 Codex CLI'), findsOneWidget);
    expect(gateway.codexUpdateCount, 0);

    await tester.tap(find.text('继续更新'));
    for (var i = 0; i < 40 && find.text('1.1.0').evaluate().isEmpty; i++) {
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 20)),
      );
      await tester.pump(const Duration(milliseconds: 16));
    }
    await tester.pumpAndSettle();
    expect(gateway.codexUpdateCount, 1);
    expect(find.text('1.1.0'), findsOneWidget);

    // 点击安装 Pi Coding Agent
    final piInstallBtn = find.byKey(const ValueKey('cli-runtime-install-pi-agent'));
    await tester.ensureVisible(piInstallBtn);
    await tester.tap(piInstallBtn);
    for (var i = 0; i < 40 && find.text('0.9.0').evaluate().isEmpty; i++) {
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 20)),
      );
      await tester.pump(const Duration(milliseconds: 16));
    }
    await tester.pumpAndSettle();
    expect(gateway.piInstallCount, 1);
    expect(find.text('0.9.0'), findsOneWidget);

    // 释放空闲 HTTP keep-alive 计时器
    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(seconds: 11));
  });
}
