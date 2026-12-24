import 'dart:typed_data';

import 'p2p_tunnel_constants.dart';

enum P2pTunnelDirection {
  clientToGateway(kP2pTunnelFlagC2G),
  gatewayToClient(kP2pTunnelFlagG2C);

  const P2pTunnelDirection(this.flag);
  final int flag;

  static P2pTunnelDirection? fromFlag(int flag) {
    return switch (flag) {
      kP2pTunnelFlagC2G => P2pTunnelDirection.clientToGateway,
      kP2pTunnelFlagG2C => P2pTunnelDirection.gatewayToClient,
      _ => null,
    };
  }
}

enum P2pTunnelFrameType {
  hello(0x01),
  helloAck(0x02),
  ping(0x03),
  pong(0x04),
  streamOpen(0x05),
  streamData(0x06),
  streamFin(0x07),
  streamRst(0x08),
  streamAck(0x09),
  goaway(0x0A);

  const P2pTunnelFrameType(this.code);
  final int code;

  static P2pTunnelFrameType? fromCode(int code) {
    return switch (code) {
      0x01 => P2pTunnelFrameType.hello,
      0x02 => P2pTunnelFrameType.helloAck,
      0x03 => P2pTunnelFrameType.ping,
      0x04 => P2pTunnelFrameType.pong,
      0x05 => P2pTunnelFrameType.streamOpen,
      0x06 => P2pTunnelFrameType.streamData,
      0x07 => P2pTunnelFrameType.streamFin,
      0x08 => P2pTunnelFrameType.streamRst,
      0x09 => P2pTunnelFrameType.streamAck,
      0x0A => P2pTunnelFrameType.goaway,
      _ => null,
    };
  }
}

enum P2pStreamRstReason {
  normal(0),
  upstreamRefused(1),
  timeout(2),
  limitExceeded(3),
  protocolError(4);

  const P2pStreamRstReason(this.code);
  final int code;

  static P2pStreamRstReason? fromCode(int code) {
    return switch (code) {
      0 => P2pStreamRstReason.normal,
      1 => P2pStreamRstReason.upstreamRefused,
      2 => P2pStreamRstReason.timeout,
      3 => P2pStreamRstReason.limitExceeded,
      4 => P2pStreamRstReason.protocolError,
      _ => null,
    };
  }
}

enum P2pGoawayReason {
  clientClose(0),
  idleTimeout(1),
  expired(2),
  serverShutdown(3);

  const P2pGoawayReason(this.code);
  final int code;

  static P2pGoawayReason? fromCode(int code) {
    return switch (code) {
      0 => P2pGoawayReason.clientClose,
      1 => P2pGoawayReason.idleTimeout,
      2 => P2pGoawayReason.expired,
      3 => P2pGoawayReason.serverShutdown,
      _ => null,
    };
  }
}

/// RUDP-Mux v1 明文帧基类。
sealed class P2pTunnelFrame {
  const P2pTunnelFrame();

  P2pTunnelFrameType get type;
}

final class P2pHelloFrame extends P2pTunnelFrame {
  const P2pHelloFrame({required this.tsMs});

  final int tsMs;

  @override
  P2pTunnelFrameType get type => P2pTunnelFrameType.hello;
}

final class P2pHelloAckFrame extends P2pTunnelFrame {
  const P2pHelloAckFrame({required this.echoTsMs});

  final int echoTsMs;

  @override
  P2pTunnelFrameType get type => P2pTunnelFrameType.helloAck;
}

final class P2pPingFrame extends P2pTunnelFrame {
  const P2pPingFrame({required this.tsMs});

  final int tsMs;

  @override
  P2pTunnelFrameType get type => P2pTunnelFrameType.ping;
}

final class P2pPongFrame extends P2pTunnelFrame {
  const P2pPongFrame({required this.echoTsMs});

  final int echoTsMs;

  @override
  P2pTunnelFrameType get type => P2pTunnelFrameType.pong;
}

final class P2pStreamOpenFrame extends P2pTunnelFrame {
  const P2pStreamOpenFrame({required this.streamId, this.streamSeq = 0});

  final int streamId;
  final int streamSeq;

  @override
  P2pTunnelFrameType get type => P2pTunnelFrameType.streamOpen;
}

