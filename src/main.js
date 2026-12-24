'use strict';
const { app, Menu, ipcMain, nativeTheme, net, protocol, session } = require('electron');
const path = require('node:path');
const { Store, adoptOldData } = require('./store');
const { Library } = require('./library');
const { Agent } = require('./agent');
const { Translator } = require('./translate');
const { createAPI } = require('./api');
const { Browser } = require('./browser');
const i18n = require('./i18n');

const dataDir = process.env.READACROSS_DATA || path.join(app.getPath('appData'), 'Readacross');
adoptOldData(process.env.READACROSS_OLD || path.join(app.getPath('appData'), 'Conclusion AI'), dataDir);
app.setPath('userData', path.join(dataDir, 'browser'));
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);

let browser, agent, library;

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (browser) { if (browser.win.isMinimized()) browser.win.restore(); browser.win.focus(); } });
  app.whenReady().then(start);
}
app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => { agent?.stopAll(); library?.flush(); });

function start() {
  const store = new Store(dataDir, app.getLocale().split('-')[0]);
  library = new Library(dataDir);
  i18n.setUserDir(path.join(dataDir, 'locales'));
  i18n.use(store.settings.ui);
  nativeTheme.themeSource = store.settings.theme;
  agent = new Agent(path.join(dataDir, 'work'), () => store.settings);

  const web = session.fromPartition('persist:web');
  // Обычное имя браузера: часть сайтов показывает незнакомым программам урезанную страницу.
  web.setUserAgent(web.getUserAgent().replace(/ (Electron|readacross[^\s/]*)\/\S+/gi, ''));
  web.setPermissionRequestHandler((_, permission, done) => done(permission === 'fullscreen'));
  web.setPermissionCheckHandler(() => false);

  browser = new Browser({ store, library, web, dir: dataDir });
  const onSettings = (s, newLanguage) => {
    nativeTheme.themeSource = s.theme;
    browser.tellAll('settings-saved');
    browser.state(); // язык перевода могли сменить на странице, панель должна показать тот же
    if (!newLanguage) return;
    i18n.use(s.ui);
    Menu.setApplicationMenu(browser.menu());
    // Чуть позже: страница, с которой пришёл запрос, ещё ждёт ответа.
    setTimeout(() => browser.reloadOwn(), 50);
  };
  const api = createAPI({ store, library, agent, translator: new Translator(store, agent), reachable, onSettings, browser });
  protocol.handle('app', api.handle); // только для своих страниц, у сайтов другая сессия
  ipcMain.on('toolbar', (e, action, value) => { if (e.sender === browser.bar.webContents && Object.hasOwn(browser.actions, action)) browser.actions[action](value); });
  Menu.setApplicationMenu(browser.menu());
  browser.win.setMenuBarVisibility(false);
  browser.open(api);
}

// Открывается ли страница на самом деле. Во внутреннюю сеть по подсказке модели не ходим.
async function reachable(url) {
  const { hostname, protocol: scheme } = new URL(url);
  if (scheme !== 'https:' || !/\.[a-z]{2,}$/i.test(hostname) || /\.(local|internal|lan|home|corp)$/i.test(hostname)) return false;
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 8000);
  try { return (await net.fetch(url, { signal: stop.signal, credentials: 'omit' })).ok; } catch { return false; } finally { clearTimeout(timer); stop.abort(); }
}
