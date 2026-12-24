import 'package:flutter/widgets.dart';
import '../features/shared/state/target_controller.dart';

/// 目标身份包含数据源及业务 ID。保留同一目标的草稿，切换时重建表单和监听。
mixin TargetControllerState<
  W extends StatefulWidget,
  C extends TargetController
>
    on State<W> {
  late C controller;
  Object identityOf(W page);
  C createController();

  @override
  void initState() {
    super.initState();
    controller = createController();
    controller.initialize();
  }

  @override
  void didUpdateWidget(covariant W oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (identityOf(oldWidget) == identityOf(widget)) return;
    controller.dispose();
    controller = createController();
    controller.initialize();
  }

  @override
  void dispose() {
    controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    key: ObjectKey(controller),
    listenable: controller,
    builder: (context, _) => buildPage(context, controller),
  );

  Widget buildPage(BuildContext context, C controller);
}
