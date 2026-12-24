import AVFoundation
import Flutter
import UIKit

final class IosQrScannerViewFactory: NSObject, FlutterPlatformViewFactory {
  private let messenger: FlutterBinaryMessenger

  init(messenger: FlutterBinaryMessenger) {
    self.messenger = messenger
    super.init()
  }

  func createArgsCodec() -> FlutterMessageCodec & NSObjectProtocol {
    return FlutterStandardMessageCodec.sharedInstance()
  }

  func create(
    withFrame frame: CGRect,
    viewIdentifier viewId: Int64,
    arguments args: Any?
  ) -> FlutterPlatformView {
    return IosQrScannerView(
      frame: frame,
      viewId: viewId,
      binaryMessenger: messenger
    )
  }
}

private final class IosQrScannerPreviewContainer: UIView {
  let previewLayer: AVCaptureVideoPreviewLayer

  init(frame: CGRect, session: AVCaptureSession) {
    self.previewLayer = AVCaptureVideoPreviewLayer(session: session)
    super.init(frame: frame)
    backgroundColor = .black
    previewLayer.videoGravity = .resizeAspectFill
    layer.addSublayer(previewLayer)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    previewLayer.frame = bounds
    updateVideoOrientation()
  }

  private func updateVideoOrientation() {
    guard let connection = previewLayer.connection else {
      return
    }
    let interfaceOrientation = window?.windowScene?.interfaceOrientation ?? .portrait
    if #available(iOS 17.0, *) {
      let angle: CGFloat
      switch interfaceOrientation {
      case .landscapeLeft:
        angle = 180
      case .landscapeRight:
        angle = 0
      case .portraitUpsideDown:
        angle = 270
      default:
        angle = 90
      }
      if connection.isVideoRotationAngleSupported(angle) {
        connection.videoRotationAngle = angle
      }
      return
    }
    if connection.isVideoOrientationSupported {
      let videoOrientation: AVCaptureVideoOrientation
      switch interfaceOrientation {
      case .landscapeLeft:
        videoOrientation = .landscapeLeft
      case .landscapeRight:
        videoOrientation = .landscapeRight
      case .portraitUpsideDown:
        videoOrientation = .portraitUpsideDown
      default:
        videoOrientation = .portrait
      }
      connection.videoOrientation = videoOrientation
    }
  }
}

final class IosQrScannerView: NSObject, FlutterPlatformView, AVCaptureMetadataOutputObjectsDelegate {
  private let channel: FlutterMethodChannel
  private let containerView: IosQrScannerPreviewContainer
  private let captureSession = AVCaptureSession()
  private let metadataOutput = AVCaptureMetadataOutput()
  private let sessionQueue = DispatchQueue(label: "org.rcodex.ios.qr.session")
  private let metadataQueue = DispatchQueue(label: "org.rcodex.ios.qr.metadata")

  private var videoDevice: AVCaptureDevice?
  private var observers: [NSObjectProtocol] = []
  private var isConfigured = false
  private var isPaused = false
  private var isTornDown = false
  private var latestStatePayload: [String: Any] = ["status": "initializing"]
  private var latestTorchEnabled = false

  init(frame: CGRect, viewId: Int64, binaryMessenger: FlutterBinaryMessenger) {
    self.channel = FlutterMethodChannel(
      name: "rcodex/ios_qr_scanner_\(viewId)",
      binaryMessenger: binaryMessenger
    )
    self.containerView = IosQrScannerPreviewContainer(
      frame: frame,
      session: captureSession
    )
    super.init()

    channel.setMethodCallHandler { [weak self] call, result in
      self?.handleMethodCall(call, result: result)
    }
    registerLifecycleObservers()
    prepareAndStartSession()
  }

  func view() -> UIView {
    return containerView
  }

  deinit {
    isTornDown = true
    for observer in observers {
      NotificationCenter.default.removeObserver(observer)
    }
    observers.removeAll()
    channel.setMethodCallHandler(nil)
    metadataOutput.setMetadataObjectsDelegate(nil, queue: nil)

    let session = captureSession
    let device = videoDevice
    sessionQueue.async {
      if let device = device, device.hasTorch, device.torchMode != .off {
        do {
          try device.lockForConfiguration()
          device.torchMode = .off
          device.unlockForConfiguration()
        } catch {
          // 忽略销毁阶段关灯异常
        }
      }
      if session.isRunning {
        session.stopRunning()
      }
    }
  }

  private func registerLifecycleObservers() {
    let center = NotificationCenter.default
    observers.append(
      center.addObserver(
        forName: UIApplication.willResignActiveNotification,
        object: nil,
        queue: .main
      ) { [weak self] _ in
        self?.handleBackgroundTransition()
      }
    )
    observers.append(
      center.addObserver(
        forName: UIApplication.didEnterBackgroundNotification,
        object: nil,
        queue: .main
      ) { [weak self] _ in
        self?.handleBackgroundTransition()
      }
    )
    observers.append(
      center.addObserver(
        forName: UIApplication.didBecomeActiveNotification,
        object: nil,
        queue: .main
      ) { [weak self] _ in
        self?.handleForegroundTransition()
      }
    )
  }

