import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/importable_thread.dart';
import '../models/importable_thread_filter.dart';
import '../models/remote_session.dart';
import '../models/session_import_job.dart';
import '../theme/app_settings_style.dart';
import '../theme/app_theme_tokens.dart';
import '../utils/navigation_guard.dart';
import 'app_dialog.dart';
import 'importable_thread_group.dart';
import 'importable_thread_sources.dart';

typedef ImportExistingThread =
    Future<RemoteSessionModel> Function(
      ImportableThreadModel thread,
      void Function(SessionImportJobModel job) onProgress,
    );

class ImportableThreadsSheet extends StatefulWidget {
  const ImportableThreadsSheet({
    super.key,
    required this.groups,
    this.sources = const [],
    this.onImport,
  });
  final List<ImportableThreadGroupModel> groups;
  final List<ImportableThreadSourceModel> sources;
  final ImportExistingThread? onImport;

  @override
  State<ImportableThreadsSheet> createState() => _ImportableThreadsSheetState();
}

class _ImportableThreadsSheetState extends State<ImportableThreadsSheet> {
  final _searchController = TextEditingController();
  final AsyncActionGate _sourcesDialogGate = AsyncActionGate();
  late final Set<String> _expandedPaths = {
    if (widget.groups.isNotEmpty) widget.groups.first.workspacePath,
  };
  late List<ImportableThreadGroupModel> _visibleGroups;
  late List<String> _providers;
  String _search = '';
  String? _provider;
  ImportableThreadModel? _importingThread;
  SessionImportJobModel? _importJob;

  bool get _isImporting => _importingThread != null;
  bool get _filtering => _provider != null || _search.trim().isNotEmpty;

  @override
  void initState() {
    super.initState();
    _refreshSources();
  }

