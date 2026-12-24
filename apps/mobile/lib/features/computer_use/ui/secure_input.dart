import '../../../widgets/app_toast.dart';
import 'package:flutter/material.dart';
import '../../../l10n/app_text.dart';
import '../state/browser_controller.dart';

class SecureInput extends StatefulWidget {
  const SecureInput({
    super.key,
    required this.owner,
    required this.close,
    required this.landscape,
  });
  final BrowserController owner;
  final bool landscape;
  final VoidCallback close;
  @override
  State<SecureInput> createState() => _SecureInputState();
}

class _SecureInputState extends State<SecureInput> {
  final text = TextEditingController();
  bool hidden = true;
  // 生命周期回调发生时可能已经停帧，不能等到下一次构建才清输入。
  void clearOnExit() {
    if (!widget.owner.control || !widget.owner.opened || widget.owner.paused) {
      text.clear();
    }
  }

  @override
  void initState() {
    super.initState();
    widget.owner.addListener(clearOnExit);
  }

  @override
  void dispose() {
    widget.owner.removeListener(clearOnExit);
    text.clear();
    text.dispose();
    super.dispose();
  }

  void send() {
    if (widget.owner.locked || text.text.isEmpty) return;
    final value = text.text;
    text.clear();
    if (!widget.owner.send({'type': 'type', 'text': value})) {
      AppToast.show(context, context.tr('未发送，请重新输入'));
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = widget.owner;
    final keys = SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      child: Row(
        children: [
          for (final k in [
            'Enter',
            'Tab',
            'Backspace',
            'Escape',
            'ArrowLeft',
            'ArrowRight',
          ])
            TextButton(
              onPressed: c.locked
                  ? null
                  : () => c.send({
                      'type': 'keypress',
                      'keys': [k],
                    }),
              child: Text(k),
            ),
        ],
      ),
    );
    final row = Row(
      children: [
        IconButton(onPressed: widget.close, icon: const Icon(Icons.close)),
        Expanded(
          child: TextField(
            controller: text,
            autofocus: true,
            obscureText: hidden,
            autocorrect: false,
            enableSuggestions: false,
            enableIMEPersonalizedLearning: false,
            autofillHints: null,
            enableInteractiveSelection: false,
            smartQuotesType: SmartQuotesType.disabled,
            smartDashesType: SmartDashesType.disabled,
            maxLength: 4096,
            decoration: InputDecoration(
              isDense: true,
              counterText: '',
              hintText: context.tr('一次性输入'),
            ),
            onSubmitted: (_) => send(),
          ),
        ),
        IconButton(
          onPressed: () => setState(() => hidden = !hidden),
          icon: Icon(hidden ? Icons.visibility : Icons.visibility_off),
        ),
        IconButton(
          onPressed: c.locked ? null : send,
          icon: const Icon(Icons.send),
        ),
        if (widget.landscape) Flexible(child: keys),
      ],
    );
    return SizedBox(
      height: widget.landscape ? 46 : 84,
      child: Column(
        children: [
          Expanded(child: row),
          if (!widget.landscape) SizedBox(height: 38, child: keys),
        ],
      ),
    );
  }
}
