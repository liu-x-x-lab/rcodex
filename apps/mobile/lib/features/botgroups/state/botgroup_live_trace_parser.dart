import 'botgroup_live_preview_selector.dart';
import '../../../models/botgroup.dart';
import '../../../models/gateway_event.dart';

const int _maxTraceSteps = 14;
const int _maxTraceReasoningChars = 420;

/// 从底层会话事件提取出的角色实时执行流水快照。
class BotGroupLiveTrace {
  const BotGroupLiveTrace({
    this.currentLabel = '',
    this.steps = const [],
    this.reasoning = '',
    this.preview = '',
  });

  final String currentLabel;
  final List<BotGroupLiveStepModel> steps;
  final String reasoning;
  final String preview;
}

/// 格式化已运行耗时（mm:ss 或 h:mm:ss）。
String formatBotGroupElapsed(String? iso, {DateTime? now}) {
  if (iso == null || iso.trim().isEmpty) return '';
  final started = DateTime.tryParse(iso.trim());
  if (started == null) return '';
  final diffSec = (now ?? DateTime.now()).difference(started).inSeconds;
  final totalSec = diffSec < 0 ? 0 : diffSec;
  final hrs = totalSec ~/ 3600;
  final mins = (totalSec % 3600) ~/ 60;
  final secs = totalSec % 60;
  final mm = mins.toString().padLeft(2, '0');
  final ss = secs.toString().padLeft(2, '0');
  return hrs > 0 ? '$hrs:$mm:$ss' : '$mm:$ss';
}

/// 整理模型流式思考摘要：将粘连的 **标题****标题** 拆分为清晰分行并去除裸星号。
String formatBotGroupReadableReasoning(String? raw) {
  final trimmed = (raw ?? '').trim();
  if (trimmed.isEmpty) return '';
  final formatted = trimmed
      .replaceAllMapped(
        RegExp(r'\*\*([^*\n]{2,120})\*\*'),
        (m) => '\n${(m.group(1) ?? '').trim()}\n',
      )
      .replaceAll('**', '')
      .replaceAll(RegExp(r'\r\n?'), '\n')
      .replaceAll(RegExp(r'[ \t]+\n'), '\n')
      .replaceAll(RegExp(r'\n{2,}'), '\n')
      .trim();
  return _tailText(formatted, _maxTraceReasoningChars);
}

String _formatShortClock(String? iso) {
  if (iso == null || iso.trim().isEmpty) return '';
  final parsed = DateTime.tryParse(iso.trim())?.toLocal();
  if (parsed == null) return '';
  final hh = parsed.hour.toString().padLeft(2, '0');
  final mm = parsed.minute.toString().padLeft(2, '0');
  final ss = parsed.second.toString().padLeft(2, '0');
  return '$hh:$mm:$ss';
}

String _cleanSingleLine(Object? raw, [int maxChars = 96]) {
  final text = (raw ?? '').toString().trim().replaceAll(RegExp(r'\s+'), ' ');
  if (text.isEmpty) return '';
  final runes = text.runes.toList(growable: false);
  if (runes.length <= maxChars) return text;
  return '${String.fromCharCodes(runes.take(maxChars - 1))}…';
}

String _tailText(String? raw, [int maxChars = 360]) {
  final text = (raw ?? '').trim();
  if (text.isEmpty) return '';
  final runes = text.runes.toList(growable: false);
  if (runes.length <= maxChars) return text;
  final tail = runes.skip(runes.length - (maxChars - 1));
  return '…${String.fromCharCodes(tail)}';
}

String _formatReadableCommand(Object? raw) {
  var text = (raw ?? '').toString().trim().replaceAll(RegExp(r'\s+'), ' ');
  text = text.replaceFirst(
    RegExp(r'^/bin/(?:ba|z)?sh\s+-[a-z]*c\s+', caseSensitive: false),
    '',
  );
  if ((text.startsWith("'") && text.endsWith("'")) ||
      (text.startsWith('"') && text.endsWith('"'))) {
    if (text.length >= 2) {
      text = text.substring(1, text.length - 1).trim();
    }
  }
  return _cleanSingleLine(text.isEmpty ? '执行终端命令' : text, 84);
}

String _formatReadablePath(Object? rawPath) {
  final cleaned = (rawPath ?? '')
      .toString()
      .trim()
      .replaceFirst(RegExp(r'^file://', caseSensitive: false), '')
      .replaceFirst(RegExp(r'^(?:\.\./)+'), '');
  final parts = cleaned.split('/').where((s) => s.isNotEmpty).toList();
  if (parts.length <= 3) {
    return _cleanSingleLine(cleaned.isEmpty ? '项目文件' : cleaned, 78);
  }
  return _cleanSingleLine('…/${parts.sublist(parts.length - 3).join('/')}', 78);
}

