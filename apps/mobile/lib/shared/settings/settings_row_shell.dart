part of 'settings_panel_rows.dart';

class _SettingsRowShell extends StatelessWidget {
  const _SettingsRowShell({
    required this.icon,
    required this.title,
    this.subtitle,
    this.subtitleMaxLines,
    this.value,
    this.trailing,
    this.onTap,
    this.destructive = false,
    this.enabled = true,
  });

  final IconData icon;
  final String title;
  final String? subtitle;
  final int? subtitleMaxLines;
  final String? value;
  final Widget? trailing;
  final VoidCallback? onTap;
  final bool destructive;
  final bool enabled;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final tokens = context.appThemeTokens;
    final accentColor = destructive
        ? colorScheme.error
        : tokens.textPrimary.withValues(alpha: .82);
    final grouped = _SettingsPanelScope.contains(context);
    final chevron =
        trailing is Icon &&
        (trailing as Icon).icon == Icons.chevron_right_rounded;
    final row = Opacity(
      opacity: enabled ? 1 : 0.46,
      child: InkWell(
        onTap: onTap,
        borderRadius: AppSettingsStyle.controlRadius,
        child: ConstrainedBox(
          constraints: BoxConstraints(
            minHeight: context.appDensityTokens.rowMinHeight,
          ),
          child: Padding(
            padding: context.appDensityTokens.rowPadding,
            child: Row(
              children: [
                Container(
                  width: context.appDensityTokens.rowIconBox,
                  height: context.appDensityTokens.rowIconBox,
                  decoration: BoxDecoration(
                    color: tokens.surfaceSoft,
                    borderRadius: BorderRadius.circular(
                      context.appDensityTokens.iconRadius,
                    ),
                  ),
                  child: Icon(
                    icon,
                    color: accentColor,
                    size: context.appDensityTokens.iconSize,
                  ),
                ),
                SizedBox(width: context.appDensityTokens.compact ? 10 : 12),
                Expanded(
                  child: value == null
                      ? _labels(context)
                      : LayoutBuilder(
                          builder: (context, constraints) =>
                              _content(context, constraints.maxWidth, chevron),
                        ),
                ),
                if (trailing != null) ...[
                  SizedBox(width: chevron && value != null ? 6 : 10),
                  trailing!,
                ],
              ],
            ),
          ),
        ),
      ),
    );
    return grouped
        ? row
        : SettingsSurface(
            borderRadius: AppSettingsStyle.panelRadius,
            padding: EdgeInsets.zero,
            child: row,
          );
  }

  Widget _labels(BuildContext context, {Widget? below}) {
    final theme = Theme.of(context);
    final large = MediaQuery.textScalerOf(context).scale(1) > 1.25;
    final single = subtitle == null && value == null && onTap != null;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(
          title,
          maxLines: single ? 1 : null,
          overflow: single ? TextOverflow.ellipsis : null,
          style: _titleStyle(context),
        ),
        if (subtitle != null) ...[
          const SizedBox(height: 2),
          Text(
            subtitle!,
            maxLines: (subtitleMaxLines ?? 2) + (large ? 1 : 0),
            overflow: TextOverflow.ellipsis,
            style: theme.textTheme.bodySmall?.copyWith(
              fontSize: 12,
              color: theme.colorScheme.onSurfaceVariant,
              height: 1.3,
            ),
          ),
        ],
        if (below != null) ...[const SizedBox(height: 3), below],
      ],
    );
  }

  TextStyle? _titleStyle(BuildContext context) =>
      Theme.of(context).textTheme.bodyMedium?.copyWith(
        fontSize: 14.5,
        color: destructive
            ? Theme.of(context).colorScheme.error
            : context.appThemeTokens.textPrimary,
        fontWeight: FontWeight.w600,
        height: 1.25,
      );

  Widget _content(BuildContext context, double width, bool chevron) {
    final theme = Theme.of(context);
    final style = theme.textTheme.bodySmall?.copyWith(
      color: theme.colorScheme.onSurfaceVariant,
      fontWeight: FontWeight.w500,
      fontFeatures: const [FontFeature.tabularFigures()],
      height: 1.35,
    );
    final text = value!;
    final scaler = MediaQuery.textScalerOf(context);
    final stacked = Text(
      text,
      textAlign: TextAlign.start,
      softWrap: true,
      style: style,
    );
    // 外层 Row 已扣除实际尾控件宽度，图标与箭头占位只用于判断窄屏。
    if (width + 42 + (chevron ? 24 : 0) < 300 ||
        scaler.scale(1) > 1.25 ||
        text.contains('\n') ||
        text.contains('\r')) {
      return _labels(context, below: stacked);
    }

    final painter = TextPainter(
      textDirection: Directionality.of(context),
      textScaler: scaler,
      locale: Localizations.maybeLocaleOf(context),
      maxLines: 2,
    );
    final budget = width - 12;
    double? leftWidth;

    try {
      painter.text = TextSpan(text: title, style: _titleStyle(context));
      painter.layout();
      final titleWidth = painter.maxIntrinsicWidth;
      painter.text = TextSpan(text: text, style: style);
      painter.layout();
      final valueWidth = painter.maxIntrinsicWidth;
      final fits = titleWidth + valueWidth <= budget;
      // 短值将多余宽度让给副标题；普通行保持 4:6，长单行按实测分配。
      if (fits &&
          (subtitle != null ||
              titleWidth > budget * .4 ||
              valueWidth > budget * .6)) {
        leftWidth = subtitle != null ? budget - valueWidth : titleWidth;
      }
      if (!fits) {
        if (text.contains('/') ||
            text.contains('\\') ||
            valueWidth > width * 1.1) {
          return _labels(context, below: stacked);
        }
        // 实际断词可能比自然宽度估计多一行，不能靠省略号隐藏信息。
        painter.layout(maxWidth: budget * .6);
        if (painter.didExceedMaxLines) return _labels(context, below: stacked);
      }
    } finally {
      painter.dispose();
    }
    return Row(
      mainAxisAlignment: MainAxisAlignment.spaceBetween,
      children: [
        if (leftWidth != null)
          SizedBox(width: leftWidth, child: _labels(context))
        else
          Flexible(flex: 4, fit: FlexFit.loose, child: _labels(context)),
        SizedBox(width: context.appDensityTokens.compact ? 10 : 12),
        Expanded(
          flex: 6,
          child: Align(
            alignment: AlignmentDirectional.centerEnd,
            child: Text(
              text,
              textAlign: TextAlign.end,
              maxLines: 2,
              softWrap: true,
              style: style,
            ),
          ),
        ),
      ],
    );
  }
}

