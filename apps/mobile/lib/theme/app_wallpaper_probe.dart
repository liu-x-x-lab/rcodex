import 'package:flutter/foundation.dart';

typedef AppWallpaperProbe = bool Function(Brightness brightness);
AppWallpaperProbe? _probe;
void configureAppWallpaperProbe(AppWallpaperProbe probe) => _probe = probe;
void resetAppWallpaperProbe() => _probe = null;
bool hasActiveAppWallpaper(Brightness brightness) =>
    _probe?.call(brightness) ?? false;
