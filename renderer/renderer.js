const state = {
  accounts: [],
  settings: {},
  activeAccountId: null,
  runningIds: new Set(),
  embeddedIds: new Set(),
  externalIds: new Set(),
  popoutIds: new Set(),
  searchQuery: '',
  sidebarCollapsed: false,
  selectedColor: '#6366f1',
  dataPath: '',
  isPackaged: true,
  version: '1.1.0',
  detectedBrowserPath: '',
  viewOverrideMode: null // 'embedded' when temporarily viewing embedded from external mode
};

// ---------- DOM Elements ----------
const sidebarEl = document.getElementById('sidebar');
const accountListEl = document.getElementById('account-list');
const searchInputEl = document.getElementById('search-input');
const runningCountBadgeEl = document.getElementById('running-count-badge');

const btnToggleSidebar = document.getElementById('btn-toggle-sidebar');
const btnAddAccount = document.getElementById('btn-add-account');
const btnLaunchAll = document.getElementById('btn-launch-all');
const btnSettings = document.getElementById('btn-settings');
const modeBtnExternal = document.getElementById('mode-btn-external');
const modeBtnEmbedded = document.getElementById('mode-btn-embedded');

const btnBack = document.getElementById('btn-back');
const btnForward = document.getElementById('btn-forward');
const btnReload = document.getElementById('btn-reload');
const btnHome = document.getElementById('btn-home');
const btnZoomOut = document.getElementById('btn-zoom-out');
const btnZoomReset = document.getElementById('btn-zoom-reset');
const btnZoomIn = document.getElementById('btn-zoom-in');
const btnExternalBrowser = document.getElementById('btn-external-browser');
const btnPopout = document.getElementById('btn-popout');
const btnClearSession = document.getElementById('btn-clear-session');
const btnDevtools = document.getElementById('btn-devtools');

const urlInputEl = document.getElementById('url-input');
const activeAccountPillEl = document.getElementById('active-account-pill');
const loadingSpinnerEl = document.getElementById('loading-spinner');

const emptyStageEl = document.getElementById('empty-stage');
const externalStageEl = document.getElementById('external-stage');
const errorStageEl = document.getElementById('error-stage');

const extAvatarEl = document.getElementById('ext-avatar');
const extNameEl = document.getElementById('ext-name');
const extStatusBadgeEl = document.getElementById('ext-status-badge');
const extNoteEl = document.getElementById('ext-note');
const extUrlEl = document.getElementById('ext-url');
const extProxyEl = document.getElementById('ext-proxy');

const btnExtLaunch = document.getElementById('btn-ext-launch');
const btnExtSwitchEmbedded = document.getElementById('btn-ext-switch-embedded');
const btnExtPopout = document.getElementById('btn-ext-popout');
const btnExtOpenProfile = document.getElementById('btn-ext-open-profile');
const btnExtClearSession = document.getElementById('btn-ext-clear-session');

const errTitleEl = document.getElementById('err-title');
const errDescEl = document.getElementById('err-desc');
const errUrlEl = document.getElementById('err-url');
const btnErrRetry = document.getElementById('btn-err-retry');
const btnErrSettings = document.getElementById('btn-err-settings');
const btnErrExternal = document.getElementById('btn-err-external');

const btnWelcomeStart = document.getElementById('btn-welcome-start');
const btnWelcomeAdd = document.getElementById('btn-welcome-add');

const accountModalEl = document.getElementById('account-modal');
const accountModalTitleEl = document.getElementById('account-modal-title');
const accountFormEl = document.getElementById('account-form');
const settingsModalEl = document.getElementById('settings-modal');
const settingsFormEl = document.getElementById('settings-form');
const toastContainerEl = document.getElementById('toast-container');

const accProxyInputEl = document.getElementById('acc-proxy');
const accProxyResultEl = document.getElementById('acc-proxy-result');
const accProxyAuthHintEl = document.getElementById('acc-proxy-auth-hint');
const btnTestAccProxy = document.getElementById('btn-test-acc-proxy');

const setGlobalProxyInputEl = document.getElementById('set-global-proxy');
const globalProxyResultEl = document.getElementById('global-proxy-result');
const btnTestGlobalProxy = document.getElementById('btn-test-global-proxy');
const btnPickBrowser = document.getElementById('btn-pick-browser');
const btnDetectBrowser = document.getElementById('btn-detect-browser');
const detectedBrowserHintEl = document.getElementById('detected-browser-hint');
const appVersionBadgeEl = document.getElementById('app-version-badge');
const autoLaunchDevHintEl = document.getElementById('auto-launch-dev-hint');

