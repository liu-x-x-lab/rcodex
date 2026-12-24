import '../data/browser_updates.dart';
import 'package:flutter/material.dart';
import '../../../l10n/app_text.dart';
import '../../../models/auth_config.dart';
import '../../../theme/app_theme_tokens.dart';
import '../data/browser_api.dart';
import '../state/browser_controller.dart';
import 'browser_view.dart';

class BrowserScope extends InheritedNotifier<BrowserController> {
  const BrowserScope({
    required BrowserController owner,
    required super.child,
    super.key,
  }) : super(notifier: owner);
  static BrowserController? of(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<BrowserScope>()?.notifier;
}

class BrowserHost extends StatefulWidget {
  const BrowserHost({
    super.key,
    required this.bridge,
    required this.config,
    required this.child,
    this.session,
    this.bot,
    this.thread,
  });
  final BrowserBridge bridge;
  final AuthConfig config;
  final String? session, bot, thread;
  final Widget child;
  BrowserTarget get target => (session: session, bot: bot, thread: thread);
  @override
  State<BrowserHost> createState() => _BrowserHostState();
}

class _BrowserHostState extends State<BrowserHost> {
  late BrowserController owner;
  bool full = false;
  void bind() {
    owner = BrowserController(
      BrowserApi(widget.config),
      widget.target,
      updates: browserUpdates(widget.config),
    );
    widget.bridge.current = owner;
    full = false;
  }

  @override
  void initState() {
    super.initState();
    bind();
  }

  @override
  void didUpdateWidget(BrowserHost old) {
    super.didUpdateWidget(old);
    if (old.bridge != widget.bridge ||
        old.target != widget.target ||
        old.config.baseUrl != widget.config.baseUrl ||
        old.config.activeRemoteNodeId != widget.config.activeRemoteNodeId ||
        old.config.token != widget.config.token ||
        old.config.username != widget.config.username) {
      old.bridge.current = null;
      owner.dispose();
      bind();
    }
  }

  @override
  void dispose() {
    widget.bridge.current = null;
    owner.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: owner,
    builder: (context, _) => LayoutBuilder(
      builder: (context, box) {
        final wide = box.maxWidth >= 680 && box.maxHeight >= 480;
        final split = wide && owner.opened && !full;
        return BrowserScope(
          owner: owner,
          child: PopScope(
            canPop: !owner.opened,
            onPopInvokedWithResult: (didPop, _) {
              if (!didPop && owner.opened) owner.collapse();
            },
            child: Stack(
              fit: StackFit.expand,
              children: [
                Positioned(
                  left: 0,
                  top: 0,
                  bottom: 0,
                  right: split ? box.maxWidth * 0.58 : 0,
                  child: Offstage(
                    offstage: owner.opened && !split,
                    child: widget.child,
                  ),
                ),
                if (owner.opened)
                  Positioned(
                    left: split ? box.maxWidth * 0.42 : 0,
                    right: 0,
                    top: 0,
                    bottom: 0,
                    child: BrowserView(
                      key: ObjectKey(owner),
                      owner: owner,
                      split: split,
                      toggle: wide ? () => setState(() => full = !full) : null,
                    ),
                  ),
              ],
            ),
          ),
        );
      },
    ),
  );
}

Color browserColor(BuildContext context, BrowserController owner) {
  final t = context.appThemeTokens;
  return switch (owner.status) {
    'waiting_user' =>
      Theme.of(context).brightness == Brightness.dark
          ? const Color(0xfffbbf24)
          : const Color(0xff9a4d05),
    'user_control' => t.primary,
    'failed' => Theme.of(context).colorScheme.error,
    _ => t.success,
  };
}

class BrowserDot extends StatelessWidget {
  const BrowserDot({super.key});
  @override
  Widget build(BuildContext context) {
    final owner = BrowserScope.of(context);
    if (owner == null || !owner.showCard) return const SizedBox.shrink();
    return DecoratedBox(
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        color: browserColor(context, owner),
        boxShadow: [
          BoxShadow(color: context.appThemeTokens.surface, spreadRadius: 1.5),
        ],
      ),
      child: const SizedBox.square(dimension: 6),
    );
  }
}

class BrowserCard extends StatelessWidget {
  const BrowserCard({super.key});
  @override
  Widget build(BuildContext context) {
    final c = BrowserScope.of(context);
    if (c == null ||
        !c.showCard ||
        MediaQuery.viewInsetsOf(context).bottom > 0) {
      return const SizedBox.shrink();
    }
    final t = context.appThemeTokens;
    final color = browserColor(context, c);
    final wait = c.status == 'waiting_user';
    final (label, action) = switch (c.status) {
      'waiting_user' => ('需要人工处理', '去接管'),
      'user_control' => ('正在人工接管', '返回操作'),
      'failed' => ('浏览器任务失败', '查看原因'),
      _ => ('正在操作浏览器', '看画面'),
    };
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
      child: Material(
        color: Color.alphaBlend(
          color.withValues(alpha: 0.1),
          t.surface,
        ).withValues(alpha: 0.92),
        borderRadius: BorderRadius.circular(18),
        child: Padding(
          padding: const EdgeInsets.only(left: 12, right: 6),
          child: Row(
            children: [
              Icon(Icons.language, color: color, size: 18),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  [
                    context.tr(label),
                    if (reasonLabel(c.reason) != null)
                      context.tr(reasonLabel(c.reason)!),
                  ].join(' · '),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(color: t.textPrimary, fontSize: 13),
                ),
              ),
              FilledButton(
                onPressed: () {
                  FocusScope.of(context).unfocus();
                  c.open();
                },
                style: wait
                    ? FilledButton.styleFrom(
                        backgroundColor: color,
                        foregroundColor:
                            Theme.of(context).brightness == Brightness.dark
                            ? const Color(0xff181816)
                            : Colors.white,
                      )
                    : null,
                child: Text(context.tr(action)),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
