'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { mergeReading } = require('../readings');
const { collectLowCreditAlerts } = require('../low-credit-alerts');
const { pricingPeriod } = require('../renderer/pricing');

const day = '2026-12-13';
const now = new Date(day + 'T15:57:00Z');
const previous = { totalSpent: 8, todaySpent: 0, todaySpentDate: day, updatedAt: now.toISOString() };

test('a partial read retains even a zero with its original timestamp but never carries it into tomorrow', () => {
  const first = mergeReading('deepseek', { totalBalance: 5 }, previous, now);
  const second = mergeReading('deepseek', { totalBalance: 3 }, first, new Date(day + 'T15:59:00Z'));
  assert.equal(second.todaySpent, 0);
  assert.equal(second.stale.totalSpent, previous.updatedAt);
  assert.equal(second.totalBalance, 3);
  const next = mergeReading('deepseek', { totalBalance: 3 }, second, new Date(day + 'T16:00:00Z'));
  assert.equal(next.todaySpent, null);
  assert.equal(next.totalSpent, 8);
  assert.equal(mergeReading('deepseek', { source: 'deepseek-api' }, previous, now).todaySpent, null);
  assert.equal(mergeReading('deepseek', {}, { ...previous, disconnected: true }, now).todaySpent, null);
});

test('the usage reader stays on today and returns only the current summary', async () => {
  const { readDeepSeekTodayInPage } = require('../deepseek-usage');
  const vm = require('node:vm');
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date());
  const start = Date.parse(today + 'T00:00:00+08:00') / 1000;
  const origin = 'https://platform.deepseek.com';
  const result = await vm.runInNewContext('(' + readDeepSeekTodayInPage + ')()', {
    location: { origin, pathname: '/usage' }, URL, requestAnimationFrame: fn => fn(),
    performance: { getEntriesByType: () => [{
      name: origin + '/usage/by_api_key/cost?start=' + start + '&end=' + (start + 86400) + '&tz=28800',
      responseStatus: 200,
    }] },
    document: {
      querySelector: selector => ({ innerText: selector.includes('api-key') ? '全部' : '今天' }),
      querySelectorAll: () => [], body: { innerText: '暂无数据' },
    },
  });
  assert.deepEqual({ ...result }, { day: today, text: '暂无数据' });
});

test('only retain a gift if the details failed, never after a confirmed removal', () => {
  const grant = { remainingPercent: 80, giftRemainingPercent: 9, updatedAt: now.toISOString() };
  const missing = mergeReading('doubao', { remainingPercent: 70, detailsLoaded: false }, grant, now);
  assert.equal(missing.giftRemainingPercent, 9);
  assert.ok(missing.stale.giftRemainingPercent);
  const removed = mergeReading('doubao', { remainingPercent: 60, detailsLoaded: true, hasGift: false }, missing, now);
  assert.equal(removed.giftRemainingPercent, undefined);
  assert.equal(removed.missing, undefined);
});

test('weekly and gift alerts deduplicate independently, including recovery and a new expiration', () => {
  const history = {};
  const alert = (weekly, gift, expiry = 'a') => collectLowCreditAlerts('doubao', {
    remainingPercent: weekly, giftRemainingPercent: gift, giftExpiresAt: expiry,
  }, 10, history).map(a => a.label);
  assert.deepEqual(alert(50, 0), ['活动赠送额度']);
  assert.deepEqual(alert(10, 0), ['近 7 天额度']);
  assert.deepEqual(alert(10, null), []);
  assert.deepEqual(alert(10, 0), []);
  assert.deepEqual(alert(10, 0, 'b'), ['活动赠送额度']);
  assert.deepEqual(alert(11, 20), []);
  assert.equal(alert(5, 5).length, 2);
});

test('Beijing peak boundaries, weekends, holidays and unsupported calendar years', () => {
  const rate = t => pricingPeriod(new Date(t + ':00+08:00'));
  assert.deepEqual(rate('2026-12-13T15:00'), { peak: false, remaining: 1080 });
  assert.deepEqual(rate('2026-12-14T09:00'), { peak: true, remaining: 180 });
  assert.deepEqual(rate('2026-12-14T12:00'), { peak: false, remaining: 120 });
  assert.deepEqual(rate('2026-12-14T14:00'), { peak: true, remaining: 240 });
  assert.deepEqual(rate('2026-12-14T18:00'), { peak: false, remaining: 900 });
  assert.equal(rate('2026-10-01T10:00').peak, false);
  assert.equal(rate('2027-01-01T10:00').peak, false);
  assert.equal(rate('2028-01-04T10:00').peak, null);
});

test('Doubao displays truncated values and missing readings stay unknown', () => {
  const { displayQuotaValue } = require('../renderer/quota-format');
  const display = value => displayQuotaValue('doubao', value);
  assert.deepEqual([94.5, 5.5, 19.99, 0.8, 0, 100, null, undefined].map(display),
    [94, 5, 19, 0, 0, 100, null, undefined]);
  for (const id of ['codex', 'deepseek']) assert.equal(displayQuotaValue(id, 94.5), 94.5);
  assert.deepEqual(collectLowCreditAlerts('doubao', {remainingPercent: 10.9}, 10, {}), []);
});

test('Netlify truncates the displayed credits and percentage without changing the actual balance or alert threshold', () => {
  const { displayQuotaValue } = require('../renderer/quota-format');
  const { combineCreditData } = require('../netlify-parser');
  const display = value => displayQuotaValue('netlify', value);
  const data = combineCreditData('Free Credits available 283.5', '');
  assert.deepEqual([data.available, data.used, data.remainingPercent].map(display), [283, 16, 94]);
  assert.deepEqual([data.available, data.remainingPercent], [283.5, 94.5]);
  assert.deepEqual([87 / 300 * 100, 99.99, 0.8, 0, 100, null, undefined].map(display),
    [29, 99, 0, 0, 100, null, undefined]);
  assert.deepEqual(collectLowCreditAlerts('netlify', { remainingPercent: 10.9 }, 10, {}), []);
});

test('a positive quota below one percent is distinct from exhausted or unknown', () => {
  const { quotaPercent } = require('../renderer/quota-format');
  assert.equal(quotaPercent('doubao',0.75),'<1%');
  assert.equal(quotaPercent('netlify',0),'0%');
  assert.equal(quotaPercent('antigravity',null),'—');
  assert.equal(quotaPercent('antigravity',94.9),'94%');
});