// ---------- Utilities ----------
function showToast(message, type = 'info') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  toastContainerEl.appendChild(el);
  setTimeout(() => el.remove(), 3400);
}

function syncOverlayState() {
  const modalOpen =
    !accountModalEl.classList.contains('hidden') ||
    !settingsModalEl.classList.contains('hidden');
  const errorOpen = !errorStageEl.classList.contains('hidden');
  window.harkAPI.setOverlayActive(modalOpen || errorOpen);
}

function openModal(modalEl) {
  modalEl.classList.remove('hidden');
  syncOverlayState();
}

function closeModal(modalEl) {
  modalEl.classList.add('hidden');
  syncOverlayState();
}

function showStage(stageName) {
  emptyStageEl.classList.toggle('hidden', stageName !== 'empty');
  externalStageEl.classList.toggle('hidden', stageName !== 'external');
  if (stageName !== 'error') {
    errorStageEl.classList.add('hidden');
  }
  syncOverlayState();
}

function setToolbarMode(mode, account = null) {
  // mode: 'none' | 'external' | 'embedded'
  const isEmbedded = mode === 'embedded';
  const hasAccount = mode !== 'none' && Boolean(account);

  [btnReload, btnHome, btnZoomOut, btnZoomReset, btnZoomIn, btnDevtools, urlInputEl].forEach(
    (el) => {
      el.disabled = !isEmbedded;
    }
  );
  [btnExternalBrowser, btnPopout, btnClearSession].forEach((el) => {
    el.disabled = !hasAccount;
  });

  if (!isEmbedded) {
    btnBack.disabled = true;
    btnForward.disabled = true;
    btnZoomReset.textContent = '100%';
    loadingSpinnerEl.classList.add('hidden');
    if (hasAccount) {
      urlInputEl.value = account.url || state.settings.defaultUrl || 'https://hark.com';
    } else {
      urlInputEl.value = '';
    }
  }

  if (hasAccount) {
    activeAccountPillEl.textContent = account.name;
    activeAccountPillEl.style.background = account.color || '#6366f1';
    activeAccountPillEl.classList.remove('hidden');
  } else {
    activeAccountPillEl.classList.add('hidden');
  }
}

function renderModeSwitch() {
  const isExternal = Boolean(state.settings.externalBrowserMode);
  modeBtnExternal.classList.toggle('active', isExternal);
  modeBtnEmbedded.classList.toggle('active', !isExternal);
}

function updateExternalStageCard(acc) {
  if (!acc) return;
  extAvatarEl.textContent = (acc.name || 'H').slice(0, 1).toUpperCase();
  extAvatarEl.style.background = acc.color || '#6366f1';
  extNameEl.textContent = acc.name;
  extNoteEl.textContent = acc.note || '未填写备注';
  extUrlEl.textContent = acc.url || state.settings.defaultUrl || 'https://hark.com';
  extProxyEl.textContent =
    acc.proxy ||
    (state.settings.globalProxy ? `全局：${state.settings.globalProxy}` : '跟随 Windows 系统代理');

  const isRunning = state.runningIds.has(acc.id);
  extStatusBadgeEl.textContent = isRunning ? '运行中' : '未启动';
  extStatusBadgeEl.classList.toggle('online', isRunning);
}

function applyRunningPayload(payload) {
  if (Array.isArray(payload)) {
    state.runningIds = new Set(payload);
    return;
  }
  if (payload && typeof payload === 'object') {
    state.runningIds = new Set(payload.runningIds || []);
    state.embeddedIds = new Set(payload.embeddedIds || []);
    state.externalIds = new Set(payload.externalIds || []);
    state.popoutIds = new Set(payload.popoutIds || []);
  }
}

