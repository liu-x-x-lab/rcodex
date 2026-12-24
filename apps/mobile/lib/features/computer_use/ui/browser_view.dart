import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../../../l10n/app_text.dart';
import '../data/browser_api.dart';
import '../state/browser_controller.dart';
import 'browser_canvas.dart';
import 'secure_input.dart';

String? reasonLabel(String? reason) => switch (reason) {
  '需要登录' || '需要身份验证' || '需要验证码' || '需要确认付款' || '需要确认下载' || '等待接管' => reason,
  'login' => '需要登录',
  'captcha' => '需要验证',
  'mfa' => '需要验证码',
  'payment' => '需要确认支付',
  'download' => '需要确认下载',
  _ => null,
};

class BrowserView extends StatefulWidget {
  const BrowserView({
    super.key,
    required this.owner,
    required this.split,
    this.toggle,
  });
  final BrowserController owner;
  final bool split;
  final VoidCallback? toggle;
  @override
  State<BrowserView> createState() => _BrowserViewState();
}

class _BrowserViewState extends State<BrowserView> {
  final address = TextEditingController();
  BrowserController get c => widget.owner;
  bool scroll = false, typing = false, private = false, rotated = false;
  String? invalid;
  @override
  void initState() {
    super.initState();
    c.addListener(check);
  }

  void check() {
    if (!c.control || c.paused) {
      typing = false;
      scroll = false;
    }
    if (c.paused) address.clear();
  }

  @override
  void dispose() {
    c.removeListener(check);
    address.dispose();
    if (rotated) SystemChrome.setPreferredOrientations([]);
    super.dispose();
  }

