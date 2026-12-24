class CodexMemorySettingsModel {
  const CodexMemorySettingsModel({
    required this.supported,
    required this.enabled,
    required this.useMemories,
    required this.generateMemories,
    required this.disableOnExternalContext,
  });

  final bool supported;
  final bool enabled;
  final bool useMemories;
  final bool generateMemories;
  final bool disableOnExternalContext;

  factory CodexMemorySettingsModel.fromJson(Map<String, dynamic> json) {
    return CodexMemorySettingsModel(
      supported: json['supported'] != false,
      enabled: json['enabled'] == true,
      useMemories: json['useMemories'] != false,
      generateMemories: json['generateMemories'] != false,
      disableOnExternalContext: json['disableOnExternalContext'] == true,
    );
  }

  CodexMemorySettingsModel copyWith({
    bool? enabled,
    bool? useMemories,
    bool? generateMemories,
    bool? disableOnExternalContext,
  }) {
    return CodexMemorySettingsModel(
      supported: supported,
      enabled: enabled ?? this.enabled,
      useMemories: useMemories ?? this.useMemories,
      generateMemories: generateMemories ?? this.generateMemories,
      disableOnExternalContext:
          disableOnExternalContext ?? this.disableOnExternalContext,
    );
  }

  Map<String, dynamic> toJson() {
    return {
      'enabled': enabled,
      'useMemories': useMemories,
      'generateMemories': generateMemories,
      'disableOnExternalContext': disableOnExternalContext,
    };
  }
}