// ---------- Rendering ----------
function renderAccounts() {
  const q = state.searchQuery.trim().toLowerCase();
  const filtered = state.accounts.filter((a) => {
    if (!q) return true;
    return (
      a.name.toLowerCase().includes(q) ||
      (a.note || '').toLowerCase().includes(q) ||
      (a.proxy || '').toLowerCase().includes(q)
    );
  });

  accountListEl.innerHTML = '';

  if (filtered.length === 0) {
    const empty = document.createElement('div');
    empty.style.cssText = 'text-align:center;color:#64748b;padding:24px 8px;font-size:12px;';
    empty.textContent =
      state.accounts.length === 0 ? '暂无账号，点击上方「+ 添加账号」开始' : '没有匹配的账号';
    accountListEl.appendChild(empty);
  } else {
    filtered.forEach((acc, index) => {
      const isActive = acc.id === state.activeAccountId;
      const isRunning = state.runningIds.has(acc.id);

      const item = document.createElement('div');
      item.className = `account-item${isActive ? ' active' : ''}`;
      item.title = `${acc.name}${acc.note ? ' · ' + acc.note : ''}`;
      item.addEventListener('click', () => selectAccount(acc.id));

      const avatar = document.createElement('div');
      avatar.className = 'account-avatar';
      avatar.style.background = acc.color || '#6366f1';
      avatar.textContent = (acc.name || 'H').slice(0, 1).toUpperCase();

      const dot = document.createElement('span');
      dot.className = `status-dot${isRunning ? ' online' : ''}`;
      avatar.appendChild(dot);

      const info = document.createElement('div');
      info.className = 'account-info';

      const nameRow = document.createElement('div');
      nameRow.className = 'account-name-row';

      const nameSpan = document.createElement('span');
      nameSpan.className = 'account-name';
      nameSpan.textContent = acc.name;
      nameRow.appendChild(nameSpan);

      if (index < 9 && !q) {
        const sc = document.createElement('span');
        sc.className = 'shortcut-tag';
        sc.textContent = `^${index + 1}`;
        nameRow.appendChild(sc);
      }

      const meta = document.createElement('div');
      meta.className = 'account-meta';
      if (acc.proxy) {
        const proxyTag = document.createElement('span');
        proxyTag.className = 'proxy-tag';
        proxyTag.textContent = '[独立代理]';
        meta.appendChild(proxyTag);
      }
      const noteText = document.createTextNode(
        acc.note || (isRunning ? '运行中' : '未启动 · 点击登录')
      );
      meta.appendChild(noteText);

      info.appendChild(nameRow);
      info.appendChild(meta);

      // Hover quick actions
      const actions = document.createElement('div');
      actions.className = 'account-hover-actions';

      if (!q && index > 0) {
        const upBtn = document.createElement('button');
        upBtn.className = 'mini-btn';
        upBtn.title = '上移账号';
        upBtn.textContent = '↑';
        upBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          await moveAccountOrder(acc.id, 'up');
        });
        actions.appendChild(upBtn);
      }

      if (!q && index < filtered.length - 1) {
        const downBtn = document.createElement('button');
        downBtn.className = 'mini-btn';
        downBtn.title = '下移账号';
        downBtn.textContent = '↓';
        downBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          await moveAccountOrder(acc.id, 'down');
        });
        actions.appendChild(downBtn);
      }

      const extBtn = document.createElement('button');
      extBtn.className = 'mini-btn';
      extBtn.title = '用本机独立 Chrome/Edge 隔离窗口打开（支持 Google 登录）';
      extBtn.textContent = '🌐';
      extBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        await launchExternalBrowser(acc);
      });

      const popBtn = document.createElement('button');
      popBtn.className = 'mini-btn';
      popBtn.title = '独立内置窗口打开';
      popBtn.textContent = '❐';
      popBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        window.harkAPI.openPopout(acc.id);
        showToast(`已在独立窗口打开「${acc.name}」`, 'success');
      });

      const editBtn = document.createElement('button');
      editBtn.className = 'mini-btn';
      editBtn.title = '编辑账号配置';
      editBtn.textContent = '✎';
      editBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        openAccountModal(acc);
      });

      actions.appendChild(extBtn);
      actions.appendChild(popBtn);
      actions.appendChild(editBtn);

      if (isRunning) {
        const stopBtn = document.createElement('button');
        stopBtn.className = 'mini-btn';
        stopBtn.title = '关闭后台进程（保留登录态）';
        stopBtn.textContent = '■';
        stopBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          const res = await window.harkAPI.stopAccount(acc.id);
          applyRunningPayload(res);
          if (state.activeAccountId === acc.id) {
            state.activeAccountId = null;
            state.viewOverrideMode = null;
            setToolbarMode('none');
            showStage('empty');
          }
          renderAccounts();
          showToast(`已停止「${acc.name}」的页面进程`);
        });
        actions.appendChild(stopBtn);
      }

      const delBtn = document.createElement('button');
      delBtn.className = 'mini-btn danger';
      delBtn.title = '删除账号并清理缓存';
      delBtn.textContent = '✕';
      delBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (!confirm(`确定要删除账号「${acc.name}」吗？\n删除后将同时清理该账号的本地登录缓存。`)) {
          return;
        }
        const res = await window.harkAPI.deleteAccount(acc.id);
        if (res.ok) {
          state.accounts = res.accounts;
          if (state.activeAccountId === acc.id) {
            state.activeAccountId = null;
            state.viewOverrideMode = null;
            setToolbarMode('none');
            showStage('empty');
          }
          state.runningIds.delete(acc.id);
          renderAccounts();
          showToast(`已删除「${acc.name}」`);
        }
      });
      actions.appendChild(delBtn);

      item.appendChild(avatar);
      item.appendChild(info);
      item.appendChild(actions);
      accountListEl.appendChild(item);
    });
  }

  runningCountBadgeEl.textContent = `在线: ${state.runningIds.size}`;
  if (state.activeAccountId && !externalStageEl.classList.contains('hidden')) {
    const activeAcc = state.accounts.find((a) => a.id === state.activeAccountId);
    if (activeAcc) updateExternalStageCard(activeAcc);
  }
}

