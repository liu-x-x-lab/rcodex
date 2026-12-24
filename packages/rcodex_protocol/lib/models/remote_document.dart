class RemoteDocumentModel {
  const RemoteDocumentModel({
    required this.title,
    required this.markdown,
    required this.sourceUrl,
  });

  final String title;
  final String markdown;
  final String sourceUrl;

  factory RemoteDocumentModel.fromJson(Map<String, dynamic> json) {
    return RemoteDocumentModel(
      title: json['title'] as String? ?? '',
      markdown: json['markdown'] as String? ?? '',
      sourceUrl: json['sourceUrl'] as String? ?? '',
    );
  }
}
