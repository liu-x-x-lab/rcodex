import 'package:flutter/material.dart';

import '../../features/botgroups/state/group_decision_status.dart';
import '../../l10n/app_text.dart';
import '../../models/botgroup.dart';

/// 格式化列表右侧简洁时间：当天 HH:mm、昨天 昨天、今年 MM/dd、跨年 yyyy/MM/dd，无效留空。
String formatBotGroupListClock(String? iso, {DateTime? now}) {
  if (iso == null || iso.trim().isEmpty) return '';
  final dt = DateTime.tryParse(iso.trim())?.toLocal();
  if (dt == null) return '';
  final ref = (now ?? DateTime.now()).toLocal();
  final targetDay = DateTime(dt.year, dt.month, dt.day);
  final today = DateTime(ref.year, ref.month, ref.day);
  if (targetDay == today) {
    final hh = dt.hour.toString().padLeft(2, '0');
    final mm = dt.minute.toString().padLeft(2, '0');
    return '$hh:$mm';
  }
  final yesterday = DateTime(ref.year, ref.month, ref.day - 1);
  if (targetDay == yesterday) {
    return AppText.isCurrentEnglish ? 'Yesterday' : '昨天';
  }
  final mo = dt.month.toString().padLeft(2, '0');
  final day = dt.day.toString().padLeft(2, '0');
  if (dt.year == ref.year) {
    return '$mo/$day';
  }
  return '${dt.year}/$mo/$day';
}

/// 提取协作群列表副标题（按「待拍板 > 工具待审批 > 作业中 > 最新消息 > 简介/成员数」优先级）。
({String text, bool highlight, bool attention}) buildBotGroupListSubtitle(
  BuildContext context,
  BotGroupModel group,
) {
  if (group.stats.hasOpenDecision) {
    final question = (group.stats.pendingAskQuestion ?? '').trim().replaceAll(
      RegExp(r'\s+'),
      ' ',
    );
    return (
      text: question.isNotEmpty
          ? '${context.tr('待拍板')}：$question'
          : context.tr('待你拍板，点击查看'),
      highlight: true,
      attention: true,
    );
  }
  final activeSummary = group.stats.activeWorkerSummary?.trim() ?? '';
  if (group.stats.pendingApprovalCount > 0) {
    return (
      text: activeSummary.isNotEmpty
          ? activeSummary
          : '待你审批（${group.stats.pendingApprovalCount} 项）',
      highlight: true,
      attention: true,
    );
  }
  if (group.stats.pendingInputCount > 0) {
    return (
      text: activeSummary.isNotEmpty
          ? activeSummary
          : '${context.tr('待回答')}（${group.stats.pendingInputCount}）',
      highlight: true,
      attention: true,
    );
  }
  if (group.stats.activeWorkerCount > 0 && activeSummary.isNotEmpty) {
    return (text: activeSummary, highlight: true, attention: false);
  }
  final preview = group.stats.lastMessagePreview?.trim() ?? '';
  if (preview.isNotEmpty) {
    final sender = group.stats.lastMessageSenderName?.trim() ?? '';
    return (
      text: sender.isNotEmpty ? '$sender：$preview' : preview,
      highlight: false,
      attention: false,
    );
  }
  if (group.description.trim().isNotEmpty) {
    return (text: group.description.trim(), highlight: false, attention: false);
  }
  return (
    text: '${group.members.length} ${context.tr('成员')}',
    highlight: false,
    attention: false,
  );
}
