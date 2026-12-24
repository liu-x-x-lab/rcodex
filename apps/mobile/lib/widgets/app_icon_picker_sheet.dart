import 'package:flutter/material.dart';

import '../routing/app_router.dart';
import '../l10n/app_text.dart';
import '../models/app_icon_preset.dart';
import '../theme/app_theme_tokens.dart';
import 'app_brand_mark.dart';
import 'app_floating_app_bar.dart';
import 'settings_scaffold.dart';

Future<AppIconPreset?> openAppIconPicker(
  BuildContext context, {
  required AppIconPreset currentPreset,
}) {
  return AppRouter.pushPage<AppIconPreset>(
    context,
    (ctx) => SettingsScaffold(
      appBar: AppFloatingAppBar(title: Text(ctx.tr('应用图标'))),
      body: _AppIconPickerBody(currentPreset: currentPreset),
    ),
  );
}

class _AppIconPickerBody extends StatelessWidget {
  const _AppIconPickerBody({required this.currentPreset});

  final AppIconPreset currentPreset;

  @override
  Widget build(BuildContext context) {
    final presets = AppIconPreset.values;
    final rows = <List<AppIconPreset>>[
      presets.sublist(0, 3),
      presets.sublist(3, 6),
    ];

    return SingleChildScrollView(
      padding: const EdgeInsets.fromLTRB(20, 4, 20, 20),
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 420),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Center(
                child: AppBrandMark(
                  size: 96,
                  borderRadius: 24,
                  surfaceColorOverride: currentPreset.bgColor,
                  inkColorOverride: currentPreset.inkColor,
                  accentColorOverride: currentPreset.dotColor,
                ),
              ),
              const SizedBox(height: 16),
              for (var r = 0; r < rows.length; r++) ...[
                if (r > 0) const SizedBox(height: 14),
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    for (var c = 0; c < rows[r].length; c++) ...[
                      if (c > 0) const SizedBox(width: 12),
                      Expanded(
                        child: _AppIconOptionTile(
                          preset: rows[r][c],
                          selected: rows[r][c] == currentPreset,
                          onTap: () => Navigator.of(context).pop(rows[r][c]),
                        ),
                      ),
                    ],
                  ],
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

class _AppIconOptionTile extends StatelessWidget {
  const _AppIconOptionTile({
    required this.preset,
    required this.selected,
    required this.onTap,
  });

  final AppIconPreset preset;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Semantics(
      button: true,
      selected: selected,
      label: preset.displayName,
      child: InkWell(
        key: ValueKey('app-icon-option-${preset.iconId}'),
        borderRadius: BorderRadius.circular(18),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 4),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Stack(
                clipBehavior: Clip.none,
                alignment: Alignment.center,
                children: [
                  Container(
                    padding: const EdgeInsets.all(3),
                    decoration: selected
                        ? BoxDecoration(
                            borderRadius: BorderRadius.circular(19),
                            border: Border.fromBorderSide(
                              BorderSide(color: tokens.primary, width: 2),
                            ),
                          )
                        : null,
                    child: AppBrandMark(
                      size: 60,
                      borderRadius: 15,
                      showShadow: false,
                      surfaceColorOverride: preset.bgColor,
                      inkColorOverride: preset.inkColor,
                      accentColorOverride: preset.dotColor,
                      borderColorOverride: Colors.transparent,
                    ),
                  ),
                  if (selected)
                    Positioned(
                      right: -2,
                      bottom: -2,
                      child: Container(
                        width: 20,
                        height: 20,
                        decoration: BoxDecoration(
                          color: tokens.primary,
                          shape: BoxShape.circle,
                          border: Border.fromBorderSide(
                            BorderSide(color: tokens.surface, width: 2),
                          ),
                        ),
                        child: Icon(
                          Icons.check_rounded,
                          size: 12,
                          color: Theme.of(context).colorScheme.onPrimary,
                        ),
                      ),
                    ),
                ],
              ),
              const SizedBox(height: 8),
              Text(
                preset.displayName,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w600,
                  color: selected ? tokens.primary : tokens.textSecondary,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
