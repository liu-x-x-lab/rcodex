import 'package:flutter/services.dart';
import '../../../services/app_media_picker_service.dart';
import '../../../models/account_profile.dart';

const MethodChannel _kAccountImageGalleryChannel = MethodChannel(
  'rcodex/media_picker',
);

/// 相册选中图片结果。
class AccountPickedImage {
  const AccountPickedImage({required this.bytes, required this.fileName});

  final Uint8List bytes;
  final String fileName;
}

typedef AccountAlbumImagePicker = Future<AccountPickedImage?> Function();

Future<AccountPickedImage?> pickAccountAlbumImage({
  MethodChannel galleryChannel = _kAccountImageGalleryChannel,
  bool camera = false,
}) async {
  final service = AppMediaPickerService(channel: galleryChannel);
  final image = camera
      ? await service.capturePhoto(
          maxSide: 1024,
          maxBytes: kMaxAccountAvatarBytes,
        )
      : await service.pickSingleImage(
          maxSide: 1024,
          maxBytes: kMaxAccountAvatarBytes,
        );
  if (image == null) return null;
  return AccountPickedImage(
    bytes: await image.readBytes(),
    fileName: image.fileName,
  );
}
