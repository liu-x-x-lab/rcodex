#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { randomUUID } from "node:crypto";

const lib = "apps/mobile/lib/";
const baseline = "scripts/mobile_architecture_baseline.json";
const thresholds = { maxFileLines: 500, softFileLines: 400, maxNewScreenSetState: 3 };
const rules = {
  oversizedFiles: ["max-file-lines", 500, "拆分独立组件"],
  layerViolations: ["layer-import", 0, "经本域状态层或只读契约访问"],
  singletonRefs: ["no-singleton-instance", 0, "改用 AppScope 或构造注入"],
  rawRouteRefs: ["no-raw-page-route", 0, "改用 AppRouter"],
  screenSetState: ["god-screen-setstate", 3, "下沉局部状态"],
  frozenFiles: ["freeze-app-text", 0, "将新文案放入领域词表"],
};
const fields = Object.keys(rules);
const sum = map => Object.values(map).reduce((n, v) => n + (Array.isArray(v) ? v.length : v), 0);

function forbidden(file, uri, pkg) {
  const own = "package:" + pkg + "/";
  const target = uri.startsWith(own) ? path.posix.normalize(uri.slice(own.length))
    : uri.includes(":") ? uri : path.posix.join(path.posix.dirname(file), uri);
  const [root, domain, layer] = file.split("/");
  const feature = root === "features";
  const ui = /^(screens|widgets)\//.test(target) || /(^|\/)ui\//.test(target);
  if (["theme", "constants", "utils"].includes(root)) {
    return /^(screens|services|data|features\/[^/]+\/(ui|state|data))\//.test(target);
  }
  if (root === "models") return ui || target.startsWith("services/");
  if (feature && layer === "data") return ui || /^package:flutter\/(material|cupertino)\.dart$/.test(target);
  if (feature && layer === "state") return ui;
  if (["screens", "widgets"].includes(root) || (feature && layer === "ui")) {
    const other = /^features\/([^/]+)\/(state|data)\//.exec(target);
    return /^(services\/|package:(http|web_socket_channel|shared_preferences)\/|dart:io$)/.test(target)
      || Boolean(other && feature && domain !== other[1]);
  }
  return false;
}

