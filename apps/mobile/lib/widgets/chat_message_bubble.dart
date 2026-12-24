import '../features/session_detail/state/preview_access.dart';
import '../theme/app_window_layout.dart';
import 'package:flutter/material.dart';
import 'message_reedit.dart';
import 'session_attachment_file_card.dart';
import 'package:flutter/services.dart';

import '../l10n/app_text.dart';
import '../l10n/domains/bot_memory_text.dart';
import '../models/auth_config.dart';
import '../models/chat_image.dart';
import '../models/chat_message.dart';
import '../models/memory_citation.dart';
import '../models/session_turn_speed.dart';
import '../theme/app_text_scale.dart';
import '../theme/app_theme_tokens.dart';
import '../utils/app_haptics.dart';
import '../utils/interaction_time_formatter.dart';
import 'assistant_message_content.dart';
import 'app_toast.dart';
import 'chat_image_preview.dart';
import 'session_content_link.dart';

class ChatMessageBubble extends StatelessWidget {
  const ChatMessageBubble({
    super.key,
    required this.message,
    this.turnSpeed,
    this.gatewayConfig,
    this.sessionId,
    this.namespaceId = '',
    this.gatewayApi = const GatewayApi(),
    this.onBranch,
  });

  static const _copyButtonSize = 22.0;

  final ChatMessageModel message;
  final SessionTurnSpeedModel? turnSpeed;
  final AuthConfig? gatewayConfig;
  final String? sessionId;
  final String namespaceId;
  final GatewayApi gatewayApi;
  final VoidCallback? onBranch;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final tokens = context.appThemeTokens;
    final isUser = message.isUser;
    final foregroundColor = isUser ? tokens.textPrimary : colorScheme.onSurface;
    // 助手回复保持整行阅读宽度；用户消息用弱表面块区分，不再额外加外框。
    final contentMaxWidth = isUser
        ? (AppPaneMetricsScope.widthOf(context) * 0.82).clamp(0.0, 460.0)
        : double.infinity;
    final statusLabel = message.isComplete
        ? context.tr('已完成')
        : context.tr('生成中...');
    final timeLabel = formatInteractionTime(message.timestamp);
    final footerLabel = timeLabel.isEmpty
        ? statusLabel
        : '$statusLabel · $timeLabel';
    final activeTurnSpeed =
        message.isAssistant &&
            message.isComplete &&
            turnSpeed != null &&
            turnSpeed!.tokensPerSecond > 0
        ? turnSpeed
        : null;

