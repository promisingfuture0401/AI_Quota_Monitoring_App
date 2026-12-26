'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

function createMainFixture() {
  const file = path.join(__dirname, '..', 'main.js');
  const localRequire = createRequire(file);
  const timers = new Set();
  const context = vm.createContext({
    require: (name) => {
      if (name === 'electron') return { app: { getPath() { throw Error('test profile'); }, requestSingleInstanceLock: () => false, quit() {} } };
      return localRequire(name);
    },
    process: { env: {}, argv: [] }, console: { error() {}, warn() {} },
    setTimeout(fn, delay) {
      const timer = { fn, delay };
      timers.add(timer);
      return timer;
    },
    clearTimeout(timer) { timers.delete(timer); },
  });
  const run = (code) => vm.runInContext(code, context);
  run(fs.readFileSync(file, 'utf8'));
  run('saveProviderCache = () => {}; maybeNotifyLowCredits = () => {};');
  return { run, timers };
}

test('independent refreshes start in parallel and duplicate requests coalesce', async () => {
  const { run } = createMainFixture();
  const complete = run(`let resolveFirst; let seen = [];
    runProviderRefresh = async (id) => {
      seen.push(id);
      if (seen.length === 1) await new Promise(resolve => { resolveFirst = resolve; });
    };
    refreshSingle('codex');`);
  run("refreshSingle('doubao');refreshSingle('codex');refreshSingle('doubao');");
  assert.equal(run("seen.join(',')"),'codex,doubao');
  run('resolveFirst();');
  await complete;
  assert.equal(run("seen.join(',')"),'codex,doubao');
});

test('local reading pauses pending web requests and drains them after release', async () => {
  const { run } = createMainFixture();
  await run("let seen = []; runProviderRefresh = async id => seen.push(id); localSyncInFlight = true; refreshSingle('deepseek');");
  assert.equal(run('seen.length'), 0);
  await run('localSyncInFlight = false; drainRefreshQueue();');
  assert.equal(run("seen.join(',')"), 'deepseek');
});

test('failed reads retain the timestamp and retry once; login failures do not schedule a retry', async () => {
  const { run, timers } = createMainFixture();
  run(`providerState.deepseek.data = { totalBalance: 1, updatedAt: 'previous-reading' };
    readDeepSeekWithFallback = async () => { throw Error('unavailable'); };`);
  await run("refreshSingle('deepseek')");
  const retry = [...timers].find(timer => timer.delay === 12000);
  assert.ok(retry);
  assert.equal(run('providerState.deepseek.data.updatedAt'), 'previous-reading');
  timers.delete(retry);
  retry.fn();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal([...timers].filter(timer => timer.delay === 12000).length, 0);
  run("readDeepSeekWithFallback = async () => { throw authError('deepseek'); };");
  await run("refreshSingle('deepseek')");
  assert.equal(run('providerState.deepseek.status'), 'auth-required');
  assert.equal([...timers].filter(timer => timer.delay === 12000).length, 0);
});

test('two web slots stay full as providers finish, independent of Codex and Antigravity', async () => {
  const { run } = createMainFixture();
  const all = run(`let release = {}; let seen = [];
    runProviderRefresh = id => new Promise(done => { seen.push(id); release[id] = done; });
    refreshAll();`);
  assert.equal(run("seen.join(',')"), 'netlify,codex,doubao,antigravity');
  run('release.doubao()');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(run("seen.join(',')"), 'netlify,codex,doubao,antigravity,deepseek');
  run('release.codex(); release.antigravity(); release.netlify(); release.deepseek()');
  await all;
  assert.equal(run('activeRefreshes.size + pendingRefreshes.size'), 0);
});

for (const minutes of [0, 5]) {
  test('a team switch invalidates pending results in ' + (minutes ? 'automatic' : 'manual') + ' mode', async () => {
    const { run } = createMainFixture();
    const old = run(`let finish; let calls = 0;
      settings.refreshMinutes = ${minutes};
      applySettings = () => {};
      lowCreditHistory.netlify = { threshold: 10 };
      providerState.netlify.data = { available: 10 };
      readNetlify = async () => ++calls === 1 ? new Promise(resolve => { finish = resolve; })
        : { available: 50, total: 100, period: { label: 'new' } };
      refreshSingle('netlify');`);
    run("updateSettings({ netlifyTeam: 'another-team' })");
    assert.equal(run("providerState.netlify.data"), null);
    assert.equal(run("lowCreditHistory.netlify"), undefined);
    run("finish({ available: 10 })");
    await old;
    assert.equal(run("providerState.netlify.data?.available"), minutes ? 50 : undefined);
    assert.equal(run("calls"), minutes ? 2 : 1);
  });
}

test('only future confirmed window resets trigger one targeted automatic refresh', async () => {
  const { run, timers } = createMainFixture();
  run(`let seen = []; runProviderRefresh = async id => seen.push(id);
    const t = Date.parse('2026-12-01T00:00:00Z');
    const usage = {groups:[{limits:[{resetAt:null},{resetAt:'2026-12-01T00:01:00Z'}]}]};
    scheduleWindowRefresh('antigravity',usage,t);
    scheduleWindowRefresh('antigravity',usage,t);
    scheduleWindowRefresh('codex',{resetTimesMs:[t-1,t+600000]},t);`);
  assert.equal(timers.size,1);
  const trigger = [...timers][0];
  assert.equal(trigger.delay,65000);
  timers.delete(trigger);
  trigger.fn();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(run("seen.join(',')"),'antigravity');
  run(`scheduleWindowRefresh('codex',{resetTimesMs:[t+30000]},t)`);
  assert.equal([...timers][0].delay,35000);
  run(`settings.refreshMinutes = 0; scheduleWindowRefresh('codex',{resetTimesMs:[t+30000]},t)`);
  assert.equal(timers.size,0);
});

test('normal window size survives settings updates within the minimum dimensions', () => {
  const { run } = createMainFixture();
  assert.equal(run("sanitizeSettings({windowSize:{width:590,height:760}}).windowSize.height"),760);
  assert.equal(run("sanitizeSettings({windowSize:{width:12,height:2}}).windowSize.width"),480);
  assert.equal(run("sanitizeSettings({windowSize:{width:'NaN'}}).windowSize"),null);
});
