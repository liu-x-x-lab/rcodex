import 'package:flutter/widgets.dart';

/// 不在服务构造时获取平台绑定，允许纯 Dart 测试独立装配服务。
abstract final class PlatformBinding {
  static WidgetsBinding get current => WidgetsBinding.instance;
  static bool isAppResumed() =>
      current.lifecycleState == AppLifecycleState.resumed;
  static Brightness platformBrightness() =>
      current.platformDispatcher.platformBrightness;
  static void addPostFrameCallback(void Function(Duration) callback) =>
      current.addPostFrameCallback(callback);
  static void scheduleFrame() => current.scheduleFrame();
  static Future<void> endOfFrame() => current.endOfFrame;
  static bool isAutomatedTestBinding() =>
      current.runtimeType.toString().contains('TestWidgetsFlutterBinding');
}
