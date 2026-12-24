import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { translateConsoleText } from "../src/lib/i18n-en.ts"

const CONSOLE_ROOT = path.resolve(import.meta.dirname, "..")
const SHOWCASE_PATH = path.join(CONSOLE_ROOT, "src/components/login-brand-showcase.tsx")
const LOGIN_PATH = path.join(CONSOLE_ROOT, "src/components/login-screen.tsx")
const CSS_PATH = path.join(CONSOLE_ROOT, "src/index.css")

test("品牌舞台保留 r-Branch 标志、双语宣言与动效减弱适配", () => {
  const showcase = fs.readFileSync(SHOWCASE_PATH, "utf8")
  const css = fs.readFileSync(CSS_PATH, "utf8")

  // 脱离旧版 rC 雕塑与参数铭牌
  assert.doesNotMatch(showcase, /rc-login-poster|rc-login-mh-cut|rc-poster-monolith/)
  assert.doesNotMatch(showcase, /01 \/ LOCAL|多模型源热切|协作群与任务调度|亮暗主题同步/)

  // 保留 r-Branch 品牌舞台与双语标题
  assert.match(showcase, /className="rc-login-brand-stage"/)
  assert.match(showcase, /M 20 49 V 28 A 12 12 0 0 1 32 16 H 44/)
  assert.match(showcase, /GATEWAY · CONSOLE/)
  assert.match(showcase, /随时随地，指挥你的 AI 团队/)
  assert.match(showcase, /开源自托管多智能体协作平台/)
  assert.match(showcase, /rcodex\.org/)

  // CSS 支持减少动态效果
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/)
})

test("登录表单保留左右分栏、Token 优先认证、账号密码折叠与验证码", () => {
  const login = fs.readFileSync(LOGIN_PATH, "utf8")

  assert.match(login, /<LoginBrandShowcase\s*\/>/)
  assert.match(login, /BrandBranchMark/)
  assert.match(login, /连接工作台/)
  assert.match(login, /账号密码登录/)
  assert.match(login, /gatewayApi\.tokenLogin/)
  assert.match(login, /gatewayApi\.login/)
  assert.match(login, /gatewayApi\.captcha/)
  assert.match(login, /rc-login-token/)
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
