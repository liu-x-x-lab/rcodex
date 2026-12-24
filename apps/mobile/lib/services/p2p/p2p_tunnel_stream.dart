import 'dart:async';
import 'dart:collection';
import 'dart:io';
import 'dart:math';

import 'package:flutter/foundation.dart';

import '../p2p_tunnel_protocol.dart';

class P2pPendingAckEntry {
  P2pPendingAckEntry({
    required this.frame,
    required this.dataBytes,
    required this.sentAtMs,
    required this.nextRetryAtMs,
  });

  final P2pTunnelFrame frame;
  final int dataBytes;
  final int sentAtMs;
  int nextRetryAtMs;
  int retryCount = 0;
  bool fastRetransmitted = false;
}

class P2pTunnelStream {
  P2pTunnelStream({
    required this.streamId,
    required this.tcpSocket,
    required this.delayedAckInterval,
    required this.nowMs,
    required this.currentRtoMs,
    required this.onSendFrame,
    required this.onScheduleArqTick,
    required this.onRecordRttSample,
    required this.onStreamFinished,
    required this.onGracefulSocketClose,
  });

  final int streamId;
  final Socket tcpSocket;
  final Duration delayedAckInterval;
  final int Function() nowMs;
  final int Function() currentRtoMs;
  final void Function(P2pTunnelFrame frame) onSendFrame;
  final VoidCallback onScheduleArqTick;
  final void Function(int sampleMs) onRecordRttSample;
  final void Function(int streamId) onStreamFinished;
  final void Function(Socket tcpSocket) onGracefulSocketClose;

  StreamSubscription<Uint8List>? _tcpSub;
  bool _tcpPaused = false;
  bool _localTcpDone = false;
  bool _localFinEnqueued = false;
  bool _remoteFinDelivered = false;
  bool _disposed = false;

  int _nextSendSeq = 0;
  int _remoteRecvWindowBytes = kP2pTunnelDefaultRecvWindowBytes;
  final Queue<Uint8List> _pendingSendChunks = Queue<Uint8List>();
  final Map<int, P2pPendingAckEntry> _unackedFrames =
      <int, P2pPendingAckEntry>{};
  int _unackedBytes = 0;

  int _expectedRecvSeq = 1;
  final Map<int, P2pTunnelFrame> _oooBuffer = <int, P2pTunnelFrame>{};
  int _oooBufferedBytes = 0;
  int _unackedRecvDataCount = 0;
  Timer? _delayedAckTimer;

  void start() {
    // 先发 STREAM_OPEN(streamSeq = 0)，确保对端先建流再收数据。
    final openSeq = _nextSendSeq;
    _nextSendSeq += 1;
    final openFrame = P2pStreamOpenFrame(
      streamId: streamId,
      streamSeq: openSeq,
    );
    _sendAndTrack(openSeq, openFrame, 0, nowMs(), currentRtoMs());

    _tcpSub = tcpSocket.listen(
      (Uint8List chunk) {
        if (_disposed || chunk.isEmpty) return;
        _pendingSendChunks.addLast(Uint8List.fromList(chunk));
        _pumpOutgoing(nowMs: nowMs(), rtoMs: currentRtoMs());
      },
      onDone: () {
        if (_disposed) return;
        _localTcpDone = true;
        _pumpOutgoing(nowMs: nowMs(), rtoMs: currentRtoMs());
      },
      onError: (_) {
        if (_disposed) return;
        final rst = P2pStreamRstFrame(
          streamId: streamId,
          reasonCode: P2pStreamRstReason.normal.code,
        );
        onSendFrame(rst);
        onSendFrame(rst);
        disposeOnRst();
        onStreamFinished(streamId);
      },
      cancelOnError: true,
    );
  }

  int get _effectiveSendWindow =>
      min(_remoteRecvWindowBytes, kP2pTunnelDefaultRecvWindowBytes);

