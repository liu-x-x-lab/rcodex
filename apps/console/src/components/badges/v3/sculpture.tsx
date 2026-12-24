import { createElement, memo, useId } from "react"
import { nodes, shapes } from "./catalog"
import { useI18n } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import "./sculpture.css"

export type IconProps = {
  id: string
  name?: string
  size?: number
  stage?: number
  warning?: boolean
  locked?: boolean
}

// 只渲染本地矢量表，接口仅选择图案和帧，不接收外部 SVG 或标记。
export const Sculpture = memo(function Sculpture({
  id,
  name,
  size = 18,
  stage = 1,
  warning = false,
  locked = false,
}: IconProps) {
  const { t } = useI18n()
  const uid = "honor" + useId().replace(/[^a-zA-Z0-9_-]/g, "")
  if (!Object.hasOwn(shapes, id)) return null
  const shape = shapes[id]
  const frame =
    shape.frames.length === 2 ? Number(warning) : Math.max(0, stage - 1)
  const label = t(name || shape.name)
  function draw(index: number, key: number): React.ReactElement | null {
    const [tag, attrs, children] = nodes[index]
    if (size <= 24 && attrs.className === "rcb-detail-lg") return null
    const props = { ...attrs }
    for (const attr of ["id", "fill", "stroke"])
      if (props[attr]?.includes("@"))
        props[attr] = props[attr].replace("@", uid)
    return createElement(tag, { ...props, key }, children?.map(draw))
  }
  return (
    <svg
      viewBox="0 0 120 120"
      width={size}
      height={size}
      role="img"
      aria-label={label}
      className={cn(
        "shrink-0",
        size <= 24 && "v3-sm",
        locked || stage === 0
          ? "opacity-40 contrast-50 grayscale"
          : size >= 48 && "drop-shadow-md"
      )}
    >
      <title>{label}</title>
      {(shape.frames[frame] ?? shape.frames[0]).map(draw)}
    </svg>
  )
})
