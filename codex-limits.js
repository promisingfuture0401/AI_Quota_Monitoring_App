'use strict';

const { spawn } = require('node:child_process');
const { existsSync } = require('node:fs');
const { homedir, tmpdir } = require('node:os');
const path = require('node:path');

function resolveCodexCommand({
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
    if (env.LOCALAPPDATA) {
      candidates.push(
        p.join(env.LOCALAPPDATA, 'Programs', 'codex', 'codex.exe'),
        p.join(env.LOCALAPPDATA, 'Programs', 'ChatGPT', 'resources', 'codex-cli', 'bin', 'codex.exe'),
      );
    }
    if (env.APPDATA) {
      candidates.push(p.join(env.APPDATA, 'npm', 'codex.cmd'), p.join(env.APPDATA, 'npm', 'codex.exe'));
    }
    if (home) {
      candidates.push(p.join(home, '.local', 'bin', 'codex.exe'), p.join(home, '.local', 'bin', 'codex.cmd'));
    }
    for (const dir of pathEntries) {
      for (const name of ['codex.exe', 'codex.cmd', 'codex.bat']) candidates.push(p.join(dir, name));
    }
  } else {
    candidates.push(
      '/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex',
      '/Applications/Codex.app/Contents/Resources/codex',
      '/opt/homebrew/bin/codex',
      '/usr/local/bin/codex',
    );
    if (home) candidates.push(p.join(home, '.local/bin/codex'));
    for (const dir of pathEntries) candidates.push(p.join(dir, 'codex'));
  }

  const binary = candidates.find(exists);
  if (isWin && binary && /\.(?:cmd|bat)$/i.test(binary)) {
    return {
      file: env.ComSpec || 'cmd.exe',
      args: ['/d', '/s', '/c', `"${binary}" app-server --listen stdio://`],
      options: { windowsVerbatimArguments: true, windowsHide: true },
    };
  }
  return {
    file: binary || (isWin ? 'codex.exe' : 'codex'),
    args: ['app-server', '--listen', 'stdio://'],
    options: { windowsHide: true },
  };
}

function formatReset(seconds) {
  if (!Number.isSafeInteger(seconds) || seconds <= 0) return null;
  const date = new Date(seconds * 1000);
  if (!Number.isFinite(date.getTime())) return null;
  const clock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date);
  return date.getFullYear() + '年' + (date.getMonth() + 1) + '月' + date.getDate() + '日 ' + clock;
}

function parseCodexLimits(result) {
  const quota = result?.rateLimitsByLimitId?.codex ?? result?.rateLimits;
  const windows = [quota?.primary, quota?.secondary].filter(w => Number.isFinite(w?.usedPercent) && w.usedPercent >= 0 && w.usedPercent <= 100);
  const short = windows.find(w => w.windowDurationMins === 300);
  const week = windows.find(w => w.windowDurationMins === 10080);
  if (!short && !week) throw new Error('Codex 未返回可识别的额度窗口。');
  const creditText = quota.credits?.balance;
  const balance = typeof creditText === 'string' && creditText.trim() !== '' ? Number(creditText) : null;
  const weeklyResetAt = formatReset(week?.resetsAt);
  const fiveHourResetAt = formatReset(short?.resetsAt);
  return {
    source: 'codex-cli',
    fiveHourRemaining: short ? 100 - short.usedPercent : null,
    weeklyRemaining: week ? 100 - week.usedPercent : null,
    fiveHourResetAt, weeklyResetAt,
    resetTimesMs: [short, week].filter(w => formatReset(w?.resetsAt)).map(w => w.resetsAt * 1000),
    resetAt: weeklyResetAt || fiveHourResetAt,
    credits: Number.isFinite(balance) ? balance : null,
    exhausted: short?.usedPercent === 100 || week?.usedPercent === 100,
  };
}

// Only surface a known category. Raw RPC errors may include account details.
function rpcError(error) {
  const message = String(error?.message ?? '');
  if (/\b(?:401|403)\b|unauthori[sz]ed|not authenticated|sign[ -]?in required/i.test(message)) {
    return new Error('本机 Codex 登录状态需要更新。');
  }
  if (/\b429\b|too many requests/i.test(message)) {
    return new Error('Codex 请求过于频繁，请稍后再试。');
  }
  const unavailable = new Error('Codex 额度接口当前不可用。');
  // Invalid params, protocol mismatch and unrecognized methods are permanent.
  unavailable.retryable = ![-32600, -32601, -32602].includes(error?.code);
  return unavailable;
}

function readOnce(timeoutMs, runtimeOptions) {
  const resolved = resolveCodexCommand(runtimeOptions);
  return new Promise((resolve, reject) => {
    const child = spawn(resolved.file, resolved.args, {
      ...resolved.options,
      cwd: tmpdir(),
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    let finished = false;
    let initialized = false;
    let buffer = '';
    const timeout = setTimeout(() => finish(new Error('Codex 额度接口响应超时。')), timeoutMs);

    function finish(error, result) {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      child.stdin.end();
      if (child.pid && child.exitCode === null && child.signalCode === null) {
        child.kill('SIGTERM');
        const force = setTimeout(() => child.kill('SIGKILL'), 1000);
        force.unref();
        child.once('close', () => clearTimeout(force));
      }
      if (error) reject(error);
      else resolve(result);
    }

    const send = message => child.stdin.write(JSON.stringify(message) + '\n');
    child.once('error', () => finish(new Error('本机 Codex 接口不可用。')));
    child.stdin.on('error', () => finish(new Error('本机 Codex 连接已关闭。')));
    child.once('close', () => {
      const error = new Error('本机 Codex 没有返回额度。');
      error.retryable = initialized;
      finish(error);
    });
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      if (finished) return;
      buffer += chunk;
      if (buffer.length > 1024 * 1024) return finish(new Error('Codex 返回的数据超过读取上限。'));
      let end;
      while (!finished && (end = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 1);
        if (!line.trim()) continue;
        try {
          const reply = JSON.parse(line);
          if (reply.id !== 1 && reply.id !== 2) continue;
          if (reply.error) return finish(rpcError(reply.error));
          if (reply.id === 1 && !initialized) {
            initialized = true;
            send({ method: 'initialized' });
            send({ id: 2, method: 'account/rateLimits/read', params: {} });
          } else if (reply.id === 2 && initialized) {
            finish(null, parseCodexLimits(reply.result));
          }
        } catch {
          finish(new Error('无法读取 Codex 额度响应。'));
        }
      }
    });
    child.once('spawn', () => send({ id: 1, method: 'initialize', params: {
      clientInfo: { name: 'quota_monitor', title: 'AI 额度监控', version: '2.7.0' },
    } }));
  });
}

async function readCodexLimits(runtimeOptions) {
  const deadline = Date.now() + 15000;
  try {
    return await readOnce(15000, runtimeOptions);
  } catch (error) {
    if (!error.retryable || deadline - Date.now() < 2000) throw error;
    await new Promise(resolve => setTimeout(resolve, 700));
    return readOnce(Math.max(1, deadline - Date.now()), runtimeOptions);
  }
}

module.exports = { parseCodexLimits, resolveCodexCommand, readCodexLimits };
