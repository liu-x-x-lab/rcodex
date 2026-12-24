part of 'botgroup_message_card.dart';

class _BotGroupMessageAttachments extends StatelessWidget {
  const _BotGroupMessageAttachments({
    required this.alignEnd,
    required this.groupId,
    required this.attachments,
    required this.gatewayConfig,
    this.namespaceId,
    required this.gatewayApi,
  });

  final bool alignEnd;
  final String groupId;
  final List<SessionAttachmentModel> attachments;
  final AuthConfig? gatewayConfig;
  final String? namespaceId;
  final BotGroupMessageApi gatewayApi;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final config = gatewayConfig;
    final images = attachments.where((a) => a.isImage).toList(growable: false);
    final files = attachments.where((a) => !a.isImage).toList(growable: false);

    return Padding(
      padding: const EdgeInsets.only(top: 6),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (config != null && groupId.trim().isNotEmpty)
            ChatImageGrid(
              alignEnd: alignEnd,
              sources: [
                for (final image in images)
                  buildBotGroupAttachmentImageSource(
                    config: config,
                    groupId: groupId,
                    attachment: image,
                    namespaceId: namespaceId,
                  ),
              ],
            )
          else
            for (final image in images)
              _AttachmentFileCard(
                attachment: image,
                icon: Icons.image_outlined,
                tokens: tokens,
                onTap: null,
              ),
          for (final file in files)
            _AttachmentFileCard(
              attachment: file,
              icon: Icons.insert_drive_file_outlined,
              tokens: tokens,
              onTap: config == null || groupId.trim().isEmpty
                  ? null
                  : () => downloadAndSaveBotGroupBinary(
                      context,
                      fileName: file.originalName,
                      cacheKey: AttachmentFileCacheKey.forMessage(
                        config: config,
                        scope: AttachmentCacheScope.botgroup,
                        targetId: groupId,
                        namespaceId: namespaceId,
                        attachment: file,
                      ),
                      download: attachmentDownload(
                        gatewayApi,
                        config,
                        groupId,
                        file,
                      ),
                    ),
            ),
        ],
      ),
    );
  }
}

class _AttachmentFileCard extends StatelessWidget {
  const _AttachmentFileCard({
    required this.attachment,
    required this.icon,
    required this.tokens,
    required this.onTap,
  });

  final SessionAttachmentModel attachment;
  final IconData icon;
  final AppThemeTokens tokens;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 6),
      child: InkWell(
        key: ValueKey('botgroup-msg-attachment-${attachment.id}'),
        borderRadius: BorderRadius.circular(10),
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
          decoration: BoxDecoration(
            color: tokens.surfaceSoft,
            borderRadius: BorderRadius.circular(12),
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(icon, size: 16, color: tokens.textSecondary),
              const SizedBox(width: 8),
              Flexible(
                child: Text(
                  '${attachment.originalName} · ${attachment.readableSize}',
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: Theme.of(
                    context,
                  ).textTheme.labelMedium?.copyWith(color: tokens.textPrimary),
                ),
              ),
              if (onTap != null) ...[
                const SizedBox(width: 8),
                Icon(Icons.download_rounded, size: 16, color: tokens.primary),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

class _MentionAvatar extends StatefulWidget {
  const _MentionAvatar(this.onMention, this.child);
  final VoidCallback onMention;
  final Widget child;
  @override
  State<_MentionAvatar> createState() => _MentionAvatarState();
}

class _MentionAvatarState extends State<_MentionAvatar> {
  bool pressed = false;
  @override
  Widget build(BuildContext context) => GestureDetector(
    behavior: HitTestBehavior.opaque,
    onLongPress: () {
      widget.onMention();
      if (AppMotion.isReduced(context)) return;
      setState(() => pressed = true);
    },
    child: SizedBox.square(
      dimension: 44,
      child: Center(
        child: AnimatedScale(
          scale: pressed ? 0.92 : 1,
          duration: const Duration(milliseconds: 120),
          onEnd: () {
            if (pressed) setState(() => pressed = false);
          },
          child: widget.child,
        ),
      ),
    ),
  );
}
