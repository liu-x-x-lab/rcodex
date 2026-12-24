import { UserPluginSecretStore, redactSecrets } from "../user-plugins/secret-store.js";

export const SKILL_CENTER_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export { redactSecrets };

/**
 * 独立技能中心凭据加密存储（AES-256-GCM + 独立 `.master.key`，隔离存放在 `<skillCenterStateDir>/secrets/<mcpId>.enc.json`）。
 */
export class SkillCenterSecretStore {
  private readonly inner: UserPluginSecretStore;

  constructor(readonly stateDir: string) {
    this.inner = new UserPluginSecretStore(stateDir, SKILL_CENTER_ID_RE);
  }

  getSecrets(mcpId: string): Promise<Record<string, string>> {
    return this.inner.getSecrets(mcpId);
  }

  getConfiguredSecretKeys(mcpId: string): Promise<string[]> {
    return this.inner.getConfiguredSecretKeys(mcpId);
  }

  updateSecrets(
    mcpId: string,
    patch: Record<string, string | null | undefined>,
    clearKeys: string[] = [],
  ): Promise<string[]> {
    return this.inner.updateSecrets(mcpId, patch, clearKeys);
  }

  deleteSecrets(mcpId: string): Promise<void> {
    return this.inner.deleteSecrets(mcpId);
  }
}
