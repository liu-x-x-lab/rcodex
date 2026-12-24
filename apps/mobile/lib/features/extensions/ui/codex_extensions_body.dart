part of '../../../screens/codex_extensions_screen.dart';

extension _ExtensionsBody on _CodexExtensionsScreenState {
  Widget _buildBody({
    required bool compact,
    required double horizontalPadding,
    required String? categoryError,
  }) {
    if (_c.sourcesLoading && _c.sources.isEmpty) {
      return const ExtensionListLoading();
    }
    if (_c.sourcesError != null && _c.sources.isEmpty) {
      return ExtensionListFailure(
        message: _c.sourcesError!,
        onRetry: () => unawaited(_c.loadSources(refresh: true)),
      );
    }
    final source = _c.selectedSource;
    final category = _c.selectedCategory;
    if (source == null || category == null) {
      return ExtensionListEmpty(
        title: context.tr('当前没有可用的扩展来源'),
        icon: Icons.extension_off_outlined,
      );
    }

    return SafeArea(
      child: NestedScrollView(
        headerSliverBuilder: (context, innerBoxIsScrolled) => [
          SliverList.list(
            children: [
              Padding(
                padding: EdgeInsets.fromLTRB(
                  horizontalPadding,
                  compact ? 12 : 18,
                  horizontalPadding,
                  10,
                ),
                child: ExtensionSourceSelector(
                  sources: _c.sources,
                  selectedSourceId: source.sourceId,
                  onSelected: _c.selectSource,
                ),
              ),
              if (_c.sourcesError != null)
                Padding(
                  padding: EdgeInsets.fromLTRB(
                    horizontalPadding,
                    0,
                    horizontalPadding,
                    10,
                  ),
                  child: SettingsNotice(
                    message: _c.sourcesError!,
                    tone: SettingsNoticeTone.warning,
                  ),
                ),
              if (source.statusMessage != null)
                Padding(
                  padding: EdgeInsets.fromLTRB(
                    horizontalPadding,
                    0,
                    horizontalPadding,
                    10,
                  ),
                  child: SettingsNotice(
                    message: source.statusMessage!,
                    tone:
                        source.availability ==
                            ExtensionSourceAvailability.available
                        ? SettingsNoticeTone.info
                        : SettingsNoticeTone.warning,
                  ),
                ),
              Padding(
                padding: EdgeInsets.fromLTRB(
                  horizontalPadding,
                  0,
                  horizontalPadding,
                  10,
                ),
                child: ExtensionCategoryBar(
                  categories: source.categories,
                  selected: category.id,
                  onSelected: _c.selectCategory,
                ),
              ),
              Padding(
                padding: EdgeInsets.fromLTRB(
                  horizontalPadding,
                  0,
                  horizontalPadding,
                  10,
                ),
                child: TextField(
                  scrollPadding: const EdgeInsets.only(bottom: 72),
                  onChanged: _c.setQuery,
                  decoration: InputDecoration(
                    hintText: context.tr('搜索扩展'),
                    prefixIcon: const Icon(Icons.search_rounded),
                    isDense: true,
                  ),
                ),
              ),
              if (categoryError != null && _c.hasCurrentItems())
                Padding(
                  padding: EdgeInsets.fromLTRB(
                    horizontalPadding,
                    0,
                    horizontalPadding,
                    10,
                  ),
                  child: SettingsNotice(
                    message: categoryError,
                    tone: SettingsNoticeTone.warning,
                  ),
                ),
            ],
          ),
        ],
        body: Padding(
          padding: EdgeInsets.fromLTRB(
            horizontalPadding,
            0,
            horizontalPadding,
            24,
          ),
          child: _buildCategoryBody(categoryError),
        ),
      ),
    );
  }

  Widget _buildCategoryBody(String? categoryError) {
    final source = _c.selectedSource;
    final category = _c.selectedCategory;
    if (source == null || category == null) {
      return ExtensionListEmpty(
        title: context.tr('当前没有可用的扩展来源'),
        icon: Icons.extension_off_outlined,
      );
    }
    if (_c.currentCategoryLoading() && !_c.hasCurrentItems()) {
      return const ExtensionListLoading();
    }
    if (categoryError != null && !_c.hasCurrentItems()) {
      return ExtensionListFailure(
        message: categoryError,
        onRetry: () => unawaited(_c.loadSelectedCategory(refresh: true)),
      );
    }
    if (!source.isCodex) {
      final result =
          _c.runtimeResults[_c.runtimeCacheKey(source.sourceId, category.id)];
      if (result == null) {
        return const ExtensionListLoading();
      }
      return RuntimeExtensionListView(
        items: result.items,
        query: _c.query,
        category: category,
        statusMessage:
            result.statusMessage ?? category.reason ?? source.statusMessage,
      );
    }
    return switch (category.id) {
      'skills' => SkillListView(
        items: _c.skills,
        query: _c.query,
        updatingIds: _c.updatingSkillIds,
        onChanged: (skill, enabled) =>
            unawaited(_c.setSkillEnabled(skill, enabled)),
      ),
      'plugins' => PluginListView(
        items: _c.plugins,
        query: _c.query,
        updatingIds: _c.updatingPluginIds,
        onToggleInstalled: (plugin) => unawaited(_c.togglePlugin(plugin)),
      ),
      'apps' => AppListView(
        items: _c.apps,
        query: _c.query,
        supported: _c.appsSupported,
        accountType: _c.appsAccountType,
        emptyReason: _c.appsEmptyReason,
        onOpenConnection: (app) => unawaited(_c.openAppConnection(app)),
      ),
      'mcp' => McpListView(
        items: _c.mcpServers,
        query: _c.query,
        connectingNames: _c.connectingMcpNames,
        onConnect: (server) => unawaited(_c.connectMcp(server)),
      ),
      'hooks' => HookListView(items: _c.hooks, query: _c.query),
      _ => ExtensionListEmpty(
        title: context.tr('当前运行时不支持这个扩展分类'),
        icon: extensionCategoryIcon(category.id),
      ),
    };
  }
}
