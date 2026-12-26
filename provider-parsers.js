'use strict';

const { normalizeText } = require('./netlify-parser');

function numberOrNull(value) {
  if (value === null || value === undefined) return null;
  const parsed = Number(String(value).replace(/,/g, ''));
  return Number.isFinite(parsed) ? parsed : null;
}

function parseError(provider, message) {
  const error = new Error(message);
  error.code = 'PARSE_ERROR';
  error.provider = provider;
  return error;
}

// A page-wide exhaustion banner can refer to either limit. Only use a reset
// as a window's cycle identifier when it follows that window's percentage.
function quotaResetAfter(text, quotaMatch) {
  if (!quotaMatch) return null;
  const tail = text.slice(quotaMatch.index + quotaMatch[0].length)
    .split(/每周限额|5\s*小时用量上限|Weekly\s+limit|5\s*-?\s*hours?\s+limit/i, 1)[0];
  const chinese = tail.match(/^\s*于\s*((?:\d{4}年)?\d{1,2}月\d{1,2}日\s*\d{1,2}:\d{2})\s*重置/i);
  if (chinese) return { at: chinese[1].trim() };
  const english = tail.match(/^\s*Resets?\s+(?:(?:on|at)\s+)?([^\n]{1,60})/i);
  if (english && /\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2}\b|\b\d{4}-\d{2}-\d{2}\b/i.test(english[1])) {
    return { at: english[1].trim() };
  }
  // A clock without a date is useful to display, but cannot identify a new alert cycle.
  const clock = tail.match(/^\s*于\s*((?:[01]?\d|2[0-3]):[0-5]\d)\s*重置/)
    || tail.match(/^\s*重置时间\s*[:：]?\s*((?:[01]?\d|2[0-3]):[0-5]\d)\b/)
    || tail.match(/^\s*Resets?\s+(?:at\s+)?((?:[01]?\d|2[0-3]):[0-5]\d(?:[ \t]*[ap]m)?)\b/i);
  if (clock) return { text: clock[1].trim() };
  return null;
}

function parseCodexPage(text) {
  const normalized = normalizeText(text);
  const fiveHour = normalized.match(/5\s*小时用量上限\s*剩余\s*([\d.]+)\s*%/i)
    || normalized.match(/5\s*-?\s*hours?\s+limit\s*remaining\s*([\d.]+)\s*%/i);
  const weekly = normalized.match(/每周限额\s*剩余\s*([\d.]+)\s*%/i)
    || normalized.match(/Weekly\s+limit\s*remaining\s*([\d.]+)\s*%/i);
  const credits = normalized.match(/额度：\s*([\d,.]+)/i)
    || normalized.match(/Credits?\s*:\s*([\d,.]+)/i);
  const reset = normalized.match(/于\s*((?:\d{4}年)?\d{1,2}月\d{1,2}日\s*\d{1,2}:\d{2})\s*重置/i)
    || normalized.match(/Resets?\s+(?:on|at)?\s*([^\n]{0,40})/i);

  if (!fiveHour && !weekly && !credits) {
    throw parseError('codex', '未找到 Codex 用量字段，请打开 ChatGPT 用量面板后重试。');
  }

  const fiveHourReset = quotaResetAfter(normalized, fiveHour);
  const weeklyReset = quotaResetAfter(normalized, weekly);
  return {
    fiveHourRemaining: fiveHour ? numberOrNull(fiveHour[1]) : null,
    weeklyRemaining: weekly ? numberOrNull(weekly[1]) : null,
    ...(fiveHourReset?.at && { fiveHourResetAt: fiveHourReset.at }),
    ...(weeklyReset?.at && { weeklyResetAt: weeklyReset.at }),
    ...(fiveHourReset?.text && { fiveHourResetText: fiveHourReset.text }),
    ...(weeklyReset?.text && { weeklyResetText: weeklyReset.text }),
    credits: credits ? numberOrNull(credits[1]) : null,
    resetAt: reset ? String(reset[1]).trim() : null,
    exhausted: /额度已用完|Limit\s+reached|Weekly\s+limit\s+reached/i.test(normalized),
  };
}

