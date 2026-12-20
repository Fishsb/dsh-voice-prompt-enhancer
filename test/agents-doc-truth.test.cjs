'use strict';
// AGENTS.md / docs/compatibility-matrix.md 文档真值锁（P1-8 起；T16 · 2026-12-19 扩展 P2 批）
// 只读证据：版本占位符 / PLUGIN_VERSION 命中数 / 数量读数 / 退役引用 / 行号引用 / RPC fetch 形式。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const AGENTS = path.join(ROOT, 'AGENTS.md');
const skipIfNoAgents = fs.existsSync(AGENTS) ? {} : { skip: 'AGENTS.md 不在（gitignore / 干净 checkout）' };

function walkFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((ent) => {
    const full = path.join(dir, ent.name);
    return ent.isDirectory() ? walkFiles(full) : [full];
  });
}

test('DOC-01 AGENTS 版本红线/数量读数与磁盘实测一致', skipIfNoAgents, () => {
  const product = read('plugin-host.js');
  const count = product.split('PLUGIN_VERSION').length - 1;
  const agents = read('AGENTS.md');
  assert.ok(agents.includes('PLUGIN_VERSION` 在产物内命中 **' + count + ' 处**'), 'AGENTS 必须写实际命中数 ' + count);
  assert.equal(product.split('__DASH_PLUGIN_VERSION__').length - 1, 0, '产物内不得有 __DASH_PLUGIN_VERSION__');

  const clientFiles = walkFiles(path.join(ROOT, 'src/client')).filter((f) => f.endsWith('.cjs'));
  let lines = 0;
  let noEol = 0;
  for (const f of clientFiles) {
    const text = fs.readFileSync(f, 'utf8');
    lines += text.split('\n').length - 1;
    if (!text.endsWith('\n')) noEol += 1;
  }
  assert.ok(agents.includes('实为 ' + clientFiles.length + ' 个 .cjs / ' + lines + ' 行'), 'AGENTS 必须写实际 client 件数/行数');
  assert.ok(agents.includes('逐文件求和 = ' + lines), 'AGENTS 必须写 wc -l 口径 ' + lines);
  assert.ok(agents.includes('逐文件求和 = ' + (lines + noEol)), 'AGENTS 必须写含无尾换行口径 ' + (lines + noEol));

  const hostFiles = walkFiles(path.join(ROOT, 'src/host')).filter((f) => f.endsWith('.cjs'));
  let hostLines = 0;
  let hostNoEol = 0;
  for (const f of hostFiles) {
    const text = fs.readFileSync(f, 'utf8');
    hostLines += text.split('\n').length - 1;
    if (!text.endsWith('\n')) hostNoEol += 1;
  }
  assert.ok(agents.includes('实为 ' + hostFiles.length + ' 个 .cjs / ' + hostLines + ' 行'),
    'AGENTS 必须写实际 src/host 件数/行数 ' + hostFiles.length + '/' + hostLines);
  assert.ok(agents.includes('逐文件求和 = ' + hostLines), 'AGENTS 必须写 src/host wc -l 口径 ' + hostLines);
  assert.ok(agents.includes('逐文件求和 = ' + (hostLines + hostNoEol)), 'AGENTS 必须写 src/host 含无尾换行口径 ' + (hostLines + hostNoEol));
  assert.ok(agents.includes('含无尾换行口径 ' + (hostLines + hostNoEol)), 'AGENTS src/host 汇总行必须写含无尾换行口径 ' + (hostLines + hostNoEol));

  const notes = fs.readdirSync(path.join(ROOT, 'release-notes')).filter((f) => f.endsWith('.md'));
  assert.equal(notes.length, 11, 'release-notes 应为 11 个');
  assert.ok(agents.includes('现保留 **' + notes.length + ' 个**'), 'AGENTS 必须写 release-notes 实际数量');

  const internalDir = path.join(ROOT, 'docs/internal');
  if (fs.existsSync(internalDir)) {
    const entries = fs.readdirSync(internalDir).filter((n) => !n.startsWith('.')).length;
    const files = walkFiles(internalDir).length;
    assert.ok(agents.includes('现 ' + entries + ' 个顶层条目 / ' + files + ' 个文件'), 'AGENTS 必须写 docs/internal 实测数 ' + entries + '/' + files);
  }

  const testFiles = fs.readdirSync(path.join(ROOT, 'test')).filter((f) => f.endsWith('.test.cjs'));
  assert.ok(agents.includes('**' + testFiles.length + ' 个 `.test.cjs` + 1 个 gate 一致性脚本 / 1072 项**'), 'AGENTS 必须写测试文件数 ' + testFiles.length + ' 与 1072 项');
});

