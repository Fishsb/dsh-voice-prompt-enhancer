'use strict';
// CI gate 预算锁（P1-6 · 2026-12-19）：7 环 × 单环上限 ≤ 步级 12min，且注释与环数一致。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

test('CIB-01 gate 环上限 × 环数 ≤ 720s，且 ci 注释与 7 环一致', () => {
  const gate = read('scripts/gate.mjs');
  const m = /const RING_TIMEOUT_MS = Number\(process\.env\.GATE_RING_TIMEOUT_MS \|\| (\d+)\);/.exec(gate);
  assert.ok(m, '必须找到 RING_TIMEOUT_MS 默认值');
  const timeout = Number(m[1]);
  assert.ok(timeout <= 100000, 'RING_TIMEOUT_MS 必须 <=100000，实得 ' + timeout);
  const ringCount = (gate.match(/^\s*\{ id: '/gm) || []).length;
  assert.equal(ringCount, 7, 'gate 必须仍是 7 环');
  assert.ok(timeout * ringCount <= 720000, '7 环最坏耗时必须 <=720s');
  const ci = read('.github/workflows/ci.yml');
  assert.match(ci, /7×100s = 700s/, 'ci 注释必须写明 7×100s=700s');
  assert.match(ci, /7 行 RING/, 'ci 注释必须写明 7 行 RING');
  const step = /- name: Structure gates[\s\S]*?timeout-minutes: (\d+)/.exec(ci);
  assert.ok(step, '必须找到 Structure gates 步');
  assert.equal(Number(step[1]), 12, 'gate 步 timeout 必须为 12min=720s');
  assert.match(ci, /120s cap each/, 'per-file 测试硬顶注释必须与命令一致为 120s');
  assert.match(ci, /timeout -s KILL 120/, 'per-file 测试命令必须仍是 120s');
  assert.doesNotMatch(ci, /60s cap each/, '不得再保留 60s cap each 旧注释');
});
