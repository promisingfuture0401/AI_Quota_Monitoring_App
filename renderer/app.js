'use strict';

const PROVIDER_IDS = ['netlify', 'codex', 'doubao', 'deepseek', 'antigravity'];
const providerState = Object.fromEntries(PROVIDER_IDS.map((id) => [id, { status: 'idle', data: null, message: null }]));
let settings = null;

const elements = {
  refreshButton: document.getElementById('refreshButton'),
  settingsPanel: document.getElementById('settingsPanel'),
  refreshMinutes: document.getElementById('refreshMinutes'),
  showTray: document.getElementById('showTray'),
  alwaysOnTop: document.getElementById('alwaysOnTop'),
  openAtLogin: document.getElementById('openAtLogin'),
  lowCreditThreshold: document.getElementById('lowCreditThreshold'),
  netlifyTeamInput: document.getElementById('netlifyTeamInput'),
  globalDot: document.getElementById('globalDot'),
  globalStatus: document.getElementById('globalStatus'),
  localSyncButton: document.getElementById('localSyncButton'),
};

function formatNumber(value, maximumFractionDigits = 1) {
  if (value === null || value === undefined || !Number.isFinite(value)) return '--';
  return new Intl.NumberFormat('zh-CN', { maximumFractionDigits }).format(value);
}

const moneyFormat = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const billingMonths = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function localizeMonthDays(text) {
  return text.replace(/\b([a-z]{3,9})\.?\s*(\d{1,2})(?:(?:,\s*|\s+)(\d{4}))?\b/gi, (date, name, day, year) => {
    const month = billingMonths.indexOf(name.toLowerCase().slice(0, 3)) + 1;
    if (!month) return date;
    return (year ? year + '年' : '') + month + '月' + Number(day) + '日';
  });
}

function billingPeriodText(period) {
  const range = period?.label || (period?.start && period?.end && [period.start, period.end].join(' – '));
  return range ? localizeMonthDays(range).replace(/日\s*(?:[-–—]|to)\s*(?=\d)/gi, '日–') : '当前账期';
}

function codexResetText(value) {
  if (!value) return '暂未提供';
  return localizeMonthDays(value)
    .replace(/\s+at\s+/i, ' ')
    .replace(/\b(\d{1,2})(?::(\d{2}))?\s*([ap])m\b/i, (_match, hour, minute, half) => {
      const h = Number(hour) % 12 + (half.toLowerCase() === 'p' ? 12 : 0);
      return String(h).padStart(2, '0') + ':' + (minute || '00');
    });
}

function viewModel(id, data) {
  if (id === 'netlify') return {
    primary: formatNumber(displayQuotaValue(id, data.available)), unit: 'credits', label: '剩余额度', percent: data.remainingPercent,
    detail1: `已用 ${formatNumber(displayQuotaValue(id, data.used))} / ${formatNumber(displayQuotaValue(id, data.total))}`,
    detail2: `${data.plan || '--'} · ${billingPeriodText(data.period)}`,
  };
  if (id === 'codex') return {
    primary: formatNumber(data.weeklyRemaining), unit: '%', label: '每周额度剩余', percent: data.weeklyRemaining,
  };
  if (id === 'doubao' && data.quotaMode === 'plan') return {
    primary: formatNumber(displayQuotaValue(id, data.available)), unit: '', label: '可用额度',
    detail1: '', detail2: '',
  };
  if (id === 'doubao') return {
    primary: formatNumber(displayQuotaValue(id, data.remainingPercent)), unit: Number.isFinite(data.remainingPercent) ? '%' : '', label: '近 7 天额度剩余', percent: data.remainingPercent,
    detail1: Number.isFinite(data.usedPercent) ? `近 7 天已用 ${formatNumber(displayQuotaValue(id, data.usedPercent))}%` : '近 7 天用量待更新',
    detail2: data.plan || '当前套餐',
  };
  return null;
}

const beijingDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' });

