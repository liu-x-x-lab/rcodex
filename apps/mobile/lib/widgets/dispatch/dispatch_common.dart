import 'package:flutter/material.dart';
import '../../features/botgroups/state/group_access.dart';
import '../../l10n/app_text.dart';
import '../../theme/app_theme_tokens.dart';
import '../app_dialog.dart';
import '../settings_ui.dart';

String dispatchError(Object error) =>
    switch (error is GatewayApiException ? error.statusCode : null) {
      404 || 503 => '当前网关暂不支持此功能',
      429 => '操作过于频繁，请稍后再试',
      _ => '操作失败，请稍后重试',
    };

Widget dispatchErrorBanner(BuildContext context, String message) => Semantics(
  liveRegion: true,
  child: SettingsNotice(
    message: context.tr(message),
    tone: SettingsNoticeTone.danger,
  ),
);

String dispatchTime(String value) {
  final time = DateTime.tryParse(value)?.toLocal();
  return time == null
      ? ''
      : ' ${time.hour.toString().padLeft(2, '0')}:${time.minute.toString().padLeft(2, '0')}';
}

Widget dispatchSwitch(
  BuildContext context,
  String text,
  bool value,
  ValueChanged<bool>? change,
) => SwitchListTile.adaptive(
  contentPadding: const EdgeInsets.symmetric(horizontal: 12),
  tileColor: context.appThemeTokens.surfaceSoft,
  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
  title: Text(context.tr(text)),
  value: value,
  onChanged: change,
);

Widget dispatchField(
  BuildContext context,
  String label,
  ValueChanged<String> change, {
  String? initial,
}) => TextFormField(
  initialValue: initial,
  onChanged: change,
  minLines: initial == null ? 1 : 3,
  maxLines: initial == null ? 1 : 6,
  decoration: InputDecoration(
    hintText: context.tr(label),
    enabledBorder: OutlineInputBorder(
      borderRadius: BorderRadius.circular(14),
      borderSide: BorderSide.none,
    ),
    focusedBorder: OutlineInputBorder(
      borderRadius: BorderRadius.circular(14),
      borderSide: BorderSide(color: context.appThemeTokens.primary, width: 1.5),
    ),
    filled: true,
    fillColor: context.appThemeTokens.surfaceSoft,
    border: OutlineInputBorder(
      borderRadius: BorderRadius.circular(14),
      borderSide: BorderSide.none,
    ),
  ),
);

const dispatchSpinner = SizedBox.square(
  dimension: 16,
  child: CircularProgressIndicator(strokeWidth: 2),
);

class DispatchForm extends StatefulWidget {
  const DispatchForm({
    super.key,
    required this.title,
    required this.action,
    required this.dirty,
    required this.children,
    required this.submit,
  });
  final String title, action;
  final bool dirty;
  final List<Widget> children;
  final Future<void> Function()? submit;
  @override
  State<DispatchForm> createState() => _DispatchFormState();
}

class _DispatchFormState extends State<DispatchForm> {
  bool busy = false;
  String? error;
  Future<void> close() async {
    if (busy) return;
    if (widget.dirty &&
        !await showAppConfirmDialog(
          context,
          title: context.tr('放弃修改？'),
          cancelLabel: context.tr('继续编辑'),
          confirmLabel: context.tr('放弃'),
          destructive: true,
        )) {
      return;
    }
    if (mounted) Navigator.pop(context);
  }

  Future<void> send() async {
    if (busy || widget.submit == null) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await widget.submit!();
      if (mounted) Navigator.pop(context, true);
    } catch (e) {
      if (mounted) {
        setState(() {
          busy = false;
          error = dispatchError(e);
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) => PopScope(
    canPop: !busy && !widget.dirty,
    onPopInvokedWithResult: (didPop, _) {
      if (!didPop) close();
    },
    child: Padding(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  context.tr(widget.title),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: Theme.of(context).textTheme.titleMedium,
                ),
              ),
              IconButton(
                tooltip: context.tr('关闭'),
                onPressed: busy ? null : close,
                icon: const Icon(Icons.close),
              ),
            ],
          ),
          if (error != null)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: dispatchErrorBanner(context, error!),
            ),
          Flexible(
            child: SingleChildScrollView(
              child: AbsorbPointer(
                absorbing: busy,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  spacing: 8,
                  children: widget.children,
                ),
              ),
            ),
          ),
          const SizedBox(height: 8),
          SizedBox(
            width: double.infinity,
            child: FilledButton(
              onPressed: busy || widget.submit == null ? null : send,
              child: busy
                  ? dispatchSpinner
                  : Text(
                      context.tr(widget.action),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
            ),
          ),
        ],
      ),
    ),
  );
}
