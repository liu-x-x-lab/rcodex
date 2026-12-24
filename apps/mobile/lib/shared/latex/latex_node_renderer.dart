part of 'latex_math_view.dart';

class _LatexNodeWidget extends StatelessWidget {
  const _LatexNodeWidget({
    required this.node,
    required this.color,
    required this.fontSize,
    required this.inline,
  });

  final LatexNode node;
  final Color color;
  final double fontSize;
  final bool inline;

  @override
  Widget build(BuildContext context) {
    return switch (node) {
      LatexSpaceNode(:final width) => SizedBox(width: width),
      LatexTextNode(:final text, :final italic, :final bold, :final mono) =>
        Text(
          text,
          style: TextStyle(
            color: color,
            fontSize: fontSize,
            height: 1.2,
            fontStyle: italic ? FontStyle.italic : FontStyle.normal,
            fontWeight: bold ? FontWeight.w700 : FontWeight.w400,
            fontFamily: mono ? 'JetBrainsMono' : null,
            fontFamilyFallback: mono ? const ['monospace'] : null,
          ),
        ),
      LatexOperatorNode(:final symbol, :final isLarge) => Padding(
        padding: EdgeInsets.symmetric(horizontal: isLarge ? 2.0 : 1.5),
        child: Text(
          symbol,
          style: TextStyle(
            color: color,
            fontSize: isLarge ? fontSize * (inline ? 1.25 : 1.45) : fontSize,
            height: 1.15,
          ),
        ),
      ),
      LatexSequenceNode(:final children) => Row(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.center,
        children: [
          for (final child in children)
            _LatexNodeWidget(
              node: child,
              color: color,
              fontSize: fontSize,
              inline: inline,
            ),
        ],
      ),
      LatexFractionNode(:final numerator, :final denominator, :final hasBar) =>
        _buildFraction(numerator, denominator, hasBar),
      LatexRootNode(:final radicand, :final degree) => _buildRoot(
        radicand,
        degree,
      ),
      LatexScriptNode(
        :final base,
        :final superscript,
        :final subscript,
        :final limitsAboveBelow,
      ) =>
        _buildScripts(base, superscript, subscript, limitsAboveBelow),
      LatexAccentNode(:final accent, :final body) => _buildAccent(accent, body),
      LatexDelimitedNode(:final left, :final body, :final right) =>
        _buildDelimited(left, body, right),
      LatexMatrixNode(
        :final rows,
        :final leftDelimiter,
        :final rightDelimiter,
        :final leftAligned,
      ) =>
        _buildMatrix(rows, leftDelimiter, rightDelimiter, leftAligned),
    };
  }

  Widget _buildFraction(
    LatexNode numerator,
    LatexNode denominator,
    bool hasBar,
  ) {
    final childScale = inline ? 0.78 : 0.86;
    final subFont = math.max(10.0, fontSize * childScale);
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 2.5),
      child: IntrinsicWidth(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.center,
          children: [
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 3),
              child: _LatexNodeWidget(
                node: numerator,
                color: color,
                fontSize: subFont,
                inline: true,
              ),
            ),
            if (hasBar)
              Container(
                height: 1.2,
                margin: const EdgeInsets.symmetric(vertical: 2),
                color: color,
              )
            else
              const SizedBox(height: 3),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 3),
              child: _LatexNodeWidget(
                node: denominator,
                color: color,
                fontSize: subFont,
                inline: true,
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildRoot(LatexNode radicand, LatexNode? degree) {
    final degFont = math.max(9.0, fontSize * 0.62);
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 2),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (degree != null)
            Padding(
              padding: EdgeInsets.only(top: fontSize * 0.05, right: 1),
              child: _LatexNodeWidget(
                node: degree,
                color: color,
                fontSize: degFont,
                inline: true,
              ),
            ),
          CustomPaint(
            painter: _RadicalPainter(color: color),
            child: Padding(
              padding: const EdgeInsets.fromLTRB(12, 3, 3, 1),
              child: _LatexNodeWidget(
                node: radicand,
                color: color,
                fontSize: fontSize,
                inline: inline,
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildScripts(
    LatexNode base,
    LatexNode? superscript,
    LatexNode? subscript,
    bool limitsAboveBelow,
  ) {
    final scriptFont = math.max(9.5, fontSize * 0.68);
    if (limitsAboveBelow && !inline) {
      return Padding(
        padding: const EdgeInsets.symmetric(horizontal: 2),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.center,
          children: [
            if (superscript != null)
              _LatexNodeWidget(
                node: superscript,
                color: color,
                fontSize: scriptFont,
                inline: true,
              ),
            _LatexNodeWidget(
              node: base,
              color: color,
              fontSize: fontSize,
              inline: inline,
            ),
            if (subscript != null)
              _LatexNodeWidget(
                node: subscript,
                color: color,
                fontSize: scriptFont,
                inline: true,
              ),
          ],
        ),
      );
    }

    return Row(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.center,
      children: [
        _LatexNodeWidget(
          node: base,
          color: color,
          fontSize: fontSize,
          inline: inline,
        ),
        Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (superscript != null)
              Transform.translate(
                offset: Offset(0, -fontSize * 0.18),
                child: _LatexNodeWidget(
                  node: superscript,
                  color: color,
                  fontSize: scriptFont,
                  inline: true,
                ),
              )
            else
              SizedBox(height: scriptFont * 0.55),
            if (subscript != null)
              Transform.translate(
                offset: Offset(0, fontSize * 0.14),
                child: _LatexNodeWidget(
                  node: subscript,
                  color: color,
                  fontSize: scriptFont,
                  inline: true,
                ),
              )
            else
              SizedBox(height: scriptFont * 0.45),
          ],
        ),
      ],
    );
  }

  Widget _buildDelimited(String left, LatexNode body, String right) {
    return IntrinsicHeight(
      child: Row(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (left.isNotEmpty)
            _ScaledBracket(symbol: left, color: color, fontSize: fontSize),
          Center(
            child: _LatexNodeWidget(
              node: body,
              color: color,
              fontSize: fontSize,
              inline: inline,
            ),
          ),
          if (right.isNotEmpty)
            _ScaledBracket(symbol: right, color: color, fontSize: fontSize),
        ],
      ),
    );
  }
}
