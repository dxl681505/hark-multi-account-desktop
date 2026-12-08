const { contextBridge, ipcRenderer } = require('electron');

const api = {
  getInitialState: () => ipcRenderer.invoke('get-initial-state'),
  switchAccount: (accountId) => ipcRenderer.invoke('switch-account', accountId),
  detachActiveView: () => ipcRenderer.invoke('detach-active-view'),
  launchAllAccounts: () => ipcRenderer.invoke('launch-all-accounts'),
  addAccount: (payload) => ipcRenderer.invoke('add-account', payload),
  updateAccount: (payload) => ipcRenderer.invoke('update-account', payload),
  moveAccount: (accountId, direction) => ipcRenderer.invoke('move-account', { accountId, direction }),
  deleteAccount: (accountId) => ipcRenderer.invoke('delete-account', accountId),
  stopAccount: (accountId) => ipcRenderer.invoke('stop-account', accountId),
  clearAccountSession: (accountId) => ipcRenderer.invoke('clear-account-session', accountId),
  openPopout: (accountId) => ipcRenderer.invoke('open-popout', accountId),
  openExternalBrowser: (accountId) => ipcRenderer.invoke('open-external-browser', accountId),
  openProfileFolder: (accountId) => ipcRenderer.invoke('open-profile-folder', accountId),
  detectBrowser: () => ipcRenderer.invoke('detect-browser'),
  pickBrowserPath: () => ipcRenderer.invoke('pick-browser-path'),
  testProxy: (rawProxy) => ipcRenderer.invoke('test-proxy', rawProxy),
  navAction: (action, value) => ipcRenderer.invoke('nav-action', { action, value }),
  setOverlayActive: (active) => ipcRenderer.invoke('set-overlay-active', active),
  setSidebarWidth: (width) => ipcRenderer.invoke('set-sidebar-width', width),
  saveSettings: (settings) => ipcRenderer.invoke('save-settings', settings),
  openDataFolder: () => ipcRenderer.invoke('open-data-folder'),
  exportAccounts: (options) => ipcRenderer.invoke('export-accounts', options),
  importAccounts: () => ipcRenderer.invoke('import-accounts'),

  onNavStateChanged: (cb) => ipcRenderer.on('nav-state-changed', (_e, data) => cb(data)),
  onRunningAccountsChanged: (cb) => ipcRenderer.on('running-accounts-changed', (_e, payload) => cb(payload)),
  onAccountTitleUpdated: (cb) => ipcRenderer.on('account-title-updated', (_e, data) => cb(data)),
  onAccountLoadError: (cb) => ipcRenderer.on('account-load-error', (_e, data) => cb(data)),
  onShortcutTriggered: (cb) => ipcRenderer.on('shortcut-triggered', (_e, data) => cb(data)),
  onTraySelectAccount: (cb) => ipcRenderer.on('tray-select-account', (_e, accountId) => cb(accountId)),
  onTrayLaunchAll: (cb) => ipcRenderer.on('tray-launch-all', () => cb())
};

contextBridge.exposeInMainWorld('harkAPI', api);
contextBridge.exposeInMainWorld('museAPI', api);
