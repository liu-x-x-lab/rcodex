import type { AcpRuntimeEvent, AcpTurnRef } from "./acp/acp-interaction-handler.js";
import {
  normalizeAcpTurnTokenUsage,
  type AcpModelOption,
} from "./acp/acp-model-catalog.js";
import {
  AcpRuntimeClient,
  type AcpRuntimeClientOptions,
  type AcpSteerTurnInput,
} from "./acp/acp-runtime-client.js";
import { createDevecoCodeProfile } from "./acp/profiles/deveco-code-profile.js";

export type DevecoCodeTurn = AcpTurnRef;
export type DevecoCodeModelOption = AcpModelOption;
export type DevecoCodeRuntimeEvent = AcpRuntimeEvent;
export type SteerTurnInput = AcpSteerTurnInput;

export { normalizeAcpTurnTokenUsage as normalizeDevecoCodeTurnTokenUsage };

/**
 * DevEco Code（ACP）运行时客户端薄外观：底层完全委托通用 AcpRuntimeClient + DEVECO_CODE Profile。
 */
export class DevecoCodeRuntimeClient extends AcpRuntimeClient {
  constructor(options: AcpRuntimeClientOptions = {}) {
    super(createDevecoCodeProfile(), options);
  }
}
