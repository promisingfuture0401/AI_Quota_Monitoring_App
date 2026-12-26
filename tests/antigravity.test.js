'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseAntigravityUsage } = require('../antigravity-limits');
const { mergeReading } = require('../readings');
const { collectLowCreditAlerts } = require('../low-credit-alerts');
const { displayQuotaValue } = require('../renderer/quota-format');

const reset = '2026-12-20T09:48:14Z';
function sample(first = 0.865, second = 0.966) {
  const groups = ['Gemini Models', 'Claude and GPT models'].map((name, i) => ({
    name, buckets: ['weekly', '5h'].map(window => ({
      id: (i ? '3p-' : 'gemini-') + window, window,
      remaining_fraction: i ? 1 : window === 'weekly' ? second : first,
      reset_time: i ? undefined : reset,
    })),
  }));
  return { status: 'SUCCESS', response: 'unrelated', command: { name: 'usage', data: { groups } } };
}

test('Antigravity extracts group limits with ISO timestamps and preserves raw fractions', () => {
  const data = parseAntigravityUsage(sample());
  assert.deepEqual(data.groups.map(g => g.name), ['Gemini', 'Claude / GPT']);
  const limits = data.groups.flatMap(g => g.limits);
  assert.deepEqual(limits.map(l => l.key), ['gemini-5h', 'gemini-weekly', '3p-5h', '3p-weekly']);
  assert.deepEqual(limits.map(l => displayQuotaValue('antigravity',l.percent)), [86,96,100,100]);
  assert.equal(limits[0].percent, 86.5);
  assert.equal(limits[0].resetAt, '2026-12-20T09:48:14.000Z');
  assert.equal(limits[2].resetAt, null);
  assert.ok(!JSON.stringify(data).includes('unrelated'));
});

test('Antigravity distinguishes zero, partial data and a failed query', () => {
  const data = mergeReading('antigravity', parseAntigravityUsage(sample(0, null)));
  assert.deepEqual(data.missing, ['Gemini 每周']);
  assert.equal(data.groups[0].limits[0].percent, 0);
  assert.equal(data.groups[0].limits[1].percent, null);
  assert.deepEqual(data.groups[1].limits.map(limit => limit.percent), [100, 100]);
  assert.throws(() => parseAntigravityUsage({status:'ERROR',response:'please run agy login'}),{code:'AUTH_REQUIRED'});
  assert.throws(() => parseAntigravityUsage({status:'SUCCESS',command:{name:'usage', data:{groups:[]}}}), /未读到/);
});

test('Antigravity alerts deduplicate per group, limit and reset with precise thresholds', () => {
  const history = {};
  const alert = data => collectLowCreditAlerts('antigravity',data,10,history);
  const data = parseAntigravityUsage(sample(0.105,0));
  assert.deepEqual(alert(data).map(a => a.label), ['Gemini 每周额度']);
  assert.deepEqual(alert(data), []);
  data.groups[0].limits[1].resetAt = '2026-12-27T09:48:14.000Z';
  data.groups[1].limits[0].percent = 8;
  assert.deepEqual(alert(data).map(a => a.label), ['Gemini 每周额度','Claude / GPT 5 小时额度']);
});
