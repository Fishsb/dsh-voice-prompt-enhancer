'use strict';

// 目标模式：client 样式普通模块的逐字冻结与产物接线锁。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { REPO_ROOT } = require('../scripts/lib/chunk-decode.mjs');
const { STYLES_MODULE_REL, stylesSource, CSS } = require('./helpers/client-styles.cjs');

test('CSTYLE-01 旧 styles chunk 退役，普通模块导出 CSS 字符串', () => {
  assert.equal(fs.existsSync(path.join(REPO_ROOT, 'src/client/styles.js')), false);
  assert.equal(fs.existsSync(path.join(REPO_ROOT, STYLES_MODULE_REL)), true);
  assert.equal(typeof CSS, 'string');
  assert.ok(CSS.length > 20000);
});

test('CSTYLE-02 关键布局选择器与属性逐字保留', () => {
  for (const fragment of [
    '.dsh-plg-select-model{flex:1 1 0;min-width:135px}',
    '.dsh-plg-row > .dsh-plg-muted{flex:none;white-space:nowrap;max-width:40%',
    // `.dsh-vi-slider{...}` 已移除，由下方 CSTYLE-06 否定断言守护。
  ]) {
    assert.ok(CSS.includes(fragment), '样式锚点缺失：' + fragment);
  }
});

// 自建 🎤 退役后已无渲染方的 voice UI 类；判据只看规则选择器位置，不会命中注释里的类名。
const ORPHAN_VOICE_SELECTOR = /^\.dsh-vi-(btn|rec|busy|wave|wave-bar|spin|label|err-msg|cloud|privacy|silence-row|slider)\b/;
// `.dsh-vi-btn` 仍有两条规则（空相邻选择器、无障碍件的负边距），由 PR #17 单独处理，此处不纳入判据。
const PENDING_IN_17 = new Set(['.dsh-enh-btn + .dsh-vi-btn{}', '.dsh-vi-btn{margin-right:-12px}']);

test('CSTYLE-06 无渲染组件的 voice UI 类不得再出现样式（防回归）', () => {
  const orphanRules = (CSS.match(/[^{}\n]+\{[^{}]*\}/g) || [])
    .map((s) => s.trim())
    .filter((rule) => !PENDING_IN_17.has(rule))
    .filter((rule) => ORPHAN_VOICE_SELECTOR.test(rule));
  assert.deepEqual(orphanRules, [],
    '⛔ 无渲染组件的 voice UI 类不得再有样式规则；实得 ' + JSON.stringify(orphanRules));
  // 负控：判据须能命中孤儿规则，否则本锁无被测物
  assert.equal(ORPHAN_VOICE_SELECTOR.test('.dsh-vi-btn{color:red}'), true, '负控：须命中 .dsh-vi-btn');
  // 正控：仍在使用的类不得被误判
  assert.equal(ORPHAN_VOICE_SELECTOR.test('.dsh-vi-section{display:flex}'), false, '正控：不得误判 .dsh-vi-section');
  assert.equal(ORPHAN_VOICE_SELECTOR.test('.dsh-vi-err{color:red}'), false, '正控：不得误判 .dsh-vi-err');
});

test('CSTYLE-07 纠错失败态选择器须为单类名', () => {
  // 失败态 className 不含 .dsh-vi-btn，写成复合选择器会永不命中。
  assert.equal(CSS.includes('.dsh-vi-btn.dsh-vi-err'), false,
    '⛔ 不得再用复合选择器 .dsh-vi-btn.dsh-vi-err（永不命中，失败态无色）');
  const errRules = (CSS.match(/[^{}\n]+\{[^{}]*\}/g) || [])
    .map((s) => s.trim())
    .filter((rule) => /^\.dsh-vi-err\b/.test(rule));
  assert.equal(errRules.length, 1, '失败态应恰有一条单类名规则；实得 ' + JSON.stringify(errRules));
  assert.ok(errRules[0].includes('--dsw-alias-state-error-primary'), '失败态规则须走既有错误态色族 token');
});

test('CSTYLE-03 源模块体不含 module.exports，模块导出仅一份', () => {
  const source = stylesSource();
  assert.equal(source.split('module.exports =').length - 1, 1);
  assert.ok(source.includes('module.exports = { CSS };'));
});

test('CSTYLE-04 共享运行时与产物内联 CSS，不再装载旧 chunk', () => {
  const shared = fs.readFileSync(path.join(REPO_ROOT, 'src/client/common/runtime.cjs'), 'utf8');
  const client = fs.readFileSync(path.join(REPO_ROOT, 'lib/client.cjs'), 'utf8');
  assert.ok(shared.includes("require('./styles.cjs')"));
  assert.ok(shared.includes('CSS: styles.CSS'));
  assert.ok(client.includes('src/client/common/styles.cjs'));
  assert.equal(client.includes('src/client/styles.js'), false);
  assert.equal((client.match(/require\(['"]\.\.?\//g) || []).length, 0);
});
