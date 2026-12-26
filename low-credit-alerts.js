'use strict';

// Keep each quota's low episode open across missing readings. A recovery or a
// confirmed change of cycle allows another alert.
function collectLowCreditAlerts(id, data, threshold, history) {
  const quotas = id === 'antigravity' ? data.groups.flatMap(group => group.limits.map(limit => ({
    key: 'agy-' + limit.key, label: group.name + ' ' + limit.label + '额度',
    percent: limit.percent, period: limit.resetAt,
  }))) : id === 'codex' ? [
    { key: 'codexFiveHour', label: '5 小时额度', percent: data.fiveHourRemaining, period: data.fiveHourResetAt },
    { key: 'codexWeekly', label: '每周额度', percent: data.weeklyRemaining, period: data.weeklyResetAt },
  ] : id === 'doubao' && data.quotaMode === 'plan' ? [
    { key: 'doubaoPlan', label: data.plan || '套餐额度', percent: data.planRemainingPercent, period: data.planExpiresAt },
    { key: 'doubaoPlanGift', label: '赠送额度', percent: data.giftRemainingPercent, period: data.giftExpiresAt },
  ] : id === 'doubao' ? [
    { key: 'doubao', label: '近 7 天额度', percent: data.remainingPercent, period: data.weeklyResetAt },
    { key: 'doubaoGift', label: '活动赠送额度', percent: data.giftRemainingPercent, period: data.giftExpiresAt },
  ] : [
    { key: id, label: '当前额度', percent: data.remainingPercent, period: data.period?.label || data.periodLabel },
  ];
  const alerts = [];
  for (const { key, label, percent, period } of quotas) {
    if (!Number.isFinite(percent)) continue;
    if (percent > threshold) {
      delete history[key];
      continue;
    }
    const previous = history[key];
    const cycle = period || null;
    const cycleChanged = previous?.cycle && cycle && previous.cycle !== cycle;
    if (previous?.threshold === threshold && !cycleChanged) {
      if (cycle) previous.cycle = cycle;
      continue;
    }
    history[key] = { threshold, cycle };
    const resetAt = id === 'antigravity' && cycle ? new Date(cycle).toLocaleString('zh-CN', {
      timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }) : id === 'codex' ? cycle : null;
    alerts.push({ label, percent, resetAt });
  }
  return alerts;
}

module.exports = { collectLowCreditAlerts };
