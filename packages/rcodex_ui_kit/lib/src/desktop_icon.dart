import 'dart:math' as math;

import 'package:flutter/material.dart';

/// 与 Console `lucide-react` 一一对应的桌面矢量图标枚举。
enum DesktopGlyph {
  sidebar,
  search,
  sessions,
  bot,
  group,
  layers,
  server,
  plus,
  close,
  chevron,
  chevronLeft,
  chevronRight,
  chevronUp,
  chevronDown,
  refresh,
  open,
  copy,
  folder,
  terminal,
  send,
  panel,
  panelTopClose,
  // 语义扩展（Lucide 1:1 映射）
  store,
  wrench,
  puzzle,
  calendarClock,
  brainCircuit,
  slidersHorizontal,
  barChart3,
  settings,
  activity,
  sliders,
  chevronsDownUp,
  chevronsUpDown,
  listChevronsDownUp,
  listChevronsUpDown,
  chevronsLeft,
  chevronsRight,
  eyeOff,
  download,
  shieldAlert,
  folderGit2,
  brain,
  folderOpen,
  fileDiff,
  fileText,
  paperclip,
  shieldCheck,
  arrowUp,
  arrowDown,
  arrowRight,
  square,
  squareFilled,
  check,
  checkCircle2,
  alertCircle,
  loader2,
  moreHorizontal,
  trash2,
  play,
  pause,
  pencil,
  pencilLine,
  pin,
  gitBranch,
  workflow,
  messageSquareText,
  sparkles,
  coins,
  cpu,
  hardDrive,
  alertTriangle,
  globe,
  key,
  undo2,
  clock,
  user,
  logOut,
  moon,
  sun,
  monitor,
  volume2,
  languages,
  zap,
  hourglass,
  listChecks,
  bookmarkPlus,
  wrapText,
  wifiOff,
  bell,
}

final class DesktopIcon extends StatelessWidget {
  const DesktopIcon(this.glyph, {super.key, this.size = 16, this.color});

  final DesktopGlyph glyph;
  final double size;
  final Color? color;

  @override
  Widget build(BuildContext context) {
    final resolved =
        color ??
        IconTheme.of(context).color ??
        DefaultTextStyle.of(context).style.color ??
        const Color(0xFF121210);
    return CustomPaint(
      size: Size.square(size),
      painter: _DesktopIconPainter(glyph, resolved),
    );
  }
}

final class _DesktopIconPainter extends CustomPainter {
  const _DesktopIconPainter(this.glyph, this.color);

  final DesktopGlyph glyph;
  final Color color;

