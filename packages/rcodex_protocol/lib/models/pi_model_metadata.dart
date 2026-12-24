import 'dart:convert';

/// 公开目录资料不包含协议兼容能力；仅供用户主动补齐本地草稿。
class PiModelMetadata {
  PiModelMetadata.fromJson(Map<String, dynamic> json)
    : source = json['source'] as String? ?? 'models.dev',
      fetchedAt = DateTime.tryParse(json['fetchedAt'] as String? ?? ''),
      stale = json['stale'] == true,
      recommendation = Map<String, dynamic>.from(json['recommendation'] as Map);

  final String source;
  final DateTime? fetchedAt;
  final bool stale;
  final Map<String, dynamic> recommendation;
  Map<String, dynamic> get preset =>
      Map<String, dynamic>.from(recommendation['preset'] as Map? ?? const {});
  Map<String, dynamic> get price =>
      Map<String, dynamic>.from(recommendation['price'] as Map? ?? const {});
}

const _paths = [
  'name',
  'reasoning',
  'input',
  'contextWindow',
  'maxTokens',
  'cost.input',
  'cost.output',
  'cost.cacheRead',
  'cost.cacheWrite',
];

Map<String, dynamic> _copy(Map<String, dynamic> value) =>
    (jsonDecode(jsonEncode(value)) as Map).cast<String, dynamic>();

dynamic _get(Map<String, dynamic> model, String path) {
  final keys = path.split('.');
  return keys.length == 1 ? model[path] : (model[keys[0]] as Map?)?[keys[1]];
}

void _set(Map<String, dynamic> model, String path, dynamic value) {
  final keys = path.split('.');
  final target = keys.length == 1
      ? model
      : Map<String, dynamic>.from(model[keys[0]] as Map? ?? {});
  final key = keys.last;
  if (value == null) {
    target.remove(key);
  } else {
    target[key] = jsonDecode(jsonEncode(value));
  }
  if (keys.length > 1) {
    if (target.isEmpty) {
      model.remove(keys[0]);
    } else {
      model[keys[0]] = target;
    }
  }
}

class PiMetadataChange {
  const PiMetadataChange(this.path, this.before, this.after);
  final String path;
  final dynamic before;
  final dynamic after;
}

class PiMetadataFill {
  const PiMetadataFill(this.draft, this.changes, this.limitConflict);
  final Map<String, dynamic> draft;
  final List<PiMetadataChange> changes;
  final bool limitConflict;
}

PiMetadataFill fillPiModelMetadata(
  Map<String, dynamic> current,
  Map<String, dynamic> preset,
) {
  final draft = _copy(current);
  final changes = <PiMetadataChange>[];
  for (final path in _paths) {
    final before = _get(draft, path), after = _get(preset, path);
    // 保留 false、0 和非空无效输入；查询期间也可能有新的手动编辑。
    if (after == null || (before != null && before != '')) continue;
    _set(draft, path, after);
    changes.add(PiMetadataChange(path, before, after));
  }
  var conflict = false;
  final output = num.tryParse('${draft['maxTokens']}');
  final context = num.tryParse('${draft['contextWindow']}');
  if (output != null && context != null && output > context) {
    final candidates = changes.where((change) => change.path == 'maxTokens');
    final contexts = changes.where((change) => change.path == 'contextWindow');
    final change = candidates.firstOrNull ?? contexts.firstOrNull;
    if (change != null) {
      _set(draft, change.path, change.before);
      changes.remove(change);
      conflict = true;
    }
  }
  return PiMetadataFill(draft, changes, conflict);
}

Map<String, dynamic> undoPiModelMetadata(
  Map<String, dynamic> current,
  List<PiMetadataChange> changes,
) {
  final draft = _copy(current);
  for (final change in changes) {
    // 仅撤销仍等于自动值的字段，避免抹掉填充后的手工修改。
    if (jsonEncode(_get(draft, change.path)) == jsonEncode(change.after)) {
      _set(draft, change.path, change.before);
    }
  }
  return draft;
}