async function moveAccountOrder(accountId, direction) {
  const res = await window.harkAPI.moveAccount(accountId, direction);
  if (res && res.ok) {
    state.accounts = res.accounts;
    renderAccounts();
  }
}

async function launchExternalBrowser(acc) {
  const res = await window.harkAPI.openExternalBrowser(acc.id);
  if (res && res.ok) {
    showToast(`已用独立 ${res.browserName} 窗口打开「${acc.name}」（支持 Google 登录）`, 'success');
    if (res.proxyAuthWarning) {
      showToast('提示：独立 Chrome 启动参数不支持代理密码认证，如代理失效请用内置视图', 'info');
    }
  } else {
    showToast((res && res.error) || '启动独立浏览器失败', 'error');
  }
}

async function switchToEmbeddedForAccount(accountId) {
  const acc = state.accounts.find((a) => a.id === accountId);
  if (!acc) return;
  state.viewOverrideMode = 'embedded';
  state.activeAccountId = accountId;
  showStage('none');
  setToolbarMode('embedded', acc);
  renderAccounts();
  await window.harkAPI.switchAccount(accountId);
}

async function selectAccount(accountId, options = { autoLaunchExternal: true }) {
  const acc = state.accounts.find((a) => a.id === accountId);
  if (!acc) return;

  state.activeAccountId = accountId;
  state.viewOverrideMode = null;

  if (state.settings.lastActiveAccountId !== accountId) {
    state.settings.lastActiveAccountId = accountId;
    window.harkAPI.saveSettings({ lastActiveAccountId: accountId });
  }

  const useExternal = Boolean(state.settings.externalBrowserMode);
  if (useExternal) {
    await window.harkAPI.detachActiveView();
    setToolbarMode('external', acc);
    updateExternalStageCard(acc);
    showStage('external');
    renderAccounts();
    if (options.autoLaunchExternal) {
      await launchExternalBrowser(acc);
    }
    return;
  }

  showStage('none');
  setToolbarMode('embedded', acc);
  renderAccounts();
  await window.harkAPI.switchAccount(accountId);
}

async function setBrowserMode(isExternal) {
  if (Boolean(state.settings.externalBrowserMode) === Boolean(isExternal)) return;
  const res = await window.harkAPI.saveSettings({ externalBrowserMode: Boolean(isExternal) });
  if (res && res.ok) {
    state.settings = res.settings;
    renderModeSwitch();
    showToast(
      isExternal ? '已切换为「独立 Chrome/Edge」默认打开模式' : '已切换为「内置隔离视图」默认打开模式',
      'success'
    );
    if (state.activeAccountId) {
      await selectAccount(state.activeAccountId, { autoLaunchExternal: false });
    }
  }
}

// ---------- Proxy Testing ----------
async function runProxyTest(inputEl, resultEl, triggerBtn) {
  const raw = inputEl.value.trim();
  const originalText = triggerBtn.textContent;
  triggerBtn.disabled = true;
  triggerBtn.textContent = '测速中...';
  resultEl.className = 'proxy-test-result';
  resultEl.textContent = '正在尝试连接 Hark 验证代理可用性...';
  resultEl.classList.remove('hidden');

  try {
    const res = await window.harkAPI.testProxy(raw);
    if (res && res.ok) {
      resultEl.className = 'proxy-test-result ok';
      resultEl.textContent = `连接成功（${res.mode} · HTTP ${res.status} · 耗时 ${res.latencyMs}ms）`;
    } else {
      resultEl.className = 'proxy-test-result fail';
      resultEl.textContent = `连接失败：${(res && res.error) || '未知错误'}`;
    }
  } catch (err) {
    resultEl.className = 'proxy-test-result fail';
    resultEl.textContent = `测速异常：${err.message || err}`;
  } finally {
    triggerBtn.disabled = false;
    triggerBtn.textContent = originalText;
  }
}

