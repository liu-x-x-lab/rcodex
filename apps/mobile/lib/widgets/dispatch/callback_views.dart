import '../markdown_message_content.dart';
import 'dispatch_body.dart';
import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import '../../l10n/app_text.dart';
import '../../models/botgroup.dart';
import '../../models/taskbot.dart';
import '../../theme/app_theme_tokens.dart';
import '../app_modal_bottom_sheet.dart';
import '../app_toast.dart';
import 'dispatch_common.dart';
import 'dispatch_sheet.dart';

class CallbackReceiptCard extends StatelessWidget {
  const CallbackReceiptCard({
    super.key,
    required this.session,
    required this.message,
    required this.open,
  });
  final DispatchSession session;
  final TaskBotChatMessage message;
  final void Function(String, int) open;
  Future<void> preview(
    BuildContext context,
    TaskBotGroupCallbackArtifactRef file,
    MarkdownMessageContent body,
  ) async {
    try {
      final uri = Uri.tryParse(file.url);
      if (uri != null &&
          ['https', 'http'].contains(uri.scheme) &&
          uri.host.isNotEmpty &&
          uri.userInfo.isEmpty &&
          await launchUrl(uri)) {
        return;
      }
      if (!context.mounted) return;
      final path = file.path.isNotEmpty
          ? file.path
          : uri?.scheme == 'file' ? file.url : '';
      if (path.isEmpty) throw const FormatException();
      await body.openGroupArtifact(
        context,
        file.kind == 'attachment' ? 'attachments/$path' : path,
      );
    } catch (_) {
      if (context.mounted) AppToast.showError(context, context.tr('无法预览文件'));
    }
  }

  @override
  Widget build(BuildContext context) {
    final meta = message.groupCallback!;
    final tokens = context.appThemeTokens;
    final failed = meta.status == 'failed';
    final tone = failed ? tokens.danger : tokens.success;
    final body = MarkdownMessageContent(
      text: message.content,
      foregroundColor: tokens.textPrimary,
      codeBackgroundColor: tokens.surface,
      quoteAccentColor: tokens.primary,
      gatewayConfig: session.config,
      gatewayApi: session.api,
      botGroupId: meta.groupId,
      selectable: false,
    );
    void jump() => open(meta.groupId, meta.finalMessageSeq);
    return Container(
      decoration: BoxDecoration(
        color: tokens.surfaceSoft,
        borderRadius: BorderRadius.circular(14),
        border: Border(left: BorderSide(color: tone, width: 2.5)),
      ),
      padding: const EdgeInsets.all(12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  meta.groupName,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontWeight: FontWeight.w600),
                ),
              ),
              StatusLabel(context.tr(failed ? '异常中断' : '已完成'), tone),
            ],
          ),
          Row(
            children: [
              Expanded(
                child: Text(
                  meta.finalSenderName,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(color: tokens.textSecondary, fontSize: 12),
                ),
              ),
              TextButton(
                style: TextButton.styleFrom(minimumSize: const Size(0, 44)),
                onPressed: jump,
                child: Text('${context.tr('查看群回复')} ›'),
              ),
            ],
          ),
          if (message.content.trim().isNotEmpty)
            DispatchBody(
              key: ValueKey((meta.groupId, meta.finalMessageSeq)),
              background: tokens.surfaceSoft,
              child: SelectionArea(child: body),
            )
          else if (failed && meta.artifacts.isEmpty)
            Text(context.tr('协作群执行异常中断，请前往群聊查看详情')),
          if (meta.threadFallbackToPrimary) Text(context.tr('原会话不可用，已回传至主会话')),
          if (meta.truncated)
            TextButton(
              onPressed: jump,
              child: Text(context.tr('部分内容已省略，查看群内完整回复')),
            ),
          if (meta.artifacts.isNotEmpty)
            Wrap(
              spacing: 8,
              children: [
                for (final f in meta.artifacts)
                  ActionChip(
                    avatar: Icon(Icons.insert_drive_file_outlined, size: 16),
                    side: BorderSide.none,
                    materialTapTargetSize: MaterialTapTargetSize.padded,
                    backgroundColor: context.appThemeTokens.surface,
                    label: Text(
                      f.label,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                    onPressed: f.path.isEmpty && f.url.isEmpty
                        ? jump
                        : () => preview(context, f, body),
                  ),
              ],
            ),
        ],
      ),
    );
  }
}

