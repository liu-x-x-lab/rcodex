/// 轻量级离线 LaTeX 数学公式 AST 解析器（无外部依赖）。
sealed class LatexNode {
  const LatexNode();
}

class LatexSequenceNode extends LatexNode {
  const LatexSequenceNode(this.children);
  final List<LatexNode> children;
}

class LatexTextNode extends LatexNode {
  const LatexTextNode(
    this.text, {
    this.italic = true,
    this.bold = false,
    this.mono = false,
  });
  final String text;
  final bool italic;
  final bool bold;
  final bool mono;
}

class LatexOperatorNode extends LatexNode {
  const LatexOperatorNode(this.symbol, {this.isLarge = false});
  final String symbol;
  final bool isLarge;
}

class LatexFractionNode extends LatexNode {
  const LatexFractionNode(
    this.numerator,
    this.denominator, {
    this.hasBar = true,
  });
  final LatexNode numerator;
  final LatexNode denominator;
  final bool hasBar;
}

class LatexRootNode extends LatexNode {
  const LatexRootNode(this.radicand, {this.degree});
  final LatexNode radicand;
  final LatexNode? degree;
}

class LatexScriptNode extends LatexNode {
  const LatexScriptNode({
    required this.base,
    this.superscript,
    this.subscript,
    this.limitsAboveBelow = false,
  });
  final LatexNode base;
  final LatexNode? superscript;
  final LatexNode? subscript;
  final bool limitsAboveBelow;
}

class LatexAccentNode extends LatexNode {
  const LatexAccentNode(this.accent, this.body);
  final String accent;
  final LatexNode body;
}

class LatexDelimitedNode extends LatexNode {
  const LatexDelimitedNode(this.left, this.body, this.right);
  final String left;
  final LatexNode body;
  final String right;
}

class LatexMatrixNode extends LatexNode {
  const LatexMatrixNode({
    required this.rows,
    this.leftDelimiter = '',
    this.rightDelimiter = '',
    this.leftAligned = false,
  });
  final List<List<LatexNode>> rows;
  final String leftDelimiter;
  final String rightDelimiter;
  final bool leftAligned;
}

class LatexSpaceNode extends LatexNode {
  const LatexSpaceNode(this.width);
  final double width;
}

const Map<String, String> latexSymbols = {
  // 希腊字母
  'alpha': 'α', 'beta': 'β', 'gamma': 'γ', 'delta': 'δ', 'epsilon': 'ϵ',
  'varepsilon': 'ε', 'zeta': 'ζ', 'eta': 'η', 'theta': 'θ', 'vartheta': 'ϑ',
  'iota': 'ι', 'kappa': 'κ', 'lambda': 'λ', 'mu': 'μ', 'nu': 'ν', 'xi': 'ξ',
  'pi': 'π', 'varpi': 'ϖ', 'rho': 'ρ', 'varrho': 'ϱ', 'sigma': 'σ',
  'varsigma': 'ς', 'tau': 'τ', 'upsilon': 'υ', 'phi': 'ϕ', 'varphi': 'φ',
  'chi': 'χ', 'psi': 'ψ', 'omega': 'ω',
  'Gamma': 'Γ', 'Delta': 'Δ', 'Theta': 'Θ', 'Lambda': 'Λ', 'Xi': 'Ξ',
  'Pi': 'Π', 'Sigma': 'Σ', 'Upsilon': 'Υ', 'Phi': 'Φ', 'Psi': 'Ψ',
  'Omega': 'Ω',
  // 关系与集合逻辑
  'leq': '≤', 'le': '≤', 'geq': '≥', 'ge': '≥', 'neq': '≠', 'ne': '≠',
  'approx': '≈', 'equiv': '≡', 'sim': '∼', 'simeq': '≃', 'cong': '≅',
  'propto': '∝', 'll': '≪', 'gg': '≫', 'prec': '≺', 'succ': '≻',
  'subset': '⊂', 'subseteq': '⊆', 'supset': '⊃', 'supseteq': '⊇',
  'in': '∈', 'notin': '∉', 'ni': '∋', 'cup': '∪', 'cap': '∩',
  'setminus': '∖', 'emptyset': '∅', 'varnothing': '∅', 'forall': '∀',
  'exists': '∃', 'nexists': '∄', 'neg': '¬', 'lnot': '¬', 'land': '∧',
  'lor': '∨', 'wedge': '∧', 'vee': '∨', 'oplus': '⊕', 'otimes': '⊗',
  'odot': '⊙',
  // 箭头
  'to': '→', 'rightarrow': '→', 'leftarrow': '←', 'leftrightarrow': '↔',
  'Rightarrow': '⇒', 'Leftarrow': '⇐', 'Leftrightarrow': '⇔',
  'implies': '⟹', 'iff': '⟺', 'mapsto': '↦', 'uparrow': '↑',
  'downarrow': '↓', 'updownarrow': '↕',
  // 运算与常数
  'pm': '±', 'mp': '∓', 'times': '×', 'div': '÷', 'cdot': '·',
  'ast': '∗', 'star': '⋆', 'circ': '∘', 'bullet': '•', 'infty': '∞',
  'partial': '∂', 'nabla': '∇', 'aleph': 'ℵ', 'hbar': 'ℏ', 'ell': 'ℓ',
  'Re': 'ℜ', 'Im': 'ℑ', 'wp': '℘', 'prime': '′', 'degree': '°',
  'angle': '∠', 'triangle': '△', 'square': '□', 'perp': '⊥',
  'parallel': '∥', 'dots': '…', 'ldots': '…', 'cdots': '⋯',
  'vdots': '⋮', 'ddots': '⋱', 'therefore': '∴', 'because': '∵',
  'mid': '∣', 'nmid': '∤', 'langle': '⟨', 'rangle': '⟩',
  'lfloor': '⌊', 'rfloor': '⌋', 'lceil': '⌈', 'rceil': '⌉',
  // 转义字面符
  '%': '%', r'$': r'$', '{': '{', '}': '}', '_': '_', '&': '&', '#': '#',
};

const Map<String, String> latexLargeOperators = {
  'sum': '∑',
  'prod': '∏',
  'coprod': '∐',
  'int': '∫',
  'iint': '∬',
  'iiint': '∭',
  'oint': '∮',
  'bigcup': '⋃',
  'bigcap': '⋂',
  'bigoplus': '⨁',
  'bigotimes': '⨂',
  'bigvee': '⋁',
  'bigwedge': '⋀',
};

const Set<String> latexNamedFunctions = {
  'lim',
  'sup',
  'inf',
  'max',
  'min',
  'arg',
  'det',
  'dim',
  'ker',
  'deg',
  'gcd',
  'hom',
  'log',
  'ln',
  'lg',
  'exp',
  'sin',
  'cos',
  'tan',
  'cot',
  'sec',
  'csc',
  'arcsin',
  'arccos',
  'arctan',
  'sinh',
  'cosh',
  'tanh',
  'coth',
  'Pr',
  'mod',
  'bmod',
  'pmod',
};

const Map<String, String> latexBlackboard = {
  'R': 'ℝ',
  'N': 'ℕ',
  'Z': 'ℤ',
  'Q': 'ℚ',
  'C': 'ℂ',
  'P': 'ℙ',
  'E': '𝔼',
  'F': '𝔽',
  'H': 'ℍ',
};
