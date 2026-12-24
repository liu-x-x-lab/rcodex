import * as React from "react"
import { platformApi, type ProviderConfigItem } from "@/lib/platform-api"

const listeners = new Set<() => void>()

/** 账号面板登录或退出后调用，让共用同一登录态的所有卡片一起刷新。 */
export function notifyClaudeAccountChanged(): void {
  for (const listener of listeners) listener()
}

/** 模型源卡片上的 Claude 认证方式：API Key 优先于账号登录，与会话实际使用的凭据一致。 */
export function ClaudeAuthLabel({
  provider,
}: {
  provider: ProviderConfigItem
}) {
  const [loggedIn, setLoggedIn] = React.useState<boolean | null>(null)
  const usesAccount = provider.enabled !== false && !provider.hasApiKey

  React.useEffect(() => {
    setLoggedIn(null)
    if (!usesAccount) return
    let revision = 0
    const load = () => {
      const id = ++revision
      platformApi.getClaudeAccount(provider.id).then(
        (next) => id === revision && setLoggedIn(next.loggedIn === true),
        () => id === revision && setLoggedIn(null) // 读取失败时不显示状态，避免误报未登录。
      )
    }
    load()
    listeners.add(load)
    return () => {
      revision++
      listeners.delete(load)
    }
  }, [provider.id, provider.updatedAt, usesAccount])

  if (provider.hasApiKey) return <span>API Key</span>
  if (!usesAccount || loggedIn === null) return null
  return (
    <span className={loggedIn ? "text-success" : undefined}>
      {loggedIn ? "OAuth 已登录" : "OAuth 未登录"}
    </span>
  )
}
