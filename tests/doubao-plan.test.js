'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseDoubaoPage } = require('../provider-parsers');
const { mergeReading } = require('../readings');
const { collectLowCreditAlerts } = require('../low-credit-alerts');

const menu = '学生标准套餐\n可用额度\n5,960';
const detail = `标准套餐
订阅与额度管理
获赠套餐生效中·12月30日到期
可用额度
5,960
套餐 5,847
赠送 113
标准套餐
12月30日 20:09 到期
已用 3,153/9,000
每日签到赠送
2027年1月14日 11:17 到期
已用 87/200
标准套餐
12月22日 21:01 到期
已用 9,000/9,000
查看全部
升级至加强套餐
购买创作额度包`;

test('web and desktop read current plan, excluding exhausted packages and unrelated dates', () => {
  for (const data of [parseDoubaoPage(menu, detail), parseDoubaoPage(menu + '\n' + detail), parseDoubaoPage(detail)]) {
    assert.equal(data.quotaMode, 'plan');
    assert.equal(data.detailsLoaded, true);
    assert.equal(data.available, 5960);
    assert.deepEqual([data.plan, data.planRemaining, data.planTotal, data.planExpiresAt],
      ['标准套餐', 5847, 9000, '12月30日 20:09']);
    assert.equal(Math.trunc(data.planRemainingPercent), 64);
    assert.deepEqual([data.giftName, data.giftRemaining, data.giftTotal, data.giftRemainingPercent, data.giftExpiresAt],
      ['每日签到赠送', 113, 200, 56.5, '2027年1月14日 11:17']);
    assert.equal(data.weeklyResetAt, undefined);
  }
});

test('expiry alone does not imply any percentage or weekly reset', () => {
  const data = parseDoubaoPage('标准套餐 12月30日 20:09 到期');
  assert.equal(data.planExpiresAt, '12月30日 20:09');
  assert.equal(data.planRemainingPercent, null);
  assert.equal(data.available, null);
  assert.equal(data.detailsLoaded, false);
});

test('no weekly carryover, only retain a matching menu-only breakdown', () => {
  const old = { remainingPercent: 0, weeklyResetAt: '12月20日 15:25', giftRemaining: 0, updatedAt: '2026-12-14T01:00:00Z' };
  const summary = parseDoubaoPage(menu);
  const missing = mergeReading('doubao', summary, old);
  assert.deepEqual(missing.missing, ['套餐明细']);
  assert.equal(missing.giftRemaining, null);
  assert.equal(missing.weeklyResetAt, undefined);
  const current = mergeReading('doubao', parseDoubaoPage(menu, detail), old);
  assert.equal(current.missing, undefined);
  assert.equal(current.giftRemainingPercent, 56.5);
  assert.equal(Math.trunc(current.planRemainingPercent), 64);
  assert.equal(current.available, 5960);
  assert.ok(mergeReading('doubao', summary, current).stale.planRemaining);
  assert.equal(mergeReading('doubao', parseDoubaoPage('可用额度 300'), current).planRemaining, null);
});

test('do not invent percentages when hidden grants are missing, or re-use an exhausted card', () => {
  const data = parseDoubaoPage(menu, detail.replace('套餐 5,847', '套餐 6,000'));
  assert.equal(data.planRemaining, 6000);
  assert.equal(data.planRemainingPercent, null);
  assert.equal(data.planExpiresAt, null);
  assert.equal(data.detailsLoaded, false);
});

test('multiple active plans use their combined total and earliest expiry, no phantom gift alert', () => {
  const data = parseDoubaoPage('可用额度 15\n套餐 15\n赠送 0\n标准套餐\n12月30日 20:09 到期\n已用 90/100\n标准套餐\n12月28日 14:02 到期\n已用 95/100');
  assert.equal(data.planRemainingPercent, 7.5);
  assert.equal(data.planExpiresAt, '12月28日 14:02');
  assert.equal(data.hasGift, false);
  const alerts = {};
  assert.deepEqual(collectLowCreditAlerts('doubao', data, 10, alerts).map(a=>a.label), ['套餐合计']);
  assert.equal(collectLowCreditAlerts('doubao', data, 10, alerts).length, 0);
  assert.equal(collectLowCreditAlerts('doubao', { ...data, planExpiresAt: '12月31日 00:00' }, 10, alerts).length, 1);
});

test('expanded grant tabs count each active package once and use the earliest expiry across years', () => {
  const { combineDoubaoTabs } = require('../provider-parsers');
  const totals = '可用额度\n1,382\n套餐 582\n赠送 800';
  const tabs = totals + '\n套餐\n赠送\n';
  const plan = '标准套餐\n12月30日 20:09 到期\n已用 8,418/9,000';
  const gift = date => '每日签到赠送\n' + date + ' 到期\n已用 0/200';
  const first = '每日签到赠送\n2027年1月20日 00:14 到期\n已用 0/400';
  const year = new Date(Date.now() + 8 * 3600000).getUTCFullYear();
  const jan = first.replace('2027年', (year + 1) + '年');
  const visible = [jan, gift((year + 1) + '年1月21日 00:31')].join('\n');
  const preview = parseDoubaoPage([totals,plan,visible,'查看全部'].join('\n'));
  const all = [tabs + plan, tabs + visible + '\n' + gift('12月31日 09:00') + '\n活动赠送额度\n12月29日 11:00 到期\n已用 200/200'];
  const result = combineDoubaoTabs(preview, all);
  assert.equal(preview.detailsLoaded,false);
  assert.equal(result.detailsLoaded,true);
  assert.equal(result.giftGrants.length,3);
  assert.equal(result.giftTotal,800);
  assert.equal(result.giftRemainingPercent,100);
  assert.equal(result.giftExpiresAt,'12月31日 09:00');
  assert.equal(result.planRemaining,582);
  assert.equal(combineDoubaoTabs(preview, null),preview);
  assert.equal(combineDoubaoTabs(preview,[all[0],all[1].replace('1,382','1,380')]),preview);
  assert.equal(combineDoubaoTabs(preview,[all[0],all[0]]),preview);
});