/// 从 /sessions/:id/events 尾部事件提取可读的角色执行步骤、思考摘要与输出草稿。
BotGroupLiveTrace extractBotGroupLiveTrace(List<GatewayEvent> events) {
  final steps = <BotGroupLiveStepModel>[];
  final stepIndex = <String, int>{};
  var currentLabel = '';
  var reasoningBuf = '';
  var reasoningDone = '';
  var previewBuf = '';
  var previewDone = '';

  void upsertStep(
    String key,
    String kind,
    String title,
    String status,
    String at,
  ) {
    final cleanTitle = _cleanSingleLine(title, 88);
    if (cleanTitle.isEmpty) return;
    final existingIdx = stepIndex[key];
    if (existingIdx != null && existingIdx < steps.length) {
      final prev = steps[existingIdx];
      steps[existingIdx] = BotGroupLiveStepModel(
        id: prev.id,
        kind: prev.kind,
        title: cleanTitle,
        status: status,
        at: at.isNotEmpty ? at : prev.at,
      );
      return;
    }
    stepIndex[key] = steps.length;
    steps.add(
      BotGroupLiveStepModel(
        id: key,
        kind: kind,
        title: cleanTitle,
        status: status,
        at: at.isEmpty ? null : at,
      ),
    );
  }

  for (final event in events) {
    final at = _formatShortClock(event.timestamp);
    final payload = event.payload ?? const <String, dynamic>{};

    if (event.type == 'session-timeline' && payload['items'] is List) {
      for (final rawItem in payload['items'] as List) {
        if (rawItem is! Map) continue;
        final item = rawItem.cast<String, dynamic>();
        final kind = item['kind']?.toString() ?? '';
        if (kind == 'assistant-message') {
          final text = item['text']?.toString().trim() ?? '';
          if (text.isNotEmpty) {
            previewDone = text;
            currentLabel = item['status'] == 'streaming'
                ? '正在输出分析内容…'
                : '正在整理最终结论…';
          }
          continue;
        }
        if (kind == 'reasoning') {
          final text = item['text']?.toString().trim() ?? '';
          if (text.isNotEmpty) reasoningDone = text;
          currentLabel = '正在深入推理分析…';
          continue;
        }
        if (kind == 'tool-call') {
          final rawStatus = item['status']?.toString() ?? '';
          final st = rawStatus == 'completed'
              ? 'completed'
              : (rawStatus == 'failed' || rawStatus == 'cancelled')
              ? 'failed'
              : 'running';
          final detail =
              (item['detail'] as Map?)?.cast<String, dynamic>() ??
              const <String, dynamic>{};
          final detailType = detail['type']?.toString() ?? '';
          var stepKind = 'tool';
          var title = item['name']?.toString() ?? '调用工具';
          if (detailType == 'shell') {
            stepKind = 'command';
            title =
                '执行命令：${_formatReadableCommand(detail['command'] ?? item['name'])}';
          } else if (detailType == 'read') {
            title =
                '查阅文件：${_formatReadablePath(detail['path'] ?? item['name'])}';
          } else if (detailType == 'write' || detailType == 'edit') {
            stepKind = 'file';
            title =
                '${detailType == 'write' ? '写入' : '修改'}文件：${_formatReadablePath(detail['path'] ?? item['name'])}';
          } else if (detailType == 'search') {
            title =
                '检索代码：${_cleanSingleLine(detail['query'] ?? detail['path'] ?? '代码检索', 68)}';
          } else if (detailType == 'file-change') {
            stepKind = 'file';
            final changes = detail['changes'];
            final first =
                (changes is List && changes.isNotEmpty && changes.first is Map)
                ? (changes.first as Map)['path']
                : null;
            title =
                '修改文件：${first != null ? _formatReadablePath(first) : '代码文件'}';
          }
          final key =
              item['callId']?.toString() ??
              item['itemId']?.toString() ??
              'tl:$title';
          upsertStep(key, stepKind, title, st, at);
          currentLabel = title;
        }
      }
      continue;
    }

    if (event.type != 'session-output') continue;
    final eventType = payload['eventType']?.toString() ?? '';
    final json =
        (payload['jsonPayload'] as Map?)?.cast<String, dynamic>() ??
        const <String, dynamic>{};

    if (eventType == 'antigravity/notice' ||
        eventType == 'deveco-code/notice') {
      final notice = _cleanSingleLine(json['message'], 88);
      if (notice.isNotEmpty) {
        final noticeKind = json['kind']?.toString() ?? '';
        if (noticeKind == 'focus' || noticeKind == 'progress') {
          final keySuffix = notice.length > 28
              ? notice.substring(0, 28)
              : notice;
          upsertStep('notice:$keySuffix', 'tool', notice, 'running', at);
        }
        currentLabel = notice;
      }
      continue;
    }

    if (eventType == 'account/failover') {
      final notice = _cleanSingleLine(json['message'], 88);
      if (notice.isNotEmpty) {
        final fromId = json['fromAccountId']?.toString().trim() ?? '';
        final toId = json['toAccountId']?.toString().trim() ?? '';
        upsertStep('failover:$fromId:$toId', 'tool', notice, 'done', at);
        currentLabel = notice;
      }
      continue;
    }

    if (eventType == 'item/agentMessage/delta') {
      final delta = (json['delta'] ?? payload['chunk'])?.toString() ?? '';
      if (delta.isNotEmpty) {
        // 不逐帧 trim，保留段落及跨帧的围栏。
        final raw = compactLiveActions('$previewBuf$delta');
        previewBuf = raw.length <= 4096
            ? raw
            : raw.substring(raw.length - 4096);
        currentLabel = '正在撰写回复内容…';
      }
      continue;
    }

    if (eventType == 'item/reasoning/textDelta' ||
        eventType == 'item/reasoning/summaryTextDelta') {
      final delta = (json['delta'] ?? payload['chunk'])?.toString() ?? '';
      if (delta.isNotEmpty) {
        reasoningBuf = _tailText(
          '$reasoningBuf$delta',
          _maxTraceReasoningChars * 2,
        );
        currentLabel = '正在深入推理分析…';
      }
      continue;
    }

    if (eventType == 'item/reasoning/completed') {
      final text = json['text']?.toString().trim() ?? '';
      if (text.isNotEmpty) {
        reasoningDone = text;
        reasoningBuf = '';
      }
      currentLabel = '完成一段推理，继续下一步…';
      continue;
    }

    if (eventType == 'item/started' ||
        eventType == 'item/updated' ||
        eventType == 'item/completed') {
      final rawItem = json['item'];
      if (rawItem is! Map) continue;
      final item = rawItem.cast<String, dynamic>();
      final itemType = item['type']?.toString() ?? '';
      final rawStatus = item['status']?.toString() ?? '';
      final st = (eventType == 'item/completed' || rawStatus == 'completed')
          ? 'completed'
          : (rawStatus == 'failed' ||
                rawStatus == 'declined' ||
                rawStatus == 'error')
          ? 'failed'
          : 'running';

      if (itemType == 'agentMessage') {
        final text = item['text']?.toString().trim() ?? '';
        if (text.isNotEmpty) {
          previewDone = text;
          previewBuf = '';
          currentLabel = eventType == 'item/completed'
              ? '正在收尾整理回复…'
              : '正在撰写回复内容…';
        }
        continue;
      }

      if (itemType == 'reasoning') {
        final text = item['text']?.toString().trim() ?? '';
        if (text.isNotEmpty) {
          reasoningDone = text;
          reasoningBuf = '';
        }
        currentLabel = '正在深入推理分析…';
        continue;
      }

      final itemId = item['id']?.toString().trim() ?? '';
      if (itemType == 'commandExecution') {
        final rawCmd = item['command'] is List
            ? (item['command'] as List).join(' ')
            : (item['command'] ?? item['title'] ?? '');
        final cmd = _formatReadableCommand(rawCmd);
        upsertStep(
          itemId.isNotEmpty ? itemId : 'cmd:$cmd',
          'command',
          '执行命令：$cmd',
          st,
          at,
        );
        currentLabel = '执行命令：$cmd';
      } else if (itemType == 'fileChange') {
        final target = _formatReadablePath(item['title'] ?? '代码文件');
        upsertStep(
          itemId.isNotEmpty ? itemId : 'file:$target',
          'file',
          '修改文件：$target',
          st,
          at,
        );
        currentLabel = '修改文件：$target';
      } else if (itemType == 'dynamicToolCall' ||
          itemType == 'mcpToolCall' ||
          itemType == 'toolCall') {
        final rawTool =
            (item['title'] ??
                    item['tool'] ??
                    item['name'] ??
                    item['toolName'] ??
                    '查阅项目上下文')
                .toString()
                .trim();
        final fileMatch = RegExp(
          r'^File\s+(.+)$',
          caseSensitive: false,
        ).firstMatch(rawTool);
        final title = fileMatch != null
            ? '查阅文件：${_formatReadablePath(fileMatch.group(1))}'
            : _cleanSingleLine(rawTool, 84);
        upsertStep(
          itemId.isNotEmpty ? itemId : 'tool:$title',
          'tool',
          title,
          st,
          at,
        );
        currentLabel = title;
      }
    }
  }

  final tailSteps = steps.length > _maxTraceSteps
      ? steps.sublist(steps.length - _maxTraceSteps)
      : steps;

  return BotGroupLiveTrace(
    currentLabel: currentLabel,
    steps: tailSteps,
    reasoning: formatBotGroupReadableReasoning(
      reasoningBuf.isNotEmpty ? reasoningBuf : reasoningDone,
    ),
    preview: cleanLivePreview(previewBuf.isNotEmpty ? previewBuf : previewDone),
  );
}
