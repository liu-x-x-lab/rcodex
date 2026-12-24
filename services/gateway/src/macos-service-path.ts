import path from "node:path";

/** launchd 不加载交互式 shell 的 NVM 环境；检测 CLI 与执行其 env node 脚本须使用同一 PATH。 */
export function macServicePath(currentPath: string | undefined, nodeExecutable: string): string {
  const inherited = currentPath || "/usr/bin:/bin:/usr/sbin:/sbin";
  const nodeBin = path.posix.dirname(nodeExecutable);
  // 保留管理员已有的查找顺序，只补当前服务实际使用的 Node 目录。
  return inherited.split(":").includes(nodeBin) ? inherited : `${inherited}:${nodeBin}`;
}
