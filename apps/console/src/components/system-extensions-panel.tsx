import { SystemComponentsPanel } from "@/components/system-components-panel"

interface SystemExtensionsPanelProps {
  refreshSignal?: number
}

/**
 * 系统管理「系统组件」面板：
 * 专注承接 OpenViking 等系统级底层组件管控（插件与技能已升格至一级能力导航）。
 */
export function SystemExtensionsPanel({ refreshSignal = 0 }: SystemExtensionsPanelProps) {
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6 pb-8">
      <SystemComponentsPanel refreshSignal={refreshSignal} />
    </div>
  )
}