class SettingsPreferenceSwitch extends StatefulWidget {
  const SettingsPreferenceSwitch({super.key, this.usage = false});
  final bool usage;
  @override
  State<SettingsPreferenceSwitch> createState() =>
      _SettingsPreferenceSwitchState();
}

class _SettingsPreferenceSwitchState extends State<SettingsPreferenceSwitch> {
  bool? _value;
  bool _busy = false;
  String? _error;

  Object? _source;
  int _generation = 0;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _bind();
  }

  @override
  void didUpdateWidget(SettingsPreferenceSwitch oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.usage != widget.usage) _bind();
  }

  void _bind() {
    final deps = AppScope.of(context);
    final source = widget.usage
        ? deps.appUsageReport
        : deps.sessionDetailSettings;
    if (identical(_source, source)) return;
    // 作用域或偏好项变更后，旧请求不能修改新开关的显示值和忙碌状态。
    _source = source;
    _generation++;
    _busy = false;
    _value = null;
    _sync();
  }

  Future<void> _sync([bool? next]) async {
    if (_busy || !mounted) return;
    final generation = _generation;
    final deps = AppScope.read(context);
    final usage = widget.usage;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      if (next == null) {
        final value = usage
            ? await deps.appUsageReport.loadEnabled()
            : await deps.sessionDetailSettings.loadShowRawEvents();
        if (mounted && generation == _generation) _value = value;
      } else {
        if (usage) {
          await deps.appUsageReport.saveEnabled(next);
        } else {
          await deps.sessionDetailSettings.saveShowRawEvents(next);
        }
        if (mounted && generation == _generation) _value = next;
      }
    } catch (e) {
      if (mounted && generation == _generation) _error = e.toString();
    } finally {
      if (mounted && generation == _generation) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final title = context.tr(widget.usage ? '使用与诊断数据' : '显示原始事件');
    if (_error != null) {
      return SettingsErrorState(title: title, message: _error!, onRetry: _sync);
    }
    return SettingsSwitchRow(
      icon: widget.usage ? Icons.analytics_outlined : Icons.bug_report_outlined,
      title: title,
      value: _value ?? false,
      onChanged: _busy ? null : _sync,
    );
  }
}
