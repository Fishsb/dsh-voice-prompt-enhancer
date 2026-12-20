'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { CORRECTION_UI_KEYS, correctionUiKey } = require('../src/shared/contracts/ui-state.cjs');

test('UIST-01 六态各有独立展示键', () => {
  const keys = Object.values(CORRECTION_UI_KEYS);
  assert.equal(new Set(keys).size, 6, '六态键必须互不相同');
});

test('UIST-02 已知相位原样映射', () => {
  assert.equal(correctionUiKey('idle'), 'voiceCorrectionStateIdle');
  assert.equal(correctionUiKey('running'), 'voiceCorrectionStateRunning');
  assert.equal(correctionUiKey('changed'), 'voiceCorrectionStateChanged');
  assert.equal(correctionUiKey('unchanged'), 'voiceCorrectionStateUnchanged');
  assert.equal(correctionUiKey('skipped'), 'voiceCorrectionStateSkipped');
  assert.equal(correctionUiKey('failed'), 'voiceCorrectionStateFailed');
});

test('UIST-03 未知/空值回退 idle，不抛错', () => {
  assert.equal(correctionUiKey('unknown'), 'voiceCorrectionStateIdle');
  assert.equal(correctionUiKey(''), 'voiceCorrectionStateIdle');
  assert.equal(correctionUiKey(null), 'voiceCorrectionStateIdle');
});

test('UIST-04 键表冻结 + correction.cjs 使用单一键源（P2-1）', () => {
  assert.equal(Object.isFrozen(CORRECTION_UI_KEYS), true);
  const src = fs.readFileSync(path.join(__dirname, '..', 'src/client/domains/voice/correction.cjs'), 'utf8');
  assert.equal((src.match(/voiceCorrectionState/g) || []).length, 0, 'correction.cjs 不得硬编码展示键');
  assert.ok(src.includes('correctionUiKey('), 'correction.cjs 必须使用 correctionUiKey');

  const runtime = require('../src/client/common/runtime.cjs');
  assert.equal(typeof runtime.correctionUiKey, 'function', 'runtime.cjs 必须导出 correctionUiKey');
  const app = fs.readFileSync(path.join(__dirname, '..', 'src/client/app.cjs'), 'utf8');
  assert.ok(app.includes('correctionUiKey: shared.correctionUiKey'),
    'app.cjs 的 correctionStateCore 必须装配 correctionUiKey');
  const product = fs.readFileSync(path.join(__dirname, '..', 'lib', 'client.cjs'), 'utf8');
  assert.ok(product.includes('correctionUiKey: shared.correctionUiKey'),
    'lib/client.cjs 产物必须包含 correctionUiKey 装配');

  const { createCorrectionState } = require('../src/client/domains/voice/correction.cjs');
  const core = {
    CORRECTION_PHASES: runtime.CORRECTION_PHASES,
    correctionPhaseKnown: runtime.correctionPhaseKnown,
    correctionPhaseOf: runtime.correctionPhaseOf,
    correctionFailureTicket: runtime.correctionFailureTicket,
    correctionFailureConsume: runtime.correctionFailureConsume,
    correctionUiKey: runtime.correctionUiKey,
  };
  const instance = createCorrectionState({
    voiceCfgState: { value: { correction: { enabled: true } } },
    correctionStateCore: core,
  });
  const phases = Object.values(runtime.CORRECTION_PHASES);
  const views = phases.map((phase) => instance.correctionPhaseView(phase));
  assert.deepEqual(views.map((view) => view.key), phases.map((phase) => correctionUiKey(phase)),
    '六态 key 必须全部命中共享键源');
  for (const view of views) {
    assert.equal(typeof view.key, 'string', '六态 key 不得为 undefined');
    assert.ok(view.key.length > 0, '六态 key 不得为空');
  }
});
