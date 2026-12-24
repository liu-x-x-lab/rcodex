import 'package:flutter/material.dart';

import '../features/session_detail/state/conversation_access.dart';
import '../models/assistant_content_block.dart';
import '../models/auth_config.dart';
import '../models/chat_message.dart';
import 'inline_visualization_card.dart';
import 'markdown_message_content.dart';

class AssistantMessageContent extends StatelessWidget {
  const AssistantMessageContent({
    super.key,
    required this.message,
    required this.foregroundColor,
    required this.codeBackgroundColor,
    required this.quoteAccentColor,
    this.gatewayConfig,
    this.sessionId,
    this.namespaceId = '',
    this.gatewayApi = const GatewayApi(),
  });

  final ChatMessageModel message;
  final Color foregroundColor;
  final Color codeBackgroundColor;
  final Color quoteAccentColor;
  final AuthConfig? gatewayConfig;
  final String? sessionId;
  final String namespaceId;
  final GatewayApi gatewayApi;

  @override
  Widget build(BuildContext context) {
    if (message.contentBlocks.isEmpty) {
      return _markdown(message.text);
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (var index = 0; index < message.contentBlocks.length; index++) ...[
          if (index > 0) const SizedBox(height: 12),
          _buildBlock(message.contentBlocks[index]),
        ],
      ],
    );
  }

  Widget _buildBlock(AssistantContentBlockModel block) {
    return switch (block) {
      AssistantMarkdownBlockModel(:final text) => _markdown(text),
      AssistantInlineVisualizationBlockModel() => InlineVisualizationCard(
        block: block,
        config: gatewayConfig,
        sessionId: sessionId,
        gatewayApi: gatewayApi,
      ),
    };
  }

  Widget _markdown(String text) {
    return MarkdownMessageContent(
      text: text,
      allowHtmlPreview:
          message.isAssistant && message.isComplete && !message.isTextTruncated,
      foregroundColor: foregroundColor,
      codeBackgroundColor: codeBackgroundColor,
      quoteAccentColor: quoteAccentColor,
      gatewayConfig: gatewayConfig,
      sessionId: sessionId,
      namespaceId: namespaceId,
      gatewayApi: gatewayApi,
    );
  }
}
