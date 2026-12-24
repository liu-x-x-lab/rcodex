import 'dart:convert';

import 'package:flutter/material.dart';
import '../../../theme/app_settings_style.dart';

import '../../../l10n/app_text.dart';
import '../../../l10n/domains/session_text.dart';
import '../../../models/gateway_event.dart';
import '../../../theme/app_theme_tokens.dart';

part 'session_inspector_event_blocks.dart';

class SessionEventInspectorSheet extends StatelessWidget {
  const SessionEventInspectorSheet({super.key, required this.events});

  final List<GatewayEvent> events;

  static const List<String> _tabs = <String>[
    'all',
    'status',
    'command',
    'approval',
    'raw',
  ];

  bool _isAssistantReplyStreamEvent(GatewayEvent event) {
    final payload = event.payload ?? const <String, dynamic>{};
    final eventType = payload['eventType']?.toString().trim() ?? '';
    return eventType == 'item/agentMessage/delta';
  }

  String _prettyJson(Object? value) {
    if (value == null) {
      return 'null';
    }

    const encoder = JsonEncoder.withIndent('  ');
    try {
      return encoder.convert(value);
    } catch (_) {
      return value.toString();
    }
  }

  String _eventLabel(GatewayEvent event) {
    final payload = event.payload ?? const <String, dynamic>{};
    final eventType = payload['eventType']?.toString().trim() ?? '';
    switch (eventType) {
      case 'item/agentMessage/delta':
        return AppText.current('助手回复片段');
      case 'item/commandExecution/outputDelta':
        return AppText.current('命令输出片段');
      case 'turn/diff/updated':
        return AppText.current('代码变更记录');
      case 'thread/tokenUsage/updated':
        return AppText.current('用量更新');
    }

    if (event.type == 'approval-requested') {
      return AppText.current('授权申请');
    }
    if (event.type == 'approval-resolved') {
      return AppText.current('授权结果');
    }
    if (event.type == 'input-requested') {
      return AppText.current('选择题请求');
    }
    if (event.type == 'input-resolved') {
      return AppText.current('选择题结果');
    }

    return eventType.isNotEmpty ? eventType : event.type;
  }

  String _eventSummary(GatewayEvent event) {
    final payload = event.payload ?? const <String, dynamic>{};
    final eventType = payload['eventType']?.toString() ?? '';
    final stream = payload['stream']?.toString() ?? '';
    final chunk = payload['chunk']?.toString().trim() ?? '';

    if (event.type == 'approval-requested' ||
        event.type == 'approval-resolved') {
      final approval =
          (payload['approval'] as Map?)?.cast<String, dynamic>() ??
          const <String, dynamic>{};
      return approval['summary']?.toString() ?? event.type;
    }

    if (event.type == 'input-requested' || event.type == 'input-resolved') {
      final request =
          (payload['request'] as Map?)?.cast<String, dynamic>() ??
          const <String, dynamic>{};
      return request['summary']?.toString() ?? event.type;
    }

    if ((eventType == 'item/agentMessage/delta' ||
            eventType == 'item/commandExecution/outputDelta') &&
        chunk.isNotEmpty) {
      final normalized = chunk.replaceAll(RegExp(r'\s+'), ' ').trim();
      if (normalized.isNotEmpty) {
        return normalized.length > 80
            ? '${normalized.substring(0, 77)}...'
            : normalized;
      }
      return AppText.current('输出内容更新');
    }

    if (eventType == 'turn/diff/updated') {
      return AppText.current('检测到代码变更；日常审阅请到 文件 > 改动。');
    }

    if (eventType.isNotEmpty && chunk.isNotEmpty) {
      final normalized = chunk.replaceAll(RegExp(r'\s+'), ' ').trim();
      if (normalized.isNotEmpty) {
        return normalized.length > 80
            ? '${normalized.substring(0, 77)}...'
            : normalized;
      }
    }

    if (stream.isNotEmpty) {
      return SessionText.outputStream(stream);
    }

    return AppText.current('展开后查看完整数据');
  }

  bool _matchesTab(GatewayEvent event, String tab) {
    if (tab == 'all' || tab == 'raw') {
      return true;
    }

    final payload = event.payload ?? const <String, dynamic>{};
    final eventType = payload['eventType']?.toString() ?? '';
    final stream = payload['stream']?.toString() ?? '';

    if (tab == 'status') {
      return event.type == 'session-status' ||
          event.type == 'session-finished' ||
          event.type == 'session-user-input' ||
          eventType.startsWith('thread/') ||
          eventType.startsWith('turn/');
    }

    if (tab == 'command') {
      return eventType.startsWith('item/commandExecution/') ||
          eventType == 'item/completed' ||
          eventType == 'turn/diff/updated' ||
          stream == 'stdout' ||
          stream == 'stderr';
    }

    if (tab == 'approval') {
      return event.type == 'approval-requested' ||
          event.type == 'approval-resolved' ||
          event.type == 'input-requested' ||
          event.type == 'input-resolved' ||
          eventType.contains('Approval') ||
          eventType.contains('requestApproval') ||
          eventType == 'item/tool/requestUserInput';
    }

    return true;
  }

