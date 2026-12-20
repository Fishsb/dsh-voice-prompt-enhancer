'use strict';
// release.mjs P1-3/P1-4/P1-5 回归锁（2026-12-19）
// 覆盖：import 无副作用；测试清单从 package.json 派生（含 gate-shell-decl-consistency.cjs）；
// bump 后 package-lock 顶层/root 版本同步；发布预检计划含 gate 与 sync-prompts；dry-run 不写。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const ROOT = path.join(__dirname, '..');
const RELEASE = path.join(ROOT, 'scripts', 'release.mjs');
const modReady = import(pathToFileURL(RELEASE).href);

test('REL-01 import release.mjs 无副作用：不 build/bump/pack/commit/tag/push 并导出纯函数', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-import-'));
  try {
    fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
    fs.copyFileSync(RELEASE, path.join(dir, 'scripts', 'release.mjs'));
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ version: '1.0.0', scripts: { test: 'node --test test/x.test.cjs' } }, null, 2) + '\n');
    fs.writeFileSync(path.join(dir, 'import-probe.mjs'), "import * as m from './scripts/release.mjs'; console.log('EXPORTS:' + Object.keys(m).sort().join(','));\n");
    const p = spawnSync(process.execPath, ['import-probe.mjs'], { cwd: dir, encoding: 'utf8', timeout: 30000 });
    assert.equal(p.status, 0, 'import 必须成功且不执行发布流程：\n' + String(p.stdout || '') + String(p.stderr || ''));
    const exportLine = String(p.stdout || '').split('\n').find((l) => l.startsWith('EXPORTS:')) || '';
    const exports = exportLine.slice('EXPORTS:'.length).split(',');
    for (const key of ['buildPreflightPlan', 'computeNextVersion', 'deriveTestFiles', 'main', 'syncPackageLockVersion']) {
      assert.ok(exports.includes(key), '必须导出 ' + key + '；实得 ' + exportLine);
    }
    assert.equal(fs.existsSync(path.join(dir, 'plugin-host.js')), false, 'import 不得产生 build 产物');
    assert.equal(fs.existsSync(path.join(dir, 'package-lock.json')), false, 'import 不得产生锁文件');
    assert.equal(fs.readFileSync(path.join(dir, 'package.json'), 'utf8').includes('"version": "1.0.0"'), true, 'import 不得 bump 版本');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('REL-02 版本计算与测试清单派生（含 gate-shell-decl-consistency.cjs）', async () => {
  const m = await modReady;
  assert.equal(m.computeNextVersion('3.5.2', []), '3.5.3');
  assert.equal(m.computeNextVersion('3.5.2', ['--minor']), '3.6.0');
  assert.equal(m.computeNextVersion('3.5.2', ['--major']), '4.0.0');
  assert.equal(m.computeNextVersion('3.5.2', ['--version', '9.9.9']), '9.9.9');
  const files = m.deriveTestFiles({ scripts: { test: 'node --test test/a.test.cjs test/gate-shell-decl-consistency.cjs' } });
  assert.deepEqual(files, ['test/a.test.cjs', 'test/gate-shell-decl-consistency.cjs']);
  assert.ok(files.includes('test/gate-shell-decl-consistency.cjs'));
});

test('REL-03 bump 后 package-lock 顶层与 packages[""] 版本同步', async () => {
  const m = await modReady;
  const lock = { name: 'x', version: '1.0.0', packages: { '': { name: 'x', version: '1.0.0', engines: { dsh: '>=1' } } } };
  m.syncPackageLockVersion(lock, '1.1.0');
  assert.equal(lock.version, '1.1.0');
  assert.equal(lock.packages[''].version, '1.1.0');
  assert.equal(lock.packages[''].name, 'x');
});

test('REL-04 预检计划含七环 gate 与 sync-prompts --check，并使用 package.json 派生的测试清单', async () => {
  const m = await modReady;
  const plan = m.buildPreflightPlan({
    pkg: { scripts: { test: 'node --test test/a.test.cjs test/gate-shell-decl-consistency.cjs' } },
    npmCli: '/fake/npm-cli.js',
    rootDir: '/repo',
  });
  const names = plan.map((s) => s.name).join('|');
  assert.match(names, /build-host --check/);
  assert.match(names, /build-client --check/);
  assert.match(names, /gate --accept-unjudged=arch-claims,cards/);
  assert.match(names, /sync-prompts --check/);
  const gate = plan.find((s) => s.name.startsWith('gate'));
  assert.ok(gate.args.includes('--accept-unjudged=arch-claims,cards'), 'gate 必须带基线接纳参数');
  const sync = plan.find((s) => s.name.startsWith('sync-prompts'));
  assert.ok(sync.args.includes('--check'), 'sync-prompts 必须 --check');
  const tests = plan.find((s) => s.name === 'full tests');
  assert.ok(tests.args.includes('test/gate-shell-decl-consistency.cjs'));
});

