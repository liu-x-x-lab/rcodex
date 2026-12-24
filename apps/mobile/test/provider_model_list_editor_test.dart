import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/provider_model_list_editor.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUpAll(() async {
    final font = FontLoader('AlibabaPuHuiTi');
    for (final weight in [
      '55-Regular',
      '65-Medium',
      '75-SemiBold',
      '85-Bold',
    ]) {
      font.addFont(
        rootBundle.load(
          'assets/fonts/alibaba-puhuiti-2/AlibabaPuHuiTi-2-$weight.ttf',
        ),
      );
    }
    await font.load();
    final icons = FontLoader('MaterialIcons')
      ..addFont(rootBundle.load('fonts/MaterialIcons-Regular.otf'));
    await icons.load();
  });
  tearDown(() => AppText.setLocalePreset(AppLocalePreset.zh));
  for (final locale in [AppLocalePreset.zh, AppLocalePreset.en]) {
    for (final brightness in [Brightness.light, Brightness.dark]) {
      testWidgets('320窄屏双倍字号默认模型可见且无溢出 ${locale.name}/${brightness.name}', (
        tester,
      ) async {
        await tester.binding.setSurfaceSize(const Size(320, 1000));
        addTearDown(() => tester.binding.setSurfaceSize(null));
        AppText.setLocalePreset(locale);
        final long = List.filled(42, 'model-').join();
        final models = [long, ...List.generate(255, (i) => 'm$i')];
        final boundaryKey = GlobalKey();
        await tester.pumpWidget(
          MaterialApp(
            theme: brightness == Brightness.light
                ? AppThemeFactory.professionalLight()
                : AppThemeFactory.developerDark(),
            builder: (context, child) => MediaQuery(
              data: MediaQuery.of(
                context,
              ).copyWith(textScaler: const TextScaler.linear(2)),
              child: child!,
            ),
            home: RepaintBoundary(
              key: boundaryKey,
              child: Scaffold(
                body: SingleChildScrollView(
                  padding: const EdgeInsets.all(16),
                  child: ProviderModelListEditor(
                    models: models,
                    refreshAction:const IconButton(onPressed:null,icon:Icon(Icons.refresh)),
                    defaultModel: 'm20',
                    onDefaultChanged: (_) {},
                    onChanged: (_) {},
                  ),
                ),
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();
        expect(find.text('${AppText.current('模型')} (256)'), findsOneWidget);
        expect(find.textContaining(AppText.current('模型列表')), findsNothing);
        expect(find.text('${AppText.current('默认模型')}: m20'), findsOneWidget);
        expect(
          find.byKey(const ValueKey('provider-model-remove-m20')),
          findsNothing,
        );
        expect(tester.takeException(), isNull);
        if (locale == AppLocalePreset.en) {
          expect(find.text('Show all (256)'), findsOneWidget);
        }
        // 仅显式提供任务临时目录时输出视觉证据，不将预览图片打入 App。
        final output = Platform.environment['RCODEX_DEFAULT_MODEL_PREVIEW_DIR'];
        if (output != null) {
          final boundary =
              boundaryKey.currentContext!.findRenderObject()!
                  as RenderRepaintBoundary;
          await tester.runAsync(() async {
            final image = await boundary.toImage();
            final bytes = await image.toByteData(
              format: ui.ImageByteFormat.png,
            );
            await File(
              '$output/app-default-320-${locale.name}-${brightness.name}.png',
            ).writeAsBytes(bytes!.buffer.asUint8List());
            image.dispose();
          });
        }
      });
    }
  }
  testWidgets('每行可直接设固定默认，没有默认下拉，重排不改默认', (tester) async {
    var models = ['first', 'chosen'];
    var selected = 'first';
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: StatefulBuilder(
            builder: (context, setState) => ProviderModelListEditor(
              models: models,
              defaultModel: selected,
              onChanged: (value) => setState(() => models = value),
              onDefaultChanged: (value) => setState(() => selected = value),
            ),
          ),
        ),
      ),
    );
    expect(find.byType(DropdownButtonFormField<String>), findsNothing);
    await tester.tap(
      find.byKey(const ValueKey('provider-model-default-chosen')),
    );
    await tester.pumpAndSettle();
    expect(selected, 'chosen');
    expect(models, ['first', 'chosen']);
    await tester.tap(
      find.byKey(const ValueKey('provider-model-remove-chosen')),
    );
    await tester.pumpAndSettle();
    expect(models, ['first', 'chosen']);
    expect(find.text('请先更改默认模型'), findsOneWidget);
    await tester.pump(const Duration(seconds: 2));
    await tester.pumpAndSettle();
  });
  testWidgets('首次添加模型同时固定草稿默认，不发保存请求', (tester) async {
    var models = <String>[];
    var selected = '';
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: StatefulBuilder(
            builder: (context, setState) => ProviderModelListEditor(
              models: models,
              defaultModel: selected,
              onChanged: (value) => setState(() => models = value),
              onDefaultChanged: (value) => setState(() => selected = value),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.byKey(const ValueKey('provider-model-add')));
    await tester.pumpAndSettle();
    await tester.enterText(
      find.byKey(const ValueKey('provider-model-add-field')),
      'first',
    );
    await tester.tap(find.byKey(const ValueKey('provider-model-add-confirm')));
    await tester.pumpAndSettle();
    expect(models, ['first']);
    expect(selected, 'first');
  });
  test('模型精确去重并保持顺序，保留大小写', () {
    expect(normalizeProviderModels([' a ', 'a', 'A', '', 'b']), [
      'a',
      'A',
      'b',
    ]);
    expect(
      normalizeProviderModels(List.generate(300, (i) => 'm$i')).length,
      256,
    );
  });
  testWidgets('列表增删不使用多行输入且不自动保存', (tester) async {
    var models = ['one', 'two'];
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: StatefulBuilder(
            builder: (context, setState) => ProviderModelListEditor(
              models: models,
              onChanged: (value) {
                setState(() => models = value);
              },
            ),
          ),
        ),
      ),
    );
    expect(find.byType(TextField), findsNothing);
    await tester.tap(find.byKey(const ValueKey('provider-model-remove-two')));
    await tester.pumpAndSettle();
    expect(models, ['one']);
    await tester.tap(find.byKey(const ValueKey('provider-model-add')));
    await tester.pumpAndSettle();
    await tester.enterText(
      find.byKey(const ValueKey('provider-model-add-field')),
      'three',
    );
    await tester.tap(find.byKey(const ValueKey('provider-model-add-confirm')));
    await tester.pumpAndSettle();
    expect(models, ['one', 'three']);
  });
  testWidgets('默认折叠六行，已选默认模型不能静默删除', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ProviderModelListEditor(
            models: List.generate(256, (i) => 'm$i'),
            defaultModel: 'm0',
            onDefaultChanged: (_) {},
            onChanged: (_) => fail('默认模型不得删除'),
          ),
        ),
      ),
    );
    expect(
      find.byKey(const ValueKey('provider-model-remove-m6')),
      findsNothing,
    );
    await tester.tap(find.byKey(const ValueKey('provider-model-remove-m0')));
    await tester.pumpAndSettle();
    expect(find.text('请先更改默认模型'), findsOneWidget);
    await tester.pump(const Duration(seconds: 2));
    await tester.pumpAndSettle();
    expect(find.text('请先更改默认模型'), findsNothing);
  });
}
