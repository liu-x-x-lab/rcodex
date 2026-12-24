import 'session_window_shell.dart';
import '../theme/app_layout_tokens.dart';
import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import 'app_ambient_background.dart';

/// 发送前的本地会话页，沿用流水页的导航与输入位置，不持有远端会话身份。
class SessionCreationPane extends StatelessWidget {
  const SessionCreationPane({
    super.key,
    required this.revision,
    required this.builder,
    required this.onOpenSessionList,
  });

  final Listenable revision;
  final WidgetBuilder builder;
  final VoidCallback onOpenSessionList;

  @override
  Widget build(BuildContext context) {
    return Stack(
      fit: StackFit.expand,
      children: [
        // 氛围背景独立铺满全屏，键盘弹出时背景尺寸不变、零重绘。
        const AppAmbientBackground(),
        Scaffold(
          key: const ValueKey('session-creation-pane'),
          backgroundColor: Colors.transparent,
          appBar: AppBar(
            backgroundColor: Colors.transparent,
            leading: IconButton(
              tooltip: sessionMenuLabel(context),
              onPressed: onOpenSessionList,
              icon: const SessionMenuIcon(),
            ),
            title: Text(context.tr('新建会话')),
          ),
          body: SafeArea(
            top: false,
            child: LayoutBuilder(
              builder: (context, constraints) => SingleChildScrollView(
                key: const ValueKey('session-creation-pane-scroll'),
                keyboardDismissBehavior:
                    ScrollViewKeyboardDismissBehavior.onDrag,
                child: ConstrainedBox(
                  constraints: BoxConstraints(minHeight: constraints.maxHeight),
                  child: Align(
                    alignment: Alignment.bottomCenter,
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(
                        maxWidth: AppLayoutTokens.conversationMaxWidth,
                      ),
                      child: ListenableBuilder(
                        listenable: revision,
                        builder: (context, _) => builder(context),
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ],
    );
  }
}
