// 四种表壳共享几何结构。用旋转复制刻度，避免按实例计算三角函数。
function ticks(
  count: number,
  r1: number,
  r2: number,
  stroke: string,
  width: number,
  opacity: number,
  skip?: (i: number) => boolean
) {
  return Array.from({ length: count }, (_, i) =>
    skip?.(i) ? null : (
      <line
        key={i}
        x1={60}
        y1={60 - r1}
        x2={60}
        y2={60 - r2}
        stroke={stroke}
        strokeWidth={width}
        strokeOpacity={opacity}
        strokeLinecap="round"
        transform={`rotate(${(360 * i) / count} 60 60)`}
      />
    )
  )
}
export function CncShell({
  uid,
  material,
  tint,
  small,
}: {
  uid: string
  material: string
  tint?: readonly string[]
  small: boolean
}) {
  const gRim = uid + "-rim",
    gInner = uid + "-in",
    gDial = uid + "-dial",
    gSheen = uid + "-sheen"
  if (material === "common") {
    return (
      <>
        <defs>
          <linearGradient
            id={gRim}
            x1="16"
            y1="12"
            x2="104"
            y2="108"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="#ECEEF2" />
            <stop offset="38%" stopColor="#A8AEB9" />
            <stop offset="72%" stopColor="#6E7480" />
            <stop offset="100%" stopColor="#B9BFC9" />
          </linearGradient>
          <linearGradient
            id={gDial}
            x1="22"
            y1="18"
            x2="98"
            y2="102"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="#292B30" />
            <stop offset="100%" stopColor="#17181B" />
          </linearGradient>
          <linearGradient
            id={gSheen}
            x1="20"
            y1="16"
            x2="72"
            y2="70"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
          </linearGradient>
        </defs>
        <circle
          className="rcb-bezel-ring"
          cx="60"
          cy="60"
          r="54"
          fill={`url(#${gRim})`}
        />
        <circle cx="60" cy="60" r="46.5" fill="#101114" />
        <circle cx="60" cy="60" r="45.2" fill={`url(#${gDial})`} />
        <circle cx="60" cy="60" r="45.2" fill={`url(#${gSheen})`} />
        <circle
          className="rcb-detail-lg"
          cx="60"
          cy="60"
          r="41"
          fill="none"
          stroke="#E4E7EC"
          strokeOpacity="0.14"
          strokeWidth="0.9"
        />
        <circle
          className="rcb-detail-lg"
          cx="60"
          cy="60"
          r="53.4"
          fill="none"
          stroke="#FFFFFF"
          strokeOpacity="0.32"
          strokeWidth="0.9"
        />
      </>
    )
  }
  if (material === "rare") {
    const [d1, d2] = tint ?? ["#27221E", "#151311"]
    return (
      <>
        <defs>
          <linearGradient
            id={gRim}
            x1="14"
            y1="10"
            x2="106"
            y2="110"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="#F2D7BC" />
            <stop offset="35%" stopColor="#C6946B" />
            <stop offset="70%" stopColor="#7D5639" />
            <stop offset="100%" stopColor="#CFA079" />
          </linearGradient>
          <linearGradient
            id={gInner}
            x1="96"
            y1="96"
            x2="24"
            y2="24"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="#E8C7A8" stopOpacity="0.7" />
            <stop offset="100%" stopColor="#4A3220" stopOpacity="0.9" />
          </linearGradient>
          <linearGradient
            id={gDial}
            x1="24"
            y1="18"
            x2="96"
            y2="102"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor={d1} />
            <stop offset="100%" stopColor={d2} />
          </linearGradient>
          <radialGradient
            id={gSheen}
            cx="44"
            cy="38"
            r="48"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="#F6DFC6" stopOpacity="0.14" />
            <stop offset="100%" stopColor="#000000" stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle
          className="rcb-bezel-ring"
          cx="60"
          cy="60"
          r="54.5"
          fill={`url(#${gRim})`}
        />
        <circle cx="60" cy="60" r="48" fill={`url(#${gInner})`} />
        <circle cx="60" cy="60" r="45.2" fill={`url(#${gDial})`} />
        <circle cx="60" cy="60" r="45.2" fill={`url(#${gSheen})`} />
        <circle
          className="rcb-detail-lg"
          cx="60"
          cy="60"
          r="41.5"
          fill="none"
          stroke="#EBC8A6"
          strokeOpacity="0.22"
          strokeWidth="0.9"
        />
        <g className="rcb-detail-lg">
          {!small && ticks(4, 49.4, 52.8, "#FFF5EA", 1.4, 0.55)}
        </g>
        <circle
          className="rcb-detail-lg"
          cx="60"
          cy="60"
          r="53.8"
          fill="none"
          stroke="#FFF4E8"
          strokeOpacity="0.34"
          strokeWidth="0.9"
        />
      </>
    )
  }
  if (material === "epic") {
    const [d1, d2] = tint ?? ["#232322", "#121211"]
    return (
      <>
        <defs>
          <linearGradient
            id={gRim}
            x1="12"
            y1="10"
            x2="108"
            y2="110"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="#58585C" />
            <stop offset="28%" stopColor="#27272A" />
            <stop offset="68%" stopColor="#141416" />
            <stop offset="100%" stopColor="#454549" />
          </linearGradient>
          <linearGradient
            id={gInner}
            x1="18"
            y1="16"
            x2="102"
            y2="104"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="#F4F4F5" />
            <stop offset="45%" stopColor="#9CA3AF" />
            <stop offset="100%" stopColor="#3F3F46" />
          </linearGradient>
          <linearGradient
            id={gDial}
            x1="26"
            y1="18"
            x2="94"
            y2="102"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor={d1} />
            <stop offset="100%" stopColor={d2} />
          </linearGradient>
          <radialGradient
            id={gSheen}
            cx="46"
            cy="36"
            r="46"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="#E85D3B" stopOpacity="0.16" />
            <stop offset="65%" stopColor="#FFFFFF" stopOpacity="0.03" />
            <stop offset="100%" stopColor="#000000" stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle
          className="rcb-bezel-ring"
          cx="60"
          cy="60"
          r="55"
          fill={`url(#${gRim})`}
          stroke="#71717A"
          strokeOpacity="0.45"
          strokeWidth="1.2"
        />
        <polygon
          points="72.81,12.19 95.00,25.00 107.81,47.19 107.81,72.81 95.00,95.00 72.81,107.81 47.19,107.81 25.00,95.00 12.19,72.81 12.19,47.19 25.00,25.00 47.19,12.19"
          fill="none"
          stroke={`url(#${gInner})`}
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
        <circle cx="60" cy="60" r="44.2" fill={`url(#${gDial})`} />
        <circle cx="60" cy="60" r="44.2" fill={`url(#${gSheen})`} />
        <circle
          className="rcb-detail-lg"
          cx="60"
          cy="60"
          r="39.5"
          fill="none"
          stroke="#FFFFFF"
          strokeOpacity="0.10"
          strokeWidth="0.8"
        />
        <circle
          className="rcb-detail-lg"
          cx="60"
          cy="60"
          r="35.5"
          fill="none"
          stroke="#FFFFFF"
          strokeOpacity="0.06"
          strokeWidth="0.7"
        />
        <g className="rcb-detail-lg">
          {!small &&
            ticks(
              12,
              40.5,
              43.2,
              "#D4D4D8",
              1.1,
              0.35,
              (i) => i === 0 || i === 6
            )}
        </g>
        <rect
          className="rcb-detail-lg"
          x="58.4"
          y="6.8"
          width="3.2"
          height="5.4"
          rx="1.2"
          fill="#E85D3B"
        />
        <rect
          className="rcb-detail-lg"
          x="58.4"
          y="107.8"
          width="3.2"
          height="5.4"
          rx="1.2"
          fill="#E85D3B"
        />
      </>
    )
  }
  if (material === "legendary") {
    return (
      <>
        <defs>
          <linearGradient
            id={gRim}
            x1="12"
            y1="10"
            x2="108"
            y2="110"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="#FAF0D2" />
            <stop offset="30%" stopColor="#DFBA73" />
            <stop offset="65%" stopColor="#9A722E" />
            <stop offset="100%" stopColor="#E8CA89" />
          </linearGradient>
          <linearGradient
            id={gInner}
            x1="100"
            y1="100"
            x2="20"
            y2="20"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="#F7E6BE" />
            <stop offset="50%" stopColor="#8B6526" />
            <stop offset="100%" stopColor="#F5DFAB" />
          </linearGradient>
          <radialGradient
            id={gDial}
            cx="52"
            cy="42"
            r="48"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="#27221B" />
            <stop offset="65%" stopColor="#151310" />
            <stop offset="100%" stopColor="#0D0C0A" />
          </radialGradient>
          <linearGradient
            id={gSheen}
            x1="18"
            y1="14"
            x2="76"
            y2="76"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="#FFF5D6" stopOpacity="0.22" />
            <stop offset="55%" stopColor="#FFF5D6" stopOpacity="0" />
          </linearGradient>
        </defs>
        <circle
          className="rcb-bezel-ring"
          cx="60"
          cy="60"
          r="55.5"
          fill={`url(#${gRim})`}
        />
        <g className="rcb-detail-lg">
          {!small && ticks(36, 51.4, 55.2, "#5C4012", 1.35, 0.58)}
        </g>
        <circle cx="60" cy="60" r="50.4" fill={`url(#${gInner})`} />
        <circle cx="60" cy="60" r="46.2" fill="#0B0A08" />
        <circle cx="60" cy="60" r="45" fill={`url(#${gDial})`} />
        <circle cx="60" cy="60" r="45" fill={`url(#${gSheen})`} />
        <circle
          className="rcb-detail-lg"
          cx="60"
          cy="60"
          r="41.2"
          fill="none"
          stroke="#E8C984"
          strokeOpacity="0.34"
          strokeWidth="0.9"
        />
        <circle
          className="rcb-detail-lg"
          cx="60"
          cy="60"
          r="37.4"
          fill="none"
          stroke="#E8C984"
          strokeOpacity="0.14"
          strokeWidth="0.7"
        />
        <circle
          className="rcb-detail-lg"
          cx="60"
          cy="11.2"
          r="2.1"
          fill="#E85D3B"
        />
        <circle
          className="rcb-detail-lg"
          cx="60"
          cy="108.8"
          r="1.6"
          fill="#FAF0D2"
        />
        <circle
          className="rcb-detail-lg"
          cx="11.2"
          cy="60"
          r="1.6"
          fill="#FAF0D2"
        />
        <circle
          className="rcb-detail-lg"
          cx="108.8"
          cy="60"
          r="1.6"
          fill="#FAF0D2"
        />
      </>
    )
  }
  return null
}
