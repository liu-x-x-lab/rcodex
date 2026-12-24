import '../features/workspace/state/inline_visualization_controller.dart';
import '../widgets/target_controller_state.dart';
import 'package:flutter/material.dart';
import 'package:webview_flutter/webview_flutter.dart';

import '../widgets/app_floating_app_bar.dart';
import '../widgets/app_floating_scaffold.dart';
import '../l10n/app_text.dart';
import '../models/assistant_content_block.dart';
import '../models/auth_config.dart';

export '../features/workspace/state/inline_visualization_controller.dart'
    show InlineVisualizationNavigationPolicy;

class InlineVisualizationScreen extends StatefulWidget {
  const InlineVisualizationScreen({
    super.key,
    required this.config,
    required this.sessionId,
    required this.block,
    this.gatewayApi = const GatewayApi(),
  });

  final AuthConfig config;
  final String sessionId;
  final AssistantInlineVisualizationBlockModel block;
  final GatewayApi gatewayApi;

  @override
  State<InlineVisualizationScreen> createState() =>
      _InlineVisualizationScreenState();
}

class _InlineVisualizationScreenState extends State<InlineVisualizationScreen>
    with
        TargetControllerState<
          InlineVisualizationScreen,
          InlineVisualizationController
        > {
  InlineVisualizationController get c => controller;
  @override
  Object identityOf(InlineVisualizationScreen page) =>
      (page.config, page.gatewayApi, page.sessionId, page.block.file);
  @override
  InlineVisualizationController createController() =>
      InlineVisualizationController(
        config: widget.config,
        gatewayApi: widget.gatewayApi,
        sessionId: widget.sessionId,
        file: widget.block.file,
      );
  @override
  Widget buildPage(BuildContext context, InlineVisualizationController c) {
    return AppFloatingScaffold(
      appBar: AppFloatingAppBar(
        title: Text(
          widget.block.displayName,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
        ),
        actions: [
          IconButton(
            onPressed: c.isLoading ? null : c.loadVisualization,
            tooltip: context.tr('重新加载'),
            icon: const Icon(Icons.refresh_rounded),
          ),
        ],
      ),
      body: SafeArea(child: _buildBody(context)),
    );
  }

  Widget _buildBody(BuildContext context) {
    if (c.errorMessage != null) {
      return Center(
        child: SingleChildScrollView(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 420),
            child: Padding(
              padding: const EdgeInsets.all(24),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(
                    Icons.web_asset_off_rounded,
                    size: 42,
                    color: Theme.of(context).colorScheme.error,
                  ),
                  const SizedBox(height: 14),
                  Text(
                    c.errorMessage!,
                    textAlign: TextAlign.center,
                    style: Theme.of(context).textTheme.bodyMedium,
                  ),
                  const SizedBox(height: 16),
                  FilledButton.icon(
                    onPressed: c.loadVisualization,
                    icon: const Icon(Icons.refresh_rounded),
                    label: Text(context.tr('重试')),
                  ),
                ],
              ),
            ),
          ),
        ),
      );
    }

    final controller = c.webView;
    if (controller == null) {
      return Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const CircularProgressIndicator(),
            const SizedBox(height: 14),
            Text(context.tr('正在加载可视化预览')),
          ],
        ),
      );
    }

    return Stack(
      children: [
        Positioned.fill(child: WebViewWidget(controller: controller)),
        if (c.isLoading || c.progress < 100)
          Align(
            alignment: Alignment.topCenter,
            child: LinearProgressIndicator(value: c.progress / 100),
          ),
      ],
    );
  }
}
