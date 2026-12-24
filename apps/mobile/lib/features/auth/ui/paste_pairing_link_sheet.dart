part of '../../../screens/gateway_connection_qr_scan_screen.dart';

class _PastePairingLinkSheet extends StatefulWidget {
  const _PastePairingLinkSheet();

  @override
  State<_PastePairingLinkSheet> createState() => _PastePairingLinkSheetState();
}

class _PastePairingLinkSheetState extends State<_PastePairingLinkSheet> {
  final _controllerFocus = FocusNode();
  final TextEditingController _controller = TextEditingController();
  String? _inlineError;

  @override
  void initState() {
    super.initState();
    unawaited(_prefillFromClipboard());
  }

  Future<void> _prefillFromClipboard() async {
    try {
      final clip = await Clipboard.getData(Clipboard.kTextPlain);
      final clipText = clip?.text?.trim() ?? '';
      if (mounted &&
          _controller.text.isEmpty &&
          clipText.startsWith('rcodex-gateway://')) {
        _controller.text = clipText;
      }
    } catch (_) {
      // 忽略受限环境剪贴板读取失败
    }
  }

  @override
  void dispose() {
    _controllerFocus.dispose();
    _controller.dispose();
    super.dispose();
  }

  void _trySubmit() {
    try {
      final payload = GatewayConnectionQrPayload.parse(_controller.text);
      Navigator.of(context).pop(payload);
    } catch (_) {
      setState(() {
        _inlineError = context.tr('这不是 rCodex 连接二维码');
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    return SettingsDraftGuard(
      changes: _controller,
      dirty: () => _controller.text.isNotEmpty,
      child: SettingsScaffold(
        appBar: AppFloatingAppBar(title: Text(context.tr('粘贴配对链接'))),
        body: SingleChildScrollView(
          padding: const EdgeInsets.all(16),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              TextField(
                focusNode: _controllerFocus,
                controller: _controller,
                autofocus: true,
                maxLines: 3,
                minLines: 2,
                textInputAction: TextInputAction.done,
                onChanged: (_) {
                  if (_inlineError != null) {
                    setState(() {
                      _inlineError = null;
                    });
                  }
                },
                onSubmitted: (_) => _trySubmit(),
                decoration: InputDecoration(
                  suffixIcon: FieldClearAction(
                    _controller,
                    _controllerFocus,
                    token: true,
                  ),
                  hintText: context.tr('粘贴 rcodex-gateway://login?... 配对链接'),
                  errorText: _inlineError,
                ),
              ),
              const SizedBox(height: 16),
              Row(
                children: [
                  Expanded(
                    child: OutlinedButton(
                      onPressed: () => Navigator.of(context).maybePop(),
                      child: Text(context.tr('取消')),
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: FilledButton(
                      onPressed: _trySubmit,
                      child: Text(context.tr('确认登录')),
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}
