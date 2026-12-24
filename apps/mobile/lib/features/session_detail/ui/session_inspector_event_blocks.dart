part of 'session_event_inspector_sheet_view.dart';

class _InspectorTabView extends StatelessWidget {
  const _InspectorTabView({
    required this.hint,
    required this.events,
    required this.eventLabelBuilder,
    required this.eventSummaryBuilder,
    required this.prettyJsonBuilder,
  });

  final String hint;
  final List<GatewayEvent> events;
  final String Function(GatewayEvent event) eventLabelBuilder;
  final String Function(GatewayEvent event) eventSummaryBuilder;
  final String Function(Object? value) prettyJsonBuilder;

  bool _shouldHideRawPayload(GatewayEvent event) {
    final payload = event.payload ?? const <String, dynamic>{};
    final eventType = payload['eventType']?.toString() ?? '';
    return eventType == 'item/agentMessage/delta' ||
        eventType == 'item/commandExecution/outputDelta' ||
        eventType == 'turn/diff/updated';
  }

  @override
  Widget build(BuildContext context) {
    if (events.isEmpty) {
      return Center(
        child: Text(
          context.tr('当前分类下暂无记录'),
          style: Theme.of(context).textTheme.bodyMedium,
        ),
      );
    }

    final colorScheme = Theme.of(context).colorScheme;
    final textTheme = Theme.of(context).textTheme;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          hint,
          style: textTheme.bodySmall?.copyWith(
            color: colorScheme.onSurfaceVariant,
          ),
        ),
        const SizedBox(height: 10),
        Expanded(
          child: ListView.separated(
            itemCount: events.length,
            separatorBuilder: (_, _) => const SizedBox(height: 8),
            itemBuilder: (context, index) {
              final event = events[index];
              final payload = event.payload ?? const <String, dynamic>{};
              final accent = _eventAccentColor(context, event);
              return Material(
                color: context.appThemeTokens.surfaceSoft,
                clipBehavior: Clip.antiAlias,
                shape: RoundedRectangleBorder(
                  borderRadius: AppSettingsStyle.controlRadius,
                ),
                child: IntrinsicHeight(
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Container(width: 3, color: accent),
                      Expanded(
                        child: Theme(
                          data: Theme.of(
                            context,
                          ).copyWith(dividerColor: Colors.transparent),
                          child: ExpansionTile(
                            tilePadding: const EdgeInsets.fromLTRB(11, 2, 8, 2),
                            childrenPadding: const EdgeInsets.fromLTRB(
                              11,
                              0,
                              11,
                              11,
                            ),
                            iconColor: colorScheme.onSurfaceVariant,
                            collapsedIconColor: colorScheme.onSurfaceVariant,
                            title: Row(
                              children: [
                                Expanded(
                                  child: Text(
                                    eventLabelBuilder(event),
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: textTheme.titleSmall?.copyWith(
                                      fontWeight: FontWeight.w600,
                                    ),
                                  ),
                                ),
                                const SizedBox(width: 8),
                                Text(
                                  _formatEventTime(event.timestamp),
                                  style: textTheme.bodySmall?.copyWith(
                                    color: colorScheme.onSurfaceVariant,
                                    fontFeatures: const [
                                      FontFeature.tabularFigures(),
                                    ],
                                  ),
                                ),
                              ],
                            ),
                            subtitle: Padding(
                              padding: const EdgeInsets.only(top: 3),
                              child: Text(
                                eventSummaryBuilder(event),
                                maxLines: 2,
                                overflow: TextOverflow.ellipsis,
                                style: textTheme.bodySmall?.copyWith(
                                  color: colorScheme.onSurfaceVariant,
                                  height: 1.32,
                                ),
                              ),
                            ),
                            children: [
                              _EventBlock(
                                title: context.tr('时间'),
                                body: event.timestamp,
                              ),
                              _EventBlock(
                                title: context.tr('记录类型'),
                                body: event.type,
                              ),
                              if ((event.sessionId ?? '').isNotEmpty)
                                _EventBlock(
                                  title: context.tr('会话 ID'),
                                  body: event.sessionId!,
                                ),
                              if ((payload['eventType']?.toString() ?? '')
                                      .isNotEmpty &&
                                  !_shouldHideRawPayload(event))
                                _EventBlock(
                                  title: context.tr('数据类型'),
                                  body: payload['eventType']!.toString(),
                                ),
                              if (!_shouldHideRawPayload(event))
                                _EventBlock(
                                  title: context.tr('原始数据'),
                                  body: prettyJsonBuilder(payload),
                                  codeBlock: true,
                                ),
                            ],
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              );
            },
          ),
        ),
      ],
    );
  }

  String _formatEventTime(String value) {
    final dateTime = DateTime.tryParse(value);
    if (dateTime == null) {
      return '';
    }

    final local = dateTime.toLocal();
    return '${local.hour.toString().padLeft(2, '0')}:'
        '${local.minute.toString().padLeft(2, '0')}';
  }

  Color _eventAccentColor(BuildContext context, GatewayEvent event) {
    final payload = event.payload ?? const <String, dynamic>{};
    final eventType = payload['eventType']?.toString() ?? '';
    final colorScheme = Theme.of(context).colorScheme;
    final tokens = context.appThemeTokens;

    if (event.type.startsWith('approval') ||
        event.type.startsWith('input') ||
        eventType.contains('Approval') ||
        eventType.contains('requestApproval')) {
      return tokens.warning;
    }
    if (eventType.startsWith('item/commandExecution') ||
        eventType == 'turn/diff/updated' ||
        payload['stream'] == 'stdout' ||
        payload['stream'] == 'stderr') {
      return tokens.success;
    }
    if (event.type == 'session-finished' ||
        event.type == 'session-status' ||
        eventType.startsWith('thread/') ||
        eventType.startsWith('turn/')) {
      return colorScheme.primary;
    }
    return colorScheme.outline;
  }
}

class _EventBlock extends StatelessWidget {
  const _EventBlock({
    required this.title,
    required this.body,
    this.codeBlock = false,
  });

