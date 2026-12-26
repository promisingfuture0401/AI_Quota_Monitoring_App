'use strict';

// State Council holiday calendars: 2025/7047091 and 2026/7085101.
// DeepSeek uses Beijing weekdays and excludes weekends even on make-up workdays.
const holidaysByYear = {
  2026: [[101,103], [215,223], [404,406], [501,505], [619,621], [925,927], [1001,1007]],
  2027: [[101,103], [205,213], [403,405], [501,505], [609,609], [915,915], [1001,1007]],
};

function pricingPeriod(now = new Date()) {
  const local = new Date(now.getTime() + 8 * 3600000);
  const minutes = local.getUTCHours() * 60 + local.getUTCMinutes();
  for (let offset = 0; offset < 15; offset++) {
    const date = new Date(local.getTime() + offset * 86400000);
    const holidays = holidaysByYear[date.getUTCFullYear()];
    if (!holidays) return { peak: null };
    const day = date.getUTCDate() + (date.getUTCMonth() + 1) * 100;
    if ([0, 6].includes(date.getUTCDay()) || holidays.some(([from, to]) => from <= day && day <= to)) continue;
    for (const [from, to] of [[540, 720], [840, 1080]]) {
      const start = offset * 1440 + from;
      if (minutes < start) return { peak: false, remaining: start - minutes };
      if (minutes < to && offset === 0) return { peak: true, remaining: to - minutes };
    }
  }
  return { peak: null };
}

if (typeof module !== 'undefined') module.exports = { pricingPeriod };
