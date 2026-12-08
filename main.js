const {
  app,
  BrowserWindow,
  WebContentsView,
  session,
  ipcMain,
  Menu,
  Tray,
  nativeImage,
  shell,
  dialog,
  screen
} = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { spawn } = require('child_process');

// ---------- Portable Mode Support ----------
// Prefer PORTABLE_EXECUTABLE_DIR so single-file portable builds detect portable.flag next to the outer exe
const exeDir =
  process.env.PORTABLE_EXECUTABLE_DIR ||
  (app.isPackaged ? path.dirname(app.getPath('exe')) : __dirname);
const portableFlagPath = path.join(exeDir, 'portable.flag');
if (fs.existsSync(portableFlagPath) || process.argv.includes('--portable')) {
  const portableDataDir = path.join(exeDir, 'data');
  fs.mkdirSync(portableDataDir, { recursive: true });
  app.setPath('userData', portableDataDir);
}

// ---------- Single Instance Lock ----------
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

// ---------- Constants & State ----------
const DEFAULT_HARK_URL = 'https://hark.com';
const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const AUTH_DOMAINS = [
  'hark.com',
  'auth.hark.com',
  'meta.com',
  'meta.ai',
  'facebook.com',
  'fbcdn.net',
  'instagram.com',
  'accounts.google.com',
  'appleid.apple.com',
  'login.microsoftonline.com'
];

let mainWindow = null;
let tray = null;
let isQuitting = false;

let sidebarWidth = 256;
const TOOLBAR_HEIGHT = 48;
let overlayActive = false;

let activeAccountId = null;
const accountViews = new Map(); // accountId -> WebContentsView
const popoutWindows = new Map(); // accountId -> BrowserWindow
const externalBrowserProcs = new Map(); // accountId -> ChildProcess
const proxyAuthMap = new Map(); // partition -> { username, password }
let saveBoundsTimer = null;

// ---------- Storage Helpers ----------
function getAccountsFile() {
  return path.join(app.getPath('userData'), 'accounts.json');
}

function getSettingsFile() {
  return path.join(app.getPath('userData'), 'settings.json');
}

function loadSettings() {
  const defaults = {
    defaultUrl: DEFAULT_HARK_URL,
    globalProxy: '',
    minimizeToTray: true,
    userAgent: DEFAULT_USER_AGENT,
    externalBrowserMode: true,
    browserPath: '',
    autoLaunch: false,
    sidebarCollapsed: false,
    lastActiveAccountId: '',
    windowBounds: null
  };
  try {
    const file = getSettingsFile();
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      return { ...defaults, ...parsed };
    }
  } catch (err) {
    console.error('Failed to load settings:', err);
  }
  return defaults;
}

function saveSettings(nextSettings) {
  const file = getSettingsFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(nextSettings, null, 2), 'utf8');
}

function loadAccounts() {
  try {
    const file = getAccountsFile();
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (err) {
    console.error('Failed to load accounts:', err);
  }
  // Seed two sample slots on first run so users can start logging in immediately
  const initial = [
    {
      id: generateId(),
      name: 'Hark 主账号',
      note: '主力日常使用',
      url: DEFAULT_HARK_URL,
      proxy: '',
      userAgent: '',
      color: '#6366f1',
      createdAt: Date.now()
    },
    {
      id: generateId(),
      name: 'Hark 备用账号 2',
      note: '备用额度账号',
      url: DEFAULT_HARK_URL,
      proxy: '',
      userAgent: '',
      color: '#10b981',
      createdAt: Date.now() + 1
    }
  ];
  saveAccounts(initial);
  return initial;
}

function saveAccounts(list) {
  const file = getAccountsFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(list, null, 2), 'utf8');
}

function generateId() {
  return crypto.randomBytes(6).toString('hex');
}

let settings = null;
let accounts = [];

function applyAutoLaunch(enabled) {
  if (!app.isPackaged) return;
  try {
    app.setLoginItemSettings({
      openAtLogin: Boolean(enabled),
      args: ['--hidden']
    });
  } catch (err) {
    console.error('Failed to apply login item settings:', err);
  }
}

// ---------- Proxy Helpers ----------
function parseProxyString(rawProxy) {
  const trimmed = (rawProxy || '').trim();
  if (!trimmed) return null;
  try {
    // Allow shorthand like 127.0.0.1:7890 -> http://127.0.0.1:7890
    const normalized = /^[a-zA-Z0-9+.-]+:\/\//.test(trimmed)
      ? trimmed
      : `http://${trimmed}`;
    const parsed = new URL(normalized);
    if (!parsed.hostname) return null;
    const protocol = parsed.protocol.replace(':', '').toLowerCase();
    const hostPort = `${parsed.hostname}${parsed.port ? ':' + parsed.port : ''}`;
    const rules = `${protocol}://${hostPort}`;
    const auth =
      parsed.username || parsed.password
        ? {
            username: decodeURIComponent(parsed.username),
            password: decodeURIComponent(parsed.password)
          }
        : null;
    return { proxyRules: rules, auth };
  } catch (err) {
    console.error('Invalid proxy string:', trimmed, err);
    return null;
  }
}