test('REL-05 dry-run 只执行预检，不写 package/lock、不 build/pack/git', async () => {
  const m = await modReady;
  const calls = [];
  const writes = [];
  const code = await m.main(['--dry-run'], {
    readFile: () => JSON.stringify({ version: '3.5.2', scripts: { test: 'node --test test/a.test.cjs' } }),
    writeFile: (p, c) => writes.push({ p, c }),
    run: (cmd, args) => calls.push({ cmd, args }),
    resolveNpmCli: () => '/fake/npm-cli.js',
    log: () => {},
    error: () => {},
    sh: () => { throw new Error('dry-run 不得执行 sh'); },
  });
  assert.equal(code, 0);
  assert.equal(writes.length, 0, 'dry-run 不得写 package.json/package-lock');
  assert.ok(calls.length >= 4, 'dry-run 应执行预检命令');
  assert.ok(calls.some((c) => c.args.includes('--accept-unjudged=arch-claims,cards')), 'dry-run 必须执行 gate');
  assert.ok(calls.some((c) => c.args.includes('--check') && c.args.some((a) => String(a).endsWith('sync-prompts.mjs'))), 'dry-run 必须执行 sync-prompts --check');
  assert.ok(!calls.some((c) => c.args.includes('pack') || c.args.includes('commit') || c.args.includes('push')), 'dry-run 不得 pack/commit/push');
});

test('REL-06 release 只显式 add 发布产物路径，不再 git add -A；PROJECT-CARDS 被 gitignore', async () => {
  const m = await modReady;
  const paths = m.releaseStagePaths('9.9.9');
  for (const p of ['package.json', 'package-lock.json', 'plugin-host.js', 'lib/client.cjs', 'CHANGELOG.md', 'README.md', 'README.en.md', 'release-notes/9.9.9.md']) {
    assert.ok(paths.includes(p), '显式发布路径必须包含 ' + p);
  }
  assert.equal(paths.includes('PROJECT-CARDS.md'), false, '不得把本地卡片带入发布');
  const src = fs.readFileSync(RELEASE, 'utf8');
  assert.equal(src.includes("['add', '-A']"), false, 'release.mjs 不得裸用 git add -A');
  const ignore = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
  assert.match(ignore, /^PROJECT-CARDS\.md$/m, '.gitignore 必须覆盖 PROJECT-CARDS.md');
});

test('REL-07 clean-tree 判据按路径过滤，脏源码不得被 release 放过', async () => {
  const m = await modReady;
  const status = ' M package.json\n M src/host/app.cjs\n?? PROJECT-CARDS.md\n';
  assert.deepEqual(m.dirtyWorktreePaths(status, ['package.json']), ['src/host/app.cjs', 'PROJECT-CARDS.md']);
  assert.deepEqual(m.dirtyWorktreePaths('', []), []);
});

test('REL-08 发布前文档版本一致性检查（缺一即拒绝）', async () => {
  const m = await modReady;
  const ok = m.releaseDocErrors('9.9.9', {
    exists: () => true,
    read: (p) => ({ 'CHANGELOG.md': '## [9.9.9]\n', 'README.md': '#v9.9.9', 'README.en.md': '#v9.9.9' }[p] || ''),
  });
  assert.deepEqual(ok, []);
  const bad = m.releaseDocErrors('9.9.9', {
    exists: () => false,
    read: (p) => ({ 'CHANGELOG.md': '## [9.9.8]\n', 'README.md': 'old', 'README.en.md': 'old' }[p] || ''),
  });
  assert.ok(bad.some((e) => e.includes('release-notes/9.9.9.md')));
  assert.ok(bad.some((e) => e.includes('CHANGELOG.md')));
  assert.ok(bad.some((e) => e.includes('README.md')));
});
