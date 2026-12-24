import 'package:flutter/foundation.dart';
import '../di/app_scope.dart';
import 'package:flutter/material.dart';

/// 新建表单的布局与刷新边界，业务草稿仍由会话页面持有。
class SessionCreationSheet extends StatefulWidget {
  const SessionCreationSheet({
    super.key,
    required this.focusNode,
    required this.revision,
    required this.builder,
  });

  final FocusNode focusNode;
  final ValueListenable<int> revision;
  final WidgetBuilder builder;

  @override
  State<SessionCreationSheet> createState() => _SessionCreationSheetState();
}

class _SessionCreationSheetState extends State<SessionCreationSheet> {
  ModalRoute<dynamic>? _route;
  Animation<double>? _animation;
  bool _focusScheduled = false;
  bool _focusRequested = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _route = ModalRoute.of(context);
    final animation = _route?.animation;
    if (!identical(animation, _animation)) {
      _animation?.removeStatusListener(_handleAnimationStatus);
      _animation = animation;
      _animation?.addStatusListener(_handleAnimationStatus);
    }
    _scheduleInitialFocus();
  }

  bool get _canRequestFocus =>
      mounted &&
      (_route?.isCurrent ?? true) &&
      (_animation == null || _animation!.status == AnimationStatus.completed);

  void _handleAnimationStatus(AnimationStatus status) {
    if (status == AnimationStatus.completed) _scheduleInitialFocus();
  }

  void _scheduleInitialFocus() {
    if (_focusRequested || _focusScheduled || !_canRequestFocus) return;
    _focusScheduled = true;
    // 等真实入场完成后的布局帧再弹键盘；不能用首帧或固定延时猜动画进度。
    AppScope.read(context).binding.addPostFrameCallback((_) {
      _focusScheduled = false;
      if (!_canRequestFocus || _focusRequested) return;
      _focusRequested = true;
      widget.focusNode.requestFocus();
    });
  }

  @override
  void dispose() {
    _animation?.removeStatusListener(_handleAnimationStatus);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      top: false,
      // 系统键盘的高度已经描述当前布局，额外 tween 会让弹窗二次追赶键盘。
      child: Padding(
        padding: EdgeInsets.only(
          bottom: MediaQuery.viewInsetsOf(context).bottom,
        ),
        child: ConstrainedBox(
          constraints: BoxConstraints(
            maxHeight: MediaQuery.sizeOf(context).height * 0.84,
          ),
          child: SingleChildScrollView(
            key: const ValueKey('session-creation-sheet-scroll'),
            padding: const EdgeInsets.fromLTRB(14, 0, 14, 14),
            child: ValueListenableBuilder<int>(
              valueListenable: widget.revision,
              builder: (context, _, _) => widget.builder(context),
            ),
          ),
        ),
      ),
    );
  }
}
