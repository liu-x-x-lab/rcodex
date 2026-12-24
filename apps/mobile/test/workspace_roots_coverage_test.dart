import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/workspace_roots.dart';

void main() {
  test('POSIX 路径区分目录边界、大小写与尾部空格', () {
    final roots = WorkspaceRootsModel.fromJson({
      'roots': ['/projects/app/', '/work '],
    });
    expect(roots.coversPath('/projects/app'), isTrue);
    expect(roots.coversPath('/projects/app/src/lib'), isTrue);
    expect(roots.coversPath('/projects/application'), isFalse);
    expect(roots.coversPath('/projects/app '), isFalse);
    expect(roots.coversPath('/work /sub'), isTrue);
    expect(roots.coversPath('/work'), isFalse);
    expect(roots.coversPath('/Projects/app'), isFalse);
    expect(roots.coversPath('/projects/app/../app'), isFalse);
    expect(roots.coversPath('projects/app'), isFalse);
    expect(roots.coversPath(''), isFalse);
    expect(WorkspaceRootsModel.fromRoots(['/']).coversPath('/etc'), isTrue);
    expect(
      WorkspaceRootsModel.fromRoots(['/']).coversPath('//srv/share'),
      isFalse,
    );
    expect(WorkspaceRootsModel.fromRoots([]).coversPath('/data'), isFalse);
  });

  test('Windows 盘符与 UNC 按远端规则判断', () {
    final roots = WorkspaceRootsModel.fromRoots([
      r'C:\Work',
      r'\\Server\Share',
    ]);
    expect(roots.coversPath('c:/work/'), isTrue);
    expect(roots.coversPath('C:/WORK/a'), isTrue);
    expect(roots.coversPath(r'C:\worktree'), isFalse);
    expect(roots.coversPath(r'D:\Work\a'), isFalse);
    expect(roots.coversPath('C:Work'), isFalse);
    expect(roots.coversPath('//server/share/Sub'), isTrue);
    expect(roots.coversPath(r'\\server\share2'), isFalse);
    expect(roots.coversPath('/server/share/sub'), isFalse);
  });
}
