import 'package:rcodex_protocol/l10n/protocol_text.dart';

import '../app_text.dart';

abstract final class SessionText {
  static String authorizationActionTitle(int count) {
    if (AppText.isCurrentEnglish) {
      return count > 1 ? '$count actions need auth' : 'Auth needed';
    }
    return count > 1 ? '$count 个操作需要授权' : '需要你的授权';
  }

  static String modelFallbackNotice(String message) {
    return AppText.isCurrentEnglish
        ? '$message, showing default/current models'
        : '$message，暂显示默认和当前模型';
  }

  static String switchNamespaceTitle(String name) {
    return AppText.isCurrentEnglish ? 'Switch to “$name”?' : '切换到“$name”？';
  }

  static String deleteNamespaceTitle(String name) {
    return AppText.isCurrentEnglish ? 'Delete “$name”?' : '删除“$name”？';
  }

  static String get deleteActionLabel =>
      AppText.isCurrentEnglish ? 'Delete' : '删除';

  static String foregroundApprovalAlert(String title, String summary) {
    if (summary.trim().isEmpty) {
      return AppText.isCurrentEnglish
          ? '$title has a new authorization action.'
          : '$title 出现新的待授权操作，请尽快处理。';
    }
    return AppText.isCurrentEnglish
        ? '$title needs confirmation: $summary'
        : '$title 需要你确认：$summary';
  }

  static String providerWaitingForApproval(String providerName) {
    return AppText.isCurrentEnglish
        ? '$providerName is waiting for confirmation and will continue after you respond.'
        : '$providerName 正在等待确认，处理后会继续当前任务。';
  }

  static String providerAuthorizationRequest(String providerName) {
    return AppText.isCurrentEnglish
        ? '$providerName requests authorization'
        : '$providerName 请求授权';
  }

  static String providerSessionUnavailable(String providerName) {
    AppText.initialize();
    return ProtocolText.providerSessionUnavailable(providerName);
  }

  static String providerSessionResumeFailed(
    String providerName, [
    String? reason,
  ]) {
    AppText.initialize();
    return ProtocolText.providerSessionResumeFailed(providerName, reason);
  }

  static String providerChoiceRequested(String providerName) {
    return AppText.isCurrentEnglish
        ? '$providerName needs one more choice before continuing.'
        : '$providerName 需要你补充一个选择项后才能继续。';
  }

  static String providerChoiceSubmitted(String providerName) {
    return AppText.isCurrentEnglish
        ? 'Your choice was submitted. $providerName will continue with it.'
        : '选择项已提交，$providerName 将按你的选择继续执行。';
  }

  static String providerSteeringMessage(String providerName) {
    return AppText.isCurrentEnglish
        ? 'Thinking...\nSending this note to $providerName.'
        : 'Thinking...\n正在把这句补充要求发送给 $providerName。';
  }

  static String pendingApprovalCount(int count) {
    return AppText.isCurrentEnglish ? '$count auth pending' : '$count 个授权待处理';
  }

  static String pendingChoiceCount(int count) {
    return AppText.isCurrentEnglish
        ? '$count choice pending'
        : '$count 个选择项待处理';
  }

  static String messageSearchResultCount(int count) {
    return AppText.isCurrentEnglish ? '$count results' : '$count 条结果';
  }

  static String executionProcessLabel(
    Duration? elapsed, {
    bool failed = false,
    bool cancelled = false,
    int? stepCount,
  }) {
    final parts = <String>[
      AppText.isCurrentEnglish ? 'Execution details' : '执行过程',
      if (stepCount != null && stepCount > 0)
        AppText.isCurrentEnglish
            ? (stepCount == 1 ? '1 step' : '$stepCount steps')
            : '$stepCount 步',
      if (failed) AppText.isCurrentEnglish ? 'Failed' : '失败',
      if (cancelled) AppText.isCurrentEnglish ? 'Cancelled' : '已取消',
      if (elapsed != null) thinkingDuration(elapsed),
    ];
    return parts.join(' · ');
  }

  static String get editActionLabel => AppText.isCurrentEnglish ? 'Edit' : '修改';

  static String thinkingDuration(Duration duration) {
    final totalSeconds = duration.inSeconds < 0 ? 0 : duration.inSeconds;
    final hours = totalSeconds ~/ 3600;
    final minutes = (totalSeconds % 3600) ~/ 60;
    final seconds = totalSeconds % 60;
    if (AppText.isCurrentEnglish) {
      if (hours > 0) {
        return '${hours}h ${minutes}m ${seconds}s';
      }
      if (minutes > 0) {
        return '${minutes}m ${seconds}s';
      }
      return '${seconds}s';
    }
    if (hours > 0) {
      return '$hours小时$minutes分$seconds秒';
    }
    if (minutes > 0) {
      return '$minutes分$seconds秒';
    }
    return '$seconds秒';
  }

  static String executionProcessItemCount(int count) {
    return AppText.isCurrentEnglish ? '$count items' : '$count 项';
  }

