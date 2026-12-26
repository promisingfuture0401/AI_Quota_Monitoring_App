'use strict';

function parseNumber(value) {
  if (value === null || value === undefined) return null;
  const parsed = Number(String(value).replace(/,/g, ''));
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeText(text) {
  return String(text || '')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
}

function isLoginText(text) {
  const normalized = normalizeText(text);
  return /Welcome back\.?|Continue with GitHub|Log in with email/i.test(normalized)
    && !/Credits\s+available/i.test(normalized);
}

const billingDate = /[a-z]{3,9}\.?\s*\d{1,2}(?:(?:,\s*|\s+)\d{4})?/.source;
const billingPeriod = new RegExp(`Current billing period runs from\\s*(${billingDate})\\s*(?:to|[-–—])\\s*(${billingDate})\\b`, 'i');

function parseGeneralPage(text) {
  const normalized = normalizeText(text);
  const availableMatch = normalized.match(/Credits\s+available\s*\n?\s*([\d,.]+)/i);
  const periodMatch = normalized.match(billingPeriod);
  const planMatch = normalized.match(/\b(Free|Personal|Pro|Enterprise)\b/i);

  return {
    available: availableMatch ? parseNumber(availableMatch[1]) : null,
    plan: planMatch ? planMatch[1] : null,
    period: periodMatch
      ? {
          start: periodMatch[1],
          end: periodMatch[2],
          label: `${periodMatch[1]} – ${periodMatch[2]}`,
        }
      : null,
  };
}

function parseUsagePage(text) {
  const normalized = normalizeText(text);
  const usedMatch = normalized.match(/\(current\)\s*\n?\s*([\d,.]+)\s+credits/i);
  return {
    used: usedMatch ? parseNumber(usedMatch[1]) : null,
  };
}

function combineCreditData(generalText, usageText) {
  if (isLoginText(generalText) || isLoginText(usageText)) {
    const error = new Error('NETLIFY_AUTH_REQUIRED');
    error.code = 'AUTH_REQUIRED';
    throw error;
  }

  const general = parseGeneralPage(generalText);
  const usage = parseUsagePage(usageText);

  if (general.available === null) {
    const error = new Error('Netlify 页面中未找到 Credits available。');
    error.code = 'PARSE_ERROR';
    throw error;
  }

  // The usage chart can lag behind the available balance. On the Free plan,
  // use Netlify's fixed 300-credit monthly allotment to keep both values consistent.
  const freePlanTotal = general.plan === 'Free' && general.available <= 300 ? 300 : null;
  const total = freePlanTotal ?? (usage.used === null ? null : general.available + usage.used);
  const used = freePlanTotal === null ? usage.used : Math.max(0, freePlanTotal - general.available);
  const remainingPercent = total && total > 0 ? (general.available / total) * 100 : null;

  return {
    ...general,
    used,
    reportedUsed: usage.used,
    total,
    remainingPercent,
  };
}

module.exports = {
  combineCreditData,
  isLoginText,
  normalizeText,
  parseGeneralPage,
  parseUsagePage,
};
