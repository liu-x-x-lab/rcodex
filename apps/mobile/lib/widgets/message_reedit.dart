import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../l10n/app_text.dart';
import 'app_modal_bottom_sheet.dart';

class MessageReeditScope extends InheritedWidget {
  const MessageReeditScope({
    super.key,
    required this.controller,
    required this.running,
    required this.stop,
    required this.blocked,
    required this.target,
    required super.child,
  });
  final TextEditingController controller;
  final bool running, blocked;
  final Object target;
  final Future<bool> Function() stop;

  static MessageReeditScope? of(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<MessageReeditScope>();
  static final _bars = Expando<_ReeditBarState>();
  String label(BuildContext context) => context.tr(running ? '中止并重编' : '编辑重发');

  static void editFor(TextEditingController controller, String text) {
    _bars[controller]?.edit(text);
  }

  void edit(String text) {
    final bar = _bars[controller];
    if (bar != null && bar.mounted && bar.scope?.target == target) {
      bar.edit(text);
    }
  }

  @override
  bool updateShouldNotify(MessageReeditScope oldWidget) =>
      oldWidget.running != running ||
      oldWidget.controller != controller ||
      oldWidget.target != target ||
      oldWidget.blocked != blocked;
}

class ReeditBar extends StatefulWidget {
  const ReeditBar(this.controller, this.focus, {super.key});
  final TextEditingController controller;
  final FocusNode focus;
  @override
  State<ReeditBar> createState() => _ReeditBarState();
}

class _ReeditBarState extends State<ReeditBar> {
  MessageReeditScope? scope;
  bool editing = false, failed = false, busy = false;
  int revision = 0;
  String last = '';
  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final next = MessageReeditScope.of(context);
    if (next?.target != scope?.target) {
      revision++;
      editing = failed = false;
    }
    scope = next;
  }

  void changed() {
    if (last == widget.controller.text) return;
    last = widget.controller.text;
    revision++;
    if (failed || (editing && last.isEmpty)) {
      setState(() {
        failed = false;
        if (last.isEmpty) editing = false;
      });
    }
  }

  void bind() {
    last = widget.controller.text;
    MessageReeditScope._bars[widget.controller] = this;
    widget.controller.addListener(changed);
  }

  @override
  void initState() {
    super.initState();
    bind();
  }

  @override
  void didUpdateWidget(ReeditBar oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.controller != widget.controller) {
      oldWidget.controller.removeListener(changed);
      MessageReeditScope._bars[oldWidget.controller] = null;
      revision++;
      editing = failed = false;
      bind();
    }
  }

  @override
  void dispose() {
    widget.controller.removeListener(changed);
    MessageReeditScope._bars[widget.controller] = null;
    super.dispose();
  }

  Future<void> edit(String text) async {
    if (busy || scope == null || scope!.blocked || text.trim().isEmpty) return;
    busy = true;
    // 对话框和中止回执期间，输入或目标变化均使本次回填失效。
    final version = revision;
    final controller = widget.controller;
    final running = scope!.running;
    try {
      if (controller.text.trim().isNotEmpty && controller.text != text) {
        final confirmed = await showDialog<bool>(
          context: context,
          builder: (ctx) => AlertDialog(
            title: Text(ctx.tr('替换当前输入内容？')),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(ctx, false),
                child: Text(ctx.tr('取消')),
              ),
              FilledButton(
                onPressed: () => Navigator.pop(ctx, true),
                child: Text(ctx.tr(running ? '中止并替换' : '替换并编辑')),
              ),
            ],
          ),
        );
        if (!mounted ||
            confirmed != true ||
            version != revision ||
            scope == null ||
            scope!.blocked ||
            (!running && scope!.running)) {
          return;
        }
      }
      if (scope!.running) {
        bool stopped;
        try {
          stopped = await scope!.stop();
        } catch (_) {
          stopped = false;
        }
        if (!mounted || version != revision) return;
        if (!stopped) {
          setState(() => failed = true);
          return;
        }
      }
      controller.value = TextEditingValue(
        text: text,
        selection: TextSelection.collapsed(offset: text.length),
      );
      setState(() {
        editing = true;
        failed = false;
      });
      widget.focus.requestFocus();
    } finally {
      busy = false;
    }
  }

  @override
  Widget build(BuildContext context) {
    if (scope == null || (!editing && !failed)) return const SizedBox.shrink();
    return Row(
      children: [
        Expanded(
          child: Text(
            context.tr(failed ? '中止失败，请重试' : '正在重新编辑'),
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
          ),
        ),
        IconButton(
          tooltip: context.tr('取消'),
          icon: const Icon(Icons.close, size: 17),
          onPressed: () {
            if (!failed) widget.controller.clear();
            setState(() => failed = false);
          },
        ),
      ],
    );
  }
}

Future<void> showReeditSheet(BuildContext context, String text) async {
  final scope = context.getInheritedWidgetOfExactType<MessageReeditScope>();
  if (scope == null) return;
  await showAppModalBottomSheet<void>(
    context: context,
    builder: (ctx) => Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        ConstrainedBox(
          constraints: BoxConstraints(
            maxHeight: MediaQuery.sizeOf(ctx).height * .22,
          ),
          child: SingleChildScrollView(child: SelectableText(text)),
        ),
        ListTile(
          minTileHeight: 48,
          leading: const Icon(Icons.edit_outlined),
          title: Text(scope.label(ctx)),
          onTap: () {
            Navigator.pop(ctx);
            scope.edit(text);
          },
        ),
        ListTile(
          minTileHeight: 48,
          leading: const Icon(Icons.copy_rounded),
          title: Text(ctx.tr('复制全文')),
          onTap: () {
            Navigator.pop(ctx);
            Clipboard.setData(ClipboardData(text: text));
          },
        ),
      ],
    ),
  );
}