// The two quota cards have separate amounts and calendar events. Stop at the
// next card or navigation link so a missing field cannot consume its neighbor.
function doubaoQuotaSection(text, heading) {
  const match = heading.exec(text);
  if (!match) return '';
  return text.slice(match.index + match[0].length).trimStart()
    .split(/(?:^|\s)(?:活动赠送额度|近\s*7\s*天|订阅与额度管理|额度不够用|额度消耗明细|额度重置|当前权益|订阅记录)/, 1)[0];
}

function doubaoAmount(section) {
  const amount = section.match(/^(已用完|已用|剩余)\s*([\d,]+)(?:\s*[/／]\s*([\d,]+))?(?=\s|$)/);
  const count = token => /^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(token) ? numberOrNull(token) : null;
  const value = count(amount?.[2]);
  let total = count(amount?.[3]);
  let used = null;
  let remaining = null;
  if (value !== null && (total === null || value <= total)) {
    if (amount[1] === '已用完') {
      used = value;
      total = value;
      remaining = 0;
    } else if (amount[1] === '剩余') {
      remaining = value;
      if (total !== null) used = total - value;
    } else {
      used = value;
      if (total !== null) remaining = total - value;
    }
  }
  const remainingPercent = total > 0 && remaining !== null ? remaining * 100 / total : null;
  return { used, total, remaining, remainingPercent };
}

const doubaoClock = /(?:^|\s)((?:\d{4}年)?\d{1,2}月\d{1,2}日\s*(?:[01]?\d|2[0-3]):[0-5]\d)\s*(最早到期|到期|重置|刷新)(?=\s|$)/g;

function doubaoEvent(section, actions) {
  for (const [, date, action] of section.matchAll(doubaoClock)) {
    if (actions.includes(action)) return date;
  }
  return null;
}

// Doubao's balance view contains a summary followed by individual grants.
// A spent grant can remain listed next to a newer grant of the same name.
function parseDoubaoBalance(menu, detail, now = new Date()) {
  const body = detail.split(/查看全部|升级至|购买创作额度包|额度消耗明细|当前权益|订阅记录/)[0];
  const amount = (text, label) => {
    const match = text.match(new RegExp('(?:^|\\s)' + label + '\\s*[:：]?\\s*([\\d,]+)(?=\\s|$)'));
    return match && /^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(match[1]) ? numberOrNull(match[1]) : null;
  };
  const available = amount(body, '可用额度') ?? amount(menu, '可用额度');
  const cards = [];
  const heading = /(?:^|\n)([\u4e00-\u9fa5A-Za-z0-9]{1,16}(?:套餐|赠送)(?:额度)?)\s+((?:\d{4}年)?\d{1,2}月\d{1,2}日\s*(?:[01]?\d|2[0-3]):[0-5]\d)\s*到期(?=\s|$)/g;
  for (const match of body.matchAll(heading)) {
    const name = match[1];
    const expiresAt = match[2].replace(/日\s*/, '日 ');
    const numbers = doubaoAmount(body.slice(match.index + match[0].length).trimStart());
    cards.push({ name, expiresAt, ...numbers, gift: name.includes('赠送') });
  }
  if (available === null && !cards.length) return null;

  function pool(isGift) {
    const rows = cards.filter(card => card.gift === isGift);
    const balance = amount(body, isGift ? '赠送' : '套餐');
    const active = rows.filter(row => row.remaining !== 0);
    // Never put an exhausted earlier package in the denominator of a live one.
    const selected = active.length ? active : rows.slice(0, 1);
    const known = selected.length > 0 && selected.every(row => row.remaining !== null && row.total > 0);
    const sum = known ? selected.reduce((n, row) => n + row.remaining, 0) : null;
    const remaining = balance ?? sum;
    const matched = known && sum === remaining;
    const total = matched ? selected.reduce((n, row) => n + row.total, 0) : null;
    const percent = total ? remaining * 100 / total : null;
    const year = new Date(now.getTime() + 8 * 3600000).getUTCFullYear();
    const sortable = date => date.includes('年') ? date : year + '年' + date;
    const ordered = selected.slice().sort((a, b) =>
      sortable(a.expiresAt).localeCompare(sortable(b.expiresAt), 'zh-CN', { numeric: true }));
    const expiresAt = matched || (selected.length === 1 && !known) ? ordered[0].expiresAt : null;
    const grants = matched ? ordered.filter(row => row.remaining > 0).map(({name, remaining, total, expiresAt}) =>
      ({ name, remaining, total, expiresAt })) : [];
    return { remaining, total, percent, expiresAt, grants, name: selected.length === 1 ? selected[0].name : null,
      multiple: selected.length > 1, present: rows.length > 0 || balance > 0 };
  }

  const plan = pool(false);
  const gift = pool(true);
  const complete = pool => !pool.present || (pool.percent !== null && !!pool.expiresAt);
  const accountsMatch = available === null || available === (plan.remaining ?? 0) + (gift.remaining ?? 0);
  return {
    quotaMode: 'plan', available,
    plan: plan.name || (plan.multiple ? '套餐合计' : '套餐'),
    planRemaining: plan.remaining, planTotal: plan.total, planRemainingPercent: plan.percent,
    planExpiresAt: plan.expiresAt, multiplePlans: plan.multiple,
    giftGrants: gift.grants,
    hasGift: gift.present, giftName: gift.name, giftRemaining: gift.remaining, giftTotal: gift.total,
    giftRemainingPercent: gift.percent, giftExpiresAt: gift.expiresAt, multipleGifts: gift.multiple,
    detailsLoaded: accountsMatch && (plan.present || gift.present || (available === 0 && /订阅与额度管理/.test(body))) &&
      complete(plan) && complete(gift),
  };
}

