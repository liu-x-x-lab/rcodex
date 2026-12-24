class WorkspaceFileReferenceModel {
  const WorkspaceFileReferenceModel({
    required this.name,
    required this.path,
    required this.size,
    required this.modifiedAt,
  });

  final String name;
  final String path;
  final int size;
  final String? modifiedAt;

  String get readableSize {
    if (size < 1024) {
      return '$size B';
    }
    if (size < 1024 * 1024) {
      return '${(size / 1024).round()} KB';
    }
    return '${(size / 1024 / 1024).toStringAsFixed(1)} MB';
  }

  Map<String, dynamic> toJson() {
    return {
      'name': name,
      'path': path,
      'size': size,
      if (modifiedAt != null) 'modifiedAt': modifiedAt,
    };
  }

  factory WorkspaceFileReferenceModel.fromJson(Map<String, dynamic> json) {
    final path = json['path'] as String? ?? '';
    final name = json['name'] as String? ?? path.split('/').last;
    return WorkspaceFileReferenceModel(
      name: name,
      path: path,
      size: json['size'] as int? ?? 0,
      modifiedAt: json['modifiedAt'] as String?,
    );
  }
}
