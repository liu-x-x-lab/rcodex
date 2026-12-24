import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { translateConsoleText } from "../src/lib/i18n-en.ts"

const CONSOLE_ROOT = path.resolve(import.meta.dirname, "..")
const SHOWCASE_PATH = path.join(CONSOLE_ROOT, "src/components/login-brand-showcase.tsx")
const LOGIN_PATH = path.join(CONSOLE_ROOT, "src/components/login-screen.tsx")
const CSS_PATH = path.join(CONSOLE_ROOT, "src/index.css")

test("极简版画舞台已脱离 rC 图形 Logo 与旧版三栏参数铭牌，并在窄屏保持可见", () => {
  const showcase = fs.readFileSync(SHOWCASE_PATH, "utf8")
  const css = fs.readFileSync(CSS_PATH, "utf8")

  // 脱离旧版 rC 雕塑与参数铭牌
  assert.doesNotMatch(showcase, /rc-login-poster|rc-login-mh-cut|rc-poster-monolith/)
  assert.doesNotMatch(showcase, /01 \/ LOCAL|多模型源热切|协作群与任务调度|亮暗主题同步/)

  // 窄屏可见且桌面端左栏保留双主题版画艺术，禁止用无上界 sm: 类覆盖 min-[860px]: 桌面全高
  assert.doesNotMatch(showcase, /hidden\s+min-\[860px\]:flex/)
  assert.doesNotMatch(showcase, /\bsm:(?:h-|px-|py-|text-)/)
  assert.match(showcase, /min-\[860px\]:h-full/)
  assert.match(showcase, /className="rc-horizon-stage relative flex/)
  assert.match(showcase, /#F3EFE8/)
  assert.match(showcase, /#141316/)
  assert.match(showcase, /#E86A42/)
  assert.match(showcase, /#1E3A5F/)
  assert.match(showcase, /block size-full dark:hidden/)
  assert.match(showcase, /hidden size-full dark:block/)

  // 极简字标与底部高对比宣言
  assert.match(showcase, />\s*rCodex\s*</)
  assert.match(showcase, />\s*Gateway Console\s*</)
  assert.match(showcase, /随时随地，驾驭研发。/)
  assert.match(showcase, /Self-Hosted AI Coding Gateway · 私有可控 · 多端直连/)
  assert.match(showcase, /text-\[#F5F3EE\]/)

  // CSS 支持亮暗切换与减少动态效果
  assert.match(css, /\.rc-horizon-stage\s*\{/)
  assert.match(css, /\.dark\s+\.rc-horizon-stage\s*\{/)
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*\.rc-horizon-drift/)
})

test("登录表单保留左右分栏、完整认证能力与主题语言切换并去除重复徽标", () => {
  const login = fs.readFileSync(LOGIN_PATH, "utf8")

  assert.match(login, /min-\[860px\]:grid-cols-\[minmax\(0,1\.38fr\)_minmax\(410px,496px\)\]/)
  assert.match(login, /<LoginBrandShowcase\s*\/>/)
  assert.doesNotMatch(login, /ShieldCheckIcon/)
  assert.doesNotMatch(login, /rCodex Console/)
  assert.match(login, /欢迎回来/)
  assert.match(login, /登录以进入 rCodex 控制台/)
  assert.match(login, /gatewayApi\.login/)
  assert.match(login, /gatewayApi\.captcha/)
  assert.match(login, /rc-login-user/)
  assert.match(login, /rc-login-pass/)
  assert.match(login, /rc-login-captcha/)
})

test("登录页新版文案均具备英文精确翻译", () => {
  const keys = [
    "rCodex 极简版画视觉画布",
    "随时随地，驾驭研发。",
    "Self-Hosted AI Coding Gateway · 私有可控 · 多端直连",
    "欢迎回来",
    "登录以进入 rCodex 控制台",
    "凭证仅保存在当前浏览器的本地授权缓存中。",
  ]

  for (const key of keys) {
    const translated = translateConsoleText(key, "en")
    assert.notEqual(translated, key)
    assert.doesNotMatch(translated, /[\u4e00-\u9fff]/)
  }
})
