import 'dart:async';
import 'package:flutter/material.dart';
import '../../../l10n/app_text.dart';
import '../../../models/session_attachment.dart';
import '../../../widgets/media_picker_actions.dart';
import '../../../widgets/pending_image_strip.dart';
import '../../../shared/composer/unified_chat_composer_view.dart'
    show UnifiedInlineAttachmentChip;
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/session_detail/session_add_sheet.dart';
import '../state/session_creation_controller.dart';

class DraftAttachmentButton extends StatefulWidget {
  const DraftAttachmentButton(this.creation, {super.key});
  final SessionCreationController creation;
  @override
  State<DraftAttachmentButton> createState() => _DraftAttachmentButtonState();
}

class _DraftAttachmentButtonState extends State<DraftAttachmentButton> {
  bool spinning = false;

  Future<void> pick() async {
    final c = widget.creation;
    final version = c.draftVersion;
    final draft = c.attachments;
    if (draft.picking || c.creating) return;
    draft.picking = true;
    c.refresh();
    Timer? timer;
    try {
      final action = await showAttachmentMenu(
        context,
        remaining: draft.remaining,
      );
      if (!mounted ||
          action == null ||
          !c.active ||
          version != c.draftVersion) {
        return;
      }
      timer = Timer(const Duration(milliseconds: 200), () {
        if (mounted) setState(() => spinning = true);
      });
      final files = await pickChatAttachments(
        context,
        remaining: draft.remaining,
        action: action,
      );
      if (!mounted || !c.active || version != c.draftVersion || files.isEmpty) {
        return;
      }
      c.error = null;
      for (final file in files) {
        final path = file.path;
        if (draft.remaining == 0) {
          c.error = '单条消息最多附带 5 个附件';
          break;
        }
        if (path == null || path.isEmpty || file.sizeBytes > 20 * 1024 * 1024) {
          c.error = file.sizeBytes > 20 * 1024 * 1024
              ? (AppText.isCurrentEnglish
                    ? 'File exceeds 20 MB'
                    : '附件不能超过 20 MB')
              : '无法读取所选文件';
          continue;
        }
        draft.addAttachments([
          PendingSessionAttachmentModel(
            name: file.fileName,
            path: path,
            size: file.sizeBytes,
          ),
        ]);
      }
    } catch (_) {
      if (c.active && version == c.draftVersion) c.error = '无法读取所选文件';
    } finally {
      timer?.cancel();
      if (mounted && spinning) setState(() => spinning = false);
      draft.picking = false;
      c.refresh();
    }
  }

  @override
  Widget build(BuildContext context) => SizedBox(
    width: 44,
    height: 44,
    child: IconButton(
      tooltip: context.tr('添加附件'),
      onPressed: widget.creation.creating || widget.creation.attachments.picking
          ? null
          : pick,
      icon: spinning
          ? const SizedBox.square(
              dimension: 18,
              child: CircularProgressIndicator(strokeWidth: 2),
            )
          : const Icon(Icons.add_rounded),
    ),
  );
}

class DraftAttachmentStrip extends StatelessWidget {
  const DraftAttachmentStrip(this.creation, {super.key});
  final SessionCreationController creation;
  @override
  Widget build(BuildContext context) {
    final files = creation.attachments.pendingAttachments;
    return SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      child: Row(
        children: [
          for (final (index, file) in files.indexed)
            if (!isSupportedSessionImageAttachment(file.name))
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 3),
                child: UnifiedInlineAttachmentChip(
                  label: '${file.name} · ${file.readableSize}',
                  icon: Icons.insert_drive_file_outlined,
                  iconColor: context.appThemeTokens.textSecondary,
                  backgroundColor: context.appThemeTokens.surfaceSoft,
                  enabled: !creation.creating && !creation.attachments.picking,
                  removeTooltip: context.tr('移除附件'),
                  onRemove: () => creation.removeAttachment(index),
                ),
              )
            else
              Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  PendingImageStrip(images: [file]),
                  SizedBox.square(
                    dimension: 44,
                    child: IconButton(
                      tooltip: context.tr('移除附件'),
                      icon: const Icon(Icons.close_rounded, size: 18),
                      onPressed:
                          creation.creating || creation.attachments.picking
                          ? null
                          : () => creation.removeAttachment(index),
                    ),
                  ),
                ],
              ),
        ],
      ),
    );
  }
}