function stripProxyCredentials(rawProxy) {
  const trimmed = (rawProxy || '').trim();
  if (!trimmed) return '';
  const parsed = parseProxyString(trimmed);
  return parsed ? parsed.proxyRules : trimmed;
}

async function applyProxyToSession(ses, partition, accountProxy) {
  const effectiveProxy = (accountProxy || '').trim() || (settings.globalProxy || '').trim();
  const parsed = parseProxyString(effectiveProxy);
  if (parsed) {
    if (parsed.auth) {
      proxyAuthMap.set(partition, parsed.auth);
    } else {
      proxyAuthMap.delete(partition);
    }
    await ses.setProxy({
      proxyRules: parsed.proxyRules,
      proxyBypassRules: 'localhost,127.0.0.1,<local>'
    });
  } else {
    proxyAuthMap.delete(partition);
    await ses.setProxy({ mode: 'system' });
  }
}

// Handle HTTP/SOCKS proxy authentication seamlessly
app.on('login', (event, webContents, _details, authInfo, callback) => {
  if (!authInfo.isProxy) return;
  const ses = webContents.session;
  for (const [partition, creds] of proxyAuthMap.entries()) {
    if (session.fromPartition(partition) === ses) {
      event.preventDefault();
      callback(creds.username, creds.password);
      return;
    }
  }
});

// ---------- Domain Check for OAuth Popups ----------
function isAuthOrAllowedPopup(targetUrl, accountUrl) {
  try {
    const parsed = new URL(targetUrl);
    const host = parsed.hostname.toLowerCase();
    if (AUTH_DOMAINS.some((d) => host === d || host.endsWith('.' + d))) {
      return true;
    }
    if (accountUrl) {
      const accHost = new URL(accountUrl).hostname.toLowerCase();
      if (host === accHost || host.endsWith('.' + accHost)) return true;
    }
  } catch (_) {}
  return false;
}

// ---------- Account View & State Management ----------
function getPartition(accountId) {
  return `persist:hark_${accountId}`;
}

