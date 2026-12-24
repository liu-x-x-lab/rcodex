import AVFoundation
import Flutter
import ImageIO
import PhotosUI
import UIKit
import UniformTypeIdentifiers

final class MediaPickerBridge: NSObject, UINavigationControllerDelegate,
  UIImagePickerControllerDelegate, UIAdaptivePresentationControllerDelegate {
  private let queue = DispatchQueue(label: "rcodex.media.imageio", qos: .userInitiated)
  private var reply: FlutterResult?
  private weak var active: UIViewController?
  private var camera = false
  private var limit = 1
  private var side = 2048
  private var bytes = 10485760
  private var preserve = false
  private let folder = FileManager.default.temporaryDirectory.appendingPathComponent("rcodex-media-picker")

  init(_ messenger: FlutterBinaryMessenger) {
    super.init()
    FlutterMethodChannel(name: "rcodex/media_picker", binaryMessenger: messenger)
      .setMethodCallHandler { [weak self] call, result in
        self?.handle(call, result)
      }
  }

  static func prune(_ folder: URL, now: Date = Date(), budget: Int = 134217728) throws {
    let fm = FileManager.default
    try fm.createDirectory(at: folder, withIntermediateDirectories: true)
    let keys: Set<URLResourceKey> = [.contentModificationDateKey, .fileSizeKey]
    let files = try fm.contentsOfDirectory(at: folder, includingPropertiesForKeys: Array(keys))
      .compactMap { url -> (URL, Date, Int)? in
        guard let info = try? url.resourceValues(forKeys: keys),
              let date = info.contentModificationDate, let size = info.fileSize else { return nil }
        return (url, date, size)
      }.sorted { $0.1 > $1.1 }
    var used = 0
    for (url, date, size) in files {
      used += size
      if now.timeIntervalSince(date) > 86400 || used > budget { try? fm.removeItem(at: url) }
    }
  }

  static func suffix(type: String, preserve: Bool, fits: Bool) -> String {
    if type == "com.compuserve.gif" && preserve { return "gif" }
    return type == "public.png" && fits ? "png" : "jpg"
  }

  private func handle(_ call: FlutterMethodCall, _ result: @escaping FlutterResult) {
    if call.method == "openAppSettings" {
      guard let url = URL(string: UIApplication.openSettingsURLString) else { result(false); return }
      UIApplication.shared.open(url, options: [:]) { ok in result(ok) }
      return
    }
    guard ["capturePhoto", "pickImages"].contains(call.method) else { result(FlutterMethodNotImplemented); return }
    guard reply == nil else { result(FlutterError(code: "picker_busy", message: nil, details: nil)); return }
    reply = result
    camera = call.method == "capturePhoto"
    let args = call.arguments as? [String: Any]
    limit = min(20, max(1, args?["maxCount"] as? Int ?? 1))
    side = min(4096, max(256, args?["maxSide"] as? Int ?? 2048))
    bytes = max(1, args?["maxBytes"] as? Int ?? 10485760)
    preserve = !camera && args?["preserveGif"] as? Bool == true
    queue.async {
      do { try Self.prune(self.folder) }
      catch { DispatchQueue.main.async { self.fail("read_failed") }; return }
      DispatchQueue.main.async { self.authorize() }
    }
  }

  private func authorize() {
    if camera {
      guard UIImagePickerController.isSourceTypeAvailable(.camera) else { fail("camera_unavailable"); return }
      switch AVCaptureDevice.authorizationStatus(for: .video) {
      case .notDetermined:
        AVCaptureDevice.requestAccess(for: .video) { ok in
          DispatchQueue.main.async { if ok { self.presentPicker() } else { self.fail("camera_permission_denied") } }
        }
        return
      case .authorized: break
      default: fail("camera_permission_denied"); return
      }
    }
    presentPicker()
  }

  private func presentPicker() {
    var top = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
      .filter { $0.activationState == .foregroundActive }.flatMap { $0.windows }
      .first(where: { $0.isKeyWindow })?.rootViewController
    while let presented = top?.presentedViewController { top = presented }
    guard let host = top, !host.isBeingDismissed, host.view.window != nil else { fail("picker_unavailable"); return }
    let controller: UIViewController
    if #available(iOS 14, *), !camera {
      var config = PHPickerConfiguration()
      config.filter = .images
      config.selectionLimit = limit
      config.preferredAssetRepresentationMode = .compatible
      if #available(iOS 15, *), limit > 1 { config.selection = .ordered }
      let picker = PHPickerViewController(configuration: config)
      picker.delegate = self
      controller = picker
    } else {
      let picker = UIImagePickerController()
      picker.sourceType = camera ? .camera : .photoLibrary
      picker.delegate = self
      picker.modalPresentationStyle = .fullScreen
      controller = picker
    }
    active = controller
    controller.presentationController?.delegate = self
    host.present(controller, animated: true)
  }

  private func finish(_ value: Any?) {
    let callback = reply
    reply = nil
    active = nil
    callback?(value)
  }

  private func fail(_ code: String) { finish(FlutterError(code: code, message: nil, details: nil)) }
  private func cancel() { if camera { finish(nil) } else { finish([]) } }

  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
    if active === presentationController.presentedViewController { cancel() }
  }

  func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
    guard active === picker else { return }
    active = nil
    picker.dismiss(animated: true) { self.cancel() }
  }

  func imagePickerController(_ picker: UIImagePickerController,
    didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
    guard active === picker else { return }
    active = nil
    let url = info[.imageURL] as? URL
    let image = info[.originalImage] as? UIImage
    picker.dismiss(animated: true)
    queue.async {
      let item: [String: Any]
      if let url = url, !self.camera {
        item = self.convert(url)
      } else if let image = image {
        let ratio = min(1, CGFloat(self.side) / max(image.size.width, image.size.height))
        let size = CGSize(width: image.size.width * ratio, height: image.size.height * ratio)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        // draw(in:) 让系统按拍摄方向直接画到目标尺寸。
        let scaled = UIGraphicsImageRenderer(size: size, format: format).image { _ in
          image.draw(in: CGRect(origin: .zero, size: size))
        }
        item = self.encode(scaled)
      } else { item = ["error": "read_failed"] }
      DispatchQueue.main.async {
        if !self.camera { self.finish([item]) }
        else if let code = item["error"] as? String { self.fail(code) }
        else { self.finish(item) }
      }
    }
  }

  private func convert(_ url: URL) -> [String: Any] {
    guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
          let sourceType = CGImageSourceGetType(source),
          let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
          let w = props[kCGImagePropertyPixelWidth] as? Int,
          let h = props[kCGImagePropertyPixelHeight] as? Int,
          let size = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize, size > 0
    else { return ["error": "read_failed"] }
    let type = sourceType as String
    let ext = Self.suffix(type: type, preserve: preserve, fits: max(w,h) <= side && size <= bytes)
    if ext != "jpg" {
      guard size <= bytes else { return ["error": "too_large"] }
      let target = folder.appendingPathComponent(UUID().uuidString + "." + ext)
      do { try FileManager.default.copyItem(at: url, to: target) }
      catch { return ["error": "read_failed"] }
      return metadata(target, "image/" + ext, size, w, h)
    }
    let options: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: side]
    guard let thumb = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
    else { return ["error": "read_failed"] }
    return encode(UIImage(cgImage: thumb))
  }

  private func encode(_ image: UIImage) -> [String: Any] {
    for quality: CGFloat in [0.86, 0.76, 0.64, 0.52] {
      guard let data = image.jpegData(compressionQuality: quality), data.count <= bytes else { continue }
      let target = folder.appendingPathComponent(UUID().uuidString + ".jpg")
      do { try data.write(to: target, options: .atomic) }
      catch { return ["error": "read_failed"] }
      return metadata(target, "image/jpeg", data.count, Int(image.size.width), Int(image.size.height))
    }
    return ["error": "too_large"]
  }

  private func metadata(_ url: URL, _ mime: String, _ size: Int, _ w: Int, _ h: Int) -> [String: Any] {
    ["path": url.path, "fileName": url.lastPathComponent, "mimeType": mime,
     "sizeBytes": size, "width": w, "height": h]
  }
}

@available(iOS 14, *)
extension MediaPickerBridge: PHPickerViewControllerDelegate {
  func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
    guard active === picker else { return }
    active = nil
    picker.dismiss(animated: true)
    guard !results.isEmpty else { cancel(); return }
    let group = DispatchGroup()
    var items = Array(repeating: ["error": "read_failed"] as [String: Any], count: results.count)
    for (index, selection) in results.enumerated() {
      let provider = selection.itemProvider
      let gif = preserve && provider.hasItemConformingToTypeIdentifier(UTType.gif.identifier)
      group.enter()
      provider.loadFileRepresentation(forTypeIdentifier: gif ? UTType.gif.identifier : UTType.image.identifier) { url, _ in
        defer { group.leave() }
        guard let url = url else { return }
        // 系统 URL 仅在回调期有效。并行取文件，串行降采样，按选择顺序回填。
        self.queue.sync { items[index] = autoreleasepool { self.convert(url) } }
      }
    }
    group.notify(queue: .main) { self.finish(items) }
  }
}
