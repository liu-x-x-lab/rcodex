import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../di/app_scope.dart';
import '../features/workspace/state/document_access.dart';
import '../l10n/app_text.dart';
import 'app_toast.dart';
import 'code_page_content.dart';
import 'code_page_selector.dart';

class CodeDocumentView extends StatefulWidget {
  const CodeDocumentView({
    super.key,
    required this.content,
    required this.path,
    this.isDiff = false,
  });

  final String content;
  final String path;
  final bool isDiff;

  @override
  State<CodeDocumentView> createState() => _CodeDocumentViewState();
}

class _CodeDocumentViewState extends State<CodeDocumentView> {
  final _vertical = ScrollController();
  final _horizontal = ScrollController();
  CodeReadDocument? _document;
  int _page = 0;
  int _generation = 0;
  bool _loading = true;
  bool _preparing = false;
  bool _failed = false;

  @override
  void initState() {
    super.initState();
    _prepare();
  }

  @override
  void didUpdateWidget(CodeDocumentView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.content != widget.content ||
        oldWidget.path != widget.path ||
        oldWidget.isDiff != widget.isDiff) {
      _prepare();
    }
  }

  Future<void> _prepare() async {
    ++_generation;
    _loading = true;
    _failed = false;
    if (_preparing) return;
    _preparing = true;
    // 快速加载新 diff 时只保留最新请求，每个阅读器最多运行一个解析任务。
    while (mounted) {
      final generation = _generation;
      try {
        final document = await loadCodeReadDocument(
          CodeReadRequest(
            content: widget.content,
            path: widget.path,
            isDiff: widget.isDiff,
          ),
        );
        if (!mounted) break;
        if (generation != _generation) continue;
        setState(() {
          _document = document;
          _page = document.pages.isEmpty
              ? 0
              : _page.clamp(0, document.pages.length - 1);
          _loading = false;
        });
      } catch (_) {
        if (!mounted) break;
        if (generation != _generation) continue;
        setState(() {
          _failed = true;
          _loading = false;
        });
      }
      break;
    }
    _preparing = false;
  }

  @override
  void dispose() {
    _generation++;
    _vertical.dispose();
    _horizontal.dispose();
    super.dispose();
  }

  Future<void> _copy() async {
    await Clipboard.setData(ClipboardData(text: widget.content));
    if (mounted) AppToast.showSuccess(context, context.tr('已复制全文'));
  }

  void _goToPage(int page) {
    if (_page == page) return;
    AppScope.read(context).binding.focusManager.primaryFocus?.unfocus();
    if (_vertical.hasClients) _vertical.jumpTo(0);
    if (_horizontal.hasClients) _horizontal.jumpTo(0);
    setState(() => _page = page);
  }

  Future<void> _choosePage(int count) async {
    final result = await showDialog<int>(
      context: context,
      builder: (context) => CodePageSelector(page: _page, count: count),
    );
    if (mounted && result != null) _goToPage(result);
  }

  @override
  Widget build(BuildContext context) {
    final document = _document;
    if (_failed) {
      return Center(
        child: TextButton(
          onPressed: () {
            setState(() {});
            _prepare();
          },
          child: Text(context.tr('加载失败，点击重试')),
        ),
      );
    }
    if (document == null) {
      return const Center(child: CircularProgressIndicator());
    }
    if (document.pages.isEmpty) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Text(
            context.tr(
              document.isBinary
                  ? '此文件不支持代码预览'
                  : widget.isDiff
                  ? '暂无差异内容'
                  : '文件为空',
            ),
          ),
        ),
      );
    }
    final rows = document.rows(_page);
    final numbers = rows
        .map((row) => row.newLine ?? row.oldLine)
        .whereType<int>();
    final range = numbers.isEmpty ? '' : '${numbers.first}–${numbers.last}';
    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.only(left: 14, right: 4),
          child: Row(
            children: [
              Expanded(
                child: Text(
                  '${widget.isDiff ? context.tr('旧行号 / 新行号') : (document.language ?? context.tr('纯文本'))}${range.isEmpty ? '' : ' · $range'}${document.pages[_page].continued ? ' · ${context.tr('接上页')}' : ''}',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: Theme.of(context).textTheme.labelSmall,
                ),
              ),
              IconButton(
                tooltip: context.tr(widget.isDiff ? '复制差异' : '复制全文'),
                onPressed: _loading ? null : _copy,
                icon: const Icon(Icons.copy_all_rounded, size: 20),
              ),
            ],
          ),
        ),
        if (_loading) const LinearProgressIndicator(minHeight: 2),
        Expanded(
          child: CodePageContent(
            document: document,
            pageIndex: _page,
            vertical: _vertical,
            horizontal: _horizontal,
          ),
        ),
        if (document.pages.length > 1)
          Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              IconButton(
                tooltip: context.tr('上一页'),
                onPressed: _page == 0 || _loading
                    ? null
                    : () => _goToPage(_page - 1),
                icon: const Icon(Icons.chevron_left_rounded),
              ),
              Flexible(
                child: TextButton(
                  onPressed: _loading
                      ? null
                      : () => _choosePage(document.pages.length),
                  child: Text(
                    '${_page + 1} / ${document.pages.length}',
                    maxLines: 1,
                  ),
                ),
              ),
              IconButton(
                tooltip: context.tr('下一页'),
                onPressed: _page == document.pages.length - 1 || _loading
                    ? null
                    : () => _goToPage(_page + 1),
                icon: const Icon(Icons.chevron_right_rounded),
              ),
            ],
          ),
      ],
    );
  }
}
