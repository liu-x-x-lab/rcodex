import 'package:flutter/foundation.dart';
import '../../../models/session_attachment.dart';
import '../../../models/workspace_file_reference.dart';

enum ReferenceResult { added, duplicate, full }

class SessionComposerAttachmentController extends ChangeNotifier {
  static const limit = 5;
  bool _disposed = false;
  bool _picking = false;
  bool get picking => _picking;
  set picking(bool value) {
    if (_disposed || _picking == value) return;
    _picking = value;
    notifyListeners();
  }

  List<PendingSessionAttachmentModel> _files = const [];
  List<WorkspaceFileReferenceModel> _refs = const [];
  List<PendingSessionAttachmentModel> get pendingAttachments => _files;
  List<WorkspaceFileReferenceModel> get pendingWorkspaceFileRefs => _refs;
  int get remaining => limit - _files.length;
  ReferenceResult acceptWorkspaceFileReference(
    WorkspaceFileReferenceModel item,
  ) {
    if (_disposed || _refs.any((r) => r.path == item.path)) {
      return ReferenceResult.duplicate;
    }
    if (_refs.length >= limit) return ReferenceResult.full;
    replaceReferences([..._refs, item]);
    return ReferenceResult.added;
  }

  void replaceReferences(List<WorkspaceFileReferenceModel> items) {
    if (_disposed) return;
    final seen = <String>{};
    _refs = List.unmodifiable(items.where((r) => seen.add(r.path)).take(limit));
    notifyListeners();
  }

  void addAttachments(Iterable<PendingSessionAttachmentModel> items) {
    if (_disposed) return;
    _files = List.unmodifiable([..._files, ...items.take(remaining)]);
    notifyListeners();
  }

  void removeAttachmentAt(int index) {
    if (_disposed || index < 0 || index >= _files.length) return;
    _files = List.unmodifiable([..._files]..removeAt(index));
    notifyListeners();
  }

  void removeWorkspaceFileRefAt(int index) {
    if (_disposed || index < 0 || index >= _refs.length) return;
    replaceReferences([..._refs]..removeAt(index));
  }

  // 发送只取快照，失败时仍保留草稿。成功后仅移除已发项。
  ({
    List<PendingSessionAttachmentModel> files,
    List<WorkspaceFileReferenceModel> refs,
  })
  takeDraftPayload() => (files: _files, refs: _refs);
  void removeSubmitted(
    List<PendingSessionAttachmentModel> files,
    List<WorkspaceFileReferenceModel> refs,
  ) {
    if (_disposed) return;
    // 同一路径重新选择的文件也属于新草稿，按对象身份匹配提交快照。
    _files = List.unmodifiable(
      _files.where((f) => !files.any((e) => identical(f, e))),
    );
    _refs = List.unmodifiable(
      _refs.where((r) => !refs.any((e) => identical(r, e))),
    );
    notifyListeners();
  }

  void clearAll() {
    if (_disposed) return;
    _files = const [];
    _refs = const [];
    notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    super.dispose();
  }
}
