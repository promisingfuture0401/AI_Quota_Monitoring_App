'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseCodexPage } = require('../provider-parsers');
const { collectLowCreditAlerts } = require('../low-credit-alerts');

test('Codex windows warn independently, including zero and threshold equality', () => {
  const history = {};
  const read = (fiveHourRemaining, weeklyRemaining) => collectLowCreditAlerts(
    'codex', { fiveHourRemaining, weeklyRemaining }, 10, history,
  ).map(({ label }) => label);
  assert.deepEqual(read(10, null), ['5 小时额度']);
  assert.deepEqual(read(7, 0), ['每周额度']);
  assert.deepEqual(read(null, 20), []);
  assert.deepEqual(read(1, 9), ['每周额度']);
  assert.deepEqual(read(100, 6), []);
  assert.deepEqual(read(0, 6), ['5 小时额度']);
  assert.deepEqual(read(100, 100), []);
  assert.deepEqual(read(0, 0), ['5 小时额度', '每周额度']);
});

test('a confirmed new reset re-arms only the affected limit', () => {
  let history = {};
  const read = (fiveHourResetAt, weeklyResetAt) => collectLowCreditAlerts(
    'codex', { fiveHourRemaining: 5, weeklyRemaining: 2, fiveHourResetAt, weeklyResetAt }, 10, history,
  );
  assert.equal(read(null, null).length, 2);
  assert.deepEqual(read('11月26日 17:00', null), []);
  history = JSON.parse(JSON.stringify(history));
  assert.deepEqual(read(null, '11月29日 22:00'), []);
  assert.deepEqual(read('11月26日 22:00', null), [
    { label: '5 小时额度', percent: 5, resetAt: '11月26日 22:00' },
  ]);
});

test('only window-specific absolute resets can identify a new quota period', () => {
  const quota = parseCodexPage(`等待使用量于 11月28日 09:00 重置
5 小时用量上限 剩余 7%
于 11月26日 10:00 重置
Weekly limit remaining 9%
Resets on Nov 29 at 15:00`);
  assert.equal(quota.fiveHourResetAt, '11月26日 10:00');
  assert.equal(quota.weeklyResetAt, 'Nov 29 at 15:00');
  const relative = parseCodexPage('5-hour limit remaining 7%\nResets in 23 minutes\nWeekly limit remaining 0%');
  assert.equal(relative.fiveHourResetAt, undefined);
  assert.equal(relative.weeklyResetAt, undefined);
});

test('providers with an absolute balance have no percentage alert', () => {
  assert.deepEqual(collectLowCreditAlerts('deepseek', { remainingPercent: null }, 10, {}), []);
});
