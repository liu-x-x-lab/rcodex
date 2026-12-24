import { UsersIcon } from "lucide-react"
import { BotAvatar } from "@/components/bot-avatar"
import type { BotGroupMember } from "@/lib/gateway-api"
import { cn } from "@/lib/utils"

/**
 * BOT 群列表专用的成员头像堆叠组件：
 * - 0 人显示群组图标，1 人居中显示单头像；
 * - 2~4 人采用紧凑 2×2 拼格头像框（类微信/飞书群头像），视觉重心稳定、信息密度高；
 * - 右下角显示运行脉动点或静态排队点。
 */
export function BotGroupAvatarStack({
  members,
  busy = false,
  queued = false,
  frameless = false,
  dotRingClassName = "ring-sidebar",
  className,
}: {
  members: BotGroupMember[]
  busy?: boolean
  queued?: boolean
  /** 窄轨折叠态下外层按钮已承载唯一选中/状态边框，设为 true 可去除内层嵌套边框与底色防止双层套圈。 */
  frameless?: boolean
  /** 状态圆点外圈隔离环类名，选中卡片需与卡片表面色一致 */
  dotRingClassName?: string
  className?: string
}) {
  const shown = (members || []).slice(0, 4)

  return (
    <div
      className={cn(
        "relative grid size-10 shrink-0 place-items-center rounded-xl p-0.5",
        !frameless && "border border-border/60 bg-muted/60",
        className
      )}
    >
      {shown.length === 0 ? (
        <UsersIcon className="size-4 text-muted-foreground" />
      ) : shown.length === 1 ? (
        <BotAvatar
          avatar={shown[0].avatar}
          seed={shown[0].botId}
          size="md"
          preferStatic
          className="size-8 rounded-lg"
        />
      ) : shown.length === 2 ? (
        <div className="relative h-full w-full">
          <BotAvatar
            avatar={shown[0].avatar}
            seed={shown[0].botId}
            size="xs"
            preferStatic
            className="absolute top-0.5 left-0.5 size-5.5 rounded-md ring-1 ring-background"
          />
          <BotAvatar
            avatar={shown[1].avatar}
            seed={shown[1].botId}
            size="xs"
            preferStatic
            className="absolute right-0.5 bottom-0.5 size-5.5 rounded-md ring-1 ring-background"
          />
        </div>
      ) : (
        <div className="grid h-full w-full grid-cols-2 grid-rows-2 place-items-center gap-0.5">
          {shown.map((m) => (
            <BotAvatar
              key={m.botId}
              avatar={m.avatar}
              seed={m.botId}
              size="xs"
              preferStatic
              className="size-4 rounded-sm"
            />
          ))}
        </div>
      )}

      {busy ? (
        <span
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute -right-0.5 -bottom-0.5 size-2.5 animate-pulse rounded-full bg-primary ring-2 motion-reduce:animate-none dark-graphite:bg-info",
            dotRingClassName
          )}
        />
      ) : queued ? (
        <span
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full bg-muted-foreground ring-2",
            dotRingClassName
          )}
        />
      ) : null}
    </div>
  )
}
