import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

// 1. CSS GPU / WebRender regressions.
const css = await readFile(new URL('../Resources/Payload/chrome.css', import.meta.url), 'utf8');
assert.ok(!css.includes(':root:has('), 'Global :root:has() rules must be removed to avoid Stylo invalidation overhead');
assert.ok(!css.includes('mask-image: linear-gradient(#000, #000)'), 'Full-viewport mask-image on browserSidebarContainer disables hardware video overlays');
assert.ok(!css.includes('corner-shape: superellipse'), 'Superellipse mask must not force offscreen compositing on browserSidebarContainer');
const pipSection = css.slice(css.indexOf('@-moz-document url("chrome://global/content/pictureinpicture/player.xhtml")'));
assert.ok(!pipSection.includes('backdrop-filter: var(--lg-filter)'), 'PiP controls must not apply backdrop-filter over live video');
assert.ok(pipSection.includes('backdrop-filter: none !important;'), 'PiP controls must explicitly disable backdrop-filter');
assert.ok(css.includes(':root[inDOMFullscreen] #navigator-toolbox:not(:hover)'), 'Hidden fullscreen sidebar must drop backdrop-filter');
assert.ok(css.includes(':root[zen-compact-mode="true"]:not([customizing]):not([inDOMFullscreen]):not([zen-renaming-tab="true"]) #navigator-toolbox:not([animate="true"])'), 'Hidden compact sidebar must drop backdrop-filter');
assert.ok(!css.includes('body {\n  background: transparent !important;'), 'Window root/body must stay opaque without behind-window vibrancy');
const nativePrefs = JSON.parse(await readFile(new URL('../Resources/native-preferences.json', import.meta.url), 'utf8'));
assert.equal(nativePrefs['widget.macos.titlebar-blend-mode.behind-window'], false, 'Window behind-window vibrancy must be disabled');
assert.equal(nativePrefs['widget.macos.sidebar-blend-mode.behind-window'], false, 'Sidebar behind-window vibrancy must be disabled');
assert.equal(nativePrefs['image.mem.discardable'], true, 'Image memory discarding must be enabled');
console.log('PASS: chrome.css GPU/compositor optimizations intact');

// 2. VideoChild hot-path & reflow regressions.
let prefCalls = 0;
globalThis.JSWindowActorChild = class {};
globalThis.Services = {
  prefs: {
    getBoolPref() {
      prefCalls++;
      return true;
    },
  },
};
const {UltimateGlassVideoChild} = await import('../Resources/Payload/video-companion/VideoChild.sys.mjs');
const child = new UltimateGlassVideoChild();
const querySelectors = [];
const addedListeners = [];
const observerOptions = [];
let sentMessages = 0;
child.sendAsyncMessage = () => { sentMessages++; };
const rect = {x: 0, y: 0, left: 0, top: 0, right: 800, bottom: 450, width: 800, height: 450};
const ytBottom = {
  isConnected: true,
  hidden: false,
  getBoundingClientRect: () => rect,
  parentElement: null,
  getRootNode: () => ({host: null}),
  addEventListener() {},
  removeEventListener() {},
};
const playerRoot = {
  isConnected: true,
  classList: {contains: () => false},
  querySelector: s => (s === '.ytp-chrome-bottom' ? ytBottom : null),
  querySelectorAll: () => [ytBottom],
};
const video = {
  localName: 'video',
  isConnected: true,
  paused: false,
  ended: false,
  clientWidth: 800,
  clientHeight: 450,
  parentElement: playerRoot,
  closest: s => (s.includes('.html5-video-player') ? playerRoot : null),
  matches: () => false,
  getBoundingClientRect: () => rect,
  addEventListener() {},
  removeEventListener() {},
};
child.document = {
  hidden: false,
  fullscreenElement: null,
  documentElement: {toggleAttribute() {}},
  querySelectorAll(sel) {
    querySelectors.push(sel);
    return sel === 'video' ? [video] : [];
  },
};
let intervals = 0;
child.contentWindow = {
  innerWidth: 1280,
  innerHeight: 800,
  mozInnerScreenX: 0,
  mozInnerScreenY: 0,
  getComputedStyle: () => ({display: 'block', visibility: 'visible', opacity: '1'}),
  ResizeObserver: class { observe() {} disconnect() {} },
  MutationObserver: class {
    observe(_target, opts) { observerOptions.push(opts); }
    disconnect() {}
  },
  addEventListener(name, _fn, opts) { addedListeners.push({name, opts}); },
  removeEventListener() {},
  setTimeout: () => 1,
  clearTimeout() {},
  setInterval: () => { intervals++; return intervals; },
  clearInterval() {},
};

// Idle mousemove/keydown/pointerdown on a normal page must touch zero DOM or prefs.
for (const type of ['mousemove', 'pointerdown', 'keydown']) {
  child.handleEvent({type, screenX: 10, screenY: 20, isTrusted: true});
}
assert.equal(querySelectors.length, 0, 'Non-fullscreen input events must not query DOM');
assert.equal(prefCalls, 0, 'Non-fullscreen input events must not read prefs');
assert.equal(sentMessages, 0, 'Non-fullscreen input events must not send IPC');

