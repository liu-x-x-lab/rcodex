import type { RemoteSession } from "../session.js";
import type {
  AgentRuntimeAdapter,
  ManagedRuntimeDescriptor,
} from "./runtime-adapter.js";

/**
 * 运行时适配器注册表。
 * 统一以 O(1) Map 查表分发会话生命周期动作，区分“已启用适配器”与“受管但未启用 Provider”，
 * 避免未注入客户端的受管 Provider 意外回落到默认 Codex 分支。
 */
export class RuntimeAdapterRegistry {
  private readonly adapters = new Map<string, AgentRuntimeAdapter>();
  private readonly managed = new Map<string, ManagedRuntimeDescriptor>();

  register(adapter: AgentRuntimeAdapter): this {
    this.adapters.set(adapter.provider, adapter);
    this.managed.set(adapter.provider, adapter);
    return this;
  }

  registerDisabled(descriptor: ManagedRuntimeDescriptor): this {
    if (!this.adapters.has(descriptor.provider)) {
      this.managed.set(descriptor.provider, descriptor);
    }
    return this;
  }

  get(provider: string | undefined): AgentRuntimeAdapter | undefined {
    return provider ? this.adapters.get(provider) : undefined;
  }

  has(provider: string | undefined): boolean {
    return provider ? this.adapters.has(provider) : false;
  }

  getManaged(provider: string | undefined): ManagedRuntimeDescriptor | undefined {
    return provider ? this.managed.get(provider) : undefined;
  }

  isManaged(provider: string | undefined): boolean {
    return provider ? this.managed.has(provider) : false;
  }

  list(): AgentRuntimeAdapter[] {
    return [...this.adapters.values()];
  }

  requiresProviderConfigBinding(provider: string | undefined): boolean {
    return this.getManaged(provider)?.requiresProviderConfigBinding === true;
  }

  supportsExternalSessionImport(provider: string | undefined): boolean | undefined {
    const descriptor = this.getManaged(provider);
    return descriptor ? descriptor.supportsExternalSessionImport : undefined;
  }

  resolveInputRequest(
    provider: string | undefined,
    sessionId: string,
    turnId: string | undefined,
    requestId: string,
    answers: Record<string, string[]>,
    skipped: string[],
    cancel: boolean,
  ): boolean {
    const adapter = this.get(provider);
    if (!adapter?.resolveInputRequest) {
      return false;
    }
    return adapter.resolveInputRequest(
      sessionId,
      turnId,
      requestId,
      answers,
      skipped,
      cancel,
    );
  }

  /**
   * 若会话属于受管运行时则接管恢复流程并返回 true；即使当前未启用客户端也不应交由 Codex 恢复。
   */
  restore(session: RemoteSession): boolean {
    if (!this.isManaged(session.provider)) {
      return false;
    }
    this.get(session.provider)?.restore(session);
    return true;
  }

  delete(provider: string | undefined, sessionId: string): boolean {
    const adapter = this.get(provider);
    if (!adapter) {
      return false;
    }
    adapter.delete(sessionId);
    return true;
  }
}
