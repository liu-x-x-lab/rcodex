import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/session_detail/state/session_composer_attachment_controller.dart';
import 'package:remote_vibecoding_mobile/models/session_attachment.dart';
import 'package:remote_vibecoding_mobile/models/workspace_file_reference.dart';

void main() {
  test('附件与引用各限五个，按路径去重，发送快照不受编辑影响', () {
    final c = SessionComposerAttachmentController();
    addTearDown(c.dispose);
    WorkspaceFileReferenceModel ref(int i) => WorkspaceFileReferenceModel(
      name: 'a',
      path: '/$i',
      size: i,
      modifiedAt: null,
    );
    expect(c.acceptWorkspaceFileReference(ref(1)), ReferenceResult.added);
    expect(c.acceptWorkspaceFileReference(ref(1)), ReferenceResult.duplicate);
    c.replaceReferences([for (var i = 0; i < 8; i++) ref(i)]);
    expect(c.acceptWorkspaceFileReference(ref(9)), ReferenceResult.full);
    c.addAttachments([
      for (var i = 0; i < 8; i++)
        PendingSessionAttachmentModel(name: 'b', path: '/$i', size: i),
    ]);
    final draft = c.takeDraftPayload();
    c.removeAttachmentAt(-1);
    c.removeAttachmentAt(1);
    c.removeWorkspaceFileRefAt(1);
    expect(c.remaining, 1);
    expect(c.pendingWorkspaceFileRefs.length, 4);
    final replacement = PendingSessionAttachmentModel(
      name: 'b',
      path: '/1',
      size: 1,
    );
    final refAgain = ref(1);
    c.addAttachments([replacement]);
    c.acceptWorkspaceFileReference(refAgain);
    c.removeSubmitted(draft.files, draft.refs);
    expect(c.pendingAttachments.single, same(replacement));
    expect(c.pendingWorkspaceFileRefs.single, same(refAgain));
    c.clearAll();
    expect(c.pendingAttachments, isEmpty);
    expect(c.pendingWorkspaceFileRefs, isEmpty);
    expect(draft.files.length, 5);
    expect(draft.refs.length, 5);
  });
}
