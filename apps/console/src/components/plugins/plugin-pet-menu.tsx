import {
  BellOffIcon,
  Clock3Icon,
  EyeOffIcon,
  RotateCcwIcon,
  Settings2Icon,
} from "lucide-react"
import {
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
} from "@/components/ui/context-menu"
import {
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu"
import type { PluginWidgetSize } from "@/lib/plugins-api"

interface PluginPetMenuProps {
  title: string
  summary: string
  size: PluginWidgetSize
  bubbleMuted: boolean
  onSizeChange: (size: PluginWidgetSize) => void
  onBubbleMutedChange: (muted: boolean) => void
  onSnooze: () => void
  onHideSession: () => void
  onResetPosition: () => void
  onOpenSettings: () => void
}

function PetSizeRadioItems(props: {
  RadioGroup: typeof DropdownMenuRadioGroup | typeof ContextMenuRadioGroup
  RadioItem: typeof DropdownMenuRadioItem | typeof ContextMenuRadioItem
  size: PluginWidgetSize
  onSizeChange: (size: PluginWidgetSize) => void
}) {
  const RadioGroup = props.RadioGroup as typeof DropdownMenuRadioGroup
  const RadioItem = props.RadioItem as typeof DropdownMenuRadioItem
  return (
    <RadioGroup
      value={props.size}
      onValueChange={(value) => {
        if (value === "sm" || value === "md" || value === "lg") props.onSizeChange(value)
      }}
    >
      <RadioItem value="sm">小</RadioItem>
      <RadioItem value="md">中</RadioItem>
      <RadioItem value="lg">大</RadioItem>
    </RadioGroup>
  )
}

export function PluginPetDropdownMenuContent({
  title,
  summary,
  size,
  bubbleMuted,
  onSizeChange,
  onBubbleMutedChange,
  onSnooze,
  onHideSession,
  onResetPosition,
  onOpenSettings,
  side,
}: PluginPetMenuProps & { side: "left" | "right" }) {
  return (
    <DropdownMenuContent side={side} align="end" className="w-52">
      <DropdownMenuGroup>
        <DropdownMenuLabel className="flex items-center justify-between gap-3">
          <span>{title}</span>
          <span className="truncate font-normal text-muted-foreground">{summary}</span>
        </DropdownMenuLabel>
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
      <DropdownMenuGroup>
        <DropdownMenuLabel>尺寸</DropdownMenuLabel>
        <PetSizeRadioItems
          RadioGroup={DropdownMenuRadioGroup}
          RadioItem={DropdownMenuRadioItem}
          size={size}
          onSizeChange={onSizeChange}
        />
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
      <DropdownMenuGroup>
        <DropdownMenuCheckboxItem
          checked={bubbleMuted}
          onCheckedChange={(checked) => onBubbleMutedChange(checked === true)}
        >
          <BellOffIcon />
          静默气泡
        </DropdownMenuCheckboxItem>
        <DropdownMenuItem onClick={onSnooze}>
          <Clock3Icon />
          小憩 30 分钟
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onHideSession}>
          <EyeOffIcon />
          本次隐藏
        </DropdownMenuItem>
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
      <DropdownMenuGroup>
        <DropdownMenuItem onClick={onResetPosition}>
          <RotateCcwIcon />
          重置位置
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onOpenSettings}>
          <Settings2Icon />
          插件设置…
        </DropdownMenuItem>
      </DropdownMenuGroup>
    </DropdownMenuContent>
  )
}

export function PluginPetContextMenuContent({
  title,
  summary,
  size,
  bubbleMuted,
  onSizeChange,
  onBubbleMutedChange,
  onSnooze,
  onHideSession,
  onResetPosition,
  onOpenSettings,
  side,
}: PluginPetMenuProps & { side: "left" | "right" }) {
  return (
    <ContextMenuContent side={side} align="end" className="w-52">
      <ContextMenuGroup>
        <ContextMenuLabel className="flex items-center justify-between gap-3">
          <span>{title}</span>
          <span className="truncate font-normal text-muted-foreground">{summary}</span>
        </ContextMenuLabel>
      </ContextMenuGroup>
      <ContextMenuSeparator />
      <ContextMenuGroup>
        <ContextMenuLabel>尺寸</ContextMenuLabel>
        <PetSizeRadioItems
          RadioGroup={ContextMenuRadioGroup}
          RadioItem={ContextMenuRadioItem}
          size={size}
          onSizeChange={onSizeChange}
        />
      </ContextMenuGroup>
      <ContextMenuSeparator />
      <ContextMenuGroup>
        <ContextMenuCheckboxItem
          checked={bubbleMuted}
          onCheckedChange={(checked) => onBubbleMutedChange(checked === true)}
        >
          <BellOffIcon />
          静默气泡
        </ContextMenuCheckboxItem>
        <ContextMenuItem onClick={onSnooze}>
          <Clock3Icon />
          小憩 30 分钟
        </ContextMenuItem>
        <ContextMenuItem onClick={onHideSession}>
          <EyeOffIcon />
          本次隐藏
        </ContextMenuItem>
      </ContextMenuGroup>
      <ContextMenuSeparator />
      <ContextMenuGroup>
        <ContextMenuItem onClick={onResetPosition}>
          <RotateCcwIcon />
          重置位置
        </ContextMenuItem>
        <ContextMenuItem onClick={onOpenSettings}>
          <Settings2Icon />
          插件设置…
        </ContextMenuItem>
      </ContextMenuGroup>
    </ContextMenuContent>
  )
}
