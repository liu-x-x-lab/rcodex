/// 两端共用演示地址识别，实际演示数据源由移动端注入。
abstract final class DemoIdentity {
  static const demoBaseUrl = 'demo://local';
  static const demoNamespaceId = 'ns_demo_local';

  static bool isDemoBaseUrl(String? raw) =>
      raw?.trim().toLowerCase().startsWith('demo://') ?? false;

  static bool isDemoNamespaceId(String? id) => id?.trim() == demoNamespaceId;
}
