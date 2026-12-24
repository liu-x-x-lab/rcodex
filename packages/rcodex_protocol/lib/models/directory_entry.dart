class DirectoryEntryModel {
  const DirectoryEntryModel({
    required this.name,
    required this.path,
    required this.type,
    required this.size,
    required this.modifiedAt,
  });

  final String name;
  final String path;
  final String type;
  final int? size;
  final String? modifiedAt;

  bool get isDirectory => type == 'directory';

  factory DirectoryEntryModel.fromJson(Map<String, dynamic> json) {
    return DirectoryEntryModel(
      name: json['name'] as String? ?? '',
      path: json['path'] as String? ?? '',
      type: json['type'] as String? ?? 'file',
      size: json['size'] as int?,
      modifiedAt: json['modifiedAt'] as String?,
    );
  }
}
