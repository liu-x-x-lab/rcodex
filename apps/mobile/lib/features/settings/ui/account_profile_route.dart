part of 'account_profile_sheets_view.dart';

Future<AccountProfileModel?> openAccountProfile(
  BuildContext context, {
  required AuthConfig config,
  required AccountProfileModel initialProfile,
  String? namespaceId,
  GatewayApi gatewayApi = const GatewayApi(),
  BotAvatarCacheService? cacheService,
  AccountProfileStore? store,
  AccountAlbumImagePicker? pickAlbumImage,
  LeaderboardRepository? leaderboardRepository,
  LeaderboardAvatarService? leaderboardAvatarService,
}) {
  final deps = AppScope.read(context);
  final scopedDeps = context
      .getInheritedWidgetOfExactType<AppScope>()
      ?.dependencies;
  return AppRouter.pushPage<AccountProfileModel>(
    context,
    (_) => AccountProfileScreen(
      config: config,
      initialProfile: initialProfile,
      namespaceId: namespaceId,
      gatewayApi: gatewayApi,
      cacheService: cacheService ?? deps.botAvatarCache,
      store: store ?? deps.accountProfile,
      pickAlbumImage: pickAlbumImage,
      leaderboardRepository:
          leaderboardRepository ?? scopedDeps?.leaderboardRepository,
      leaderboardAvatarService:
          leaderboardAvatarService ?? scopedDeps?.leaderboardAvatarService,
    ),
  );
}
