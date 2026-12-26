const statusPanel = document.getElementById('statusPanel');
const statusButton = document.getElementById('statusButton');

function statusRows() {
  const threshold = settings?.lowCreditThreshold ?? 10;
  return PROVIDER_IDS.map(id => {
    const { data, status, message } = providerState[id];
    const alerts = [];
    const add = (name, value, date, event = '重置') => {
      if (!Number.isFinite(value) || value > threshold) return;
      const description = value <= 0 ? '已用尽' : '剩余 ' + quotaPercent(id, value);
      alerts.push({ value, text: name + description + (date ? ' · ' + date + ' ' + event : '') });
    };
    if (data && !data.disconnected) {
      if (id === 'antigravity') {
        for (const group of data.groups) for (const limit of group.limits) {
          add(group.name + ' ' + limit.label, limit.percent, limit.resetAt && agyTime.format(new Date(limit.resetAt)));
        }
      } else if (id === 'deepseek') {
        if (Number.isFinite(data.totalBalance) && data.totalBalance <= 0) alerts.push({value: 0, text: '余额已用尽'});
      } else if (id === 'codex') {
        add('5 小时额度', data.fiveHourRemaining, data.fiveHourResetAt || data.fiveHourResetText);
        add('每周额度', data.weeklyRemaining, data.weeklyResetAt || data.weeklyResetText);
      } else if (id === 'doubao') {
        if (data.quotaMode === 'plan') add(data.plan || '套餐', data.planRemainingPercent, data.planExpiresAt, '到期');
        else add('近 7 天额度', data.remainingPercent, data.weeklyResetAt);
        add('赠送额度', data.giftRemainingPercent, data.giftExpiresAt, data.multipleGifts ? '最早到期' : '到期');
      } else {
        add('本账期额度', data.available === 0 ? 0 : data.remainingPercent);
      }
    }
    const busy = status === 'loading' || status === 'refreshing';
    const issue = ['error','auth-required','partial'].includes(status);
    const warning = alerts.some(a => a.value <= 0) ? 'empty' : alerts.length ? 'low' : '';
    const error = issue ? message || '未完成同步' : '';
    return {id, status, data, busy, issue, error, alerts, warning,
      order: warning === 'empty' ? 0 : issue ? 1 : warning ? 2 : 3};
  }).sort((a,b) => a.order - b.order);
}

function renderStatusPanel(rows) {
  const list = document.getElementById('statusRows');
  const focus = document.activeElement?.dataset.refresh;
  const threshold = settings?.lowCreditThreshold ?? 10;
  document.getElementById('statusSchedule').textContent = (settings?.refreshMinutes ?
    '每 ' + settings.refreshMinutes + ' 分钟同步' : '手动同步') + ' · 剩余 ≤ ' + threshold + '% 提醒';
  list.replaceChildren();
  for (const row of rows) {
    const { id, data, busy, issue, status, alerts } = row;
    const item = document.createElement('section');
    const logo = document.querySelector('#card-' + id + ' .provider-logo').cloneNode(true);
    const body = document.createElement('div');
    const heading = document.createElement('strong');
    heading.textContent = displayNames[id];
    const meta = document.createElement('span');
    meta.textContent = data ? (status === 'ready' ? '' : '上次读数 · ') + updatedTime(data) : '暂无读数';
    body.append(heading, meta);
    if (issue) {
      const problem = document.createElement('div');
      problem.className = 'problem';
      problem.textContent = row.error;
      body.append(problem);
    }
    for (const alert of alerts) {
      const line = document.createElement('div');
      line.className = alert.value <= 0 ? 'exhausted' : 'problem';
      line.textContent = alert.text;
      body.append(line);
    }
    const button = document.createElement('button');
    button.className = 'secondary-button';
    button.dataset.refresh = id;
    button.disabled = busy;
    const login = status === 'auth-required';
    button.textContent = busy ? '同步中' : login ? '登录' : issue ? '重试' : '刷新';
    button.setAttribute('aria-label', button.textContent + displayNames[id]);
    button.addEventListener('click', () => {
      if (login) {
        statusPanel.close();
        window.netlifyWidget.login(id);
      } else window.netlifyWidget.refreshProvider(id);
    });
    item.append(logo, body, button);
    list.append(item);
    if (focus === id) button.focus({ preventScroll: true });
  }
}

function renderGlobalStatus() {
  const rows = statusRows();
  const busy = rows.filter(r => r.busy).length;
  const done = rows.filter(r => r.status === 'ready').length;
  const issues = rows.filter(r => r.issue).length;
  const empty = rows.flatMap(r => r.alerts).filter(a => a.value <= 0).length;
  const low = rows.flatMap(r => r.alerts).length - empty;
  const parts = [];
  if (!settings?.refreshMinutes && settings) parts.push('手动模式');
  if (empty) parts.push(empty + ' 项已用尽');
  if (low) parts.push(low + ' 项偏低');
  if (issues) parts.push(issues + ' 个平台待处理');
  if (busy) parts.push('正在同步 ' + busy + ' 个平台');
  if (!empty && !low && !issues && !busy) parts.push(done === rows.length ? done + ' 个平台同步正常' : done + '/' + rows.length + ' 个平台已同步');
  elements.refreshButton.classList.toggle('refreshing', Boolean(busy));
  elements.refreshButton.disabled = Boolean(busy);
  elements.globalDot.className = empty ? 'empty' : low || issues ? 'warning' : done === rows.length ? 'ready' : '';
  elements.globalStatus.textContent = parts.join(' · ');
  statusButton.title = '查看同步和额度提醒';
  if (statusPanel.open) renderStatusPanel(rows);
}
statusButton.addEventListener('click', () => {
  renderStatusPanel(statusRows());
  statusPanel.showModal();
});
