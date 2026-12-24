import 'package:flutter/widgets.dart';
import 'package:flutter/foundation.dart';

const androidFontBaselineFactor = .93;

/// 在控件上限生效前保存阅读字号，系统和应用偏好只相乘一次。
class AppTextScale extends InheritedWidget {
  const AppTextScale._({required this.reading, required super.child});
  final double reading;

  static Widget apply(
    MediaQueryData data,
    double preference,
    Widget child, {
    bool followSystemTextScale = true,
  }) {
    final scale =
        (followSystemTextScale ? data.textScaler.scale(1) : 1.0) *
        preference *
        (defaultTargetPlatform == TargetPlatform.android
            ? androidFontBaselineFactor
            : 1.0);
    return AppTextScale._(
      reading: scale.clamp(.80, 1.25),
      child: MediaQuery(
        data: data.copyWith(
          textScaler: TextScaler.linear(scale.clamp(.80, 1.15)),
        ),
        child: child,
      ),
    );
  }

  static TextScaler bodyOf(BuildContext context) {
    final value = context
        .dependOnInheritedWidgetOfExactType<AppTextScale>()
        ?.reading;
    return value == null
        ? MediaQuery.textScalerOf(context)
        : TextScaler.linear(value);
  }

  @override
  bool updateShouldNotify(AppTextScale oldWidget) =>
      reading != oldWidget.reading;
}
