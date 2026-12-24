class AppCacheUsage {
  const AppCacheUsage({
    required this.imageBytes,
    required this.imageFileCount,
    required this.currentNamespaceImageBytes,
    required this.currentNamespaceImageFileCount,
    required this.lastClearedAt,
    this.attachmentBytes = 0,
    this.attachmentFileCount = 0,
    this.currentNamespaceAttachmentBytes = 0,
    this.currentNamespaceAttachmentFileCount = 0,
    this.avatarBytes = 0,
    this.avatarFileCount = 0,
    this.faviconBytes = 0,
    this.faviconFileCount = 0,
  });

  final int imageBytes;
  final int imageFileCount;
  final int currentNamespaceImageBytes;
  final int currentNamespaceImageFileCount;
  final DateTime? lastClearedAt;
  final int attachmentBytes;
  final int attachmentFileCount;
  final int currentNamespaceAttachmentBytes;
  final int currentNamespaceAttachmentFileCount;
  final int avatarBytes;
  final int avatarFileCount;
  final int faviconBytes;
  final int faviconFileCount;

  int get totalBytes =>
      imageBytes + attachmentBytes + avatarBytes + faviconBytes;

  int get totalFileCount =>
      imageFileCount + attachmentFileCount + avatarFileCount + faviconFileCount;

  int get currentNamespaceBytes =>
      currentNamespaceImageBytes + currentNamespaceAttachmentBytes;

  static String formatBytes(int bytes) {
    if (bytes < 1024) {
      return '$bytes B';
    }
    final kilobytes = bytes / 1024;
    if (kilobytes < 1024) {
      return '${kilobytes.toStringAsFixed(kilobytes >= 10 ? 0 : 1)} KB';
    }
    final megabytes = kilobytes / 1024;
    if (megabytes < 1024) {
      return '${megabytes.toStringAsFixed(megabytes >= 10 ? 1 : 2)} MB';
    }
    return '${(megabytes / 1024).toStringAsFixed(2)} GB';
  }
}
