'use strict';

const {
  app,
  BrowserWindow,
  Notification,
  powerMonitor,
  screen,
  safeStorage,
  dialog,
  systemPreferences,
  ipcMain,
  shell,
} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { quotaPercent } = require('./renderer/quota-format');
const { pathToFileURL } = require('node:url');
const { combineCreditData, isLoginText } = require('./netlify-parser');
const { readDeepSeekTodayInPage } = require('./deepseek-usage');
const { readDeepSeekApiBalance } = require('./deepseek-balance');
const { readAntigravityLimits, parseAntigravityUsage } = require('./antigravity-limits');
const { readCodexLimits } = require('./codex-limits');
const { mergeReading } = require('./readings');
const { createMonitorTray } = require('./tray');
const { collectLowCreditAlerts } = require('./low-credit-alerts');
const { readDoubaoTabs } = require('./doubao-details');
const { parseCodexPage, combineDoubaoTabs, parseDoubaoPage, tryParseDeepSeekPage, parseDeepSeekLocalPage } = require('./provider-parsers');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const execFileAsync = promisify(execFile);
const IS_MAC = process.platform === 'darwin';
const IS_WIN = process.platform === 'win32';
const APP_ID = 'com.huanghao.netlify-credits-widget';
if (IS_WIN && typeof app.setAppUserModelId === 'function') {
  app.setAppUserModelId(APP_ID);
}

function windowIconOptions() {
  if (IS_MAC) return {};
  const iconFile = path.join(__dirname, 'assets', IS_WIN ? 'icon.ico' : 'icon.png');
  return fs.existsSync(iconFile) ? { icon: iconFile } : {};
}

// The app was renamed from "Netlify Credits" to "AI 额度监控"; move the old
// userData directory over so the existing login sessions survive the rename.
const USER_DATA_DIR_NAME = 'AI 额度监控';
(function migrateLegacyUserData() {
  try {
    const appData = app.getPath('appData');
    const target = path.join(appData, USER_DATA_DIR_NAME);
    const legacy = path.join(appData, 'netlify-credits-widget');
    if (!fs.existsSync(target) && fs.existsSync(legacy)) fs.renameSync(legacy, target);
    if (fs.existsSync(target)) app.setPath('userData', target);
  } catch { /* Keep going with a fresh profile. */ }
})();

const DEFAULT_TEAM_SLUG = process.env.NETLIFY_TEAM_SLUG || 'promisingfuture0401';
const SESSION_PARTITION = 'persist:netlify-credits';
const DEMO_MODE = process.argv.includes('--demo');
const PAGE_TIMEOUT_MS = 30000;

const PROVIDERS = {
  netlify: { name: 'Netlify' },
  codex: { name: 'Codex', loginUrl: 'https://chatgpt.com/', sourceUrl: 'https://chatgpt.com/' },
  doubao: { name: '豆包', loginUrl: 'https://www.doubao.com/chat/', sourceUrl: 'https://www.doubao.com/chat/' },
  antigravity: { name: 'Antigravity' },
  deepseek: { name: 'DeepSeek Harness', loginUrl: 'https://platform.deepseek.com/usage', sourceUrl: 'https://platform.deepseek.com/usage' },
};
const PROVIDER_IDS = Object.keys(PROVIDERS);
const independentReaders = new Set(['codex', 'antigravity']);
const readAntigravity = () => readAntigravityLimits(app.getPath('userData'));

async function openAntigravity() {
  if (IS_MAC) {
    const failure = await shell.openPath('/Applications/Antigravity.app');
    if (!failure) return;
  } else if (IS_WIN) {
    const candidates = [
      process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs', 'Antigravity', 'Antigravity.exe'),
      process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Antigravity', 'Antigravity.exe'),
    ].filter(Boolean);
    const exe = candidates.find(file => fs.existsSync(file));
    if (exe) {
      const failure = await shell.openPath(exe);
      if (!failure) return;
    }
  }
  await shell.openExternal('https://antigravity.google/');
}

const DEFAULT_SETTINGS = Object.freeze({
  refreshMinutes: 5,
  alwaysOnTop: true,
  openAtLogin: false,
  showTray: true,
  lowCreditThreshold: 10,
  netlifyTeam: DEFAULT_TEAM_SLUG,
  windowPosition: null,
});

let widgetWindow = null;
let loginWindow = null;
let activeLoginProvider = null;
const scrapers = new Map();
let monitorTray = null;
let quitting = false;
let refreshTimer = null;
const activeRefreshes = new Map();
const pendingRefreshes = new Map();
const retryTimers = new Map();
let localSyncInFlight = false;
let settings = { ...DEFAULT_SETTINGS };
let positionSaveTimer = null;
const lowCreditHistory = {};
const providerState = Object.fromEntries(PROVIDER_IDS.map((id) => [id, {
  status: 'idle',
  data: null,
  message: null,
}]));

function settingsPath() {
  return path.join(app.getPath('userData'), 'widget-settings.json');
}

function netlifyUrls() {
  const team = (settings && settings.netlifyTeam) || DEFAULT_TEAM_SLUG;
  return {
    general: `https://app.netlify.com/teams/${team}/billing/general`,
    usage: `https://app.netlify.com/teams/${team}/billing/usage#credits`,
  };
}

function providerLoginUrl(id) {
  if (id === 'netlify') return netlifyUrls().general;
  return PROVIDERS[id].loginUrl;
}

function providerSourceUrl(id) {
  if (id === 'netlify') return netlifyUrls().usage;
  return PROVIDERS[id].sourceUrl;
}

function sanitizeSettings(input) {
  const allowedRefreshIntervals = [0, 1, 5, 15, 30];
  const allowedThresholds = [5, 10, 20, 25];
  const size = input?.windowSize;
  const windowSize = Number.isFinite(size?.width) && Number.isFinite(size?.height) ?
    { width: Math.max(480, Math.round(size.width)), height: Math.max(500, Math.round(size.height)) } : null;
  const position = input?.windowPosition;
  const validPosition = position && Number.isFinite(position.x) && Number.isFinite(position.y)
    ? { x: Math.round(position.x), y: Math.round(position.y) }
    : null;

  return {
    refreshMinutes: allowedRefreshIntervals.includes(Number(input?.refreshMinutes))
      ? Number(input.refreshMinutes) : DEFAULT_SETTINGS.refreshMinutes,
    alwaysOnTop: typeof input?.alwaysOnTop === 'boolean' ? input.alwaysOnTop : DEFAULT_SETTINGS.alwaysOnTop,
    showTray: input?.showTray !== false,
    openAtLogin: typeof input?.openAtLogin === 'boolean' ? input.openAtLogin : DEFAULT_SETTINGS.openAtLogin,
    lowCreditThreshold: allowedThresholds.includes(Number(input?.lowCreditThreshold))
      ? Number(input.lowCreditThreshold) : DEFAULT_SETTINGS.lowCreditThreshold,
    netlifyTeam: typeof input?.netlifyTeam === 'string' && /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/.test(input.netlifyTeam.trim())
      ? input.netlifyTeam.trim() : DEFAULT_SETTINGS.netlifyTeam,
    windowPosition: validPosition,
    windowSize,
  };
}