final class P2pStreamDataFrame extends P2pTunnelFrame {
  const P2pStreamDataFrame({
    required this.streamId,
    required this.streamSeq,
    required this.data,
  });

  final int streamId;
  final int streamSeq;
  final Uint8List data;

  @override
  P2pTunnelFrameType get type => P2pTunnelFrameType.streamData;
}

final class P2pStreamFinFrame extends P2pTunnelFrame {
  const P2pStreamFinFrame({required this.streamId, required this.streamSeq});

  final int streamId;
  final int streamSeq;

  @override
  P2pTunnelFrameType get type => P2pTunnelFrameType.streamFin;
}

final class P2pStreamRstFrame extends P2pTunnelFrame {
  const P2pStreamRstFrame({required this.streamId, required this.reasonCode});

  final int streamId;
  final int reasonCode;

  @override
  P2pTunnelFrameType get type => P2pTunnelFrameType.streamRst;
}

final class P2pStreamAckFrame extends P2pTunnelFrame {
  const P2pStreamAckFrame({
    required this.streamId,
    required this.ackSeq,
    required this.sackMask,
    required this.recvWindowBytes,
  });

  final int streamId;
  final int ackSeq;
  final int sackMask;
  final int recvWindowBytes;

  @override
  P2pTunnelFrameType get type => P2pTunnelFrameType.streamAck;
}

final class P2pGoawayFrame extends P2pTunnelFrame {
  const P2pGoawayFrame({required this.reasonCode});

  final int reasonCode;

  @override
  P2pTunnelFrameType get type => P2pTunnelFrameType.goaway;
}

/// 编码 RUDP-Mux v1 明文帧（大端序）。
Uint8List encodeP2pTunnelFrame(P2pTunnelFrame frame) {
  switch (frame) {
    case P2pHelloFrame(:final tsMs):
      return _encodeTsFrame(P2pTunnelFrameType.hello.code, tsMs);
    case P2pHelloAckFrame(:final echoTsMs):
      return _encodeTsFrame(P2pTunnelFrameType.helloAck.code, echoTsMs);
    case P2pPingFrame(:final tsMs):
      return _encodeTsFrame(P2pTunnelFrameType.ping.code, tsMs);
    case P2pPongFrame(:final echoTsMs):
      return _encodeTsFrame(P2pTunnelFrameType.pong.code, echoTsMs);
    case P2pStreamOpenFrame(:final streamId, :final streamSeq):
      if (streamSeq != 0) {
        throw ArgumentError.value(streamSeq, 'streamSeq', 'STREAM_OPEN 必须为 0');
      }
      final out = Uint8List(9);
      out[0] = P2pTunnelFrameType.streamOpen.code;
      final view = ByteData.sublistView(out);
      view.setUint32(1, streamId, Endian.big);
      view.setUint32(5, 0, Endian.big);
      return out;
    case P2pStreamDataFrame(:final streamId, :final streamSeq, :final data):
      if (streamSeq < 1) {
        throw ArgumentError.value(
          streamSeq,
          'streamSeq',
          'STREAM_DATA 必须 >= 1',
        );
      }
      if (data.length > kP2pTunnelMaxStreamDataBytes) {
        throw ArgumentError.value(
          data.length,
          'data.length',
          'STREAM_DATA 负载不能超过 $kP2pTunnelMaxStreamDataBytes 字节',
        );
      }
      final out = Uint8List(9 + data.length);
      out[0] = P2pTunnelFrameType.streamData.code;
      final view = ByteData.sublistView(out);
      view.setUint32(1, streamId, Endian.big);
      view.setUint32(5, streamSeq, Endian.big);
      out.setRange(9, out.length, data);
      return out;
    case P2pStreamFinFrame(:final streamId, :final streamSeq):
      if (streamSeq < 1) {
        throw ArgumentError.value(streamSeq, 'streamSeq', 'STREAM_FIN 必须 >= 1');
      }
      final out = Uint8List(9);
      out[0] = P2pTunnelFrameType.streamFin.code;
      final view = ByteData.sublistView(out);
      view.setUint32(1, streamId, Endian.big);
      view.setUint32(5, streamSeq, Endian.big);
      return out;
    case P2pStreamRstFrame(:final streamId, :final reasonCode):
      final out = Uint8List(6);
      out[0] = P2pTunnelFrameType.streamRst.code;
      final view = ByteData.sublistView(out);
      view.setUint32(1, streamId, Endian.big);
      out[5] = reasonCode & 0xFF;
      return out;
    case P2pStreamAckFrame(
      :final streamId,
      :final ackSeq,
      :final sackMask,
      :final recvWindowBytes,
    ):
      final out = Uint8List(17);
      out[0] = P2pTunnelFrameType.streamAck.code;
      final view = ByteData.sublistView(out);
      view.setUint32(1, streamId, Endian.big);
      view.setUint32(5, ackSeq, Endian.big);
      view.setUint32(9, sackMask, Endian.big);
      view.setUint32(13, recvWindowBytes, Endian.big);
      return out;
    case P2pGoawayFrame(:final reasonCode):
      return Uint8List.fromList(<int>[
        P2pTunnelFrameType.goaway.code,
        reasonCode & 0xFF,
      ]);
  }
}

