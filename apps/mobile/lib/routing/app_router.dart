import 'package:flutter/material.dart';

enum AppRouteKind { session, taskbot, botgroup, settings, login }

typedef AppRouteTarget = ({
  String namespaceId,
  AppRouteKind kind,
  String targetId,
});

abstract final class AppRouter {
  static AppRouteTarget sessionTarget(
    String namespaceId,
    String kind,
    String targetId,
  ) => (
    namespaceId: namespaceId,
    kind: switch (kind) {
      'taskbot' => AppRouteKind.taskbot,
      'botgroup' => AppRouteKind.botgroup,
      _ => AppRouteKind.session,
    },
    targetId: targetId,
  );

  static Future<T?> pushPage<T>(
    BuildContext context,
    WidgetBuilder builder, {
    VoidCallback? onExited,
  }) {
    final route = MaterialPageRoute<T>(builder: builder);
    final result = Navigator.of(context).push<T>(route);
    // pop 返回结果时退场动画可能仍在读取编辑器，待路由移除后再释放。
    if (onExited != null) route.completed.whenComplete(onExited);
    return result;
  }

  static Future<T?> pushFadePage<T>(
    BuildContext context,
    WidgetBuilder builder, {
    required Duration duration,
  }) => Navigator.of(context).push<T>(
    PageRouteBuilder<T>(
      transitionDuration: duration,
      reverseTransitionDuration: duration,
      pageBuilder: (context, _, _) => builder(context),
      transitionsBuilder: (_, animation, _, child) =>
          FadeTransition(opacity: animation, child: child),
    ),
  );

  static Future<T?> pushRootDialog<T>(
    BuildContext context,
    DialogRoute<T> route,
  ) => Navigator.of(context, rootNavigator: true).push<T>(route);

  static Future<void> openMemoryCenter(
    BuildContext context,
    WidgetBuilder builder,
  ) => pushPage<void>(context, builder);
  static Future<void> openScheduleTask(
    BuildContext context,
    WidgetBuilder builder,
  ) => pushPage<void>(context, builder);
  static Future<void> openTokenUsageDashboard(
    BuildContext context,
    WidgetBuilder builder,
  ) => pushPage<void>(context, builder);
  static Future<String?> openDirectoryPicker(
    BuildContext context,
    WidgetBuilder builder,
  ) => pushPage<String>(context, builder);
  static Future<void> openSettings(
    BuildContext context,
    WidgetBuilder builder,
  ) => pushPage<void>(context, builder);
  static Future<void> openConnectionDiagnostics(
    BuildContext context,
    WidgetBuilder builder,
  ) => pushPage<void>(context, builder);
  static Future<T?> openSessionDetail<T>(
    BuildContext context,
    WidgetBuilder builder,
  ) => pushPage<T>(context, builder);
  static Future<void> openTaskBotFiles(
    BuildContext context,
    WidgetBuilder builder,
  ) => pushPage<void>(context, builder);
  static Future<void> openTaskBotWorklogs(
    BuildContext context,
    WidgetBuilder builder,
  ) => pushPage<void>(context, builder);
  static Future<T?> openTaskBotDetail<T>(
    BuildContext context,
    WidgetBuilder builder,
  ) => pushPage<T>(context, builder);
  static Future<void> openBotGroupFiles(
    BuildContext context,
    WidgetBuilder builder,
  ) => pushPage<void>(context, builder);
  static Future<T?> openBotGroupDetail<T>(
    BuildContext context,
    WidgetBuilder builder,
  ) => pushPage<T>(context, builder);

  static Future<T?> replacePage<T, TO>(
    BuildContext context,
    WidgetBuilder builder,
  ) => Navigator.of(
    context,
  ).pushReplacement<T, TO>(MaterialPageRoute<T>(builder: builder));
  static Future<void> replaceWithSessionDetail(
    BuildContext context,
    WidgetBuilder builder,
  ) => replacePage<void, void>(context, builder);
  static Future<T?> openWorkspaceFileBrowser<T>(
    BuildContext context,
    WidgetBuilder builder,
  ) => pushPage<T>(context, builder);
  static Future<T?> openSessionFileDiff<T>(
    BuildContext context,
    WidgetBuilder builder,
  ) => pushPage<T>(context, builder);

  static Future<T?> openGatewayQrScan<T>(
    BuildContext context,
    WidgetBuilder builder,
  ) => pushPage<T>(context, builder);
  static Future<bool?> openChatBackgroundSettings(
    BuildContext context,
    WidgetBuilder builder,
  ) => pushPage<bool>(context, builder);
  static Future<void> openPreferencePicker(
    BuildContext context,
    WidgetBuilder builder,
  ) => pushPage<void>(context, builder);
}