function notifyRenderer(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function getAllRunningIds() {
  return Array.from(
    new Set([...accountViews.keys(), ...popoutWindows.keys(), ...externalBrowserProcs.keys()])
  );
}

function getRunningStatePayload() {
  return {
    runningIds: getAllRunningIds(),
    embeddedIds: Array.from(accountViews.keys()),
    externalIds: Array.from(externalBrowserProcs.keys()),
    popoutIds: Array.from(popoutWindows.keys())
  };
}

function notifyRunningAccounts() {
  notifyRenderer('running-accounts-changed', getRunningStatePayload());
  rebuildTrayMenu();
}

function attachContextMenu(wc, parentWin) {
  wc.on('context-menu', (_e, params) => {
    const menuItems = [];
    if (params.selectionText) {
      menuItems.push({ role: 'copy', label: '复制' });
    }
    if (params.isEditable) {
      menuItems.push({ role: 'cut', label: '剪切' });
      menuItems.push({ role: 'paste', label: '粘贴' });
      menuItems.push({ role: 'selectAll', label: '全选' });
    }
    if (params.linkURL) {
      menuItems.push({
        label: '在默认浏览器打开链接',
        click: () => shell.openExternal(params.linkURL)
      });
    }
    if (menuItems.length > 0) menuItems.push({ type: 'separator' });
    menuItems.push(
      { label: '刷新页面', click: () => wc.reload() },
      { label: '打开开发者工具', click: () => wc.openDevTools({ mode: 'detach' }) }
    );
    Menu.buildFromTemplate(menuItems).popup({ window: parentWin || mainWindow });
  });
}

function computeViewBounds() {
  if (!mainWindow || mainWindow.isDestroyed() || overlayActive) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  const { width, height } = mainWindow.getContentBounds();
  const viewWidth = Math.max(0, width - sidebarWidth);
  const viewHeight = Math.max(0, height - TOOLBAR_HEIGHT);
  return {
    x: sidebarWidth,
    y: TOOLBAR_HEIGHT,
    width: viewWidth,
    height: viewHeight
  };
}

function updateActiveViewBounds() {
  if (!activeAccountId) return;
  const view = accountViews.get(activeAccountId);
  if (!view) return;
  view.setBounds(computeViewBounds());
}

async function ensureAccountView(account) {
  if (accountViews.has(account.id)) {
    return accountViews.get(account.id);
  }

  const partition = getPartition(account.id);
  const ses = session.fromPartition(partition);
  const ua = (account.userAgent || '').trim() || settings.userAgent || DEFAULT_USER_AGENT;
  ses.setUserAgent(ua);
  await applyProxyToSession(ses, partition, account.proxy);

  const view = new WebContentsView({
    webPreferences: {
      partition,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true
    }
  });

  const wc = view.webContents;
  wc.setUserAgent(ua);

  // Handle OAuth / Meta / Google login popups inside the SAME isolated partition
  wc.setWindowOpenHandler(({ url }) => {
    if (isAuthOrAllowedPopup(url, account.url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 520,
          height: 680,
          parent: mainWindow,
          autoHideMenuBar: true,
          title: `${account.name} - 登录验证`,
          webPreferences: {
            partition,
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true
          }
        }
      };
    }
    shell.openExternal(url);
    return { action: 'deny' };
  });

  // Sync navigation state to toolbar
  const sendNavState = () => {
    if (activeAccountId !== account.id) return;
    notifyRenderer('nav-state-changed', {
      accountId: account.id,
      url: wc.getURL(),
      title: wc.getTitle(),
      canGoBack: wc.canGoBack(),
      canGoForward: wc.canGoForward(),
      isLoading: wc.isLoading(),
      zoomFactor: wc.getZoomFactor()
    });
  };

  // Forward global app shortcuts even when focus is inside the embedded web page
  wc.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || !input.control || input.shift || input.alt || input.meta) {
      return;
    }
    const key = (input.key || '').toLowerCase();
    if (key >= '1' && key <= '9') {
      event.preventDefault();
      notifyRenderer('shortcut-triggered', { type: 'switch', index: Number(key) - 1 });
    } else if (key === 'n') {
      event.preventDefault();
      notifyRenderer('shortcut-triggered', { type: 'new-account' });
    } else if (key === 'r') {
      event.preventDefault();
      wc.reload();
    }
  });

  wc.on('did-start-loading', sendNavState);
  wc.on('did-stop-loading', sendNavState);
  wc.on('did-navigate', sendNavState);
  wc.on('did-navigate-in-page', sendNavState);
  wc.on('page-title-updated', (_e, title) => {
    notifyRenderer('account-title-updated', { accountId: account.id, title });
    sendNavState();
  });

  wc.on('did-fail-load', (_e, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode === -3) return; // Ignore aborted loads
    notifyRenderer('account-load-error', {
      accountId: account.id,
      errorCode,
      errorDescription,
      url: validatedURL
    });
  });

  attachContextMenu(wc, mainWindow);

  accountViews.set(account.id, view);
  const targetUrl = (account.url || '').trim() || settings.defaultUrl || DEFAULT_HARK_URL;
  wc.loadURL(targetUrl).catch((err) => console.error('loadURL error:', err));

  notifyRunningAccounts();
  return view;
}

async function switchToAccount(accountId) {
  const account = accounts.find((a) => a.id === accountId);
  if (!account || !mainWindow || mainWindow.isDestroyed()) return null;

  // Hide current active view without destroying its session/process
  if (activeAccountId && accountViews.has(activeAccountId)) {
    const prevView = accountViews.get(activeAccountId);
    try {
      mainWindow.contentView.removeChildView(prevView);
    } catch (_) {}
  }

  activeAccountId = account.id;
  const view = await ensureAccountView(account);
  mainWindow.contentView.addChildView(view);
  view.setBounds(computeViewBounds());

  const wc = view.webContents;
  notifyRenderer('nav-state-changed', {
    accountId: account.id,
    url: wc.getURL() || account.url,
    title: wc.getTitle() || account.name,
    canGoBack: wc.canGoBack(),
    canGoForward: wc.canGoForward(),
    isLoading: wc.isLoading(),
    zoomFactor: wc.getZoomFactor()
  });

  return { ok: true, accountId: account.id };
}

function detachActiveView() {
  if (activeAccountId && accountViews.has(activeAccountId) && mainWindow && !mainWindow.isDestroyed()) {
    try {
      mainWindow.contentView.removeChildView(accountViews.get(activeAccountId));
    } catch (_) {}
  }
  activeAccountId = null;
}

function destroyAccountView(accountId) {
  const view = accountViews.get(accountId);
  if (view) {
    if (mainWindow && !mainWindow.isDestroyed()) {
      try {
        mainWindow.contentView.removeChildView(view);
      } catch (_) {}
    }
    try {
      view.webContents.close();
    } catch (_) {}
    accountViews.delete(accountId);
  }
  const pop = popoutWindows.get(accountId);
  if (pop && !pop.isDestroyed()) {
    pop.close();
  }
  popoutWindows.delete(accountId);
  const extProc = externalBrowserProcs.get(accountId);
  if (extProc && !extProc.killed) {
    try {
      extProc.kill();
    } catch (_) {}
  }
  externalBrowserProcs.delete(accountId);
  notifyRunningAccounts();
}

