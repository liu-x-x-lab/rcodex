import * as React from "react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { enqueueSkillInstall, type SkillInstallTaskItem } from "@/lib/skill-install-queue"
import type { SkillMarketplaceSkillView } from "@/lib/skill-marketplace-api"
import type { InstallChoice, MarketConflict } from "@/lib/skill-marketplace-sources"

interface PendingInstall {
  marketId: string
  name: string
  bindBotIds: string[]
  conflict: MarketConflict
  resolve?: (choice: InstallChoice) => void
}

export function useMarketInstall(tasks: SkillInstallTaskItem[]) {
  const [pending, setPending] = React.useState<PendingInstall | null>(null)
  // 列表加载到安装之间仍可能发生重名。逐个处理 409，不复用上次覆盖授权。
  const submitted = React.useRef(new Set<string>())
  const seen = React.useRef(new WeakSet<SkillInstallTaskItem>())
  React.useEffect(() => {
    if (pending) return
    const next = tasks.find(t => submitted.current.has(t.marketId) && t.status === "failed" && t.conflict && !seen.current.has(t))
    if (next?.conflict) {
      seen.current.add(next)
      setPending({ marketId: next.marketId, name: next.name, bindBotIds: next.bindBotIds, conflict: next.conflict })
    }
  }, [tasks, pending])

  function install(skill: SkillMarketplaceSkillView, bindBotIds: string[] = []) {
    const input = { marketId: skill.id, name: skill.name, bindBotIds }
    const conflict = tasks.find(t => t.marketId === skill.id)?.conflict ?? skill.conflict
    if (conflict) setPending({ ...input, conflict })
    else {
      submitted.current.add(skill.id)
      enqueueSkillInstall(input)
    }
  }

  function confirm(choice: InstallChoice) {
    if (!pending) return
    if (pending.resolve) {
      setPending(null)
      pending.resolve(choice)
      return
    }
    submitted.current.add(pending.marketId)
    enqueueSkillInstall({ ...pending, choice })
    setPending(null)
  }

  const dialog = pending && <Dialog open onOpenChange={open => { if (!open) setPending(null) }}>
    <DialogContent className="sm:max-w-md">
      <DialogHeader><DialogTitle>已存在同名技能</DialogTitle></DialogHeader>
      <div className="space-y-2 break-all text-sm">
        <p>{pending.name} · {pending.conflict.existingSkillId} {pending.conflict.existingSourceId}</p>
        <p>覆盖会替换原有内容，改名安装可保留两个版本。</p>
        <code className="text-xs">{pending.conflict.suggestedSkillId}</code>
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <Button size="sm" variant="outline" onClick={() => setPending(null)}>取消</Button>
        <Button size="sm" variant="destructive" onClick={() => confirm({ conflictStrategy: "overwrite" })}>覆盖安装</Button>
        <Button size="sm" onClick={() => confirm({ conflictStrategy: "rename", targetSkillId: pending.conflict.suggestedSkillId })}>改名安装</Button>
      </div>
    </DialogContent>
  </Dialog>
  function resolveConflict(marketId: string, name: string, conflict: MarketConflict, resolve: (choice: InstallChoice) => void) {
    setPending({marketId, name, conflict, bindBotIds: [], resolve})
  }
  return { install, dialog, resolveConflict }
}
