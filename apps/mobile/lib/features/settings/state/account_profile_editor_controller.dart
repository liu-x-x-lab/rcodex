import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:rcodex_protocol/models/leaderboard_honors.dart';
import '../../../features/settings/state/account_image_picker.dart';
import '../../../features/usage/leaderboard/data/leaderboard_avatar_service.dart';
import '../../../features/usage/leaderboard/data/leaderboard_repository.dart';
import '../../../utils/view_controller.dart';
import '../../../l10n/app_text.dart';
import '../../../models/account_profile.dart';
import '../../../models/auth_config.dart';
import '../../../models/taskbot_worklog.dart';
import '../../../services/account_profile_store.dart';
import '../../../services/bot_avatar_cache_service.dart';
import '../../../services/gateway_api.dart';
import '../../../services/gateway_api_exception.dart';
export '../../../services/gateway_api.dart' show GatewayApi;
export '../../../services/account_profile_store.dart' show AccountProfileStore;
export '../../../services/bot_avatar_cache_service.dart'
    show BotAvatarCacheService;

class AccountProfileEditorController extends ViewController {
  AccountProfileEditorController({
    required this.config,
    required this.gatewayApi,
    required this.initialProfile,
    required this.cacheService,
    required this.store,
    required this.pickAlbumImage,
    required this.complete,
    this.namespaceId,
    this.leaderboardRepository,
    this.leaderboardAvatarService,
  });
  final AuthConfig config;
  final GatewayApi gatewayApi;
  final AccountProfileModel initialProfile;
  final BotAvatarCacheService cacheService;
  final AccountProfileStore store;
  final AccountAlbumImagePicker? pickAlbumImage;
  final ValueChanged<AccountProfileModel> complete;
  final String? namespaceId;
  final LeaderboardRepository? leaderboardRepository;
  final LeaderboardAvatarService? leaderboardAvatarService;
  late final controller = TextEditingController(
    text: initialProfile.effectiveDisplayName,
  );
  String? validationError;
  AccountPickedImage? image;
  late AccountProfileModel saved = initialProfile;
  bool get _nameChanged => controller.text.trim() != saved.effectiveDisplayName;
  bool get _presetChanged =>
      selectedPresetId != null &&
      (saved.avatarMode != AccountAvatarMode.preset ||
          selectedPresetId != saved.avatarPresetId);
  bool get dirty => _nameChanged || _presetChanged || image != null;
  @override
  void dispose() {
    controller.dispose();
    super.dispose();
  }

  late AccountProfileModel preview = initialProfile;
  String? selectedPresetId;
  List<TaskBotPresetAvatarModel> presets = const [];
  bool loadingPresets = true;
  bool uploading = false;
  bool saving = false;
  String? error;
  String? presetError;
  void _showError(String message) {
    update(() {
      error = message;
      saving = false;
    });
  }

  void start() {
    selectedPresetId = initialProfile.avatarMode == AccountAvatarMode.preset
        ? initialProfile.avatarPresetId
        : null;
    final cached = cacheService.peekPresetAvatars(config);
    if (cached != null && cached.isNotEmpty) {
      presets = cached;
      loadingPresets = false;
    } else {
      unawaited(loadPresets());
    }
  }

  Future<void> loadPresets({bool forceRefresh = false}) async {
    update(() {
      loadingPresets = true;
      presetError = null;
    });
    try {
      final list = await cacheService.getPresetAvatars(
        config,
        forceRefresh: forceRefresh,
        loader: () => gatewayApi.fetchTaskBotPresetAvatars(config),
      );
      if (!mounted) return;
      update(() {
        presets = list;
        loadingPresets = false;
      });
    } catch (error) {
      if (!mounted) return;
      update(() {
        presetError = error.toString().replaceFirst('Exception: ', '');
        loadingPresets = false;
      });
    }
  }

  Future<void> pickImage({bool camera = false}) async {
    if (uploading || saving) return;
    update(() => uploading = true);
    try {
      final picked = camera
          ? await pickAccountAlbumImage(camera: true)
          : await (pickAlbumImage?.call() ?? pickAccountAlbumImage());
      if (picked == null || !mounted) return;
      final bytes = picked.bytes;
      if (bytes.isEmpty) {
        _showError(AppText.current('无法读取选中的图片文件'));
        return;
      }
      final validationError = validateAccountAvatarUploadBytes(
        bytes,
        fileName: picked.fileName,
      );
      if (validationError != null) {
        _showError(validationError);
        return;
      }

      update(() {
        image = picked;
        selectedPresetId = null;
        error = null;
      });
    } on PlatformException catch (error) {
      if (!mounted) return;
      final msg = error.message?.trim() ?? '';
      _showError(msg.isNotEmpty ? msg : AppText.current('无法读取选中的图片文件'));
    } catch (error) {
      if (!mounted) return;
      _showError(
        error
            .toString()
            .replaceFirst('Bad state: ', '')
            .replaceFirst('Exception: ', ''),
      );
    } finally {
      if (mounted) update(() => uploading = false);
    }
  }

