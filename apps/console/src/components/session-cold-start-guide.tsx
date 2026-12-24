import {
  ArrowRightIcon,
  FolderGit2Icon,
  MessageSquareIcon,
  SlidersHorizontalIcon,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item"
import { cn } from "@/lib/utils"

/**
 * 冷启动三步引导卡：使用原生 Empty + ItemGroup 组织步骤，
 * 当未检测到已启用模型源（Provider）时引导 1 次点击直达模型配置。
 */
export function SessionColdStartGuide({
  onGoProviders,
  compact = false,
}: {
  onGoProviders: () => void
  compact?: boolean
}) {
  const steps = [
    {
      num: "1",
      title: "配置并启用模型源",
      desc: "接入 Codex、Claude Code、Antigravity 或兼容 OpenAI 接口",
      icon: SlidersHorizontalIcon,
    },
    {
      num: "2",
      title: "选目录或日常助手",
      desc: "选项目目录解锁 Git 与 Diff 审阅，日常问答可免目录直聊",
      icon: FolderGit2Icon,
    },
    {
      num: "3",
      title: "发起首条任务",
      desc: "实时查看执行流水并按需确认工具授权",
      icon: MessageSquareIcon,
    },
  ]

  return (
    <Empty
      className={cn(
        "border bg-card",
        compact ? "border-warning-border bg-warning-soft p-4" : "m-auto max-w-2xl p-6"
      )}
    >
      <EmptyHeader className="max-w-lg">
        <EmptyMedia variant="icon">
          <SlidersHorizontalIcon />
        </EmptyMedia>
        <EmptyTitle>尚未检测到已启用的模型源</EmptyTitle>
        <EmptyDescription>完成以下三步即可在控制台发起研发或日常任务：</EmptyDescription>
      </EmptyHeader>

      <EmptyContent className="max-w-full gap-4">
        <ItemGroup className="grid grid-cols-1 gap-2.5 text-left sm:grid-cols-3">
          {steps.map((step) => {
            const Icon = step.icon
            return (
              <Item
                key={step.num}
                variant="outline"
                size="sm"
                className="flex-col items-start bg-background/85"
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <Badge variant="default" className="tabular-nums">
                    {step.num}
                  </Badge>
                  <ItemMedia variant="icon" className="text-muted-foreground">
                    <Icon />
                  </ItemMedia>
                </div>
                <ItemContent className="gap-1">
                  <ItemTitle className="text-xs">{step.title}</ItemTitle>
                  <ItemDescription className="line-clamp-none text-xs">
                    {step.desc}
                  </ItemDescription>
                </ItemContent>
              </Item>
            )
          })}
        </ItemGroup>

        <Button type="button" size="sm" onClick={onGoProviders}>
          去配置模型
          <ArrowRightIcon data-icon="inline-end" />
        </Button>
      </EmptyContent>
    </Empty>
  )
}