  Future<void> confirm(bool stop) async {
    final task = c.id;
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(ctx.tr(stop ? '停止浏览器任务' : '清空登录状态')),
        content: Text(
          ctx.tr(stop ? '停止后当前网页进度将结束，确认继续？' : '此智能体保存的网站登录状态将被清除，确认继续？'),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: Text(ctx.tr('取消')),
          ),
          TextButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: Text(ctx.tr('确认')),
          ),
        ],
      ),
    );
    if (mounted && ok == true && task == c.id) {
      if (stop) {
        await c.finish(stop: true);
      } else {
        await c.clearProfile();
      }
    }
  }

  Widget startView() => Center(
    child: SingleChildScrollView(
      padding: const EdgeInsets.all(20),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 460),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Icon(Icons.language, size: 46),
            const SizedBox(height: 18),
            TextField(
              controller: address,
              autocorrect: false,
              enableSuggestions: false,
              keyboardType: TextInputType.url,
              decoration: InputDecoration(
                hintText: context.tr('输入网址或留空'),
                errorText: invalid == null ? null : context.tr(invalid!),
                border: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(26),
                ),
              ),
            ),
            if (c.profile)
              SwitchListTile(
                title: Text(context.tr('无痕浏览')),
                value: private,
                onChanged: (v) => setState(() => private = v),
              ),
            const SizedBox(height: 12),
            FilledButton(
              onPressed: c.busy
                  ? null
                  : () {
                      try {
                        final url = initialUrl(address.text);
                        setState(() => invalid = null);
                        c.start(url, private);
                      } on FormatException {
                        setState(() => invalid = '请输入有效的网页地址');
                      }
                    },
              child: Text(context.tr('打开浏览器')),
            ),
            if (c.profile)
              TextButton(
                onPressed: c.busy ? null : () => confirm(false),
                child: Text(context.tr('清空登录状态')),
              ),
          ],
        ),
      ),
    ),
  );
  Widget header() => Row(
    children: [
      IconButton(
        tooltip: context.tr('收起'),
        onPressed: c.collapse,
        icon: const Icon(Icons.arrow_back),
      ),
      Flexible(
        child: Text(
          context.tr(switch (c.status) {
            'waiting_user' => '待接管',
            'user_control' => '人工接管中',
            'agent_running' => '运行中',
            'starting' || 'created' => '正在准备浏览器…',
            _ => '浏览器',
          }),
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
        ),
      ),
      if (c.incognito &&
          c.active &&
          MediaQuery.orientationOf(context) != Orientation.landscape)
        Text(context.tr("无痕浏览"), style: Theme.of(context).textTheme.labelSmall),
      if (widget.toggle != null)
        IconButton(
          onPressed: widget.toggle,
          icon: Icon(widget.split ? Icons.fullscreen : Icons.vertical_split),
        )
      else
        IconButton(
          onPressed: () {
            setState(() => rotated = !rotated);
            SystemChrome.setPreferredOrientations(
              rotated
                  ? [
                      DeviceOrientation.landscapeLeft,
                      DeviceOrientation.landscapeRight,
                    ]
                  : [],
            );
          },
          icon: const Icon(Icons.screen_rotation),
        ),
      if (c.active)
        PopupMenuButton<bool>(
          enabled: !c.busy,
          onSelected: confirm,
          itemBuilder: (ctx) => [
            PopupMenuItem(value: true, child: Text(ctx.tr('停止浏览器'))),
          ],
        ),
    ],
  );
  Widget actions() => SingleChildScrollView(
    scrollDirection: Axis.horizontal,
    child: Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        if (c.disconnected)
          FilledButton(
            onPressed: c.busy ? null : c.watch,
            child: Text(context.tr('重新连接')),
          )
        else if (c.control) ...[
          TextButton.icon(
            onPressed: () => setState(() => scroll = !scroll),
            icon: Icon(scroll ? Icons.swipe_vertical : Icons.touch_app),
            label: Text(context.tr(scroll ? '滚动' : '点按')),
          ),
          IconButton(
            tooltip: context.tr('输入'),
            onPressed: () => setState(() => typing = true),
            icon: const Icon(Icons.keyboard),
          ),
          FilledButton(
            onPressed: c.busy || c.locked ? null : () => c.finish(),
            child: Text(context.tr('交还智能体')),
          ),
        ] else
          FilledButton(
            onPressed:
                c.busy || !{'agent_running', 'waiting_user'}.contains(c.status)
                ? null
                : c.takeover,
            style: c.status == 'waiting_user'
                ? FilledButton.styleFrom(
                    backgroundColor:
                        Theme.of(context).brightness == Brightness.dark
                        ? const Color(0xfffbbf24)
                        : const Color(0xff9a4d05),
                    foregroundColor:
                        Theme.of(context).brightness == Brightness.dark
                        ? const Color(0xff181816)
                        : Colors.white,
                  )
                : null,
            child: Text(context.tr(c.error != null ? '重试接管' : '接管操作')),
          ),
      ],
    ),
  );
  @override
  Widget build(BuildContext context) {
    final land =
        !widget.split &&
        MediaQuery.orientationOf(context) == Orientation.landscape &&
        c.active;
    final input = typing && c.control;
    final message = c.stream?.slow == true ? '操作响应较慢，请稍后再试' : c.error;
    return Scaffold(
      body: SafeArea(
        child: Column(
          children: [
            if (!land) SizedBox(height: 46, child: header()),
            if (c.busy || c.locked) const LinearProgressIndicator(minHeight: 2),
            if (message != null)
              Text(
                context.tr(message),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
              ),
            Expanded(
              child: !c.active
                  ? c.id == null
                        ? startView()
                        : Center(
                            child: Column(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Text(
                                  context.tr(
                                    c.status == 'failed'
                                        ? '浏览器任务失败'
                                        : '本次浏览器任务已结束',
                                  ),
                                ),
                                if (reasonLabel(c.reason) != null)
                                  Text(context.tr(reasonLabel(c.reason)!)),
                                FilledButton(
                                  onPressed: () {
                                    c.id = null;
                                    c.status = null;
                                    c.error = null;
                                    c.update();
                                  },
                                  child: Text(
                                    context.tr(
                                      c.status == 'failed' ? '重新打开' : '打开新页面',
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          )
                  : Stack(
                      fit: StackFit.expand,
                      children: [
                        ColoredBox(
                          color: const Color(0xff222220),
                          child: BrowserCanvas(
                            key: ValueKey(c.id),
                            owner: c,
                            scroll: scroll,
                          ),
                        ),
                        if (land && !input) ...[
                          Positioned(
                            top: 4,
                            left: 6,
                            child: Material(
                              borderRadius: BorderRadius.circular(24),
                              child: SizedBox(
                                width: 204,
                                height: 44,
                                child: header(),
                              ),
                            ),
                          ),
                          Positioned(
                            bottom: 4,
                            right: 6,
                            child: Material(
                              borderRadius: BorderRadius.circular(24),
                              child: actions(),
                            ),
                          ),
                        ],
                      ],
                    ),
            ),
            if (input)
              SecureInput(
                key: ValueKey(c.lease?.id),
                owner: c,
                close: () => setState(() => typing = false),
                landscape: land,
              )
            else if (!land && c.active)
              actions(),
          ],
        ),
      ),
    );
  }
}