function renderDeepseekAmounts(card, data) {
  const todaySpent = data?.todaySpentDate === beijingDay.format(new Date()) ? data.todaySpent : null;
  const amounts = card.querySelector('.account-amounts');
  const unit = data?.currency === 'USD' ? '（美元）' : '（元）';
  for (const label of card.querySelectorAll('.amount-unit')) label.textContent = unit;
  const amountText = value => Number.isFinite(value) ? moneyFormat.format(value) : (data ? '未提供' : '--');
  const balance = amountText(data?.totalBalance);
  const today = amountText(todaySpent);
  document.getElementById('balance-deepseek').textContent = balance;
  document.getElementById('today-spent-deepseek').textContent = today;
  document.getElementById('spent-deepseek').textContent = amountText(data?.totalSpent);
  amounts.style.setProperty('--amount-digits', Math.max(5, balance.length, today.length));
}

const clockFormat = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

function updatedTime(data, now = new Date()) {
  if (!data?.updatedAt) return '更新时间未知';
  const updated = new Date(data.updatedAt);
  if (!Number.isFinite(updated.getTime())) return '更新时间未知';
  const clock = clockFormat.format(updated);
  if (updated.toDateString() === now.toDateString()) {
    const elapsed = now - updated;
    return elapsed >= 0 && elapsed < 60000 ? '刚刚更新' : `今天 ${clock} 更新`;
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (updated.toDateString() === yesterday.toDateString()) return `昨天 ${clock} 更新`;
  const year = updated.getFullYear() === now.getFullYear() ? '' : updated.getFullYear() + '/';
  return `${year}${updated.getMonth() + 1}/${updated.getDate()} ${clock} 更新`;
}

function refreshTimeLabels() {
  renderRate();
  if (statusPanel.open) renderStatusPanel(statusRows());
  renderDeepseekAmounts(document.getElementById('card-deepseek'), providerState.deepseek.data);
  for (const id of PROVIDER_IDS) {
    const data = providerState[id].data;
    if (data) document.getElementById(`updated-${id}`).textContent = updatedTime(data);
  }
}

const RING_RADIUS = 16;
const RING_SPECS = {
  netlify: (data) => [
    { percent: data.remainingPercent, color: 'netlify', label: '本账期' },
  ],
  doubao: (data) => data.quotaMode === 'plan' ? [
    { percent: data.planRemainingPercent, color: 'doubao', label: '套餐' },
    ...(data.hasGift ? [{ percent: data.giftRemainingPercent, color: 'doubao-gift', label: '赠送' }] : []),
  ] : [
    { percent: data.remainingPercent, color: 'doubao', label: '近7天' },
    { percent: data.giftRemainingPercent, color: 'doubao-gift', label: '活动赠送' },
  ],
  codex: (data) => [
    { percent: data.fiveHourRemaining, color: 'codex-5h', label: '5小时' },
    { percent: data.weeklyRemaining, color: 'codex-weekly', label: '每周' },
  ],
};

function ringItem(id, spec, threshold) {
  const percent = Number.isFinite(spec.percent) ? Math.max(0, Math.min(100, spec.percent)) : null;
  const isLow = percent !== null && percent <= threshold;
  const formatPercent = value => quotaPercent(id, value).replace('<', '&lt;');
  const text = percent === null ? '--' : formatPercent(percent);
  const label = spec.label || '剩余';
  const usedText = percent === null ? '暂无额度数据' : `剩余 ${formatPercent(percent)}，已使用 ${formatPercent(100 - percent)}`;
  const valueCircle = percent === null || percent <= 0 ? ''
    : `<circle class="ring-value ${spec.color}" cx="20" cy="20" r="${RING_RADIUS}" pathLength="100" stroke-dasharray="${percent} ${100 - percent}"/>`;
  // The full track always represents 100%; the coloured arc represents the
  // remaining share. Keep each provider's hue even when credit is low so the
  // rings do not all collapse into the same warning colour.
  return `<div class="ring-item${isLow ? ' low' : ''}" title="${usedText}"><svg class="ring" viewBox="0 0 40 40" role="img" aria-label="${label}额度：${usedText}">`
    + `<circle class="ring-track" cx="20" cy="20" r="${RING_RADIUS}"/>`
    + valueCircle
    + `<text class="ring-text" x="20" y="20.5" text-anchor="middle" dominant-baseline="middle">${text}</text>`
    + `</svg><span class="ring-label">${label}</span></div>`;
}

function quotaAlert(id, data, threshold) {
  if (!data) return null;
  if (id === 'antigravity') {
    const low = data.groups.flatMap(g => g.limits.map(l => ({ ...l, name: g.name })))
      .filter(l => Number.isFinite(l.percent) && l.percent <= threshold).sort((a,b) => a.percent - b.percent)[0];
    if (!low) return null;
    return { level: low.percent === 0 ? 'empty' : 'low',
      label: low.name + ' ' + low.label + (low.percent === 0 ? '已用尽' : '偏低') };
  }
  if (id === 'codex' || id === 'doubao') {
    const quotas = RING_SPECS[id](data);
    const low = quotas.filter(({ percent }) => Number.isFinite(percent) && percent <= threshold);
    if (!low.length) return null;
    const empty = low.filter(({ percent }) => percent <= 0);
    const affected = empty.length ? empty : low;
    const both = id === 'codex' ? '双窗口' : '两项额度';
    const label = affected.length === 2 ? both : affected[0].label;
    return empty.length
      ? { level: 'empty', label: label + '已用尽' }
      : { level: 'low', label: label + '偏低' };
  }
  if (id === 'deepseek') {
    return Number.isFinite(data.totalBalance) && data.totalBalance <= 0
      ? { level: 'empty', label: '余额已用尽' } : null;
  }
  if ((id === 'netlify' && data.available === 0) || data.remainingPercent === 0) {
    return { level: 'empty', label: '额度已用尽' };
  }
  return Number.isFinite(data.remainingPercent) && data.remainingPercent <= threshold
    ? { level: 'low', label: '额度偏低' } : null;
}

function renderRate() {
  const { peak, remaining } = pricingPeriod();
  const button = document.getElementById('rateButton');
  button.classList.toggle('peak', peak === true);
  const name = document.getElementById('rateName');
  const price = document.getElementById('ratePrice');
  const next = document.getElementById('rateNext');
  if (peak === null) {
    name.textContent = '查看计费时段';
    price.textContent = '';
    next.textContent = '节假日日历待更新';
    return;
  }
  name.textContent = peak ? '高峰时段' : '空闲时段';
  price.textContent = peak ? '标准价' : '模型半价';
  const hours = Math.floor(remaining / 60);
  const mins = remaining % 60;
  const duration = (hours ? hours + ' 小时 ' : '') + (mins ? mins + ' 分钟' : '');
  next.textContent = duration.trim() + (peak ? '后进入空闲' : '后进入高峰');
}

const grantPanel = document.getElementById('grantPanel');

function renderGrants(data) {
  const list = document.getElementById('grantList');
  list.replaceChildren();
  if (!data?.giftGrants?.length) {
    grantPanel.close();
    return;
  }
  const heading = document.createElement('strong');
  heading.textContent = (providerState.doubao.status === 'ready' ? '剩余 / 总额' : '上次读取的剩余 / 总额') + ' · 按到期时间排序';
  list.append(heading);
  for (const grant of data.giftGrants) {
    const row = document.createElement('div');
    const label = document.createElement('span');
    label.textContent = grant.name + '　' + formatNumber(grant.remaining) + ' / ' + formatNumber(grant.total);
    const expiry = document.createElement('time');
    expiry.textContent = grant.expiresAt + ' 到期';
    row.append(label, expiry);
    list.append(row);
  }
}

function updateDoubaoQuotas(data) {
  renderGrants(data);
  const list = document.querySelector('.doubao-quotas');
  list.replaceChildren();
  const planMode = data?.quotaMode === 'plan';
  document.getElementById('card-doubao').classList.toggle('plan-mode', planMode);
  if (!data) return;
  const addRow = (label, value, showGrants = false) => {
    const term = document.createElement('dt');
    const amount = document.createElement('dd');
    if (showGrants) {
      const button = document.createElement('button');
      button.className = 'grant-button';
      button.type = 'button';
      button.title = '查看赠送明细';
      button.setAttribute('aria-haspopup', 'dialog');
      button.textContent = label + ' ›';
      button.addEventListener('click', () => grantPanel.showModal());
      term.append(button);
    } else {
      term.textContent = label;
    }
    amount.textContent = value || '暂未提供';
    list.append(term, amount);
  };
  const count = (left, total) => {
    if (!Number.isFinite(left)) return null;
    const amount = formatNumber(displayQuotaValue('doubao', left));
    return Number.isFinite(total) ? amount + ' / ' + formatNumber(displayQuotaValue('doubao', total)) : amount;
  };
  if (planMode) {
    addRow(data.plan || '套餐', count(data.planRemaining, data.planTotal));
    addRow(data.multiplePlans ? '套餐最早到期' : '套餐到期', data.planExpiresAt);
    if (data.hasGift) {
      addRow(data.giftName || '赠送额度', count(data.giftRemaining, data.giftTotal), data.giftGrants?.length > 0);
      addRow(data.multipleGifts ? '赠送最早到期' : '赠送到期', data.giftExpiresAt);
    }
  } else {
    addRow('赠送剩余 / 总额', count(data.giftRemaining, data.giftTotal));
    addRow('近 7 天重置', data.weeklyResetAt);
    addRow('赠送最早到期', data.giftExpiresAt);
  }
}

function updateCodexResets(data) {
  const fiveHour = data?.fiveHourResetAt || data?.fiveHourResetText;
  const weekly = data?.weeklyResetAt || data?.weeklyResetText;
  // Older page captures sometimes have only an unassigned reset from the quota banner.
  const banner = data?.resetAt;
  const general = !weekly && banner && banner !== fiveHour && !/^in\b/i.test(banner) ? banner : null;
  document.getElementById('reset-codex-weekly-label').textContent = general ? '额度重置' : '每周重置';
  document.getElementById('reset-codex-five-hour').textContent = data ? codexResetText(fiveHour) : '--';
  document.getElementById('reset-codex-weekly').textContent = data ? codexResetText(weekly || general) : '--';
}

function shortReason(message) {
  const text = String(message || '');
  if (/密钥.*(?:无效|权限不足|重新配置)|无法解密.*密钥/.test(text)) return '请在设置中重新配置密钥';
  if (/(?:尚未|未显示|未找到|未读到|未能读取|未返回).*余额/.test(text)) return '尚未读到余额金额';
  if (/HTTP 429/.test(text)) return '平台限流，请稍后再试';
  if (/超时|timeout/i.test(text)) return '读取超时，可重试';
  if (/未找到|未就绪|解析|PARSE_ERROR|字段/i.test(text)) return '尚未读到用量数据';
  if (/中断|断开|连接|网络/i.test(text)) return '连接失败，请检查网络';
  return '暂时无法读取，可重试';
}

function updateRings(id, data) {
  const el = document.getElementById(`rings-${id}`);
  if (!el) return;
  if (!data || !RING_SPECS[id]) { el.innerHTML = ''; return; }
  const threshold = Number(settings?.lowCreditThreshold ?? 10);
  el.innerHTML = RING_SPECS[id](data).map((spec) => ringItem(id, spec, threshold)).join('');
}

function renderDetails(card, model, state) {
  const details = card.querySelector('.details');
  if (!details) return;
  const [first, second] = details.children;
  if (model) {
    first.textContent = model.detail1;
    second.textContent = model.detail2;
  }
  if (state.status === 'auth-required' && !model) {
    first.textContent = '登录后自动读取额度';
    second.textContent = '会话仅保存在本机';
  } else if (state.status === 'error') {
    if (!model) first.textContent = shortReason(state.message);
    second.textContent = model ? shortReason(state.message) : '点击右侧按钮重试';
  }
}

const agyTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function renderAntigravity({ status, data, message }) {
  const panel = document.getElementById('agyGroups');
  panel.replaceChildren();
  if (!data?.groups?.length) {
    panel.textContent = message || (status === 'loading' ? '正在查询模型额度…' : '等待同步模型额度');
    return;
  }
  for (const group of data.groups) {
    const section = document.createElement('section');
    const heading = document.createElement('strong');
    heading.textContent = group.name;
    section.append(heading);
    for (const limit of group.limits) {
      const cell = document.createElement('div');
      const weekly = limit.window === 'weekly';
      cell.innerHTML = ringItem('antigravity', {
        percent: limit.percent, label: weekly ? '每周' : '5 小时', color: weekly ? 'agy-weekly' : 'agy-short',
      }, settings?.lowCreditThreshold ?? 10);
      const ring = cell.querySelector('.ring-item');
      ring.querySelector('svg').setAttribute('aria-label', group.name + ' ' + limit.label + '，' + ring.title);
      const time = document.createElement('span');
      time.textContent = limit.resetAt ? agyTime.format(new Date(limit.resetAt)) + ' 重置'
        : limit.percent === 100 ? '已满' : '时间未提供';
      if (limit.resetAt) time.title = '北京时间 ' + time.textContent;
      cell.append(time);
      section.append(cell);
    }
    panel.append(section);
  }
}

function renderProvider(state) {
  const { id, status, data, message } = state;
  if (!PROVIDER_IDS.includes(id)) return;
  providerState[id] = { status, data, message };
  const card = document.getElementById(`card-${id}`);
  const alert = quotaAlert(id, data, settings?.lowCreditThreshold ?? 10);
  const badge = document.getElementById(`quota-${id}`);
  badge.textContent = alert?.label ?? '';
  badge.hidden = !alert;
  card.dataset.quota = alert?.level ?? '';
  card.classList.remove('auth-required', 'error');
  card.classList.toggle('skeleton', (status === 'loading' || status === 'refreshing') && !data);
  card.title = message || '';
  const statusElement = document.getElementById(`status-${id}`);
  const dot = document.getElementById(`dot-${id}`);
  const action = document.getElementById(`action-${id}`);
  const loading = status === 'loading' || status === 'refreshing';
  action.disabled = loading;
  document.getElementById(`view-${id}`).hidden = status !== 'error' || !data;
  dot.className = '';

  const model = data ? viewModel(id, data) : null;
  if (model) {
    document.getElementById(`primary-${id}`).textContent = model.primary;
    document.getElementById(`unit-${id}`).textContent = model.unit;
    document.getElementById(`label-${id}`).textContent = model.label;
  }
  if (!data && id === 'netlify') {
    document.getElementById('primary-netlify').textContent = '--';
    document.getElementById('detail1-netlify').textContent = '尚未读取';
    document.getElementById('detail2-netlify').textContent = settings?.netlifyTeam || '';
  }
  document.getElementById(`updated-${id}`).textContent = data ? updatedTime(data) : '--';
  if (id === 'deepseek') renderDeepseekAmounts(card, data);
  renderDetails(card, model, state);
  updateRings(id, data);
  if (id === 'codex') updateCodexResets(data);
  if (id === 'doubao') updateDoubaoQuotas(data);
  if (id === 'antigravity') renderAntigravity(state);

  const refresh = document.getElementById('sync-' + id);
  refresh.disabled = loading;
  refresh.classList.toggle('refreshing', loading);
  refresh.hidden = status === 'error' || status === 'auth-required';
  const staleDates = Object.values(data?.stale || {}).filter(Boolean).sort();
  const oldTime = staleDates.length ? updatedTime({ updatedAt: staleDates[0] }) : '';
  if (id === 'doubao') document.getElementById('label-doubao').title = data?.plan || '';
  if (oldTime) card.title = (message || data.missing.join('、') + '未更新') + '，沿用旧值（' + oldTime + '）';
  if (status === 'partial') {
    statusElement.textContent = oldTime ? '部分更新 · 含旧值' : '部分更新';
    dot.classList.add('warning');
    action.textContent = id === 'netlify' ? '查看账单 ↗' : '查看用量 ↗';
  } else if (status === 'cached') {
    statusElement.textContent = '上次读数';
    action.textContent = id === 'netlify' ? '查看账单 ↗' : '查看用量 ↗';
  } else if (status === 'ready') {
    const sources = { 'local-app': '本机 App 已同步', 'codex-cli': 'Codex 接口已同步', 'deepseek-api': 'API 余额已同步' };
    statusElement.textContent = sources[data?.source] || '同步正常';
    dot.classList.add('ready');
    action.textContent = id === 'netlify' ? '查看账单 ↗' : '查看用量 ↗';
  } else if (status === 'loading' || status === 'refreshing') {
    statusElement.textContent = status === 'loading' ? '正在连接' : '正在刷新';
    action.textContent = '同步中…';
  } else if (status === 'auth-required') {
    statusElement.textContent = data ? '待登录 · 上次读数' : '需要登录';
    dot.classList.add('warning');
    card.classList.add('auth-required');
    action.textContent = '点击登录';
  } else if (status === 'error') {
    statusElement.textContent = data ? '显示上次数据' : '同步失败';
    dot.classList.add('error');
    card.classList.add('error');
    action.textContent = '重试';
  } else {
    statusElement.textContent = '等待同步';
    action.textContent = id === 'netlify' ? '查看账单 ↗' : '查看用量 ↗';
  }
  if (id === 'antigravity') {
    if (!loading && !['auth-required', 'error'].includes(status)) action.textContent = '打开应用 ↗';
    if (status === 'auth-required') {
      action.textContent = '打开登录 ↗';
      refresh.hidden = false;
    }
  }
  renderGlobalStatus();
}

function renderSettings(nextSettings) {
  settings = nextSettings;
  elements.refreshMinutes.value = String(nextSettings.refreshMinutes);
  elements.showTray.checked = nextSettings.showTray !== false;
  elements.alwaysOnTop.checked = Boolean(nextSettings.alwaysOnTop);
  elements.openAtLogin.checked = Boolean(nextSettings.openAtLogin);
  elements.lowCreditThreshold.value = String(nextSettings.lowCreditThreshold);
  elements.netlifyTeamInput.value = nextSettings.netlifyTeam || '';
  PROVIDER_IDS.forEach((id) => renderProvider({ ...providerState[id], id }));
}

async function saveSettings() {
  renderSettings(await window.netlifyWidget.updateSettings({
    refreshMinutes: Number(elements.refreshMinutes.value),
    showTray: elements.showTray.checked,
    alwaysOnTop: elements.alwaysOnTop.checked,
    openAtLogin: elements.openAtLogin.checked,
    lowCreditThreshold: Number(elements.lowCreditThreshold.value),
    netlifyTeam: elements.netlifyTeamInput.value.trim(),
  }));
}

for (const control of [elements.refreshMinutes, elements.showTray, elements.alwaysOnTop, elements.openAtLogin, elements.lowCreditThreshold, elements.netlifyTeamInput]) {
  control.addEventListener('change', saveSettings);
}

const displayNames = { netlify: 'Netlify', codex: 'Codex', doubao: '豆包', deepseek: 'DeepSeek', antigravity: 'Antigravity' };
for (const id of PROVIDER_IDS) {
  const refresh = elements.refreshButton.cloneNode(true);
  refresh.id = 'sync-' + id;
  refresh.title = '刷新' + displayNames[id];
  refresh.setAttribute('aria-label', refresh.title);
  refresh.addEventListener('click', () => window.netlifyWidget.refreshProvider(id));
  document.querySelector('#card-' + id + ' .card-actions').prepend(refresh);
  const triggerProviderAction = () => {
    const state = providerState[id];
    if (state.status === 'auth-required') window.netlifyWidget.login(id);
    else if (state.status === 'error') window.netlifyWidget.refreshProvider(id);
    else if (state.status !== 'loading' && state.status !== 'refreshing') window.netlifyWidget.openProvider(id);
  };
  document.getElementById(`action-${id}`).addEventListener('click', triggerProviderAction);
  document.getElementById(`view-${id}`).addEventListener('click', () => window.netlifyWidget.openProvider(id));
  // Make the whole card respond as well, so clicking the "需要登录" text or
  // anywhere on the card also opens the login window.
  document.getElementById(`card-${id}`).addEventListener('click', (event) => {
    if (event.target.closest('button, .ring-item')) return;
    triggerProviderAction();
  });
}

document.getElementById('rateButton').addEventListener('click', () => document.getElementById('ratePanel').showModal());

const isNonMac = Boolean(window.netlifyWidget.platform && window.netlifyWidget.platform !== 'darwin');
const defaultLocalSyncLabel = isNonMac ? '本机 CLI 同步' : '从本机 App 同步';

elements.localSyncButton.addEventListener('click', async () => {
  const label = elements.localSyncButton.querySelector('span');
  elements.localSyncButton.disabled = true;
  label.textContent = '本机同步中…';
  try {
    await window.netlifyWidget.localSync();
  } finally {
    label.textContent = defaultLocalSyncLabel;
    elements.localSyncButton.disabled = false;
  }
});
elements.refreshButton.addEventListener('click', () => window.netlifyWidget.refresh());
const windowControls = document.getElementById('windowControls');
const dashboardActions = windowControls.parentElement;
const settingsActions = elements.settingsPanel.querySelector('.settings-header .actions');
const settingsButton = document.getElementById('settingsButton');
const closeSettingsButton = document.getElementById('closeSettingsButton');

function showSettings(open) {
  elements.settingsPanel.classList.toggle('hidden', !open);
  (open ? settingsActions : dashboardActions).append(windowControls);
  (open ? closeSettingsButton : settingsButton).focus();
}

document.getElementById('refreshAllButton').addEventListener('click', () => {
  showSettings(false);
  window.netlifyWidget.refresh();
});
settingsButton.addEventListener('click', () => showSettings(true));
closeSettingsButton.addEventListener('click', () => showSettings(false));
document.getElementById('hideButton').addEventListener('click', () => window.netlifyWidget.hide());
document.getElementById('quitButton').addEventListener('click', () => window.netlifyWidget.quit());

window.netlifyWidget.onProviderState(renderProvider);
// Align the next update with the new minute, including midnight in Beijing.
function tickClock() {
  refreshTimeLabels();
  setTimeout(tickClock, 60000 - Date.now() % 60000);
}
tickClock();
window.addEventListener('focus', refreshTimeLabels);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refreshTimeLabels();
});
window.netlifyWidget.onSettings(renderSettings);
window.netlifyWidget.getSettings().then(renderSettings);

