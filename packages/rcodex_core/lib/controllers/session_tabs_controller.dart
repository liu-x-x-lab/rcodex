const int kMaxSessionTabs = 16;

class SessionTabModel {
  const SessionTabModel({
    required this.id,
    required this.title,
    this.subtitle,
    this.kind = 'session',
  });

  final String id;
  final String title;
  final String? subtitle;
  final String kind;

  SessionTabModel copyWith({String? title, Object? subtitle = _unchanged}) {
    return SessionTabModel(
      id: id,
      title: title ?? this.title,
      subtitle: identical(subtitle, _unchanged)
          ? this.subtitle
          : subtitle as String?,
      kind: kind,
    );
  }
}

class SessionTabsState {
  const SessionTabsState({this.tabs = const [], this.activeId});

  final List<SessionTabModel> tabs;
  final String? activeId;

  SessionTabModel? get activeTab {
    final id = activeId;
    if (id == null) return null;
    for (final tab in tabs) {
      if (tab.id == id) return tab;
    }
    return null;
  }
}

final class SessionTabsController {
  SessionTabsController({this.maxTabs = kMaxSessionTabs, this.onChanged})
    : assert(maxTabs > 0 && maxTabs <= kMaxSessionTabs);

  final int maxTabs;
  final void Function(SessionTabsState state)? onChanged;
  final List<SessionTabModel> _tabs = [];
  String? _activeId;
  bool _disposed = false;

  SessionTabsState get state =>
      SessionTabsState(tabs: List.unmodifiable(_tabs), activeId: _activeId);

  SessionTabModel? open({
    required String id,
    required String title,
    String? subtitle,
    String kind = 'session',
  }) {
    final normalizedId = id.trim();
    if (normalizedId.isEmpty) return null;
    final index = _tabs.indexWhere((tab) => tab.id == normalizedId);
    if (index >= 0) {
      _tabs[index] = _tabs[index].copyWith(title: title, subtitle: subtitle);
      _activeId = normalizedId;
      _emit();
      return _tabs[index];
    }
    if (_tabs.length >= maxTabs) {
      final removeIndex = _tabs.indexWhere((tab) => tab.id != _activeId);
      if (removeIndex < 0) return null;
      _tabs.removeAt(removeIndex);
    }
    final tab = SessionTabModel(
      id: normalizedId,
      title: title,
      subtitle: subtitle,
      kind: kind,
    );
    _tabs.add(tab);
    _activeId = normalizedId;
    _emit();
    return tab;
  }

  bool select(String id) {
    final index = _tabs.indexWhere((tab) => tab.id == id);
    if (index < 0) return false;
    _activeId = _tabs[index].id;
    _emit();
    return true;
  }

  bool close(String id) {
    final index = _tabs.indexWhere((tab) => tab.id == id);
    if (index < 0) return false;
    final wasActive = _tabs[index].id == _activeId;
    _tabs.removeAt(index);
    if (wasActive) {
      if (_tabs.isEmpty) {
        _activeId = null;
      } else {
        final nextIndex = index >= _tabs.length ? _tabs.length - 1 : index;
        _activeId = _tabs[nextIndex].id;
      }
    }
    _emit();
    return true;
  }

  void closeOthers(String id) {
    if (!_tabs.any((tab) => tab.id == id)) return;
    final keep = _tabs.firstWhere((tab) => tab.id == id);
    _tabs
      ..clear()
      ..add(keep);
    _activeId = id;
    _emit();
  }

  void clear() {
    _tabs.clear();
    _activeId = null;
    _emit();
  }

  void dispose() {
    _disposed = true;
    _tabs.clear();
    _activeId = null;
  }

  void _emit() {
    if (_disposed) return;
    onChanged?.call(state);
  }
}

const Object _unchanged = Object();