  Future<void> submit() async {
    if (!dirty || saving || uploading) return;
    final error = validateAccountDisplayName(controller.text);
    if (error != null) {
      update(() => validationError = error);
      return;
    }
    update(() {
      saving = true;
      this.error = null;
    });
    try {
      // 上传接口独立生效。先提交资料并记录成功结果，上传失败时保留图片，重试只补未完成部分。
      if (_nameChanged || _presetChanged) {
        saved = await gatewayApi.updateAccountProfile(
          config,
          displayName: _nameChanged ? controller.text.trim() : null,
          avatarPresetId: _presetChanged ? selectedPresetId : null,
        );
        await store.updateProfile(config, saved, supported: true);
      }
      final image = this.image;
      if (image != null) {
        saved = await gatewayApi.uploadAccountAvatar(
          config,
          bytes: image.bytes,
          fileName: image.fileName.isEmpty ? 'avatar.jpg' : image.fileName,
        );
        await cacheService.seedMediaBytes(
          saved.resolvedAvatarMediaPath,
          image.bytes,
        );
        await store.updateProfile(config, saved, supported: true);
        unawaited(_syncLeaderboardAvatarThumbnailInBackground(saved, image.bytes));
      }
      if (mounted) complete(saved);
    } on GatewayApiException catch (error) {
      if (!mounted) return;
      if (error.statusCode == 404) {
        store.markUnsupported(config);
        _showError(AppText.current('当前服务端暂不支持修改个人资料'));

        return;
      }
      update(() => saving = false);
      _showError(error.message);
    } catch (error) {
      if (!mounted) return;
      update(() => saving = false);
      _showError(error.toString().replaceFirst('Exception: ', ''));
    }
  }

  /// 账号自定义头像保存成功后，后台静默同步 96×96 <=32KiB 缩略图至排行榜（仅在已开启匿名统计且公开上榜时触发）。
  /// 失败不撤销账号资料保存，每次 await 后校验身份与 avatarVersion 防止并发覆盖。
  Future<void> _syncLeaderboardAvatarThumbnailInBackground(
    AccountProfileModel uploadedProfile,
    Uint8List sourceBytes,
  ) async {
    final repo = leaderboardRepository;
    final avatarService = leaderboardAvatarService;
    if (repo == null ||
        avatarService == null ||
        config.isDemo ||
        uploadedProfile.avatarMode != AccountAvatarMode.custom) {
      return;
    }

    final idKey = LeaderboardRepository.identityKey(
      namespaceId: namespaceId ?? '',
      config: config,
    );
    final initialWriteGen = repo.currentWriteGeneration(idKey);

    bool isStillCurrent() {
      final latest = store.profileFor(config);
      return latest.username == uploadedProfile.username &&
          latest.avatarVersion == uploadedProfile.avatarVersion &&
          latest.avatarMode == AccountAvatarMode.custom &&
          repo.currentWriteGeneration(idKey) == initialWriteGen;
    }

    if (!isStillCurrent()) return;

    try {
      final report = await repo.fetchUsageReport(idKey: idKey, config: config);
      if (!isStillCurrent() || !report.enabled || report.lockedByEnv) return;

      // 直接走带 30s TTL 与 single-flight 的 fetchBoard，禁止读取可能过期的 peekBoard。
      final board = await repo.fetchBoard(
        idKey: idKey,
        config: config,
        period: LeaderboardPeriod.today,
        page: 1,
        forceRefresh: false,
      );
      if (!isStillCurrent() || board.me?.publicOptIn != true) return;

      final result = await avatarService.syncAccountAvatarThumbnail(
        identityKey: idKey,
        config: config,
        profile: uploadedProfile,
        sourceBytes: sourceBytes,
        telemetryEnabled: report.enabled,
        lockedByEnv: report.lockedByEnv,
        isPublicOptIn: board.me?.publicOptIn == true,
        currentRemoteAvatarHash: board.me?.identity.avatarHash,
        isStillCurrent: isStillCurrent,
      );
      if (result.uploaded && isStillCurrent()) {
        repo.notifyAvatarSynced(idKey);
      }
    } catch (_) {
      // 榜单头像同步属于最佳努力后台增强，失败静默忽略，绝不回滚账号资料保存。
    }
  }
}