Uint8List _encodeTsFrame(int typeCode, int tsMs) {
  final out = Uint8List(5);
  out[0] = typeCode;
  ByteData.sublistView(out).setUint32(1, tsMs & 0xFFFFFFFF, Endian.big);
  return out;
}

/// 解码 RUDP-Mux v1 明文帧；长度或字段非法时返回 null。
P2pTunnelFrame? decodeP2pTunnelFrame(Uint8List plaintext) {
  if (plaintext.isEmpty) return null;
  final type = P2pTunnelFrameType.fromCode(plaintext[0]);
  if (type == null) return null;
  final view = ByteData.sublistView(plaintext);

  switch (type) {
    case P2pTunnelFrameType.hello:
      if (plaintext.length != 5) return null;
      return P2pHelloFrame(tsMs: view.getUint32(1, Endian.big));
    case P2pTunnelFrameType.helloAck:
      if (plaintext.length != 5) return null;
      return P2pHelloAckFrame(echoTsMs: view.getUint32(1, Endian.big));
    case P2pTunnelFrameType.ping:
      if (plaintext.length != 5) return null;
      return P2pPingFrame(tsMs: view.getUint32(1, Endian.big));
    case P2pTunnelFrameType.pong:
      if (plaintext.length != 5) return null;
      return P2pPongFrame(echoTsMs: view.getUint32(1, Endian.big));
    case P2pTunnelFrameType.streamOpen:
      if (plaintext.length != 9) return null;
      final streamId = view.getUint32(1, Endian.big);
      final streamSeq = view.getUint32(5, Endian.big);
      if (streamSeq != 0) return null;
      return P2pStreamOpenFrame(streamId: streamId, streamSeq: streamSeq);
    case P2pTunnelFrameType.streamData:
      if (plaintext.length < 9) return null;
      final dataLen = plaintext.length - 9;
      if (dataLen > kP2pTunnelMaxStreamDataBytes) return null;
      final streamId = view.getUint32(1, Endian.big);
      final streamSeq = view.getUint32(5, Endian.big);
      if (streamSeq < 1) return null;
      return P2pStreamDataFrame(
        streamId: streamId,
        streamSeq: streamSeq,
        data: Uint8List.fromList(plaintext.sublist(9)),
      );
    case P2pTunnelFrameType.streamFin:
      if (plaintext.length != 9) return null;
      final streamSeq = view.getUint32(5, Endian.big);
      if (streamSeq < 1) return null;
      return P2pStreamFinFrame(
        streamId: view.getUint32(1, Endian.big),
        streamSeq: streamSeq,
      );
    case P2pTunnelFrameType.streamRst:
      if (plaintext.length != 6) return null;
      return P2pStreamRstFrame(
        streamId: view.getUint32(1, Endian.big),
        reasonCode: plaintext[5],
      );
    case P2pTunnelFrameType.streamAck:
      if (plaintext.length != 17) return null;
      return P2pStreamAckFrame(
        streamId: view.getUint32(1, Endian.big),
        ackSeq: view.getUint32(5, Endian.big),
        sackMask: view.getUint32(9, Endian.big),
        recvWindowBytes: view.getUint32(13, Endian.big),
      );
    case P2pTunnelFrameType.goaway:
      if (plaintext.length != 2) return null;
      return P2pGoawayFrame(reasonCode: plaintext[1]);
  }
}
