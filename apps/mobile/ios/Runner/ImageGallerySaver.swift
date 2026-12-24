import Flutter
import Photos
import UIKit

final class ImageGallerySaver {
  private static let channelName = "rcodex/image_gallery"
  private static let maxImageBytes: UInt64 = 25 * 1024 * 1024

  private let channel: FlutterMethodChannel

  init(binaryMessenger: FlutterBinaryMessenger) {
    channel = FlutterMethodChannel(
      name: Self.channelName,
      binaryMessenger: binaryMessenger
    )
    channel.setMethodCallHandler { [weak self] call, result in
      guard let self = self else {
        result(FlutterError(code: "save_failed", message: "Image gallery saver is unavailable.", details: nil))
        return
      }
      if call.method == "getSaveCacheDirectory" {
        self.getSaveCacheDirectory(result: result)
        return
      }
      if call.method == "shareImage" {
        self.share(call: call, result: result)
        return
      }
      guard call.method == "saveImage" else {
        result(FlutterMethodNotImplemented)
        return
      }
      self.save(call: call, result: result)
    }
  }

  private func getSaveCacheDirectory(result: FlutterResult) {
    do {
      let directory = FileManager.default.temporaryDirectory
        .appendingPathComponent("image-save", isDirectory: true)
      try FileManager.default.createDirectory(
        at: directory,
        withIntermediateDirectories: true
      )
      result(directory.resolvingSymlinksInPath().standardizedFileURL.path)
    } catch {
      result(
        FlutterError(
          code: "cache_directory_unavailable",
          message: error.localizedDescription,
          details: nil
        )
      )
    }
  }

