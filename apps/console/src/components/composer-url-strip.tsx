import * as React from "react"
import { ExternalLinkIcon, Link2Icon } from "lucide-react"
import { extractComposerUrls } from "@/lib/composer-urls"
import { cn } from "@/lib/utils"

/**
 * 输入栏轻量网址识别胶囊条：
 * - 自动提取草稿中去重后的前 5 条 http/https 链接，点击安全在新标签打开；
 * - 无匹配时零占位、无冗余解释性文案。
 */
export function ComposerUrlStrip({
  text,
  className,
}: {
  text: string
  className?: string
}) {
  const urls = React.useMemo(() => extractComposerUrls(text), [text])
  if (urls.length === 0) return null

  return (
    <div
      data-slot="composer-url-strip"
      className={cn("flex flex-wrap items-center gap-1.5 px-4 pb-1.5", className)}
    >
      {urls.map((item) => (
        <a
          key={item.href}
          href={item.href}
          target="_blank"
          rel="noopener noreferrer"
          title={item.href}
          className="inline-flex max-w-[16rem] items-center gap-1 rounded-full border border-border/70 bg-muted/45 px-2 py-0.5 text-[11px] text-foreground/85 transition-colors hover:border-primary/40 hover:bg-accent hover:text-foreground"
        >
          <Link2Icon className="size-3 shrink-0 text-primary/80" />
          <span className="truncate font-mono">{item.displayLabel}</span>
          <ExternalLinkIcon className="size-2.5 shrink-0 opacity-60" />
        </a>
      ))}
    </div>
  )
}