  int _countByTab(List<GatewayEvent> source, String tab) {
    return source.where((event) => _matchesTab(event, tab)).length;
  }

  List<GatewayEvent> _eventsByTab(List<GatewayEvent> source, String tab) {
    return source.where((event) => _matchesTab(event, tab)).toList();
  }

  String _tabHint(String tab) {
    switch (tab) {
      case 'all':
        return AppText.current('按时间倒序查看最近的底层事件。');
      case 'status':
        return AppText.current('确认会话是否开始、运行、等待或结束。');
      case 'command':
        return AppText.current('排查命令输出和执行片段；代码审阅请到 文件 > 改动。');
      case 'approval':
        return AppText.current('确认授权、选择题和处理结果是否到达。');
      case 'raw':
        return AppText.current('查看原始事件 payload，仅用于深入排查。');
      default:
        return '';
    }
  }

  String _tabLabel(String tab) {
    switch (tab) {
      case 'all':
        return AppText.currentCompact('全部');
      case 'status':
        return AppText.currentCompact('状态');
      case 'command':
        return AppText.currentCompact('命令');
      case 'approval':
        return AppText.currentCompact('授权');
      case 'raw':
        return AppText.currentCompact('原始');
      default:
        return tab;
    }
  }

  @override
  Widget build(BuildContext context) {
    final visibleEvents = events.reversed
        .where((event) => !_isAssistantReplyStreamEvent(event))
        .take(120)
        .toList();
    final colorScheme = Theme.of(context).colorScheme;

    return DefaultTabController(
      length: _tabs.length,
      child: SafeArea(
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 0, 20, 12),
              child: Row(
                children: [
                  Container(
                    width: 34,
                    height: 34,
                    decoration: BoxDecoration(
                      color: colorScheme.primary.withValues(alpha: 0.12),
                      borderRadius: AppSettingsStyle.controlRadius,
                    ),
                    child: Icon(
                      Icons.receipt_long_outlined,
                      color: colorScheme.primary,
                      size: 20,
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Text(
                      context.tr('会话诊断'),
                      style: Theme.of(context).textTheme.titleLarge?.copyWith(
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 8),
            Expanded(
              child: Padding(
                padding: const EdgeInsets.fromLTRB(16, 14, 16, 20),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      context.tr('用于排查显示、授权、用量和连接问题；代码变更的日常审阅请到 文件 > 改动。'),
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: colorScheme.onSurfaceVariant,
                        height: 1.35,
                      ),
                    ),
                    const SizedBox(height: 10),
                    _DiagnosticsSummaryBar(count: visibleEvents.length),
                    const SizedBox(height: 12),
                    TabBar(
                      isScrollable: true,
                      tabAlignment: TabAlignment.start,
                      dividerColor: Colors.transparent,
                      labelPadding: const EdgeInsets.symmetric(horizontal: 4),
                      indicator: BoxDecoration(
                        color: colorScheme.primary.withValues(alpha: 0.12),
                        borderRadius: BorderRadius.circular(999),
                      ),
                      indicatorSize: TabBarIndicatorSize.tab,
                      labelColor: colorScheme.primary,
                      unselectedLabelColor: colorScheme.onSurfaceVariant,
                      labelStyle: Theme.of(context).textTheme.labelMedium
                          ?.copyWith(fontWeight: FontWeight.w600),
                      unselectedLabelStyle: Theme.of(context)
                          .textTheme
                          .labelMedium
                          ?.copyWith(fontWeight: FontWeight.w600),
                      tabs: _tabs
                          .map(
                            (tab) => Tab(
                              height: 34,
                              child: Padding(
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 10,
                                ),
                                child: Text(
                                  '${_tabLabel(tab)} ${_countByTab(visibleEvents, tab)}',
                                ),
                              ),
                            ),
                          )
                          .toList(),
                    ),
                    const SizedBox(height: 10),
                    Expanded(
                      child: TabBarView(
                        children: _tabs
                            .map(
                              (tab) => _InspectorTabView(
                                hint: _tabHint(tab),
                                events: _eventsByTab(visibleEvents, tab),
                                eventLabelBuilder: _eventLabel,
                                eventSummaryBuilder: _eventSummary,
                                prettyJsonBuilder: _prettyJson,
                              ),
                            )
                            .toList(),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