function updateProxyAuthHint() {
  const val = accProxyInputEl.value.trim();
  const hasAuth = val.includes('@') && Boolean(state.settings.externalBrowserMode);
  accProxyAuthHintEl.classList.toggle('hidden', !hasAuth);
}

// ---------- Account Modal ----------
function setSelectedColor(color) {
  state.selectedColor = color;
  document.querySelectorAll('#color-swatches .swatch').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.color === color);
  });
}

function openAccountModal(account = null) {
  document.getElementById('acc-id').value = account ? account.id : '';
  document.getElementById('acc-name').value = account ? account.name : '';
  document.getElementById('acc-note').value = account ? account.note || '' : '';
  document.getElementById('acc-url').value =
    account ? account.url || state.settings.defaultUrl : state.settings.defaultUrl || 'https://hark.com';
  accProxyInputEl.value = account ? account.proxy || '' : '';
  document.getElementById('acc-ua').value = account ? account.userAgent || '' : '';
  accProxyResultEl.classList.add('hidden');
  updateProxyAuthHint();
  setSelectedColor(account ? account.color || '#6366f1' : '#6366f1');
  accountModalTitleEl.textContent = account ? '编辑 Hark 账号配置' : '添加 Hark 账号';
  openModal(accountModalEl);
  setTimeout(() => document.getElementById('acc-name').focus(), 40);
}

accountFormEl.addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = document.getElementById('acc-id').value;
  const payload = {
    id,
    name: document.getElementById('acc-name').value,
    note: document.getElementById('acc-note').value,
    url: document.getElementById('acc-url').value,
    proxy: accProxyInputEl.value,
    userAgent: document.getElementById('acc-ua').value,
    color: state.selectedColor
  };

  if (id) {
    const res = await window.harkAPI.updateAccount(payload);
    if (res.ok) {
      state.accounts = res.accounts;
      closeModal(accountModalEl);
      renderAccounts();
      if (state.activeAccountId === id) {
        activeAccountPillEl.textContent = res.account.name;
        activeAccountPillEl.style.background = res.account.color;
        if (!externalStageEl.classList.contains('hidden')) {
          updateExternalStageCard(res.account);
        }
      }
      showToast('账号配置已更新', 'success');
    }
  } else {
    const res = await window.harkAPI.addAccount(payload);
    if (res.ok) {
      state.accounts = res.accounts;
      closeModal(accountModalEl);
      renderAccounts();
      showToast(`已添加账号「${res.account.name}」`, 'success');
      await selectAccount(res.account.id);
    }
  }
});

// ---------- Settings Modal ----------
function updateDetectedBrowserHint(customPath = '') {
  if (customPath) {
    detectedBrowserHintEl.textContent = `当前已手动指定浏览器：${customPath}`;
  } else if (state.detectedBrowserPath) {
    detectedBrowserHintEl.textContent = `已自动检测到本机浏览器：${state.detectedBrowserPath}`;
  } else {
    detectedBrowserHintEl.textContent = '未检测到 Chrome 或 Edge，请点击「浏览...」手动选择 chrome.exe 或 msedge.exe';
  }
}

function openSettingsModal() {
  document.getElementById('set-default-url').value = state.settings.defaultUrl || 'https://hark.com';
  setGlobalProxyInputEl.value = state.settings.globalProxy || '';
  document.getElementById('set-ua').value = state.settings.userAgent || '';
  document.getElementById('set-external-browser').checked = Boolean(state.settings.externalBrowserMode);
  const browserPathInput = document.getElementById('set-browser-path');
  browserPathInput.value = state.settings.browserPath || '';
  document.getElementById('set-tray').checked = Boolean(state.settings.minimizeToTray);
  document.getElementById('set-auto-launch').checked = Boolean(state.settings.autoLaunch);
  document.getElementById('data-path-text').textContent = state.dataPath;
  appVersionBadgeEl.textContent = `v${state.version || '1.1.0'}`;
  globalProxyResultEl.classList.add('hidden');
  autoLaunchDevHintEl.classList.toggle('hidden', state.isPackaged);
  updateDetectedBrowserHint(browserPathInput.value.trim());
  openModal(settingsModalEl);
}