  void _pumpOutgoing({required int nowMs, required int rtoMs}) {
    if (_disposed) return;
    final limit = _effectiveSendWindow;

    while (_pendingSendChunks.isNotEmpty && _unackedBytes < limit) {
      final head = _pendingSendChunks.first;
      final remainingWindow = max(1, limit - _unackedBytes);
      final sliceLen = min(
        head.length,
        min(kP2pTunnelMaxStreamDataBytes, remainingWindow),
      );
      final slice = Uint8List.fromList(head.sublist(0, sliceLen));
      if (sliceLen == head.length) {
        _pendingSendChunks.removeFirst();
      } else {
        _pendingSendChunks.removeFirst();
        _pendingSendChunks.addFirst(Uint8List.fromList(head.sublist(sliceLen)));
      }

      final seq = _nextSendSeq;
      _nextSendSeq += 1;
      final frame = P2pStreamDataFrame(
        streamId: streamId,
        streamSeq: seq,
        data: slice,
      );
      _sendAndTrack(seq, frame, slice.length, nowMs, rtoMs);
    }

    if (_localTcpDone && !_localFinEnqueued && _pendingSendChunks.isEmpty) {
      _localFinEnqueued = true;
      final finSeq = _nextSendSeq;
      _nextSendSeq += 1;
      final finFrame = P2pStreamFinFrame(streamId: streamId, streamSeq: finSeq);
      _sendAndTrack(finSeq, finFrame, 0, nowMs, rtoMs);
    }

    // 每流背压流控：未确认字节触达发送窗口上限时立即 pause 本地 TCP 读取。
    final shouldPause =
        _pendingSendChunks.isNotEmpty || _unackedBytes >= _effectiveSendWindow;
    if (shouldPause && !_tcpPaused) {
      _tcpSub?.pause();
      _tcpPaused = true;
    } else if (!shouldPause && _tcpPaused) {
      _tcpSub?.resume();
      _tcpPaused = false;
    }

    _checkCompleted();
  }

  void _sendAndTrack(
    int seq,
    P2pTunnelFrame frame,
    int dataBytes,
    int nowMs,
    int rtoMs,
  ) {
    _unackedFrames[seq] = P2pPendingAckEntry(
      frame: frame,
      dataBytes: dataBytes,
      sentAtMs: nowMs,
      nextRetryAtMs: nowMs + rtoMs,
    );
    _unackedBytes += dataBytes;
    onSendFrame(frame);
    onScheduleArqTick();
  }

  void onRemoteAck({
    required int ackSeq,
    required int sackMask,
    required int recvWindowBytes,
    required int nowMs,
    required int currentRtoMs,
  }) {
    if (_disposed) return;
    _remoteRecvWindowBytes = recvWindowBytes;

    final ackedSeqs = <int>[];
    for (final seq in _unackedFrames.keys) {
      if (seq < ackSeq) {
        ackedSeqs.add(seq);
      }
    }
    for (var bit = 0; bit < 32; bit += 1) {
      if ((sackMask & (1 << bit)) != 0) {
        final sackedSeq = ackSeq + 1 + bit;
        if (_unackedFrames.containsKey(sackedSeq)) {
          ackedSeqs.add(sackedSeq);
        }
      }
    }

    for (final seq in ackedSeqs) {
      final entry = _unackedFrames.remove(seq);
      if (entry != null) {
        _unackedBytes = max(0, _unackedBytes - entry.dataBytes);
        if (entry.retryCount == 0 && !entry.fastRetransmitted) {
          onRecordRttSample(max(1, nowMs - entry.sentAtMs));
        }
      }
    }

    // 快速重传：SACK 位图中存在 >= 2 个更高序号已确认时，立即重发 ackSeq 对应帧。
    final sackCount = _popCount32(sackMask);
    final missingEntry = _unackedFrames[ackSeq];
    if (sackCount >= 2 &&
        missingEntry != null &&
        !missingEntry.fastRetransmitted) {
      missingEntry.fastRetransmitted = true;
      missingEntry.nextRetryAtMs = nowMs + currentRtoMs;
      onSendFrame(missingEntry.frame);
    }

    _pumpOutgoing(nowMs: nowMs, rtoMs: currentRtoMs);
  }

  void onRemoteOpen(int remoteStreamId) {
    if (_disposed || remoteStreamId != streamId) return;
    _sendAckNow();
  }

  void onRemoteData(int streamSeq, Uint8List data) {
    if (_disposed) return;
    if (streamSeq < _expectedRecvSeq || _oooBuffer.containsKey(streamSeq)) {
      _sendAckNow();
      return;
    }

    if (streamSeq == _expectedRecvSeq) {
      _deliverData(data);
      _expectedRecvSeq += 1;
      _drainOutOfOrder();

      if (_remoteFinDelivered) {
        _sendAckNow();
      } else {
        _unackedRecvDataCount += 1;
        if (_unackedRecvDataCount >= 2) {
          _sendAckNow();
        } else {
          _scheduleDelayedAck();
        }
      }
    } else {
      if (_oooBuffer.length < kP2pTunnelMaxOutOfOrderFrames) {
        final frame = P2pStreamDataFrame(
          streamId: streamId,
          streamSeq: streamSeq,
          data: data,
        );
        _oooBuffer[streamSeq] = frame;
        _oooBufferedBytes += data.length;
      }
      _sendAckNow();
    }
    _checkCompleted();
  }