function loadSettings() {
  try {
    settings = sanitizeSettings(JSON.parse(fs.readFileSync(settingsPath(), 'utf8')));
  } catch {
    settings = { ...DEFAULT_SETTINGS };
  }
}

function saveSettings() {
  try {
    fs.mkdirSync(path.dirname(settingsPath()), { recursive: true });
    fs.writeFileSync(settingsPath(), JSON.stringify(settings, null, 2));
  } catch (error) {
    console.error('Unable to save widget settings:', error.message);
  }
}

function cachePath() {
  return path.join(app.getPath('userData'), 'widget-cache.json');
}

// Persist the last successful reading per provider so the widget can show the
// previous values immediately after a restart instead of empty cards.
function saveProviderCache() {
  try {
    if (DEMO_MODE) return;
    const payload = { version: 2, netlifyTeam: settings.netlifyTeam, savedAt: new Date().toISOString(), providers: {}, lowCreditHistory };
    for (const id of PROVIDER_IDS) {
      if (providerState[id].data) payload.providers[id] = providerState[id].data;
    }
    fs.mkdirSync(path.dirname(cachePath()), { recursive: true });
    const file = cachePath();
    fs.writeFileSync(file + '.tmp', JSON.stringify(payload, null, 2), { mode: 0o600 });
    fs.renameSync(file + '.tmp', file);
  } catch (error) {
    console.error('Unable to save widget cache:', error.message);
  }
}

function loadProviderCache() {
  try {
    const payload = JSON.parse(fs.readFileSync(cachePath(), 'utf8'));
    const teamMatches = payload.netlifyTeam === settings.netlifyTeam;
    const modelKeys = Object.keys(payload?.lowCreditHistory || {}).filter(key => /^agy-[a-zA-Z0-9_-]{1,80}$/.test(key));
    for (const key of [...modelKeys, 'netlify', 'doubao', 'doubaoGift', 'doubaoPlan', 'doubaoPlanGift', 'codexFiveHour', 'codexWeekly']) {
      if (key === 'netlify' && !teamMatches) continue;
      const entry = payload?.lowCreditHistory?.[key];
      if (Number.isFinite(entry?.threshold) && (entry.cycle === null || typeof entry.cycle === 'string')) {
        lowCreditHistory[key] = { threshold: entry.threshold, cycle: entry.cycle };
      }
    }
    for (const id of PROVIDER_IDS) {
      if (id === 'netlify' && !teamMatches) continue;
      const data = payload.providers?.[id];
      if (id === 'doubao' && !data?.quotaMode) continue;
      if (data && typeof data === 'object') {
        providerState[id] = { status: 'cached', data, message: null };
      }
    }
  } catch {
    /* No cache yet. */
  }
}

function sendProviderState(id) {
  if (!widgetWindow || widgetWindow.isDestroyed()) return;
  widgetWindow.webContents.send('provider:state', { id, ...providerState[id] });
}

function sendSettings() {
  if (!widgetWindow || widgetWindow.isDestroyed()) return;
  widgetWindow.webContents.send('settings:changed', settings);
}

function saveWindowPosition() {
  positionSaveTimer = null;
  if (!widgetWindow || widgetWindow.isDestroyed()) return;
  const { x, y, width, height } = widgetWindow.getNormalBounds();
  if (settings.windowPosition?.x === x && settings.windowPosition?.y === y &&
      settings.windowSize?.width === width && settings.windowSize?.height === height) return;
  settings.windowSize = { width, height };
  settings.windowPosition = { x, y };
  saveSettings();
}

function scheduleWindowPositionSave() {
  clearTimeout(positionSaveTimer);
  positionSaveTimer = setTimeout(saveWindowPosition, 400);
}

function showWidgetWindow() {
  if (!widgetWindow || widgetWindow.isDestroyed()) {
    if (!quitting && app.isReady()) createWidgetWindow();
    return;
  }
  if (widgetWindow.isMinimized()) widgetWindow.restore();
  widgetWindow.show();
  widgetWindow.focus();
}

