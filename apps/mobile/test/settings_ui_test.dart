import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/widgets/app_floating_app_bar.dart';
import 'package:remote_vibecoding_mobile/widgets/settings_ui.dart';
import 'package:remote_vibecoding_mobile/widgets/settings_scaffold.dart';
import 'package:remote_vibecoding_mobile/widgets/settings_surface.dart';
import 'package:remote_vibecoding_mobile/theme/app_settings_style.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';

void main() {
  for (final theme in [
    AppThemeFactory.professionalLight(),
    AppThemeFactory.warmPaper(),
    AppThemeFactory.developerDark(),
  ]) {
    testWidgets(
      '设置按钮在 ${theme.brightness} ${theme.colorScheme.primary} 下实际绘制胶囊并保留触控高度',
      (tester) async {
        var tapped = 0;
        await tester.pumpWidget(
          MaterialApp(
            theme: theme,
            home: SettingsScaffold(
              body: Column(
                children: [
                  FilledButton(
                    onPressed: () => tapped++,
                    child: const Text('保存'),
                  ),
                  TextButton(
                    onPressed: () => tapped++,
                    child: const Text('取消'),
                  ),
                ],
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();
        for (final label in ['保存', '取消']) {
          final button = label == '保存'
              ? find.byType(FilledButton)
              : find.byType(TextButton);
          final material = tester.widget<Material>(
            find.descendant(of: button, matching: find.byType(Material)),
          );
          expect(material.shape, isA<StadiumBorder>());
          expect(tester.getSize(button).height, greaterThanOrEqualTo(48));
          await tester.tap(button);
        }
        expect(tapped, 2);
      },
    );
  }

  testWidgets('窄屏设置页面保留安全边距', (tester) async {
    tester.view.physicalSize = const Size(360, 800);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(body: SettingsPageBody(children: [Text('内容')])),
      ),
    );

    final list = tester.widget<ListView>(find.byType(ListView));
    expect(list.padding, const EdgeInsets.fromLTRB(12, 8, 12, 24));
  });

  testWidgets('设置操作行支持说明、尾部图标和点击', (tester) async {
    var tapped = false;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SettingsActionRow(
            icon: Icons.tune_rounded,
            title: '体验偏好',
            subtitle: '显示与声音',
            onTap: () => tapped = true,
          ),
        ),
      ),
    );

    await tester.tap(find.text('体验偏好'));

    expect(tapped, isTrue);
    expect(find.byIcon(Icons.chevron_right_rounded), findsOneWidget);
  });

  testWidgets('窄屏设置信息行将长值置于标题下方', (tester) async {
    tester.view.physicalSize = const Size(320, 800);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    const value = 'https://gateway.example.com:8787/very/long/path';
    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(
          body: SettingsInfoRow(
            icon: Icons.cloud_outlined,
            title: '网关',
            value: value,
          ),
        ),
      ),
    );

    final valueText = tester.widget<Text>(find.text(value));
    expect(valueText.textAlign, TextAlign.start);
    expect(valueText.maxLines, isNull);
    expect(
      tester.getTopLeft(find.text(value)).dy,
      greaterThan(tester.getBottomLeft(find.text('网关')).dy),
    );
    expect(tester.getSize(find.text(value)).width, greaterThan(170));
    expect(tester.takeException(), isNull);
  });

  testWidgets('设置开关行透传切换值', (tester) async {
    bool? changed;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SettingsSwitchRow(
            icon: Icons.notifications_outlined,
            title: '提示音',
            subtitle: '任务状态变化时播放提示音',
            value: false,
            onChanged: (value) => changed = value,
          ),
        ),
      ),
    );

    await tester.tap(find.byType(Switch));
    expect(changed, isTrue);
  });

  testWidgets('错误状态提供重试入口', (tester) async {
    var retried = false;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SettingsErrorState(
            title: '无法读取信息',
            onRetry: () => retried = true,
          ),
        ),
      ),
    );

    await tester.tap(find.text('重试'));
    expect(retried, isTrue);
  });

  testWidgets('设置二级页共享组件满足紧凑 Token 与防误触热区规范', (tester) async {
    expect(AppSettingsStyle.panelRadius, BorderRadius.circular(20));
    expect(AppSettingsStyle.controlRadius, BorderRadius.circular(12));

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: SettingsScaffold(
          body: SettingsPageBody(
            children: [
              const SettingsSectionLabel('基础设置'),
              SettingsPanel(
                children: [
                  const SettingsInfoRow(
                    icon: Icons.info_outline_rounded,
                    title: '版本',
                    value: '1.5.52',
                  ),
                  const SettingsItemGap(),
                  SettingsActionRow(
                    icon: Icons.tune_rounded,
                    title: '常规项',
                    subtitle: '常规说明',
                    onTap: () {},
                  ),
                ],
              ),
              const SettingsSectionGap(),
              SettingsPanel(
                children: [
                  const SettingsFormBlock(label: '输入框一', child: TextField()),
                  const SettingsItemGap(),
                  const SettingsFormBlock(label: '输入框二', child: TextField()),
                ],
              ),
              const SettingsItemGap(),
              const SettingsNotice(message: '紧凑提示'),
            ],
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    final surface = tester.widget<SettingsSurface>(
      find.byType(SettingsSurface).first,
    );
    expect(surface.padding, EdgeInsets.zero);
    expect(surface.borderRadius, BorderRadius.circular(16));

    final dividers = tester.widgetList<Divider>(find.byType(Divider)).toList();
    expect(dividers, hasLength(2));
    expect(dividers[0].thickness, 0.5);
    expect(dividers[0].indent, 48);
    expect(dividers[1].thickness, 0.5);
    expect(dividers[1].indent, 16);

    final sectionGap = tester.widget<SizedBox>(
      find.descendant(
        of: find.byType(SettingsSectionGap),
        matching: find.byType(SizedBox),
      ),
    );
    expect(sectionGap.height, 14);

    final outsideItemGap = tester.widget<SizedBox>(
      find.descendant(
        of: find.byType(SettingsItemGap).last,
        matching: find.byType(SizedBox),
      ),
    );
    expect(outsideItemGap.height, 10);

    final noticeContainer = tester.widget<Container>(
      find
          .descendant(
            of: find.byType(SettingsNotice),
            matching: find.byType(Container),
          )
          .first,
    );
    expect(
      noticeContainer.padding,
      const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
    );

    expect(
      tester.getSize(find.byType(SettingsActionRow)).height,
      greaterThanOrEqualTo(46),
    );
  });

  testWidgets('高倍字号自动放宽副文案截断并支持风险类多行', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.developerDark(),
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(
            context,
          ).copyWith(textScaler: const TextScaler.linear(1.6)),
          child: child!,
        ),
        home: Scaffold(
          body: SettingsPanel(
            children: [
              SettingsActionRow(
                icon: Icons.warning_amber_rounded,
                title: '高风险清理',
                subtitle: '长风险提示文本',
                subtitleMaxLines: 4,
                onTap: () {},
              ),
            ],
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    final subtitleText = tester.widget<Text>(find.text('长风险提示文本'));
    expect(subtitleText.maxLines, 5);
  });

  testWidgets('向上 ensureVisible 聚焦首项时自动避开悬浮导航栏', (tester) async {
    var tapped = 0;
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: SettingsScaffold(
          scrollBodyBehindAppBar: true,
          appBar: const AppFloatingAppBar(title: Text('二级设置')),
          body: SettingsPageBody(
            children: List.generate(
              24,
              (index) => SettingsActionRow(
                icon: Icons.tune_rounded,
                title: '条目 $index',
                onTap: () => tapped++,
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    final barRect = tester.getRect(find.byType(AppBar));
    await tester.drag(find.byType(Scrollable), const Offset(0, -100));
    await tester.pump();

    await tester.ensureVisible(find.text('条目 0', skipOffstage: false));
    await tester.pumpAndSettle();
    expect(
      tester.getTopLeft(find.text('条目 0')).dy,
      greaterThanOrEqualTo(barRect.bottom),
    );
    await tester.tap(find.text('条目 0'));
    expect(tapped, 1);
  });
}
