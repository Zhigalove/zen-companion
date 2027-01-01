// Event-driven cursor sync mirroring the page's effective CSS cursor; zero background polling.
import {nativeCursor,pointerLocation,applicationIsActive,nativeCursorStatus,pointerOverKeyWindow} from 'resource://ultimate-glass-video/NativeCursor.sys.mjs';
const controllers=new WeakMap(),PREF='mod.zenliquid.video-companion.enabled',DEBUG_PREF='mod.zenliquid.video-companion.debug';
export function fullscreenCursorFor(w){
 if(controllers.has(w))return controllers.get(w);
 const root=w.document.documentElement,media=new Map(),openPopups=new Set();
 let hidden=false,moveTimer=0,inFlight=false,epoch=0,closed=false,lastPolicy=null,lastPoint=null,context=false,lastMoveAt=0;
 let windowActive=Services.focus.activeWindow===w;
 const foreground=()=>windowActive&&!w.document.hidden&&!w.windowUtils.isWindowFullyOccluded&&(Services.focus.activeWindow===w||(!Services.focus.activeWindow&&applicationIsActive()&&Services.wm.getMostRecentWindow('navigator:browser')===w));
 const enabled=()=>Services.prefs.getBoolPref(PREF,true);
 function frames(){return w.gBrowser.selectedBrowser.browsingContext.getAllBrowsingContextsInSubtree();}
 function getActor(g,existingOnly=false){
  if(!g)return null;
  if(existingOnly&&typeof g.getExistingActor==='function')return g.getExistingActor('UltimateGlassVideo');
  return g.getActor('UltimateGlassVideo');
 }
 function eachFrame(fn,existingOnly=false){for(const bc of frames())try{const a=getActor(bc.currentWindowGlobal,existingOnly);if(a)fn(a);}catch{}}
 function prune(){for(const [g] of media)try{if(g.isClosed||g.browsingContext.top.embedderElement!==w.gBrowser.selectedBrowser)media.delete(g);}catch{media.delete(g);}}
 const records=[];let logTimer=0,diagnosticKey='';
 const debug=()=>{try{return Services.prefs.getBoolPref(DEBUG_PREF,false);}catch{return false;}};
 const path=Services.dirsvc.get('ProfD',Ci.nsIFile).path+'/ultimate-cursor-diagnostics.json';
 function record(reason){
  if(closed||!debug())return;
  records.push({time:Date.now(),reason,hidden,foreground:foreground(),mediaFrames:media.size,css:lastPolicy?.css||null,pip:lastPolicy?.pip||null,error:lastPolicy?.error||null,native:nativeCursorStatus()});if(records.length>32)records.shift();
  if(!logTimer)logTimer=w.setTimeout(()=>{logTimer=0;IOUtils.writeJSON(path,{version:'2.3.56',controller:'event-cursor-sync',records:[...records]}).catch(e=>console.error('[Ultimate Glass cursor]',e));},500);
 }
 function setHidden(value){
  if(value){if(!nativeCursor(w,true))return;}else nativeCursor(w,false);
  if(value===hidden)return;hidden=value;
  eachFrame(a=>a.sendAsyncMessage('CursorIdle',{idle:value}),true);record(value?'hide-css-none':'show-css-visible');
 }
 function popupOpen(){
  if(openPopups.size>0){
   for(const p of openPopups){
    if(p.state==='open'||p.state==='showing')return true;
    openPopups.delete(p);
   }
  }
  return [...w.document.querySelectorAll('panel, menupopup')].some(p=>p.state==='open'||p.state==='showing');
 }
 function insideContent(p){
  // DOM hit-testing alone cannot see native popup widgets or other windows.
  // Fail visible while menus are open, including their opening transition.
  if(popupOpen()||!pointerOverKeyWindow())return false;
  const r=w.gBrowser.selectedBrowser.getBoundingClientRect(),x=w.mozInnerScreenX+r.x,y=w.mozInnerScreenY+r.y;
  // Chrome's transformed browser box can end between device pixels (e.g.
  // 1679.900), while the child viewport still ends at 1680. Quartz reports
  // subpixel hotspots there. Cover the touched device pixel; the actor then
  // checks the actual viewport and CSS. Never extend outside this window.
  const scale=w.devicePixelRatio||1;
  const left=Math.floor(x*scale)/scale,top=Math.floor(y*scale)/scale;
  const right=Math.ceil((x+r.width)*scale)/scale,bottom=Math.ceil((y+r.height)*scale)/scale;
  if(!(p.x>=Math.max(left,w.screenX)&&p.x<=Math.min(right,w.screenX+w.outerWidth)&&
   p.y>=Math.max(top,w.screenY)&&p.y<=Math.min(bottom,w.screenY+w.outerHeight)))return false;
  // Hit-test browser chrome first: a floating sidebar can cover the page while
  // the video's CSS below it still says cursor:none. Sample just inside the
  // visual box at fractional edges, preserving the device-pixel boundary fix.
  const inset=Math.min(.5/scale,r.width/2,r.height/2);
  const cx=Math.min(Math.max(p.x-w.mozInnerScreenX,r.left+inset),r.right-inset);
  const cy=Math.min(Math.max(p.y-w.mozInnerScreenY,r.top+inset),r.bottom-inset);
  let hit=w.document.elementFromPoint(cx,cy);
  while(hit){
   if(hit===w.gBrowser.selectedBrowser)return true;
   hit=hit.parentElement||hit.getRootNode()?.host;
  }
  return false;
 }
 async function reconcile(){
  if(closed)return;
  if(!enabled()||!media.size||!context||!foreground()){epoch++;setHidden(false);return;}
  const point=pointerLocation();
  if(!point){epoch++;setHidden(false);lastPoint=point;return;}
  const moved=!!(lastPoint&&(point.x!==lastPoint.x||point.y!==lastPoint.y));
  if(moved){epoch++;setHidden(false);}
  lastPoint=point;
  if(!insideContent(point)){epoch++;setHidden(false);return;}
  if(inFlight)return;
  inFlight=true;const stamp=epoch,browser=w.gBrowser.selectedBrowser;
  try{
   const contexts=frames();let bc=browser.browsingContext,policy=null;
   for(let depth=0;depth<16&&bc?.currentWindowGlobal;depth++){
    policy=await bc.currentWindowGlobal.getActor('UltimateGlassVideo').sendQuery('CursorPolicy',{...point,cursorHidden:hidden,diagnostics:debug()});
    if(!policy?.inside)break;
    if(!policy.child)break;
    bc=contexts.find(c=>c.id===policy.child);
    if(!bc){policy=null;break;}
   }
   const current=pointerLocation();
   if(closed||stamp!==epoch||browser!==w.gBrowser.selectedBrowser||!foreground()||!enabled()||!current||current.x!==point.x||current.y!==point.y)return;
   if(debug()){const key=JSON.stringify(policy?.pip||null);if(key!==diagnosticKey){diagnosticKey=key;lastPolicy=policy;record('pip-sync-state');}}
   lastPolicy=policy;setHidden(insideContent(current)&&!!policy?.inside&&policy.css==='none');
  }catch(e){const message=String(e);if(lastPolicy?.error!==message){lastPolicy={css:'unavailable',error:message};record('policy-error');}setHidden(false);}
  finally{inFlight=false;}
 }
 function clearMoveTimer(){if(moveTimer){w.clearTimeout(moveTimer);moveTimer=0;}}
 function scheduleMoveReconcile(){
  if(moveTimer)return;
  moveTimer=w.setTimeout(()=>{
   moveTimer=0;
   if(closed||!context||!media.size||!foreground())return;
   const remaining=120-(Date.now()-lastMoveAt);
   if(remaining>16){moveTimer=w.setTimeout(()=>{moveTimer=0;if(foreground())reconcile();},remaining);return;}
   reconcile();
  },150);
 }
 function sync(){
  prune();
  const next=enabled()&&(root.hasAttribute('inDOMFullscreen')||!!w.document.fullscreenElement||[...media.values()].some(d=>d.pageSized));
  if(next!==context){context=next;eachFrame(a=>a.sendAsyncMessage('FullscreenContext',{active:context}),!context);}
  const active=enabled()&&media.size>0&&context&&!w.document.hidden;
  if(!active){clearMoveTimer();epoch++;setHidden(false);return;}
  reconcile();
 }
 function input(e){
  if(!context||!media.size){if(hidden)setHidden(false);return;}
  epoch++;setHidden(false);
  if(e?.type==='mousemove'){
   lastMoveAt=Date.now();
   scheduleMoveReconcile();
   return;
  }
  if(e?.type==='mouseleave'){clearMoveTimer();return;}
  reconcile();
 }
 function focus(e){
  windowActive=e.type==='activate';
  clearMoveTimer();epoch++;setHidden(false);
  if(windowActive&&context&&media.size)reconcile();
 }
 const observer=new w.MutationObserver(sync);observer.observe(root,{attributes:true,attributeFilter:['inDOMFullscreen']});
 for(const n of ['mousemove','pointerdown','keydown'])w.addEventListener(n,input,true);
 root.addEventListener?.('mouseleave',input);
 for(const n of ['activate','deactivate'])w.addEventListener(n,focus,true);
 w.addEventListener('fullscreenchange',sync,true);
 w.document.addEventListener?.('visibilitychange',sync,true);
 const popupChanged=e=>{
  if(e.target?.ownerDocument!==w.document)return;
  if(e.type==='popupshowing'||e.type==='popupshown'){
   openPopups.add(e.target);clearMoveTimer();epoch++;setHidden(false);return;
  }
  openPopups.delete(e.target);
  input();
 };
 for(const n of ['popupshowing','popupshown','popuphiding','popuphidden'])w.addEventListener(n,popupChanged,true);
 const probe=()=>{media.clear();openPopups.clear();clearMoveTimer();epoch++;setHidden(false);sync();const fs=root.hasAttribute('inDOMFullscreen')||!!w.document.fullscreenElement;eachFrame(a=>a.sendAsyncMessage('WatchPresentation'),!fs);};
 w.gBrowser.tabContainer.addEventListener('TabSelect',probe);
 Services.prefs.addObserver(PREF,probe);
 const controller={presentation(global,data){
   if(data.video)media.set(global,data);else media.delete(global);sync();
  },uiState(global,data){
   if(!enabled()||!context||!media.size||!foreground()){if(hidden)setHidden(false);return;}
   if(data?.visible){
    if(!hidden)return;
    if(media.size===1&&media.has(global)){epoch++;setHidden(false);return;}
    reconcile();
    return;
   }
   if(!hidden)reconcile();
  },activity:input,state(global){if(context)try{const a=getActor(global,true);if(a)a.sendAsyncMessage('CursorIdle',{idle:hidden});}catch{}},
  status:()=>({controller:'event-cursor-sync',independentIdleTimer:false,polling:false,mediaFrames:media.size,idle:hidden,lastPolicy,foreground:foreground(),parentFullscreen:context,native:nativeCursorStatus()})};
 controllers.set(w,controller);
 w.addEventListener('unload',()=>{closed=true;epoch++;media.clear();openPopups.clear();clearMoveTimer();if(logTimer){w.clearTimeout(logTimer);logTimer=0;}setHidden(false);observer.disconnect();Services.prefs.removeObserver(PREF,probe);for(const n of ['mousemove','pointerdown','keydown'])w.removeEventListener(n,input,true);root.removeEventListener?.('mouseleave',input);for(const n of ['activate','deactivate'])w.removeEventListener(n,focus,true);w.removeEventListener('fullscreenchange',sync,true);w.document.removeEventListener?.('visibilitychange',sync,true);for(const n of ['popupshowing','popupshown','popuphiding','popuphidden'])w.removeEventListener(n,popupChanged,true);w.gBrowser.tabContainer.removeEventListener('TabSelect',probe);},{once:true});
 record('loaded');probe();return controller;
}
