'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { resolveAntigravityCommand } = require('../antigravity-limits');
const { resolveCodexCommand } = require('../codex-limits');

test('resolveAntigravityCommand handles Windows .cmd wrappers with spaces and .exe binaries', () => {
  const userData = 'C:\\Users\\Alice\\AppData\\Roaming\\AI 额度监控';
  const cmdTarget = 'C:\\Users\\Alice\\AppData\\Local\\Programs\\Antigravity\\bin\\agy.cmd';
  const resolvedCmd = resolveAntigravityCommand(userData, {
    platform: 'win32',
    home: 'C:\\Users\\Alice',
    env: {
      LOCALAPPDATA: 'C:\\Users\\Alice\\AppData\\Local',
      ComSpec: 'C:\\Windows\\System32\\cmd.exe',
      PATH: 'C:\\Windows\\System32',
    },
    exists: candidate => candidate === cmdTarget,
  });
  assert.equal(resolvedCmd.file, 'C:\\Windows\\System32\\cmd.exe');
  assert.deepEqual(resolvedCmd.args, ['/d', '/s', '/c', `"${cmdTarget}" usage --json`]);
  assert.equal(resolvedCmd.options.windowsVerbatimArguments, true);
  assert.equal(resolvedCmd.options.windowsHide, true);

  const exeTarget = 'D:\\Tools\\Antigravity\\agy.exe';
  const resolvedExe = resolveAntigravityCommand(userData, {
    platform: 'win32',
    home: 'C:\\Users\\Alice',
    env: { PATH: 'C:\\Windows\\System32;D:\\Tools\\Antigravity' },
    exists: candidate => candidate === exeTarget,
  });
  assert.equal(resolvedExe.file, exeTarget);
  assert.deepEqual(resolvedExe.args, ['usage', '--json']);
  assert.equal(resolvedExe.options.windowsHide, true);
});

test('resolveAntigravityCommand preserves macOS binary lookup order', () => {
  const resolved = resolveAntigravityCommand('/Users/demo/Library/Application Support/AI 额度监控', {
    platform: 'darwin',
    home: '/Users/demo',
    env: { PATH: '/usr/bin:/bin' },
    exists: candidate => candidate === '/Users/demo/.local/bin/agy',
  });
  assert.equal(resolved.file, '/Users/demo/.local/bin/agy');
  assert.deepEqual(resolved.args, ['usage', '--json']);
});

test('resolveCodexCommand handles Windows npm .cmd shim, native .exe, and fallback', () => {
  const npmCmd = 'C:\\Users\\Alice\\AppData\\Roaming\\npm\\codex.cmd';
  const resolvedCmd = resolveCodexCommand({
    platform: 'win32',
    home: 'C:\\Users\\Alice',
    env: {
      APPDATA: 'C:\\Users\\Alice\\AppData\\Roaming',
      ComSpec: 'C:\\Windows\\System32\\cmd.exe',
      PATH: '',
    },
    exists: candidate => candidate === npmCmd,
  });
  assert.equal(resolvedCmd.file, 'C:\\Windows\\System32\\cmd.exe');
  assert.deepEqual(resolvedCmd.args, ['/d', '/s', '/c', `"${npmCmd}" app-server --listen stdio://`]);
  assert.equal(resolvedCmd.options.windowsVerbatimArguments, true);

  const fallbackWin = resolveCodexCommand({
    platform: 'win32',
    home: 'C:\\Users\\Alice',
    env: { PATH: '' },
    exists: () => false,
  });
  assert.equal(fallbackWin.file, 'codex.exe');

  const fallbackMac = resolveCodexCommand({
    platform: 'darwin',
    home: '/Users/demo',
    env: { PATH: '' },
    exists: () => false,
  });
  assert.equal(fallbackMac.file, 'codex');
});

test('Windows icon.ico exists and includes valid multi-resolution ICO directory entries up to 256px', () => {
  const icoPath = path.join(__dirname, '..', 'assets', 'icon.ico');
  const buf = fs.readFileSync(icoPath);
  assert.equal(buf.readUInt16LE(0), 0);
  assert.equal(buf.readUInt16LE(2), 1);
  const count = buf.readUInt16LE(4);
  assert.ok(count >= 6, `expected at least 6 icon sizes, got ${count}`);
  const widths = [];
  for (let i = 0; i < count; i++) {
    const w = buf.readUInt8(6 + i * 16);
    widths.push(w === 0 ? 256 : w);
  }
  assert.ok(widths.includes(16));
  assert.ok(widths.includes(32));
  assert.ok(widths.includes(256));
});