  static String doneCount(int count) {
    return AppText.isCurrentEnglish ? 'Done ($count)' : '完成 ($count)';
  }

  static String outputStream(String stream) {
    return AppText.isCurrentEnglish ? 'Stream: $stream' : '输出通道：$stream';
  }

  static String recentLowLevelEvents(int count) {
    return AppText.isCurrentEnglish
        ? '$count events, summaries by default.'
        : '最近 $count 条底层事件，默认只看摘要。';
  }

  static String activeMinutesAgo(int minutes) {
    return AppText.isCurrentEnglish ? '${minutes}m ago' : '$minutes 分钟前活跃';
  }

  static String activeHoursAgo(int hours) {
    return AppText.isCurrentEnglish ? '${hours}h ago' : '$hours 小时前活跃';
  }

  static String homeWaitingTasks(int count) {
    return AppText.isCurrentEnglish
        ? '$count task${count == 1 ? '' : 's'} need confirm'
        : '有 $count 个任务等你确认';
  }

  static String homeRunningTasks(int count) {
    return AppText.isCurrentEnglish
        ? '$count task${count == 1 ? '' : 's'} running'
        : '正在处理 $count 个任务';
  }

  static String emptyFilteredTasks(String allLabel) {
    return AppText.isCurrentEnglish
        ? 'No tasks here. Switch to "$allLabel".'
        : '当前筛选下还没有任务，试试切换到“$allLabel”查看全部会话。';
  }

  static String hiddenTasks(int count) {
    return AppText.isCurrentEnglish ? 'Hidden ($count)' : '隐藏任务 ($count)';
  }

  static String hiddenTasksLoaded(int count, {required bool hasMore}) {
    final suffix = hasMore ? '+' : '';
    return AppText.isCurrentEnglish
        ? 'Hidden ($count$suffix)'
        : '隐藏任务 ($count$suffix)';
  }

  static String hiddenSelectedCount(int count) {
    return AppText.isCurrentEnglish ? '$count selected' : '已选 $count 项';
  }

  static String hiddenDeleteCount(int count) {
    return AppText.isCurrentEnglish ? 'Delete $count' : '删除 $count 项';
  }

  static String hiddenDeletedCount(int count) {
    return AppText.isCurrentEnglish
        ? '$count hidden task${count == 1 ? '' : 's'} deleted'
        : '已删除 $count 个隐藏任务';
  }

  static String hiddenDeleteFailedCount(int count) {
    return AppText.isCurrentEnglish
        ? '$count task${count == 1 ? '' : 's'} could not be deleted'
        : '$count 个任务删除失败，已保留选择';
  }

  static String hiddenDeleteConfirmMessage(int count) {
    return AppText.isCurrentEnglish
        ? 'Permanently delete $count selected task${count == 1 ? '' : 's'} and all related history? This cannot be undone.'
        : '将永久删除已选的 $count 个任务及其全部记录，且不能恢复。';
  }

  static String submittingAction(String actionLabel) {
    return AppText.isCurrentEnglish ? '$actionLabel...' : '$actionLabel中';
  }

  static String drawerTabAttentionSemantics(String tabLabel, String detail) {
    return AppText.isCurrentEnglish
        ? '$tabLabel, $detail'
        : '$tabLabel，$detail';
  }

  static String unreadNewMessages(int count) {
    return AppText.isCurrentEnglish
        ? '$count new message${count == 1 ? '' : 's'}'
        : '$count 条新消息';
  }

  static String gatewaySessionSummaryStatus(String status, String fallback) {
    AppText.initialize();
    return ProtocolText.gatewaySessionSummaryStatus(status, fallback);
  }

  static String gatewaySessionSummaryText(String source) {
    AppText.initialize();
    return ProtocolText.gatewaySessionSummaryText(source);
  }

  static String gatewayCommandDetail(String source) {
    AppText.initialize();
    return ProtocolText.gatewayCommandDetail(source);
  }

  static String diagnosticsSessionStatus({
    required int total,
    required int running,
    required int pendingApproval,
  }) {
    return AppText.isCurrentEnglish
        ? 'Total $total · Run $running · Auth $pendingApproval'
        : '总 $total · 执行 $running · 授权 $pendingApproval';
  }

  static String exclusiveContinueRequests(int count) {
    return AppText.isCurrentEnglish
        ? '$count exclusive requests'
        : '排他中 $count 个';
  }

  static String useCurrentFolder(String path) {
    return AppText.isCurrentEnglish ? 'Use: $path' : '使用当前目录：$path';
  }

  static String currentFolder(String path) {
    return AppText.isCurrentEnglish ? 'Folder: $path' : '当前目录：$path';
  }

  static String deleteApprovalRuleMessage(String workspacePath) {
    return AppText.isCurrentEnglish
        ? 'After deletion, this authorization type under `$workspacePath` will no longer be auto-allowed.'
        : '删除后，项目 `$workspacePath` 下的这类授权将不再自动放行。';
  }

