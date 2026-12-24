import 'package:flutter/material.dart';

import '../routing/app_router.dart';
import '../features/session_detail/state/preview_access.dart';
import '../l10n/app_text.dart';
import '../models/chat_message.dart';
import 'session_event_style.dart';
import '../theme/app_theme_tokens.dart';
import '../utils/interaction_time_formatter.dart';
import 'pi_historical_diff.dart';
import 'permission_denied_notice.dart';
import 'code_document_view.dart';
import 'session_content_link.dart';
import 'markdown_message_content.dart';
import 'motion/neon_shimmer_text.dart';

class SystemEventCard extends StatelessWidget {
  const SystemEventCard({super.key, required this.message});

  final ChatMessageModel message;

  static String _compactSummary(String text) {
    return text.replaceAll('\n', ' ').replaceAll(RegExp(r'\s+'), ' ').trim();
  }

  @override
  Widget build(BuildContext context) {
    final tone = sessionEventTone(message);
    final status = sessionEventStatus(message);
    final label = message.isCommand
        ? message.tag ?? context.tr('命令')
        : isSessionReasoningEvent(message)
        ? context.tr('思考')
        : message.eventType?.startsWith('context/compaction') == true
        ? context.tr('上下文')
        : switch (message.eventType) {
            'approval-requested' => context.tr('授权申请'),
            'approval-resolved' => context.tr('授权结果'),
            'focus' => context.tr('进度'),
            'notice' => context.tr('提示'),
            _ => context.tr('事件'),
          };
    return _CompactSystemEventTile(
      label: label,
      summary: _compactSummary(message.text),
      accentColor: sessionEventColor(context, tone),
      icon: sessionEventIcon(tone),
      status: status,
      timestamp: message.timestamp,
      details: message.details ?? const <ChatMessageDetail>[],
      permissionDenied: message.permissionDenied,
    );
  }
}

class _CompactSystemEventTile extends StatefulWidget {
  const _CompactSystemEventTile({
    required this.label,
    required this.summary,
    required this.accentColor,
    required this.icon,
    required this.status,
    required this.timestamp,
    required this.details,
    this.permissionDenied,
  });

  final String label;
  final String summary;
  final Color accentColor;
  final IconData icon;
  final SessionEventStatus? status;
  final String timestamp;
  final List<ChatMessageDetail> details;
  final Map<String, dynamic>? permissionDenied;

  @override
  State<_CompactSystemEventTile> createState() =>
      _CompactSystemEventTileState();
}

class _CompactSystemEventTileState extends State<_CompactSystemEventTile> {
  bool _expanded = false;

  @override
  Widget build(BuildContext context) {
    final hasDetails =
        widget.details.isNotEmpty || widget.permissionDenied != null;
    final textTheme = Theme.of(context).textTheme;
    final tokens = context.appThemeTokens;
    final timeLabel = formatInteractionTime(widget.timestamp);

    // 系统事件在长会话里数量很多，折叠态用“日志行”承载，避免卡片背景挤占正文阅读空间。
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 1),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Material(
            color: Colors.transparent,
            child: InkWell(
              onTap: hasDetails
                  ? () {
                      setState(() {
                        _expanded = !_expanded;
                      });
                    }
                  : null,
              borderRadius: BorderRadius.circular(8),
              child: Padding(
                padding: const EdgeInsets.fromLTRB(2, 2, 0, 2),
                child: LayoutBuilder(
                  builder: (context, constraints) => Row(
                    crossAxisAlignment: CrossAxisAlignment.center,
                    children: [
                      Container(
                        width: 3,
                        height: 16,
                        decoration: BoxDecoration(
                          color: widget.accentColor.withValues(alpha: 0.75),
                          borderRadius: BorderRadius.circular(999),
                        ),
                      ),
                      const SizedBox(width: 6),
                      Icon(widget.icon, size: 14, color: widget.accentColor),
                      const SizedBox(width: 4),
                      Container(
                        constraints: BoxConstraints(
                          minWidth: 34,
                          maxWidth: MediaQuery.sizeOf(context).width * 0.3,
                        ),
                        padding: const EdgeInsets.symmetric(
                          horizontal: 6,
                          vertical: 1,
                        ),
                        decoration: BoxDecoration(
                          color: widget.accentColor.withValues(alpha: 0.08),
                          borderRadius: BorderRadius.circular(999),
                        ),
                        child: Text(
                          widget.label,
                          textAlign: TextAlign.center,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: textTheme.labelSmall?.copyWith(
                            color: tokens.textSecondary,
                            fontSize: 10.5,
                            height: 1.15,
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          widget.summary,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: textTheme.bodySmall?.copyWith(
                            color: tokens.textPrimary,
                            fontSize: 12.5,
                            height: 1.22,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ),
                      if (timeLabel.isNotEmpty)
                        ConstrainedBox(
                          // 时间按内容收缩，剩余宽度交给摘要；按实际行宽限幅保护大字号。
                          constraints: BoxConstraints(
                            maxWidth: constraints.maxWidth * .35,
                          ),
                          child: Padding(
                            padding: const EdgeInsets.only(left: 8),
                            child: Text(
                              timeLabel,
                              textAlign: TextAlign.right,
                              maxLines: 1,
                              overflow: TextOverflow.fade,
                              softWrap: false,
                              style: textTheme.labelSmall?.copyWith(
                                color: tokens.textMuted,
                                fontSize: 10.5,
                                height: 1.15,
                                fontWeight: FontWeight.w700,
                              ),
                            ),
                          ),
                        ),
                    ],
                  ),
                ),
              ),
            ),
          ),
          if (widget.status case final status?)
            Padding(
              padding: const EdgeInsets.fromLTRB(13, 2, 0, 3),
              child: Text(
                '${status.tone == SessionEventTone.error ? 'Error' : 'Warning'}'
                '${status.exitCode == null ? '' : ' · ${context.tr('退出码')} ${status.exitCode}'}',
                key: const ValueKey('session-event-status'),
                style: textTheme.labelSmall?.copyWith(
                  color: tokens.textSecondary,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
          if (hasDetails)
            SpringAccordion(
              expanded: _expanded,
              child: Padding(
                padding: const EdgeInsets.fromLTRB(13, 1, 0, 5),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    if (widget.permissionDenied case final denial?)
                      PermissionDeniedNotice(denial: denial),
                    for (final detail in widget.details)
                      Padding(
                        padding: const EdgeInsets.only(top: 5),
                        child: _CommandDetailSection(
                          detail: detail,
                          accentColor: widget.accentColor,
                        ),
                      ),
                  ],
                ),
              ),
            ),
        ],
      ),
    );
  }
}

