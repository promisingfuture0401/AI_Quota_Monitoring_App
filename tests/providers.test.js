'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseCodexPage, parseDoubaoPage, parseDeepSeekPage, parseDeepSeekLocalPage } = require('../provider-parsers');

const codexText = `Codex 和工作使用额度已用完
添加额度或升级套餐，或等待使用量于 11月26日 18:14 重置
5 小时用量上限
剩余 100%
每周限额
剩余 0%
额度
额度：0
管理用量`;

test('parses Codex quotas, credits and reset time', () => {
  assert.deepEqual(parseCodexPage(codexText), {
    fiveHourRemaining: 100,
    weeklyRemaining: 0,
    credits: 0,
    resetAt: '11月26日 18:14',
    exhausted: true,
  });
});

test('parses Doubao seven-day usage and plan', () => {
  const result = parseDoubaoPage('黄昊\n学生标准套餐\n近 7 天额度消耗\n86%');
  assert.equal(result.usedPercent, 86);
  assert.equal(result.remainingPercent, 14);
  assert.equal(result.plan, '学生标准套餐');
  assert.equal(result.periodLabel, '近 7 天');
});

test('parses DeepSeek Harness balances and usage', () => {
  const result = parseDeepSeekPage(`用量信息
充值余额
余额预警未开启
去设置
¥0.00
CNY
累计消费金额
¥5.21
CNY
赠送余额
¥0.78
CNY
时间维度
近 30 天
API 请求次数
75
次
Tokens
9,406,618`);
  assert.equal(result.rechargeBalance, 0);
  assert.equal(result.bonusBalance, 0.78);
  assert.equal(result.totalBalance, 0.78);
  assert.equal(result.totalSpent, 5.21);
  assert.equal(result.requests, 75);
  assert.equal(result.tokens, 9406618);
});

test('parses local Codex menu items with a full-year reset date', () => {
  const result = parseCodexPage(`等待使用量于 2026年11月26日 18:14 重置
5 小时用量上限 剩余 100%
每周限额 剩余 0%
额度 额度：0`);
  assert.equal(result.resetAt, '2026年11月26日 18:14');
  assert.equal(result.weeklyRemaining, 0);
});

test('parses local Harness balance text', () => {
  const result = parseDeepSeekLocalPage('充值余额 ¥0.00 赠金余额 ¥0.78 更多');
  assert.equal(result.totalBalance, 0.78);
  assert.equal(result.bonusBalance, 0.78);
  assert.equal(result.tokens, null);
});

test('rejects unrelated page content', () => {
  assert.throws(() => parseCodexPage('普通聊天页面'), (error) => error.code === 'PARSE_ERROR');
  assert.throws(() => parseDoubaoPage('普通聊天页面'), (error) => error.code === 'PARSE_ERROR');
  assert.throws(() => parseDeepSeekPage('普通聊天页面'), (error) => error.code === 'PARSE_ERROR');
});

test('parses the 2026 DeepSeek platform page without a bonus row', () => {
  const result = parseDeepSeekPage(`用量信息
所有日期均按 GMT+8 时间显示，数据可能有 5 分钟延迟。
充值余额
余额预警未开启
去设置
¥11.56
CNY
去充值
累计消费金额
¥14.44
CNY
时间维度
近 30 天
API 请求次数
329
次
Tokens
61,023,683`);
  assert.equal(result.rechargeBalance, 11.56);
  assert.equal(result.bonusBalance, null);
  assert.equal(result.totalBalance, 11.56);
  assert.equal(result.totalSpent, 14.44);
  assert.equal(result.requests, 329);
  assert.equal(result.tokens, 61023683);
  assert.equal(result.periodLabel, '近 30 天');
});

test('Codex clock-only reset times stay with their window and cannot identify a new cycle', () => {
  const data = parseCodexPage('5-hour limit remaining 90%\nResets at 2:39 PM\n每周限额 剩余 4%\n于 20:37 重置');
  const flat = parseCodexPage('5-hour limit remaining 90% Resets at 2:39 PM Weekly limit remaining 4% Resets on Dec 3 at 20:37');
  assert.equal(flat.fiveHourResetText, '2:39 PM');
  assert.equal(flat.weeklyResetAt, 'Dec 3 at 20:37');
  assert.equal(data.fiveHourResetText, '2:39 PM');
  assert.equal(data.weeklyResetText, '20:37');
  assert.equal(data.fiveHourResetAt, undefined);
  assert.equal(data.weeklyResetAt, undefined);
});

const doubaoMenu = '学生标准套餐\n近 7 天额度消耗 100%';
const doubaoDetail = `标准套餐
订阅与额度管理
获赠套餐生效中·12月30日到期
升级至加强套餐
购买创作额度包
活动赠送额度
已用 8,365 / 8,750
12月1日 10:14 最早到期
近 7 天
已用完 4,200
12月2日 19:59 重置
额度不够用？立即升级
额度消耗明细
额度重置
当前权益
订阅记录`;

test('reads separate Doubao allowances, exact credits, and dates from the membership page', () => {
  for (const data of [
    parseDoubaoPage(doubaoMenu, doubaoDetail),
    parseDoubaoPage(doubaoMenu + '\n' + doubaoDetail),
    parseDoubaoPage(doubaoDetail),
  ]) {
    assert.deepEqual([data.giftUsed, data.giftRemaining, data.giftTotal, data.giftRemainingPercent], [8365, 385, 8750, 4.4]);
    assert.deepEqual([data.usedPercent, data.remainingPercent, data.weeklyRemaining, data.weeklyTotal], [100, 0, 0, 4200]);
    assert.equal(data.giftExpiresAt, '12月1日 10:14');
    assert.equal(data.weeklyResetAt, '12月2日 19:59');
  }
  assert.equal(parseDoubaoPage(doubaoMenu, doubaoDetail).plan, '学生标准套餐');
  assert.equal(parseDoubaoPage(doubaoDetail).plan, '标准套餐');
});

test('does not infer spending, refresh or expiration from a neighboring Doubao card', () => {
  const data = parseDoubaoPage(doubaoMenu, `获赠套餐生效中·12月30日 09:00 到期
活动赠送额度
已用 12
12月1日 01:01 重置
近 7 天
已用 10 / 100
12月1日 02:02 最早到期
当前权益
12月4日 11:22 重置`);
  assert.equal(data.giftUsed, 12);
  assert.equal(data.giftRemaining, null);
  assert.equal(data.giftRemainingPercent, null);
  assert.equal(data.giftExpiresAt, null);
  assert.equal(data.weeklyResetAt, null);
  assert.equal(data.remainingPercent, 90);
  const old = parseDoubaoPage(doubaoMenu);
  assert.equal(old.giftTotal, null);
  assert.equal(old.giftRemainingPercent, null);
  assert.equal(old.weeklyResetAt, null);
});

test('distinguishes a full, exhausted, zero-size or missing Doubao gift grant', () => {
  for (const [amount, remaining, percentage] of [
    ['已用 0 / 800', 800, 100],
    ['已用完 800', 0, 0],
    ['已用 0 / 0', 0, null],
    ['--', null, null],
    ['已用 1,,3 / 700', null, null],
  ]) {
    const { giftRemaining, giftRemainingPercent } = parseDoubaoPage(doubaoMenu, '活动赠送额度\n' + amount);
    assert.equal(giftRemaining, remaining);
    assert.equal(giftRemainingPercent, percentage);
  }
  assert.equal(parseDoubaoPage('活动赠送额度\n已用 20 / 100').remainingPercent, null);
});
