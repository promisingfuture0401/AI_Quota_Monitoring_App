'use strict';

const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { existsSync } = require('node:fs');
const { homedir } = require('node:os');
const path = require('node:path');

const run = promisify(execFile);
const noLimits = () => new Error('未读到 Antigravity 模型额度，请检查账户或稍后重试。');
const loginNeeded = () => Object.assign(new Error('请在 Antigravity 中登录 Google 账户，再刷新额度。'), { code: 'AUTH_REQUIRED' });
const isLoginError = text => /unauthenticated|not (?:logged|signed) in|please (?:log|sign) in|agy login|login required|authentication required/i.test(text);

function parseAntigravityUsage(payload) {
  const command = payload?.command;
  const sourceGroups = command?.data?.groups;
  if (payload?.status !== 'SUCCESS' || command?.name !== 'usage' || !Array.isArray(sourceGroups)) {
    if (isLoginError(payload?.response)) throw loginNeeded();
    throw noLimits();
  }
  const groups = [];
  const seen = new Set();
  for (const source of sourceGroups) {
    if (!Array.isArray(source?.buckets)) continue;
    const limits = [];
    for (const window of ['5h', 'weekly']) {
      const bucket = source.buckets.find(item => item?.window === window);
      if (!bucket) continue;
      const key = bucket.id;
      if (typeof key !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(key) || seen.has(key)) continue;
      seen.add(key);
      const fraction = bucket.remaining_fraction;
      const percent = Number.isFinite(fraction) && fraction >= 0 && fraction <= 1 ? fraction * 100 : null;
      const time = typeof bucket.reset_time === 'string' ? Date.parse(bucket.reset_time) : NaN;
      const resetAt = Number.isFinite(time) && time > 0 ? new Date(time).toISOString() : null;
      limits.push({ key, window, label: window === '5h' ? '5 小时' : '每周', percent, resetAt });
    }
    if (!limits.length) continue;
    const name = String(source.name || '模型组').replace(/\s+models?$/i, '').replace(/\s+and\s+/gi, ' / ').slice(0, 48);
    groups.push({ name, limits });
  }
  if (!groups.some(g => g.limits.some(l => l.percent !== null))) throw noLimits();
  return { source: 'antigravity-cli', groups };
}

async function readAntigravityLimits(userData) {
  const binary = [path.join(userData, 'bin', 'agy'), path.join(homedir(), '.local/bin/agy'),
    '/opt/homebrew/bin/agy', '/usr/local/bin/agy'].find(existsSync);
  if (!binary) throw new Error('请安装支持 agy usage 的 Antigravity CLI。');
  let payload;
  try {
    const { stdout } = await run(binary, ['usage', '--json'], {
      cwd: path.dirname(binary), timeout: 25000, maxBuffer: 1024 * 1024,
    });
    payload = JSON.parse(stdout);
  } catch (error) {
    if (isLoginError([error.stdout, error.stderr].join(' '))) throw loginNeeded();
    throw new Error(error.killed ? 'Antigravity 查询超时。' : 'Antigravity 额度查询失败，请检查登录和网络。');
  }
  return parseAntigravityUsage(payload);
}

module.exports = { parseAntigravityUsage, readAntigravityLimits };