function createWidgetWindow() {
  const windowOptions = {
    width: settings.windowSize?.width || 556,
    height: settings.windowSize?.height || 730,
    minWidth: 480,
    minHeight: 500,
    show: false,
    frame: false,
    transparent: true,
    resizable: true,
    minimizable: true,
    maximizable: true,
    fullscreenable: false,
    hasShadow: false,
    alwaysOnTop: settings.alwaysOnTop,
    title: 'AI 额度监控',
    ...windowIconOptions(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  };
  const area = (settings.windowPosition ? screen.getDisplayNearestPoint(settings.windowPosition) : screen.getPrimaryDisplay()).workArea;
  windowOptions.width = Math.min(windowOptions.width, area.width);
  windowOptions.height = Math.min(windowOptions.height, area.height);
  if (settings.windowPosition) {
    const { x, y } = settings.windowPosition;
    windowOptions.x = Math.max(area.x, Math.min(x, area.x + area.width - windowOptions.width));
    windowOptions.y = Math.max(area.y, Math.min(y, area.y + area.height - windowOptions.height));
  }

  widgetWindow = new BrowserWindow(windowOptions);
  if (IS_MAC) {
    widgetWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  }
  widgetWindow.setAlwaysOnTop(settings.alwaysOnTop, 'floating');
  widgetWindow.once('ready-to-show', () => widgetWindow.show());
  // Chromium may otherwise keep the previous packaged HTML after an in-place
  // app upgrade, hiding newly added settings until the cache is cleared.
  widgetWindow.webContents.session.clearCache()
    .catch(() => undefined)
    .then(() => {
      if (widgetWindow && !widgetWindow.isDestroyed()) {
        widgetWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
      }
    });
  widgetWindow.webContents.on('did-finish-load', () => {
    sendSettings();
    PROVIDER_IDS.forEach(sendProviderState);
  });
  widgetWindow.on('moved', scheduleWindowPositionSave);
  widgetWindow.on('resized', scheduleWindowPositionSave);
  let wasMaximized = widgetWindow.isMaximized();
  function notifyMaximizedChange() {
    const maximized = widgetWindow.isMaximized();
    if (maximized === wasMaximized) return;
    wasMaximized = maximized;
    widgetWindow.webContents.send('widget:maximized-changed', maximized);
  }
  // A frameless floating window can resize on macOS without emitting maximize or unmaximize.
  for (const event of ['maximize', 'unmaximize', 'resize', 'resized', 'restore']) {
    widgetWindow.on(event, notifyMaximizedChange);
  }
  widgetWindow.on('closed', () => { widgetWindow = null; });
  // Only explicit provider actions may open an external browser. Background
  // pages must never be able to navigate the user away from their current app.
  widgetWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
}

function isAuthPage(id, text, currentUrl = '') {
  if (id === 'netlify') return isLoginText(text);
  if (id === 'codex') return /登录或注册|免费注册|使用 Google(?: 账户)? 继续|使用 Apple(?: 账户)? 继续|Log in|Sign up|Continue with Google|Continue with Apple|Create an account/i.test(text) && !/每周限额|Weekly limit/i.test(text);
  if (id === 'doubao') return /手机号.{0,8}登录|扫码登录|登录后即可使用|登录后使用豆包/.test(text) && !/可用额度|近\s*7\s*天额度消耗/.test(text);
  if (id === 'deepseek') {
    // The DeepSeek platform redirects logged-out visitors to /sign_in; the
    // login page wording changes from time to time, so rely on the URL too.
    return /\/sign[_-]?in(?:[/?#]|$)/i.test(currentUrl)
      || /注册登录即代表|微信扫码登录|密码登录|sign in to (?:the )?deepseek|log in to (?:the )?deepseek/i.test(text)
        && !tryParseDeepSeekPage(text);
  }
  return false;
}

function authError(id) {
  const error = new Error(`${PROVIDERS[id].name} 需要登录。`);
  error.code = 'AUTH_REQUIRED';
  error.provider = id;
  return error;
}

function loginReady(id, text) {
  if (id === 'netlify') return /Credits\s+available/i.test(text) && !isLoginText(text);
  if (id === 'codex') return /询问 ChatGPT|今天有什么安排|我们从哪里开始|Ask anything|How can I help|What can I help with/i.test(text) && !isAuthPage(id, text);
  if (id === 'doubao') return /新对话/.test(text) && /工作台/.test(text) && !/手机号.*登录|扫码登录/.test(text);
  if (id === 'deepseek') return Boolean(tryParseDeepSeekPage(text));
  return false;
}

function createLoginWindow(id) {
  if (!PROVIDERS[id]) return;
  if (loginWindow && !loginWindow.isDestroyed()) {
    if (activeLoginProvider === id) {
      // Already showing the login window for this provider: raise it again
      // instead of closing and recreating it (that caused a flashing window).
      loginWindow.show();
      loginWindow.focus();
      loginWindow.setAlwaysOnTop(true);
      loginWindow.setAlwaysOnTop(false);
      return;
    }
    loginWindow.close();
  }

  activeLoginProvider = id;
  // The widget is an always-on-top floating window; hide it while the login
  // window is open so it can neither cover nor steal clicks from the login page.
  if (widgetWindow && !widgetWindow.isDestroyed()) widgetWindow.hide();

  loginWindow = new BrowserWindow({
    width: 1080,
    height: 780,
    minWidth: 760,
    minHeight: 600,
    show: true,
    center: true,
    title: `连接 ${PROVIDERS[id].name} — AI 额度监控`,
    autoHideMenuBar: true,
    ...windowIconOptions(),
    webPreferences: {
      partition: SESSION_PARTITION,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  // Make sure the login window is visible even though the widget window is
  // an always-on-top floating window.
  loginWindow.once('ready-to-show', () => {
    if (!loginWindow || loginWindow.isDestroyed()) return;
    loginWindow.show();
    loginWindow.focus();
    loginWindow.setAlwaysOnTop(true);
    loginWindow.setAlwaysOnTop(false);
  });

  let checkRunning = false;
  let completed = false;
  const currentWindow = loginWindow;
  const checkLoginCompleted = async () => {
    if (checkRunning || completed) return;
    checkRunning = true;
    const deadline = Date.now() + 180000;
    try {
      while (!completed && !currentWindow.isDestroyed() && Date.now() < deadline) {
        let text = '';
        try {
          text = await currentWindow.webContents.executeJavaScript(
            'document.body ? document.body.innerText : ""', true,
          );
        } catch {
          // Navigation is in progress; retry on the next poll.
        }
        if (loginReady(id, text)) {
          completed = true;
          if (!currentWindow.isDestroyed()) currentWindow.close();
          refreshSingle(id);
          return;
        }
        await delay(1000);
      }
    } finally {
      checkRunning = false;
    }
  };
  const handleNavigation = () => { checkLoginCompleted(); };
  currentWindow.webContents.on('did-navigate', handleNavigation);
  currentWindow.webContents.on('did-navigate-in-page', handleNavigation);
  currentWindow.webContents.on('did-finish-load', handleNavigation);
  currentWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url) && !currentWindow.isDestroyed()) currentWindow.loadURL(url);
    return { action: 'deny' };
  });
  currentWindow.on('closed', () => {
    if (loginWindow === currentWindow) {
      loginWindow = null;
      activeLoginProvider = null;
    }
    // Bring the widget back after the login window goes away.
    showWidgetWindow();
  });
  currentWindow.loadURL(providerLoginUrl(id)).catch((error) => {
    console.error(`${PROVIDERS[id].name} login page failed:`, error.message);
  });
}

function releaseScraper(id) {
  const window = scrapers.get(id);
  scrapers.delete(id);
  if (window && !window.isDestroyed()) window.destroy();
}

function ensureScraperWindow(id) {
  const existing = scrapers.get(id);
  if (existing && !existing.isDestroyed()) return existing;
  const scraperWindow = new BrowserWindow({
    show: false,
    focusable: false,
    width: 1280,
    height: 900,
    webPreferences: {
      partition: SESSION_PARTITION,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  scraperWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  // Some Chromium navigation or synthetic input paths may still try to reveal
  // the scraper on macOS. It is an implementation detail, never a user window.
  scraperWindow.on('show', () => {
    if (scraperWindow && !scraperWindow.isDestroyed()) scraperWindow.hide();
  });
  scrapers.set(id, scraperWindow);
  return scraperWindow;
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function readScraperScript(id, script, timeoutMs = 8000) {
  const scraperWindow = scrapers.get(id);
  if (!scraperWindow || scraperWindow.isDestroyed()) throw new Error('用量页面已关闭。');
  const window = scraperWindow;
  let timer;
  try {
    return await Promise.race([
      window.webContents.executeJavaScript(script, true),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          if (!window.isDestroyed()) window.destroy();
          reject(new Error('用量页面响应超时。'));
        }, timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function readBodyText(id) {
  return readScraperScript(id, 'document.body ? document.body.innerText : ""');
}

async function loadProviderPage(id, url) {
  const scraper = ensureScraperWindow(id);
  const contents = scraper.webContents;
  let timer;
  let onReady;
  try {
    // Read the page as soon as its document is ready. Late assets should not
    // prevent an already visible quota from being collected.
    const readable = new Promise((resolve, reject) => {
      onReady = () => { if (contents.getURL().startsWith('https://')) resolve(); };
      contents.on('dom-ready', onReady);
      timer = setTimeout(() => reject(new Error('页面加载超时。')), PAGE_TIMEOUT_MS);
    });
    await Promise.race([readable, scraper.loadURL(url)]);
  } catch (error) {
    if (!contents.isDestroyed()) contents.stop();
    throw error;
  } finally {
    clearTimeout(timer);
    contents.removeListener('dom-ready', onReady);
  }
}

async function loadAndRead(id, url, readyPattern) {
  await loadProviderPage(id, url);
  const deadline = Date.now() + PAGE_TIMEOUT_MS;
  let text = '';
  while (Date.now() < deadline) {
    text = await readBodyText(id);
    const scraperWindow = scrapers.get(id);
    const currentUrl = scraperWindow && !scraperWindow.isDestroyed() ? scraperWindow.webContents.getURL() : '';
    if (isAuthPage(id, text, currentUrl)) return text;
    if (id === 'netlify' && /Credits\s+available/i.test(text) &&
        !currentUrl.startsWith(url.split('/billing/')[0] + '/')) {
      throw new Error('账单页面的团队与设置不一致，请检查团队名称。');
    }
    if (readyPattern.test(text)) return text;
    await delay(1000);
  }
  return text;
}

async function waitForBody(id, pattern, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  let text = '';
  while (Date.now() < deadline) {
    text = await readBodyText(id);
    if (pattern.test(text) || isAuthPage(id, text)) return text;
    await delay(700);
  }
  return text;
}

async function clickPageButton(kind) {
  const id = kind === 'doubaoAccount' ? 'doubao' : 'codex';
  const scraperWindow = scrapers.get(id);
  if (kind === 'codexUsage') {
    const rect = await readScraperScript(id, `(() => {
      const target = [...document.querySelectorAll('button, [role="button"], a')].find((b) => {
        const label = (b.innerText || '').trim();
        const aria = (b.getAttribute('aria-label') || '').trim();
        return ((label === '用量' || aria === '用量' || /^usage$/i.test(label) || /^usage$/i.test(aria)) &&
          (b.offsetParent !== null || b.getClientRects().length > 0));
      });
      if (!target) return null;
      target.scrollIntoView({ block: 'center', inline: 'center' });
      const box = target.getBoundingClientRect();
      return { x: box.left + box.width / 2, y: box.top + box.height / 2, width: box.width, height: box.height };
    })()`);
    if (!rect || rect.width <= 0 || rect.height <= 0) return false;
    scraperWindow.webContents.sendInputEvent({ type: 'mouseMove', x: rect.x, y: rect.y });
    scraperWindow.webContents.sendInputEvent({ type: 'mouseDown', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
    scraperWindow.webContents.sendInputEvent({ type: 'mouseUp', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
    return true;
  }
  if (kind === 'doubaoAccount') {
    // Doubao's account menu is a Radix dropdown: it only opens on real pointer
    // events, a synthetic .click() is ignored. The quota entry
    // lives inside that dropdown, so dispatch a full pointer sequence.
    return readScraperScript(id, `(() => {
      const accountRoot = document.querySelector('[data-sidebar-footer-account-menu]');
      const trigger = accountRoot
        ? (accountRoot.querySelector('button[aria-haspopup="menu"]') || accountRoot.querySelector('button'))
        : null;
      const fallback = [...document.querySelectorAll('button, [role="button"], a')].find((b) => /套餐/.test(b.innerText || ''));
      const target = trigger || fallback;
      if (!target) return false;
      const box = target.getBoundingClientRect();
      if (!box.width || !box.height) return false;
      const opts = {
        bubbles: true, cancelable: true,
        clientX: box.left + box.width / 2, clientY: box.top + box.height / 2,
        button: 0, pointerId: 1, isPrimary: true,
      };
      target.dispatchEvent(new PointerEvent('pointerdown', opts));
      target.dispatchEvent(new MouseEvent('mousedown', opts));
      target.dispatchEvent(new PointerEvent('pointerup', opts));
      target.dispatchEvent(new MouseEvent('mouseup', opts));
      target.dispatchEvent(new MouseEvent('click', opts));
      return true;
    })()`);
  }
  const patterns = {
    codexSidebar: 'const target = buttons.find((b) => /显示侧边栏|打开边栏|Show sidebar|Open sidebar/i.test((b.innerText || "") + (b.getAttribute("aria-label") || "")) && (b.offsetParent !== null || b.getClientRects().length > 0));',
  };
  return readScraperScript(id, `(() => {
    const buttons = [...document.querySelectorAll('button, [role="button"], a')];
    ${patterns[kind]}
    if (!target) return false;
    target.click();
    return true;
  })()`);
}

async function readNetlify() {
  const urls = netlifyUrls();
  const generalText = await loadAndRead('netlify', urls.general, /Credits\s+available\s*[\d,.]+/i);
  if (isAuthPage('netlify', generalText)) throw authError('netlify');
  const balance = combineCreditData(generalText, '');
  if (balance.total !== null) return balance;
  let usageText;
  try {
    usageText = await loadAndRead('netlify', urls.usage, /\(current\)\s*[\d,.]+\s+credits|Credits\s+available/i);
  } catch {
    // The balance page succeeded, even if the secondary usage chart was unavailable.
    return balance;
  }
  return isLoginText(usageText) ? balance : combineCreditData(generalText, usageText);
}

async function readCodex() {
  try {
    return await readCodexLimits();
  } catch {
    // Machines without a connected local Codex account can still use the web session.
  }
  let text = await loadAndRead('codex', 'https://chatgpt.com/', /询问 ChatGPT|今天有什么安排|我们从哪里开始|登录或注册|Ask anything|How can I help|What can I help with|Log in|Sign up/i);
  if (isAuthPage('codex', text)) throw authError('codex');

  await clickPageButton('codexSidebar');
  await delay(900);
  let clicked = false;
  const clickDeadline = Date.now() + 15000;
  while (!clicked && Date.now() < clickDeadline) {
    clicked = await clickPageButton('codexUsage');
    if (clicked) break;
    await clickPageButton('codexSidebar');
    await delay(900);
  }
  if (!clicked) {
    const error = new Error('未找到 ChatGPT“用量”按钮。');
    error.code = 'PARSE_ERROR';
    throw error;
  }
  text = await waitForBody('codex', /5\s*小时用量上限|每周限额|管理用量|Weekly limit|5\s*-?\s*hours?\s+limit|Manage usage/i);
  if (isAuthPage('codex', text)) throw authError('codex');
  return parseCodexPage(text);
}

async function readDoubao() {
  let text = await loadAndRead('doubao', PROVIDERS.doubao.sourceUrl, /新对话|登录/);
  if (isAuthPage('doubao', text)) throw authError('doubao');
  const deadline = Date.now() + 10000;
  while (!await clickPageButton('doubaoAccount')) {
    if (isAuthPage('doubao', await readBodyText('doubao'))) throw authError('doubao');
    if (Date.now() >= deadline) throw new Error('豆包账户菜单尚未就绪。');
    await delay(500);
  }
  // Read the account menu itself so text from a chat cannot supply quota values.
  let summary;
  const menuDeadline = Date.now() + 20000;
  while (!summary && Date.now() < menuDeadline) {
    summary = await readScraperScript('doubao', `(() => {
      const item = [...document.querySelectorAll('[role="menu"] [role="menuitem"]')]
        .find(el => /^(?:可用额度\\s*[:：]?\\s*[\\d,]+|近\\s*7\\s*天额度消耗\\s*[\\d.]+\\s*%)$/.test(el.innerText.trim()));
      if (!item) return null;
      const account = document.querySelector('[data-sidebar-footer-account-menu]');
      const text = [account?.innerText, item.innerText].join('\\n');
      item.click();
      return text;
    })()`);
    if (!summary) await delay(250);
  }
  if (!summary) {
    text = await readBodyText('doubao');
    if (isAuthPage('doubao', text)) throw authError('doubao');
    throw new Error('豆包账户菜单尚未显示额度。');
  }

  let detail = '';
  const detailDeadline = Date.now() + 8000;
  try {
    while (Date.now() < detailDeadline) {
      detail = await readScraperScript('doubao', `(() => {
        const frame = [...document.querySelectorAll('[role="dialog"] iframe')].find(el => {
          const url = new URL(el.src, location.href);
          return url.origin === 'https://www.doubao.com' && url.pathname === '/member/quota-management';
        });
        return frame?.contentDocument?.body?.innerText || '';
      })()`);
      if (detail.includes('可用额度')) {
        const preview = parseDoubaoPage(summary, detail);
        if (preview.detailsLoaded) return preview;
        if (detail.includes('查看全部') && preview.available != null && preview.planRemaining != null) {
          const pages = await readScraperScript('doubao', `(${readDoubaoTabs})()`, 5500);
          return combineDoubaoTabs(preview, pages);
        }
      }
      if (/近\s*7\s*天\s*\n\s*(?:已用|剩余)/.test(detail) && /额度消耗明细|当前权益|订阅记录/.test(detail)) break;
      await delay(300);
    }
  } catch { /* The separate quota detail view may be unavailable while the menu still works. */ }
  return parseDoubaoPage(summary, detail);
}

async function readDeepSeek() {
  await loadProviderPage('deepseek', PROVIDERS.deepseek.sourceUrl);
  let deadline = Date.now() + PAGE_TIMEOUT_MS;
  let reading = null;
  while (Date.now() < deadline) {
    const text = await readBodyText('deepseek');
    const url = scrapers.get('deepseek').webContents.getURL();
    if (isAuthPage('deepseek', text, url)) throw authError('deepseek');
    if (url.startsWith('https://platform.deepseek.com/')) {
      const data = tryParseDeepSeekPage(text);
      if (data) {
        // The lifetime total can load after the balance in the account summary.
        if (!reading) deadline = Math.min(deadline, Date.now() + 4000);
        reading = data;
        if (data.totalSpent !== null) break;
      }
    }
    await delay(500);
  }
  if (reading) {
    // The account summary remains usable if the separately loaded daily chart fails.
    try {
      const snapshot = await readScraperScript('deepseek', `(${readDeepSeekTodayInPage})()`, 15000);
      if (snapshot) {
        const daily = tryParseDeepSeekPage(snapshot.text);
        if (Number.isFinite(daily?.periodSpent)) return { ...reading, todaySpent: daily.periodSpent, todaySpentDate: snapshot.day };
      }
    } catch { /* A chart timeout must not discard a valid balance. */ }
    return reading;
  }
  const error = new Error('用量页尚未显示可读取的余额金额。');
  error.code = 'BALANCE_UNAVAILABLE';
  throw error;
}

function balanceKeyPath() {
  return path.join(app.getPath('userData'), 'deepseek-balance-key.enc');
}

async function readDeepSeekWithFallback() {
  try {
    return await readDeepSeek();
  } catch (webError) {
    if (!fs.existsSync(balanceKeyPath())) throw webError;
    let key;
    try {
      key = safeStorage.decryptString(fs.readFileSync(balanceKeyPath()));
    } catch {
      throw new Error('无法解密已保存的 DeepSeek 密钥，请在设置中重新配置。');
    }
    return readDeepSeekApiBalance(key);
  }
}

function friendlyError(error) {
  if (/ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ERR_NETWORK/i.test(error?.message || '')) {
    return '网络连接不可用，将在下个周期自动重试。';
  }
  if (/ERR_CONNECTION_CLOSED|ERR_CONNECTION_RESET|ERR_SSL|ERR_TIMED_OUT|ERR_ABORTED|超时|timeout/i.test(error?.message || '')) {
    return '连接被中断或响应超时，将自动重试。';
  }
  return error?.message || '暂时无法同步。';
}

function maybeNotifyLowCredits(id, data) {
  if (!Notification.isSupported()) return;
  const alerts = collectLowCreditAlerts(id, data, settings.lowCreditThreshold, lowCreditHistory);
  for (const { label, percent, resetAt } of alerts) {
    const notification = new Notification({
      title: `${PROVIDERS[id].name} 额度不足`,
      body: `${label}剩余 ${quotaPercent(id, percent)}。${resetAt ? `${resetAt} 重置。` : ''}`,
      silent: false,
    });
    notification.on('click', () => {
      showWidgetWindow();
    });
    notification.show();
  }
}

function retryLater(id, isRetry) {
  if (quitting || isRetry || !settings.refreshMinutes) return;
  clearTimeout(retryTimers.get(id));
  retryTimers.set(id, setTimeout(() => {
    retryTimers.delete(id);
    enqueueRefresh(id, true);
    drainRefreshQueue();
  }, 12000));
}

// Only schedule confirmed reset instants. Never infer a new balance locally.
const resetTimers = new Map();
function scheduleWindowRefresh(id, data, now = Date.now()) {
  clearTimeout(resetTimers.get(id));
  resetTimers.delete(id);
  if (quitting || DEMO_MODE || !settings.refreshMinutes || !data || data.disconnected) return;
  let instants = [];
  if (id === 'codex') instants = data.resetTimesMs || [];
  if (id === 'antigravity') instants = data.groups.flatMap(group => group.limits.map(limit => Date.parse(limit.resetAt)));
  const next = Math.min(...instants.filter(ms => Number.isFinite(ms) && ms > now));
  // A normal refresh will reschedule distant resets. Allow the service a few
  // seconds to publish the new quota and coalesce with any in-flight request.
  if (next - now > settings.refreshMinutes * 60000) return;
  resetTimers.set(id, setTimeout(() => {
    resetTimers.delete(id);
    if (!quitting && settings.refreshMinutes) refreshSingle(id);
  }, next - now + 5000));
}

function acceptReading(id, fresh) {
  const state = providerState[id];
  const data = mergeReading(id, fresh, state.data);
  state.data = data;
  state.status = data.missing ? 'partial' : 'ready';
  state.message = data.missing ? data.missing.join('、') + '未更新' : null;
  scheduleWindowRefresh(id, data);
  try {
    maybeNotifyLowCredits(id, fresh);
  } catch { /* A notification failure does not invalidate the reading. */ }
  saveProviderCache();
}

async function runProviderRefresh(id, isRetry) {
  const state = providerState[id];
  state.status = state.data ? 'refreshing' : 'loading';
  state.message = null;
  sendProviderState(id);
  try {
    let data;
    if (id === 'netlify') data = await readNetlify();
    else if (id === 'codex') data = await readCodex();
    else if (id === 'antigravity') data = await readAntigravity();
    else if (id === 'doubao') data = await readDoubao();
    else data = await readDeepSeekWithFallback();
    if (providerState[id] !== state || quitting) return;
    acceptReading(id, data);
    if (state.status === 'partial') retryLater(id, isRetry);
  } catch (error) {
    if (providerState[id] !== state || quitting) return;
    if (error?.code === 'AUTH_REQUIRED') {
      scheduleWindowRefresh(id, null);
      if (state.data) state.data.disconnected = true;
      saveProviderCache();
    }
    if (error?.code === 'AUTH_REQUIRED' && id === 'antigravity') {
      state.status = 'auth-required';
      state.message = error.message;
    } else if (error?.code === 'AUTH_REQUIRED' && state.data?.source === 'local-app') {
      state.status = 'auth-required';
      state.message = '当前显示上次读取的本机 App 数据。登录后可自动刷新。';
    } else if (error?.code === 'AUTH_REQUIRED') {
      state.status = 'auth-required';
      state.message = '点击卡片下方按钮完成登录。';
    } else {
      state.status = 'error';
      state.message = friendlyError(error);
      retryLater(id, isRetry);
      console.warn(`${PROVIDERS[id].name} refresh failed (${error.code || 'READ_FAILED'})`);
    }
  }
  sendProviderState(id);
}

function demoData(id) {
  const updatedAt = new Date().toISOString();
  if (id === 'antigravity') {
    const groups = ['Gemini', 'Claude / GPT'].map((name, index) => ({ name, buckets: ['5h', 'weekly'].map((window, i) => ({
      id: (index ? '3p-' : 'gemini-') + window, window, remaining_fraction: index ? 1 : [0.86, 0.96][i],
      reset_time: index ? null : new Date(Date.now() + [7200000, 432000000][i]).toISOString(),
    })) }));
    return { ...parseAntigravityUsage({ status: 'SUCCESS', command: { name: 'usage', data: { groups } } }), updatedAt };
  }
  if (id === 'netlify') return { available: 13, used: 287, total: 300, remainingPercent: 13 / 3, plan: 'Free', period: { label: 'Nov 4 – Dec 3' }, updatedAt };
  if (id === 'codex') return { fiveHourRemaining: 100, weeklyRemaining: 0, credits: 0, fiveHourResetAt: '11月26日 14:39', weeklyResetAt: '11月29日 18:14', resetAt: '11月29日 18:14', exhausted: true, updatedAt };
  if (id === 'doubao') return { ...parseDoubaoPage('可用额度 5960', `可用额度 5960
套餐 5847 赠送 113
标准套餐
12月30日 20:09 到期
已用 3153/9000
每日签到赠送
2027年1月14日 11:17 到期
已用 87/200`), updatedAt };
  return { rechargeBalance: 0, bonusBalance: 0.78, totalBalance: 0.78, totalSpent: 5.21, todaySpent: 0.64, todaySpentDate: new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date(updatedAt)), tokens: 9406618, requests: 75, periodLabel: '近 30 天', remainingPercent: null, updatedAt };
}

function enqueueRefresh(id, isRetry = false) {
  if (!PROVIDER_IDS.includes(id) || quitting || activeRefreshes.has(id)) return;
  if (!isRetry) {
    clearTimeout(retryTimers.get(id));
    retryTimers.delete(id);
  }
  // Explicit and scheduled requests share one read when they overlap.
  if (!pendingRefreshes.has(id) || !isRetry) pendingRefreshes.set(id, isRetry);
}

// Each in-flight provider has its own document. Keep at most two web providers
// active alongside the local quota readers, and release pages as they finish.
function pumpRefreshQueue() {
  if (quitting || localSyncInFlight) return;
  for (const [id, isRetry] of pendingRefreshes) {
    if (activeRefreshes.has(id)) continue;
    const webCount = [...activeRefreshes.keys()].filter(key => !independentReaders.has(key)).length;
    if (!independentReaders.has(id) && webCount >= 2) continue;
    pendingRefreshes.delete(id);
    const job = DEMO_MODE ? showDemo(id) : runProviderRefresh(id, isRetry);
    const task = job.finally(() => {
      releaseScraper(id);
      activeRefreshes.delete(id);
      pumpRefreshQueue();
    });
    activeRefreshes.set(id, task);
  }
}

async function drainRefreshQueue() {
  pumpRefreshQueue();
  while (!localSyncInFlight && !quitting && activeRefreshes.size) {
    await Promise.all([...activeRefreshes.values()]);
  }
}

async function showDemo(id) {
  providerState[id] = { status: 'ready', data: demoData(id), message: null };
  sendProviderState(id);
}

function refreshAll() {
  for (const id of PROVIDER_IDS) enqueueRefresh(id);
  return drainRefreshQueue();
}

function refreshSingle(id) {
  enqueueRefresh(id);
  return drainRefreshQueue();
}

async function readFromLocalApp(id) {
  if (id === 'antigravity') return readAntigravity();
  if (id === 'codex') {
    try {
      return await readCodexLimits();
    } catch (codexError) {
      if (!IS_MAC) throw codexError;
      // On macOS, fall back to reading the visible desktop ChatGPT app window.
    }
  }
  if (!IS_MAC) {
    throw new Error('Windows 版请直接点击卡片下方的“点击登录”通过内置网页自动同步；Codex 与 Antigravity 支持读取本机 CLI 接口。');
  }
  if (!systemPreferences.isTrustedAccessibilityClient(true)) {
    throw new Error('手动读取应用窗口需要辅助功能权限。请在“系统设置 → 隐私与安全性 → 辅助功能”中允许“AI 额度监控”，重启后再试。');
  }
  const helperPath = app.isPackaged
    ? path.join(process.resourcesPath, 'native', 'local-app-sync')
    : path.join(__dirname, 'native', 'local-app-sync');
  if (!fs.existsSync(helperPath)) throw new Error('本机同步组件缺失，请重新安装应用。');
  let result;
  try {
    result = await execFileAsync(helperPath, [id], { timeout: 60000, maxBuffer: 1024 * 1024 });
  } catch (error) {
    if (error.killed) throw new Error('本机应用读取超时。请打开对应应用的用量页面后再试。');
    throw new Error(String(error.stderr || '本机 App 同步失败，请打开用量页面后再试。').trim().split('\n').pop());
  }
  const text = (JSON.parse(result.stdout).lines || []).join('\n');
  const parsers = { codex: parseCodexPage, doubao: parseDoubaoPage, deepseek: parseDeepSeekLocalPage };
  return { ...parsers[id](text), source: 'local-app' };
}

let choosingLocalApp = false;
async function syncFromLocalApp() {
  if (choosingLocalApp || localSyncInFlight) return;
  choosingLocalApp = true;
  let providerId = null;
  let failure;
  try {
    const dialogConfig = IS_MAC
      ? {
          detail: 'Antigravity 和 Codex 优先读取本机额度接口。读取应用窗口时会切换到对应 App，并需要 macOS 辅助功能权限。',
          buttons: ['ChatGPT / Codex', '豆包', 'DeepSeek Harness', 'Antigravity', '取消'],
          providers: ['codex', 'doubao', 'deepseek', 'antigravity'],
        }
      : {
          detail: '在 Windows 上可直接读取本机安装的 Codex CLI 或 Antigravity CLI 额度接口（豆包、DeepSeek 与 Netlify 请直接点击对应卡片完成网页登录自动同步）。',
          buttons: ['ChatGPT / Codex (CLI)', 'Antigravity (CLI)', '取消'],
          providers: ['codex', 'antigravity'],
        };
    const choice = await dialog.showMessageBox(widgetWindow, {
      type: 'info',
      title: '从本机接口同步',
      message: '选择要读取的本机服务',
      detail: dialogConfig.detail,
      buttons: dialogConfig.buttons,
      defaultId: 0,
      cancelId: dialogConfig.buttons.length - 1,
    });
    providerId = dialogConfig.providers[choice.response] || null;
    if (!providerId) return;
    localSyncInFlight = true;
    choosingLocalApp = false;

    const waitDeadline = Date.now() + 60000;
    while (activeRefreshes.size && Date.now() < waitDeadline) {
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
    if (activeRefreshes.size) throw new Error('后台同步仍在进行，请稍后重试本机 App 同步。');

    const data = await readFromLocalApp(providerId);
    acceptReading(providerId, data);
  } catch (error) {
    failure = error.message || '请打开本机应用的用量页面后再试。';
  } finally {
    choosingLocalApp = false;
    localSyncInFlight = false;
    if (providerId) sendProviderState(providerId);
    drainRefreshQueue();
    if (widgetWindow && !widgetWindow.isDestroyed()) widgetWindow.show();
  }
  if (failure && widgetWindow && !widgetWindow.isDestroyed()) {
    await dialog.showMessageBox(widgetWindow, {
      type: 'warning',
      message: `${PROVIDERS[providerId]?.name || '本机 App'} 手动同步失败`,
      detail: failure,
      buttons: ['好'],
    });
  }
}

function resetRefreshTimer() {
  clearInterval(refreshTimer);
  refreshTimer = null;
  for (const id of independentReaders) scheduleWindowRefresh(id, providerState[id].data);
  if (settings.refreshMinutes === 0) {
    for (const timer of retryTimers.values()) clearTimeout(timer);
    retryTimers.clear();
    for (const [id, isRetry] of pendingRefreshes) if (isRetry) pendingRefreshes.delete(id);
  }
  if (settings.refreshMinutes > 0) {
    refreshTimer = setInterval(() => {
      if (!localSyncInFlight) refreshAll();
    }, settings.refreshMinutes * 60 * 1000);
  }
}

function updateSettings(patch) {
  const previousTeam = settings.netlifyTeam;
  const previousRefreshMinutes = settings.refreshMinutes;
  settings = sanitizeSettings({ ...settings, ...patch });
  const automaticRefreshEnabled = settings.refreshMinutes > 0;
  const teamChanged = previousTeam !== settings.netlifyTeam;
  const automaticRefreshEnabledNow = previousRefreshMinutes === 0 && automaticRefreshEnabled;
  if (teamChanged) {
    clearTimeout(retryTimers.get('netlify'));
    retryTimers.delete('netlify');
    pendingRefreshes.delete('netlify');
    delete lowCreditHistory.netlify;
    // In-flight reads still reference the old state and are discarded on completion.
    providerState.netlify = { status: 'idle', data: null, message: null };
    saveProviderCache();
    sendProviderState('netlify');
    if (automaticRefreshEnabled) pendingRefreshes.set('netlify', false);
  }
  applySettings();
  if (automaticRefreshEnabledNow) refreshAll();
  else if (teamChanged && automaticRefreshEnabled) drainRefreshQueue();
  return settings;
}

function applySettings() {
  if (settings.showTray && !monitorTray) {
    monitorTray = createMonitorTray(providerState, showWidgetWindow, refreshAll, () => widgetWindow);
  } else if (!settings.showTray && monitorTray) {
    monitorTray.destroy();
    monitorTray = null;
  }
  if (widgetWindow && !widgetWindow.isDestroyed()) widgetWindow.setAlwaysOnTop(settings.alwaysOnTop, 'floating');
  if (!DEMO_MODE) app.setLoginItemSettings({ openAtLogin: settings.openAtLogin, openAsHidden: false });
  resetRefreshTimer();
  saveSettings();
  sendSettings();
}

// Remove stale single-instance lock files left behind by a previous instance
// that did not exit cleanly (e.g. was killed). Otherwise Electron may fail to
// acquire the lock and quit silently instead of starting.
function cleanStaleSingletonLock() {
  try {
    const userData = app.getPath('userData');
    const lockPath = path.join(userData, 'SingletonLock');
    const target = fs.readlinkSync(lockPath);
    const pid = Number(String(target).split('-').pop());
    if (!Number.isInteger(pid) || pid <= 0) return;
    try {
      process.kill(pid, 0); // Throws if the process is not alive.
    } catch (error) {
      if (error && error.code === 'ESRCH') {
        for (const name of ['SingletonLock', 'SingletonSocket', 'SingletonCookie']) {
          try { fs.unlinkSync(path.join(userData, name)); } catch { /* Ignore. */ }
        }
      }
    }
  } catch { /* No lock file or not a symlink; nothing to clean. */ }
}

const hasSingleInstanceLock = (() => {
  cleanStaleSingletonLock();
  return app.requestSingleInstanceLock();
})();
if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', showWidgetWindow);

  app.whenReady().then(() => {
    loadSettings();
    loadProviderCache();
    createWidgetWindow();
    powerMonitor.on('resume', () => {
      if (settings.refreshMinutes > 0) refreshAll();
    });
    applySettings();
    if (settings.refreshMinutes > 0) refreshAll();
  });

  const widgetUrl = pathToFileURL(path.join(__dirname, 'renderer', 'index.html')).href;
  const fromWidget = (event) => widgetWindow && !widgetWindow.isDestroyed()
    && event.senderFrame === widgetWindow.webContents.mainFrame && event.senderFrame.url === widgetUrl;
  ipcMain.handle('deepseek-key:has', (event) => Boolean(fromWidget(event) && fs.existsSync(balanceKeyPath())));
  ipcMain.handle('deepseek-key:save', async (event, value) => {
    if (!fromWidget(event) || typeof value !== 'string' || !/^[!-~]{8,512}$/.test(value)) return { error: '请输入有效的 DeepSeek API 密钥。' };
    try {
      if (!safeStorage.isEncryptionAvailable()) return { error: '系统加密存储当前不可用。' };
      await readDeepSeekApiBalance(value);
    } catch (error) {
      return { error: error.message };
    }
    try {
      const file = balanceKeyPath();
      fs.writeFileSync(file + '.tmp', safeStorage.encryptString(value), { mode: 0o600 });
      fs.renameSync(file + '.tmp', file);
      return { configured: true };
    } catch {
      return { error: '无法将密钥加密保存到本机。' };
    }
  });
  ipcMain.handle('deepseek-key:remove', (event) => {
    if (!fromWidget(event)) return { error: '请从设置面板移除密钥。' };
    try {
      fs.rmSync(balanceKeyPath(), { force: true });
      return { configured: false };
    } catch {
      return { error: '无法移除密钥，请重试。' };
    }
  });
  ipcMain.handle('credits:refresh', () => refreshAll());
  ipcMain.handle('provider:refresh', (_event, id) => refreshSingle(id));
  ipcMain.handle('app:local-sync', () => syncFromLocalApp());
  ipcMain.handle('auth:login', (_event, id) => id === 'antigravity' ? openAntigravity() : createLoginWindow(id));
  ipcMain.handle('settings:get', () => settings);
  ipcMain.handle('settings:update', (_event, patch) => updateSettings(patch));
  ipcMain.handle('app:open-provider', (_event, id) => {
    if (id === 'antigravity') return openAntigravity();
    if (PROVIDERS[id]) shell.openExternal(providerSourceUrl(id));
  });
  ipcMain.handle('widget:hide', () => {
    if (widgetWindow && !widgetWindow.isDestroyed()) widgetWindow.hide();
  });
  ipcMain.handle('widget:minimize', (event) => {
    if (fromWidget(event)) widgetWindow.minimize();
  });
  ipcMain.handle('widget:toggle-maximize', (event) => {
    if (!fromWidget(event)) return false;
    const shouldMaximize = !widgetWindow.isMaximized();
    if (shouldMaximize) widgetWindow.maximize();
    else widgetWindow.unmaximize();
    return shouldMaximize;
  });
  ipcMain.handle('widget:is-maximized', (event) => Boolean(fromWidget(event) && widgetWindow.isMaximized()));
  ipcMain.handle('app:quit', () => app.quit());

  app.on('activate', () => {
    if (widgetWindow && !widgetWindow.isDestroyed()) showWidgetWindow();
    else if (app.isReady()) createWidgetWindow();
  });
  app.on('window-all-closed', () => {
    // On macOS, clicking the Dock icon restores the widget. On Windows/Linux,
    // keep running only when the system tray icon is enabled so the user can reopen it.
    if (!IS_MAC && !(settings.showTray && monitorTray)) {
      app.quit();
    }
  });
  app.on('before-quit', () => {
    quitting = true;
    monitorTray?.destroy();
    clearInterval(refreshTimer);
    for (const timer of retryTimers.values()) clearTimeout(timer);
    for (const timer of resetTimers.values()) clearTimeout(timer);
    if (positionSaveTimer) {
      clearTimeout(positionSaveTimer);
      saveWindowPosition();
    }
    for (const id of scrapers.keys()) releaseScraper(id);
    if (loginWindow && !loginWindow.isDestroyed()) loginWindow.destroy();
  });
}