function findSystemBrowser(customPath) {
  const candidates = [
    (customPath || '').trim(),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Google\\Chrome\\Application\\chrome.exe'),
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Google\\Chrome\\Application\\chrome.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Microsoft\\Edge\\Application\\msedge.exe'),
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft\\Edge\\Application\\msedge.exe')
  ].filter(Boolean);

  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function getExternalProfileDir(accountId) {
  return path.join(app.getPath('userData'), 'browser-profiles', accountId);
}

async function openInExternalBrowser(accountId) {
  const account = accounts.find((a) => a.id === accountId);
  if (!account) return { ok: false, error: '未找到该账号' };

  const browserExe = findSystemBrowser(settings.browserPath);
  if (!browserExe) {
    return { ok: false, error: '未检测到本机 Chrome 或 Edge 浏览器，请在全局设置中指定浏览器路径' };
  }

  const profileDir = getExternalProfileDir(account.id);
  fs.mkdirSync(profileDir, { recursive: true });

  const targetUrl = (account.url || '').trim() || settings.defaultUrl || DEFAULT_HARK_URL;
  const args = [
    `--user-data-dir=${profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--new-window'
  ];

  const effectiveProxy = (account.proxy || '').trim() || (settings.globalProxy || '').trim();
  const parsedProxy = parseProxyString(effectiveProxy);
  if (parsedProxy && parsedProxy.proxyRules) {
    args.push(`--proxy-server=${parsedProxy.proxyRules}`);
  }

  args.push(targetUrl);

  try {
    const existing = externalBrowserProcs.get(account.id);
    const hasLiveProc = Boolean(existing && !existing.killed && existing.exitCode === null);

    const child = spawn(browserExe, args, {
      detached: true,
      stdio: 'ignore'
    });

    // Keep tracking original main process if one is already alive so a fast-exiting launcher doesn't clear online status
    if (!hasLiveProc) {
      externalBrowserProcs.set(account.id, child);
      notifyRunningAccounts();
      child.on('exit', () => {
        if (externalBrowserProcs.get(account.id) === child) {
          externalBrowserProcs.delete(account.id);
          notifyRunningAccounts();
        }
      });
    }

    child.unref();
    const browserName = path.basename(browserExe).toLowerCase().includes('chrome') ? 'Chrome' : 'Edge';
    return {
      ok: true,
      browserName,
      profileDir,
      proxyAuthWarning: Boolean(parsedProxy && parsedProxy.auth)
    };
  } catch (err) {
    return { ok: false, error: `启动独立浏览器失败：${err.message}` };
  }
}

async function openPopoutWindow(accountId) {
  const account = accounts.find((a) => a.id === accountId);
  if (!account) return { ok: false, error: '未找到该账号' };

  const existing = popoutWindows.get(accountId);
  if (existing && !existing.isDestroyed()) {
    existing.focus();
    return { ok: true };
  }

  const partition = getPartition(account.id);
  const ses = session.fromPartition(partition);
  const ua = (account.userAgent || '').trim() || settings.userAgent || DEFAULT_USER_AGENT;
  ses.setUserAgent(ua);
  await applyProxyToSession(ses, partition, account.proxy);

  const win = new BrowserWindow({
    width: 1180,
    height: 820,
    title: `${account.name} — Hark 独立窗口`,
    icon: path.join(__dirname, 'assets', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      partition,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  win.webContents.setUserAgent(ua);
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isAuthOrAllowedPopup(url, account.url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 520,
          height: 680,
          parent: win,
          autoHideMenuBar: true,
          webPreferences: {
            partition,
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true
          }
        }
      };
    }
    shell.openExternal(url);
    return { action: 'deny' };
  });

  attachContextMenu(win.webContents, win);

  const targetUrl = (account.url || '').trim() || settings.defaultUrl || DEFAULT_HARK_URL;
  win.loadURL(targetUrl).catch((err) => console.error('Popout loadURL error:', err));
  win.on('closed', () => {
    popoutWindows.delete(accountId);
    notifyRunningAccounts();
  });
  popoutWindows.set(accountId, win);
  notifyRunningAccounts();
  return { ok: true };
}

// ---------- Main Window & Tray ----------
function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function buildAccountTrayItem(acc, runningSet) {
  const isRunning = runningSet.has(acc.id);
  return {
    label: `${isRunning ? '● ' : '○ '}${acc.name}`,
    click: () => {
      showMainWindow();
      notifyRenderer('tray-select-account', acc.id);
    }
  };
}

function rebuildTrayMenu() {
  if (!tray) return;
  const runningSet = new Set(getAllRunningIds());
  const template = [];

  if (accounts.length > 0) {
    const primaryAccounts = accounts.slice(0, 15);
    for (const acc of primaryAccounts) {
      template.push(buildAccountTrayItem(acc, runningSet));
    }
    if (accounts.length > 15) {
      template.push({
        label: `更多账号 (${accounts.length - 15})`,
        submenu: accounts.slice(15).map((acc) => buildAccountTrayItem(acc, runningSet))
      });
    }
    template.push({ type: 'separator' });
    template.push({
      label: '全部启动',
      click: () => {
        showMainWindow();
        notifyRenderer('tray-launch-all');
      }
    });
    template.push({ type: 'separator' });
  }

  template.push(
    {
      label: '显示主窗口',
      click: () => showMainWindow()
    },
    { type: 'separator' },
    {
      label: '退出程序',
      click: () => {
        isQuitting = true;
        app.quit();
      }
    }
  );

  tray.setContextMenu(Menu.buildFromTemplate(template));
  tray.setToolTip(`Hark 多账号工作台（在线 ${runningSet.size} / 共 ${accounts.length}）`);
}

function createTray() {
  const iconPath = path.join(__dirname, 'assets', 'icon.png');
  const icon = nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 });
  tray = new Tray(icon);
  rebuildTrayMenu();
  tray.on('double-click', () => showMainWindow());
}

function isBoundsVisible(bounds) {
  if (!bounds || typeof bounds.width !== 'number' || typeof bounds.height !== 'number') {
    return false;
  }
  if (bounds.width < 400 || bounds.height < 300) return false;
  if (typeof bounds.x !== 'number' || typeof bounds.y !== 'number') return true;

  const displays = screen.getAllDisplays();
  const centerX = bounds.x + bounds.width / 2;
  const centerY = bounds.y + bounds.height / 2;
  return displays.some((d) => {
    const wa = d.workArea;
    return (
      centerX >= wa.x &&
      centerX <= wa.x + wa.width &&
      centerY >= wa.y &&
      centerY <= wa.y + wa.height
    );
  });
}

function persistWindowBoundsNow() {
  if (!mainWindow || mainWindow.isDestroyed() || !settings) return;
  const normal = mainWindow.getNormalBounds();
  settings.windowBounds = {
    x: normal.x,
    y: normal.y,
    width: normal.width,
    height: normal.height,
    isMaximized: mainWindow.isMaximized()
  };
  saveSettings(settings);
}

function schedulePersistWindowBounds() {
  if (saveBoundsTimer) clearTimeout(saveBoundsTimer);
  saveBoundsTimer = setTimeout(() => {
    saveBoundsTimer = null;
    persistWindowBoundsNow();
  }, 300);
}

function createMainWindow() {
  const startHidden = process.argv.includes('--hidden');
  const savedBounds = isBoundsVisible(settings.windowBounds) ? settings.windowBounds : null;
  sidebarWidth = settings.sidebarCollapsed ? 68 : 256;

  const winOptions = {
    width: savedBounds ? savedBounds.width : 1380,
    height: savedBounds ? savedBounds.height : 880,
    minWidth: 960,
    minHeight: 620,
    show: !startHidden,
    title: 'Hark 多账号工作台',
    icon: path.join(__dirname, 'assets', 'icon.png'),
    backgroundColor: '#0f172a',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  };

  if (savedBounds && typeof savedBounds.x === 'number' && typeof savedBounds.y === 'number') {
    winOptions.x = savedBounds.x;
    winOptions.y = savedBounds.y;
  }

  mainWindow = new BrowserWindow(winOptions);

  if (!startHidden && savedBounds && savedBounds.isMaximized) {
    mainWindow.maximize();
  }

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  mainWindow.on('resize', () => {
    updateActiveViewBounds();
    schedulePersistWindowBounds();
  });

  mainWindow.on('move', () => {
    schedulePersistWindowBounds();
  });

  mainWindow.on('maximize', () => {
    setTimeout(updateActiveViewBounds, 50);
    schedulePersistWindowBounds();
  });

  mainWindow.on('unmaximize', () => {
    setTimeout(updateActiveViewBounds, 50);
    schedulePersistWindowBounds();
  });

  mainWindow.on('close', (event) => {
    persistWindowBoundsNow();
    if (!isQuitting && settings.minimizeToTray) {
      event.preventDefault();
      mainWindow.hide();
    }
  });
}

// ---------- IPC Handlers ----------
function registerIpcHandlers() {
  ipcMain.handle('get-initial-state', () => ({
    accounts,
    settings,
    activeAccountId,
    runningAccountIds: getAllRunningIds(),
    embeddedAccountIds: Array.from(accountViews.keys()),
    externalAccountIds: Array.from(externalBrowserProcs.keys()),
    popoutAccountIds: Array.from(popoutWindows.keys()),
    dataPath: app.getPath('userData'),
    isPackaged: app.isPackaged,
    version: app.getVersion(),
    detectedBrowserPath: findSystemBrowser('')
  }));

  ipcMain.handle('switch-account', async (_e, accountId) => {
    return await switchToAccount(accountId);
  });

  ipcMain.handle('detach-active-view', () => {
    detachActiveView();
    return { ok: true };
  });

  ipcMain.handle('launch-all-accounts', async () => {
    if (settings.externalBrowserMode) {
      const results = [];
      for (const acc of accounts) {
        const res = await openInExternalBrowser(acc.id);
        results.push(res);
      }
      const failed = results.find((r) => !r.ok);
      if (failed) {
        return { ok: false, error: failed.error };
      }
      return { ok: true, count: accounts.length, external: true };
    }
    for (const acc of accounts) {
      await ensureAccountView(acc);
    }
    if (!activeAccountId && accounts.length > 0) {
      await switchToAccount(accounts[0].id);
    }
    return { ok: true, count: accounts.length, external: false };
  });

  ipcMain.handle('add-account', async (_e, payload) => {
    const newAcc = {
      id: generateId(),
      name: (payload.name || '').trim() || `Hark 账号 ${accounts.length + 1}`,
      note: (payload.note || '').trim(),
      url: (payload.url || '').trim() || settings.defaultUrl || DEFAULT_HARK_URL,
      proxy: (payload.proxy || '').trim(),
      userAgent: (payload.userAgent || '').trim(),
      color: payload.color || '#6366f1',
      createdAt: Date.now()
    };
    accounts.push(newAcc);
    saveAccounts(accounts);
    rebuildTrayMenu();
    return { ok: true, account: newAcc, accounts };
  });

  ipcMain.handle('update-account', async (_e, payload) => {
    const idx = accounts.findIndex((a) => a.id === payload.id);
    if (idx === -1) return { ok: false, error: '账号不存在' };

    const updated = {
      ...accounts[idx],
      name: (payload.name || '').trim() || accounts[idx].name,
      note: (payload.note || '').trim(),
      url: (payload.url || '').trim() || settings.defaultUrl || DEFAULT_HARK_URL,
      proxy: (payload.proxy || '').trim(),
      userAgent: (payload.userAgent || '').trim(),
      color: payload.color || accounts[idx].color
    };
    accounts[idx] = updated;
    saveAccounts(accounts);
    rebuildTrayMenu();

    // Apply proxy / UA updates immediately to running sessions
    const partition = getPartition(updated.id);
    const ses = session.fromPartition(partition);
    const ua = updated.userAgent || settings.userAgent || DEFAULT_USER_AGENT;
    ses.setUserAgent(ua);
    await applyProxyToSession(ses, partition, updated.proxy);
    if (accountViews.has(updated.id)) {
      accountViews.get(updated.id).webContents.setUserAgent(ua);
    }
    const pop = popoutWindows.get(updated.id);
    if (pop && !pop.isDestroyed()) {
      pop.webContents.setUserAgent(ua);
    }

    return { ok: true, account: updated, accounts };
  });

  ipcMain.handle('move-account', (_e, { accountId, direction }) => {
    const idx = accounts.findIndex((a) => a.id === accountId);
    if (idx === -1) return { ok: false, error: '账号不存在' };
    const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= accounts.length) {
      return { ok: false, error: '已到达边界' };
    }
    const [moved] = accounts.splice(idx, 1);
    accounts.splice(targetIdx, 0, moved);
    saveAccounts(accounts);
    rebuildTrayMenu();
    return { ok: true, accounts };
  });

  ipcMain.handle('delete-account', async (_e, accountId) => {
    const idx = accounts.findIndex((a) => a.id === accountId);
    if (idx === -1) return { ok: false, error: '账号不存在' };

    if (activeAccountId === accountId) {
      detachActiveView();
    }
    destroyAccountView(accountId);

    // Clear isolated session data for deleted account
    try {
      const ses = session.fromPartition(getPartition(accountId));
      await ses.clearStorageData();
      await ses.clearCache();
      const profileDir = getExternalProfileDir(accountId);
      if (fs.existsSync(profileDir)) {
        fs.rmSync(profileDir, { recursive: true, force: true });
      }
    } catch (err) {
      console.error('Failed to clear deleted account storage:', err);
    }

    accounts.splice(idx, 1);
    if (settings.lastActiveAccountId === accountId) {
      settings.lastActiveAccountId = '';
      saveSettings(settings);
    }
    saveAccounts(accounts);
    rebuildTrayMenu();
    return { ok: true, accounts };
  });

  ipcMain.handle('stop-account', (_e, accountId) => {
    if (activeAccountId === accountId) {
      detachActiveView();
    }
    destroyAccountView(accountId);
    return { ok: true, ...getRunningStatePayload() };
  });

  ipcMain.handle('clear-account-session', async (_e, accountId) => {
    const account = accounts.find((a) => a.id === accountId);
    if (!account) return { ok: false, error: '账号不存在' };
    const ses = session.fromPartition(getPartition(accountId));
    await ses.clearStorageData();
    await ses.clearCache();
    try {
      const profileDir = getExternalProfileDir(accountId);
      if (fs.existsSync(profileDir)) {
        fs.rmSync(profileDir, { recursive: true, force: true });
      }
    } catch (_) {}
    if (accountViews.has(accountId)) {
      const targetUrl = account.url || settings.defaultUrl || DEFAULT_HARK_URL;
      await accountViews.get(accountId).webContents.loadURL(targetUrl);
    }
    return { ok: true };
  });

  ipcMain.handle('open-popout', async (_e, accountId) => {
    return await openPopoutWindow(accountId);
  });

  ipcMain.handle('open-external-browser', async (_e, accountId) => {
    return await openInExternalBrowser(accountId);
  });

  ipcMain.handle('open-profile-folder', (_e, accountId) => {
    const profileDir = getExternalProfileDir(accountId);
    fs.mkdirSync(profileDir, { recursive: true });
    shell.openPath(profileDir);
    return { ok: true, profileDir };
  });

  ipcMain.handle('detect-browser', () => {
    return {
      path: findSystemBrowser(settings.browserPath),
      detectedDefault: findSystemBrowser('')
    };
  });

  ipcMain.handle('pick-browser-path', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
      title: '选择独立浏览器可执行文件',
      filters: [{ name: '可执行程序 (*.exe)', extensions: ['exe'] }],
      properties: ['openFile']
    });
    if (canceled || !filePaths || filePaths.length === 0) {
      return { ok: false, canceled: true };
    }
    return { ok: true, filePath: filePaths[0] };
  });

  ipcMain.handle('test-proxy', async (_e, rawProxy) => {
    const trimmed = (rawProxy || '').trim();
    const parsed = trimmed ? parseProxyString(trimmed) : null;
    if (trimmed && !parsed) {
      return {
        ok: false,
        error: '代理格式不正确，示例：http://127.0.0.1:7890 或 socks5://user:pass@ip:port'
      };
    }

    const tempPartition = `temp_proxy_test_${generateId()}`;
    const ses = session.fromPartition(tempPartition);
    const startedAt = Date.now();

    try {
      if (parsed) {
        if (parsed.auth) {
          proxyAuthMap.set(tempPartition, parsed.auth);
        }
        await ses.setProxy({
          proxyRules: parsed.proxyRules,
          proxyBypassRules: 'localhost,127.0.0.1,<local>'
        });
      } else {
        await ses.setProxy({ mode: 'system' });
      }

      const resp = await ses.fetch(settings.defaultUrl || DEFAULT_HARK_URL, {
        method: 'HEAD',
        signal: AbortSignal.timeout(8000)
      });

      return {
        ok: true,
        status: resp.status,
        latencyMs: Date.now() - startedAt,
        mode: parsed ? parsed.proxyRules : '系统代理/直连'
      };
    } catch (err) {
      return {
        ok: false,
        error: err && err.message ? err.message : '连接超时或代理不可用'
      };
    } finally {
      proxyAuthMap.delete(tempPartition);
      ses.clearStorageData().catch(() => {});
      ses.clearCache().catch(() => {});
    }
  });

  // Navigation controls for active view
  ipcMain.handle('nav-action', (_e, { action, value }) => {
    if (!activeAccountId || !accountViews.has(activeAccountId)) return { ok: false };
    const wc = accountViews.get(activeAccountId).webContents;
    const acc = accounts.find((a) => a.id === activeAccountId);
    switch (action) {
      case 'back':
        if (wc.canGoBack()) wc.goBack();
        break;
      case 'forward':
        if (wc.canGoForward()) wc.goForward();
        break;
      case 'reload':
        wc.reload();
        break;
      case 'home':
        wc.loadURL((acc && acc.url) || settings.defaultUrl || DEFAULT_HARK_URL);
        break;
      case 'goto':
        if (value) {
          const url = /^https?:\/\//i.test(value) ? value : `https://${value}`;
          wc.loadURL(url);
        }
        break;
      case 'zoom-in':
        wc.setZoomFactor(Math.min(2.0, +(wc.getZoomFactor() + 0.1).toFixed(2)));
        break;
      case 'zoom-out':
        wc.setZoomFactor(Math.max(0.5, +(wc.getZoomFactor() - 0.1).toFixed(2)));
        break;
      case 'zoom-reset':
        wc.setZoomFactor(1.0);
        break;
      case 'devtools':
        wc.openDevTools({ mode: 'detach' });
        break;
      default:
        break;
    }
    return { ok: true, zoomFactor: wc.getZoomFactor() };
  });

  // Layout & modal overlay visibility (prevents WebContentsView from covering HTML modals)
  ipcMain.handle('set-overlay-active', (_e, active) => {
    overlayActive = Boolean(active);
    updateActiveViewBounds();
    return { ok: true };
  });

  ipcMain.handle('set-sidebar-width', (_e, width) => {
    sidebarWidth = Number(width) || 256;
    updateActiveViewBounds();
    return { ok: true };
  });

  // Global settings
  ipcMain.handle('save-settings', async (_e, newSettings) => {
    settings = { ...settings, ...newSettings };
    saveSettings(settings);
    applyAutoLaunch(settings.autoLaunch);

    // Re-apply proxy & UA immediately to all active account sessions and popout windows
    for (const acc of accounts) {
      const partition = getPartition(acc.id);
      const ses = session.fromPartition(partition);
      const ua = (acc.userAgent || '').trim() || settings.userAgent || DEFAULT_USER_AGENT;
      ses.setUserAgent(ua);
      if (accountViews.has(acc.id) || popoutWindows.has(acc.id)) {
        await applyProxyToSession(ses, partition, acc.proxy);
      }
      if (accountViews.has(acc.id)) {
        accountViews.get(acc.id).webContents.setUserAgent(ua);
      }
      const pop = popoutWindows.get(acc.id);
      if (pop && !pop.isDestroyed()) {
        pop.webContents.setUserAgent(ua);
      }
    }

    rebuildTrayMenu();
    return { ok: true, settings };
  });

  ipcMain.handle('open-data-folder', () => {
    shell.openPath(app.getPath('userData'));
    return { ok: true };
  });

  // Export / Import account configurations (JSON)
  ipcMain.handle('export-accounts', async (_e, options = {}) => {
    const stripProxyAuth = Boolean(options && options.stripProxyAuth);
    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
      title: '导出账号列表配置',
      defaultPath: 'hark-accounts-backup.json',
      filters: [{ name: 'JSON 配置文件', extensions: ['json'] }]
    });
    if (canceled || !filePath) return { ok: false, canceled: true };

    const exportAccounts = stripProxyAuth
      ? accounts.map((acc) => ({
          ...acc,
          proxy: stripProxyCredentials(acc.proxy)
        }))
      : accounts;
    const exportSettings = stripProxyAuth
      ? {
          ...settings,
          globalProxy: stripProxyCredentials(settings.globalProxy)
        }
      : settings;

    fs.writeFileSync(
      filePath,
      JSON.stringify({ accounts: exportAccounts, settings: exportSettings }, null, 2),
      'utf8'
    );
    return { ok: true, filePath, stripped: stripProxyAuth };
  });

  ipcMain.handle('import-accounts', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
      title: '导入账号列表配置',
      filters: [{ name: 'JSON 配置文件', extensions: ['json'] }],
      properties: ['openFile']
    });
    if (canceled || !filePaths || filePaths.length === 0) return { ok: false, canceled: true };
    try {
      const raw = JSON.parse(fs.readFileSync(filePaths[0], 'utf8'));
      const incoming = Array.isArray(raw) ? raw : raw.accounts;
      if (!Array.isArray(incoming)) return { ok: false, error: '配置文件格式不正确' };

      const existingIds = new Set(accounts.map((a) => a.id));
      let added = 0;
      for (const item of incoming) {
        if (!item || !item.name) continue;
        const id = item.id && !existingIds.has(item.id) ? item.id : generateId();
        existingIds.add(id);
        accounts.push({
          id,
          name: String(item.name).trim(),
          note: String(item.note || '').trim(),
          url: String(item.url || settings.defaultUrl || DEFAULT_HARK_URL).trim(),
          proxy: String(item.proxy || '').trim(),
          userAgent: String(item.userAgent || '').trim(),
          color: item.color || '#6366f1',
          createdAt: item.createdAt || Date.now()
        });
        added++;
      }
      saveAccounts(accounts);
      rebuildTrayMenu();
      return { ok: true, added, accounts };
    } catch (err) {
      return { ok: false, error: `解析失败：${err.message}` };
    }
  });
}

// ---------- App Lifecycle ----------
app.on('second-instance', () => {
  showMainWindow();
});

app.whenReady().then(() => {
  settings = loadSettings();
  accounts = loadAccounts();
  applyAutoLaunch(settings.autoLaunch);
  registerIpcHandlers();
  createMainWindow();
  createTray();
});

app.on('before-quit', () => {
  isQuitting = true;
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
