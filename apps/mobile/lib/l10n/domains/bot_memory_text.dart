import '../app_text.dart';

abstract final class BotMemoryText {
  static String memoryKind(String kind) {
    final labels = switch (kind) {
      'preference' => ('偏好', 'Preference'),
      'decision' => ('决策', 'Decision'),
      'experience' => ('经验', 'Experience'),
      'rule' => ('规则', 'Rule'),
      'digest' => ('摘要', 'Digest'),
      'fact' => ('事实', 'Fact'),
      _ => ('记录', 'Note'),
    };
    return AppText.isCurrentEnglish ? labels.$2 : labels.$1;
  }

  static String memoryCitationSourceLabel(int count) {
    if (AppText.isCurrentEnglish) {
      return count > 0
          ? 'Used memory from $count prior session${count == 1 ? '' : 's'}'
          : 'Used prior memory';
    }
    return count > 0 ? '引用了历史记忆 · $count 个来源会话' : '引用了历史记忆';
  }

  /// 智能体执行过程动作语义词（与会话摘要区分，不改既有 `执行命令`/`处理文件` 映射）。
  static String taskBotProcessActionLabel(String kind) {
    return switch (kind) {
      'command' => AppText.isCurrentEnglish ? 'Run commands' : '执行命令',
      'file' => AppText.isCurrentEnglish ? 'Edit files' : '处理文件',
      'tool' => AppText.isCurrentEnglish ? 'Use tools' : '调用工具',
      'text' => AppText.isCurrentEnglish ? 'Progress notes' : '阶段播报',
      _ => AppText.isCurrentEnglish ? 'Execution details' : '执行过程',
    };
  }

  static String taskBotProcessStepCount(int count) {
    if (AppText.isCurrentEnglish) {
      return count == 1 ? '1 step' : '$count steps';
    }
    return '$count 步';
  }

  static String taskBotProcessStepBadge(String kind, {bool failed = false}) {
    if (failed) {
      return AppText.isCurrentEnglish ? 'Failed' : '失败';
    }
    return switch (kind) {
      'command' => AppText.isCurrentEnglish ? 'Cmd' : '命令',
      'file' => AppText.isCurrentEnglish ? 'File' : '文件',
      _ => AppText.isCurrentEnglish ? 'Tool' : '工具',
    };
  }

  static String botGroupClaimStatusLine(
    String displayName, {
    required String status,
  }) {
    return switch (status) {
      'running' =>
        AppText.isCurrentEnglish
            ? '$displayName is working…'
            : '$displayName 正在处理…',
      'waiting_approval' =>
        AppText.isCurrentEnglish
            ? '$displayName awaiting approval'
            : '$displayName 待审批',
      'failed' =>
        AppText.isCurrentEnglish
            ? '$displayName failed to reply'
            : '$displayName 回复失败',
      _ =>
        AppText.isCurrentEnglish
            ? '$displayName interrupted'
            : '$displayName 已中断',
    };
  }

  static String taskBotProcessElapsed(Duration duration) {
    final totalSeconds = duration.inSeconds < 0 ? 0 : duration.inSeconds;
    if (totalSeconds < 60) {
      return '${totalSeconds}s';
    }
    final minutes = totalSeconds ~/ 60;
    final rem = totalSeconds % 60;
    return '${minutes}m${rem.toString().padLeft(2, '0')}s';
  }

  static String agentCount(int count) {
    return AppText.isCurrentEnglish
        ? '$count agent${count == 1 ? '' : 's'}'
        : '$count 个智能体';
  }

  static String expandAllAgents(int count) {
    return AppText.isCurrentEnglish
        ? 'Show all $count agents'
        : '展开全部 $count 个智能体';
  }

  static String expandRemainingGroups(int count) {
    return AppText.isCurrentEnglish
        ? 'Show $count more group${count == 1 ? '' : 's'}'
        : '展开其余 $count 个协作群';
  }

  static String memoryReferencedCount(int count) {
    return AppText.isCurrentEnglish
        ? 'Referenced $count memor${count == 1 ? 'y' : 'ies'}'
        : '已参考 $count 条记忆';
  }

  static String memoryToolCallsCount(int count) {
    return AppText.isCurrentEnglish
        ? 'Used $count memory tool call${count == 1 ? '' : 's'}'
        : '调用 $count 次记忆工具';
  }

  static String memoryProactiveCallsCount(int count) {
    return AppText.isCurrentEnglish
        ? '$count tool call${count == 1 ? '' : 's'}'
        : '主动调用 $count 次';
  }

  static String memoryToolHitsCount(int count) {
    return AppText.isCurrentEnglish
        ? '$count hit${count == 1 ? '' : 's'}'
        : '命中 $count 条';
  }

