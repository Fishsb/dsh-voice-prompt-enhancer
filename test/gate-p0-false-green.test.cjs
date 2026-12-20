'use strict';
// P0-1 / P0-2 门禁假绿回归锁（2026-12-19）
//
// 病历（本锁要防的形态）：
//   ① P0-1：`scripts/arch-claims.mjs` 对 `drift.kind = missing-doc / missing-marker` 只打印
//      「文档投影未判……不记 PASS」，但 `ringState` 只看 conflicts/drift/skips ⇒ 仍发
//      `RING-STATE arch-claims PASS`（gate/CI 拿到假绿）。本锁要求这两种形态必须是 **SKIP**。
//   ② P0-2：`scripts/dead-code-gate.mjs` 的 `git()` 把「git 不可用 / 非 git 检出 / diff 报错」
//      压成空串，R1 于是对「空 diff」与「不可读」输出同一句 `PASS | R1 | 0 个新声明全部有引用`。
//      本锁要求：环境不可判 ⇒ R1 SKIP；git 调用失败 ⇒ R1 FAIL；二者都不得 PASS；
//      合法空 diff 仍 PASS 且措辞注明「git diff 成功且为空」。
//
// ⚠ 夹具策略与 dead-code-lib-gate.test.cjs 同源：整仓副本（临时目录），绝不碰真实工作区。
//   变异名一律运行时拼接（防本文件被 R1 语料面算成"引用" ⇒ 自证假绿）。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const DOC_REL = path.join('docs', 'internal', 'P4-状态归属-2026-09-19.md');
const EXCLUDE = new Set([
  '.git', 'node_modules', '.dsh-worktrees', 'test-reports', 'internal',
  '.agent-teams', '.hob', '.roundtable', '.workbuddy',
]);