settingsFormEl.addEventListener('submit', async (e) => {
  e.preventDefault();
  const prevExternalMode = Boolean(state.settings.externalBrowserMode);
  const nextExternalMode = document.getElementById('set-external-browser').checked;
  const res = await window.harkAPI.saveSettings({
    defaultUrl: document.getElementById('set-default-url').value.trim() || 'https://hark.com',
    globalProxy: setGlobalProxyInputEl.value.trim(),
    userAgent: document.getElementById('set-ua').value.trim(),
    externalBrowserMode: nextExternalMode,
    browserPath: document.getElementById('set-browser-path').value.trim(),
    minimizeToTray: document.getElementById('set-tray').checked,
    autoLaunch: document.getElementById('set-auto-launch').checked
  });
  if (res.ok) {
    state.settings = res.settings;
    renderModeSwitch();
    closeModal(settingsModalEl);
    showToast('全局设置已保存并立即生效', 'success');
    if (state.activeAccountId) {
      if (prevExternalMode !== nextExternalMode) {
        await selectAccount(state.activeAccountId, { autoLaunchExternal: false });
      } else if (!externalStageEl.classList.contains('hidden')) {
        const activeAcc = state.accounts.find((a) => a.id === state.activeAccountId);
        if (activeAcc) updateExternalStageCard(activeAcc);
      }
    }
  }
});

// ---------- Event Bindings ----------
document.querySelectorAll('[data-close]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const target = document.getElementById(btn.dataset.close);
    if (target) closeModal(target);
  });
});

document.querySelectorAll('#color-swatches .swatch').forEach((btn) => {
  btn.addEventListener('click', () => setSelectedColor(btn.dataset.color));
});

document.querySelectorAll('.chip-btn[data-url]').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.getElementById('acc-url').value = btn.dataset.url;
  });
});

accProxyInputEl.addEventListener('input', updateProxyAuthHint);
btnTestAccProxy.addEventListener('click', () =>
  runProxyTest(accProxyInputEl, accProxyResultEl, btnTestAccProxy)
);
btnTestGlobalProxy.addEventListener('click', () =>
  runProxyTest(setGlobalProxyInputEl, globalProxyResultEl, btnTestGlobalProxy)
);

btnPickBrowser.addEventListener('click', async () => {
  const res = await window.harkAPI.pickBrowserPath();
  if (res && res.ok && res.filePath) {
    document.getElementById('set-browser-path').value = res.filePath;
    updateDetectedBrowserHint(res.filePath);
  }
});

btnDetectBrowser.addEventListener('click', async () => {
  const res = await window.harkAPI.detectBrowser();
  if (res && res.detectedDefault) {
    state.detectedBrowserPath = res.detectedDefault;
    document.getElementById('set-browser-path').value = '';
    updateDetectedBrowserHint('');
    showToast('已自动检测到本机浏览器', 'success');
  } else {
    updateDetectedBrowserHint('');
    showToast('未检测到本机 Chrome 或 Edge，请手动浏览选择', 'error');
  }
});

modeBtnExternal.addEventListener('click', () => setBrowserMode(true));
modeBtnEmbedded.addEventListener('click', () => setBrowserMode(false));

btnToggleSidebar.addEventListener('click', () => {
  state.sidebarCollapsed = !state.sidebarCollapsed;
  sidebarEl.classList.toggle('collapsed', state.sidebarCollapsed);
  const width = state.sidebarCollapsed ? 68 : 256;
  window.harkAPI.setSidebarWidth(width);
  window.harkAPI.saveSettings({ sidebarCollapsed: state.sidebarCollapsed });
});

searchInputEl.addEventListener('input', (e) => {
  state.searchQuery = e.target.value;
  renderAccounts();
});

btnAddAccount.addEventListener('click', () => openAccountModal());
btnWelcomeAdd.addEventListener('click', () => openAccountModal());
btnWelcomeStart.addEventListener('click', () => {
  if (state.accounts.length > 0) {
    selectAccount(state.accounts[0].id);
  } else {
    openAccountModal();
  }
});

async function handleLaunchAll() {
  if (state.accounts.length === 0) {
    showToast('请先添加至少一个账号', 'error');
    return;
  }
  showToast(`正在后台同时启动全部 ${state.accounts.length} 个账号...`);
  const res = await window.harkAPI.launchAllAccounts();
  if (res && !res.ok) {
    showToast(res.error || '启动失败', 'error');
    return;
  }
  if (!state.activeAccountId && state.accounts.length > 0) {
    await selectAccount(state.accounts[0].id, { autoLaunchExternal: false });
  }
}

btnLaunchAll.addEventListener('click', handleLaunchAll);
btnSettings.addEventListener('click', openSettingsModal);

// External Stage Buttons
btnExtLaunch.addEventListener('click', async () => {
  if (!state.activeAccountId) return;
  const acc = state.accounts.find((a) => a.id === state.activeAccountId);
  if (acc) await launchExternalBrowser(acc);
});

