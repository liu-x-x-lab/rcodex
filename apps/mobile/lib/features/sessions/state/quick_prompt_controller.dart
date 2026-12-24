import 'package:flutter/material.dart';
import '../../../services/local_storage_service.dart';
import '../../../l10n/app_text.dart';

typedef PromptStorage = LocalStorageService;

class QuickPromptController extends ChangeNotifier {
  QuickPromptController(
    this.storage, {
    List<String> custom = const [],
    List<String> hidden = const [],
  }) : custom = storage.normalizeSessionQuickPrompts(custom),
       hidden = storage.normalizeSessionQuickPrompts(hidden);
  final PromptStorage storage;
  List<String> custom, hidden;
  List<String> get defaults =>
      storage.visibleDefaultSessionQuickPrompts(hidden);
  List<String> get prompts =>
      storage.normalizeSessionQuickPrompts([...defaults, ...custom]);
  final input = TextEditingController();
  String? error;
  int? editing;
  bool _disposed = false;
  int _revision = 0;
  @override
  void dispose() {
    _disposed = true;
    input.dispose();
    super.dispose();
  }

  Future<void> load() async {
    final ticket = ++_revision;
    try {
      final values = await storage.loadCustomSessionQuickPrompts();
      final removed = await storage.loadHiddenDefaultSessionQuickPrompts();
      if (_disposed || ticket != _revision) return;
      custom = values;
      hidden = removed;
      notifyListeners();
    } catch (_) {
      /* 读取失败时保留默认指令。 */
    }
  }

  // 两个偏好键按提交顺序成对写入，避免慢写覆盖新值。
  Future<void> _writes = Future.value();
  Future<void> save(List<String> values, List<String> removed) {
    if (_disposed) return Future.value();
    final task = _writes.then((_) => _persist(values, removed));
    _writes = task.catchError((Object _) {});
    return task;
  }

  Future<void> _persist(List<String> values, List<String> removed) async {
    final ticket = ++_revision;
    await storage.saveCustomSessionQuickPrompts(values);
    await storage.saveHiddenDefaultSessionQuickPrompts(removed);
    if (_disposed || ticket != _revision) return;
    custom = storage.normalizeSessionQuickPrompts(values);
    hidden = storage.normalizeSessionQuickPrompts(removed);
    notifyListeners();
  }

  void _reset() {
    editing = null;
    input.clear();
    error = null;
  }

  void saveDraft() {
    final value = storage.normalizeSessionQuickPrompts([
      input.text,
    ]).firstOrNull;
    final index = editing;
    if (value == null) {
      error = AppText.current('请输入常用指令');
    } else if (defaults.contains(value) ||
        (custom.contains(value) && custom.indexOf(value) != index)) {
      error = AppText.current('常用指令已存在');
    } else if (index == null &&
        custom.length >= PromptStorage.maxSessionQuickPrompts) {
      error = AppText.current('常用指令最多 12 条');
    } else {
      custom = [...custom];
      if (index == null) {
        custom.add(value);
      } else {
        custom[index] = value;
      }
      _reset();
    }
    notifyListeners();
  }

  void editPrompt(int index) {
    editing = index;
    input.text = custom[index];
    input.selection = TextSelection.collapsed(offset: input.text.length);
    error = null;
    notifyListeners();
  }

  void deletePrompt(int index) {
    custom = [...custom]..removeAt(index);
    if (editing == index) {
      _reset();
    } else if ((editing ?? -1) > index) {
      editing = editing! - 1;
    }
    error = null;
    notifyListeners();
  }

  void deleteDefaultPrompt(String value) {
    if (!PromptStorage.defaultSessionQuickPrompts.contains(value)) return;
    hidden = storage.normalizeSessionQuickPrompts([...hidden, value]);
    error = null;
    notifyListeners();
  }

  void movePrompt(int index, int offset) {
    final target = index + offset;
    if (target < 0 || target >= custom.length) return;
    final next = [...custom];
    next.insert(target, next.removeAt(index));
    custom = next;
    _reset();
    notifyListeners();
  }
}
