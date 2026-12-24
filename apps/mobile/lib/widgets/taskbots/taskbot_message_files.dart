part of 'taskbot_attachment_cards.dart';

/// 正文下方的附件与改动列表共享同一智能体和连接配置。
class TaskBotMessageFiles extends StatelessWidget {
  const TaskBotMessageFiles({
    super.key,
    required this.msg,
    required this.botId,
    required this.config,
    required this.namespaceId,
    required this.gatewayApi,
  });
  final TaskBotChatMessage msg;
  final String botId;
  final AuthConfig config;
  final String? namespaceId;
  final GatewayApi gatewayApi;
  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    mainAxisSize: MainAxisSize.min,
    children: [
      if (msg.attachments.isNotEmpty)
        Padding(
          padding: EdgeInsets.only(left: msg.isUser ? 0 : 30),
          child: TaskBotMessageAttachments(
            botId: botId,
            attachments: msg.attachments,
            alignEnd: msg.isUser,
            gatewayConfig: config,
            namespaceId: namespaceId,
            gatewayApi: gatewayApi,
          ),
        ),
      if (msg.changedFiles.isNotEmpty)
        Padding(
          padding: const EdgeInsets.only(left: 30, top: 8),
          child: ChangedFilesCard(
            key: ValueKey(msg.id),
            files: msg.changedFiles,
            onOpenFile: (rowContext, path) => openTaskBotFileByHref(
              rowContext,
              path,
              botId: botId,
              config: config,
              namespaceId: namespaceId,
              gatewayApi: gatewayApi,
            ),
          ),
        ),
    ],
  );
}
