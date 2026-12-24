part of 'latex_math_view.dart';

extension on _LatexNodeWidget {
  Widget _buildAccent(String accent, LatexNode body) {
    if (accent == '_') {
      return Container(
        decoration: BoxDecoration(
          border: Border(bottom: BorderSide(color: color, width: 1.1)),
        ),
        padding: const EdgeInsets.only(bottom: 1),
        child: _LatexNodeWidget(
          node: body,
          color: color,
          fontSize: fontSize,
          inline: inline,
        ),
      );
    }
    if (accent == '¯') {
      return Container(
        decoration: BoxDecoration(
          border: Border(top: BorderSide(color: color, width: 1.1)),
        ),
        padding: const EdgeInsets.only(top: 1),
        child: _LatexNodeWidget(
          node: body,
          color: color,
          fontSize: fontSize,
          inline: inline,
        ),
      );
    }
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Transform.translate(
          offset: Offset(0, fontSize * 0.22),
          child: Text(
            accent,
            style: TextStyle(
              color: color,
              fontSize: fontSize * 0.68,
              height: 0.7,
            ),
          ),
        ),
        _LatexNodeWidget(
          node: body,
          color: color,
          fontSize: fontSize,
          inline: inline,
        ),
      ],
    );
  }

  Widget _buildMatrix(
    List<List<LatexNode>> rows,
    String leftDelimiter,
    String rightDelimiter,
    bool leftAligned,
  ) {
    if (rows.isEmpty) return const SizedBox.shrink();
    final cols = rows.fold<int>(0, (m, r) => math.max(m, r.length));
    final table = Table(
      defaultColumnWidth: const IntrinsicColumnWidth(),
      defaultVerticalAlignment: TableCellVerticalAlignment.middle,
      children: [
        for (final row in rows)
          TableRow(
            children: [
              for (var c = 0; c < cols; c++)
                Padding(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 6,
                    vertical: 3,
                  ),
                  child: Align(
                    alignment: leftAligned
                        ? Alignment.centerLeft
                        : Alignment.center,
                    child: c < row.length
                        ? _LatexNodeWidget(
                            node: row[c],
                            color: color,
                            fontSize: fontSize * 0.92,
                            inline: true,
                          )
                        : const SizedBox.shrink(),
                  ),
                ),
            ],
          ),
      ],
    );

    if (leftDelimiter.isEmpty && rightDelimiter.isEmpty) {
      return table;
    }
    return IntrinsicHeight(
      child: Row(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (leftDelimiter.isNotEmpty)
            _ScaledBracket(
              symbol: leftDelimiter,
              color: color,
              fontSize: fontSize,
            ),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 2),
            child: table,
          ),
          if (rightDelimiter.isNotEmpty)
            _ScaledBracket(
              symbol: rightDelimiter,
              color: color,
              fontSize: fontSize,
            ),
        ],
      ),
    );
  }
}

class _ScaledBracket extends StatelessWidget {
  const _ScaledBracket({
    required this.symbol,
    required this.color,
    required this.fontSize,
  });

  final String symbol;
  final Color color;
  final double fontSize;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: FittedBox(
        fit: BoxFit.scaleDown,
        child: Text(
          symbol,
          style: TextStyle(
            color: color,
            fontSize: fontSize * 1.25,
            fontWeight: FontWeight.w300,
          ),
        ),
      ),
    );
  }
}

class _RadicalPainter extends CustomPainter {
  const _RadicalPainter({required this.color});
  final Color color;

  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()
      ..color = color
      ..strokeWidth = 1.25
      ..style = PaintingStyle.stroke
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round;

    final path = Path()
      ..moveTo(1, size.height * 0.58)
      ..lineTo(4, size.height * 0.52)
      ..lineTo(7, size.height * 0.92)
      ..lineTo(11, 1.5)
      ..lineTo(size.width, 1.5);
    canvas.drawPath(path, paint);
  }

  @override
  bool shouldRepaint(covariant _RadicalPainter oldDelegate) =>
      oldDelegate.color != color;
}
