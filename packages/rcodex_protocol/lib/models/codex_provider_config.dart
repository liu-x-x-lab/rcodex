class CodexProviderConfigModel {
  const CodexProviderConfigModel({
    required this.providerName,
    required this.displayName,
    required this.baseUrl,
    required this.hasApiKey,
    required this.models,
    required this.modelsSource,
    this.updatedAt,
  });

  final String providerName;
  final String displayName;
  final String baseUrl;
  final bool hasApiKey;
  final List<String> models;
  final String modelsSource;
  final String? updatedAt;

  factory CodexProviderConfigModel.fromJson(Map<String, dynamic> json) {
    final providerName = json['providerName']?.toString() ?? '';
    return CodexProviderConfigModel(
      providerName: providerName,
      displayName: json['displayName']?.toString() ?? providerName,
      baseUrl: json['baseUrl']?.toString() ?? '',
      hasApiKey: json['hasApiKey'] == true,
      models: ((json['models'] as List?) ?? const [])
          .map((item) => item.toString())
          .where((item) => item.trim().isNotEmpty)
          .toList(),
      modelsSource: json['modelsSource']?.toString() ?? 'manual',
      updatedAt: json['updatedAt']?.toString(),
    );
  }
}

class CodexProviderConfigDraft {
  const CodexProviderConfigDraft({
    required this.providerName,
    required this.displayName,
    required this.baseUrl,
    required this.apiKey,
    required this.clearApiKey,
    required this.models,
    required this.modelsSource,
  });

  final String providerName;
  final String displayName;
  final String baseUrl;
  final String apiKey;
  final bool clearApiKey;
  final List<String> models;
  final String modelsSource;

  Map<String, dynamic> toJson() {
    return {
      'providerName': providerName.trim(),
      'displayName': displayName.trim(),
      'baseUrl': baseUrl.trim(),
      if (apiKey.trim().isNotEmpty) 'apiKey': apiKey.trim(),
      if (clearApiKey) 'clearApiKey': true,
      'models': models
          .map((item) => item.trim())
          .where((item) => item.isNotEmpty)
          .toList(),
      'modelsSource': modelsSource,
    };
  }
}

class CodexProviderConfigTestResult {
  const CodexProviderConfigTestResult({
    required this.ok,
    required this.models,
    this.message,
  });

  final bool ok;
  final List<String> models;
  final String? message;

  factory CodexProviderConfigTestResult.fromJson(Map<String, dynamic> json) {
    return CodexProviderConfigTestResult(
      ok: json['ok'] == true,
      models: ((json['models'] as List?) ?? const [])
          .map((item) => item.toString())
          .where((item) => item.trim().isNotEmpty)
          .toList(),
      message: json['message']?.toString(),
    );
  }
}