// watchPresentation must avoid querySelectorAll('*'), avoid subtree:true observer,
// avoid 500ms polling for direct-observed players, and register scroll as passive.
child.watchPresentation();
assert.ok(!querySelectors.includes('*'), 'watchPresentation must not scan every DOM node with querySelectorAll("*")');
assert.ok(observerOptions.every(o => !o?.subtree), 'playerUIObserver must not use subtree:true on player root');
const scrollListener = addedListeners.find(l => l.name === 'scroll');
assert.ok(scrollListener?.opts?.passive === true, 'scroll listener must be passive');
assert.equal(intervals, 0, 'Direct-observed player (YouTube) must not run a 500ms polling interval');
child.stopPresentation();
console.log('PASS: VideoChild fast-path input, targeted observers, passive scroll, zero redundant polling');

// 3. VideoCompanion actor registration & no busy-wait loop.
const companionSrc = await readFile(new URL('../Resources/Payload/video-companion/VideoCompanion.sys.mjs', import.meta.url), 'utf8');
assert.ok(!companionSrc.includes('DOMContentLoaded:'), 'UltimateGlassVideo actor must not instantiate on DOMContentLoaded');
assert.ok(!companionSrc.includes('pageshow:'), 'UltimateGlassVideo actor must not instantiate on pageshow');
assert.ok(!companionSrc.includes('for (let n=0;n<500'), 'Auto-PiP must not busy-wait with 500x16ms timers');
assert.ok(!companionSrc.includes('w.setInterval(tick,1500)'), 'Background window must not poll every 1.5s unconditionally');
console.log('PASS: VideoCompanion lazy actor registration and event-driven auto-PiP');

// 4. FullscreenCursor mousemove debounce.
const cursorSrc = (await readFile(new URL('../Resources/Payload/video-companion/FullscreenCursor.sys.mjs', import.meta.url), 'utf8'))
  .replace(/^import .*;\n/m, '')
  .replace('export function', 'function');
let cursorQueries = 0, cursorTimeouts = 0;
const cursorListeners = new Map();
const actor = {sendAsyncMessage() {}, sendQuery: async () => { cursorQueries++; return {inside: true, css: 'none'}; }};
const bc = {id: 1, currentWindowGlobal: {getExistingActor: () => actor, getActor: () => actor}, getAllBrowsingContextsInSubtree: () => [bc]};
const browser = {getBoundingClientRect: () => ({x: 0, y: 0, left: 0, top: 0, right: 1000, bottom: 600, width: 1000, height: 600}), browsingContext: bc};
const w = {
  document: {hidden: false, documentElement: {hasAttribute: () => false}, querySelectorAll: () => [], elementFromPoint: () => browser, addEventListener() {}, removeEventListener() {}},
  gBrowser: {selectedBrowser: browser, tabContainer: {addEventListener() {}, removeEventListener() {}}},
  mozInnerScreenX: 0, mozInnerScreenY: 0, screenX: 0, screenY: 0, outerWidth: 1000, outerHeight: 600, devicePixelRatio: 2,
  windowUtils: {isWindowFullyOccluded: false},
  setTimeout: () => ++cursorTimeouts,
  clearTimeout() {},
  setInterval: () => 1,
  clearInterval() {},
  MutationObserver: class { observe() {} disconnect() {} },
  addEventListener: (n, f) => cursorListeners.set(n, f),
  removeEventListener() {},
};
const ctx = {
  Services: {focus: {activeWindow: w}, prefs: {getBoolPref: k => !k.endsWith('.debug'), addObserver() {}, removeObserver() {}}, dirsvc: {get: () => ({path: '/test'})}},
  Ci: {nsIFile: {}},
  nativeCursor: () => true,
  pointerLocation: () => ({x: 500, y: 300}),
  pointerOverKeyWindow: () => true,
  applicationIsActive: () => true,
  nativeCursorStatus: () => ({}),
  console,
};
vm.createContext(ctx);
vm.runInContext(cursorSrc, ctx);
const ctrl = ctx.fullscreenCursorFor(w);
ctrl.presentation({isClosed: false, browsingContext: {top: {embedderElement: browser}}}, {video: true, pageSized: true});
await new Promise(r => setImmediate(r));
const beforeMove = cursorQueries;
cursorListeners.get('mousemove')({type: 'mousemove'});
cursorListeners.get('mousemove')({type: 'mousemove'});
cursorListeners.get('mousemove')({type: 'mousemove'});
await new Promise(r => setImmediate(r));
assert.equal(cursorQueries, beforeMove, 'mousemove bursts must be debounced, not issue immediate WindowServer/IPC polls');
assert.equal(cursorTimeouts, 1, 'mousemove bursts must schedule a single debounce timer');
console.log('PASS: FullscreenCursor debounces mousemove bursts');

