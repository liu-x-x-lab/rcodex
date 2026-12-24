import {
  activeGateway,
  activateGateway as activateGatewayState,
  addGateway,
  connectionFields,
  gatewayNameFromOrigin,
  removeGateway as removeGatewayState,
  updateGateway,
} from "./gateway-profiles.js";
import { probeGateway, probeProfile } from "./gateway-probe.js";
import { normalizeGatewayOrigin } from "./gateway-url.js";

function errorResult(error) {
  return {
    ok: false,
    error: {
      code: String(error?.code || "invalid_input"),
      message: String(error?.message || "Gateway 操作失败，请重试。"),
    },
  };
}

function publicState(config, appVersion, errorMessage = "") {
  return {
    appVersion,
    gateways: config.gateways.map((item) => ({ ...item })),
    activeGatewayId: config.activeGatewayId,
    ...(errorMessage ? { errorMessage } : {}),
  };
}

export class GatewayManagerController {
  constructor(options = {}) {
    this.configStore = options.configStore;
    this.appVersion = String(options.appVersion || "");
    this.normalizeOrigin = options.normalizeOrigin || normalizeGatewayOrigin;
    this.probe = options.probe || probeGateway;
    this.now = options.now || Date.now;
    this.onActivated = options.onActivated || (async () => {});
    this.onRemoved = options.onRemoved || (async () => {});
    this.onProbed = options.onProbed || null;
    this.shouldForceReactivate = options.shouldForceReactivate || null;
    this.initialError = String(options.initialError || "");
    this.pendingAction = null;
  }

  async getState() {
    const config = await this.configStore.load();
    const state = publicState(config, this.appVersion, this.initialError);
    this.initialError = "";
    return state;
  }

  saveGateway(input) {
    return this.runAction(() => this.performSaveGateway(input));
  }

  activateGateway(id, prepared) {
    return this.runAction(() => this.performActivateGateway(id, prepared));
  }

  removeGateway(id) {
    return this.runAction(() => this.performRemoveGateway(id));
  }

  runAction(action) {
    if (this.pendingAction) return this.pendingAction;
    this.pendingAction = Promise.resolve()
      .then(action)
      .finally(() => {
        this.pendingAction = null;
      });
    return this.pendingAction;
  }

  async performSaveGateway(input = {}) {
    try {
      const origin = this.normalizeOrigin(input.origin);
      const config = await this.configStore.load();
      const previous = activeGateway(config);
      const current = config.gateways.find((item) => item.id === input.id);
      const routing = connectionFields({ ...current, ...input });
      const fields = { name: "", origin, lanOrigin: "", ...routing };
      const probeResult = await probeProfile(fields, this.probe);
      const requestedName = String(input.name || "").trim();
      const name = requestedName
        || String(probeResult.gatewayName || "").trim()
        || gatewayNameFromOrigin(origin);
      fields.name = name;
      const id = String(input.id || "").trim();
      let next;
      let savedGateway;
      if (id) {
        next = updateGateway(config, id, fields);
        savedGateway = next.gateways.find((item) => item.id === id);
        if (config.activeGatewayId === id) {
          next = activateGatewayState(next, id, this.now());
          savedGateway = next.gateways.find((item) => item.id === id);
        }
      } else {
        next = addGateway(config, { ...fields, lastUsedAt: this.now() });
        savedGateway = activeGateway(next);
      }
      await this.configStore.save(next);
      const active = activeGateway(next);
      if (active?.id === savedGateway?.id) this.onProbed?.(probeResult);
      const shouldNavigate = active && (
        active.id !== previous?.id
        || active.origin !== previous?.origin
        || active.lanOrigin !== previous?.lanOrigin
        || active.connectionMode !== previous?.connectionMode
        || (active.id === savedGateway?.id && this.shouldForceReactivate?.(active))
      );
      if (shouldNavigate) {
        try {
          await this.onActivated(active, previous, probeResult);
        } catch (error) {
          // Console 导航失败时恢复旧配置，避免活动项与实际页面不一致。
          await this.configStore.save(config);
          throw error;
        }
      }
      return {
        ok: true,
        gateway: { ...savedGateway },
        ...publicState(next, this.appVersion),
      };
    } catch (error) {
      return errorResult(error);
    }
  }

  async performActivateGateway(id, prepared) {
    try {
      const config = await this.configStore.load();
      const previous = activeGateway(config);
      const target = config.gateways.find((item) => item.id === id);
      if (!target) {
        const error = new Error("找不到要切换的 Gateway。");
        error.code = "not_found";
        throw error;
      }
      // 只复用同一配置的预探测，过期目标不能落盘。
      prepared?.signal.throwIfAborted();
      if (prepared && ["origin", "lanOrigin", "connectionMode"].some(
        (key) => target[key] !== prepared.target[key],
      )) throw new Error("空间配置已变化，请重新切换。");
      const probeResult = prepared?.result ?? await probeProfile(target, this.probe);
      const next = activateGatewayState(config, target.id, this.now());
      const active = activeGateway(next);
      await this.configStore.save(next);
      try {
        await this.onActivated(active, previous, probeResult);
      } catch (error) {
        await this.configStore.save(config);
        throw error;
      }
      return { ok: true, gateway: { ...active }, ...publicState(next, this.appVersion) };
    } catch (error) {
      return errorResult(error);
    }
  }

  async performRemoveGateway(id) {
    try {
      const config = await this.configStore.load();
      const removed = config.gateways.find((item) => item.id === id);
      if (!removed) {
        const error = new Error("找不到要删除的 Gateway。");
        error.code = "not_found";
        throw error;
      }
      const next = removeGatewayState(config, id);
      const nextActive = activeGateway(next);
      await this.configStore.save(next);
      await this.onRemoved(removed, nextActive);
      return {
        ok: true,
        removed: { ...removed },
        activeGateway: nextActive ? { ...nextActive } : null,
        ...publicState(next, this.appVersion),
      };
    } catch (error) {
      return errorResult(error);
    }
  }
}