function combineDoubaoTabs(summary, pages) {
  if (!Array.isArray(pages) || pages.length !== 2 || pages.some(text => typeof text !== 'string')) return summary;
  const parts = pages.map(text => parseDoubaoBalance('', normalizeText(text)));
  if (!parts.every(part => part && part.available === summary.available &&
    part.planRemaining === summary.planRemaining && part.giftRemaining === summary.giftRemaining)) return summary;
  // Keep only one copy of the summary. Never add the preview rows to the full list.
  const expanded = parseDoubaoBalance('', normalizeText(pages.join('\n')));
  return expanded?.detailsLoaded ? expanded : summary;
}

function parseDoubaoPage(menuText, detailText = '') {
  const normalized = normalizeText(menuText);
  const detail = detailText ? normalizeText(detailText) : normalized;
  const balance = parseDoubaoBalance(normalized, detail);
  if (balance) return balance;
  const giftSection = doubaoQuotaSection(detail, /(?:^|\s)活动赠送额度(?=\s|$)/);
  const weeklySection = doubaoQuotaSection(detail, /(?:^|\s)近\s*7\s*天(?=\s|$)(?!\s*额度消耗)/);
  const gift = doubaoAmount(giftSection);
  const weekly = doubaoAmount(weeklySection);
  const menuUsed = numberOrNull(normalized.match(/近\s*7\s*天额度消耗\s*(\d+(?:\.\d+)?)\s*%/)?.[1]);
  const remainingPercent = weekly.remainingPercent ??
    (menuUsed !== null && menuUsed <= 100 ? 100 - menuUsed : null);

  if (remainingPercent === null && gift.used === null && gift.remaining === null && weekly.used === null && weekly.remaining === null) {
    throw parseError('doubao', '未找到豆包套餐的可用额度数据。');
  }
  const plan = (normalized + '\n' + detail).split('\n')
    .find(line => /^[\u4e00-\u9fa5A-Za-z0-9]{2,}(?:套餐|版)$/.test(line) && !/^(?:我的|当前|查看|升级|获赠|购买)/.test(line)) || null;
  return {
    usedPercent: weekly.total > 0 && weekly.used !== null ? weekly.used * 100 / weekly.total : remainingPercent === null ? null : menuUsed,
    remainingPercent,
    periodLabel: '近 7 天',
    plan,
    detailsLoaded: Boolean(weeklySection && (weekly.used !== null || weekly.remaining !== null)),
    hasGift: /活动赠送额度/.test(detail),
    weeklyRemaining: weekly.remaining,
    weeklyTotal: weekly.total,
    weeklyResetAt: doubaoEvent(weeklySection, ['重置', '刷新']),
    giftUsed: gift.used,
    giftTotal: gift.total,
    giftRemaining: gift.remaining,
    giftRemainingPercent: gift.remainingPercent,
    giftExpiresAt: doubaoEvent(giftSection, ['最早到期', '到期']),
  };
}