    return Align(
      alignment: isUser ? Alignment.centerRight : Alignment.centerLeft,
      child: ConstrainedBox(
        constraints: BoxConstraints(maxWidth: contentMaxWidth),
        child: Container(
          key: isUser ? const ValueKey('user-message-frame') : null,
          // 助手消息铺满可用宽度，让正文与底部操作共用右边缘。
          width: isUser ? null : double.infinity,
          margin: EdgeInsets.only(
            top: isUser ? 10 : 8,
            bottom: isUser ? 10 : 12,
            left: isUser ? 36 : 0,
            right: isUser ? 0 : 8,
          ),
          padding: EdgeInsets.symmetric(
            horizontal: isUser ? 12 : 0,
            vertical: isUser ? 10 : 2,
          ),
          decoration: isUser
              ? BoxDecoration(
                  // 使用语义实色替代低透明度叠加，确保浅色暖调与深色主题下对比度都稳定。
                  color: Theme.of(context).brightness == Brightness.dark
                      ? tokens.surfaceSoft
                      : tokens.primarySoft,
                  borderRadius: BorderRadius.circular(12),
                )
              : null,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              // 只有助手正文启用 Markdown，避免用户输入和系统卡片被错误解析。
              if (message.isAssistant)
                AssistantMessageContent(
                  message: message,
                  foregroundColor: foregroundColor,
                  codeBackgroundColor: colorScheme.surfaceContainerHighest,
                  quoteAccentColor: colorScheme.tertiary,
                  gatewayConfig: gatewayConfig,
                  sessionId: sessionId,
                  namespaceId: namespaceId,
                  gatewayApi: gatewayApi,
                )
              else if (isUser &&
                  message.text.trim().isNotEmpty &&
                  !message.isTextTruncated &&
                  MessageReeditScope.of(context) != null)
                GestureDetector(
                  behavior: HitTestBehavior.opaque,
                  onLongPress: () => showReeditSheet(context, message.text),
                  child: Text(
                    message.text,
                    textScaler: AppTextScale.bodyOf(context),
                    style: TextStyle(color: foregroundColor, height: 1.44),
                  ),
                )
              else
                SelectableText(
                  message.text,
                  textScaler: AppTextScale.bodyOf(context),
                  style: TextStyle(color: foregroundColor, height: 1.44),
                ),
              if (message.isAssistant && message.isTextTruncated) ...[
                Text(context.tr(message.contentRef == null
                  ? '正文预览已截断，完整内容未保留' : '正文较长，已显示预览')),
                if (message.contentRef != null)
                  SessionContentLink(contentRef: message.contentRef!, title: context.tr('完整回复'),
                    completeContentBuilder: message.isComplete ? (text) => AssistantMessageContent(
                      message: message.copyWith(text: text, isTextTruncated: false, contentBlocks: const []),
                      foregroundColor: foregroundColor,
                      codeBackgroundColor: colorScheme.surfaceContainerHighest,
                      quoteAccentColor: colorScheme.tertiary, gatewayConfig: gatewayConfig,
                      sessionId: sessionId, namespaceId: namespaceId, gatewayApi: gatewayApi,
                    ) : null),
              ],
              if (message.isAssistant && message.memoryCitation != null) ...[
                const SizedBox(height: 6),
                _MemoryCitationView(citation: message.memoryCitation!),
              ],
              if (message.workspaceFileRefs.isNotEmpty) ...[
                const SizedBox(height: 10),
                ...message.workspaceFileRefs.map(
                  (file) => Padding(
                    padding: const EdgeInsets.only(bottom: 6),
                    child: Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 10,
                        vertical: 8,
                      ),
                      decoration: BoxDecoration(
                        color: tokens.surfaceSoft,
                        borderRadius: BorderRadius.circular(8),
                      ),
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Icon(
                            Icons.alternate_email_rounded,
                            color: foregroundColor.withValues(alpha: 0.82),
                            size: 16,
                          ),
                          const SizedBox(width: 7),
                          Expanded(
                            child: Text(
                              '${file.path} · ${file.readableSize}',
                              maxLines: 3,
                              softWrap: true,
                              style: TextStyle(
                                color: foregroundColor.withValues(alpha: 0.86),
                                fontSize: 12,
                                fontWeight: FontWeight.w700,
                                height: 1.25,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ],
              if (message.generatedImages.isNotEmpty ||
                  message.attachments.isNotEmpty) ...[
                const SizedBox(height: 10),
                ChatImageGrid(
                  alignEnd: isUser,
                  sources: [
                    for (final image in message.generatedImages)
                      ChatImageSourceModel.fromGeneratedImage(
                        image: image,
                        namespaceId: namespaceId,
                        sessionId: sessionId ?? '',
                        config: gatewayConfig,
                      ),
                    for (final attachment in message.attachments)
                      if (attachment.isImage)
                        ChatImageSourceModel.fromSessionAttachment(
                          attachment: attachment,
                          config: gatewayConfig,
                          sessionId: sessionId,
                          namespaceId: namespaceId,
                        ),
                  ],
                ),
                ...message.attachments
                    .where((attachment) => !attachment.isImage)
                    .map(
                      (attachment) => Padding(
                        padding: const EdgeInsets.only(bottom: 6),
                        child: SessionAttachmentFileCard(
                          attachment: attachment,
                          gatewayApi: gatewayApi,
                          gatewayConfig: gatewayConfig,
                          sessionId: sessionId,
                          namespaceId: namespaceId,
                          foregroundColor: foregroundColor,
                        ),
                      ),
                    ),
              ],
              const SizedBox(height: 6),
              Row(
                children: [
                  // 状态文字独占操作以外的剩余宽度；loose Flexible 配合
                  // Spacer 会在短时间/短状态下留下空位，使复制按钮偏向中间。
                  Expanded(
                    child: activeTurnSpeed == null
                        ? Text(
                            footerLabel,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                              color: foregroundColor.withValues(alpha: 0.56),
                              fontSize: 12,
                            ),
                          )
                        : Wrap(
                            spacing: 8,
                            runSpacing: 2,
                            crossAxisAlignment: WrapCrossAlignment.center,
                            children: [
                              Text(
                                footerLabel,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: TextStyle(
                                  color: foregroundColor.withValues(
                                    alpha: 0.56,
                                  ),
                                  fontSize: 12,
                                ),
                              ),
                              _TurnSpeedMeta(
                                speed: activeTurnSpeed,
                                color: foregroundColor.withValues(alpha: 0.68),
                              ),
                            ],
                          ),
                  ),
                  if (onBranch != null)
                    PopupMenuButton<String>(
                      key: ValueKey('chat-message-branch-menu-${message.id}'),
                      tooltip: context.tr('消息操作'),
                      padding: EdgeInsets.zero,
                      constraints: const BoxConstraints(minWidth: 180),
                      icon: Icon(
                        Icons.more_horiz_rounded,
                        size: 20,
                        color: tokens.textMuted,
                      ),
                      onSelected: (_) => onBranch!(),
                      itemBuilder: (_) => [
                        PopupMenuItem(
                          value: 'branch',
                          child: Row(
                            children: [
                              const Icon(Icons.call_split_rounded, size: 18),
                              const SizedBox(width: 10),
                              Flexible(child: Text(context.tr('从这里分支'))),
                            ],
                          ),
                        ),
                      ],
                    ),
                  Tooltip(
                    message: context.tr('复制这条消息'),
                    child: SizedBox.square(
                      key: const ValueKey('chat-message-copy-button-hit-area'),
                      dimension: _copyButtonSize,
                      // 复制按钮只作为状态行的轻量辅助操作，固定小尺寸避免撑高气泡底部留白。
                      child: Material(
                        type: MaterialType.transparency,
                        child: InkResponse(
                          onTap: () async {
                            await Clipboard.setData(
                              ClipboardData(text: message.text),
                            );
                            if (!context.mounted) {
                              return;
                            }
                            AppHaptics.tick();
                            AppToast.showSuccess(
                              context,
                              context.tr('已复制消息内容'),
                            );
                          },
                          containedInkWell: true,
                          radius: 13,
                          borderRadius: BorderRadius.circular(11),
                          child: Center(
                            child: Icon(
                              Icons.copy_all_rounded,
                              size: 14,
                              color: foregroundColor.withValues(alpha: 0.62),
                            ),
                          ),
                        ),
                      ),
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

class _TurnSpeedMeta extends StatelessWidget {
  const _TurnSpeedMeta({required this.speed, required this.color});

  final SessionTurnSpeedModel speed;
  final Color color;

  @override
  Widget build(BuildContext context) {
    final secs = (speed.generationMs / 1000).clamp(0.1, 86400.0).toStringAsFixed(1);
    final label =
        '${speed.tokensPerSecond.toStringAsFixed(1)} tok/s · ${secs}s · ${speed.outputTokens} tok';
    final tipParts = <String>[
      if (speed.totalMs != null && speed.totalMs! > 0)
        '${context.tr('总耗时')} ${(speed.totalMs! / 1000).toStringAsFixed(1)}s',
      if (speed.nonLlmMs != null && speed.nonLlmMs! > 0)
        '${context.tr('工具与等待')} ${(speed.nonLlmMs! / 1000).toStringAsFixed(1)}s',
      if (speed.ttftMs != null && speed.ttftMs! >= 0)
        'TTFT ${(speed.ttftMs! / 1000).toStringAsFixed(2)}s',
    ];
    final text = Text(
      label,
      key: const ValueKey('chat-message-turn-speed'),
      style: TextStyle(
        color: color,
        fontSize: 11.5,
        fontWeight: FontWeight.w500,
        fontFeatures: const [FontFeature.tabularFigures()],
      ),
    );
    if (tipParts.isEmpty) {
      return text;
    }
    return Tooltip(
      message: tipParts.join(' · '),
      triggerMode: TooltipTriggerMode.tap,
      child: text,
    );
  }
}

class _MemoryCitationView extends StatelessWidget {
  const _MemoryCitationView({required this.citation});

  final MemoryCitationModel citation;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return Theme(
      data: Theme.of(context).copyWith(dividerColor: Colors.transparent),
      child: ExpansionTile(
        key: const ValueKey('memory-citation-expansion'),
        tilePadding: EdgeInsets.zero,
        childrenPadding: const EdgeInsets.only(left: 28, right: 4, bottom: 6),
        visualDensity: VisualDensity.compact,
        leading: Icon(
          Icons.psychology_alt_outlined,
          size: 18,
          color: colorScheme.primary,
        ),
        title: Text(
          BotMemoryText.memoryCitationSourceLabel(citation.sourceThreadCount),
          style: Theme.of(context).textTheme.bodySmall?.copyWith(
            color: colorScheme.primary,
            fontWeight: FontWeight.w700,
          ),
        ),
        children: citation.entries
            .map(
              (entry) => Padding(
                padding: const EdgeInsets.only(bottom: 6),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('• ', style: TextStyle(color: colorScheme.primary)),
                    Expanded(
                      child: SelectableText(
                        entry.note,
                        style: Theme.of(context).textTheme.bodySmall,
                      ),
                    ),
                  ],
                ),
              ),
            )
            .toList(growable: false),
      ),
    );
  }
}
