import {createPipLifecycle,sourceAlive,closeOrphanPlayer,registerPlayerSource,ensurePlayerCanClose,isRetired,retire} from 'resource://ultimate-glass-video/PipLifecycle.sys.mjs';
import {fullscreenCursorFor as cursorFor} from 'resource://ultimate-glass-video/FullscreenCursor.sys.mjs';
import {startPipPlacement} from 'resource://ultimate-glass-video/PipPlacement.sys.mjs';
import {startTabAutoUnload} from 'resource://ultimate-glass-video/TabAutoUnload.sys.mjs';
import {attachPageMenu} from 'resource://ultimate-glass-video/BrowserMenu.sys.mjs';
import {applicationIsActive} from 'resource://ultimate-glass-video/NativeCursor.sys.mjs';
const { PictureInPicture } = ChromeUtils.importESModule('moz-src:///toolkit/components/pictureinpicture/PictureInPicture.sys.mjs');
const ENABLED = 'mod.zenliquid.video-companion.enabled';
const controllers = new WeakMap();
let launchInFlight = false;
// Bind an automatic request to the exact native window after synchronous
// player setup has run, without waiting on first-use content initialization. No timeout or focus event can make that provenance disappear.
const automaticRequests=new WeakMap(),requestData=new WeakMap();
const ownershipTrace={requests:0,matched:0,opens:0,registered:0};
const nativeOpen=PictureInPicture.openPipWindow,nativeRequest=PictureInPicture.handlePictureInPictureRequest;
const nativeCloseSingle=PictureInPicture.closeSinglePipWindow;

PictureInPicture.openPipWindow=async function(parent,data){
 ownershipTrace.opens++;
 const request=requestData.get(data);
 if(request?.cancelled)return null;
 const player=await nativeOpen.call(this,parent,data);
 if(!player)return null;
 ensurePlayerCanClose(player);
 if(request){
  if(request.cancelled){closeOrphanPlayer(player);return player;}
  const setup=player.setupPlayer;
  player.setupPlayer=function(...args){
   let result;
   try{result=setup.apply(this,args);}
   finally{player.setupPlayer=setup;}
   Promise.resolve().then(()=>{if(!player.closed)request.register(player);});
   return result;
  };
 }
 return player;
};

PictureInPicture.handlePictureInPictureRequest=async function(global,data){
 ownershipTrace.requests++;
 const browser=global?.browsingContext?.top?.embedderElement;
 if(!browser||!sourceAlive(browser)){
  const request=browser?automaticRequests.get(browser):null;
  if(request){request.cancelled=true;automaticRequests.delete(browser);}
  return;
 }
 const request=automaticRequests.get(browser);
 if(request){
  if(request.cancelled){automaticRequests.delete(browser);return;}
  ownershipTrace.matched++;automaticRequests.delete(browser);requestData.set(data,request);
 }
 try{
  const player=await nativeRequest.call(this,global,data);
  if(player&&browser)registerPlayerSource(player,browser);
  return player;
 }
 finally{requestData.delete(data);}
};

if(typeof nativeCloseSingle==='function'){
 PictureInPicture.closeSinglePipWindow=async function(closeData){
  let win=closeData?.actorRef?this.getWeakPipPlayer(closeData.actorRef):null;
  try{return await nativeCloseSingle.call(this,closeData);}
  finally{if(win&&!win.closed){try{win.close();}catch{}}}
 };
}