const TOPPED_UP = /充值余额|\b(?:topped[- ]up|top[- ]up) balance\b/i;
const GRANTED = /(?:赠送|赠金)余额|\b(?:granted|bonus) balance\b/i;
const TOTAL = /账户总余额|总余额|\btotal balance\b/i;
const SPENT = /(?:^|\n)(?:累计消费金额|total (?:cost|spend|spent|usage cost))(?=\s|[:：¥￥]|$)/i;
const PERIOD_FILTER = /^(?:时间维度|时间范围|日期范围|Time|Date range|近\s*\d+\s*天|Last\s+\d+\s+days?)$/im;

// Only accept an amount directly attached to its label. The web card can
// insert notification controls between them, even when the amount is zero.
const YUAN = /^\s*[:：]?\s*(?:(?:余额预警(?:未开启|已开启|已关闭)|去设置|去充值|Balance alerts? (?:off|on|disabled|enabled)|Set up|Settings)\s*)*(?:[¥￥]\s*|CNY\s+)(-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)(?![\d.,])/i;
function currencyAfter(normalized, label) {
  const heading = label.exec(normalized);
  if (!heading) return undefined;
  const amount = normalized.slice(heading.index + heading[0].length).match(YUAN);
  return amount ? numberOrNull(amount[1]) : null;
}

function tryParseDeepSeekPage(text) {
  const normalized = normalizeText(text);
  const rechargeBalance = currencyAfter(normalized, TOPPED_UP);
  const bonusBalance = currencyAfter(normalized, GRANTED);
  const total = currencyAfter(normalized, TOTAL);
  // Bonus is optional on the current platform. A visible placeholder for it
  // is distinct from a missing row: wait for that component before summing.
  if (!Number.isFinite(total) && (!Number.isFinite(rechargeBalance) || bonusBalance === null)) return null;

  // "Total cost" in a date-filtered chart refers only to the selected range.
  const periodStart = normalized.search(PERIOD_FILTER);
  const accountSummary = periodStart < 0 ? normalized : normalized.slice(0, periodStart);
  const usageSummary = periodStart < 0 ? '' : normalized.slice(periodStart);
  const totalSpent = currencyAfter(accountSummary, SPENT);
  const periodSpent = currencyAfter(usageSummary, /(?:^|\n)(?:费用|消费金额|cost)(?=\s*[:：¥￥]|\s*\n)/i);
  const tokensMatch = normalized.match(/(?:^|\n)Tokens\s*\n?\s*([\d,]+)/i);
  const requestsMatch = normalized.match(/API\s*(?:请求次数|requests)\s*\n?\s*([\d,]+)/i);
  return {
    rechargeBalance: rechargeBalance ?? null,
    bonusBalance: bonusBalance ?? null,
    totalBalance: total ?? (rechargeBalance + (bonusBalance ?? 0)),
    totalSpent: totalSpent ?? null,
    periodSpent: periodSpent ?? null,
    tokens: tokensMatch ? numberOrNull(tokensMatch[1]) : null,
    requests: requestsMatch ? numberOrNull(requestsMatch[1]) : null,
    periodLabel: /近\s*30\s*天|last\s*30\s*days/i.test(normalized) ? '近 30 天' : null,
    remainingPercent: null,
  };
}

function parseDeepSeekPage(text) {
  const data = tryParseDeepSeekPage(text);
  if (!data) throw parseError('deepseek', '未读到完整的 DeepSeek 余额金额。');
  return data;
}

function parseDeepSeekLocalPage(text) {
  const normalized = normalizeText(text);
  const rechargeBalance = currencyAfter(normalized, TOPPED_UP);
  const bonusBalance = currencyAfter(normalized, GRANTED);
  if (!Number.isFinite(rechargeBalance) || !Number.isFinite(bonusBalance)) {
    throw parseError('deepseek', '未找到 Harness 本机界面的充值或赠金余额。');
  }
  return {
    rechargeBalance,
    bonusBalance,
    totalBalance: rechargeBalance + bonusBalance,
    totalSpent: null,
    tokens: null,
    requests: null,
    periodLabel: null,
    remainingPercent: null,
  };
}

module.exports = {
  parseCodexPage,
  parseDoubaoPage,
  combineDoubaoTabs,
  parseDeepSeekPage,
  tryParseDeepSeekPage,
  parseDeepSeekLocalPage,
};
