'use strict';

function balanceNumber(value) {
  if (typeof value !== 'string' || !/^-?\d+(?:\.\d+)?$/.test(value)) return null;
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : null;
}

async function readDeepSeekApiBalance(key, request = fetch) {
  let response;
  let payload;
  try {
    response = await request('https://api.deepseek.com/user/balance', {
      headers: { Authorization: 'Bearer ' + key, Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
    if (response.ok) payload = await response.json();
  } catch {
    throw new Error('DeepSeek 余额接口暂时无法连接。');
  }
  if (response.status === 401 || response.status === 403) throw new Error('DeepSeek 密钥无效或权限不足，请在设置中更换。');
  if (!response.ok) throw new Error('DeepSeek 余额接口暂不可用（HTTP ' + response.status + '）。');
  const entries = Array.isArray(payload?.balance_infos) ? payload.balance_infos : [];
  const entry = entries.find(row => row?.currency === 'CNY') || entries.find(row => row?.currency === 'USD');
  const totalBalance = balanceNumber(entry?.total_balance);
  if (totalBalance === null) throw new Error('DeepSeek 余额接口未返回有效余额。');
  return {
    source: 'deepseek-api', currency: entry.currency, totalBalance,
    rechargeBalance: balanceNumber(entry.topped_up_balance), bonusBalance: balanceNumber(entry.granted_balance),
    totalSpent: null, tokens: null, requests: null, periodLabel: null, remainingPercent: null,
  };
}

module.exports = { readDeepSeekApiBalance };