  @override
  void didUpdateWidget(covariant ImportableThreadsSheet oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.groups != widget.groups ||
        oldWidget.sources != widget.sources) {
      _refreshSources();
    }
  }

  void _refreshSources() {
    _providers = importableThreadFilterProviders(widget.groups, widget.sources);
    if (!_providers.contains(_provider)) _provider = null;
    _filterGroups();
  }

  void _filterGroups() {
    // 最多 100 × 10 条，只在输入变化时过滤；进度刷新不重新遍历历史。
    _visibleGroups = filterImportableThreadGroups(
      widget.groups,
      query: _search,
      provider: _provider,
    );
  }

  void _searchChanged(String value) {
    if (_isImporting) return;
    setState(() {
      _search = value;
      _filterGroups();
    });
  }

  void _clearSearch() {
    if (_isImporting) return;
    _searchController.clear();
    _searchChanged('');
  }

  @override
  void dispose() {
    _searchController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return PopScope(
      canPop: !_isImporting,
      child: SafeArea(
        child: SizedBox(
          height: MediaQuery.sizeOf(context).height * 0.82,
          // 筛选和列表仍共用滚动视口，键盘与大字号下可以滚出更多会话。
          child: CustomScrollView(
            slivers: [
              SliverPadding(
                padding: const EdgeInsets.fromLTRB(16, 0, 16, 4),
                sliver: SliverToBoxAdapter(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Row(
                        children: [
                          Expanded(
                            child: Text(
                              context.tr('导入已有会话'),
                              style: Theme.of(context).textTheme.titleMedium
                                  ?.copyWith(fontWeight: FontWeight.w600),
                            ),
                          ),
                          IconButton(
                            tooltip: context.tr('导入说明'),
                            onPressed: _isImporting
                                ? null
                                : () => _sourcesDialogGate.run(() {
                                    FocusScope.of(context).unfocus();
                                    return showImportableThreadSources(
                                      context,
                                      widget.sources,
                                    );
                                  }),
                            icon: Icon(
                              Icons.info_outline_rounded,
                              size: 20,
                              color: tokens.textMuted,
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 4),
                      TextField(
                        controller: _searchController,
                        enabled: !_isImporting,
                        onChanged: _searchChanged,
                        textInputAction: TextInputAction.search,
                        decoration: InputDecoration(
                          hintText: context.tr('搜索目录或会话'),
                          isDense: true,
                          contentPadding: const EdgeInsets.symmetric(
                            horizontal: 12,
                            vertical: 12,
                          ),
                          border: const OutlineInputBorder(
                            borderRadius: AppSettingsStyle.controlRadius,
                            borderSide: BorderSide.none,
                          ),
                          prefixIcon: const Icon(
                            Icons.search_rounded,
                            size: 20,
                          ),
                          suffixIcon: _search.isEmpty
                              ? null
                              : IconButton(
                                  tooltip: context.tr('清除搜索'),
                                  onPressed: _isImporting ? null : _clearSearch,
                                  icon: const Icon(
                                    Icons.clear_rounded,
                                    size: 20,
                                  ),
                                ),
                        ),
                      ),
                      const SizedBox(height: 6),
                      if (_providers.isNotEmpty)
                        ImportableThreadSources(
                          providers: _providers,
                          selectedProvider: _provider,
                          enabled: !_isImporting,
                          onSelected: (provider) {
                            if (_isImporting) return;
                            setState(() {
                              _provider = provider;
                              _filterGroups();
                            });
                          },
                        ),
                      const SizedBox(height: 4),
                      Text(
                        context.tr('每个目录最近 10 条'),
                        style: Theme.of(context).textTheme.labelSmall?.copyWith(
                          color: tokens.textMuted,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              if (_visibleGroups.isEmpty)
                SliverPadding(
                  padding: const EdgeInsets.fromLTRB(20, 24, 20, 24),
                  sliver: SliverToBoxAdapter(
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(
                          context.tr(
                            _search.trim().isNotEmpty
                                ? '没有匹配的会话'
                                : _provider != null
                                ? '当前列表中没有此来源的会话'
                                : '当前没有可导入的已有会话。',
                          ),
                        ),
                        const SizedBox(height: 8),
                        if (_search.isNotEmpty)
                          TextButton(
                            onPressed: _clearSearch,
                            child: Text(context.tr('清除搜索')),
                          )
                        else
                          TextButton(
                            onPressed: () => showImportableThreadSources(
                              context,
                              widget.sources,
                            ),
                            child: Text(context.tr('查看来源状态')),
                          ),
                      ],
                    ),
                  ),
                )
              else
                SliverPadding(
                  padding: const EdgeInsets.fromLTRB(8, 0, 8, 16),
                  sliver: SliverList.separated(
                    itemCount: _visibleGroups.length,
                    separatorBuilder: (_, _) => const SizedBox(height: 4),
                    itemBuilder: (context, index) {
                      final group = _visibleGroups[index];
                      return ImportableThreadGroup(
                        key: ValueKey(
                          'importable-${group.workspacePath}-$_provider-${_search.trim()}',
                        ),
                        group: group,
                        expanded:
                            _filtering ||
                            _expandedPaths.contains(group.workspacePath),
                        importingThread: _importingThread,
                        importJob: _importJob,
                        onImport: _importThread,
                        onExpansionChanged: (expanded) => setState(() {
                          if (expanded) {
                            _expandedPaths.add(group.workspacePath);
                          } else {
                            _expandedPaths.remove(group.workspacePath);
                          }
                        }),
                      );
                    },
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }

  Future<void> _importThread(ImportableThreadModel thread) async {
    if (_isImporting) return;
    final onImport = widget.onImport;
    if (onImport == null) {
      Navigator.of(context).pop(thread);
      return;
    }
    setState(() {
      _importingThread = thread;
      _importJob = null;
    });
    try {
      final session = await onImport(thread, (job) {
        if (!mounted || !identical(_importingThread, thread)) return;
        setState(() => _importJob = job);
      });
      if (mounted) Navigator.of(context).pop(session);
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _importingThread = null;
        _importJob = null;
      });
      await showDialog<void>(
        context: context,
        builder: (context) => AppDialog(
          title: Text(context.tr('导入失败')),
          content: SelectableText(
            error.toString().replaceFirst('Exception: ', ''),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.of(context).pop(),
              child: Text(context.tr('关闭')),
            ),
          ],
        ),
      );
    }
  }
}
