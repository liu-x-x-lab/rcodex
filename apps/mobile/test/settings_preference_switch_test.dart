import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/di/app_scope.dart';
import 'package:remote_vibecoding_mobile/services/app_usage_report_service.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/settings_ui.dart';

class _Usage extends AppUsageReportService {
  final loaded = Completer<bool>();
  final saves = <bool>[];
  @override
  Future<bool> loadEnabled() => loaded.future;
  @override
  Future<void> saveEnabled(bool enabled) async {
    saves.add(enabled);
  }
}

void main() {
  testWidgets('切换作用域后丢弃旧统计开关回包，仅向当前服务保存', (tester) async {
    final old = _Usage();
    final current = _Usage();
    Future<void> show(_Usage usage) => tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: AppScope(
            dependencies: AppDependencies(usageReport: usage),
            child: const SettingsPreferenceSwitch(usage: true),
          ),
        ),
      ),
    );
    await show(old);
    await show(current);
    current.loaded.complete(true);
    await tester.pumpAndSettle();
    old.loaded.complete(false);
    await tester.pumpAndSettle();
    expect(tester.widget<Switch>(find.byType(Switch)).value, isTrue);
    await tester.tap(find.byType(Switch));
    await tester.pumpAndSettle();
    expect(current.saves, [false]);
    expect(old.saves, isEmpty);
    expect(tester.widget<Switch>(find.byType(Switch)).value, isFalse);
  });
}
