import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/generated_chat_image.dart';
import 'package:remote_vibecoding_mobile/services/session_mapper/session_event_text_helpers.dart';

void main() {
  test('提取推理正文优先于摘要，忽略空段并限制每组最多 32 项', () {
    expect(
      extractReasoningItemText({
        'text': [
          ' ',
          {'text': ' 正文 '},
          '第二段',
        ],
        'summary': '摘要',
      }),
      '正文\n\n第二段',
    );
    expect(extractReasoningItemText({'text': ' ', 'summary': ' 回退 '}), '回退');
    expect(
      extractReasoningItemText({
        'content': List.filled(40, '段落'),
      }).split('\n\n'),
      hasLength(32),
    );
  });
  test('结构化错误按优先级递归取首条有效内容', () {
    expect(
      readStructuredEventText({
        'message': ' ',
        'error': [
          null,
          {
            'item': {'text': ' 失败 '},
          },
        ],
        'status': 'ignored',
      }),
      '失败',
    );
    expect(readStructuredEventText({'unknown': true}), isEmpty);
  });
  test('命令摘要去包装、合并空白并保留截断标记', () {
    const command = "/bin/bash -lc 'git  status\n --short'";
    expect(summarizeCommand(command), 'git status --short');
    expect(classifyCommandTag(command), 'Git');
    expect(classifyCommandTag('CURL -I example.com'), 'Curl');
    expect(summarizeCommand('a' * 57), "${'a' * 53}...");
  });
  test('生成图同哈希替换保序，无哈希按路径去重并忽略无标识项', () {
    GeneratedChatImageModel image(String hash, String path) =>
        GeneratedChatImageModel.fromPayload({
          'sha256': hash,
          'relativePath': path,
        });
    final fresh = image('abc', 'new'), fallback = image('', 'file');
    final result = mergeGeneratedImages(
      [image('abc', 'old'), image('', 'file')],
      [fresh, fallback, image('', '')],
    );
    expect(result, [fresh, fallback]);
    expect(() => result.clear(), throwsUnsupportedError);
  });
  test('仅显式截断及旧版固定长度截断保留流式全文', () {
    final prefix = 'a' * 4000;
    expect(completedAssistantText('abcdef', 'abc', true), 'abcdef');
    expect(completedAssistantText('abcdef', 'abc'), 'abc');
    expect(completedAssistantText('${prefix}bc', '$prefix…'), '${prefix}bc');
    expect(completedAssistantText('${prefix}b', '$prefix…'), '$prefix…');
    expect(completedAssistantText('abcdef', 'abc…'), 'abc…');
  });
}
