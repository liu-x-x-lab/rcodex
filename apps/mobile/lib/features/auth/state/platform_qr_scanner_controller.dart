import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_zxing/flutter_zxing.dart' as zxing;
import '../state/platform_qr_scanner_tools.dart';

class PlatformQrScannerController extends ChangeNotifier {
  MethodChannel? _iosChannel;
  zxing.CameraController? _androidController;
  bool _androidPaused = false;

  PlatformQrScannerState _state = const PlatformQrScannerState(
    status: PlatformQrScannerStateStatus.initializing,
  );
  bool _torchEnabled = false;
  double _zoomFactor = 1.0;

  PlatformQrScannerState get state => _state;
  bool get hasTorch => _state.hasTorch;
  bool get torchEnabled => _torchEnabled;
  double get maxZoom => _state.maxZoom;
  double get zoomFactor => _zoomFactor;

  void attachIosChannel(
    MethodChannel channel,
    void Function(String code) onDetect,
    void Function(PlatformQrScannerState state)? onStateChanged,
  ) {
    _iosChannel?.setMethodCallHandler(null);
    _iosChannel = channel;
    channel.setMethodCallHandler((call) async {
      switch (call.method) {
        case 'onDetect':
          final args = call.arguments as Map<dynamic, dynamic>?;
          final code = args?['code']?.toString().trim();
          if (code != null && code.isNotEmpty) {
            onDetect(code);
          }
          return null;
        case 'onState':
          final args = call.arguments as Map<dynamic, dynamic>?;
          final parsed = _parseIosState(args);
          _updateState(parsed, onStateChanged);
          return null;
        case 'onTorchChanged':
          final args = call.arguments as Map<dynamic, dynamic>?;
          final next = args?['enabled'] == true;
          if (_torchEnabled != next) {
            _torchEnabled = next;
            notifyListeners();
          }
          return null;
        default:
          return null;
      }
    });
    unawaited(_syncIosState(channel, onStateChanged));
  }

  Future<void> _syncIosState(
    MethodChannel channel,
    void Function(PlatformQrScannerState state)? onStateChanged,
  ) async {
    try {
      final synced = await channel.invokeMapMethod<dynamic, dynamic>(
        'syncState',
      );
      if (synced == null || _iosChannel != channel) {
        return;
      }
      final nextTorch = synced['torchEnabled'] == true;
      final torchChanged = _torchEnabled != nextTorch;
      if (torchChanged) {
        _torchEnabled = nextTorch;
      }
      final rawStatus = synced['status']?.toString();
      if (rawStatus != null && rawStatus != 'initializing') {
        _updateState(_parseIosState(synced), onStateChanged);
        return;
      }
      if (torchChanged) {
        notifyListeners();
      }
    } catch (_) {
      // 忽略旧版原生视图或已销毁通道的同步异常
    }
  }

  void attachAndroidController(
    zxing.CameraController? controller,
    Exception? error,
    void Function(PlatformQrScannerState state)? onStateChanged,
  ) {
    _androidController = controller;
    if (error != null) {
      final text = error.toString();
      final status =
          (text.contains('permission') ||
              text.contains('Permission') ||
              text.contains('CameraAccessDenied') ||
              text.contains('CameraAccessRestricted'))
          ? PlatformQrScannerStateStatus.permissionDenied
          : PlatformQrScannerStateStatus.error;
      _updateState(
        PlatformQrScannerState(status: status, message: text),
        onStateChanged,
      );
      return;
    }
    _updateState(
      const PlatformQrScannerState(
        status: PlatformQrScannerStateStatus.ready,
        hasTorch: false,
        maxZoom: 4.0,
      ),
      onStateChanged,
    );
  }

  void detach() {
    _iosChannel?.setMethodCallHandler(null);
    _iosChannel = null;
    _androidController = null;
  }

  void _updateState(
    PlatformQrScannerState next,
    void Function(PlatformQrScannerState state)? onStateChanged,
  ) {
    _state = next;
    if (!next.hasTorch) {
      _torchEnabled = false;
    }
    notifyListeners();
    onStateChanged?.call(next);
  }

  Future<bool> setTorch(bool enabled) async {
    final ios = _iosChannel;
    if (ios != null) {
      final applied =
          (await ios.invokeMethod<bool>('setTorch', {'enabled': enabled})) ??
          false;
      _torchEnabled = applied;
      notifyListeners();
      return applied;
    }
    return false;
  }

  Future<double> setZoom(double factor) async {
    final upper = _state.maxZoom > 1.0 ? _state.maxZoom : 5.0;
    final target = factor.clamp(1.0, upper).toDouble();
    final ios = _iosChannel;
    if (ios != null) {
      final applied =
          (await ios.invokeMethod<double>('setZoom', {'factor': target})) ??
          target;
      _zoomFactor = applied;
      notifyListeners();
      return applied;
    }
    final android = _androidController;
    if (android != null) {
      try {
        await android.setZoomLevel(target);
        _zoomFactor = target;
        notifyListeners();
      } catch (_) {
        // 忽略底层变焦失败
      }
    }
    return _zoomFactor;
  }

  Future<bool> focusAt(Offset normalizedPoint) async {
    final ios = _iosChannel;
    if (ios == null) {
      return false;
    }
    final x = normalizedPoint.dx.clamp(0.0, 1.0).toDouble();
    final y = normalizedPoint.dy.clamp(0.0, 1.0).toDouble();
    return (await ios.invokeMethod<bool>('focusAt', {'x': x, 'y': y})) ?? false;
  }

  Future<void> pause() async {
    final ios = _iosChannel;
    if (ios != null) {
      await ios.invokeMethod<bool>('pause');
      return;
    }
    _androidPaused = true;
    final android = _androidController;
    if (android != null) {
      try {
        await android.pausePreview();
      } catch (_) {
        // 忽略底层暂停异常
      }
    }
  }

  Future<void> resume() async {
    final ios = _iosChannel;
    if (ios != null) {
      await ios.invokeMethod<bool>('resume');
      return;
    }
    _androidPaused = false;
    final android = _androidController;
    if (android != null) {
      try {
        await android.resumePreview();
      } catch (_) {
        // 忽略底层恢复异常
      }
    }
  }

  bool get isAndroidPaused => _androidPaused;

  @override
  void dispose() {
    detach();
    super.dispose();
  }
}

PlatformQrScannerState _parseIosState(Map<dynamic, dynamic>? args) {
  final rawStatus = args?['status']?.toString() ?? 'error';
  final status = switch (rawStatus) {
    'ready' => PlatformQrScannerStateStatus.ready,
    'permissionDenied' => PlatformQrScannerStateStatus.permissionDenied,
    'unavailable' => PlatformQrScannerStateStatus.unavailable,
    _ => PlatformQrScannerStateStatus.error,
  };
  final rawMaxZoom = (args?['maxZoom'] as num?)?.toDouble() ?? 1.0;
  return PlatformQrScannerState(
    status: status,
    hasTorch: args?['hasTorch'] == true,
    maxZoom: rawMaxZoom >= 1.0 ? rawMaxZoom : 1.0,
    message: args?['message']?.toString(),
  );
}
