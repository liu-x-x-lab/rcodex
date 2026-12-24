import 'package:flutter/material.dart';

/// App 级布局规范。页面应优先复用这些常量，避免逐页积累不一致的间距和圆角。
abstract final class AppLayoutTokens {
  static const double space2xs = 2;
  static const double spaceXs = 4;
  static const double spaceSm = 8;
  static const double spaceMd = 12;
  static const double spaceLg = 16;
  static const double spaceXl = 24;
  static const double space2xl = 32;

  static const double radiusSmall = 8;
  static const double radiusControl = 12;
  static const double radiusPanel = 16;
  static const double radiusSheet = 24;
  static const double radiusPill = 999;

  static const double minimumTouchTarget = 44;
  static const double splitWidth = 640;
  static const double conversationMaxWidth = 720;
  static const double contentMaxWidth = 460;

  static const BorderRadius smallRadius = BorderRadius.all(
    Radius.circular(radiusSmall),
  );
  static const BorderRadius controlRadius = BorderRadius.all(
    Radius.circular(radiusControl),
  );
  static const BorderRadius panelRadius = BorderRadius.all(
    Radius.circular(radiusPanel),
  );
}
