'use strict';

// Runs only in the monitor's hidden account window. Read the two tabs separately:
// the overview is limited to three cards, even when the total includes more.
async function readDoubaoTabs() {
  const frame = [...document.querySelectorAll('[role="dialog"] iframe')].find(el => {
    const url = new URL(el.src, location.href);
    return url.origin === 'https://www.doubao.com' && url.pathname === '/member/quota-management';
  });
  const doc = frame?.contentDocument;
  if (!doc?.body) return null;
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const more = [...doc.querySelectorAll('button')].find(b => b.innerText.trim() === '查看全部' && b.getClientRects().length);
  if (!more) return null;
  more.click();
  const pages = [];
  for (const name of ['套餐', '赠送']) {
    let requested = false;
    const deadline = Date.now() + 2300;
    while (Date.now() < deadline) {
      await pause(100);
      const tab = [...doc.querySelectorAll('button[role="tab"]')].find(b => b.innerText.trim() === name && b.getClientRects().length);
      if (!tab) continue;
      const selected = tab.getAttribute('aria-selected') === 'true' || tab.dataset.state === 'active';
      if (!selected && !requested) {
        requested = true;
        const view = doc.defaultView;
        for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
          const EventClass = type.startsWith('pointer') ? view.PointerEvent : view.MouseEvent;
          tab.dispatchEvent(new EventClass(type, { bubbles: true, cancelable: true, button: 0, pointerId: 1, isPrimary: true }));
        }
        continue;
      }
      if (!selected) continue;
      const text = doc.body.innerText;
      const hasRows = name === '套餐' ? /套餐\s+[^\n]*到期\s+(?:已用|剩余)/ : /赠送(?:额度)?\s+[^\n]*到期\s+(?:已用|剩余)/;
      if (hasRows.test(text) || new RegExp('(?:^|\\n)' + name + '\\s+0(?:\\s|$)').test(text)) {
        pages.push(text);
        break;
      }
    }
    if (pages.length === 0) return null;
  }
  return pages.length === 2 ? pages : null;
}

module.exports = { readDoubaoTabs };
