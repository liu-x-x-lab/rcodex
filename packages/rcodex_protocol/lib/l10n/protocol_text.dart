final class ProtocolText {
  ProtocolText._();

  static String Function(String)? _resolve;
  static bool Function()? _isEnglish;

  static void configure({
    required String Function(String) resolve,
    required bool Function() isEnglish,
  }) {
    _resolve = resolve;
    _isEnglish = isEnglish;
  }

  static String current(String source) => _resolve?.call(source) ?? source;
  static bool get isCurrentEnglish => _isEnglish?.call() ?? false;

  static String missingField(String key) {
    return isCurrentEnglish ? 'Missing $key.' : '缺少 $key。';
  }

  static String providerSessionUnavailable(String providerName) {
    final sessionName = providerName == current('AI 助手')
        ? '$providerName会话'
        : '$providerName 会话';
    return isCurrentEnglish
        ? 'The $providerName session is no longer valid. You can only review history.'
        : '$sessionName已失效，当前只能回看历史记录。';
  }

  static String providerSessionResumeFailed(
    String providerName, [
    String? reason,
  ]) {
    final detail = reason?.trim() ?? '';
    if (isCurrentEnglish) {
      return detail.isEmpty
          ? 'Failed to resume the $providerName session. You can only review history.'
          : 'Failed to resume the $providerName session: $detail';
    }
    final sessionName = providerName == current('AI 助手')
        ? '$providerName会话'
        : '$providerName 会话';
    return detail.isEmpty
        ? '$sessionName恢复失败，当前只能回看历史记录。'
        : '$sessionName恢复失败：$detail';
  }

  static String reasoningEffortDisplayName(String? value) {
    final source = reasoningEffortSource(value);
    if (value != null && source == value) return source;
    if (isCurrentEnglish) {
      return current(source);
    }
    return '$source ${reasoningEffortEnglishToken(value)}';
  }

  static String gatewaySessionSummaryStatus(String status, String fallback) {
    final source = switch (status) {
      'starting' => '启动中',
      'running' => '执行中',
      'waiting-approval' => '待授权',
      'completed' => '已完成',
      'failed' => '失败',
      'cancelled' => '已取消',
      _ => fallback,
    };
    return current(source);
  }

  static String gatewaySessionSummaryText(String source) {
    final normalized = source.trim();
    if (normalized.isEmpty) {
      return source;
    }

    final approvalMatch = RegExp(r'^先处理 (\d+) 个授权请求$').firstMatch(normalized);
    if (approvalMatch != null) {
      return isCurrentEnglish
          ? 'Handle ${approvalMatch.group(1)} authorization request(s) first'
          : normalized;
    }

    final inputMatch = RegExp(r'^先回答 (\d+) 个选择项$').firstMatch(normalized);
    if (inputMatch != null) {
      return isCurrentEnglish
          ? 'Answer ${inputMatch.group(1)} choice item(s) first'
          : normalized;
    }

    final fileCountMatch = RegExp(r'^更新 (\d+) 个文件$').firstMatch(normalized);
    if (fileCountMatch != null) {
      return isCurrentEnglish
          ? 'Updated ${fileCountMatch.group(1)} file(s)'
          : normalized;
    }

    return current(normalized);
  }

  static String gatewayCommandDetail(String source) {
    if (!isCurrentEnglish) {
      return source;
    }
    return source.replaceAllMapped(
      RegExp(r'，退出码 (\d+)'),
      (match) => ', exit ${match.group(1)}',
    );
  }

  static String reasoningEffortSource(String? value) {
    switch (value) {
      case 'none':
        return '无推理';
      case 'minimal':
        return '极低';
      case 'low':
        return '低';
      case 'medium':
        return '中';
      case 'high':
        return '高';
      case 'xhigh':
        return '极高';
      case 'ultra':
        return '超高';
      case 'max':
        return '最高';
      default:
        return value?.isNotEmpty == true ? value! : '默认';
    }
  }

  static String reasoningEffortEnglishToken(String? value) {
    switch (value) {
      case 'none':
        return 'None';
      case 'minimal':
        return 'Minimal';
      case 'low':
        return 'Low';
      case 'medium':
        return 'Medium';
      case 'high':
        return 'High';
      case 'xhigh':
        return 'XHigh';
      case 'ultra':
        return 'Ultra';
      case 'max':
        return 'Max';
      default:
        return 'Default';
    }
  }

  static String subagentFallbackName(String shortId) {
    return isCurrentEnglish ? 'Subagent $shortId' : '子智能体 $shortId';
  }
}
