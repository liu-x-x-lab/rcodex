part of 'account_profile_sheets_view.dart';

Future<AccountProfileModel?> openAccountProfile(
  BuildContext context, {
  required AuthConfig config,
  required AccountProfileModel initialProfile,
  GatewayApi gatewayApi = const GatewayApi(),
  BotAvatarCacheService? cacheService,
  AccountProfileStore? store,
  AccountAlbumImagePicker? pickAlbumImage,
}) {
  final deps = AppScope.read(context);
  return AppRouter.pushPage<AccountProfileModel>(
    context,
    (_) => AccountProfileScreen(
      config: config,
      initialProfile: initialProfile,
      gatewayApi: gatewayApi,
      cacheService: cacheService ?? deps.botAvatarCache,
      store: store ?? deps.accountProfile,
      pickAlbumImage: pickAlbumImage,
    ),
  );
}
