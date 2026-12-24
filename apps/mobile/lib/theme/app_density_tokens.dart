import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

enum AppDisplayDensity {
  compact,
  standard;

  static AppDisplayDensity get platformDefault =>
      defaultTargetPlatform == TargetPlatform.android ? compact : standard;
}

class AppDensityTokens extends ThemeExtension<AppDensityTokens> {
  const AppDensityTokens(this.mode);
  final AppDisplayDensity mode;
  bool get compact => mode == AppDisplayDensity.compact;
  VisualDensity get visualDensity => compact
      ? const VisualDensity(horizontal: -1, vertical: -1.5)
      : VisualDensity.standard;
  double pageHorizontalInset(double width) =>
      compact ? (width <= 340 ? 10 : 12) : 16;
  double get sectionGap => compact ? 14 : 20;
  EdgeInsets get sectionLabelPadding => compact
      ? const EdgeInsets.fromLTRB(6, 0, 6, 5)
      : const EdgeInsets.fromLTRB(8, 0, 8, 7);
  double get panelRadius => compact ? 16 : 20;
  double get controlRadius => compact ? 10 : 12;
  double get rowMinHeight => compact ? 46 : 52;
  EdgeInsets get rowPadding => compact
      ? const EdgeInsets.symmetric(horizontal: 12, vertical: 8)
      : const EdgeInsets.symmetric(horizontal: 16, vertical: 11);
  double get rowIconBox => compact ? 26 : 30;
  double get iconSize => compact ? 15.5 : 17;
  double get iconRadius => compact ? 8 : 9;
  EdgeInsets get formBlockPadding => compact
      ? const EdgeInsets.symmetric(horizontal: 12, vertical: 9)
      : const EdgeInsets.symmetric(horizontal: 14, vertical: 12);
  EdgeInsets get inputContentPadding => compact
      ? const EdgeInsets.symmetric(horizontal: 12, vertical: 10)
      : const EdgeInsets.symmetric(horizontal: 14, vertical: 13);
  double get actionButtonVisualHeight => compact ? 34 : 36;
  double get switchScale => compact ? 0.88 : 1;
  EdgeInsets get disclosureTilePadding => compact
      ? const EdgeInsets.symmetric(horizontal: 12, vertical: 2)
      : const EdgeInsets.symmetric(horizontal: 14, vertical: 4);
  EdgeInsets get noticePadding => compact
      ? const EdgeInsets.symmetric(horizontal: 12, vertical: 9)
      : const EdgeInsets.all(12);
  double get noticeRadius => compact ? 12 : 16;
  double get floatingToolbarHeight => compact ? 56 : 64;
  double get controlHeight => compact ? 44 : 48;
  ThemeData apply(ThemeData base) {
    // 保持按钮触控尺寸，视觉密度仅压缩外观。
    ButtonStyle button(ButtonStyle? style) =>
        (style ?? const ButtonStyle()).copyWith(
          visualDensity: VisualDensity.standard,
          tapTargetSize: MaterialTapTargetSize.padded,
          minimumSize: WidgetStatePropertyAll(
            Size(44, actionButtonVisualHeight),
          ),
        );
    return base.copyWith(
      extensions: [
        ...base.extensions.values.where((e) => e is! AppDensityTokens),
        this,
      ],
      visualDensity: visualDensity,
      // 菜单子树可能包含 LayoutBuilder，避免负密度打破固定宽度而触发固有尺寸计算。
      menuTheme: MenuThemeData(
        style: (base.menuTheme.style ?? const MenuStyle()).copyWith(
          visualDensity: VisualDensity.standard,
        ),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: button(base.filledButtonTheme.style),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: button(base.outlinedButtonTheme.style),
      ),
      textButtonTheme: TextButtonThemeData(
        style: button(base.textButtonTheme.style),
      ),
      inputDecorationTheme: base.inputDecorationTheme.copyWith(
        contentPadding: inputContentPadding,
        constraints: const BoxConstraints(minHeight: 44),
      ),
    );
  }

  @override
  AppDensityTokens copyWith({AppDisplayDensity? mode}) =>
      AppDensityTokens(mode ?? this.mode);
  @override
  AppDensityTokens lerp(AppDensityTokens? other, double t) =>
      t < .5 ? this : other ?? this;
}

extension DensityContext on BuildContext {
  AppDensityTokens get appDensityTokens =>
      Theme.of(this).extension<AppDensityTokens>() ??
      AppDensityTokens(AppDisplayDensity.platformDefault);
}
