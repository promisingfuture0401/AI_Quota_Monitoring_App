'use strict';

const { Tray, Menu, nativeImage, app } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { displayQuotaValue, quotaPercent } = require('./renderer/quota-format');

function createMonitorTray(states, show, refresh, getWindow) {
  const icoPath = path.join(__dirname, 'assets/icon.ico');
  const trayIcon = os.platform() === 'win32' && fs.existsSync(icoPath)
    ? nativeImage.createFromPath(icoPath)
    : nativeImage.createFromPath(path.join(__dirname, 'renderer/icons/quota-monitor.png')).resize({ width: 18, height: 18 });
  const tray = new Tray(trayIcon);
  tray.setToolTip('AI 额度监控');
  const pct = quotaPercent;
  const item = (id, label) => {
    const state = states[id];
    const suffix = { idle: '待同步', refreshing: '刷新中', loading: '连接中', partial: '部分更新', error: '同步失败', cached: '上次读数', 'auth-required': '待登录' };
    return { label: label + (suffix[state.status] ? '  ·  ' + suffix[state.status] : ''), click: show };
  };
  function openMenu() {
    const { netlify, codex, doubao, deepseek, antigravity } = states;
    const balance = deepseek.data?.totalBalance;
    const money = deepseek.data?.currency === 'USD' ? '$' : '¥';
    const visible = getWindow()?.isVisible() && !getWindow().isMinimized();
    const d = doubao.data;
    const doubaoLabel = !d ? '豆包    —' : d.quotaMode === 'plan'
      ? '豆包    可用 ' + (d.available?.toLocaleString('zh-CN') ?? '—') + '    套餐 ' + pct('doubao', d.planRemainingPercent)
        + (d.hasGift ? '    赠送 ' + pct('doubao', d.giftRemainingPercent) : '')
      : '豆包    近 7 天 ' + pct('doubao', d.remainingPercent) + '    赠送 ' + pct('doubao', d.giftRemainingPercent);
    const menu = Menu.buildFromTemplate([
      { label: '剩余额度', enabled: false },
      item('netlify', 'Netlify    ' + (displayQuotaValue('netlify', netlify.data?.available) ?? '—') + ' credits'),
      item('codex', 'Codex    5 小时 ' + pct('codex', codex.data?.fiveHourRemaining) + '    每周 ' + pct('codex', codex.data?.weeklyRemaining)),
      item('doubao', doubaoLabel),
      item('deepseek', 'DeepSeek    ' + (Number.isFinite(balance) ? money + balance.toFixed(2) : '—')),
      item('antigravity', 'Antigravity' + (antigravity.data?.groups?.length ? '    剩余额度' : '    —')),
      ...(antigravity.data?.groups || []).map(group => ({
        label: '    ' + group.name + '    ' + group.limits.map(limit =>
          limit.label + ' ' + pct('antigravity', limit.percent)).join('    '),
        click: show,
      })),
      { type: 'separator' },
      { label: visible ? '隐藏主窗口' : '显示主窗口', click: visible ? () => getWindow()?.hide() : show },
      { label: '刷新全部', click: refresh },
      { type: 'separator' },
      { label: '退出 AI 额度监控', click: () => app.quit() },
    ]);
    tray.popUpContextMenu(menu);
  }
  tray.on('click', openMenu);
  tray.on('right-click', openMenu);
  tray.on('double-click', show);
  return tray;
}

module.exports = { createMonitorTray };