// 遮蔽注释和字面量，保留 UTF-16 偏移，单独保存 import 的字符串值。
function lex(source, file, ignores, lineAt) {
  const literals = new Map();
  const tokens = /\/\/[^\n]*|\/\*|r?(?:'''|"""|'|")/g;
  let start = 0;
  const parts = [];
  for (let m; (m = tokens.exec(source));) {
    const token = m[0];
    if (token.startsWith("//")) {
      if (/^\/\/\s*arch-ignore\b/.test(token)) {
        const match = /^\/\/\s*arch-ignore:\s*([\w-]+)\s+\((.*)\)\s*$/.exec(token);
        const rule = match?.[1];
        const reason = match?.[2].trim();
        const valid = Boolean(reason && fields.some(k => rules[k][0] === rule)
          && !source.slice(source.lastIndexOf("\n", m.index - 1) + 1, m.index).trim());
        ignores.push({ file, line: lineAt(m.index), rule, reason, valid, comment: token.trim() });
      }
    } else if (token === "/*") {
      const block = /\/\*|\*\//g;
      block.lastIndex = tokens.lastIndex;
      let depth = 1;
      for (let b; depth && (b = block.exec(source));) depth += b[0] === "/*" ? 1 : -1;
      tokens.lastIndex = depth ? source.length : block.lastIndex;
    } else {
      const raw = token.startsWith("r");
      const quote = token.slice(raw ? 1 : 0);
      let end = tokens.lastIndex;
      while ((end = source.indexOf(quote, end)) >= 0) {
        let i = end;
        if (!raw) while (source[i - 1] === "\\") i--;
        if ((end - i) % 2 === 0) break;
        end++;
      }
      if (end < 0) end = source.length;
      literals.set(m.index, source.slice(tokens.lastIndex, end));
      tokens.lastIndex = Math.min(source.length, end + quote.length);
    }
    parts.push(source.slice(start, m.index), literals.has(m.index) ? "@" : " ",
      " ".repeat(tokens.lastIndex - m.index - 1));
    start = tokens.lastIndex;
  }
  return { code: parts.join("") + source.slice(start), literals };
}

function scan(old) {
  const data = { schemaVersion: 1, thresholds, summary: {} };
  for (const field of fields) data[field] = {};
  const pkg = fs.existsSync("apps/mobile/pubspec.yaml")
    ? /^name:\s*([\w]+)/m.exec(fs.readFileSync("apps/mobile/pubspec.yaml", "utf8"))?.[1]
    : "remote_vibecoding_mobile";
  const findings = [], ignores = [], improvements = [];
  let totalFiles = 0, totalLines = 0;
  for (const name of fs.readdirSync(lib, { recursive: true }).sort()) {
    if (!name.endsWith(".dart")) continue;
    const rel = name.split(path.sep).join("/");
    const file = lib + rel;
    if (!fs.lstatSync(file).isFile()) throw Error("非普通文件 " + file);
    const source = fs.readFileSync(file, "utf8");
    const ends = [];
    for (let i = -1; (i = source.indexOf("\n", i + 1)) >= 0;) ends.push(i);
    const lines = ends.length;
    totalFiles++;
    totalLines += lines;
    function lineAt(offset) {
      let lo = 0, hi = lines;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (ends[mid] < offset) lo = mid + 1;
        else hi = mid;
      }
      return lo + 1;
    }
    const local = [];
    const { code, literals } = lex(source, file, local, lineAt);
    ignores.push(...local);
    function ignored(rule, line) {
      return local.some(x => x.valid && x.rule === rule && x.line === line - 1);
    }
    function measure(field, matches) {
      const [rule, limit, fix] = rules[field];
      const before = old?.[field][file] ?? limit;
      const hits = matches && Array.from(matches, m => lineAt(m.index)).filter(n => !ignored(rule, n));
      const current = hits ? hits.length : lines;
      const line = hits ? (hits[before] ?? hits[limit]) : before + 1;
      if (!hits && current === before + 1 && ignored(rule, line)) {
        if (old?.[field][file] !== undefined) data[field][file] = before;
        return;
      }
      if (current > limit || field === "frozenFiles") data[field][file] = current;
      if (current <= limit && field !== "frozenFiles") return;
      const regression = Boolean(old && current > before);
      const priority = regression || (field === "oversizedFiles" && current > 1000) ? "P0"
        : field === "oversizedFiles" || field === "screenSetState" ? "P1" : "P2";
      findings.push({ priority, rule, file, line: hits ? line : Math.max(1, Math.min(line, lines)), before, current, regression, fix });
    }
    if (!/^(l10n\/(app_localizations[^/]*|domains\/[^/]+_translations)|services\/demo\/demo_seed_data)\.dart$/.test(rel))
      measure("oversizedFiles");
    if (rel === "l10n/app_text.dart") measure("frozenFiles");
    if (!/^(app\.dart$|mobile_bootstrap\.dart$|di\/)/.test(rel))
      measure("singletonRefs", code.matchAll(/\.\s*instance\b|\bstatic\s+(?:[\w$<>,?.]+\s+)*instance\b(?=\s*(?:=|;|{))/g));
    if (!rel.startsWith("routing/"))
      measure("rawRouteRefs", code.matchAll(/\b(?:(?:Material|Cupertino)PageRoute|Navigator\s*\.\s*(?:of\s*\([^)]*\)\s*\.\s*)?push\w*)\s*(?:<[^;()]*>)?\s*\(/g));
    if (/^(screens|features\/[^/]+\/ui)\/.*_screen\.dart$/.test(rel))
      measure("screenSetState", code.matchAll(/\bsetState\s*\(/g));
    const violations = new Set();
    for (const directive of code.matchAll(/\bimport\s+@[^;]*;/g)) {
      for (const token of directive[0].matchAll(/@/g)) {
        const offset = directive.index + token.index;
        const uri = literals.get(offset);
        const line = lineAt(offset);
        if (!uri || violations.has(uri) || !forbidden(rel, uri, pkg) || ignored("layer-import", line)) continue;
        violations.add(uri);
        const before = Number(old?.layerViolations[file]?.includes(uri) ?? false);
        findings.push({ priority: old && !before ? "P0" : "P1", rule: "layer-import", file, line,
          uri, before, current: 1, regression: Boolean(old && !before), fix: rules.layerViolations[2] });
      }
    }
    if (violations.size) data.layerViolations[file] = [...violations].sort();
  }
  if (!totalFiles) throw Error("未读取到 Dart 源码");
  data.summary = { totalFiles, totalLines, oversizedFileCount: Object.keys(data.oversizedFiles).length,
    layerViolationCount: sum(data.layerViolations), singletonRefCount: sum(data.singletonRefs),
    rawRouteRefCount: sum(data.rawRouteRefs), screenSetStateCount: sum(data.screenSetState),
    frozenLines: sum(data.frozenFiles) };
  if (old) for (const key of fields) {
    for (const [file, before] of Object.entries(old[key])) {
      if (Array.isArray(before)) {
        for (const uri of before) if (!data[key][file]?.includes(uri))
          improvements.push({ rule: rules[key][0], file, uri });
      } else if (!(file in data[key]) || data[key][file] < before) {
        improvements.push({ rule: rules[key][0], file, before, current: data[key][file] ?? 0 });
      }
    }
  }
  findings.sort((a, b) => a.priority.localeCompare(b.priority) || b.current - a.current
    || a.file.localeCompare(b.file, "en") || a.line - b.line);
  return { data, findings, ignores, improvements };
}

function writeAtomic(file, content) {
  const temp = file + "." + randomUUID() + ".tmp";
  fs.writeFileSync(temp, content, { flag: "wx" });
  try {
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

function describe(x) {
  return [x.priority, x.rule, x.file + ":" + x.line, x.uri ?? "",
    "基线 " + x.before + " → 当前 " + x.current, x.fix].join(" ");
}

function render(report, format) {
  if (format === "json") return JSON.stringify(report, null, 2) + "\n";
  const title = format === "md" ? "## " : "";
  const { summary: s, findings, ignores, improvements, regressions } = report;
  return [
    (title ? "# " : "") + "移动端架构体检报告", "",
    s.totalFiles + " 个文件，共 " + s.totalLines + " 行。回归 " + regressions + " 项，收紧 " + improvements.length + " 项。",
    "- 超限文件 " + s.oversizedFileCount + "，违规导入 " + s.layerViolationCount,
    "- 单例 " + s.singletonRefCount + "，裸路由 " + s.rawRouteRefCount,
    "- 超限页面 setState 合计 " + s.screenSetStateCount + "，冻结词表 " + s.frozenLines + " 行", "",
    title + "整改清单（按优先级排序）", "",
    ...findings.map(x => "- " + describe(x)), "",
    title + "arch-ignore 审计（" + ignores.length + "）", "",
    ...ignores.map(x => "- " + x.file + ":" + x.line + (x.valid ? " " : " 无效 ") + x.comment), "",
  ].join("\n");
}

function main() {
  const { values: v } = parseArgs({ options: {
    check: { type: "boolean" }, report: { type: "boolean" }, "update-baseline": { type: "boolean" },
    format: { type: "string" }, out: { type: "string" }, "allow-regression-reason": { type: "string" },
  } });
  const update = v["update-baseline"];
  const reason = v["allow-regression-reason"]?.trim();
  if ([v.check, v.report, update].filter(Boolean).length !== 1 ||
      (!v.report && (v.format || v.out)) || !["text", "md", "json"].includes(v.format ?? "text") ||
      (reason !== undefined && (!update || !reason))) throw Error("参数无效，请选择 --check、--report 或 --update-baseline");
  const old = fs.existsSync(baseline) ? JSON.parse(fs.readFileSync(baseline, "utf8")) : null;
  if (!old && v.check) throw Error("缺少基线");
  if (old && (old.schemaVersion !== 1 || fields.some(k => !old[k]))) throw Error("基线格式错误");
  const { data, findings, ignores, improvements } = scan(old);
  const failures = findings.filter(x => x.regression);
  const invalid = ignores.filter(x => !x.valid);
  if (v.report) {
    const content = render({ summary: data.summary, regressions: failures.length, improvements, findings, ignores }, v.format);
    if (v.out) {
      // 只覆盖独立报告，防止 --out 意外破坏源码或基线（含父目录别名）。
      const dest = path.join(fs.realpathSync(path.dirname(v.out)), path.basename(v.out));
      if (dest === path.join(fs.realpathSync("scripts"), path.basename(baseline)) ||
          (fs.existsSync(dest) && (!fs.lstatSync(dest).isFile() || !/\.(md|json|txt)$/i.test(dest))))
        throw Error("报告路径无效");
      writeAtomic(dest, content);
    } else process.stdout.write(content);
    return;
  }
  for (const x of invalid) console.error(x.file + ":" + x.line, "arch-ignore 需要有效规则和非空理由");
  if (invalid.length || (failures.length && !reason)) {
    for (const x of failures) console.error(describe(x));
    process.exitCode = 1;
    return;
  }
  if (update) {
    if (old && !failures.length && !improvements.length) throw Error("没有可收紧的指标，基线未变");
    data.generatedAt = new Date().toISOString();
    data.audit = old?.audit ?? [];
    if (failures.length) data.audit.push({ at: data.generatedAt, reason, regressions: failures });
    writeAtomic(baseline, JSON.stringify(data, null, 2) + "\n");
  }
  console.log(update ? "已更新基线" : "检查通过", data.summary);
}

try {
  main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
