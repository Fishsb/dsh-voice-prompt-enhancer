'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const corpus = JSON.parse(fs.readFileSync(path.join(ROOT, 'test', 'fixtures', 'quality-baseline', 'corpus.json'), 'utf8'));
const pure = require(path.join(ROOT, 'src', 'host', 'domains', 'enhance', 'pure.cjs'));

test('QB-01 增强固定语料：受保护事实零丢失、过度改写为零', () => {
  let kept = 0;
  let total = 0;
  const excessive = [];
  for (const row of corpus.enhancement) {
    const out = pure.cleanOutput(row.modelOutput, row.input);
    for (const fact of row.facts) { total += 1; if (out.includes(fact)) kept += 1; }
    if (out.length / row.input.length > row.maxGrowth) excessive.push(row.id);
  }
  assert.equal(kept, total, '固定语料的事实保留率必须 100%');
  assert.deepEqual(excessive, [], '不得出现超阈过度改写');
});

test('QB-02 纠错固定语料：受保护样本误改率为零、真纠错召回为 100%', () => {
  const misfires = corpus.correction.protected.filter((input) => pure.cleanCorrectionOutput(input, input) !== input);
  assert.deepEqual(misfires, [], '受保护样本不得误改');
  const missed = corpus.correction.correct.filter(([input, expected]) => {
    const out = pure.cleanCorrectionOutput(expected, input);
    return out !== expected || out === input;
  });
  assert.deepEqual(missed, [], '真纠错不得被清洗层打回原文');
});

test('QB-03 基线阈值显式且非空（阈值本身是质量回归契约）', () => {
  assert.equal(corpus.thresholds.enhancementFactRetentionMin, 1);
  assert.equal(corpus.thresholds.excessiveRewriteRateMax, 0);
  assert.equal(corpus.thresholds.correctionMisfireRateMax, 0);
  assert.equal(corpus.thresholds.correctionRecallMin, 1);
  assert.ok(corpus.thresholds.vadAutoStopPassRateMin > 0);
  assert.ok(corpus.thresholds.latencyRulePassRateMin > 0);
  assert.ok(Number.isFinite(corpus.thresholds.localCleanTotalMsMax));

  // P1-2 契约：quality-baseline 必须显式使用 TAP reporter；spec 输出不得被 TAP 正则命中。
  const src = fs.readFileSync(path.join(ROOT, 'scripts', 'quality-baseline.mjs'), 'utf8');
  assert.ok(src.includes("'--test-reporter=tap'"), 'quality-baseline 必须显式指定 --test-reporter=tap');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-reporter-'));
  try {
    fs.writeFileSync(path.join(dir, 'probe.test.cjs'),
      "const test=require('node:test');\ntest('QB-N1 probe', () => {});\ntest('QB-N2 probe', () => {});\n", 'utf8');
    // 剥掉外层 node --test 的 IPC 上下文，否则嵌套 runner 不写 stdout（与 agents-doc-truth DOC-03 同源）。
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    delete env.NODE_CHANNEL_FD;
    const spec = spawnSync(process.execPath, ['--test', '--test-reporter=spec', 'probe.test.cjs'], { cwd: dir, encoding: 'utf8', env });
    const tap = spawnSync(process.execPath, ['--test', '--test-reporter=tap', 'probe.test.cjs'], { cwd: dir, encoding: 'utf8', env });
    assert.equal(spec.status, 0, 'spec reporter 夹具必须通过');
    assert.equal(tap.status, 0, 'tap reporter 夹具必须通过');
    const tapRe = /^(ok|not ok)\s+\d+\s+-\s+(.+?)(?:\s+\([^)]*ms\))?$/gm;
    assert.equal([...String(spec.stdout || '').matchAll(tapRe)].length, 0, 'spec 输出不得被 TAP 正则命中（0/0 的根因）');
    assert.equal([...String(tap.stdout || '').matchAll(tapRe)].length, 2, 'TAP 输出必须提供 2 条 named-test 行');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
