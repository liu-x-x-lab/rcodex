import { cn } from "@/lib/utils"

const SIZE_MAP = {
  xs: "size-5 rounded-md",
  sm: "size-6 rounded-md",
  md: "size-8 rounded-lg",
  lg: "size-10 rounded-xl",
  xl: "size-16 rounded-2xl",
} as const

export interface RcLogoAvatarProps {
  size?: keyof typeof SIZE_MAP
  className?: string
  title?: string
}

/**
 * 管理员专属 rCodex 品牌 Logo 头像（r 跃迁支点 · r-Branch）：
 * 严格遵循 SSOT 64x64 几何基准与亮暗双主题色板，零渐变滤镜、小尺寸清晰锐利。
 */
export function RcLogoAvatar({
  size = "md",
  className,
  title = "管理员",
}: RcLogoAvatarProps) {
  return (
    <span
      title={title}
      aria-label={title}
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center overflow-hidden select-none border border-border/75 bg-[#FAF9F6] shadow-2xs dark:border-white/15 dark:bg-[#161615]",
        SIZE_MAP[size],
        className
      )}
    >
      <svg
        viewBox="0 0 64 64"
        className="size-[86%]"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M 20 49 V 28 A 12 12 0 0 1 32 16 H 44"
          className="stroke-[#141413] dark:stroke-[#F4F4F2]"
          strokeWidth={8.2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle
          cx={40}
          cy={40}
          r={7.2}
          className="fill-[var(--brand-dot)] transition-colors duration-200"
        />
      </svg>
    </span>
  )
}
