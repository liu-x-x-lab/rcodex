import 'package:rcodex_protocol/models/botgroup.dart';

const int kMaxMentionMembers = 256;
const int kMaxMentionResults = 20;

class MentionMemberModel {
  const MentionMemberModel({
    required this.id,
    required this.handle,
    required this.name,
    this.description = '',
  });

  final String id;
  final String handle;
  final String name;
  final String description;

  String get displayName => name.trim().isNotEmpty ? name.trim() : handle;

  factory MentionMemberModel.fromGroupMember(BotGroupMemberModel member) {
    return MentionMemberModel(
      id: member.botId,
      handle: member.handle,
      name: member.name,
      description: member.description,
    );
  }
}

final class MentionIndex {
  MentionIndex({
    Iterable<MentionMemberModel> members = const [],
    this.maxMembers = kMaxMentionMembers,
    this.maxResults = kMaxMentionResults,
  }) : assert(
         maxMembers > 0 && maxMembers <= kMaxMentionMembers,
         maxResults > 0 && maxResults <= kMaxMentionResults,
       ) {
    replace(members);
  }

  final int maxMembers;
  final int maxResults;
  final Map<String, MentionMemberModel> _byToken = {};
  final List<MentionMemberModel> _members = [];

  List<MentionMemberModel> get members => List.unmodifiable(_members);

  factory MentionIndex.fromBotGroup(
    BotGroupModel group, {
    int maxMembers = kMaxMentionMembers,
    int maxResults = kMaxMentionResults,
  }) {
    return MentionIndex(
      members: group.members.map(MentionMemberModel.fromGroupMember),
      maxMembers: maxMembers,
      maxResults: maxResults,
    );
  }

  void replace(Iterable<MentionMemberModel> members) {
    _members.clear();
    _byToken.clear();
    for (final member in members) {
      if (_members.length >= maxMembers) break;
      final id = member.id.trim();
      final handle = _normalizeToken(member.handle);
      if (id.isEmpty || handle.isEmpty || _byToken.containsKey(handle)) {
        continue;
      }
      _members.add(member);
      _byToken[handle] = member;
      final name = _normalizeToken(member.name);
      if (name.isNotEmpty) _byToken.putIfAbsent(name, () => member);
    }
  }

  MentionMemberModel? find(String token) => _byToken[_normalizeToken(token)];

  List<MentionMemberModel> search(String query) {
    final normalized = _normalizeToken(query);
    if (normalized.isEmpty)
      return members.take(maxResults).toList(growable: false);
    final result = <MentionMemberModel>[];
    for (final member in _members) {
      final handle = _normalizeToken(member.handle);
      final name = _normalizeToken(member.name);
      if (handle.contains(normalized) || name.contains(normalized)) {
        result.add(member);
        if (result.length >= maxResults) break;
      }
    }
    return List.unmodifiable(result);
  }
}

String _normalizeToken(String value) =>
    value.trim().replaceFirst(RegExp(r'^@+'), '').toLowerCase();