  private func handleBackgroundTransition() {
    sessionQueue.async { [weak self] in
      guard let self = self, !self.isTornDown else { return }
      self.turnOffTorchOnSessionQueue()
      if self.captureSession.isRunning {
        self.captureSession.stopRunning()
      }
    }
  }

  private func handleForegroundTransition() {
    sessionQueue.async { [weak self] in
      guard let self = self, !self.isTornDown else { return }
      guard self.isConfigured, !self.isPaused, !self.captureSession.isRunning else {
        return
      }
      self.captureSession.startRunning()
    }
  }

  private func prepareAndStartSession() {
    let status = AVCaptureDevice.authorizationStatus(for: .video)
    switch status {
    case .authorized:
      configureAndStartOnQueue()
    case .notDetermined:
      AVCaptureDevice.requestAccess(for: .video) { [weak self] granted in
        guard let self = self, !self.isTornDown else { return }
        if granted {
          self.configureAndStartOnQueue()
        } else {
          self.emitState(["status": "permissionDenied"])
        }
      }
    case .denied, .restricted:
      emitState(["status": "permissionDenied"])
    @unknown default:
      emitState(["status": "unavailable"])
    }
  }

  private func configureAndStartOnQueue() {
    sessionQueue.async { [weak self] in
      guard let self = self, !self.isTornDown else { return }
      if self.isConfigured {
        if !self.isPaused && !self.captureSession.isRunning {
          self.captureSession.startRunning()
        }
        return
      }

      guard let device = Self.preferredBackCamera() else {
        self.emitState(["status": "unavailable"])
        return
      }

      do {
        let input = try AVCaptureDeviceInput(device: device)
        self.captureSession.beginConfiguration()
        defer { self.captureSession.commitConfiguration() }

        if self.captureSession.canSetSessionPreset(.hd1920x1080) {
          self.captureSession.sessionPreset = .hd1920x1080
        } else if self.captureSession.canSetSessionPreset(.high) {
          self.captureSession.sessionPreset = .high
        }

        if self.captureSession.canAddInput(input) {
          self.captureSession.addInput(input)
        } else {
          self.emitState(["status": "unavailable"])
          return
        }

        if self.captureSession.canAddOutput(self.metadataOutput) {
          self.captureSession.addOutput(self.metadataOutput)
        } else {
          self.emitState(["status": "unavailable"])
          return
        }

        // 必须在 addOutput 后配置 metadataObjectTypes，且保持全幅识别。
        if self.metadataOutput.availableMetadataObjectTypes.contains(.qr) {
          self.metadataOutput.metadataObjectTypes = [.qr]
        }
        self.metadataOutput.setMetadataObjectsDelegate(self, queue: self.metadataQueue)

        try device.lockForConfiguration()
        if device.isFocusModeSupported(.continuousAutoFocus) {
          device.focusMode = .continuousAutoFocus
        }
        if device.isAutoFocusRangeRestrictionSupported {
          device.autoFocusRangeRestriction = .near
        }
        if device.isExposureModeSupported(.continuousAutoExposure) {
          device.exposureMode = .continuousAutoExposure
        }
        device.unlockForConfiguration()

        self.videoDevice = device
        self.isConfigured = true
      } catch {
        self.emitState([
          "status": "error",
          "message": error.localizedDescription,
        ])
        return
      }

      if !self.isPaused && !self.isTornDown && !self.captureSession.isRunning {
        self.captureSession.startRunning()
      }

      let maxZoom = min(Double(device.activeFormat.videoMaxZoomFactor), 5.0)
      self.emitState([
        "status": "ready",
        "hasTorch": device.hasTorch,
        "maxZoom": max(1.0, maxZoom),
      ])
    }
  }

  private static func preferredBackCamera() -> AVCaptureDevice? {
    let deviceTypes: [AVCaptureDevice.DeviceType] = [
      .builtInTripleCamera,
      .builtInDualWideCamera,
      .builtInDualCamera,
      .builtInWideAngleCamera,
    ]
    let discovery = AVCaptureDevice.DiscoverySession(
      deviceTypes: deviceTypes,
      mediaType: .video,
      position: .back
    )
    for type in deviceTypes {
      if let matched = discovery.devices.first(where: { $0.deviceType == type }) {
        return matched
      }
    }
    return AVCaptureDevice.default(for: .video)
  }

