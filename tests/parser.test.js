'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  combineCreditData,
  isLoginText,
  parseGeneralPage,
  parseUsagePage,
} = require('../netlify-parser');

const generalText = `Usage & billing for
promisingfuture0401’s team
Free
Current billing period runs from
Nov 4
to
Dec 3
.
Credits available
28
Concurrent builds
0
out of
1`;

const usageText = `Credits
Daily credit usage breakdown across all metrics
Nov 4
to
Dec 3
(current)
272 credits
Credit usage`;

test('parses credits, plan and billing period from the general page', () => {
  assert.deepEqual(parseGeneralPage(generalText), {
    available: 28,
    plan: 'Free',
    period: { start: 'Nov 4', end: 'Dec 3', label: 'Nov 4 – Dec 3' },
  });
});

test('parses current-period credit consumption from the usage page', () => {
  assert.deepEqual(parseUsagePage(usageText), { used: 272 });
});

test('retains explicit years in a billing period that crosses New Year', () => {
  const text = generalText.replace('Nov 4\nto\nDec 3', 'December 4, 2026 to January 3, 2027');
  assert.deepEqual(parseGeneralPage(text).period, {
    start: 'December 4, 2026',
    end: 'January 3, 2027',
    label: 'December 4, 2026 – January 3, 2027',
  });
});

test('combines available, used, total and percentage', () => {
  const result = combineCreditData(generalText, usageText);
  assert.equal(result.available, 28);
  assert.equal(result.used, 272);
  assert.equal(result.total, 300);
  assert.ok(Math.abs(result.remainingPercent - 9.3333333333) < 0.0001);
});

test('uses the fixed Free-plan allotment when the usage chart is stale', () => {
  const result = combineCreditData(
    generalText.replace('Credits available\n28', 'Credits available\n13'),
    usageText,
  );
  assert.equal(result.available, 13);
  assert.equal(result.used, 287);
  assert.equal(result.reportedUsed, 272);
  assert.equal(result.total, 300);
  assert.ok(Math.abs(result.remainingPercent - 4.3333333333) < 0.0001);
});

test('handles thousands separators', () => {
  const result = combineCreditData(
    generalText.replace('Credits available\n28', 'Credits available\n1,028').replace('Free', 'Personal'),
    usageText.replace('272 credits', '2,972 credits'),
  );
  assert.equal(result.available, 1028);
  assert.equal(result.used, 2972);
  assert.equal(result.total, 4000);
});

test('detects Netlify login content', () => {
  assert.equal(isLoginText('Welcome back. Continue with GitHub Log in with email'), true);
  assert.equal(isLoginText(generalText), false);
});

test('throws an authentication error when login is required', () => {
  assert.throws(
    () => combineCreditData('Welcome back. Continue with GitHub', usageText),
    (error) => error.code === 'AUTH_REQUIRED',
  );
});

test('fails clearly when the available-credit field is absent', () => {
  assert.throws(
    () => combineCreditData('Unexpected page', usageText),
    (error) => error.code === 'PARSE_ERROR',
  );
});
