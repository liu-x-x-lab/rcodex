part of 'token_usage_share_poster_view.dart';

/// `https://rcodex.org` Version 2 ECC-M 25×25 静态 QR 矩阵（零依赖，3× 导出 198×198 px 锐利可扫）。
const List<String> kRcodexWebsiteQrMatrix = <String>[
  '1111111000011000101111111',
  '1000001000111111001000001',
  '1011101011110010001011101',
  '1011101011011001101011101',
  '1011101010101100101011101',
  '1000001010111111101000001',
  '1111111010101010101111111',
  '0000000010011100100000000',
  '1011111001100010001111100',
  '0110110011010000100100010',
  '1010101011010001001011011',
  '1011010010101010110000001',
  '0001011001010000011110111',
  '1101010110001110000101010',
  '1001001000100111010111011',
  '1011110110001101010110001',
  '1000001010101010111110100',
  '0000000010100000100011000',
  '1111111000111000101010111',
  '1000001011010010100011000',
  '1011101010010001111110101',
  '1011101011001110011011111',
  '1011101011000110000001101',
  '1000001001101101111111001',
  '1111111010101010001111111',
];

class _ArchitecturalDotGridPainter extends CustomPainter {
  const _ArchitecturalDotGridPainter({required this.color});

  final Color color;

  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()..color = color;
    const step = 18.0;
    for (double y = 12; y < size.height; y += step) {
      for (double x = 12; x < size.width; x += step) {
        canvas.drawCircle(Offset(x, y), 0.9, paint);
      }
    }
  }

  @override
  bool shouldRepaint(covariant _ArchitecturalDotGridPainter oldDelegate) =>
      oldDelegate.color != color;
}

class _TicketPerforationPainter extends CustomPainter {
  const _TicketPerforationPainter({
    required this.dashColor,
    required this.notchColor,
  });

  final Color dashColor;
  final Color notchColor;

  @override
  void paint(Canvas canvas, Size size) {
    const notchRadius = 6.5;
    final dashPaint = Paint()
      ..color = dashColor
      ..strokeWidth = 0.9
      ..style = PaintingStyle.stroke;

    var x = notchRadius + 4.0;
    final endX = size.width - notchRadius - 4.0;
    while (x < endX) {
      final segEnd = math.min(x + 4.5, endX);
      canvas.drawLine(Offset(x, 0.5), Offset(segEnd, 0.5), dashPaint);
      x += 8.5;
    }

    final notchPaint = Paint()..color = notchColor;
    canvas.drawCircle(const Offset(0, 0), notchRadius, notchPaint);
    canvas.drawCircle(Offset(size.width, 0), notchRadius, notchPaint);
  }

  @override
  bool shouldRepaint(covariant _TicketPerforationPainter oldDelegate) =>
      oldDelegate.dashColor != dashColor ||
      oldDelegate.notchColor != notchColor;
}

class _StaticQrMatrixPainter extends CustomPainter {
  const _StaticQrMatrixPainter({
    required this.matrix,
    required this.moduleColor,
  });

  final List<String> matrix;
  final Color moduleColor;

  @override
  void paint(Canvas canvas, Size size) {
    final rows = matrix.length;
    if (rows == 0) return;
    final moduleW = size.width / rows;
    final moduleH = size.height / rows;
    final paint = Paint()..color = moduleColor;
    for (var r = 0; r < rows; r += 1) {
      final line = matrix[r];
      for (var c = 0; c < line.length; c += 1) {
        if (line[c] == '1') {
          canvas.drawRect(
            Rect.fromLTWH(
              c * moduleW,
              r * moduleH,
              moduleW + 0.15,
              moduleH + 0.15,
            ),
            paint,
          );
        }
      }
    }
  }

  @override
  bool shouldRepaint(covariant _StaticQrMatrixPainter oldDelegate) =>
      oldDelegate.matrix != matrix || oldDelegate.moduleColor != moduleColor;
}
