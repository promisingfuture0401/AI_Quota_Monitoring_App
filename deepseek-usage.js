'use strict';

// Runs inside the official usage page in the widget's background window.
async function readDeepSeekTodayInPage() {
  if (location.origin !== 'https://platform.deepseek.com' || location.pathname !== '/usage') return null;
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date());
  const start = Date.parse(day + 'T00:00:00+08:00') / 1000;
  const today = /^(?:今天|今日|today)$/i;
  const allKeys = /^(?:全部|全选|all|all api keys)$/i;
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const trigger = name => document.querySelector('[data-filter-item="' + name + '"] [role="button"]');
  const selected = (name, pattern) => trigger(name)?.innerText.trim().split('\n').some(line => pattern.test(line.trim()));

  async function select(name, pattern) {
    if (selected(name, pattern)) return true;
    const button = trigger(name);
    if (!button) return false;
    button.click();
    for (let attempt = 0; attempt < 8; attempt++) {
      const option = [...document.querySelectorAll('span, [role="option"]')].find(el =>
        !el.childElementCount && !el.closest('[data-filter-item]') && el.getClientRects().length &&
        pattern.test(el.textContent.trim()));
      if (option) {
        option.click();
        await pause(50);
        return Boolean(selected(name, pattern));
      }
      await pause(80);
    }
    return false;
  }

  if (!await select('api-key', allKeys) || !await select('date', today)) return null;
  // Only accept data after the exact date range has loaded.
  function rangeLoaded() {
    return performance.getEntriesByType('resource').some(entry => {
      if (!entry.name.includes('/usage/by_api_key/cost?')) return false;
      const url = new URL(entry.name);
      return url.origin === location.origin && url.pathname.endsWith('/usage/by_api_key/cost') &&
        url.searchParams.get('start') === String(start) && url.searchParams.get('end') === String(start + 86400) &&
        url.searchParams.get('tz') === '28800' && entry.responseStatus >= 200 && entry.responseStatus < 300;
    });
  }

  const spendingChart = () => [...document.querySelectorAll('svg')].find(svg => svg.clientWidth > 160);

  const deadline = Date.now() + 9500;
  do {
    const ready = rangeLoaded();
    if (ready) {
      // Allow the page to commit the response to its chart and summary.
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      if (!selected('date', today) || !selected('api-key', allKeys)) return null;
      const text = document.body.innerText;
      // The first chart is spending. An hourly axis (or its explicit empty state)
      // confirms that the previous multi-day view has finished updating.
      const chart = spendingChart();
      if (/\b\d{2}:\d{2}\b/.test(chart ? [...chart.querySelectorAll('text')].map(t => t.textContent).join(' ') : '') ||
          (!chart && /暂无数据|no data/i.test(text))) {
        return { day, text };
      }
    }
    await pause(200);
  } while (Date.now() < deadline);
  return null;
}

module.exports = { readDeepSeekTodayInPage };
