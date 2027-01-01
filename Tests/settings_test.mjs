import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
let settings, modified=0, ack;
const preferences=new Map();
const cleared=new Set();
const style=new Map();
globalThis.Ci={nsIFile:{}};
globalThis.Services={
 dirsvc:{get:()=>({path:'/profile'})},
 prefs:{
  setStringPref(k,v){cleared.delete(k);preferences.set(k,v)},
  setBoolPref(k,v){cleared.delete(k);preferences.set(k,v)},
  setIntPref(k,v){cleared.delete(k);preferences.set(k,v)},
  clearUserPref(k){preferences.delete(k);cleared.add(k)}
 },
 wm:{getEnumerator:()=>[{document:{documentElement:{style:{setProperty:(k,v)=>style.set(k,v)}},getElementById:()=>null}}]},
 appinfo:{version:'test',appBuildID:'build'}
};
globalThis.IOUtils={stat:async()=>({lastModified:modified}),readJSON:async()=>settings,writeJSON:async(p,s)=>{ack=s}};
const {readSettings}=await import('../Resources/Payload/video-companion/AppSettings.sys.mjs');
for(const transparency of [100,40,0,70]){
 settings={schema:1,enabled:true,transparency,revision:String(++modified),testedZen:[{version:'test',buildID:'build'}]};
 await readSettings();
 assert.equal(style.get('--lg-transparency'),transparency+'%');
 assert.equal(ack.transparency,transparency);
 assert.equal(ack.revision,settings.revision);
 assert.equal(preferences.get('zen.widget.macos.window-vibrancy'),transparency>0);
 assert.equal(preferences.get('zen.view.grey-out-inactive-windows'),true);
}
const css=await readFile(new URL('../Resources/Payload/chrome.css',import.meta.url),'utf8');
assert.ok(css.includes('--lg-canvas: light-dark(#eef2f9, #272b35);') && css.includes('--lg-tint: var(--lg-canvas);'),'Pinned canvas and floating tint must share one base color across 0%-100%');
assert.ok(css.includes('--lg-fill: color-mix(in srgb, var(--lg-tint) calc(100% - var(--lg-transparency) * var(--lg-glass-range)), transparent);'),'Floating CSS glass must share the macOS-calibrated density curve');
const ranges=[...css.matchAll(/--lg-glass-range:\s*([0-9.]+);/g)].map(m=>Number(m[1]));
assert.deepEqual(ranges,[0.56,0.5],'Light and dark glass curves must stay calibrated to native macOS vibrancy');
for(const range of ranges){
 const fill=t=>100-t*range;
 assert.equal(fill(0),100);
 assert.ok(fill(100)>=40 && fill(100)<=55,'100% floating glass must match native macOS vibrancy density');
 assert.ok(fill(40)>fill(100));
}
assert.ok(css.includes('--lg-filter: blur(36px) contrast(.40) saturate(235%) brightness(1.34);'));
assert.ok(css.includes('--lg-filter: blur(36px) saturate(165%) contrast(.92) brightness(1.06);'));
assert.ok(css.includes('#urlbar:is([open], [breakout-extend="true"]) .urlbar-background {\n  background: var(--lg-fill) !important;\n  backdrop-filter: var(--lg-filter) !important;'));
console.log('PASS: 100 -> 40 -> 0 -> 70 without a Zen Mods holder; floating CSS glass matches native vibrancy');

const overlaySelector=':root:is([zen-compact-mode="true"], [inDOMFullscreen]):not([customizing]) #navigator-toolbox';
const frame=css.slice(css.lastIndexOf(overlaySelector+' {'));
const gutter=frame.slice(0,frame.indexOf('}'));
assert.ok(gutter.includes('background: transparent !important;'));
assert.ok(gutter.includes('box-shadow: none !important;'));
const materialRule=css.slice(css.indexOf(overlaySelector+' #titlebar {'));
const material=materialRule.slice(0,materialRule.indexOf('}'));
assert.ok(material.includes('background: var(--lg-surface) !important;'));
assert.ok(material.includes('backdrop-filter: var(--lg-filter) !important;'));
assert.ok(material.includes('box-sizing: border-box !important;'));
assert.ok(material.includes('box-shadow: inset 0 0 0 1px var(--lg-edge), var(--lg-shadow) !important;'));
assert.ok(frame.includes(overlaySelector+' .zen-toolbar-background {\n  display: none !important;'));
assert.ok(css.lastIndexOf(overlaySelector+' {')>css.indexOf(':root[inDOMFullscreen] #navigator-toolbox .zen-toolbar-background'));
assert.ok(!css.includes('var(--lg-transparency) * .08'),'Floating navigation must not override the shared opacity curve');
console.log('PASS: floating sidebar material excludes slide-out gutters and includes padding in its saved width');

