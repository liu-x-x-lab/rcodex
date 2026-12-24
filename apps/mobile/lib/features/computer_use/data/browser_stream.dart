import 'dart:async';
import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:web_socket_channel/web_socket_channel.dart';
import 'browser_api.dart';

typedef PictureFrame = ({int width, int height, Uint8List bytes});

class RateWindow {
  final _samples = <({int time, int bytes})>[];
  bool allow(int time, int bytes, int max, int count) {
    _samples.removeWhere((v) => time - v.time >= 1000);
    if (_samples.length >= count ||
        _samples.fold<int>(bytes, (sum, v) => sum + v.bytes) > max) {
      return false;
    }
    _samples.add((time: time, bytes: bytes));
    return true;
  }
}

bool validInput(Json e) {
  final amount = e['amount'];
  final text = e['text'];
  final keys = e['keys'];
  final point = e['coordinate'];
  return switch (e['type']) {
    'left_click' || 'right_click' || 'double_click' =>
      point is List<int> &&
          point.length == 2 &&
          point[0] >= 0 &&
          point[0] < 1920 &&
          point[1] >= 0 &&
          point[1] < 1200,
    'scroll' =>
      const {'up', 'down', 'left', 'right'}.contains(e['direction']) &&
          amount is int &&
          amount >= 1 &&
          amount <= 20,
    'type' => text is String && text.isNotEmpty && text.length <= 4096,
    'keypress' =>
      keys is List<String> &&
          keys.length == 1 &&
          const {
            'Tab',
            'Enter',
            'Backspace',
            'Escape',
            'ArrowLeft',
            'ArrowRight',
            'ArrowUp',
            'ArrowDown',
            'Delete',
            'Space',
          }.contains(keys.first),
    _ => false,
  };
}

class BrowserStream {
  BrowserStream(
    this.channel,
    this.id,
    this.frame,
    this.event,
    this.failed,
    this.changed,
  );
  final WebSocketChannel channel;
  final String id;
  final ValueNotifier<PictureFrame?> frame;
  final void Function(Json) event;
  final VoidCallback failed, changed;
  final _clock = Stopwatch()..start();
  final down = RateWindow(), up = RateWindow();
  final ready = Completer<void>();
  StreamSubscription<dynamic>? sub;
  bool closed = false, visible = true, shield = false, slow = false;
  int seq = 0, out = 0;
  String? boundLeaseId;
  int? pending;
  int? timedOut;
  Timer? warn, timeout;
  Future<void> start() async {
    sub = channel.stream.listen(receive, onDone: fail, onError: (_) => fail());
    await channel.ready.timeout(const Duration(seconds: 10));
    // 服务端首个状态帧证明连接已经登记，可安全申请控制权。
    await ready.future.timeout(const Duration(seconds: 10));
    if (closed) throw const BrowserFailure();
  }

  void receive(dynamic raw) {
    if (closed || raw is! String || raw.length > 1402200) return;
    try {
      final m = jsonDecode(raw);
      if (m is! Json ||
          m['sessionId'] != id ||
          m['seq'] is! int ||
          (m['seq'] as int) <= seq) {
        return;
      }
      seq = m['seq'];
      switch (m['type']) {
        case 'screen-frame':
          if (!visible || shield) return;
          final w = m['width'], h = m['height'], s = m['dataBase64'];
          if (w is! int ||
              h is! int ||
              w < 1 ||
              w > 1920 ||
              h < 1 ||
              h > 1200 ||
              s is! String ||
              s.isEmpty ||
              s.length > 1398104 ||
              !{'jpeg', 'webp'}.contains(m['format'])) {
            return;
          }
          final bytes = base64Decode(s);
          if (bytes.isEmpty ||
              bytes.length > 1048576 ||
              !down.allow(
                _clock.elapsedMilliseconds,
                bytes.length,
                8388608,
                10,
              )) {
            return;
          }
          frame.value = (width: w, height: h, bytes: bytes);
        case 'screen-state':
          if (!states.contains(m['state'])) return;
          if (!ready.isCompleted) ready.complete();
          event(m);
        case 'control-event':
          if (m['event'] == 'input-ack') {
            if ((pending != null || timedOut != null) &&
                m['inputSeq'] == (pending ?? timedOut)) {
              unlock();
              changed();
            }
          } else {
            event(m);
          }
      }
    } on FormatException {
      return;
    }
  }

  bool send(Json input, String lease) {
    if (closed ||
        shield ||
        !visible ||
        pending != null ||
        boundLeaseId != lease ||
        !validInput(input)) {
      return false;
    }
    final raw = jsonEncode({
      'type': 'user-input',
      'sessionId': id,
      'leaseId': lease,
      'seq': ++out,
      'event': input,
    });
    if (!up.allow(
      _clock.elapsedMilliseconds,
      utf8.encode(raw).length,
      262144,
      256,
    )) {
      fail(4001);
      return false;
    }
    // 新操作取代超时等待；迟到的旧 ACK 不能释放新序号。
    timeout?.cancel();
    timedOut = null;
    slow = false;
    pending = out;
    // 超时只解锁界面；网关禁止并发输入，不重发已超时的输入。
    warn = Timer(const Duration(seconds: 3), () {
      timedOut = pending;
      pending = null;
      slow = true;
      changed();
    });
    timeout = Timer(const Duration(seconds: 5), () => fail(4002));
    try {
      channel.sink.add(raw);
    } catch (_) {
      fail();
      return false;
    }
    changed();
    return true;
  }

  void unlock() {
    pending = null;
    timedOut = null;
    slow = false;
    warn?.cancel();
    timeout?.cancel();
  }

  void fail([int code = 4002]) {
    if (!closed) {
      close(code);
      failed();
    }
  }

  void close([int code = 1000]) {
    if (closed) return;
    closed = true;
    unlock();
    frame.value = null;
    if (!ready.isCompleted) ready.complete();
    sub?.cancel();
    channel.sink.close(code);
  }
}
