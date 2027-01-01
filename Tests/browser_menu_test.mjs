import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs
  .readFileSync(
    new URL('../Resources/Payload/video-companion/BrowserMenu.sys.mjs', import.meta.url),
    'utf8',
  )
  .replace(/^import .*;\n/m, '')
  .replace('export function attachPageMenu', 'function attachPageMenu');

let enabled = true;
const Services = {
  prefs: {
    getBoolPref: (k, d) => (k === 'mod.zenliquid.video-companion.enabled' ? enabled : d),
    getStringPref: () => 'ru',
  },
  locale: { appLocaleAsBCP47: 'ru-RU' },
};
const TranslationsParent = {
  prototype: { getLangTags: async () => null },
  getTopPreferredSupportedToLang: async () => 'ru',
  getTranslationsActor: () => ({ languageState: {} }),
};

const ctx = {
  Services,
  TranslationsParent,
  Intl,
  console,
  Ci: {
    nsIWebNavigation: {
      LOAD_FLAGS_BYPASS_PROXY: 256,
      LOAD_FLAGS_BYPASS_CACHE: 512,
    },
  },
};
vm.createContext(ctx);
vm.runInContext(source, ctx);

function makeElement(id) {
  const listeners = new Map();
  const attrs = new Map();
  return {
    id,
    hidden: false,
    disabled: false,
    nextSibling: null,
    parent: null,
    setAttribute: (k, v) => attrs.set(k, v),
    getAttribute: k => attrs.get(k),
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type) || [];
      listeners.set(type, list.filter(f => f !== fn));
    },
    dispatch(type, event = {}) {
      for (const fn of [...(listeners.get(type) || [])]) fn({ target: this, ...event });
    },
    listenerCount(type) {
      return (listeners.get(type) || []).length;
    },
    remove() {
      if (this.parent) {
        this.parent.children = this.parent.children.filter(c => c !== this);
        this.parent = null;
      }
    },
  };
}

function makeWindow({ withBrowserCommands = true } = {}) {
  const menu = makeElement('contentAreaContextMenu');
  menu.state = 'closed';
  menu.children = [];
  menu.insertBefore = (node, ref) => {
    node.parent = menu;
    const idx = ref ? menu.children.indexOf(ref) : -1;
    if (idx === -1) menu.children.push(node);
    else menu.children.splice(idx, 0, node);
    for (let i = 0; i < menu.children.length; i++) {
      menu.children[i].nextSibling = menu.children[i + 1] || null;
    }
  };
  menu.hidePopup = () => {
    menu.state = 'closed';
    menu.dispatch('popuphidden');
  };
  const byId = new Map([[menu.id, menu]]);
  const addExisting = id => {
    const el = makeElement(id);
    byId.set(id, el);
    menu.insertBefore(el, null);
    return el;
  };
  addExisting('context-back');
  addExisting('context-forward');
  addExisting('context-reload');
  addExisting('context-stop');
  addExisting('context-sep-navigation');
  addExisting('context-translate-selection');
  addExisting('context-viewsource');

  const timeouts = [];
  const winListeners = new Map();
  const browser = {
    currentURI: { spec: 'https://example.com/' },
    documentContentType: 'text/html',
    browsingContext: { currentWindowGlobal: { innerWindowId: 1 } },
  };
  const tab = { id: 1 };
  let skipCacheCalls = 0;
  const reloadFlags = [];
  const w = {
    closed: false,
    browsingContext: { isDocumentPiP: false },
    gContextMenu: {
      isContentSelected: false,
      onLink: false,
      onImage: false,
      onCanvas: false,
      onVideo: false,
      onAudio: false,
      onTextInput: false,
      inTabBrowser: true,
    },
    gBrowser: {
      selectedBrowser: browser,
      selectedTab: tab,
      reloadWithFlags: flags => reloadFlags.push(flags),
    },
    BrowserCommands: withBrowserCommands
      ? { reloadSkipCache: () => { skipCacheCalls++; } }
      : undefined,
    document: {
      getElementById: id => byId.get(id) || menu.children.find(c => c.id === id) || null,
      createXULElement: tag => makeElement(tag),
    },
    setTimeout: fn => {
      timeouts.push(fn);
      return timeouts.length;
    },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    dispatchWindow(type) {
      for (const fn of [...(winListeners.get(type) || [])]) fn();
    },
    flush() {
      while (timeouts.length) timeouts.shift()();
    },
    menu,
    browser,
    tab,
    stats: () => ({ skipCacheCalls, reloadFlags }),
  };
  return w;
}

