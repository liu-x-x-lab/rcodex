import * as React from "react"

export interface RequestEpochToken {
  epoch: number
  signal: AbortSignal
  isCurrent: () => boolean
}

export interface RequestEpochController {
  /** 开启新一轮请求：自动取消上一轮未完成请求，并返回本次 epoch 与 AbortSignal。 */
  begin: () => RequestEpochToken
  /** 主动取消当前进行中的请求并递增 epoch，使迟到响应失效。 */
  cancel: () => void
  /** 判断指定 epoch 是否仍为最新且未取消。 */
  isCurrent: (epoch: number) => boolean
}

/**
 * 轻量异步请求失效保护 Hook：
 * - 目标切换、筛选变化或组件卸载时自动 abort 上一次读取请求并递增 epoch；
 * - 即使响应在 abort 前已完成解析，也可通过 isCurrent() 丢弃迟到响应，防止旧数据覆盖当前选择。
 */
export function useRequestEpoch(): RequestEpochController {
  const epochRef = React.useRef(0)
  const controllerRef = React.useRef<AbortController | null>(null)

  const cancel = React.useCallback(() => {
    epochRef.current += 1
    if (controllerRef.current) {
      controllerRef.current.abort()
      controllerRef.current = null
    }
  }, [])

  const begin = React.useCallback((): RequestEpochToken => {
    epochRef.current += 1
    const epoch = epochRef.current
    if (controllerRef.current) {
      controllerRef.current.abort()
    }
    const controller = new AbortController()
    controllerRef.current = controller
    return {
      epoch,
      signal: controller.signal,
      isCurrent: () => epochRef.current === epoch && !controller.signal.aborted,
    }
  }, [])

  const isCurrent = React.useCallback((epoch: number) => epochRef.current === epoch, [])

  React.useEffect(() => {
    return () => {
      epochRef.current += 1
      if (controllerRef.current) {
        controllerRef.current.abort()
        controllerRef.current = null
      }
    }
  }, [])

  return React.useMemo(
    () => ({
      begin,
      cancel,
      isCurrent,
    }),
    [begin, cancel, isCurrent]
  )
}
