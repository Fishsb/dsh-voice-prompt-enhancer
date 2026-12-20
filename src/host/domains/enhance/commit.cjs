'use strict';

// 增强提交阶段（目标模式：普通 CommonJS，构建期由打包器内联）。
// 只把生成阶段的候选产物归一为现有 RPC 返回；不调模型、不读写草稿。
const { commitEnhanceResult } = require('../../../shared/contracts/enhance-result.cjs');
const { enhanceSuccessResult, enhanceFailureResult } = require('./result.cjs');

function createCommitStage(deps) {
  const d = deps && typeof deps === 'object' ? deps : {};
  const hlog = typeof d.hlog === 'function' ? d.hlog : () => {};

  function enhanceStageCommit(state) {
    const candidate = state && state.enhanceCandidate ? state.enhanceCandidate : null;
    if (!candidate || typeof candidate !== 'object') {
      state.result = enhanceFailureResult({ code: 'LLM_FAILED' });
      hlog('[enhance] commit rejected: missing candidate');
      return state;
    }
    // 生产结果归一的两条真实调用腿：成功候选走 enhanceSuccessResult，
    // 其余（取消/超时/截断/失败）仍由共享契约 commitEnhanceResult 兜底。
    state.result = (candidate.kind === 'ok' && typeof candidate.text === 'string' && candidate.text !== '')
      ? enhanceSuccessResult({
        before: candidate.before, text: candidate.text, model: candidate.model,
        fallbackUsed: candidate.fallbackUsed === true, truncated: candidate.truncated === true,
      })
      : commitEnhanceResult(candidate);
    return state;
  }

  return { enhanceStageCommit };
}

module.exports = { createCommitStage };