const maximizeButton = document.getElementById('maximizeButton');
function renderMaximized(maximized) {
  maximizeButton.dataset.maximized = String(maximized);
  const label = maximized ? '还原窗口' : '最大化窗口';
  maximizeButton.title = label;
  maximizeButton.setAttribute('aria-label', label);
}

document.getElementById('minimizeButton').addEventListener('click', () => window.netlifyWidget.minimizeWindow());
maximizeButton.addEventListener('click', async () => {
  renderMaximized(await window.netlifyWidget.toggleMaximize());
});
window.netlifyWidget.onMaximizedChanged(renderMaximized);
window.netlifyWidget.isMaximized().then((maximized) => {
  if (maximizeButton.dataset.maximized === undefined) renderMaximized(maximized);
});

if (isNonMac) {
  const isWin = window.netlifyWidget.platform === 'win32';
  document.getElementById('showTrayTitle').textContent = '系统托盘精简模式';
  document.getElementById('showTrayDesc').textContent = '点击系统托盘图标查看五个平台的额度，可隐藏主窗口';
  document.getElementById('openAtLoginDesc').textContent = isWin ? '登录 Windows 后自动运行' : '登录系统后自动运行';
  elements.localSyncButton.title = '手动读取本机 Codex CLI 或 Antigravity CLI 额度';
  elements.localSyncButton.querySelector('span').textContent = defaultLocalSyncLabel;
  const closeWindowButton = document.getElementById('closeWindowButton');
  closeWindowButton.hidden = false;
  closeWindowButton.addEventListener('click', () => {
    if (settings?.showTray !== false) window.netlifyWidget.hide();
    else window.netlifyWidget.quit();
  });
}
