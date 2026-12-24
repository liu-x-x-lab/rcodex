import 'dart:async';

import 'package:flutter/material.dart';

import '../features/workspace/state/document_access.dart';
import '../l10n/app_text.dart';
import '../l10n/domains/session_text.dart';
import '../models/auth_config.dart';
import '../models/directory_entry.dart';
import '../models/workspace_file_reference.dart';
import 'workspace_file_reference_views.dart';

class WorkspaceFileReferenceSheet extends StatefulWidget {
  const WorkspaceFileReferenceSheet({
    super.key,
    required this.config,
    required this.workspacePath,
    required this.initialSelection,
    this.gatewayApi = const GatewayApi(),
  });

  final AuthConfig config;
  final String workspacePath;
  final List<WorkspaceFileReferenceModel> initialSelection;
  final GatewayApi gatewayApi;

  @override
  State<WorkspaceFileReferenceSheet> createState() =>
      _WorkspaceFileReferenceSheetState();
}

class _WorkspaceFileReferenceSheetState
    extends State<WorkspaceFileReferenceSheet> {
  final TextEditingController _queryController = TextEditingController();
  Timer? _debounceTimer;
  List<DirectoryEntryModel> _entries = const [];
  List<WorkspaceFileReferenceModel> _searchResults = const [];
  late List<WorkspaceFileReferenceModel> _selected;
  String _currentPath = '';
  String _directoryTargetPath = '';
  String? _parentPath;
  bool _loadingDirectory = true;
  bool _searching = false;
  String? _directoryErrorMessage;
  String? _searchErrorMessage;
  String? _selectionErrorMessage;
  // 目录和搜索相互独立计代次，避免较慢的旧响应覆盖用户当前所在位置。
  int _directoryRequestId = 0;
  int _searchRequestId = 0;

  bool get _searchMode => _queryController.text.trim().isNotEmpty;

  Set<String> get _selectedPaths => _selected.map((file) => file.path).toSet();

  @override
  void initState() {
    super.initState();
    _selected = [...widget.initialSelection];
    unawaited(_loadDirectory(''));
  }

  @override
  void dispose() {
    _debounceTimer?.cancel();
    _queryController.dispose();
    super.dispose();
  }

  String _displayPath() => _currentPath.isEmpty ? './' : './$_currentPath';

  Future<void> _loadDirectory(String path) async {
    final requestId = ++_directoryRequestId;
    setState(() {
      _directoryTargetPath = path;
      _loadingDirectory = true;
      _directoryErrorMessage = null;
    });

    try {
      final result = await widget.gatewayApi.listWorkspaceDirectory(
        widget.config,
        workspacePath: widget.workspacePath,
        path: path,
      );
      if (!mounted || requestId != _directoryRequestId) {
        return;
      }
      setState(() {
        _currentPath = result.path;
        _parentPath = result.parentPath;
        _entries = result.entries;
      });
    } catch (error) {
      if (!mounted || requestId != _directoryRequestId) {
        return;
      }
      setState(() {
        _directoryErrorMessage = error.toString().replaceFirst(
          'Exception: ',
          '',
        );
      });
    } finally {
      if (mounted && requestId == _directoryRequestId) {
        setState(() {
          _loadingDirectory = false;
        });
      }
    }
  }

  void _scheduleSearch(String query) {
    _debounceTimer?.cancel();
    final keyword = query.trim();
    if (keyword.isEmpty) {
      _clearSearchState();
      return;
    }
    setState(() {
      _searchErrorMessage = null;
    });
    _debounceTimer = Timer(const Duration(milliseconds: 280), () {
      _search(keyword);
    });
  }

  void _clearSearchState() {
    _searchRequestId += 1;
    setState(() {
      _searchResults = const [];
      _searchErrorMessage = null;
      _searching = false;
    });
  }

  void _clearSearch() {
    _debounceTimer?.cancel();
    _queryController.clear();
    _clearSearchState();
  }

  Future<void> _search(String query) async {
    final keyword = query.trim();
    if (keyword.isEmpty) {
      _clearSearchState();
      return;
    }

    final requestId = ++_searchRequestId;
    setState(() {
      _searching = true;
      _searchErrorMessage = null;
    });

    try {
      final results = await widget.gatewayApi.searchWorkspaceFiles(
        widget.config,
        workspacePath: widget.workspacePath,
        query: keyword,
      );
      if (!mounted ||
          requestId != _searchRequestId ||
          _queryController.text.trim() != keyword) {
        return;
      }
      setState(() {
        _searchResults = results;
      });
    } catch (error) {
      if (!mounted || requestId != _searchRequestId) {
        return;
      }
      setState(() {
        _searchErrorMessage = error.toString().replaceFirst('Exception: ', '');
      });
    } finally {
      if (mounted && requestId == _searchRequestId) {
        setState(() {
          _searching = false;
        });
      }
    }
  }

  WorkspaceFileReferenceModel _referenceFromEntry(DirectoryEntryModel entry) {
    return WorkspaceFileReferenceModel(
      name: entry.name,
      path: entry.path,
      size: entry.size ?? 0,
      modifiedAt: entry.modifiedAt,
    );
  }

  bool _isSelected(String path) {
    return _selected.any((item) => item.path == path);
  }

  void _toggleSelection(WorkspaceFileReferenceModel file) {
    if (_isSelected(file.path)) {
      setState(() {
        _selected = _selected.where((item) => item.path != file.path).toList();
        _selectionErrorMessage = null;
      });
      return;
    }

    if (_selected.length >= 5) {
      setState(() {
        _selectionErrorMessage = AppText.current('单轮最多引用 5 个工作区文件。');
      });
      return;
    }

    setState(() {
      _selected = [..._selected, file];
      _selectionErrorMessage = null;
    });
  }

  @override
  Widget build(BuildContext context) {
    final bottomInset = MediaQuery.viewInsetsOf(context).bottom;
    return Padding(
      padding: EdgeInsets.only(bottom: bottomInset),
      child: SizedBox(
        height: MediaQuery.sizeOf(context).height * 0.86,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 0, 20, 12),
              child: LayoutBuilder(
                builder: (context, constraints) {
                  final title = Text(
                    context.tr('引用工作区文件'),
                    style: Theme.of(context).textTheme.titleMedium?.copyWith(
                      fontWeight: FontWeight.w600,
                    ),
                  );
                  final done = TextButton(
                    onPressed: () => Navigator.of(context).pop(_selected),
                    child: Text(SessionText.doneCount(_selected.length)),
                  );
                  // 大字号下将操作放到下一行，避免标题被按钮挤成逐字换行。
                  if (constraints.maxWidth <
                      280 * MediaQuery.textScalerOf(context).scale(1)) {
                    return Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        title,
                        const SizedBox(height: 8),
                        Align(alignment: Alignment.centerRight, child: done),
                      ],
                    );
                  }
                  return Row(
                    children: [
                      Expanded(child: title),
                      const SizedBox(width: 12),
                      done,
                    ],
                  );
                },
              ),
            ),
            Expanded(
              // 搜索、路径和已选文件可随外层滚动，短屏下为懒列表保留操作空间。
              child: NestedScrollView(
                headerSliverBuilder: (context, innerBoxIsScrolled) => [
                  SliverToBoxAdapter(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Padding(
                          padding: const EdgeInsets.fromLTRB(20, 0, 20, 12),
                          child: TextField(
                            key: const ValueKey('workspace-reference-search'),
                            controller: _queryController,
                            autofocus: false,
                            textInputAction: TextInputAction.search,
                            onChanged: _scheduleSearch,
                            onSubmitted: _search,
                            decoration: InputDecoration(
                              prefixIcon: const Icon(Icons.search_rounded),
                              suffixIcon: _searchMode
                                  ? IconButton(
                                      key: const ValueKey(
                                        'workspace-reference-clear-search',
                                      ),
                                      tooltip: context.tr('清空搜索'),
                                      onPressed: _clearSearch,
                                      icon: const Icon(Icons.close_rounded),
                                    )
                                  : null,
                              hintText: context.tr('搜索文件名或路径'),
                            ),
                          ),
                        ),
                        WorkspaceReferencePathBar(
                          searchMode: _searchMode,
                          loading: _loadingDirectory,
                          displayPath: _displayPath(),
                          onUp: _parentPath == null
                              ? null
                              : () => _loadDirectory(_parentPath!),
                          onRefresh: () => _loadDirectory(_currentPath),
                        ),
                        WorkspaceReferenceSelectedFiles(
                          files: _selected,
                          onRemove: _toggleSelection,
                        ),
                        if (_selectionErrorMessage != null)
                          Padding(
                            padding: const EdgeInsets.fromLTRB(16, 6, 16, 0),
                            child: Text(
                              _selectionErrorMessage!,
                              style: TextStyle(
                                color: Theme.of(context).colorScheme.error,
                                fontWeight: FontWeight.w700,
                              ),
                            ),
                          ),
                      ],
                    ),
                  ),
                ],
                body: _searchMode
                    ? WorkspaceReferenceSearchBody(
                        results: _searchResults,
                        searching: _searching,
                        errorMessage: _searchErrorMessage,
                        selectedPaths: _selectedPaths,
                        onRetry: () => _search(_queryController.text),
                        onToggleFile: _toggleSelection,
                      )
                    : WorkspaceReferenceDirectoryBody(
                        entries: _entries,
                        loading: _loadingDirectory,
                        errorMessage: _directoryErrorMessage,
                        selectedPaths: _selectedPaths,
                        onRefresh: () => _loadDirectory(_currentPath),
                        onRetry: () => _loadDirectory(_directoryTargetPath),
                        onOpenDirectory: _loadDirectory,
                        onToggleFile: (entry) =>
                            _toggleSelection(_referenceFromEntry(entry)),
                      ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
