import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { spawnSync } from "node:child_process";

function fixture(t, initial = {}) {
  const cwd = fs.mkdtempSync(path.join(import.meta.dirname, ".mobile-check-"));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  fs.mkdirSync(path.join(cwd, "scripts"));
  function put(file, content) {
    const dest = path.join(cwd, "apps/mobile/lib", file);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    if (content === null) fs.unlinkSync(dest);
    else fs.writeFileSync(dest, content);
  }
  function run(status, ...args) {
    const result = spawnSync(process.execPath, [path.join(import.meta.dirname, "check_mobile_architecture.mjs"), ...args],
      { cwd, encoding: "utf8" });
    if (result.error) throw result.error;
    assert.equal(result.status, status, result.stderr + result.stdout);
    return status ? result.stderr : result.stdout;
  }
  put("empty.dart", "");
  for (const [file, content] of Object.entries(initial)) put(file, content);
  run(0, "--update-baseline");
  const base = () => JSON.parse(fs.readFileSync(path.join(cwd, "scripts/mobile_architecture_baseline.json")));
  const report = () => JSON.parse(run(0, "--report", "--format", "json"));
  return { cwd, run, put, base, report };
}

test("物理行按换行符统计，冻结词表、豁免路径和 500 行边界", t => {
  const { put, run } = fixture(t, { "l10n/app_text.dart": "a\n" });
  put("a.dart", "\n".repeat(500) + "tail");
  for (const file of ["l10n/app_localizations_en.dart", "l10n/domains/a_translations.dart", "services/demo/demo_seed_data.dart"])
    put(file, "\n".repeat(700));
  run(0, "--check");
  put("a.dart", "\r\n".repeat(501));
  put("l10n/app_text.dart", "a\nb\n");
  const errors = run(1, "--check");
  assert.match(errors, /max-file-lines .*a.dart:501 .*500.*501/);
  assert.match(errors, /freeze-app-text .*app_text.dart:2/);
});

test("依赖矩阵按文件和原始 URI 锁定，识别本包、相对和条件导入", t => {
  const { put, run, report } = fixture(t, { "theme/a.dart": "import '../services/a.dart';" });
  put("features/a/ui/a.dart", "import '../state/a.dart';");
  put("features/a/data/a.dart", "import 'package:rcodex_core/core.dart';");
  put("models/a.dart", "// import '../services/b.dart';\nimport '../utils/a.dart';");
  run(0, "--check");
  put("theme/a.dart", "import '../services/b.dart';");
  put("features/a/ui/a.dart", "import '../../b/state/a.dart'; import 'package:http/http.dart';");
  put("features/a/data/a.dart", "import 'package:flutter/material.dart';");
  put("features/a/state/a.dart", "import '../ui/a.dart';");
  put("models/a.dart", "import 'ok.dart' if (dart.library.io) 'package:remote_vibecoding_mobile/services/a.dart';");
  put("widgets/a.dart", 'import "../services/a.dart";');
  assert.match(run(1, "--check"), /layer-import/);
  assert.equal(report().regressions, 7);
  run(1, "--update-baseline");
});

test("剥离注释、原始和多行字符串，限制单例、裸路由和页面刷新", t => {
  const { put, run, report } = fixture(t);
  const route = "Navigator.of(context).push<void>(MaterialPageRoute<void>());";
  const singleton = "static final A instance = A(); static A get instance => A.instance;";
  const state = "setState(() {});\n";
  put("routing/router.dart", route);
  for (const file of ["di/a.dart", "app.dart", "mobile_bootstrap.dart"]) put(file, singleton);
  put("screens/a_screen.dart", state.repeat(3) + "/* /* x */ A.instance */\nr'A.instance';\n'''setState(\nNavigator.push(''';");
  put("other.dart", state.repeat(5));
  run(0, "--check");
  put("features/a/ui/a_screen.dart", state.repeat(4) + route + "Navigator.pushNamed(c, CupertinoPageRoute());" + singleton);
  const counts = Object.fromEntries(report().findings.map(x => [x.rule, x.current]));
  assert.deepEqual(counts, { "no-singleton-instance": 3, "no-raw-page-route": 4, "god-screen-setstate": 4 });
  run(1, "--check");
});

test("豁免只匹配紧邻行和指定规则，空理由及伪指令无效", t => {
  const { put, run, report } = fixture(t);
  const valid = "// arch-ignore: no-singleton-instance (平台桥接)\n";
  put("a.dart", valid + "A.instance;");
  run(0, "--check");
  assert.equal(report().ignores[0].reason, "平台桥接");
  for (const body of [valid.replace("平台桥接", " "), valid + "\n", "'''\n" + valid + "''';\n", valid + "Navigator.push(c);"]) {
    put("a.dart", body + "A.instance;");
    run(1, "--check");
  }
});

test("收紧后拒绝反弹，特批记录保留，删除锁定，空更新不写回", t => {
  const { put, run, base } = fixture(t, { "a.dart": "\n".repeat(510) });
  const update = "--update-baseline";
  run(1, update);
  put("a.dart", "\n".repeat(505));
  run(0, "--check");
  run(0, update);
  put("a.dart", "\n".repeat(506));
  run(1, "--check");
  run(1, update);
  run(1, update, "--allow-regression-reason", " ");
  assert.equal(base().oversizedFiles["apps/mobile/lib/a.dart"], 505);
  run(0, update, "--allow-regression-reason", "评审同意临时迁移");
  put("a.dart", null);
  run(0, update);
  assert.deepEqual(base().oversizedFiles, {});
  assert.equal(base().audit[0].reason, "评审同意临时迁移");
  put("a.dart", "\n".repeat(501));
  run(1, "--check");
});

test("体检只读且稳定排序，支持三种格式与文件输出", t => {
  const { cwd, put, run, report, base } = fixture(t, { "a.dart": "\n".repeat(501), "b.dart": "B.instance;" });
  const original = base();
  put("c.dart", "Navigator.push(c);");
  const result = report();
  assert.deepEqual(result.findings.map(x => x.priority), ["P0", "P1", "P2"]);
  assert.deepEqual(report(), result);
  assert.match(run(0, "--report"), /P0.*\n.*P1.*\n.*P2/);
  run(0, "--report", "--format", "md", "--out", "report.md");
  assert.match(fs.readFileSync(path.join(cwd, "report.md"), "utf8"), /^# 移动端架构/);
  run(1, "--report", "--out", "scripts/mobile_architecture_baseline.json");
  assert.deepEqual(base(), original);
});