btnExtSwitchEmbedded.addEventListener('click', async () => {
  if (!state.activeAccountId) return;
  await switchToEmbeddedForAccount(state.activeAccountId);
});

btnExtPopout.addEventListener('click', () => {
  if (!state.activeAccountId) return;
  window.harkAPI.openPopout(state.activeAccountId);
  showToast('已在独立窗口打开当前账号', 'success');
});

btnExtOpenProfile.addEventListener('click', () => {
  if (!state.activeAccountId) return;
  window.harkAPI.openProfileFolder(state.activeAccountId);
});

btnExtClearSession.addEventListener('click', async () => {
  if (!state.activeAccountId) return;
  const acc = state.accounts.find((a) => a.id === state.activeAccountId);
  if (!confirm(`确定要清除「${acc ? acc.name : '当前账号'}」的登录缓存与 Cookie 吗？\n清除后需要重新登录该账号。`)) {
    return;
  }
  await window.harkAPI.clearAccountSession(state.activeAccountId);
  showToast('已清除该账号缓存', 'success');
});

// Error Stage Buttons
btnErrRetry.addEventListener('click', () => {
  errorStageEl.classList.add('hidden');
  syncOverlayState();
  window.harkAPI.navAction('reload');
});

btnErrSettings.addEventListener('click', () => {
  errorStageEl.classList.add('hidden');
  openSettingsModal();
});

btnErrExternal.addEventListener('click', async () => {
  if (!state.activeAccountId) return;
  const acc = state.accounts.find((a) => a.id === state.activeAccountId);
  if (!acc) return;
  errorStageEl.classList.add('hidden');
  syncOverlayState();
  await launchExternalBrowser(acc);
});

// Data actions
document.getElementById('btn-open-data-dir').addEventListener('click', () => {
  window.harkAPI.openDataFolder();
});

document.getElementById('btn-export-accounts').addEventListener('click', async () => {
  const stripProxyAuth = document.getElementById('chk-export-strip-auth').checked;
  const res = await window.harkAPI.exportAccounts({ stripProxyAuth });
  if (res.ok) {
    showToast(
      res.stripped ? '账号配置已脱敏导出（已移除代理密码）' : '账号配置已导出（含完整代理信息）',
      'success'
    );
  }
});

document.getElementById('btn-import-accounts').addEventListener('click', async () => {
  const res = await window.harkAPI.importAccounts();
  if (res.ok) {
    state.accounts = res.accounts;
    renderAccounts();
    showToast(`成功导入 ${res.added} 个账号配置`, 'success');
  } else if (!res.canceled) {
    showToast(res.error || '导入失败', 'error');
  }
});

// Toolbar actions
btnBack.addEventListener('click', () => window.harkAPI.navAction('back'));
btnForward.addEventListener('click', () => window.harkAPI.navAction('forward'));
btnReload.addEventListener('click', () => {
  errorStageEl.classList.add('hidden');
  syncOverlayState();
  window.harkAPI.navAction('reload');
});
btnHome.addEventListener('click', () => {
  errorStageEl.classList.add('hidden');
  syncOverlayState();
  window.harkAPI.navAction('home');
});
btnDevtools.addEventListener('click', () => window.harkAPI.navAction('devtools'));

btnZoomOut.addEventListener('click', async () => {
  const res = await window.harkAPI.navAction('zoom-out');
  if (res.zoomFactor) btnZoomReset.textContent = `${Math.round(res.zoomFactor * 100)}%`;
});
btnZoomReset.addEventListener('click', async () => {
  await window.harkAPI.navAction('zoom-reset');
  btnZoomReset.textContent = '100%';
});
btnZoomIn.addEventListener('click', async () => {
  const res = await window.harkAPI.navAction('zoom-in');
  if (res.zoomFactor) btnZoomReset.textContent = `${Math.round(res.zoomFactor * 100)}%`;
});

btnExternalBrowser.addEventListener('click', async () => {
  if (!state.activeAccountId) return;
  const acc = state.accounts.find((a) => a.id === state.activeAccountId);
  if (acc) await launchExternalBrowser(acc);
});

btnPopout.addEventListener('click', () => {
  if (!state.activeAccountId) return;
  window.harkAPI.openPopout(state.activeAccountId);
  showToast('已在独立窗口打开当前账号', 'success');
});

