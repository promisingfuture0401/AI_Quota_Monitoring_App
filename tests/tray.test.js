'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

test('menu reflects live readings on each open and dispatches all four commands', () => {
  let menu;
  let visible = true;
  const calls = [];
  const electron = {
    Tray: class extends EventEmitter {
      setToolTip() {}
      popUpContextMenu(items) { menu = items; }
    },
    Menu: { buildFromTemplate: template => template },
    nativeImage: { createFromPath: file => {
      assert.ok(fs.statSync(file).size > 0);
      return { resize() {} };
    } },
    app: { quit: () => calls.push('quit') },
  };
  const file = path.join(__dirname, '../tray.js');
  const context = { __dirname: path.dirname(file), module: {}, require: name => name === 'electron' ? electron : require('node:module').createRequire(file)(name) };
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), context);
  const states = { netlify: {}, codex: {}, doubao: {}, deepseek: {}, antigravity: {} };
  const tray = context.module.exports.createMonitorTray(states, () => { visible = true; calls.push('show'); },
    () => calls.push('refresh'), () => ({
      isVisible: () => visible, isMinimized: () => false, hide: () => { visible = false; calls.push('hide'); },
    }));
  const item = prefix => menu.find(row => row.label?.startsWith(prefix));
  tray.emit('click');
  item('隐藏主窗口').click();
  states.netlify = { status: 'ready', data: { available: 0 } };
  states.doubao = { status: 'partial', data: { remainingPercent: 94.5, giftRemainingPercent: 19.99 } };
  states.deepseek = { data: { totalBalance: 7.68 } };
  tray.emit('right-click');
  assert.match(item('Netlify').label, /0 credits/);
  states.antigravity.data = {groups: [{ name: 'Gemini', limits: [{label: '5 小时', percent: 86.5}, {label: '每周', percent: 100}] }]};
  states.netlify.data.available = 283.99;
  tray.emit('click');
  assert.match(item('Netlify').label, /283 credits/);
  assert.match(item('    Gemini').label, /5 小时 86%.*每周 100%/);
  assert.match(item('豆包').label, /近 7 天 94%.*赠送 19%.*部分更新/);
  states.doubao = { status: 'ready', data: { quotaMode: 'plan', available: 5960, planRemainingPercent: 64.96, hasGift: true, giftRemainingPercent: 56.5 } };
  tray.emit('click');
  assert.match(item('豆包').label, /可用 5,960.*套餐 64%.*赠送 56%/);
  assert.match(item('DeepSeek').label, /¥7.68/);
  item('显示主窗口').click();
  item('刷新全部').click();
  item('退出').click();
  assert.deepEqual(calls, ['hide', 'show', 'refresh', 'quit']);
});
