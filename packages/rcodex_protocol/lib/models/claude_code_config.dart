class ClaudeCodeConfigModel {
  const ClaudeCodeConfigModel({
    required this.enabled,
    required this.command,
    required this.homePath,
    required this.baseUrl,
    required this.hasApiKey,
    required this.defaultModel,
    required this.models,
    required this.permissionMode,
    required this.autoApprove,
    this.updatedAt,
  });

  final bool enabled;
  final String command;
  final String homePath;
  final String baseUrl;
  final bool hasApiKey;
  final String defaultModel;
  final List<String> models;
  final String permissionMode;
  final bool autoApprove;
  final String? updatedAt;

  factory ClaudeCodeConfigModel.fromJson(Map<String, dynamic> json) {
    final command = json['command']?.toString() ?? 'claude';
    return ClaudeCodeConfigModel(
      enabled: json['enabled'] == true,
      command: command,
      homePath: json['homePath']?.toString() ?? '',
      baseUrl: json['baseUrl']?.toString() ?? '',
      hasApiKey: json['hasApiKey'] == true,
      defaultModel: json['defaultModel']?.toString() ?? '',
      models: ((json['models'] as List?) ?? const [])
          .map((item) => item.toString())
          .where((item) => item.trim().isNotEmpty)
          .toList(),
      permissionMode: json['permissionMode']?.toString() ?? 'default',
      autoApprove: json['autoApprove'] == true,
      updatedAt: json['updatedAt']?.toString(),
    );
  }
}

class ClaudeCodeConfigDraft {
  const ClaudeCodeConfigDraft({
    required this.enabled,
    required this.command,
    required this.homePath,
    required this.baseUrl,
    required this.apiKey,
    required this.clearApiKey,
    required this.defaultModel,
    required this.models,
    required this.permissionMode,
    required this.autoApprove,
  });

  final bool enabled;
  final String command;
  final String homePath;
  final String baseUrl;
  final String apiKey;
  final bool clearApiKey;
  final String defaultModel;
  final List<String> models;
  final String permissionMode;
  final bool autoApprove;

  Map<String, dynamic> toJson() {
    return {
      'enabled': enabled,
      'command': command.trim(),
      'homePath': homePath.trim(),
      'baseUrl': baseUrl.trim(),
      if (apiKey.trim().isNotEmpty) 'apiKey': apiKey.trim(),
      if (clearApiKey) 'clearApiKey': true,
      'defaultModel': defaultModel.trim(),
      'models': models
          .map((item) => item.trim())
          .where((item) => item.isNotEmpty)
          .toList(),
      'permissionMode': permissionMode.trim(),
      'autoApprove': autoApprove,
    };
  }
}

class ClaudeCodeConfigTestResult {
  const ClaudeCodeConfigTestResult({
    required this.ok,
    required this.command,
    this.version,
    this.message,
  });

  final bool ok;
  final String command;
  final String? version;
  final String? message;

  factory ClaudeCodeConfigTestResult.fromJson(Map<String, dynamic> json) {
    return ClaudeCodeConfigTestResult(
      ok: json['ok'] == true,
      command: json['command']?.toString() ?? '',
      version: json['version']?.toString(),
      message: json['message']?.toString(),
    );
  }
}