test('DOC-02 AGENTS 退役引用清零 / 路径与 compatibility-matrix 引用可解析', skipIfNoAgents, () => {
  const agents = read('AGENTS.md');
  const forbidden = ['nav_render', 'probeEnv', 'S-5', 'dsh-prompt-enhancer.deploy.json', 'pe-20260913', 'src/client/voice/mic-button.js'];
  for (const token of forbidden) assert.equal(agents.includes(token), false, 'AGENTS 不得保留退役/失效引用: ' + token);

  assert.ok(agents.includes('nav_graph mode="task" target=src/client/domains/enhance/button.cjs'), 'AGENTS 示例路径必须指向现存文件');
  assert.ok(fs.existsSync(path.join(ROOT, 'src/client/domains/enhance/button.cjs')), '示例文件必须存在');

  assert.ok(agents.includes('correction.md'), 'prompts 清单必须含 correction.md');
  assert.ok(agents.includes('reference-guide'), 'prompts 清单必须含 reference-guide');

  assert.ok(agents.includes('dsh-voice-prompt-enhancer.deploy.json'), 'AGENTS 必须写现部署账本名');
  assert.ok(read('lib/sys.cjs').includes("'dsh-voice-prompt-enhancer.deploy.json'"), 'lib/sys.cjs 必须使用现账本名');

  assert.ok(agents.includes('v0.13.19 工具面七件'), 'AGENTS 必须写 project-nav 实测版本/工具面');
  for (const tool of ['nav_graph', 'nav_commit', 'nav_decide', 'nav_node', 'nav_set', 'nav_record', 'nav_phase']) {
    assert.ok(agents.includes('`' + tool + '`'), 'AGENTS 工具面必须含 ' + tool);
  }

  const buildClient = read('scripts/build-client.mjs');
  const clientProduct = read('lib/client.cjs');
  assert.ok(buildClient.includes("return fetch('/dsh-voice-prompt-enhancer/rpc'"), 'build-client 模板必须用裸 fetch');
  assert.ok(clientProduct.includes("return fetch('/dsh-voice-prompt-enhancer/rpc'"), 'client 产物必须用裸 fetch');
  assert.ok(agents.includes("fetch('/dsh-voice-prompt-enhancer/rpc')"), 'AGENTS 必须写裸 fetch 路由');
  assert.equal(agents.includes("window.fetch('/dsh-voice-prompt-enhancer/rpc')"), false, 'AGENTS 不得再保留相反的 window.fetch 断言');

  const matrix = read('docs/compatibility-matrix.md');
  assert.ok(matrix.includes('plugin-host.js:990'), 'matrix 必须引用实际迁移行 plugin-host.js:990');
  assert.equal(matrix.includes('plugin-host.js:1691'), false, 'matrix 不得保留过期行号 plugin-host.js:1691');
  const hostLines = read('plugin-host.js').split('\n');
  assert.ok(hostLines[990 - 1].includes("'supplement'") && hostLines[990 - 1].includes("'increment'"), 'plugin-host.js:990 必须是 supplement→increment 迁移代码');
  assert.equal(matrix.includes('README「输入框工具行（✨）客户端契约」'), false, 'matrix 不得引用不存在的 README 段落');
  assert.ok(agents.includes('src/shared'), 'AGENTS 必须列 src/shared 共享契约层');
});

test('DOC-03 负控：AGENTS.md 缺位时 DOC-01/DOC-02 必须 skip 而不是红', { skip: process.env.AGENTS_DOC_TRUTH_CHILD === '1' }, () => {
  // 验收口径（t24/t25）：无 AGENTS 的顶层 = DOC-01/DOC-02 skipped + DOC-03 pass；
  //   DOC-03 内部子进程（AGENTS_DOC_TRUTH_CHILD=1）= 3 skipped。两种计数不可混报。
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agents-doc-'));
  try {
    fs.mkdirSync(path.join(dir, 'test'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'lib'), { recursive: true });
    fs.copyFileSync(__filename, path.join(dir, 'test', 'agents-doc-truth.test.cjs'));
    fs.writeFileSync(path.join(dir, 'plugin-host.js'), '// PLUGIN_VERSION\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'scripts', 'build-client.mjs'), "return fetch('/dsh-voice-prompt-enhancer/rpc')\n", 'utf8');
    fs.writeFileSync(path.join(dir, 'lib', 'client.cjs'), "return fetch('/dsh-voice-prompt-enhancer/rpc')\n", 'utf8');
    // 不写 AGENTS.md：模拟 .gitignore / 干净 checkout。
    // 子进程必须剥掉 Node 自身 `--test` 的 IPC 上下文，否则 nested runner 不写 stdout（假空输出）。
    const env = { ...process.env, AGENTS_DOC_TRUTH_CHILD: '1' };
    delete env.NODE_TEST_CONTEXT;
    delete env.NODE_CHANNEL_FD;
    const p = spawnSync(process.execPath, ['--test', 'test/agents-doc-truth.test.cjs'], {
      cwd: dir, encoding: 'utf8', timeout: 30000,
      env,
    });
    assert.equal(p.status, 0, '无 AGENTS.md 时测试进程必须 exit 0：\n' + String(p.stdout || '') + String(p.stderr || ''));
    assert.match(String(p.stdout || ''), /skipped 3/, 'DOC-01/DOC-02/DOC-03 必须全部 skip');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
