'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readDeepSeekApiBalance } = require('../deepseek-balance');

const balance = { currency: 'USD', total_balance: '0.00', topped_up_balance: '0', granted_balance: '0.00' };
const ok = rows => async () => ({ ok: true, status: 200, json: async () => ({ balance_infos: rows }) });

test('official API uses the balance endpoint, distinguishes zero from missing and reports the returned currency', async () => {
  const result = await readDeepSeekApiBalance('test-placeholder', async (url, options) => {
    assert.equal(url, 'https://api.deepseek.com/user/balance');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, 'Bearer test-placeholder');
    return ok([balance])();
  });
  assert.equal(result.totalBalance, 0);
  assert.equal(result.currency, 'USD');
  assert.equal(result.totalSpent, null);
  assert.equal(result.source, 'deepseek-api');
  assert.equal((await readDeepSeekApiBalance('test', ok([balance, { ...balance, currency: 'CNY', total_balance: '3.45' }]))).totalBalance, 3.45);
  await assert.rejects(readDeepSeekApiBalance('test', ok([{ ...balance, total_balance: '' }])), /未返回有效余额/);
});

test('invalid credentials and network failures have distinct, non-sensitive messages', async () => {
  await assert.rejects(readDeepSeekApiBalance('test', async () => ({ status: 401, ok: false })), /密钥无效/);
  await assert.rejects(readDeepSeekApiBalance('test', async () => { throw Error('offline'); }), /暂时无法连接/);
});