btnClearSession.addEventListener('click', async () => {
  if (!state.activeAccountId) return;
  const acc = state.accounts.find((a) => a.id === state.activeAccountId);
  if (!confirm(`确定要清除「${acc ? acc.name : '当前账号'}」的登录缓存与 Cookie 吗？\n清除后需要重新登录该账号。`)) {
    return;
  }
  await window.harkAPI.clearAccountSession(state.activeAccountId);
  showToast('已清除该账号缓存并重新加载', 'success');
});

urlInputEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    const val = urlInputEl.value.trim();
    if (val) {
      errorStageEl.classList.add('hidden');
      syncOverlayState();
      window.harkAPI.navAction('goto', val);
    }
  }
});

// Keyboard shortcuts
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!accountModalEl.classList.contains('hidden')) closeModal(accountModalEl);
    if (!settingsModalEl.classList.contains('hidden')) closeModal(settingsModalEl);
    return;
  }
  if (!e.ctrlKey || e.shiftKey || e.altKey) return;
  if (e.key.toLowerCase() === 'n') {
    e.preventDefault();
    openAccountModal();
  } else if (e.key.toLowerCase() === 'r' && state.activeAccountId && !btnReload.disabled) {
    e.preventDefault();
    errorStageEl.classList.add('hidden');
    syncOverlayState();
    window.harkAPI.navAction('reload');
  } else if (e.key >= '1' && e.key <= '9') {
    const idx = Number(e.key) - 1;
    if (state.accounts[idx]) {
      e.preventDefault();
      selectAccount(state.accounts[idx].id);
    }
  }
});

// ---------- IPC Listeners ----------
window.harkAPI.onNavStateChanged((data) => {
  if (data.accountId !== state.activeAccountId) return;
  if (state.settings.externalBrowserMode && state.viewOverrideMode !== 'embedded') return;
  if (document.activeElement !== urlInputEl) {
    urlInputEl.value = data.url || '';
  }
  btnBack.disabled = !data.canGoBack;
  btnForward.disabled = !data.canGoForward;
  loadingSpinnerEl.classList.toggle('hidden', !data.isLoading);
  if (typeof data.zoomFactor === 'number') {
    btnZoomReset.textContent = `${Math.round(data.zoomFactor * 100)}%`;
  }
});

window.harkAPI.onShortcutTriggered((data) => {
  if (!data) return;
  if (data.type === 'switch' && state.accounts[data.index]) {
    selectAccount(state.accounts[data.index].id);
  } else if (data.type === 'new-account') {
    openAccountModal();
  }
});

window.harkAPI.onRunningAccountsChanged((payload) => {
  applyRunningPayload(payload);
  renderAccounts();
});

window.harkAPI.onAccountLoadError((data) => {
  if (data.accountId !== state.activeAccountId) return;
  if (state.settings.externalBrowserMode && state.viewOverrideMode !== 'embedded') return;

  errTitleEl.textContent = `无法加载页面 (错误码: ${data.errorCode})`;
  errDescEl.textContent = `加载失败原因：${data.errorDescription || '网络错误或连接被拒绝'}。请检查网络连接、目标网址或代理设置。`;
  errUrlEl.textContent = data.url || '';
  errorStageEl.classList.remove('hidden');
  syncOverlayState();
});

window.harkAPI.onTraySelectAccount((accountId) => {
  selectAccount(accountId);
});

window.harkAPI.onTrayLaunchAll(() => {
  handleLaunchAll();
});

// ---------- Init ----------
async function init() {
  const initial = await window.harkAPI.getInitialState();
  state.accounts = initial.accounts || [];
  state.settings = initial.settings || {};
  state.activeAccountId = initial.activeAccountId || null;
  state.dataPath = initial.dataPath || '';
  state.isPackaged = initial.isPackaged !== false;
  state.version = initial.version || '1.1.0';
  state.detectedBrowserPath = initial.detectedBrowserPath || '';
  state.sidebarCollapsed = Boolean(state.settings.sidebarCollapsed);

  applyRunningPayload({
    runningIds: initial.runningAccountIds || [],
    embeddedIds: initial.embeddedAccountIds || [],
    externalIds: initial.externalAccountIds || [],
    popoutIds: initial.popoutAccountIds || []
  });

  if (state.sidebarCollapsed) {
    sidebarEl.classList.add('collapsed');
    window.harkAPI.setSidebarWidth(68);
  }

  renderModeSwitch();
  setToolbarMode('none');
  showStage('empty');
  renderAccounts();

  const lastId = state.settings.lastActiveAccountId;
  if (lastId && state.accounts.some((a) => a.id === lastId) && state.settings.externalBrowserMode) {
    await selectAccount(lastId, { autoLaunchExternal: false });
  }
}

init();