  private func handleMethodCall(_ call: FlutterMethodCall, result: @escaping FlutterResult) {
    switch call.method {
    case "syncState":
      DispatchQueue.main.async { [weak self] in
        guard let self = self, !self.isTornDown else {
          result(nil)
          return
        }
        var payload = self.latestStatePayload
        payload["torchEnabled"] = self.latestTorchEnabled
        result(payload)
      }

    case "setTorch":
      let args = call.arguments as? [String: Any]
      let enabled = args?["enabled"] as? Bool ?? false
      sessionQueue.async { [weak self] in
        guard let self = self,
              let device = self.videoDevice,
              device.hasTorch
        else {
          DispatchQueue.main.async { result(false) }
          return
        }
        do {
          try device.lockForConfiguration()
          device.torchMode = enabled ? .on : .off
          let active = device.torchMode == .on
          device.unlockForConfiguration()
          DispatchQueue.main.async {
            self.latestTorchEnabled = active
            self.channel.invokeMethod("onTorchChanged", arguments: ["enabled": active])
            result(active)
          }
        } catch {
          DispatchQueue.main.async { result(false) }
        }
      }

    case "setZoom":
      let args = call.arguments as? [String: Any]
      let requested = args?["factor"] as? Double ?? 1.0
      sessionQueue.async { [weak self] in
        guard let self = self, let device = self.videoDevice else {
          DispatchQueue.main.async { result(1.0) }
          return
        }
        let maxZoom = min(Double(device.activeFormat.videoMaxZoomFactor), 5.0)
        let clamped = min(max(requested, 1.0), max(1.0, maxZoom))
        do {
          try device.lockForConfiguration()
          device.videoZoomFactor = CGFloat(clamped)
          let applied = Double(device.videoZoomFactor)
          device.unlockForConfiguration()
          DispatchQueue.main.async { result(applied) }
        } catch {
          DispatchQueue.main.async { result(Double(device.videoZoomFactor)) }
        }
      }

    case "focusAt":
      let args = call.arguments as? [String: Any]
      let rawX = min(max(args?["x"] as? Double ?? 0.5, 0.0), 1.0)
      let rawY = min(max(args?["y"] as? Double ?? 0.5, 0.0), 1.0)
      DispatchQueue.main.async { [weak self] in
        guard let self = self else {
          result(false)
          return
        }
        let bounds = self.containerView.bounds
        guard bounds.width > 0, bounds.height > 0 else {
          result(false)
          return
        }
        let layerPoint = CGPoint(x: bounds.width * rawX, y: bounds.height * rawY)
        let devicePoint = self.containerView.previewLayer.captureDevicePointConverted(
          fromLayerPoint: layerPoint
        )
        self.sessionQueue.async { [weak self] in
          guard let self = self, let device = self.videoDevice else {
            DispatchQueue.main.async { result(false) }
            return
          }
          do {
            try device.lockForConfiguration()
            if device.isFocusPointOfInterestSupported {
              device.focusPointOfInterest = devicePoint
              if device.isFocusModeSupported(.continuousAutoFocus) {
                device.focusMode = .continuousAutoFocus
              } else if device.isFocusModeSupported(.autoFocus) {
                device.focusMode = .autoFocus
              }
            }
            if device.isExposurePointOfInterestSupported {
              device.exposurePointOfInterest = devicePoint
              if device.isExposureModeSupported(.continuousAutoExposure) {
                device.exposureMode = .continuousAutoExposure
              }
            }
            device.unlockForConfiguration()
            DispatchQueue.main.async { result(true) }
          } catch {
            DispatchQueue.main.async { result(false) }
          }
        }
      }

    case "pause":
      sessionQueue.async { [weak self] in
        guard let self = self else {
          DispatchQueue.main.async { result(false) }
          return
        }
        self.isPaused = true
        DispatchQueue.main.async { result(true) }
      }

    case "resume":
      sessionQueue.async { [weak self] in
        guard let self = self, !self.isTornDown else {
          DispatchQueue.main.async { result(false) }
          return
        }
        self.isPaused = false
        if self.isConfigured && !self.captureSession.isRunning {
          self.captureSession.startRunning()
        }
        DispatchQueue.main.async { result(true) }
      }

    default:
      result(FlutterMethodNotImplemented)
    }
  }

  private func turnOffTorchOnSessionQueue() {
    guard let device = videoDevice, device.hasTorch, device.torchMode != .off else {
      return
    }
    do {
      try device.lockForConfiguration()
      device.torchMode = .off
      device.unlockForConfiguration()
      DispatchQueue.main.async { [weak self] in
        guard let self = self, !self.isTornDown else { return }
        self.latestTorchEnabled = false
        self.channel.invokeMethod("onTorchChanged", arguments: ["enabled": false])
      }
    } catch {
      // 忽略退后台关灯失败
    }
  }

  private func emitState(_ payload: [String: Any]) {
    let apply = { [weak self] in
      guard let self = self, !self.isTornDown else { return }
      self.latestStatePayload = payload
      self.channel.invokeMethod("onState", arguments: payload)
    }
    if Thread.isMainThread {
      apply()
    } else {
      DispatchQueue.main.async(execute: apply)
    }
  }

  func metadataOutput(
    _ output: AVCaptureMetadataOutput,
    didOutput metadataObjects: [AVMetadataObject],
    from connection: AVCaptureConnection
  ) {
    guard !isPaused, !isTornDown else { return }
    for metadata in metadataObjects {
      guard metadata.type == .qr,
            let readable = metadata as? AVMetadataMachineReadableCodeObject,
            let code = readable.stringValue,
            !code.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
      else {
        continue
      }
      DispatchQueue.main.async { [weak self] in
        guard let self = self, !self.isPaused, !self.isTornDown else { return }
        self.channel.invokeMethod("onDetect", arguments: ["code": code])
      }
      return
    }
  }
}
