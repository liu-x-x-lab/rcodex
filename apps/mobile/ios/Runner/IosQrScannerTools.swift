import AVFoundation
import CoreImage
import Flutter
import ImageIO
import UIKit

final class IosQrScannerToolsChannel: NSObject {
  private static let channelName = "rcodex/ios_qr_scanner_tools"
  private static let maxDecodeDimension = 2048

  private let channel: FlutterMethodChannel

  init(binaryMessenger: FlutterBinaryMessenger) {
    channel = FlutterMethodChannel(
      name: Self.channelName,
      binaryMessenger: binaryMessenger
    )
    super.init()

    channel.setMethodCallHandler { [weak self] call, result in
      guard let self = self else {
        result(FlutterError(code: "tools_released", message: "QR scanner tools released.", details: nil))
        return
      }
      switch call.method {
      case "getCameraPermissionStatus":
        result(self.cameraPermissionStatus())
      case "openAppSettings":
        self.openAppSettings(result: result)
      case "scanImagePath":
        guard let path = call.arguments as? String else {
          result(FlutterError(code: "read_failed", message: nil, details: nil))
          return
        }
        DispatchQueue.global(qos: .userInitiated).async {
          guard let data = try? Data(contentsOf: URL(fileURLWithPath: path), options: .mappedIfSafe) else {
            DispatchQueue.main.async { result(FlutterError(code: "read_failed", message: nil, details: nil)) }
            return
          }
          let code = Self.detectQrCode(in: data)
          DispatchQueue.main.async {
            if let code = code { result(code) }
            else { result(FlutterError(code: "qr_not_found", message: nil, details: nil)) }
          }
        }
      default:
        result(FlutterMethodNotImplemented)
      }
    }
  }

  private func cameraPermissionStatus() -> String {
    switch AVCaptureDevice.authorizationStatus(for: .video) {
    case .authorized:
      return "authorized"
    case .notDetermined:
      return "notDetermined"
    case .denied:
      return "denied"
    case .restricted:
      return "restricted"
    @unknown default:
      return "denied"
    }
  }

  private func openAppSettings(result: @escaping FlutterResult) {
    DispatchQueue.main.async {
      guard let url = URL(string: UIApplication.openSettingsURLString) else {
        result(false)
        return
      }
      UIApplication.shared.open(url, options: [:]) { success in
        result(success)
      }
    }
  }

  /// 超大图先降采样至最大边 <= 2048px，避免高像素原图触发内存峰值。
  private static func detectQrCode(in imageData: Data) -> String? {
    guard let ciImage = downsampledCIImage(from: imageData) else {
      return nil
    }
    guard let detector = CIDetector(
      ofType: CIDetectorTypeQRCode,
      context: nil,
      options: [CIDetectorAccuracy: CIDetectorAccuracyHigh]
    ) else {
      return nil
    }
    let features = detector.features(in: ciImage)
    for feature in features {
      if let qr = feature as? CIQRCodeFeature,
         let message = qr.messageString?.trimmingCharacters(in: .whitespacesAndNewlines),
         !message.isEmpty
      {
        return message
      }
    }
    return nil
  }

  private static func downsampledCIImage(from imageData: Data) -> CIImage? {
    guard let source = CGImageSourceCreateWithData(imageData as CFData, nil) else {
      return CIImage(data: imageData)
    }
    if let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
       let width = props[kCGImagePropertyPixelWidth] as? Int,
       let height = props[kCGImagePropertyPixelHeight] as? Int,
       max(width, height) <= maxDecodeDimension,
       let direct = CIImage(data: imageData, options: [.applyOrientationProperty: true])
    {
      return direct
    }

    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceThumbnailMaxPixelSize: maxDecodeDimension,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceShouldCacheImmediately: true,
    ]
    if let cgImage = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) {
      return CIImage(cgImage: cgImage)
    }
    return CIImage(data: imageData)
  }
}
