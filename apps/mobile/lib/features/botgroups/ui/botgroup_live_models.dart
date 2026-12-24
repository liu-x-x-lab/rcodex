import 'dart:async';
import 'package:rcodex_protocol/models/botgroup.dart';
import '../../../widgets/botgroups/botgroup_live_trace_parser.dart';

export '../state/botgroup_snapshot.dart';

typedef BotGroupResolveApprovalCallback =
    Future<void> Function(String sessionId, String approvalId, String decision);

typedef BotGroupInterruptCallback = Future<void> Function({String? botId});

String formatShortSilence(String? iso, DateTime now) {
  if (iso == null || iso.trim().isEmpty) return '';
  final parsed = DateTime.tryParse(iso.trim());
  if (parsed == null) return '';
  final sec = now.difference(parsed).inSeconds;
  if (sec < 60) return '';
  final min = sec ~/ 60;
  final rem = sec % 60;
  return min > 0 ? '$min 分 $rem 秒' : '$sec 秒';
}

String resolveActivityLabel(
  BotGroupLiveActivityModel activity,
  BotGroupLiveTrace? trace,
) {
  final steps = (trace != null && trace.steps.isNotEmpty)
      ? trace.steps
      : activity.steps;
  for (var i = steps.length - 1; i >= 0; i -= 1) {
    if (steps[i].status == 'running' && steps[i].title.trim().isNotEmpty) {
      return steps[i].title.trim();
    }
  }
  if (steps.isNotEmpty && steps.last.title.trim().isNotEmpty) {
    return steps.last.title.trim();
  }
  if (activity.preview?.trim().isNotEmpty == true) {
    return activity.preview!.trim();
  }
  if (trace != null && trace.currentLabel.trim().isNotEmpty) {
    return trace.currentLabel.trim();
  }
  if (activity.label.trim().isNotEmpty) {
    return activity.label.trim();
  }
  return '正在协作处理…';
}
