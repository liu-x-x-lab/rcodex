declare module "@novnc/novnc" {
  export interface RfbOptions {
    shared?: boolean
    credentials?: {
      username?: string
      password?: string
      target?: string
    }
    repeaterID?: string
    wsProtocols?: string[]
  }

  export interface RfbChannel {
    readonly readyState: number
    binaryType: BinaryType
    readonly protocol: string
    onopen: ((ev: Event) => unknown) | null
    onmessage: ((ev: MessageEvent) => unknown) | null
    onerror: ((ev: Event) => unknown) | null
    onclose: ((ev: CloseEvent) => unknown) | null
    send(data: string | BufferSource): void
    close(code?: number, reason?: string): void
  }

  export default class RFB extends EventTarget {
    constructor(
      target: HTMLElement,
      urlOrChannel: string | WebSocket | RfbChannel,
      options?: RfbOptions
    )
    background: string
    clipViewport: boolean
    readonly clippingViewport: boolean
    compressionLevel: number
    dragViewport: boolean
    focusOnClick: boolean
    qualityLevel: number
    resizeSession: boolean
    scaleViewport: boolean
    viewOnly: boolean
    disconnect(): void
    focus(): void
    blur(): void
    sendKey(keysym: number, code: string, down?: boolean): void
  }
}
