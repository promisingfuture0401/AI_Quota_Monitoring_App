'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseDeepSeekPage, parseDeepSeekLocalPage, tryParseDeepSeekPage } = require('../provider-parsers');

test('waits for a numeric balance even if the spending chart has already loaded', () => {
  const chart = '\n累计消费金额\n¥28.25\nTokens\n100';
  assert.equal(tryParseDeepSeekPage('充值余额\n余额预警未开启\n去设置\n--' + chart), null);
  assert.equal(tryParseDeepSeekPage('充值余额\n' + chart), null);
  assert.equal(tryParseDeepSeekPage('充值余额\n待支付账单 ¥89.00' + chart), null);
  const ready = parseDeepSeekPage('充值余额\n余额预警未开启\n去设置\n￥0.00' + chart);
  assert.equal(ready.totalBalance, 0);
  assert.equal(ready.totalSpent, 28.25);
});

test('does not sum a missing component or treat an unrelated row as the bonus', () => {
  const text = '充值余额 ¥3.25\n赠送余额\n--\n累计消费金额 ¥85.00';
  assert.equal(tryParseDeepSeekPage(text), null);
  assert.equal(tryParseDeepSeekPage(text.replace('--', '¥0.00')).totalBalance, 3.25);
  assert.equal(tryParseDeepSeekPage('赠金余额 ￥2.20\n累计消费金额 ￥5.00'), null);
  assert.throws(() => parseDeepSeekLocalPage('充值余额 -- 赠金余额 ¥1.35'));
  assert.throws(() => parseDeepSeekLocalPage('充值余额 ¥3.25 赠金余额 -- 月支出 ¥90.00'));
});

test('can use an explicitly labeled account total while components load', () => {
  const data = parseDeepSeekPage('账户总余额：￥1,232.00\n充值余额：--\n赠金余额：--');
  assert.equal(data.totalBalance, 1232);
  assert.equal(data.rechargeBalance, null);
  assert.equal(data.bonusBalance, null);
});

test('reads English yuan labels and keeps missing usage metrics unknown', () => {
  const data = parseDeepSeekPage('Topped-up balance CNY 12.25\nGranted balance ¥0.05');
  assert.equal(data.totalBalance, 12.3);
  assert.equal(data.tokens, null);
  assert.equal(data.totalSpent, null);
  assert.equal(tryParseDeepSeekPage('Topped-up balance USD 42.25'), null);
});

test('an invalid numeric prefix or rejection page cannot become a balance', () => {
  for (const text of ['充值余额 ¥1,2.00', '充值余额 ¥9..00', '登录\n账户', '充值余额预警阈值 ¥7.00']) {
    assert.equal(tryParseDeepSeekPage(text), null);
  }
});

test('current English usage page separates overall Total cost from the selected period Cost', () => {
  const data = parseDeepSeekPage('Topped-up balance\nBalance alert disabled\nSettings\n¥5.00 CNY\nTotal cost\n¥33.50 CNY\nTime\nLast 30 days\nCost\n¥2.00 CNY\nAPI requests\n4 requests\nTokens\n200');
  assert.equal(data.totalSpent, 33.5);
  assert.equal(data.periodLabel, '近 30 天');
  assert.equal(data.periodSpent, 2);
});

test('a date-filtered or qualified cost is not a lifetime account total', () => {
  for (const section of [
    'Time\nLast 30 days\nTotal cost\n¥8.50',
    '时间维度\n近 30 天\n累计消费金额\n¥8.50',
    'Monthly total cost\n¥8.50',
    '本月累计消费金额\n¥8.50',
  ]) {
    const reading = parseDeepSeekPage('充值余额\n¥3.50\n' + section);
    assert.equal(reading.totalSpent, null);
  }
  assert.equal(parseDeepSeekPage('充值余额\n¥3.50\n累计消费金额\n¥0.00\n时间维度\n费用\n¥8.50').totalSpent, 0);
});

test('reads the filtered spending separately from similarly named account amounts', () => {
  const summary = '充值余额 ¥7.00\n累计消费金额 ¥184.63\n费用 ¥45.00\n';
  for (const amount of ['0.00', '1,042.98']) {
    const data = parseDeepSeekPage(summary + '时间维度\n今天\nAPI Key\n全部\n消费金额\n¥' + amount + '\nCNY');
    assert.equal(data.periodSpent, Number(amount.replace(',', '')));
    assert.equal(data.totalSpent, 184.63);
  }
  assert.equal(parseDeepSeekPage(summary + '时间维度\n今天\n消费金额\n--').periodSpent, null);
});
