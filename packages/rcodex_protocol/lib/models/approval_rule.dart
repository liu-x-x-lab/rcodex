import '../l10n/protocol_text.dart';

class ApprovalRuleModel {
  const ApprovalRuleModel({
    required this.id,
    required this.workspacePath,
    required this.requestMethod,
    required this.createdAt,
    this.commandPreview,
    this.commandFingerprint,
  });

  final String id;
  final String workspacePath;
  final String requestMethod;
  final String createdAt;
  final String? commandPreview;
  final String? commandFingerprint;

  String get requestMethodLabel {
    switch (requestMethod.trim()) {
      case 'item/commandExecution/requestApproval':
        return ProtocolText.current('命令执行授权');
      case 'item/fileChange/requestApproval':
        return ProtocolText.current('文件修改授权');
      case '':
        return ProtocolText.current('通用授权请求');
      default:
        return requestMethod;
    }
  }

  String get sourceCommand {
    final preview = commandPreview?.trim();
    if (preview != null && preview.isNotEmpty) {
      return preview;
    }

    // 兼容旧规则数据。
    // 旧版本没有单独保存命令摘要，只能退回到历史里的 commandFingerprint 字段。
    final legacyCommand = commandFingerprint?.trim();
    if (legacyCommand != null && legacyCommand.isNotEmpty) {
      return legacyCommand;
    }

    return ProtocolText.current('未记录具体命令');
  }

  String get matchSummary {
    return ProtocolText.current('命中条件：同项目 + 同类型请求');
  }

  String get matchingRuleDescription {
    switch (requestMethod.trim()) {
      case 'item/commandExecution/requestApproval':
        return ProtocolText.current(
          '会命中当前项目里后续的命令执行请求，常见如 `git status`、`git pull`、`npm run build`、`flutter analyze`、`curl ...`。重点是“命令执行”这一类请求，不要求和来源命令全文一致。',
        );
      case 'item/fileChange/requestApproval':
        return ProtocolText.current(
          '会命中当前项目里后续的文件改动请求，常见如创建文件、修改代码、写入补丁、删除文件。这一条只覆盖文件变更，不会放行普通命令执行。',
        );
      default:
        return ProtocolText.current('会命中当前项目里后续同类型的授权请求。');
    }
  }

  factory ApprovalRuleModel.fromJson(Map<String, dynamic> json) {
    return ApprovalRuleModel(
      id: json['id'] as String? ?? '',
      workspacePath: json['workspacePath'] as String? ?? '',
      requestMethod: json['requestMethod'] as String? ?? '',
      createdAt: json['createdAt'] as String? ?? '',
      commandPreview: json['commandPreview'] as String?,
      commandFingerprint: json['commandFingerprint'] as String?,
    );
  }
}