  private func save(call: FlutterMethodCall, result: @escaping FlutterResult) {
    guard
      let arguments = call.arguments as? [String: Any],
      let path = arguments["path"] as? String,
      let mimeType = normalizedMimeType(arguments["mimeType"] as? String)
    else {
      result(FlutterError(code: "invalid_image", message: "Image arguments are invalid.", details: nil))
      return
    }

    guard let fileURL = validatedFileURL(path: path, result: result) else {
      return
    }

    requestAddOnlyAuthorization { [weak self] status in
      guard let self = self else {
        DispatchQueue.main.async {
          result(FlutterError(code: "save_failed", message: "Image gallery saver was released.", details: nil))
        }
        return
      }
      if status == .authorized {
        self.writeToPhotoLibrary(fileURL: fileURL, mimeType: mimeType, result: result)
        return
      }
      if #available(iOS 14.0, *), status == .limited {
        self.writeToPhotoLibrary(fileURL: fileURL, mimeType: mimeType, result: result)
        return
      }
      switch status {
      case .denied, .restricted:
        self.complete(
          result,
          value: FlutterError(
            code: "permission_permanently_denied",
            message: "Photo library add permission was denied.",
            details: nil
          )
        )
      case .notDetermined:
        self.complete(
          result,
          value: FlutterError(code: "permission_denied", message: "Photo library permission was not granted.", details: nil)
        )
      default:
        self.complete(
          result,
          value: FlutterError(code: "permission_denied", message: "Photo library permission is unavailable.", details: nil)
        )
      }
    }
  }

  private func requestAddOnlyAuthorization(
    completion: @escaping (PHAuthorizationStatus) -> Void
  ) {
    if #available(iOS 14.0, *) {
      let current = PHPhotoLibrary.authorizationStatus(for: .addOnly)
      if current == .notDetermined {
        PHPhotoLibrary.requestAuthorization(for: .addOnly, handler: completion)
      } else {
        completion(current)
      }
      return
    }

    let current = PHPhotoLibrary.authorizationStatus()
    if current == .notDetermined {
      PHPhotoLibrary.requestAuthorization(completion)
    } else {
      completion(current)
    }
  }

  private func writeToPhotoLibrary(
    fileURL: URL,
    mimeType _: String,
    result: @escaping FlutterResult
  ) {
    var created = false
    PHPhotoLibrary.shared().performChanges {
      created = PHAssetChangeRequest.creationRequestForAssetFromImage(atFileURL: fileURL) != nil
    } completionHandler: { [weak self] success, error in
      guard let self = self else { return }
      if success && created {
        self.complete(result, value: true)
      } else {
        self.complete(
          result,
          value: FlutterError(
            code: "save_failed",
            message: error?.localizedDescription ?? "Failed to save image.",
            details: nil
          )
        )
      }
    }
  }

  private func validatedFileURL(
    path: String,
    result: FlutterResult
  ) -> URL? {
    let fileURL = URL(fileURLWithPath: path).resolvingSymlinksInPath().standardizedFileURL
    let manager = FileManager.default
    let allowedRoots = [
      URL(fileURLWithPath: NSTemporaryDirectory(), isDirectory: true),
      manager.urls(for: .cachesDirectory, in: .userDomainMask).first,
      manager.urls(for: .applicationSupportDirectory, in: .userDomainMask).first,
    ].compactMap { $0?.resolvingSymlinksInPath().standardizedFileURL }
    let allowed = allowedRoots.contains { root in
      fileURL.path == root.path || fileURL.path.hasPrefix(root.path + "/")
    }
    guard allowed else {
      result(FlutterError(code: "invalid_path", message: "Image is outside app storage.", details: nil))
      return nil
    }

    guard
      manager.fileExists(atPath: fileURL.path),
      let attributes = try? manager.attributesOfItem(atPath: fileURL.path),
      attributes[.type] as? FileAttributeType == .typeRegular,
      let size = attributes[.size] as? NSNumber,
      size.uint64Value > 0
    else {
      result(FlutterError(code: "image_unavailable", message: "Image file was not found.", details: nil))
      return nil
    }
    guard size.uint64Value <= Self.maxImageBytes else {
      result(FlutterError(code: "image_too_large", message: "Image exceeds the size limit.", details: nil))
      return nil
    }
    return fileURL
  }

  private func normalizedMimeType(_ value: String?) -> String? {
    let normalized = value?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    let supported = [
      "image/png",
      "image/jpeg",
      "image/jpg",
      "image/webp",
      "image/gif",
      "image/heic",
      "image/heif",
    ]
    return normalized.flatMap { supported.contains($0) ? $0 : nil }
  }

  private func share(call: FlutterMethodCall, result: @escaping FlutterResult) {
    guard
      let arguments = call.arguments as? [String: Any],
      let path = arguments["path"] as? String,
      normalizedMimeType(arguments["mimeType"] as? String) != nil
    else {
      result(FlutterError(code: "invalid_image", message: "Image arguments are invalid.", details: nil))
      return
    }

    guard let fileURL = validatedFileURL(path: path, result: result) else {
      return
    }

    DispatchQueue.main.async {
      guard let presenter = Self.topViewController() else {
        result(FlutterError(code: "share_unavailable", message: "Unable to find active view controller.", details: nil))
        return
      }
      let activityVC = UIActivityViewController(activityItems: [fileURL], applicationActivities: nil)
      if let popover = activityVC.popoverPresentationController {
        popover.sourceView = presenter.view
        popover.sourceRect = CGRect(
          x: presenter.view.bounds.midX,
          y: presenter.view.bounds.maxY - 88,
          width: 1,
          height: 1
        )
        popover.permittedArrowDirections = []
      }
      presenter.present(activityVC, animated: true) {
        result(true)
      }
    }
  }

  private static func topViewController() -> UIViewController? {
    let keyWindow: UIWindow?
    if #available(iOS 13.0, *) {
      keyWindow = UIApplication.shared.connectedScenes
        .compactMap { $0 as? UIWindowScene }
        .flatMap { $0.windows }
        .first { $0.isKeyWindow }
    } else {
      keyWindow = UIApplication.shared.keyWindow
    }
    var current = keyWindow?.rootViewController
    while let presented = current?.presentedViewController {
      current = presented
    }
    return current
  }

  private func complete(_ result: @escaping FlutterResult, value: Any?) {
    DispatchQueue.main.async {
      result(value)
    }
  }
}
