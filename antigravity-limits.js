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

function resolveAntigravityCommand(userData, {
  platform = process.platform,
  env = process.env,
  home = homedir(),
  exists = existsSync,
} = {}) {
  const isWin = platform === 'win32';
  const p = isWin ? path.win32 : path.posix;
  const pathEntries = String(env.PATH || env.Path || '').split(isWin ? ';' : ':').map(dir => dir.trim()).filter(Boolean);
  const candidates = [];

  if (isWin) {
    const names = ['agy.cmd', 'agy.exe', 'agy.bat'];
    if (userData) for (const n of names) candidates.push(p.join(userData, 'bin', n));
    for (const root of [env.LOCALAPPDATA, env.ProgramFiles, env['ProgramFiles(x86)']].filter(Boolean)) {
      for (const sub of [
        ['Programs', 'Antigravity', 'bin'],
        ['Programs', 'Antigravity', 'resources', 'app', 'bin'],
        ['Antigravity', 'bin'],
        ['Antigravity', 'resources', 'app', 'bin'],
      ]) {
        for (const n of names) candidates.push(p.join(root, ...sub, n));
      }
    }
    if (home) for (const n of names) candidates.push(p.join(home, '.local', 'bin', n));
    for (const dir of pathEntries) for (const n of names) candidates.push(p.join(dir, n));
  } else {
    if (userData) candidates.push(p.join(userData, 'bin', 'agy'));
    if (home) candidates.push(p.join(home, '.local/bin/agy'));
    candidates.push('/opt/homebrew/bin/agy', '/usr/local/bin/agy');
    for (const dir of pathEntries) candidates.push(p.join(dir, 'agy'));
  }

  const binary = candidates.find(exists);
  if (!binary) return null;
  if (isWin && /\.(?:cmd|bat)$/i.test(binary)) {
    return {
      file: env.ComSpec || 'cmd.exe',
      args: ['/d', '/s', '/c', `"${binary}" usage --json`],
      options: { cwd: p.dirname(binary), windowsVerbatimArguments: true, windowsHide: true },
    };
  }
  return {
    file: binary,
    args: ['usage', '--json'],
    options: { cwd: p.dirname(binary), windowsHide: true },
  };
}

async function readAntigravityLimits(userData, runtimeOptions) {
  const resolved = resolveAntigravityCommand(userData, runtimeOptions);
  if (!resolved) throw new Error('请安装支持 agy usage 的 Antigravity CLI。');
  let payload;
  try {
    const { stdout } = await run(resolved.file, resolved.args, {
      ...resolved.options, timeout: 25000, maxBuffer: 1024 * 1024,
    });
    payload = JSON.parse(stdout);
  } catch (error) {
    if (isLoginError([error.stdout, error.stderr].join(' '))) throw loginNeeded();
    throw new Error(error.killed ? 'Antigravity 查询超时。' : 'Antigravity 额度查询失败，请检查登录和网络。');
  }
  return parseAntigravityUsage(payload);
}

module.exports = { parseAntigravityUsage, resolveAntigravityCommand, readAntigravityLimits };
