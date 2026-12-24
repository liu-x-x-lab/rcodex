import 'package:flutter/material.dart';
import '../../models/dynamic_glow_preset.dart';

part 'chat_background_glow_presets_dark.dart';
part 'chat_background_glow_presets_light.dart';

// 保留原始顺序，按槽位展示时再调整优先级。
const List<DynamicGlowPreset> kDynamicGlowPresets = [
  _auroraSilk,
  _stardustDrift,
  _liquidCaustics,
  _kineticContours,
  _luminousNebula,
  _luminousSunset,
  _luminousAurora,
];

/// 按编辑槽明暗排序动态特效预设：同明暗优先且新 4 套前置，兼顾旧 3 套兼容顺序。
List<DynamicGlowPreset> dynamicGlowPresetsForSlot(Brightness slot) {
  final order = slot == Brightness.dark
      ? const [
          'dynamic_aurora_silk',
          'dynamic_stardust_drift',
          'luminous_nebula',
          'luminous_aurora',
          'dynamic_liquid_caustics',
          'dynamic_kinetic_contours',
          'luminous_sunset',
        ]
      : const [
          'dynamic_liquid_caustics',
          'dynamic_kinetic_contours',
          'luminous_sunset',
          'luminous_aurora',
          'dynamic_aurora_silk',
          'dynamic_stardust_drift',
          'luminous_nebula',
        ];
  final byId = {for (final item in kDynamicGlowPresets) item.id: item};
  return List<DynamicGlowPreset>.unmodifiable([
    for (final id in order)
      if (byId[id] != null) byId[id]!,
  ]);
}