  @override
  void paint(Canvas canvas, Size size) {
    canvas.scale(size.width / 24);
    final pen = Paint()
      ..color = color
      ..style = PaintingStyle.stroke
      ..strokeWidth = 2.0
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round;

    void path(Path value) => canvas.drawPath(value, pen);
    void line(double x1, double y1, double x2, double y2) =>
        canvas.drawLine(Offset(x1, y1), Offset(x2, y2), pen);
    void circle(double cx, double cy, double r) =>
        canvas.drawCircle(Offset(cx, cy), r, pen);
    void dot(double cx, double cy) => canvas.drawCircle(
      Offset(cx, cy),
      0.9,
      Paint()
        ..color = color
        ..style = PaintingStyle.fill,
    );
    void rect(double l, double t, double r, double b, {double radius = 2}) =>
        canvas.drawRRect(
          RRect.fromLTRBR(l, t, r, b, Radius.circular(radius)),
          pen,
        );

    switch (glyph) {
      case DesktopGlyph.sidebar:
      case DesktopGlyph.panel:
        rect(3, 3, 21, 21);
        final divider = glyph == DesktopGlyph.sidebar ? 9.0 : 15.0;
        line(divider, 3, divider, 21);
      case DesktopGlyph.search:
        circle(11, 11, 8);
        line(21, 21, 16.65, 16.65);
      case DesktopGlyph.sessions:
        path(
          Path()
            ..moveTo(21, 15)
            ..quadraticBezierTo(21, 17, 19, 17)
            ..lineTo(7, 17)
            ..lineTo(3, 21)
            ..lineTo(3, 5)
            ..quadraticBezierTo(3, 3, 5, 3)
            ..lineTo(19, 3)
            ..quadraticBezierTo(21, 3, 21, 5)
            ..close(),
        );
      case DesktopGlyph.bot:
        line(12, 8, 12, 4);
        line(8, 4, 12, 4);
        rect(4, 8, 20, 20);
        line(2, 14, 4, 14);
        line(20, 14, 22, 14);
        line(15, 13, 15, 15);
        line(9, 13, 9, 15);
      case DesktopGlyph.group:
        circle(9, 7, 4);
        path(
          Path()
            ..moveTo(16, 21)
            ..lineTo(16, 19)
            ..quadraticBezierTo(16, 15, 12, 15)
            ..lineTo(6, 15)
            ..quadraticBezierTo(2, 15, 2, 19)
            ..lineTo(2, 21),
        );
        path(
          Path()
            ..moveTo(16, 3.13)
            ..cubicTo(19, 4.1, 19, 9.9, 16, 10.87)
            ..moveTo(22, 21)
            ..lineTo(22, 19)
            ..quadraticBezierTo(22, 16, 19, 15.13),
        );
      case DesktopGlyph.layers:
        path(
          Path()
            ..moveTo(3, 8)
            ..lineTo(12, 3)
            ..lineTo(21, 8)
            ..lineTo(12, 13)
            ..close()
            ..moveTo(3, 12)
            ..lineTo(12, 17)
            ..lineTo(21, 12)
            ..moveTo(3, 16)
            ..lineTo(12, 21)
            ..lineTo(21, 16),
        );
      case DesktopGlyph.server:
        rect(2, 2, 22, 10);
        rect(2, 14, 22, 22);
        dot(6, 6);
        dot(6, 18);
      case DesktopGlyph.plus:
        line(12, 5, 12, 19);
        line(5, 12, 19, 12);
      case DesktopGlyph.close:
        line(18, 6, 6, 18);
        line(6, 6, 18, 18);
      case DesktopGlyph.chevron:
      case DesktopGlyph.chevronDown:
        path(
          Path()
            ..moveTo(6, 9)
            ..lineTo(12, 15)
            ..lineTo(18, 9),
        );
      case DesktopGlyph.chevronUp:
        path(
          Path()
            ..moveTo(18, 15)
            ..lineTo(12, 9)
            ..lineTo(6, 15),
        );
      case DesktopGlyph.chevronLeft:
        path(
          Path()
            ..moveTo(15, 18)
            ..lineTo(9, 12)
            ..lineTo(15, 6),
        );
      case DesktopGlyph.chevronRight:
        path(
          Path()
            ..moveTo(9, 18)
            ..lineTo(15, 12)
            ..lineTo(9, 6),
        );
      case DesktopGlyph.refresh:
        path(
          Path()
            ..moveTo(21, 12)
            ..cubicTo(21, 7, 17, 3, 12, 3)
            ..cubicTo(8.5, 3, 5.5, 5, 4, 8)
            ..moveTo(3, 3)
            ..lineTo(3, 8)
            ..lineTo(8, 8)
            ..moveTo(3, 12)
            ..cubicTo(3, 17, 7, 21, 12, 21)
            ..cubicTo(15.5, 21, 18.5, 19, 20, 16)
            ..moveTo(16, 16)
            ..lineTo(21, 16)
            ..lineTo(21, 21),
        );
      case DesktopGlyph.open:
        path(
          Path()
            ..moveTo(15, 3)
            ..lineTo(21, 3)
            ..lineTo(21, 9)
            ..moveTo(10, 14)
            ..lineTo(21, 3)
            ..moveTo(18, 13)
            ..lineTo(18, 19)
            ..quadraticBezierTo(18, 21, 16, 21)
            ..lineTo(5, 21)
            ..quadraticBezierTo(3, 21, 3, 19)
            ..lineTo(3, 8)
            ..quadraticBezierTo(3, 6, 5, 6)
            ..lineTo(11, 6),
        );
      case DesktopGlyph.copy:
        rect(8, 8, 22, 22);
        path(
          Path()
            ..moveTo(4, 16)
            ..quadraticBezierTo(2, 16, 2, 14)
            ..lineTo(2, 4)
            ..quadraticBezierTo(2, 2, 4, 2)
            ..lineTo(14, 2)
            ..quadraticBezierTo(16, 2, 16, 4),
        );
      case DesktopGlyph.folder:
        path(
          Path()
            ..moveTo(20, 20)
            ..lineTo(4, 20)
            ..quadraticBezierTo(2, 20, 2, 18)
            ..lineTo(2, 5)
            ..quadraticBezierTo(2, 3, 4, 3)
            ..lineTo(7.9, 3)
            ..lineTo(10, 6)
            ..lineTo(20, 6)
            ..quadraticBezierTo(22, 6, 22, 8)
            ..lineTo(22, 18)
            ..quadraticBezierTo(22, 20, 20, 20)
            ..close(),
        );
      case DesktopGlyph.terminal:
        path(
          Path()
            ..moveTo(4, 17)
            ..lineTo(10, 11)
            ..lineTo(4, 5),
        );
        line(12, 19, 20, 19);
      case DesktopGlyph.send:
      case DesktopGlyph.arrowUp:
        line(12, 19, 12, 5);
        path(
          Path()
            ..moveTo(5, 12)
            ..lineTo(12, 5)
            ..lineTo(19, 12),
        );
      case DesktopGlyph.arrowDown:
        line(12, 5, 12, 19);
        path(
          Path()
            ..moveTo(19, 12)
            ..lineTo(12, 19)
            ..lineTo(5, 12),
        );
      case DesktopGlyph.arrowRight:
        line(5, 12, 19, 12);
        path(
          Path()
            ..moveTo(12, 5)
            ..lineTo(19, 12)
            ..lineTo(12, 19),
        );
      case DesktopGlyph.store:
        path(
          Path()
            ..moveTo(3, 9)
            ..lineTo(4.5, 4)
            ..lineTo(19.5, 4)
            ..lineTo(21, 9)
            ..moveTo(4, 9)
            ..lineTo(4, 20)
            ..lineTo(20, 20)
            ..lineTo(20, 9)
            ..moveTo(9, 20)
            ..lineTo(9, 14)
            ..lineTo(15, 14)
            ..lineTo(15, 20),
        );
      case DesktopGlyph.wrench:
        path(
          Path()
            ..moveTo(14.7, 6.3)
            ..arcToPoint(
              const Offset(14.7, 7.7),
              radius: const Radius.circular(1),
            )
            ..lineTo(16.3, 9.3)
            ..arcToPoint(
              const Offset(17.7, 9.3),
              radius: const Radius.circular(1),
            )
            ..lineTo(21.47, 5.53)
            ..arcToPoint(
              const Offset(13.53, 13.47),
              radius: const Radius.circular(6),
            )
            ..lineTo(6.62, 20.38)
            ..arcToPoint(
              const Offset(3.62, 17.38),
              radius: const Radius.circular(2.12),
            )
            ..lineTo(10.53, 10.47)
            ..arcToPoint(
              const Offset(18.47, 2.53),
              radius: const Radius.circular(6),
            )
            ..lineTo(14.7, 6.3)
            ..close(),
        );
      case DesktopGlyph.puzzle:
        path(
          Path()
            ..moveTo(19.4, 14.9)
            ..lineTo(17, 14.9)
            ..cubicTo(15.5, 14.9, 15.5, 11.9, 17, 11.9)
            ..lineTo(19.4, 11.9)
            ..lineTo(19.4, 6.5)
            ..lineTo(14, 6.5)
            ..lineTo(14, 4.1)
            ..cubicTo(14, 2.6, 11, 2.6, 11, 4.1)
            ..lineTo(11, 6.5)
            ..lineTo(5.5, 6.5)
            ..lineTo(5.5, 11.9)
            ..lineTo(7.9, 11.9)
            ..cubicTo(9.4, 11.9, 9.4, 14.9, 7.9, 14.9)
            ..lineTo(5.5, 14.9)
            ..lineTo(5.5, 20.4)
            ..lineTo(19.4, 20.4)
            ..close(),
        );
      case DesktopGlyph.calendarClock:
        // Lucide CalendarClock：右下角截断日历外框避让时钟圆
        line(8, 2, 8, 6);
        line(16, 2, 16, 6);
        line(3, 10, 21, 10);
        path(
          Path()
            ..moveTo(21, 7.5)
            ..lineTo(21, 6)
            ..quadraticBezierTo(21, 4, 19, 4)
            ..lineTo(5, 4)
            ..quadraticBezierTo(3, 4, 3, 6)
            ..lineTo(3, 20)
            ..quadraticBezierTo(3, 22, 5, 22)
            ..lineTo(11, 22),
        );
        circle(16, 16, 6);
        path(
          Path()
            ..moveTo(16, 14)
            ..lineTo(16, 16.2)
            ..lineTo(17.6, 17),
        );
      case DesktopGlyph.brainCircuit:
      case DesktopGlyph.brain:
        // Lucide Brain / BrainCircuit 脑叶轮廓与脑回曲线
        path(
          Path()
            ..moveTo(12, 18)
            ..lineTo(12, 5)
            ..moveTo(12, 5)
            ..arcToPoint(
              const Offset(6.5, 5.5),
              radius: const Radius.circular(3.0),
              clockwise: false,
            )
            ..arcToPoint(
              const Offset(3.5, 10.5),
              radius: const Radius.circular(3.5),
              clockwise: false,
            )
            ..arcToPoint(
              const Offset(4.5, 16.5),
              radius: const Radius.circular(3.6),
              clockwise: false,
            )
            ..arcToPoint(
              const Offset(10.2, 19.8),
              radius: const Radius.circular(3.5),
              clockwise: false,
            )
            ..quadraticBezierTo(11.3, 19.9, 12, 18)
            ..moveTo(12, 5)
            ..arcToPoint(
              const Offset(17.5, 5.5),
              radius: const Radius.circular(3.0),
            )
            ..arcToPoint(
              const Offset(20.5, 10.5),
              radius: const Radius.circular(3.5),
            )
            ..arcToPoint(
              const Offset(19.5, 16.5),
              radius: const Radius.circular(3.6),
            )
            ..arcToPoint(
              const Offset(13.8, 19.8),
              radius: const Radius.circular(3.5),
            )
            ..quadraticBezierTo(12.7, 19.9, 12, 18),
        );
        if (glyph == DesktopGlyph.brainCircuit) {
          line(12, 9, 9, 9);
          circle(8, 9, 1);
          line(12, 14, 15.5, 14);
          circle(16.5, 14, 1);
          line(15, 7, 15, 10);
          circle(15, 6, 1);
        } else {
          path(
            Path()
              ..moveTo(7.5, 9.5)
              ..quadraticBezierTo(9.5, 10.2, 9.5, 12.2)
              ..moveTo(16.5, 9.5)
              ..quadraticBezierTo(14.5, 10.2, 14.5, 12.2)
              ..moveTo(7, 14.8)
              ..quadraticBezierTo(9, 14.5, 10, 15.6)
              ..moveTo(17, 14.8)
              ..quadraticBezierTo(15, 14.5, 14, 15.6),
          );
        }
      case DesktopGlyph.slidersHorizontal:
      case DesktopGlyph.sliders:
        line(21, 4, 14, 4);
        line(10, 4, 3, 4);
        line(21, 12, 12, 12);
        line(8, 12, 3, 12);
        line(21, 20, 16, 20);
        line(12, 20, 3, 20);
        line(14, 2, 14, 6);
        line(8, 10, 8, 14);
        line(16, 18, 16, 22);
      case DesktopGlyph.barChart3:
        path(
          Path()
            ..moveTo(3, 3)
            ..lineTo(3, 21)
            ..lineTo(21, 21),
        );
        line(18, 17, 18, 9);
        line(13, 17, 13, 5);
        line(8, 17, 8, 14);
      case DesktopGlyph.settings:
        // Lucide Settings 6 齿精密齿轮轮廓 + 内圆
        circle(12, 12, 3);
        const outerR = 9.4;
        const innerR = 7.4;
        const toothHalf = 0.24;
        final gear = Path();
        for (var i = 0; i < 6; i++) {
          final center = -math.pi / 2 + i * (math.pi / 3);
          final nextCenter = -math.pi / 2 + (i + 1) * (math.pi / 3);
          final a1 = center - toothHalf;
          final a2 = center + toothHalf;
          final a3 = nextCenter - toothHalf;
          final p1 = Offset(
            12 + innerR * math.cos(a1),
            12 + innerR * math.sin(a1),
          );
          final p2 = Offset(
            12 + outerR * math.cos(a1 + 0.06),
            12 + outerR * math.sin(a1 + 0.06),
          );
          final p3 = Offset(
            12 + outerR * math.cos(a2 - 0.06),
            12 + outerR * math.sin(a2 - 0.06),
          );
          final p4 = Offset(
            12 + innerR * math.cos(a2),
            12 + innerR * math.sin(a2),
          );
          final p5 = Offset(
            12 + innerR * math.cos(a3),
            12 + innerR * math.sin(a3),
          );
          if (i == 0) {
            gear.moveTo(p1.dx, p1.dy);
          }
          gear.lineTo(p2.dx, p2.dy);
          gear.lineTo(p3.dx, p3.dy);
          gear.lineTo(p4.dx, p4.dy);
          gear.arcToPoint(p5, radius: const Radius.circular(innerR));
        }
        gear.close();
        path(gear);
      case DesktopGlyph.activity:
        path(
          Path()
            ..moveTo(22, 12)
            ..lineTo(18, 12)
            ..lineTo(15, 21)
            ..lineTo(9, 3)
            ..lineTo(6, 12)
            ..lineTo(2, 12),
        );
      case DesktopGlyph.chevronsDownUp:
        path(
          Path()
            ..moveTo(7, 20)
            ..lineTo(12, 15)
            ..lineTo(17, 20)
            ..moveTo(7, 4)
            ..lineTo(12, 9)
            ..lineTo(17, 4),
        );
      case DesktopGlyph.chevronsUpDown:
        path(
          Path()
            ..moveTo(7, 15)
            ..lineTo(12, 20)
            ..lineTo(17, 15)
            ..moveTo(7, 9)
            ..lineTo(12, 4)
            ..lineTo(17, 9),
        );
      case DesktopGlyph.listChevronsDownUp:
        line(3, 5, 11, 5);
        line(3, 12, 9, 12);
        line(3, 19, 11, 19);
        path(
          Path()
            ..moveTo(15, 5)
            ..lineTo(18, 8)
            ..lineTo(21, 5)
            ..moveTo(15, 19)
            ..lineTo(18, 16)
            ..lineTo(21, 19),
        );
      case DesktopGlyph.listChevronsUpDown:
        line(3, 5, 11, 5);
        line(3, 12, 9, 12);
        line(3, 19, 11, 19);
        path(
          Path()
            ..moveTo(15, 8)
            ..lineTo(18, 5)
            ..lineTo(21, 8)
            ..moveTo(15, 16)
            ..lineTo(18, 19)
            ..lineTo(21, 16),
        );
      case DesktopGlyph.chevronsLeft:
        path(
          Path()
            ..moveTo(11, 17)
            ..lineTo(6, 12)
            ..lineTo(11, 7)
            ..moveTo(18, 17)
            ..lineTo(13, 12)
            ..lineTo(18, 7),
        );
      case DesktopGlyph.chevronsRight:
        path(
          Path()
            ..moveTo(6, 17)
            ..lineTo(11, 12)
            ..lineTo(6, 7)
            ..moveTo(13, 17)
            ..lineTo(18, 12)
            ..lineTo(13, 7),
        );
      case DesktopGlyph.panelTopClose:
        rect(3, 3, 21, 21);
        line(3, 9, 21, 9);
        path(
          Path()
            ..moveTo(9, 16)
            ..lineTo(12, 13)
            ..lineTo(15, 16),
        );
      case DesktopGlyph.eyeOff:
        path(
          Path()
            ..moveTo(2, 12)
            ..cubicTo(5, 6, 19, 6, 22, 12)
            ..cubicTo(19, 18, 5, 18, 2, 12),
        );
        line(2, 2, 22, 22);
      case DesktopGlyph.download:
        line(12, 3, 12, 15);
        path(
          Path()
            ..moveTo(7, 10)
            ..lineTo(12, 15)
            ..lineTo(17, 10)
            ..moveTo(21, 15)
            ..lineTo(21, 19)
            ..quadraticBezierTo(21, 21, 19, 21)
            ..lineTo(5, 21)
            ..quadraticBezierTo(3, 21, 3, 19)
            ..lineTo(3, 15),
        );
      case DesktopGlyph.shieldAlert:
      case DesktopGlyph.shieldCheck:
        path(
          Path()
            ..moveTo(12, 22)
            ..cubicTo(12, 22, 20, 18, 20, 12)
            ..lineTo(20, 5)
            ..lineTo(12, 2)
            ..lineTo(4, 5)
            ..lineTo(4, 12)
            ..cubicTo(4, 18, 12, 22, 12, 22)
            ..close(),
        );
        if (glyph == DesktopGlyph.shieldAlert) {
          line(12, 8, 12, 12);
          dot(12, 16);
        } else {
          path(
            Path()
              ..moveTo(9, 12)
              ..lineTo(11, 14)
              ..lineTo(15, 10),
          );
        }
      case DesktopGlyph.folderGit2:
        // Lucide FolderGit2：文件夹外框 + 右下角 Git 2 节点分支
        path(
          Path()
            ..moveTo(9, 20)
            ..lineTo(4, 20)
            ..quadraticBezierTo(2, 20, 2, 18)
            ..lineTo(2, 5)
            ..quadraticBezierTo(2, 3, 4, 3)
            ..lineTo(7.9, 3)
            ..lineTo(10, 6)
            ..lineTo(20, 6)
            ..quadraticBezierTo(22, 6, 22, 8)
            ..lineTo(22, 13),
        );
        circle(15, 19, 2);
        circle(20, 14, 2);
        line(15, 12, 15, 17);
        path(
          Path()
            ..moveTo(15, 15)
            ..quadraticBezierTo(15, 14, 18, 14),
        );
      case DesktopGlyph.folderOpen:
        path(
          Path()
            ..moveTo(4, 20)
            ..lineTo(20, 20)
            ..lineTo(22, 10)
            ..lineTo(7, 10)
            ..lineTo(4, 20)
            ..moveTo(2, 18)
            ..lineTo(2, 5)
            ..lineTo(9, 5)
            ..lineTo(11, 7)
            ..lineTo(20, 7),
        );
      case DesktopGlyph.fileText:
        path(
          Path()
            ..moveTo(15, 2)
            ..lineTo(6, 2)
            ..quadraticBezierTo(4, 2, 4, 4)
            ..lineTo(4, 20)
            ..quadraticBezierTo(4, 22, 6, 22)
            ..lineTo(18, 22)
            ..quadraticBezierTo(20, 22, 20, 20)
            ..lineTo(20, 7)
            ..close()
            ..moveTo(14, 2)
            ..lineTo(14, 8)
            ..lineTo(20, 8),
        );
        line(10, 9, 8, 9);
        line(16, 13, 8, 13);
        line(16, 17, 8, 17);
      case DesktopGlyph.fileDiff:
        path(
          Path()
            ..moveTo(14, 2)
            ..lineTo(6, 2)
            ..lineTo(4, 4)
            ..lineTo(4, 20)
            ..lineTo(6, 22)
            ..lineTo(18, 22)
            ..lineTo(20, 20)
            ..lineTo(20, 8)
            ..close(),
        );
        line(12, 9, 12, 15);
        line(9, 12, 15, 12);
        line(9, 18, 15, 18);
      case DesktopGlyph.paperclip:
        path(
          Path()
            ..moveTo(16, 6)
            ..relativeLineTo(-8.414, 8.586)
            ..relativeArcToPoint(
              const Offset(2.829, 2.829),
              radius: const Radius.circular(2),
              clockwise: false,
            )
            ..relativeLineTo(8.414, -8.586)
            ..relativeArcToPoint(
              const Offset(-5.657, -5.657),
              radius: const Radius.circular(4),
              largeArc: true,
              clockwise: false,
            )
            ..relativeLineTo(-8.379, 8.551)
            ..relativeArcToPoint(
              const Offset(8.485, 8.485),
              radius: const Radius.circular(6),
              largeArc: true,
              clockwise: false,
            )
            ..relativeLineTo(8.379, -8.551),
        );
      case DesktopGlyph.square:
        rect(3, 3, 21, 21);
      case DesktopGlyph.squareFilled:
        pen.style = PaintingStyle.fill;
        rect(3, 3, 21, 21, radius: 2);
      case DesktopGlyph.check:
        path(
          Path()
            ..moveTo(20, 6)
            ..lineTo(9, 17)
            ..lineTo(4, 12),
        );
      case DesktopGlyph.checkCircle2:
        circle(12, 12, 10);
        path(
          Path()
            ..moveTo(9, 12)
            ..lineTo(11, 14)
            ..lineTo(15, 10),
        );
      case DesktopGlyph.alertCircle:
        circle(12, 12, 10);
        line(12, 8, 12, 12);
        dot(12, 16);
      case DesktopGlyph.loader2:
        path(
          Path()
            ..moveTo(21, 12)
            ..arcToPoint(
              const Offset(12, 3),
              radius: const Radius.circular(9),
              largeArc: true,
            ),
        );
      case DesktopGlyph.moreHorizontal:
        dot(5, 12);
        dot(12, 12);
        dot(19, 12);
      case DesktopGlyph.trash2:
        line(3, 6, 21, 6);
        path(
          Path()
            ..moveTo(19, 6)
            ..lineTo(19, 20)
            ..quadraticBezierTo(19, 22, 17, 22)
            ..lineTo(7, 22)
            ..quadraticBezierTo(5, 22, 5, 20)
            ..lineTo(5, 6)
            ..moveTo(8, 6)
            ..lineTo(8, 4)
            ..quadraticBezierTo(8, 2, 10, 2)
            ..lineTo(14, 2)
            ..quadraticBezierTo(16, 2, 16, 4)
            ..lineTo(16, 6),
        );
        line(10, 11, 10, 17);
        line(14, 11, 14, 17);
      case DesktopGlyph.play:
        path(
          Path()
            ..moveTo(6, 3)
            ..lineTo(20, 12)
            ..lineTo(6, 21)
            ..close(),
        );
      case DesktopGlyph.pause:
        rect(6, 4, 10, 20, radius: 1);
        rect(14, 4, 18, 20, radius: 1);
      case DesktopGlyph.pencil:
        path(
          Path()
            ..moveTo(17, 3)
            ..lineTo(21, 7)
            ..lineTo(7, 21)
            ..lineTo(3, 21)
            ..lineTo(3, 17)
            ..close(),
        );
      case DesktopGlyph.pencilLine:
        line(12, 20, 21, 20);
        path(
          Path()
            ..moveTo(16.5, 3.5)
            ..arcToPoint(
              const Offset(20.5, 7.5),
              radius: const Radius.circular(2.8),
            )
            ..lineTo(7, 21)
            ..lineTo(3, 21)
            ..lineTo(3, 17)
            ..close(),
        );
      case DesktopGlyph.pin:
        line(12, 17, 12, 22);
        path(
          Path()
            ..moveTo(5, 17)
            ..lineTo(19, 17)
            ..lineTo(17, 11)
            ..lineTo(17, 5)
            ..lineTo(18, 3)
            ..lineTo(6, 3)
            ..lineTo(7, 5)
            ..lineTo(7, 11)
            ..close(),
        );
      case DesktopGlyph.gitBranch:
        line(6, 3, 6, 15);
        circle(18, 6, 3);
        circle(6, 18, 3);
        // 终点停在下方圆外缘上方 (9, 18)，避免穿入圆心
        path(
          Path()
            ..moveTo(18, 9)
            ..cubicTo(18, 14, 14, 18, 9, 18),
        );
      case DesktopGlyph.workflow:
        rect(3, 3, 11, 11);
        rect(13, 13, 21, 21);
        path(
          Path()
            ..moveTo(7, 11)
            ..lineTo(7, 15)
            ..quadraticBezierTo(7, 17, 9, 17)
            ..lineTo(13, 17),
        );
      case DesktopGlyph.messageSquareText:
        path(
          Path()
            ..moveTo(21, 15)
            ..quadraticBezierTo(21, 17, 19, 17)
            ..lineTo(7, 17)
            ..lineTo(3, 21)
            ..lineTo(3, 5)
            ..quadraticBezierTo(3, 3, 5, 3)
            ..lineTo(19, 3)
            ..quadraticBezierTo(21, 3, 21, 5)
            ..close(),
        );
        line(7, 8, 17, 8);
        line(7, 12, 13, 12);
      case DesktopGlyph.sparkles:
        // Lucide Sparkles：主四角星 + 右上十字小星 + 左下小星
        path(
          Path()
            ..moveTo(9.5, 4)
            ..cubicTo(10.3, 8.4, 11.6, 9.7, 16, 10.5)
            ..cubicTo(11.6, 11.3, 10.3, 12.6, 9.5, 17)
            ..cubicTo(8.7, 12.6, 7.4, 11.3, 3, 10.5)
            ..cubicTo(7.4, 9.7, 8.7, 8.4, 9.5, 4)
            ..close(),
        );
        line(20, 3, 20, 7);
        line(18, 5, 22, 5);
        circle(18.5, 18.5, 1.5);
      case DesktopGlyph.coins:
        circle(8, 8, 6);
        path(
          Path()
            ..moveTo(18.09, 10.37)
            ..cubicTo(22.5, 12, 22, 19, 16, 20.5)
            ..cubicTo(12.5, 21.3, 9.5, 18.5, 10.37, 15.09),
        );
      case DesktopGlyph.cpu:
        rect(4, 4, 20, 20);
        rect(9, 9, 15, 15, radius: 1);
        line(9, 2, 9, 4);
        line(15, 2, 15, 4);
        line(9, 20, 9, 22);
        line(15, 20, 15, 22);
        line(2, 9, 4, 9);
        line(2, 15, 4, 15);
        line(20, 9, 22, 9);
        line(20, 15, 22, 15);
      case DesktopGlyph.hardDrive:
        line(22, 12, 2, 12);
        path(
          Path()
            ..moveTo(5.45, 5.11)
            ..lineTo(2, 12)
            ..lineTo(2, 18)
            ..quadraticBezierTo(2, 20, 4, 20)
            ..lineTo(20, 20)
            ..quadraticBezierTo(22, 20, 22, 18)
            ..lineTo(22, 12)
            ..lineTo(18.55, 5.11)
            ..close(),
        );
        dot(6, 16);
        dot(10, 16);
      case DesktopGlyph.alertTriangle:
        path(
          Path()
            ..moveTo(10.29, 3.86)
            ..lineTo(1.82, 18)
            ..quadraticBezierTo(1, 19.5, 2.5, 20)
            ..lineTo(21.5, 20)
            ..quadraticBezierTo(23, 19.5, 22.18, 18)
            ..lineTo(13.71, 3.86)
            ..quadraticBezierTo(12.5, 2.2, 10.29, 3.86)
            ..close(),
        );
        line(12, 9, 12, 13);
        dot(12, 17);
      case DesktopGlyph.globe:
        circle(12, 12, 10);
        line(2, 12, 22, 12);
        path(
          Path()
            ..moveTo(12, 2)
            ..cubicTo(16, 6, 16, 18, 12, 22)
            ..cubicTo(8, 18, 8, 6, 12, 2),
        );
      case DesktopGlyph.key:
        // 双齿钥匙轮廓 + 锁芯孔，避免单斜杠类似 ♂ 符号
        circle(7.5, 15.5, 4.8);
        circle(7.5, 15.5, 1.4);
        path(
          Path()
            ..moveTo(21, 2)
            ..lineTo(10.9, 12.1)
            ..moveTo(17.5, 5.5)
            ..lineTo(20.5, 8.5)
            ..moveTo(14.5, 8.5)
            ..lineTo(17, 11),
        );
      case DesktopGlyph.undo2:
        path(
          Path()
            ..moveTo(9, 14)
            ..lineTo(4, 9)
            ..lineTo(9, 4)
            ..moveTo(4, 9)
            ..lineTo(14.5, 9)
            ..cubicTo(20, 9, 20, 20, 14.5, 20)
            ..lineTo(11, 20),
        );
      case DesktopGlyph.clock:
        circle(12, 12, 10);
        path(
          Path()
            ..moveTo(12, 6)
            ..lineTo(12, 12)
            ..lineTo(16, 14),
        );
      case DesktopGlyph.user:
        circle(12, 7, 4);
        path(
          Path()
            ..moveTo(20, 21)
            ..lineTo(20, 19)
            ..quadraticBezierTo(20, 15, 16, 15)
            ..lineTo(8, 15)
            ..quadraticBezierTo(4, 15, 4, 19)
            ..lineTo(4, 21),
        );
      case DesktopGlyph.logOut:
        path(
          Path()
            ..moveTo(9, 21)
            ..lineTo(5, 21)
            ..quadraticBezierTo(3, 21, 3, 19)
            ..lineTo(3, 5)
            ..quadraticBezierTo(3, 3, 5, 3)
            ..lineTo(9, 3)
            ..moveTo(16, 17)
            ..lineTo(21, 12)
            ..lineTo(16, 7),
        );
        line(21, 12, 9, 12);
      case DesktopGlyph.moon:
        // Lucide Moon：标准对称弯月轮廓
        path(
          Path()
            ..moveTo(12, 3)
            ..arcToPoint(
              const Offset(21, 12),
              radius: const Radius.circular(6),
              clockwise: false,
            )
            ..arcToPoint(
              const Offset(12, 3),
              radius: const Radius.circular(9),
              largeArc: true,
            )
            ..close(),
        );
      case DesktopGlyph.sun:
        circle(12, 12, 4);
        line(12, 2, 12, 4);
        line(12, 20, 12, 22);
        line(4.93, 4.93, 6.34, 6.34);
        line(17.66, 17.66, 19.07, 19.07);
        line(2, 12, 4, 12);
        line(20, 12, 22, 12);
        line(6.34, 17.66, 4.93, 19.07);
        line(19.07, 4.93, 17.66, 6.34);
      case DesktopGlyph.monitor:
        rect(2, 3, 22, 17);
        line(8, 21, 16, 21);
        line(12, 17, 12, 21);
      case DesktopGlyph.volume2:
        path(
          Path()
            ..moveTo(11, 5)
            ..lineTo(6, 9)
            ..lineTo(2, 9)
            ..lineTo(2, 15)
            ..lineTo(6, 15)
            ..lineTo(11, 19)
            ..close()
            ..moveTo(15.54, 8.46)
            ..cubicTo(17.5, 10.4, 17.5, 13.6, 15.54, 15.54)
            ..moveTo(19.07, 4.93)
            ..cubicTo(23, 8.8, 23, 15.2, 19.07, 19.07),
        );
      case DesktopGlyph.languages:
        line(5, 8, 11, 14);
        line(4, 14, 10, 8);
        line(2, 5, 14, 5);
        line(7, 2, 7, 5);
        path(
          Path()
            ..moveTo(22, 22)
            ..lineTo(17, 12)
            ..lineTo(12, 22)
            ..moveTo(14, 18)
            ..lineTo(20, 18),
        );
      case DesktopGlyph.zap:
        path(
          Path()
            ..moveTo(13, 2)
            ..lineTo(3, 14)
            ..lineTo(12, 14)
            ..lineTo(11, 22)
            ..lineTo(21, 10)
            ..lineTo(12, 10)
            ..close(),
        );
      case DesktopGlyph.hourglass:
        line(5, 2, 19, 2);
        line(5, 22, 19, 22);
        path(
          Path()
            ..moveTo(17, 22)
            ..lineTo(17, 17.8)
            ..quadraticBezierTo(17, 16.5, 15.8, 15.5)
            ..lineTo(12, 12)
            ..lineTo(8.2, 15.5)
            ..quadraticBezierTo(7, 16.5, 7, 17.8)
            ..lineTo(7, 22)
            ..moveTo(7, 2)
            ..lineTo(7, 6.2)
            ..quadraticBezierTo(7, 7.5, 8.2, 8.5)
            ..lineTo(12, 12)
            ..lineTo(15.8, 8.5)
            ..quadraticBezierTo(17, 7.5, 17, 6.2)
            ..lineTo(17, 2),
        );
      case DesktopGlyph.listChecks:
        path(
          Path()
            ..moveTo(3, 17)
            ..lineTo(5, 19)
            ..lineTo(9, 15)
            ..moveTo(3, 7)
            ..lineTo(5, 9)
            ..lineTo(9, 5),
        );
        line(13, 6, 21, 6);
        line(13, 12, 21, 12);
        line(13, 18, 21, 18);
      case DesktopGlyph.bookmarkPlus:
        path(
          Path()
            ..moveTo(19, 21)
            ..lineTo(12, 17)
            ..lineTo(5, 21)
            ..lineTo(5, 5)
            ..quadraticBezierTo(5, 3, 7, 3)
            ..lineTo(17, 3)
            ..quadraticBezierTo(19, 3, 19, 5)
            ..close(),
        );
        line(12, 7, 12, 13);
        line(9, 10, 15, 10);
      case DesktopGlyph.wrapText:
        line(3, 6, 21, 6);
        path(
          Path()
            ..moveTo(3, 12)
            ..lineTo(18, 12)
            ..arcToPoint(const Offset(18, 18), radius: const Radius.circular(3))
            ..lineTo(13, 18)
            ..moveTo(16, 15)
            ..lineTo(13, 18)
            ..lineTo(16, 21),
        );
        line(3, 18, 9, 18);
      case DesktopGlyph.wifiOff:
        line(2, 2, 22, 22);
        dot(12, 20);
        path(
          Path()
            ..moveTo(8.5, 16.429)
            ..arcToPoint(
              const Offset(15.5, 16.429),
              radius: const Radius.circular(5),
            )
            ..moveTo(5, 12.859)
            ..arcToPoint(
              const Offset(10.17, 10.15),
              radius: const Radius.circular(10),
            )
            ..moveTo(2, 8.82)
            ..arcToPoint(
              const Offset(6.5, 5.8),
              radius: const Radius.circular(15),
            )
            ..moveTo(13.5, 5.15)
            ..arcToPoint(
              const Offset(22, 8.69),
              radius: const Radius.circular(15),
            ),
        );
      case DesktopGlyph.bell:
        path(
          Path()
            ..moveTo(10.268, 21)
            ..arcToPoint(
              const Offset(13.732, 21),
              radius: const Radius.circular(2),
            )
            ..moveTo(3.262, 15.326)
            ..arcToPoint(const Offset(4, 17), radius: const Radius.circular(1))
            ..lineTo(20, 17)
            ..arcToPoint(
              const Offset(20.74, 15.327),
              radius: const Radius.circular(1),
            )
            ..cubicTo(19.41, 13.956, 18, 12.499, 18, 8)
            ..arcToPoint(
              const Offset(6, 8),
              radius: const Radius.circular(6),
              clockwise: false,
            )
            ..cubicTo(6, 12.499, 4.589, 13.956, 3.262, 15.326),
        );
    }
  }

  @override
  bool shouldRepaint(_DesktopIconPainter oldDelegate) =>
      glyph != oldDelegate.glyph || color != oldDelegate.color;
}