export function attach(w) {
  if (controllers.has(w)) return controllers.get(w);
  const own = new Map(), sourceFrames = new WeakMap(), suppressed = new WeakSet(), closing = new WeakSet(), awaiting = new Map();
  const lifecycle=createPipLifecycle(w,PictureInPicture,browser=>{
    retire(browser);own.delete(browser);sourceFrames.delete(browser);
    const request=awaiting.get(browser);
    if(request){request.cancelled=true;request.done?.();}
    awaiting.delete(browser);
    if(automaticRequests.get(browser)===request)automaticRequests.delete(browser);
    updateSweepTimer();
  });
  let nextAttempt = 0, sweepTimer = 0, noCandidateBrowser = null;
  let stopped = false, pending = false, generation = 0;
  const enabled = () => Services.prefs.getBoolPref(ENABLED, true);
  const players = () => [...Services.wm.getEnumerator('Toolkit:PictureInPicture')];
  const hidden = () => w.windowUtils.isWindowFullyOccluded || !(Services.focus.activeWindow===w || w.document.hasFocus() || (applicationIsActive() && Services.wm.getMostRecentWindow('navigator:browser')===w));
  const selected = () => w.gBrowser.selectedBrowser;
  let lastSelected = selected();
  function updateSweepTimer(){
    const needSweep=!stopped&&(own.size>0||awaiting.size>0||players().length>0);
    if(needSweep&&!sweepTimer)sweepTimer=w.setInterval(()=>{lifecycle.sweep();restore();updateSweepTimer();},2000);
    else if(!needSweep&&sweepTimer){w.clearInterval(sweepTimer);sweepTimer=0;}
  }
  function restore(forceActive=false) {
    for(const [browser,request] of awaiting)if(Date.now()>request.until){
      request.cancelled=true;request.done?.();
      awaiting.delete(browser);
      if(automaticRequests.get(browser)===request)automaticRequests.delete(browser);
    }
    for (const [browser,player] of own) {
      if(!sourceAlive(browser)){own.delete(browser);closeOrphanPlayer(player);continue;}
      if (player.closed) { own.delete(browser); suppressed.add(browser); continue; }
      if ((forceActive || !hidden()) && selected() === browser && !closing.has(player)) {
        closing.add(player);
        // Restore the video image now, without waiting for macOS window teardown.
        try {
          const frame=sourceFrames.get(browser);
          const actor=typeof frame?.getExistingActor==='function'?frame.getExistingActor('UltimateGlassVideo'):frame?.getActor?.('UltimateGlassVideo');
          actor?.sendAsyncMessage('Restore');
        } catch {}
        PictureInPicture.closePipWindow(player).then(()=>{if(own.get(browser)===player)own.delete(browser);}).catch(e=>console.error('[Ultimate Glass return]',e)).finally(()=>{closing.delete(player);updateSweepTimer();});
      }
    }
    updateSweepTimer();
  }
  let focusRetry;
  const returnNow = event => {
    noCandidateBrowser = null;
    restore(event?.type === 'activate' || event?.type === 'TabSelect' || event?.type === 'focus' || event?.type === 'pointerdown');
    if (focusRetry) w.clearTimeout(focusRetry);
    focusRetry = w.setTimeout(()=>restore(),0);
  };
  async function check(event) {
    lifecycle.sweep();
    if (stopped || !enabled()) return;
    const previous = lastSelected;
    lastSelected = selected();
    const departed = previous !== lastSelected ? previous : null;
    restore();
    if (!hidden()) { suppressed.delete(selected()); nextAttempt = 0; noCandidateBrowser = null; if (!departed) return; }
    if (event?.type === 'deactivate' || event?.type === 'occlusionstatechange' || event?.type === 'sizemodechange' || departed) {
      noCandidateBrowser = null;
    }
    if (pending || launchInFlight || Date.now() < nextAttempt) return;
    const browser = departed || selected();
    if (!browser || browser === noCandidateBrowser || !sourceAlive(browser) || browser.audioMuted || suppressed.has(browser)) return;
    if (players().length || own.has(browser) || awaiting.has(browser)) return;
    nextAttempt = Date.now() + 5000;
    launchInFlight = true;
    pending = true;
    const stamp = ++generation;
    try {
      const candidates = [];
      for (const bc of browser.browsingContext.getAllBrowsingContextsInSubtree()) {
        try {
          const global = bc.currentWindowGlobal;
          if (global) {
            const actor = typeof global.getExistingActor === 'function'
              ? global.getExistingActor('UltimateGlassVideo')
              : global.getActor('UltimateGlassVideo');
            if (actor) {
              const score = await actor.sendQuery('Candidate');
              if (score > 0) candidates.push({global,score});
            }
          }
        } catch {} // Internal documents and unloaded frames are ineligible.
      }
      candidates.sort((a,b)=>b.score-a.score);
      if (!candidates.length || stopped || !enabled() || !sourceAlive(browser)) {
        if (!candidates.length) noCandidateBrowser = browser;
        return;
      }
      if (!hidden() && selected() === browser) return;
      let finishLaunch=null, launchTimer=0;
      const launchDone=new Promise(resolve=>{
        finishLaunch=()=>{
          if(launchTimer){w.clearTimeout(launchTimer);launchTimer=0;}
          resolve();
        };
        launchTimer=w.setTimeout(finishLaunch,8000);
      });
      const request={until:Date.now()+15000,done:finishLaunch,register(player){
        finishLaunch();
        if(stopped||this.cancelled||!sourceAlive(browser)){closeOrphanPlayer(player);return;}
        ownershipTrace.registered++;awaiting.delete(browser);own.set(browser,player);sourceFrames.set(browser,candidates[0].global);
        registerPlayerSource(player,browser);
        updateSweepTimer();
        restore();
      }};
      awaiting.set(browser,request);automaticRequests.set(browser,request);
      updateSweepTimer();
      candidates[0].global.getActor('PictureInPictureLauncher').sendAsyncMessage('PictureInPicture:AutoToggle');
      await launchDone;
      if (stamp !== generation && awaiting.get(browser) === request) {
        request.cancelled = true;
        awaiting.delete(browser);
        if (automaticRequests.get(browser) === request) automaticRequests.delete(browser);
      }
    } catch (e) { console.error('[Ultimate Glass Video]', e); }
    finally { pending = false; launchInFlight = false; updateSweepTimer(); }
  }
  const tick = event => { check(event).catch(e=>console.error('[Ultimate Glass Video]',e)); };
  for (const name of ['activate','deactivate','sizemodechange','occlusionstatechange']) w.addEventListener(name,tick);
  for(const name of ['activate','focus','pointerdown'])w.addEventListener(name,returnNow,true);
  w.gBrowser.tabContainer.addEventListener('TabSelect',returnNow,true);
  w.gBrowser.tabContainer.addEventListener('TabSelect',tick);
  const controller = {check,status:()=>({ownershipTrace:{...ownershipTrace},owned:own.size,awaiting:awaiting.size,hidden:hidden(),applicationActive:applicationIsActive(),occluded:w.windowUtils.isWindowFullyOccluded,sourceSelected:[...own.keys()].includes(selected())}),stop(){stopped=true;lifecycle.stop();for(const request of awaiting.values()){request.cancelled=true;request.done?.();}awaiting.clear();for(const player of own.values())closeOrphanPlayer(player);own.clear();generation++;if(sweepTimer){w.clearInterval(sweepTimer);sweepTimer=0;}if(focusRetry){w.clearTimeout(focusRetry);focusRetry=0;}for(const name of ['activate','focus','pointerdown'])w.removeEventListener(name,returnNow,true);w.gBrowser.tabContainer.removeEventListener('TabSelect',returnNow,true);for(const name of ['activate','deactivate','sizemodechange','occlusionstatechange'])w.removeEventListener(name,tick);w.gBrowser.tabContainer.removeEventListener('TabSelect',tick);}};
  w.addEventListener('unload',()=>controller.stop(),{once:true});
  controllers.set(w,controller);
  return controller;
}
export function start() {
  ChromeUtils.importESModule('resource://ultimate-glass-video/AppSettings.sys.mjs').startSettingsBridge();
  startPipPlacement();
  startTabAutoUnload();
  Services.prefs.getDefaultBranch('').setBoolPref(ENABLED,true);
  try {
    ChromeUtils.registerWindowActor('UltimateGlassVideo', {
      parent:{esModuleURI:'resource://ultimate-glass-video/VideoParent.sys.mjs'},
      // Create content actors lazily only when video/fullscreen events occur,
      // never on DOMContentLoaded/pageshow of ordinary non-video documents.
      child: {esModuleURI:'resource://ultimate-glass-video/VideoChild.sys.mjs',events:{play:{capture:true},loadedmetadata:{capture:true},fullscreenchange:{capture:true},visibilitychange:{capture:true,createActor:false},mousemove:{capture:true,createActor:false},pointerdown:{capture:true,createActor:false},keydown:{capture:true,createActor:false},pagehide:{capture:true,createActor:false},pause:{capture:true,createActor:false},ended:{capture:true,createActor:false}}},
      safeForUntrustedWebProcess:true,allFrames:true,matches:['http://*/*','https://*/*','file:///*']
    });
  } catch(e) { console.error('[Ultimate Glass Video actor]',e); }
  const onStartup=w=>{attach(w);cursorFor(w);attachPageMenu(w);};
  Services.obs.addObserver(onStartup,'browser-delayed-startup-finished');
  Services.obs.addObserver(function quit(){Services.obs.removeObserver(quit,'quit-application-granted');try{Services.obs.removeObserver(onStartup,'browser-delayed-startup-finished');}catch{}},'quit-application-granted');
  for (const w of Services.wm.getEnumerator('navigator:browser')) if(w.gBrowserInit?.delayedStartupFinished){attach(w);cursorFor(w);attachPageMenu(w);}
}

export {fullscreenCursorFor as cursorFor} from 'resource://ultimate-glass-video/FullscreenCursor.sys.mjs';
