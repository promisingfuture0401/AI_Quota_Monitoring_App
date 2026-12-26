'use strict';

const beijing = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' });

function mergeReading(id, fresh, previous, now = new Date()) {
  const day = beijing.format(now);
  const data = { ...fresh, updatedAt: now.toISOString() };
  const missing = [];
  const stale = {};
  const sameSource = previous && previous.source === fresh.source &&
    (previous.currency || 'CNY') === (fresh.currency || 'CNY') && !previous.disconnected &&
    (id !== 'doubao' || previous.quotaMode === fresh.quotaMode);

  function retain(label, fields, allow = true) {
    missing.push(label);
    if (!sameSource || !allow) return;
    for (const key of fields) {
      if (data[key] == null && previous[key] != null) {
        data[key] = previous[key];
        stale[key] = previous.stale?.[key] || previous.updatedAt;
      }
    }
  }

  if (id === 'antigravity') {
    for (const group of data.groups) {
      for (const limit of group.limits) {
        if (!Number.isFinite(limit.percent)) missing.push(group.name + ' ' + limit.label);
      }
    }
  } else if (id === 'deepseek') {
    if (data.todaySpentDate !== day || !Number.isFinite(data.todaySpent)) {
      data.todaySpent = null;
      data.todaySpentDate = null;
      retain('今天消费', ['todaySpent', 'todaySpentDate'], previous?.todaySpentDate === day);
    }
    if (!Number.isFinite(data.totalSpent)) retain('累计消费', ['totalSpent']);
  } else if (id === 'doubao' && data.quotaMode === 'plan') {
    if (!Number.isFinite(data.available)) missing.push('可用额度');
    if (!data.detailsLoaded) {
      // Only carry a whole breakdown across a transient menu-only read.
      const unchanged = previous?.quotaMode === 'plan' && previous.available === data.available &&
        data.planRemaining == null && data.giftRemaining == null && !data.planExpiresAt && !data.giftExpiresAt;
      const giftIncomplete = data.hasGift && data.giftRemaining != null &&
        (!Number.isFinite(data.giftRemainingPercent) || !data.giftExpiresAt);
      retain(giftIncomplete && data.planExpiresAt ? '赠送明细' : '套餐明细', ['planRemaining', 'planTotal', 'planRemainingPercent', 'planExpiresAt',
        'giftName', 'giftRemaining', 'giftTotal', 'giftRemainingPercent', 'giftExpiresAt'], unchanged);
      if (stale.planRemaining || stale.giftRemaining) {
        for (const key of ['plan', 'hasGift', 'multiplePlans', 'multipleGifts', 'giftGrants']) data[key] = previous[key];
      }
    }
  } else if (id === 'doubao') {
    if (!Number.isFinite(data.remainingPercent)) retain('近 7 天额度', ['remainingPercent', 'usedPercent']);
    if (!data.detailsLoaded) {
      retain('额度明细', ['weeklyResetAt', 'giftUsed', 'giftRemaining', 'giftTotal', 'giftRemainingPercent', 'giftExpiresAt']);
    } else if (data.hasGift && !Number.isFinite(data.giftRemainingPercent)) {
      retain('赠送额度', ['giftUsed', 'giftRemaining', 'giftTotal', 'giftRemainingPercent', 'giftExpiresAt'],
        data.giftUsed == null && data.giftRemaining == null && data.giftTotal == null);
    }
  } else if (id === 'codex') {
    for (const [key, label] of [['fiveHour', '5 小时额度'], ['weekly', '每周额度']]) {
      if (!Number.isFinite(data[key + 'Remaining'])) {
        retain(label, [key + 'Remaining', key + 'ResetAt', key + 'ResetText']);
      }
    }
  } else if (id === 'netlify') {
    if (data.total == null) retain('本期用量', ['total', 'used', 'remainingPercent'], false);
    if (!data.period) retain('账期', ['period'], false);
  }

  if (missing.length) {
    data.missing = missing;
    data.stale = stale;
  }
  return data;
}

module.exports = { mergeReading };