  static String memoryCapturedSingle(String title) {
    return AppText.isCurrentEnglish
        ? 'Captured 1 memory: $title'
        : '本轮沉淀 1 条：$title';
  }

  static String memoryCapturedCount(int count) {
    return AppText.isCurrentEnglish
        ? 'Captured $count memories'
        : '本轮沉淀 $count 条记忆';
  }

  static String memoryPendingProposalsCount(int count) {
    return AppText.isCurrentEnglish
        ? '$count new rule proposal${count == 1 ? '' : 's'} pending'
        : '新增 $count 条待审规范建议';
  }

  static String memoryPendingBadge(int count) {
    return AppText.isCurrentEnglish ? '$count pending' : '$count 待审';
  }

  static String memoryRedactedSecretsCount(int count) {
    return AppText.isCurrentEnglish
        ? 'Redacted $count sensitive item${count == 1 ? '' : 's'}'
        : '已自动脱敏 $count 处敏感信息';
  }

  static String accountQuotaWindowWeeks(int count) {
    if (AppText.isCurrentEnglish) {
      return count == 1 ? 'Weekly limit' : '$count-week limit';
    }
    return count == 1 ? '周额度' : '$count 周额度';
  }

  static String accountQuotaWindowDays(int count) {
    return AppText.isCurrentEnglish ? '$count-day limit' : '$count 天额度';
  }

  static String accountQuotaWindowHours(int count) {
    return AppText.isCurrentEnglish ? '$count-hour limit' : '$count 小时额度';
  }

  static String accountQuotaWindowMinutes(int count) {
    return AppText.isCurrentEnglish ? '$count-minute limit' : '$count 分钟额度';
  }

  static String accountResetInDays(int count) {
    return AppText.isCurrentEnglish
        ? 'in $count day${count == 1 ? '' : 's'}'
        : '$count 天后';
  }

  static String accountResetInHours(int count) {
    return AppText.isCurrentEnglish
        ? 'in $count hour${count == 1 ? '' : 's'}'
        : '$count 小时后';
  }

  static String accountResetInMinutes(int count) {
    return AppText.isCurrentEnglish
        ? 'in $count minute${count == 1 ? '' : 's'}'
        : '$count 分钟后';
  }

  static String accountUsageDays(int count) {
    return AppText.isCurrentEnglish
        ? '$count day${count == 1 ? '' : 's'}'
        : '$count 天';
  }

  static String botGroupInterrupted(String targetLabel) {
    return AppText.isCurrentEnglish
        ? 'Interrupted $targetLabel'
        : '已打断 $targetLabel';
  }

  static String botGroupMembersSummary(List<String> names) {
    if (names.isEmpty) return AppText.current('成员');
    if (names.length == 1) return names.first;
    if (names.length == 2) return '${names[0]} · ${names[1]}';
    return AppText.isCurrentEnglish
        ? '${names.first} + ${names.length - 1} more'
        : '${names.first} 等 ${names.length} 位';
  }

  static String botGroupDeferredStatus(String summary) {
    return AppText.isCurrentEnglish
        ? 'Queued $summary after current turn'
        : '已为 $summary 排入本轮之后处理';
  }

  static String botGroupWakingStatus(String summary) {
    return AppText.isCurrentEnglish
        ? 'Dispatched, waking $summary…'
        : '已派发，正在唤醒 $summary…';
  }

  static String botGroupLiveCollabTitle(int count) {
    return AppText.isCurrentEnglish
        ? 'Live collaboration ($count)'
        : '实时协作（$count 位）';
  }

  static String botGroupPendingApprovalHeader(String names) {
    return AppText.isCurrentEnglish
        ? 'Approval pending · $names'
        : '敏感操作待审批 · $names';
  }

  static String botGroupPendingApprovalCompact(String names) {
    return AppText.isCurrentEnglish ? 'Approval · $names' : '待审批 · $names';
  }

  static String botGroupActiveCountLabel(int count) {
    return AppText.isCurrentEnglish ? '$count active' : '$count 位协作中';
  }

  static String planCompletedProgress(int completed, int total) {
    return AppText.isCurrentEnglish
        ? 'Done $completed/$total'
        : '已完成 $completed/$total';
  }

  static String planCompletedSummary(int total) {
    return AppText.isCurrentEnglish
        ? (total == 1 ? 'Completed 1 task' : 'Completed $total tasks')
        : '已完成 $total 项任务';
  }

  static String planInterruptedProgress(int completed, int total) {
    return AppText.isCurrentEnglish
        ? 'Interrupted · $completed/$total'
        : '任务已中断 · $completed/$total';
  }

