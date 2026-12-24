class SessionAttachmentModel {
  const SessionAttachmentModel({
    required this.id,
    required this.originalName,
    required this.mimeType,
    required this.size,
    required this.kind,
    required this.relativePath,
    required this.absolutePath,
    this.extractedTextRelativePath,
    this.extractedTextAbsolutePath,
  });

  final String id;
  final String originalName;
  final String mimeType;
  final int size;
  final String kind;
  final String relativePath;
  final String absolutePath;
  final String? extractedTextRelativePath;
  final String? extractedTextAbsolutePath;

  bool get isImage => kind == 'image';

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
      'id': id,
      'originalName': originalName,
      'mimeType': mimeType,
      'size': size,
      'kind': kind,
      'relativePath': relativePath,
      'absolutePath': absolutePath,
      if (extractedTextRelativePath != null)
        'extractedTextRelativePath': extractedTextRelativePath,
      if (extractedTextAbsolutePath != null)
        'extractedTextAbsolutePath': extractedTextAbsolutePath,
    };
  }

  factory SessionAttachmentModel.fromJson(Map<String, dynamic> json) {
    return SessionAttachmentModel(
      id: json['id'] as String? ?? '',
      originalName: json['originalName'] as String? ?? '',
      mimeType: json['mimeType'] as String? ?? 'application/octet-stream',
      size: json['size'] as int? ?? 0,
      kind: json['kind'] as String? ?? 'file',
      relativePath: json['relativePath'] as String? ?? '',
      absolutePath: json['absolutePath'] as String? ?? '',
      extractedTextRelativePath: json['extractedTextRelativePath'] as String?,
      extractedTextAbsolutePath: json['extractedTextAbsolutePath'] as String?,
    );
  }
}

class PendingSessionAttachmentModel {
  const PendingSessionAttachmentModel({
    required this.name,
    required this.path,
    required this.size,
  });

  final String name;
  final String path;
  final int size;

  String get readableSize {
    if (size < 1024) {
      return '$size B';
    }
    if (size < 1024 * 1024) {
      return '${(size / 1024).round()} KB';
    }
    return '${(size / 1024 / 1024).toStringAsFixed(1)} MB';
  }
}

const _supportedSessionImageExtensions = {
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
};

bool isSupportedSessionImageAttachment(String fileName) {
  final normalized = fileName.trim().toLowerCase();
  final dotIndex = normalized.lastIndexOf('.');
  if (dotIndex < 0) {
    return false;
  }
  return _supportedSessionImageExtensions.contains(
    normalized.substring(dotIndex),
  );
}
