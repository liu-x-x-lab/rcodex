import 'dart:async';
import 'package:flutter/material.dart';
import '../di/app_scope.dart';
import '../features/workspace/state/directory_upload_controller.dart';
import '../l10n/app_text.dart';
import 'media_picker_actions.dart';
import 'app_toast.dart';

export '../features/workspace/state/directory_upload_controller.dart'
    show uploadCopyName, UploadComplete;

class DirectoryUploadController extends DirectoryUploadQueue {
  DirectoryUploadController(
    super.api,
    super.config,
    super.complete, {
    WidgetsBinding? binding,
  }) : _binding = binding ?? AppDependencies.live().binding;
  final WidgetsBinding _binding;
  String? highlight;
  Timer? _timer;
  final scroll = ScrollController();

  @override
  void dispose() {
    if (disposed) return;
    _timer?.cancel();
    scroll.dispose();
    super.dispose();
  }

  // 列表惰性渲染，直接把新文件放到本次列表首行，无需构造屏幕外所有行。
  List<T> locate<T>(List<T> entries, String? name, String Function(T) getName) {
    _timer?.cancel();
    highlight = null;
    if (name == null) return entries;
    final i = entries.indexWhere((e) => getName(e) == name);
    if (i < 0) return entries;
    highlight = name;
    _timer = Timer(const Duration(seconds: 3), () {
      highlight = null;
      updatePanel();
    });
    _binding.addPostFrameCallback((_) {
      if (!disposed && highlight == name && scroll.hasClients) {
        scroll.jumpTo(0);
      }
    });
    return [...entries]
      ..removeAt(i)
      ..insert(0, entries[i]);
  }

  Widget mark(String name, Widget child) => ListenableBuilder(
    listenable: this,
    child: child,
    builder: (context, child) => ColoredBox(
      color: highlight == name
          ? Theme.of(context).colorScheme.primaryContainer
          : Colors.transparent,
      child: child,
    ),
  );

  Future<void> _pick(BuildContext context, UploadDirectory directory) async {
    try {
      await selectAndSend(directory, () => pickDirectoryItems(context));
    } catch (_) {
      if (!disposed && context.mounted) {
        AppToast.showError(context, context.tr('选择文件失败'));
      }
    }
  }

  Widget button(
    UploadDirectory? target, {
    bool enabled = true,
    bool empty = false,
  }) => ListenableBuilder(
    listenable: this,
    // 每个 ListenableBuilder 仅包裹当前上传按钮，直接使用按钮的锚点。
    builder: (anchor, _) {
      final action = target != null && enabled && !busy && !failed
          ? () => _pick(anchor, target)
          : null;
      if (empty) {
        return OutlinedButton.icon(
          onPressed: action,
          icon: const Icon(Icons.upload_file_rounded),
          label: Text(anchor.tr('上传文件')),
        );
      }
      return IconButton(
        tooltip: anchor.tr(target == null ? '当前目录只读' : '上传文件'),
        icon: const Icon(Icons.upload_file_rounded),
        onPressed: action,
      );
    },
  );

  Widget empty(UploadDirectory target) => Center(
    child: SingleChildScrollView(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(AppText.current('当前目录为空')),
          const SizedBox(height: 8),
          button(target, empty: true),
        ],
      ),
    ),
  );

  Widget panel() => ListenableBuilder(
    listenable: this,
    builder: (context, _) {
      final target = directory;
      if (items.isEmpty || target == null) return const SizedBox.shrink();
      return Material(
        color: Theme.of(context).colorScheme.surfaceContainerLow,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Row(
              children: [
                const SizedBox(width: 12),
                Expanded(
                  child: Text(
                    '${items.where((i) => i.done).length}/${items.length} · ${context.tr(target.label)} ./${target.path}',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(context).textTheme.bodySmall,
                  ),
                ),
                if (busy)
                  TextButton(
                    onPressed: cancelPending,
                    child: Text(context.tr('取消剩余')),
                  )
                else ...[
                  if (failed)
                    TextButton(
                      onPressed: retryFailed,
                      child: Text(context.tr('重试失败项')),
                    ),
                  IconButton(
                    tooltip: context.tr('关闭'),
                    onPressed: closePanel,
                    icon: const Icon(Icons.close_rounded),
                  ),
                ],
              ],
            ),
            SizedBox(
              height: (items.length * 56.0).clamp(
                0,
                MediaQuery.sizeOf(context).height * 0.18,
              ),
              child: ListView.builder(
                primary: false,
                padding: EdgeInsets.zero,
                itemCount: items.length,
                itemBuilder: (context, index) {
                  final item = items[index];
                  return Padding(
                    padding: const EdgeInsets.only(left: 12),
                    child: Row(
                      children: [
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                item.name,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                              ),
                              if (item.error != null)
                                Text(
                                  context.tr(item.error!),
                                  style: TextStyle(
                                    color: Theme.of(context).colorScheme.error,
                                    fontSize: 12,
                                  ),
                                ),
                            ],
                          ),
                        ),
                        if (item.done)
                          TextButton(
                            onPressed: () => complete(target, item.name, true),
                            child: Text(context.tr('查看文件')),
                          )
                        else if (item.cancel.cancelled)
                          Text(context.tr('已取消'))
                        else if (item.pending) ...[
                          Text('${item.progress}%'),
                          IconButton(
                            tooltip: context.tr('取消上传'),
                            onPressed: () => cancelItem(item),
                            icon: const Icon(Icons.close_rounded),
                          ),
                        ],
                      ],
                    ),
                  );
                },
              ),
            ),
          ],
        ),
      );
    },
  );
}
