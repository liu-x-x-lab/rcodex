import * as React from "react"
import { Button } from "@/components/ui/button"
import { toast } from "@/components/ui/toast"
import { memoryV2Api, type MemoryEntrySummary } from "@/lib/memory-api"
import { parseRuleMarkdown } from "@/lib/memory-mode"

export type RuleDraft = ReturnType<typeof parseRuleMarkdown>

export function RuleImport({ onDraft }: { onDraft: (draft: RuleDraft) => void }) {
  const input = React.useRef<HTMLInputElement>(null)
  const [reading, setReading] = React.useState(false)
  async function read(file: File) {
    setReading(true)
    try {
      if (file.size > 1024 * 1024) throw new Error()
      const draft = parseRuleMarkdown(file.name, await file.text())
      if (!draft.content) throw new Error()
      onDraft(draft)
    } catch {
      toast.add({ type: "error", title: "请选择内容非空且不超过 1 MB 的 Markdown 文件。" })
    } finally {
      setReading(false)
    }
  }
  return (
    <>
      <input
        ref={input}
        type="file"
        hidden
        accept=".md,text/markdown"
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ""
          if (file) void read(file)
        }}
      />
      <Button size="sm" variant="outline" disabled={reading} onClick={() => input.current?.click()}>
        导入 Markdown
      </Button>
    </>
  )
}

export async function exportRule(entry: MemoryEntrySummary) {
  try {
    const { content, truncated, version } = await memoryV2Api.getEntryContent(entry.id, "full")
    if (truncated || version !== entry.version || !content.trim()) throw new Error()
    const link = document.createElement("a")
    link.href = URL.createObjectURL(
      new Blob(["# ", entry.title, "\n\n", content], { type: "text/markdown;charset=utf-8" }),
    )
    link.download = entry.title.replace(/[\\/:*?"<>|]/g, "_") + ".md"
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  } catch {
    toast.add({ type: "error", title: "导出失败，请重试。" })
  }
}
