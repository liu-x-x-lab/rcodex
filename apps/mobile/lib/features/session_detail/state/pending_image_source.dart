import 'dart:io';

import 'package:flutter/painting.dart';

import '../../../services/chat_image_save_service.dart';

FileImage pendingImageProvider(String path) => FileImage(File(path));

ChatImageSaveSource pendingImageSource({
  required String path,
  required String mimeType,
  required String suggestedFileName,
}) => ChatImageSaveSource.file(
  file: File(path),
  mimeType: mimeType,
  suggestedFileName: suggestedFileName,
);
