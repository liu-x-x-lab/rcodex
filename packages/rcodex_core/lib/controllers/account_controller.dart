import 'dart:typed_data';

import 'package:rcodex_protocol/models/account_profile.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';

import 'controller_types.dart';

class AccountState {
  const AccountState({
    this.profile,
    this.loading = false,
    this.saving = false,
    this.error,
  });

  final AccountProfileModel? profile;
  final bool loading;
  final bool saving;
  final Object? error;

  AccountState copyWith({
    Object? profile = _unchanged,
    bool? loading,
    bool? saving,
    Object? error = _unchanged,
  }) {
    return AccountState(
      profile: identical(profile, _unchanged)
          ? this.profile
          : profile as AccountProfileModel?,
      loading: loading ?? this.loading,
      saving: saving ?? this.saving,
      error: identical(error, _unchanged) ? this.error : error,
    );
  }
}

final class AccountController {
  AccountController({required this.api, required this.config, this.onChanged});

  final GatewayApi api;
  final AuthConfig config;
  final CoreStateListener<AccountState>? onChanged;

  AccountState _state = const AccountState();
  int _generation = 0;
  bool _disposed = false;

  AccountState get state => _state;

  Future<AccountProfileModel> load() async {
    final generation = ++_generation;
    _setState(_state.copyWith(loading: true, error: null));
    try {
      final profile = await api.fetchAccountProfile(config);
      if (_isCurrent(generation)) {
        _setState(_state.copyWith(profile: profile, loading: false));
      }
      return profile;
    } catch (error) {
      if (_isCurrent(generation)) {
        _setState(_state.copyWith(loading: false, error: error));
      }
      rethrow;
    }
  }

  Future<AccountProfileModel> update({
    String? displayName,
    String? avatarPresetId,
  }) async {
    final generation = ++_generation;
    _setState(_state.copyWith(saving: true, error: null));
    try {
      final profile = await api.updateAccountProfile(
        config,
        displayName: displayName,
        avatarPresetId: avatarPresetId,
      );
      if (_isCurrent(generation)) {
        _setState(_state.copyWith(profile: profile, saving: false));
      }
      return profile;
    } catch (error) {
      if (_isCurrent(generation)) {
        _setState(_state.copyWith(saving: false, error: error));
      }
      rethrow;
    }
  }

  Future<AccountProfileModel> uploadAvatar(
    Uint8List bytes, {
    String fileName = 'avatar.png',
  }) async {
    if (bytes.length > kMaxAccountAvatarBytes) {
      throw ArgumentError.value(bytes.length, 'bytes', '头像不能超过 2 MiB');
    }
    final generation = ++_generation;
    _setState(_state.copyWith(saving: true, error: null));
    try {
      final profile = await api.uploadAccountAvatar(
        config,
        bytes: bytes,
        fileName: fileName,
      );
      if (_isCurrent(generation)) {
        _setState(_state.copyWith(profile: profile, saving: false));
      }
      return profile;
    } catch (error) {
      if (_isCurrent(generation)) {
        _setState(_state.copyWith(saving: false, error: error));
      }
      rethrow;
    }
  }

  void dispose() {
    _disposed = true;
    _generation += 1;
  }

  bool _isCurrent(int generation) => !_disposed && generation == _generation;

  void _setState(AccountState next) {
    if (_disposed) return;
    _state = next;
    onChanged?.call(next);
  }
}

const Object _unchanged = Object();