  static String planOmittedSteps(int count) {
    return AppText.isCurrentEnglish ? '··· $count omitted' : '··· 已省略 $count 步';
  }

  static String planViewAllSteps(int count) {
    return AppText.isCurrentEnglish ? 'View all $count steps' : '查看全部 $count 步';
  }

  static String planHeaderProgress(int completed, int total) {
    return AppText.isCurrentEnglish
        ? 'Task checklist · $completed/$total'
        : '任务清单 · $completed/$total';
  }

  static String botGroupPlanMemberProgress(
    int memberCount,
    int completed,
    int total,
  ) {
    return AppText.isCurrentEnglish
        ? '$memberCount active · $completed/$total'
        : '$memberCount 位 · $completed/$total';
  }

  static String botGroupPlanActiveCount(int count) {
    return AppText.isCurrentEnglish ? '$count active' : '$count 位推进中';
  }

  static String planStepAccessibility(String statusLabel, String step) {
    return AppText.isCurrentEnglish
        ? '$statusLabel: $step'
        : '$statusLabel：$step';
  }

  static String botGroupWaitingResponse(String silenceText) {
    return AppText.isCurrentEnglish
        ? 'Awaiting response · $silenceText'
        : '等待响应 · $silenceText';
  }

  static String botGroupDeleteConfirmMessage(String groupName) {
    return AppText.isCurrentEnglish
        ? 'Delete "$groupName"? Group message history will be removed.'
        : '确定删除「$groupName」？群历史消息将被移除。';
  }

  static String memoryDeleteConfirmMessage(String title) {
    return AppText.isCurrentEnglish ? 'Delete "$title"?' : '确定删除「$title」吗？';
  }

  static String memoryEngineSummary(
    String mode,
    String health,
    String? version,
  ) {
    final versionSuffix = version != null ? ' ($version)' : '';
    return AppText.isCurrentEnglish
        ? 'Engine: $mode · Status: $health$versionSuffix'
        : '引擎：$mode · 状态：$health$versionSuffix';
  }

  static String memoryOpenVikingConnected(int latencyMs) {
    return AppText.isCurrentEnglish
        ? 'Connected (${latencyMs}ms)'
        : '连接正常 (${latencyMs}ms)';
  }

  static String memoryOpenVikingStatusLine(String status, String circuitState) {
    return AppText.isCurrentEnglish
        ? 'Status: $status · Circuit: $circuitState'
        : '状态：$status · 熔断器：$circuitState';
  }

  static String memoryOpenVikingUrlLine(String baseUrl) {
    return AppText.isCurrentEnglish ? 'URL: $baseUrl' : '地址：$baseUrl';
  }

  static String memoryOpenVikingVersionLine(String version) {
    return AppText.isCurrentEnglish ? 'Version: $version' : '版本：$version';
  }

  static String memoryOpenVikingTestPassed(int latencyMs) {
    return AppText.isCurrentEnglish
        ? 'Connection test passed (${latencyMs}ms)'
        : '连通测试通过 (${latencyMs}ms)';
  }

  static String memoryLoadFullFailed(Object error) {
    return AppText.isCurrentEnglish
        ? 'Failed to load full content; showing summary: $error'
        : '加载全文失败，显示摘要：$error';
  }

  static String changeAvatarFor(String name) {
    return AppText.isCurrentEnglish ? 'Change avatar · $name' : '更换头像 · $name';
  }

  static String worklogTimelineHeader(int count) {
    return AppText.isCurrentEnglish ? 'Worklog ($count)' : '工作流水 ($count)';
  }

  static String worklogTodayTotal(int count) {
    return AppText.isCurrentEnglish ? 'Total $count' : '总计 $count 次';
  }

  static String worklogTodayFailed(int count) {
    return AppText.isCurrentEnglish ? 'Failed $count' : '失败 $count';
  }

  static String scheduleIntervalDays(int count) {
    if (AppText.isCurrentEnglish) {
      return count == 1 ? 'Every day' : 'Every $count days';
    }
    return '每 $count 天';
  }

  static String scheduleIntervalHours(int count) {
    if (AppText.isCurrentEnglish) {
      return count == 1 ? 'Every hour' : 'Every $count hours';
    }
    return '每 $count 小时';
  }

  static String scheduleIntervalMinutes(int count) {
    if (AppText.isCurrentEnglish) {
      return count == 1 ? 'Every minute' : 'Every $count minutes';
    }
    return '每 $count 分钟';
  }

  static String botGroupConfirmOption(String key, {required bool hold}) {
    if (AppText.isCurrentEnglish) {
      return hold ? 'Hold to confirm option $key' : 'Confirm option $key';
    }
    return hold ? '长按确认方案 $key' : '确认选择方案 $key';
  }
}
