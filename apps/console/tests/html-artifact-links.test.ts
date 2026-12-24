import assert from "node:assert/strict"
import test from "node:test"
import {
  extractHtmlArtifactLinks,
  isEligibleHtmlArtifactHref,
} from "../src/lib/html-artifact-links.ts"

test("放行协作群独立交付目录与相对交付路径下的 HTML 交互稿（含嵌套 index.html）", () => {
  const validHrefs = [
    "file:///data/remote_vibecoding_app/services/gateway/data/botgroups/product-design-studio/workspace/flow-redesign.html",
    "file:///data/remote_vibecoding_app/services/gateway/data/botgroups/product-design-studio/workspace/mobile-proto/index.html",
    "file:///data/remote_vibecoding_app/services/gateway/data/botgroups/product-design-studio/deliverables/card.htm",
    "deliverables/ui-v2/index.html",
    "./workspace/preview-card.html",
    "flow-preview.html",
    "drafts/panel-v2.html",
  ]
  for (const href of validHrefs) {
    assert.equal(isEligibleHtmlArtifactHref(href), true, `预期放行交付 HTML：${href}`)
  }
})

test("排除构建产物、依赖目录、工作树源码路径以及非交付目录的 index.html", () => {
  const excludedHrefs = [
    "file:///data/remote_vibecoding_app/services/gateway/dist/console/index.html",
    "file:///data/remote_vibecoding_app/services/gateway/data/botgroups/_worktrees/product-design-studio/apps/console/index.html",
    "file:///data/remote_vibecoding_app/services/gateway/data/botgroups/product-design-studio/workspace/dist/index.html",
    "apps/console/index.html",
    "apps/desktop/index.html",
    "services/gateway/src/console-assets/legacy.html",
    "dist/console/index.html",
    "build/index.html",
    "node_modules/demo-pkg/example.html",
    "apps/console/playwright-report/index.html",
    "index.html",
    "./index.html",
  ]
  for (const href of excludedHrefs) {
    assert.equal(isEligibleHtmlArtifactHref(href), false, `预期排除工程 HTML：${href}`)
  }
})

test("从 Markdown 提取交互稿链接时保留交付稿并跳过构建 index.html 与代码块示例", () => {
  const markdown = [
    "已构建 [index.html](file:///data/remote_vibecoding_app/services/gateway/dist/console/index.html) 与 [apps/console/index.html](apps/console/index.html)。",
    "最新设计原型：[交互流优化稿](file:///data/remote_vibecoding_app/services/gateway/data/botgroups/product-design-studio/workspace/flow-v2.html#L10)。",
    "```md",
    "[示例原型](deliverables/ignored-in-codeblock.html)",
    "```",
  ].join("\n")

  const links = extractHtmlArtifactLinks(markdown)
  assert.equal(links.length, 1)
  assert.equal(links[0]!.fileName, "flow-v2.html")
  assert.equal(links[0]!.label, "交互流优化稿")
})
