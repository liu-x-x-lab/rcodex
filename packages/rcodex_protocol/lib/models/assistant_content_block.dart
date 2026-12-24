sealed class AssistantContentBlockModel {
  const AssistantContentBlockModel();

  static List<AssistantContentBlockModel> parseList(Object? value) {
    if (value is! List) {
      return const [];
    }

    final blocks = <AssistantContentBlockModel>[];
    var visualizationCount = 0;
    for (final rawBlock in value) {
      if (rawBlock is! Map) {
        continue;
      }
      final block = rawBlock.cast<dynamic, dynamic>();
      final type = block['type']?.toString();
      if (type == 'markdown') {
        final text = block['text']?.toString() ?? '';
        if (text.isNotEmpty) {
          blocks.add(AssistantMarkdownBlockModel(text));
        }
        continue;
      }
      if (type != 'inline-visualization' || visualizationCount >= 4) {
        continue;
      }

      final file = _normalizeVisualizationPath(block['file']?.toString());
      if (file == null) {
        continue;
      }
      final fallbackName = file.split('/').last;
      final rawDisplayName = block['displayName']?.toString().trim() ?? '';
      final displayName = rawDisplayName.isEmpty
          ? fallbackName
          : rawDisplayName;
      blocks.add(
        AssistantInlineVisualizationBlockModel(
          file: file,
          displayName: displayName.length > 160
              ? displayName.substring(0, 160)
              : displayName,
        ),
      );
      visualizationCount += 1;
    }

    if (!blocks.any(
      (block) => block is AssistantInlineVisualizationBlockModel,
    )) {
      return const [];
    }
    return List.unmodifiable(blocks);
  }

  static String? _normalizeVisualizationPath(String? value) {
    final normalized = (value ?? '').trim().replaceAll('\\', '/');
    if (normalized.isEmpty ||
        normalized.length > 512 ||
        normalized.startsWith('/') ||
        RegExp(r'^[a-zA-Z]:/').hasMatch(normalized) ||
        normalized.contains('\u0000') ||
        normalized.split('/').contains('..') ||
        !normalized.toLowerCase().endsWith('.html')) {
      return null;
    }
    final cleaned = normalized
        .split('/')
        .where((part) => part.isNotEmpty && part != '.')
        .join('/');
    return cleaned.isEmpty ? null : cleaned;
  }
}

final class AssistantMarkdownBlockModel extends AssistantContentBlockModel {
  const AssistantMarkdownBlockModel(this.text);

  final String text;
}

final class AssistantInlineVisualizationBlockModel
    extends AssistantContentBlockModel {
  const AssistantInlineVisualizationBlockModel({
    required this.file,
    required this.displayName,
  });

  final String file;
  final String displayName;
}

class InlineVisualizationDocumentModel {
  const InlineVisualizationDocumentModel({
    required this.html,
    required this.displayName,
  });

  final String html;
  final String displayName;

  factory InlineVisualizationDocumentModel.fromJson(Map<String, dynamic> json) {
    return InlineVisualizationDocumentModel(
      html: json['html']?.toString() ?? '',
      displayName: json['displayName']?.toString() ?? '',
    );
  }
}