// 5. PipLifecycle and NativeCursor stability checks.
const lifecycleSrc = await readFile(new URL('../Resources/Payload/video-companion/PipLifecycle.sys.mjs', import.meta.url), 'utf8');
assert.ok(!lifecycleSrc.includes('w.gBrowser.removeTab ='), 'PipLifecycle must not monkey-patch gBrowser.removeTab');
const nativeCursorSrc = await readFile(new URL('../Resources/Payload/video-companion/NativeCursor.sys.mjs', import.meta.url), 'utf8');
assert.ok(nativeCursorSrc.includes('objc_autoreleasePoolPush') && nativeCursorSrc.includes('objc_autoreleasePoolPop'), 'NativeCursor must wrap objc_msgSend calls in an autorelease pool');
console.log('PASS: PipLifecycle without removeTab monkey-patch and NativeCursor autorelease pool');

// 6. TabAutoUnload safety & idle unloading tests.
const {shouldUnloadTab, sweepWindow} = await import('../Resources/Payload/video-companion/TabAutoUnload.sys.mjs');
const now = 10_000_000;
const idleMs = 45 * 60 * 1000;
const makeTab = (overrides = {}) => {
  const attrs = new Set(overrides.attrs || []);
  return {
    selected: false,
    pinned: false,
    closing: false,
    soundPlaying: false,
    splitView: false,
    linkedPanel: 'panel-1',
    lastAccessed: now - idleMs - 1000,
    hasAttribute: a => attrs.has(a),
    linkedBrowser: {
      audioPlaying: false,
      docShellIsActive: false,
      hasAttribute: () => false,
      browsingContext: {isDiscarded: false},
      currentURI: {spec: 'https://example.com/article'},
      ...(overrides.browser || {}),
    },
    ...overrides,
  };
};
assert.equal(shouldUnloadTab(makeTab(), now, idleMs), true, 'Old inactive http(s) tab must be eligible for unload');
assert.equal(shouldUnloadTab(makeTab({pinned: true}), now, idleMs), true, 'Old inactive pinned tab (Zen bookmark) must be eligible for unload');
assert.equal(shouldUnloadTab(makeTab({lastAccessed: now - 60_000}), now, idleMs), false, 'Recently used tab must not unload');
assert.equal(shouldUnloadTab(makeTab({selected: true}), now, idleMs), false, 'Active tab must never unload');
assert.equal(shouldUnloadTab(makeTab({attrs: ['zen-essential']}), now, idleMs), false, 'Essential tab must never unload');
assert.equal(shouldUnloadTab(makeTab({attrs: ['zen-split']}), now, idleMs), false, 'Split-view tab must never unload');
assert.equal(shouldUnloadTab(makeTab({soundPlaying: true}), now, idleMs), false, 'Audible tab must never unload');
assert.equal(shouldUnloadTab(makeTab({attrs: ['pictureinpicture']}), now, idleMs), false, 'PiP source tab must never unload');
assert.equal(shouldUnloadTab(makeTab({attrs: ['sharing']}), now, idleMs), false, 'Media-sharing tab must never unload');
assert.equal(shouldUnloadTab(makeTab({browser: {currentURI: {spec: 'about:preferences'}}}), now, idleMs), false, 'Internal page must never unload');
const discarded = [];
const mockWin = {
  gBrowser: {
    tabs: [makeTab(), makeTab({pinned: true}), makeTab({attrs: ['zen-essential']}), makeTab({lastAccessed: now - 1000})],
    discardBrowser: b => discarded.push(b),
  },
};
assert.equal(sweepWindow(mockWin, now, idleMs), 2);
assert.equal(discarded.length, 2);
console.log('PASS: TabAutoUnload safely discards stale inactive http(s) and pinned tabs while protecting Essentials');

// 7. AppSettings bootPayloadHash stays pinned across live payload updates.
let cfgStamp = 1, cfgObj = null, lastAck = null;
globalThis.Ci = {nsIFile: {}};
globalThis.Services = {
  dirsvc: {get: () => ({path: '/profile'})},
  prefs: {setStringPref() {}, setBoolPref() {}, clearUserPref() {}},
  wm: {getEnumerator: () => []},
  appinfo: {version: 'test', appBuildID: 'build'},
  focus: {activeWindow: {}},
};
globalThis.IOUtils = {
  stat: async () => ({lastModified: cfgStamp}),
  readJSON: async () => cfgObj,
  writeJSON: async (_p, data) => { lastAck = data; },
};
const {readSettings} = await import('../Resources/Payload/video-companion/AppSettings.sys.mjs');
cfgObj = {schema: 1, enabled: true, transparency: 50, revision: 'r1', payloadHash: 'hash-boot-1', testedZen: [{version: 'test', buildID: 'build'}]};
await readSettings();
assert.equal(lastAck.bootPayloadHash, 'hash-boot-1');
cfgStamp++;
cfgObj = {...cfgObj, revision: 'r2', payloadHash: 'hash-updated-2'};
await readSettings();
assert.equal(lastAck.revision, 'r2');
assert.equal(lastAck.bootPayloadHash, 'hash-boot-1', 'bootPayloadHash must remain pinned to startup payload until Zen restarts');
console.log('PASS: AppSettings pins bootPayloadHash until browser restart');