assert.ok(!css.includes(':root:is([zen-compact-mode="true"], [macOSNativeFullscreen], [sizemode="fullscreen"], [inDOMFullscreen])'));
console.log('PASS: native fullscreen alone cannot enable the floating sidebar material');

for(const appearance of ['light','dark','system','universal','glass',undefined,'invalid']){
 settings={...settings,appearance,revision:String(++modified)};
 await readSettings();
 const expected=['light','dark','system'].includes(appearance)?appearance:'system';
 assert.equal(preferences.get('mod.zenliquid.appearance'),expected);
 assert.equal(ack.appearance,expected);
 assert.equal(preferences.get('zen.view.window.scheme'),expected==='dark'?0:expected==='light'?1:2);
}
console.log('PASS: appearance switches live and syncs native macOS window scheme');

for(const [input,expected] of [[0,0],[1,1],[3,3],[6,6],[99,1],[-1,1],[undefined,1]]){
 settings={...settings,windowMaterial:input,revision:String(++modified)};
 await readSettings();
 assert.equal(preferences.get('zen.widget.macos.window-material'),expected);
 assert.equal(ack.windowMaterial,expected);
}
for(const [input,expected] of [['clean','clean'],['glass','glass'],['card','card'],['invalid','glass'],[undefined,'glass']]){
 settings={...settings,tabStyle:input,revision:String(++modified)};
 await readSettings();
 assert.equal(preferences.get('mod.zenliquid.tab-style'),expected);
 assert.equal(ack.tabStyle,expected);
}
assert.ok(!css.includes('inset 0 0 0 2px'),'Selected tab must not use thick 2px rim');
assert.ok(css.includes('@media -moz-pref("mod.zenliquid.tab-style", "clean")'));
assert.ok(css.includes('@media -moz-pref("mod.zenliquid.tab-style", "card")'));
assert.ok(css.includes('#navigator-toolbox .tabbrowser-tab[zen-essential="true"]:is([selected], [visuallyselected]) > .tab-stack > .tab-background::after'));
assert.ok(css.includes('background-image: var(--zen-essential-tab-icon) !important;'));
settings={...settings,enabled:false,revision:String(++modified)};
await readSettings();
assert.ok(cleared.has('zen.widget.macos.window-vibrancy'));
assert.ok(cleared.has('zen.widget.macos.window-material'));
assert.ok(cleared.has('zen.view.window.scheme'));
console.log('PASS: native macOS window material and active tab styles switch live and clear on disable');

assert.ok(css.includes('-moz-pref("mod.zenliquid.appearance", "dark")'));
console.log('PASS: retired appearance values migrate to glass');

const pinnedFsPrefix=':root:not([zen-compact-mode="true"])[inDOMFullscreen]:not([customizing]) #navigator-toolbox';
const pinnedFsBackdrop=css.slice(css.indexOf(pinnedFsPrefix+'::before {'));
const pinnedFsBackdropBody=pinnedFsBackdrop.slice(0,pinnedFsBackdrop.indexOf('}'));
assert.ok(pinnedFsBackdropBody.includes('left: var(--zen-compact-float) !important;'));
assert.ok(pinnedFsBackdropBody.includes('right: var(--zen-compact-float) !important;'));
assert.ok(pinnedFsBackdropBody.includes('background: var(--lg-surface) !important;'));
assert.ok(pinnedFsBackdropBody.includes('backdrop-filter: var(--lg-filter) !important;'));
assert.ok(pinnedFsBackdropBody.includes('border-radius: 18px !important;'));
assert.ok(pinnedFsBackdropBody.includes('z-index: -1 !important;'));
const pinnedFsTitlebar=css.slice(css.indexOf(pinnedFsPrefix+' #titlebar {'));
const pinnedFsTitlebarBody=pinnedFsTitlebar.slice(0,pinnedFsTitlebar.indexOf('}'));
assert.ok(pinnedFsTitlebarBody.includes('background: transparent !important;'));
assert.ok(pinnedFsTitlebarBody.includes('backdrop-filter: none !important;'));
assert.ok(pinnedFsTitlebarBody.includes('box-shadow: none !important;'));
assert.ok(css.includes(pinnedFsPrefix+' > :is(#zen-sidebar-top-buttons, #nav-bar) {'));
const pinnedFsNavbar=css.slice(css.indexOf(pinnedFsPrefix+' > #nav-bar {'));
const pinnedFsNavbarBody=pinnedFsNavbar.slice(0,pinnedFsNavbar.indexOf('}'));
assert.ok(pinnedFsNavbarBody.includes('position: relative !important;'),'#nav-bar must not inherit position: fixed from #navigator-toolbox');
assert.ok(css.includes(pinnedFsPrefix+':not(:hover):not(:focus-within):not([has-popup-menu]):not([movingtab]):not([zen-user-show])::before'));
console.log('PASS: pinned fullscreen sidebar paints one unified glass slab behind top buttons, nav-bar and titlebar');