class _CommandDetailSection extends StatelessWidget {
  const _CommandDetailSection({
    required this.detail,
    required this.accentColor,
  });

  final ChatMessageDetail detail;
  final Color accentColor;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          detail.title,
          style: Theme.of(context).textTheme.bodySmall?.copyWith(
            color: tokens.textSecondary,
            fontSize: 11.5,
            height: 1.15,
            fontWeight: FontWeight.w700,
          ),
        ),
        const SizedBox(height: 3),
        if (detail.diffContentRef != null &&
            context.dependOnInheritedWidgetOfExactType<HistoricalDiffScope>() !=
                null)
          TextButton(
            onPressed: () {
              final load = context
                  .getInheritedWidgetOfExactType<HistoricalDiffScope>()!
                  .load;
              AppRouter.pushPage<void>(
                context,
                (_) => PiHistoricalDiffPage(
                  contentRef: detail.diffContentRef!,
                  path: detail.filePath,
                  load: load,
                ),
              );
            },
            child: Text(context.tr('查看历史补丁')),
          ),
        if (detail.contentRef != null)
          SessionContentLink(
            contentRef: detail.contentRef!,
            title: detail.title,
          ),
        Container(
          width: double.infinity,
          padding: const EdgeInsets.fromLTRB(7, 6, 7, 6),
          decoration: BoxDecoration(
            color: accentColor.withValues(alpha: 0.035),
            border: Border(
              left: BorderSide(
                color: accentColor.withValues(alpha: 0.24),
                width: 2,
              ),
            ),
          ),
          child: detail.isDiff
              ? SizedBox(
                  height: 360,
                  child: CodeDocumentView(
                    content: detail.body,
                    path: detail.filePath,
                    isDiff: true,
                  ),
                )
              : detail.isMarkdown
              ? MarkdownMessageContent(
                  text: detail.body,
                  foregroundColor: tokens.textPrimary,
                  codeBackgroundColor: tokens.surfaceSoft,
                  quoteAccentColor: accentColor,
                )
              : detail.body.split('\n').length > 20
              ? ConstrainedBox(
                  constraints: const BoxConstraints(maxHeight: 280),
                  child: Stack(
                    children: [
                      SingleChildScrollView(
                        padding: const EdgeInsets.only(bottom: 20),
                        child: SelectableText(
                          detail.body,
                          style: const TextStyle(
                            fontFamily: 'JetBrainsMono',
                            fontFamilyFallback: ['monospace'],
                            fontSize: 10.5,
                            height: 1.3,
                          ),
                        ),
                      ),
                      Positioned(
                        left: 0,
                        right: 0,
                        bottom: 0,
                        height: 20,
                        child: IgnorePointer(
                          child: DecoratedBox(
                            decoration: BoxDecoration(
                              gradient: LinearGradient(
                                begin: Alignment.topCenter,
                                end: Alignment.bottomCenter,
                                colors: [
                                  tokens.surfaceSoft.withValues(alpha: 0.0),
                                  tokens.surfaceSoft,
                                ],
                              ),
                            ),
                          ),
                        ),
                      ),
                    ],
                  ),
                )
              : SelectableText(
                  detail.body,
                  style: const TextStyle(
                    fontFamily: 'JetBrainsMono',
                    fontFamilyFallback: ['monospace'],
                    fontSize: 10.5,
                    height: 1.3,
                  ),
                ),
        ),
      ],
    );
  }
}
