type PermissionProvider = {
  provider: string
  providerConfigId?: string
  capabilities?: { runtimeConfig?: { permissionModes?: readonly string[] } }
}

type PermissionTarget = {
  provider: string
  providerConfigId?: string
  sessionType?: string
}

const permissionOptions = [
  { value: "ask", label: "询问授权", desc: "关键命令与写操作需人工确认" },
  { value: "auto", label: "自动推进", desc: "工作区内常规读写自动放行" },
  { value: "full", label: "完全授权", desc: "自动允许命令与工具执行" },
]

export function getSessionPermissionOptions(
  catalog: readonly PermissionProvider[],
  target?: PermissionTarget | null
) {
  if (!target || target.sessionType === "assistant") return []
  const provider = target.providerConfigId
    ? catalog.find((entry) => entry.providerConfigId === target.providerConfigId)
    : catalog.find((entry) => entry.provider === target.provider)
  const supportedModes = provider?.capabilities?.runtimeConfig?.permissionModes
  return permissionOptions.filter((option) => supportedModes?.includes(option.value))
}

export function resolveSessionPermissionMode(
  options: readonly { value: string }[],
  preferred: string
): string | undefined {
  return options.some((option) => option.value === preferred) ? preferred : options[0]?.value
}
