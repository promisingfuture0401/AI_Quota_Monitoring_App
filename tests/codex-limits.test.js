'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { parseCodexLimits } = require('../codex-limits');

test('Codex account interface selects the Codex bucket and identifies windows by duration', () => {
  const data = parseCodexLimits({ rateLimitsByLimitId: { codex: {
    secondary: { windowDurationMins: 300, usedPercent: 100 },
    primary: { windowDurationMins: 10080, usedPercent: 2, resetsAt: 1800000000 },
    credits: { balance: '0' },
  } } });
  assert.equal(data.source, 'codex-cli');
  assert.equal(data.weeklyRemaining, 98);
  assert.equal(data.fiveHourRemaining, 0);
  assert.equal(data.credits, 0);
  assert.ok(data.weeklyResetAt);
  assert.equal(data.fiveHourResetAt, null);
});

test('missing limits stay unknown and an unsupported response triggers fallback', () => {
  const data = parseCodexLimits({ rateLimits: { primary: { windowDurationMins: 300, usedPercent: 42 } } });
  assert.equal(data.weeklyRemaining, null);
  assert.equal(data.credits, null);
  assert.throws(() => parseCodexLimits({ rateLimits: { primary: { windowDurationMins: 60, usedPercent: 14 } } }));
});