const w = makeWindow({ withBrowserCommands: true });
ctx.attachPageMenu(w);
const reloadItem = w.document.getElementById('ultimate-context-reload-skip-cache');
assert.ok(reloadItem, 'Hard reload menu item must be inserted');
assert.equal(reloadItem.getAttribute('label'), 'Очистить кэш и перезагрузить');
assert.equal(
  w.menu.children.indexOf(reloadItem),
  w.menu.children.indexOf(w.document.getElementById('context-reload')) + 1,
  'Hard reload item must appear immediately after context-reload',
);

// Visible on normal HTTP/HTTPS/file/view-source pages.
for (const spec of [
  'https://example.com/',
  'http://example.com/a',
  'file:///tmp/test.html',
  'view-source:https://example.com/',
]) {
  w.browser.currentURI.spec = spec;
  w.menu.dispatch('popupshowing');
  assert.equal(reloadItem.hidden, false, `Expected visible on ${spec}`);
  assert.equal(reloadItem.disabled, false);
}

// Hidden on internal pages.
w.browser.currentURI.spec = 'about:blank';
w.menu.dispatch('popupshowing');
assert.equal(reloadItem.hidden, true);
w.browser.currentURI.spec = 'https://example.com/';

// Hidden when companion is disabled.
enabled = false;
w.menu.dispatch('popupshowing');
assert.equal(reloadItem.hidden, true);
enabled = true;

// Hidden on non-page navigation contexts.
for (const key of [
  'isContentSelected',
  'onLink',
  'onImage',
  'onCanvas',
  'onVideo',
  'onAudio',
  'onTextInput',
]) {
  w.gContextMenu[key] = true;
  w.menu.dispatch('popupshowing');
  assert.equal(reloadItem.hidden, true, `Expected hidden when ${key}=true`);
  w.gContextMenu[key] = false;
}
w.browsingContext.isDocumentPiP = true;
w.menu.dispatch('popupshowing');
assert.equal(reloadItem.hidden, true);
w.browsingContext.isDocumentPiP = false;

// Executes BrowserCommands.reloadSkipCache after popup closes.
w.menu.dispatch('popupshowing');
w.menu.state = 'open';
reloadItem.dispatch('command');
assert.equal(w.menu.state, 'closed');
w.flush();
assert.equal(w.stats().skipCacheCalls, 1);

// Does not reload if the user switched tabs before execution.
w.menu.state = 'open';
reloadItem.dispatch('command');
w.gBrowser.selectedTab = { id: 2 };
w.flush();
assert.equal(w.stats().skipCacheCalls, 1);
w.gBrowser.selectedTab = w.tab;

// Fallback uses reloadWithFlags with bypass proxy + bypass cache.
const w2 = makeWindow({ withBrowserCommands: false });
ctx.attachPageMenu(w2);
const reloadItem2 = w2.document.getElementById('ultimate-context-reload-skip-cache');
w2.menu.dispatch('popupshowing');
reloadItem2.dispatch('command');
w2.flush();
assert.deepEqual(w2.stats().reloadFlags, [256 | 512]);

// Cleanup removes item and listeners.
w.dispatchWindow('unload');
assert.equal(w.document.getElementById('ultimate-context-reload-skip-cache'), null);
assert.equal(w.menu.listenerCount('popupshowing'), 0);

console.log('PASS: context menu hard reload insertion, visibility rules, reloadSkipCache, fallback, tab guard, cleanup');