class StatusLabel extends StatelessWidget {
  const StatusLabel(this.label, this.color, {super.key});
  final String label;
  final Color color;
  @override
  Widget build(BuildContext context) => Row(
    mainAxisSize: MainAxisSize.min,
    children: [
      const SizedBox(width: 6),
      CircleAvatar(radius: 3, backgroundColor: color),
      const SizedBox(width: 5),
      Flexible(
        child: Text(
          label,
          style: TextStyle(
            fontSize: 11.5,
            color: context.appThemeTokens.textSecondary,
            fontFeatures: const [FontFeature.tabularFigures()],
          ),
        ),
      ),
    ],
  );
}

class CallbackBadge extends StatelessWidget {
  const CallbackBadge({
    super.key,
    required this.source,
    required this.state,
    required this.open,
    this.retry,
  });
  final BotGroupDispatchedFromMeta source;
  final BotGroupTaskCallbackState? state;
  final VoidCallback open;
  final VoidCallback? retry;
  @override
  Widget build(BuildContext context) => Wrap(
    crossAxisAlignment: WrapCrossAlignment.center,
    children: [
      TextButton(
        style: TextButton.styleFrom(
          backgroundColor: context.appThemeTokens.surfaceSoft,
          minimumSize: const Size(0, 44),
        ),
        onPressed: open,
        child: Text(
          '${context.tr('来自')} ${source.sourceBotName} ›',
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
        ),
      ),
      if (state?.status == 'failed') ...[
        StatusLabel(context.tr('回传失败'), context.appThemeTokens.danger),
        if (retry != null)
          TextButton(
            style: TextButton.styleFrom(
              foregroundColor: context.appThemeTokens.danger,
              minimumSize: const Size(0, 44),
            ),
            onPressed: retry,
            child: Text(context.tr('重试回传')),
          ),
      ] else if (state?.status == 'delivered')
        StatusLabel(
          context.tr(state?.mode == 'manual' ? '已手动回传' : '已自动回传') +
              dispatchTime(state!.deliveredAt),
          context.appThemeTokens.success,
        )
      else if (source.autoCallback || state != null)
        StatusLabel(context.tr('等待回传'), context.appThemeTokens.textMuted),
    ],
  );
}

Future<bool> showCallbackSheet(
  BuildContext context,
  String name,
  String content,
  Future<void> Function(String, bool) submit,
) async {
  var text = content, wake = true;
  return await showAppModalBottomSheet<bool>(
        context: context,
        isScrollControlled: true,
        maxHeightRatio: .85,
        isDismissible: false,
        enableDrag: false,
        showDragHandle: false,
        builder: (_) => StatefulBuilder(
          builder: (ctx, update) => DispatchForm(
            title: '回传给',
            action: '确认回传',
            dirty: text != content || !wake,
            submit: text.trim().isEmpty
                ? null
                : () => submit(text.trim(), wake),
            children: [
              Row(
                children: [
                  CircleAvatar(child: Text(name.characters.take(1).toString())),
                  const SizedBox(width: 8),
                  Expanded(child: Text(name)),
                ],
              ),
              dispatchField(
                ctx,
                '摘要',
                (s) => update(() => text = s),
                initial: content,
              ),
              dispatchSwitch(
                ctx,
                '回传后唤醒继续',
                wake,
                (v) => update(() => wake = v),
              ),
            ],
          ),
        ),
      ) ??
      false;
}