  static String rulesSummary(int totalRules, int projectCount) {
    return AppText.isCurrentEnglish
        ? '$totalRules rules · $projectCount projects'
        : '共 $totalRules 条规则 · $projectCount 个项目';
  }

  static String subagentFallbackName(String shortId) {
    AppText.initialize();
    return ProtocolText.subagentFallbackName(shortId);
  }

  static String localizeDefaultQuickPrompt(String prompt) {
    if (!AppText.isCurrentEnglish) {
      return prompt;
    }
    return switch (prompt) {
      '继续' => 'Continue',
      '开干' => 'Start working',
      '给我整理思路' => 'Organize the approach',
      '给我设计一下' => 'Design this for me',
      _ => prompt,
    };
  }

  static String sessionWorkspacePath(String path) {
    return AppText.isCurrentEnglish ? 'Workspace: $path' : '工作区：$path';
  }

  static String agentTimelineCommand(String command) {
    if (command.isEmpty) return AppText.current('命令执行');
    return AppText.isCurrentEnglish
        ? 'Run command: $command'
        : '执行命令: $command';
  }

  static String agentTimelineReadFile(String fileName) {
    if (fileName.isEmpty) return AppText.current('读取文件');
    return AppText.isCurrentEnglish
        ? 'Read file: $fileName'
        : '读取文件: $fileName';
  }

  static String agentTimelineWriteFile(String fileName, {required bool edit}) {
    final action = edit ? AppText.current('编辑文件') : AppText.current('写入文件');
    return fileName.isEmpty ? action : '$action: $fileName';
  }

  static String agentTimelineLineRange(int startLine, int? endLine) {
    final hasEnd = endLine != null && endLine > startLine;
    if (AppText.isCurrentEnglish) {
      return hasEnd ? 'lines $startLine-$endLine' : 'from line $startLine';
    }
    return hasEnd ? '第 $startLine-$endLine 行' : '从第 $startLine 行起';
  }

  static String agentTimelineElapsed(int seconds) {
    final minutes = seconds ~/ 60;
    final rest = seconds % 60;
    if (AppText.isCurrentEnglish) {
      return minutes > 0 ? '${minutes}m ${rest}s' : '${seconds}s';
    }
    return minutes > 0 ? '$minutes 分 $rest 秒' : '$seconds 秒';
  }

  static String agentTimelineSearch(String query) {
    if (query.isEmpty) return AppText.current('搜索代码');
    return AppText.isCurrentEnglish ? 'Search: $query' : '搜索: $query';
  }

  static String workspaceChangeSummary({
    required int fileCount,
    required int insertions,
    required int deletions,
    required bool hasLargeDiff,
  }) {
    if (AppText.isCurrentEnglish) {
      return '$fileCount files · +$insertions / -$deletions${hasLargeDiff ? ' · large diffs' : ''}';
    }
    return '$fileCount 个文件 · +$insertions / -$deletions${hasLargeDiff ? ' · 含大 diff' : ''}';
  }

  static String fileListSuffix(int count) {
    return AppText.isCurrentEnglish ? ' and $count files' : ' 等 $count 个文件';
  }

  static String fileChangeItems(int count) {
    return AppText.isCurrentEnglish
        ? 'File changes: $count items'
        : '文件变更 $count 项';
  }

  static String turnFileListTitle(int count) {
    return AppText.isCurrentEnglish
        ? 'Changes this turn · $count'
        : '本轮改动 · $count';
  }

  static String turnFileListExpandLabel(int count) {
    return AppText.isCurrentEnglish
        ? 'Show $count more file${count == 1 ? '' : 's'}'
        : '展开其余 $count 个文件';
  }

  static String get turnFileListCollapseLabel =>
      AppText.isCurrentEnglish ? 'Collapse files' : '收起文件清单';

  static String turnFileListRemainingLabel(int count) {
    return AppText.isCurrentEnglish
        ? '$count more file${count == 1 ? '' : 's'}'
        : '另有 $count 个文件';
  }

  static String get turnFileListReviewAllLabel =>
      AppText.isCurrentEnglish ? 'View all changes' : '查看全部改动';

  static String soundApprovalBody(String title, String? command) {
    final normalizedCommand = command?.trim();
    if (normalizedCommand == null || normalizedCommand.isEmpty) {
      return AppText.isCurrentEnglish
          ? '$title has a new auth request'
          : '$title 有新的授权请求等待处理';
    }
    return AppText.isCurrentEnglish
        ? 'Auth request: $normalizedCommand'
        : '授权请求：$normalizedCommand';
  }

  static String soundCompletedBody(String title) {
    return AppText.isCurrentEnglish ? '$title completed' : '$title 已处理完成';
  }

  static String soundFailedBody(String title) {
    return AppText.isCurrentEnglish
        ? '$title failed. Open the App.'
        : '$title 执行失败，请打开 App 查看';
  }
}