  void onRemoteFin(int streamSeq) {
    if (_disposed) return;
    if (streamSeq < _expectedRecvSeq) {
      _sendAckNow();
      return;
    }
    if (streamSeq == _expectedRecvSeq) {
      _deliverFin();
      _expectedRecvSeq += 1;
      _drainOutOfOrder();
    } else if (_oooBuffer.length < kP2pTunnelMaxOutOfOrderFrames &&
        !_oooBuffer.containsKey(streamSeq)) {
      _oooBuffer[streamSeq] = P2pStreamFinFrame(
        streamId: streamId,
        streamSeq: streamSeq,
      );
    }
    _sendAckNow();
    _checkCompleted();
  }

  void _drainOutOfOrder() {
    while (true) {
      final next = _oooBuffer.remove(_expectedRecvSeq);
      if (next == null) break;
      switch (next) {
        case P2pStreamDataFrame(:final data):
          _oooBufferedBytes = max(0, _oooBufferedBytes - data.length);
          _deliverData(data);
          _expectedRecvSeq += 1;
        case P2pStreamFinFrame():
          _deliverFin();
          _expectedRecvSeq += 1;
        default:
          _expectedRecvSeq += 1;
      }
    }
  }

  void _deliverData(Uint8List data) {
    try {
      tcpSocket.add(data);
    } catch (_) {
      disposeOnRst();
      onStreamFinished(streamId);
    }
  }

  void _deliverFin() {
    if (_remoteFinDelivered) return;
    _remoteFinDelivered = true;
    try {
      unawaited(tcpSocket.close().catchError((_) {}));
    } catch (_) {}
  }

  void _scheduleDelayedAck() {
    _delayedAckTimer ??= Timer(delayedAckInterval, () {
      _delayedAckTimer = null;
      if (!_disposed) {
        _sendAckNow();
      }
    });
  }

  void _sendAckNow() {
    _delayedAckTimer?.cancel();
    _delayedAckTimer = null;
    _unackedRecvDataCount = 0;

    var sackMask = 0;
    for (var i = 0; i < 32; i += 1) {
      if (_oooBuffer.containsKey(_expectedRecvSeq + 1 + i)) {
        sackMask |= 1 << i;
      }
    }
    final recvWindow = max(
      0,
      kP2pTunnelDefaultRecvWindowBytes - _oooBufferedBytes,
    );
    onSendFrame(
      P2pStreamAckFrame(
        streamId: streamId,
        ackSeq: _expectedRecvSeq,
        sackMask: sackMask,
        recvWindowBytes: recvWindow,
      ),
    );
  }

  ({bool hasPending, bool timedOut}) pollRetransmits({
    required int nowMs,
    required int baseRtoMs,
    required int maxRetransmissions,
  }) {
    if (_disposed || _unackedFrames.isEmpty) {
      return (hasPending: false, timedOut: false);
    }
    for (final entry in _unackedFrames.values) {
      if (nowMs < entry.nextRetryAtMs) continue;
      if (entry.retryCount >= maxRetransmissions) {
        return (hasPending: false, timedOut: true);
      }
      entry.retryCount += 1;
      entry.fastRetransmitted = false;
      final backoff = min(2000, baseRtoMs << min(entry.retryCount, 6));
      entry.nextRetryAtMs = nowMs + backoff.clamp(80, 2000);
      onSendFrame(entry.frame);
    }
    return (hasPending: _unackedFrames.isNotEmpty, timedOut: false);
  }

  void _checkCompleted() {
    if (_disposed) return;
    if (_localFinEnqueued && _remoteFinDelivered && _unackedFrames.isEmpty) {
      _disposed = true;
      _delayedAckTimer?.cancel();
      _delayedAckTimer = null;
      unawaited(_tcpSub?.cancel());
      _tcpSub = null;
      onStreamFinished(streamId);
      // 先异步 flush + close 让本端读取完快响应尾部字节，1500ms 超时后再兜底 destroy 防 RST 截断。
      onGracefulSocketClose(tcpSocket);
    }
  }

  void disposeOnRst() {
    if (_disposed) return;
    _disposed = true;
    _delayedAckTimer?.cancel();
    _delayedAckTimer = null;
    unawaited(_tcpSub?.cancel());
    _tcpSub = null;
    _pendingSendChunks.clear();
    _unackedFrames.clear();
    _oooBuffer.clear();
    tcpSocket.destroy();
  }
}

int _popCount32(int value) {
  var v = value & 0xFFFFFFFF;
  var count = 0;
  while (v != 0) {
    v &= v - 1;
    count += 1;
  }
  return count;
}
