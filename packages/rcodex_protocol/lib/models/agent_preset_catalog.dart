class AgentPresetCatalogModel {
  const AgentPresetCatalogModel({required this.presets});

  static const int maxPresets = 64;

  final List<AgentPresetOptionModel> presets;

  factory AgentPresetCatalogModel.fromJson(Map<String, dynamic> json) {
    final source = json['presets'];
    if (source is! List) {
      return const AgentPresetCatalogModel(presets: []);
    }

    final presets = <AgentPresetOptionModel>[];
    final seen = <String>{};
    for (final item in source.whereType<Map>()) {
      final preset = AgentPresetOptionModel.fromJson(
        item.cast<String, dynamic>(),
      );
      if (preset == null || !seen.add(preset.id)) {
        continue;
      }
      presets.add(preset);
      if (presets.length >= maxPresets) {
        break;
      }
    }
    return AgentPresetCatalogModel(presets: List.unmodifiable(presets));
  }
}

class AgentPresetOptionModel {
  const AgentPresetOptionModel({
    required this.id,
    required this.name,
    this.description,
    this.isDefault = false,
    this.broken,
  });

  final String id;
  final String name;
  final String? description;
  final bool isDefault;
  final String? broken;

  bool get available => broken == null;

  static AgentPresetOptionModel? fromJson(Map<String, dynamic> json) {
    final id = _optionalText(json['id']);
    if (id == null) {
      return null;
    }
    return AgentPresetOptionModel(
      id: id,
      name: _optionalText(json['name']) ?? id,
      description: _optionalText(json['description']),
      isDefault: json['isDefault'] == true,
      broken: _optionalText(json['broken']),
    );
  }
}

String? _optionalText(Object? value) {
  final normalized = value?.toString().trim() ?? '';
  return normalized.isEmpty ? null : normalized;
}