/** 整仓副本；git=true 时 init + 一次提交（S-8 / R1 需要 git 元数据）。 */
function mkFixture({ git = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p0gate-'));
  fs.cpSync(ROOT, dir, { recursive: true, filter: (src) => !EXCLUDE.has(path.basename(src)) });
  if (git) {
    const g = (...a) => spawnSync('git', ['-c', 'init.defaultBranch=main', '-c', 'user.email=t@local', '-c', 'user.name=t', ...a], { cwd: dir, encoding: 'utf8' });
    assert.equal(g('init', '-q').status, 0, '夹具 git init 应成功');
    assert.equal(g('add', '-A').status, 0, '夹具 git add 应成功');
    assert.equal(g('commit', '-qm', 'fixture').status, 0, '夹具 git commit 应成功');
  }
  return dir;
}

function cleanup(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

function run(dir, script, args = [], env = {}) {
  const p = spawnSync(process.execPath, [script, ...args], {
    cwd: dir,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    env: {
      ...process.env,
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: 'safe.directory',
      GIT_CONFIG_VALUE_0: '*',
      ...env,
    },
  });
  return { code: p.status, out: String(p.stdout || '') + String(p.stderr || '') };
}

/** 恰一条 RING-STATE 契约行（缺失/多条都是夹具或实现出错，不得静默）。 */
function ringLine(out, id) {
  const lines = out.split('\n').filter((l) => l.startsWith('RING-STATE ' + id + ' '));
  assert.equal(lines.length, 1, '应恰有 1 条 ' + id + ' 契约行，实得 ' + lines.length + '：\n' + out.slice(-1200));
  return lines[0];
}

// ───────────────────────────── P0-1：arch-claims ─────────────────────────────

test('P0-1 arch-claims：missing-doc 与 missing-marker 都必须落 RING-STATE SKIP（非 PASS）', () => {
  const dir = mkFixture();
  // ⚠ 判别力关键：若夹具里另有 A194-4/A230-3/S-2 的断言级 SKIP，旧实现会因 `skips.length > 0`
  //   恰好也发 SKIP ⇒ 掩盖 missing-doc 本身（修复前测试假通过）。故把其余 SKIP 面补齐：
  //   · A194-4 / S-2：PE_NAV_EVENTS 指向含 7 条 decide 锚点（与 CLAIMS 一一对应）的夹具日志；
  //   · A230-3：docs/internal 放置含三项拍板的 P3 决策档。
  //   这样 missing-doc / missing-marker 是唯一未判项；旧实现会落 PASS（P0-1 假绿）。
  const events = path.join(dir, 'fixture-events.jsonl');
  const anchors = ['feature:pe-f06', 'module:prompt-enhancer', 'module:prompt-enhancer',
    'module:prompt-enhancer', 'feature:pe-f01', 'feature:pe-f01', 'module:prompt-enhancer'];
  fs.writeFileSync(events, anchors.map((a, i) => JSON.stringify({ kind: 'decide', anchor: a, note: i === 0 ? 'PE-F07' : '' })).join('\n') + '\n', 'utf8');
  fs.mkdirSync(path.join(dir, 'docs', 'internal'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'docs', 'internal', 'P3-装配契约-fixture.md'), '拍板结果\nD8 诊断面\n不立项\n', 'utf8');
  const env = { PE_NAV_EVENTS: events };
  try {
    // ① missing-doc：docs/internal 在（A230-3 可判）但 P4 治理档缺位。
    const missingDoc = run(dir, 'scripts/arch-claims.mjs', ['--check'], env);
    assert.equal(missingDoc.code, 0, 'missing-doc 属构造性缺位，不应 exit 1（修复前也 exit 0，问题在状态字）：\n' + missingDoc.out.slice(-1200));
    assert.match(missingDoc.out, /文档投影未判/, 'missing-doc 必须打印「文档投影未判」归因');
    const docLine = ringLine(missingDoc.out, 'arch-claims');
    assert.match(docLine, /^RING-STATE arch-claims SKIP /, 'missing-doc 必须发 SKIP 契约行');
    assert.match(docLine, /missing-doc/, 'SKIP 理由必须点名 missing-doc（不能靠别的 SKIP 掩盖）');
    assert.doesNotMatch(missingDoc.out, /^RING-STATE arch-claims PASS /m, 'missing-doc 不得发 PASS 契约行（P0-1 假绿）');

    // ② missing-marker：档存在但无 ARCH-CLAIMS 标记区。
    fs.writeFileSync(path.join(dir, DOC_REL), '# 夹具：有档但无 ARCH-CLAIMS 标记区\n', 'utf8');
    const missingMarker = run(dir, 'scripts/arch-claims.mjs', ['--check'], env);
    assert.equal(missingMarker.code, 0, 'missing-marker 属构造性缺位，不应 exit 1：\n' + missingMarker.out.slice(-1200));
    assert.match(missingMarker.out, /缺标记区/, 'missing-marker 必须打印「缺标记区」归因');
    const markerLine = ringLine(missingMarker.out, 'arch-claims');
    assert.match(markerLine, /^RING-STATE arch-claims SKIP /, 'missing-marker 必须发 SKIP 契约行');
    assert.match(markerLine, /missing-marker/, 'SKIP 理由必须点名 missing-marker（不能靠别的 SKIP 掩盖）');
    assert.doesNotMatch(missingMarker.out, /^RING-STATE arch-claims PASS /m, 'missing-marker 不得发 PASS 契约行（P0-1 假绿）');
  } finally {
    cleanup(dir);
  }
});

// ───────────────────────────── P0-2：dead-code R1 ─────────────────────────────

test('P0-2a dead-code：非 git 检出 / PATH 无 git ⇒ R1 SKIP（不得静默 PASS）', () => {
  const dir = mkFixture({ git: false });          // 无 .git ⇒ 非 git 检出
  const emptyBin = fs.mkdtempSync(path.join(os.tmpdir(), 'p0gate-bin-'));
  try {
    const cases = [
      ['非 git 检出', {}],
      ['PATH 无 git', { PATH: emptyBin }],
    ];
    for (const [label, env] of cases) {
      const r = run(dir, 'scripts/dead-code-gate.mjs', [], env);
      assert.equal(r.code, 0, label + '：R1 未判不应让本环 exit 1（应为 SKIP 而非 FAIL）：\n' + r.out.slice(-1200));
      assert.match(r.out, /^SKIP \| R1 \|/m, label + '：必须给出 SKIP | R1 行');
      assert.doesNotMatch(r.out, /^PASS \| R1 \|/m, label + '：R1 不得 PASS（P0-2 假绿）');
      assert.match(ringLine(r.out, 'dead-code'), /^RING-STATE dead-code SKIP /, label + '：环级必须发 SKIP 契约行');
    }
  } finally {
    cleanup(dir);
    cleanup(emptyBin);
  }
});

test('P0-2b dead-code：git 调用失败（--range 非法）⇒ R1 FAIL · 环 FAIL · exit 1', () => {
  const dir = mkFixture();
  try {
    const r = run(dir, 'scripts/dead-code-gate.mjs', ['--range', 'definitely-not-a-revision-xyz']);
    assert.equal(r.code, 1, 'git diff 报错必须 fail-closed（exit 1）：\n' + r.out.slice(-1200));
    assert.match(r.out, /^FAIL \| R1 \| git diff 不可读/m, '必须点名 git diff 不可读');
    assert.doesNotMatch(r.out, /^PASS \| R1 \|/m, 'git 调用失败时 R1 不得 PASS');
    assert.match(ringLine(r.out, 'dead-code'), /^RING-STATE dead-code FAIL /, '环级必须发 FAIL 契约行');
  } finally {
    cleanup(dir);
  }
});

test('P0-2c dead-code：合法空 diff 仍 PASS（且与不可读可区分）；注入新死声明后 R1 仍能咬住', () => {
  const dir = mkFixture();
  try {
    // ① 负控：干净工作区（git diff 成功且为空）⇒ R1 PASS，措辞必须明确「空 diff」来源。
    const clean = run(dir, 'scripts/dead-code-gate.mjs');
    assert.equal(clean.code, 0, '干净空 diff 必须 exit 0：\n' + clean.out.slice(-1200));
    assert.match(clean.out, /^PASS \| R1 \| 0 个新声明全部有引用（git diff 成功且为空：本次无新增行，空 diff 与不可读已区分）/m,
      '空 diff 的 PASS 必须注明「git diff 成功且为空」，不得与不可读同形');
    assert.match(ringLine(clean.out, 'dead-code'), /^RING-STATE dead-code PASS /);

    // ② 正向：工作区注入一条零调用点的新声明 ⇒ R1 必须 FAIL 并点名（证明修复没有把 R1 改成恒 SKIP）。
    //    ⚠ 名字运行时拼接：本文件在 R1 语料面内，字面量会污染计数（既有教训）。
    const dead = 'p0Gate' + 'DeadProbe';
    fs.appendFileSync(path.join(dir, 'src', 'host', 'app.cjs'), '\nfunction ' + dead + '() { return 1; }\n', 'utf8');
    // 负控（t7 finding）：本地治理目录（.agent-teams）即使含同名字面量，也不得成为 R1 的
    //   「已有引用」——语料面已收窄到 git 受控文件，因此这里仍必须 FAIL。
    fs.mkdirSync(path.join(dir, '.agent-teams'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.agent-teams', 'team.json'), JSON.stringify({ probe: dead }), 'utf8');
    const mutated = run(dir, 'scripts/dead-code-gate.mjs');
    assert.equal(mutated.code, 1, '注入零调用点新声明后 R1 必须 exit 1：\n' + mutated.out.slice(-1200));
    assert.match(mutated.out, new RegExp('^FAIL \\| R1 \\|[^\\n]*' + dead, 'm'), 'R1 必须点名新死声明');
    assert.match(ringLine(mutated.out, 'dead-code'), /^RING-STATE dead-code FAIL /);
  } finally {
    cleanup(dir);
  }
});