  final String title;
  final String body;
  final bool codeBlock;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final textTheme = Theme.of(context).textTheme;

    return Padding(
      padding: const EdgeInsets.only(top: 9),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            title,
            style: textTheme.bodySmall?.copyWith(
              color: colorScheme.onSurfaceVariant,
              fontWeight: FontWeight.w600,
            ),
          ),
          const SizedBox(height: 5),
          Container(
            width: double.infinity,
            padding: EdgeInsets.all(codeBlock ? 10 : 8),
            decoration: BoxDecoration(
              color: context.appThemeTokens.surface,
              borderRadius: AppSettingsStyle.controlRadius,
            ),
            child: SelectableText(
              body,
              style: TextStyle(
                fontFamily: codeBlock ? 'JetBrainsMono' : null,
                fontFamilyFallback: codeBlock ? const ['monospace'] : null,
                fontSize: codeBlock ? 11 : null,
                height: codeBlock ? 1.42 : 1.32,
                color: colorScheme.onSurface,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _DiagnosticsSummaryBar extends StatelessWidget {
  const _DiagnosticsSummaryBar({required this.count});

  final int count;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final textTheme = Theme.of(context).textTheme;

    return Container(
      width: double.infinity,
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
      decoration: BoxDecoration(
        color: colorScheme.surfaceContainerHighest.withValues(alpha: 0.14),
        borderRadius: AppSettingsStyle.controlRadius,
      ),
      child: Row(
        children: [
          Icon(
            Icons.manage_search_rounded,
            size: 17,
            color: colorScheme.primary,
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              SessionText.recentLowLevelEvents(count),
              style: textTheme.bodySmall?.copyWith(
                color: colorScheme.onSurfaceVariant,
              ),
            ),
          ),
        ],
      ),
    );
  }
}
