'use strict';

// Keep the underlying measurements intact for alerts and ring geometry.
function displayQuotaValue(provider, value) {
  if (!Number.isFinite(value)) return value;
  if (provider === 'netlify' || provider === 'antigravity') {
    // A percentage like 87 / 300 * 100 can be one floating-point step below 29.
    const next = Math.ceil(value);
    if (next - value <= Number.EPSILON * Math.abs(value)) return next;
    return Math.trunc(value);
  }
  return provider === 'doubao' ? Math.trunc(value) : value;
}

function quotaPercent(provider, value) {
  if (!Number.isFinite(value)) return '—';
  const shown = Number(displayQuotaValue(provider, value).toFixed(1));
  return value > 0 && shown === 0 ? '<1%' : shown + '%';
}

if (typeof module !== 'undefined') module.exports = { displayQuotaValue, quotaPercent };
