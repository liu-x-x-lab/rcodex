import { useId } from "react"
import { useI18n } from "@/lib/i18n"

// 每 7.5° 一格，四个方位加长。刻度与主题无关，输入凭据时复用同一组节点。
const ticks = Array.from({ length: 48 }, (_, i) => {
  const cardinal = i % 12 === 0
  const major = i % 2 === 0
  return (
    <line
      key={i}
      transform={`rotate(${i * 7.5} 280 280)`}
      x1={cardinal ? 494 : major ? 498 : 501}
      x2={cardinal ? 512 : major ? 508 : 506}
      y1="280"
      y2="280"
      strokeWidth={cardinal ? 1.2 : major ? 0.95 : 0.65}
      strokeOpacity={cardinal ? 0.85 : major ? 0.65 : 0.35}
    />
  )
})

export function LoginBrandShowcase() {
  const uid = useId()
  const { isEnglish } = useI18n()
  return (
    <section className="rc-login-brand-stage" aria-label="rCodex">
      <div className="rc-login-stage-center-glow" aria-hidden="true"></div>
      <div className="rc-login-brand-stage__inner">
        <div className="rc-login-stage-top-block">
          <header className="rc-login-stage-header">
            <div className="rc-login-stage-brand">
              <svg
                viewBox="0 0 64 64"
                width="22"
                height="22"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M 20 49 V 28 A 12 12 0 0 1 32 16 H 44"
                  stroke="currentColor"
                  strokeWidth="8.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <circle cx="40" cy="40" r="7.2" fill="var(--brand-dot)" />
              </svg>
              <span>
                <span className="rc-login-stage-brand__r">r</span>Codex
              </span>
            </div>
            <span className="rc-login-stage-meta-mono">GATEWAY · CONSOLE</span>
          </header>
          <div className="rc-login-hairline-rule" aria-hidden="true"></div>
        </div>
        <div className="rc-login-meridian-slot">
          <svg
            className="rc-login-meridian-svg"
            viewBox="0 0 560 560"
            fill="none"
            aria-hidden="true"
          >
            <defs>
              <linearGradient
                id={`${uid}-r-sculpt-grad`}
                x1="15.33"
                y1="9.38"
                x2="42.71"
                y2="47.48"
                gradientUnits="userSpaceOnUse"
              >
                <stop offset="0%" stopColor="var(--sculpt-top)" />
                <stop offset="52%" stopColor="var(--sculpt-mid)" />
                <stop offset="100%" stopColor="var(--sculpt-edge)" />
              </linearGradient>
              <radialGradient
                id={`${uid}-dot-sculpt-grad`}
                cx="0.34"
                cy="0.30"
                r="0.72"
              >
                <stop offset="0%" stopColor="var(--brand-dot-hi)" />
                <stop offset="48%" stopColor="var(--brand-dot)" />
                <stop offset="100%" stopColor="var(--brand-dot-deep)" />
              </radialGradient>
              <radialGradient
                id={`${uid}-dot-ambient-glow`}
                cx="0.5"
                cy="0.5"
                r="0.5"
              >
                <stop
                  offset="0%"
                  stopColor="var(--brand-dot)"
                  stopOpacity="0.34"
                />
                <stop
                  offset="42%"
                  stopColor="var(--brand-dot)"
                  stopOpacity="0.11"
                />
                <stop
                  offset="100%"
                  stopColor="var(--brand-dot)"
                  stopOpacity="0"
                />
              </radialGradient>
              <filter
                id={`${uid}-sculpt-shadow`}
                x="-60%"
                y="-60%"
                width="220%"
                height="220%"
              >
                <feDropShadow
                  dx="0"
                  dy="10"
                  stdDeviation="12"
                  floodColor="#000000"
                  floodOpacity="0.34"
                />
              </filter>
            </defs>
            <g stroke="var(--stage-ring-minor)" strokeWidth="0.9">
              <line x1="280" y1="46" x2="280" y2="514" />
              <line x1="46" y1="280" x2="514" y2="280" />
            </g>
            <g
              fill="var(--stage-muted)"
              fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
              fontSize="10.5"
              letterSpacing="1.4"
              textAnchor="middle"
              opacity="0.78"
            >
              <text x="280" y="30">
                090°
              </text>
              <text x="536" y="284" textAnchor="start">
                000°
              </text>
              <text x="24" y="284" textAnchor="end">
                180°
              </text>
            </g>
            <circle
              cx="280"
              cy="280"
              r="224"
              stroke="var(--stage-ring-major)"
              strokeWidth="1"
            />
            <circle
              cx="280"
              cy="280"
              r="196"
              stroke="var(--stage-ring-minor)"
              strokeWidth="0.9"
            />
            <circle
              cx="280"
              cy="280"
              r="164"
              stroke="var(--stage-ring-minor)"
              strokeWidth="0.9"
              strokeDasharray="2.5 5.5"
            />
            <circle
              cx="280"
              cy="280"
              r="128"
              stroke="var(--stage-ring-faint)"
              strokeWidth="0.9"
            />
            <g stroke="var(--stage-tick)">{ticks}</g>
            <g className="rc-login-orbit-spin-cw">
              <ellipse
                cx="280"
                cy="280"
                rx="206"
                ry="74"
                transform="rotate(-23.5 280 280)"
                stroke="var(--stage-orbit)"
                strokeWidth="0.95"
              />
              <ellipse
                cx="280"
                cy="280"
                rx="188"
                ry="64"
                transform="rotate(-23.5 280 280)"
                stroke="var(--brand-dot)"
                strokeOpacity="0.28"
                strokeWidth="0.9"
                strokeDasharray="4 6"
              />
              <circle cx="445" cy="183" r="3.4" fill="var(--brand-dot)" />
              <circle
                cx="114"
                cy="368"
                r="2.6"
                fill="var(--stage-ink)"
                fillOpacity="0.55"
              />
            </g>
            <g>
              <path
                d="M 461.87 385 A 210 210 0 0 1 98.13 385"
                stroke="var(--brand-dot)"
                strokeWidth="1.65"
                strokeLinecap="round"
              />
              <circle
                cx="461.87"
                cy="385"
                r="3.6"
                fill="var(--stage-bg)"
                stroke="var(--brand-dot)"
                strokeWidth="1.5"
              />
              <circle
                cx="98.13"
                cy="385"
                r="3.6"
                fill="var(--stage-bg)"
                stroke="var(--brand-dot)"
                strokeWidth="1.5"
              />
              <line
                x1="280"
                y1="490"
                x2="280"
                y2="520"
                stroke="var(--brand-dot)"
                strokeWidth="1.2"
              />
              <polygon
                points="280,498 284,506 280,514 276,506"
                fill="var(--brand-dot)"
              />
              <text
                x="280"
                y="542"
                fill="var(--brand-dot)"
                fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                fontSize="10.5"
                letterSpacing="1.6"
                textAnchor="middle"
                opacity="0.92"
              >
                270° · GATEWAY
              </text>
            </g>
            <g>
              <circle
                cx="313.6"
                cy="313.6"
                r="108"
                fill={`url(#${uid}-dot-ambient-glow)`}
              />
              <circle
                className="rc-login-radar-ring-pulse"
                cx="313.6"
                cy="313.6"
                r="56"
                stroke="var(--brand-dot)"
                strokeOpacity="0.34"
                strokeWidth="0.9"
              />
              <circle
                cx="313.6"
                cy="313.6"
                r="42"
                stroke="var(--brand-dot)"
                strokeOpacity="0.45"
                strokeWidth="0.9"
                strokeDasharray="2 4"
              />
              <line
                x1="262"
                y1="313.6"
                x2="365"
                y2="313.6"
                stroke="var(--brand-dot)"
                strokeOpacity="0.22"
                strokeWidth="0.8"
              />
              <line
                x1="313.6"
                y1="262"
                x2="313.6"
                y2="365"
                stroke="var(--brand-dot)"
                strokeOpacity="0.22"
                strokeWidth="0.8"
              />
              <g filter={`url(#${uid}-sculpt-shadow)`}>
                <g transform="translate(145.6 145.6) scale(4.2)">
                  <path
                    d="M 20 49 V 28 A 12 12 0 0 1 32 16 H 44"
                    stroke={`url(#${uid}-r-sculpt-grad)`}
                    strokeWidth="8.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <path
                    d="M 19.3 48.2 V 28 A 11.4 11.4 0 0 1 31.4 15.3 H 43.4"
                    stroke="#ffffff"
                    strokeOpacity="0.26"
                    strokeWidth="2.1"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </g>
              </g>
              <circle
                cx="313.6"
                cy="313.6"
                r="30.2"
                fill={`url(#${uid}-dot-sculpt-grad)`}
                filter={`url(#${uid}-sculpt-shadow)`}
              />
            </g>
          </svg>
          <div className="rc-login-meridian-caption">
            <h2>
              {isEnglish
                ? "Command your AI team, anywhere"
                : "随时随地，指挥你的 AI 团队"}
            </h2>
            <span
              className="rc-login-meridian-caption__bar"
              aria-hidden="true"
            ></span>
            <p>
              {isEnglish
                ? "Multi-scenario · Private · Cross-device"
                : "多场景适配 · 私有可控 · 多端直连"}
            </p>
          </div>
        </div>
        <div className="rc-login-stage-bottom-block">
          <div className="rc-login-hairline-rule" aria-hidden="true"></div>
          <footer className="rc-login-stage-bottom-meta">
            <span>
              {isEnglish
                ? "Open-source, self-hosted multi-agent platform"
                : "开源自托管多智能体协作平台"}
            </span>
            <span className="rc-login-stage-domain">
              <span
                className="rc-login-stage-domain__dot"
                aria-hidden="true"
              ></span>
              <span>rcodex.org</span>
            </span>
          </footer>
        </div>
      </div>
    </section>
  )
}
