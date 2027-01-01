import assert from 'node:assert/strict';
globalThis.JSWindowActorChild=class{};
globalThis.Services={prefs:{getBoolPref:()=>true}};
const {UltimateGlassVideoChild}=await import('../Resources/Payload/video-companion/VideoChild.sys.mjs');
const a=new UltimateGlassVideoChild();let hiddenControls=true,hit;
const rect={left:0,top:0,right:1000,bottom:600,width:1000,height:600};
const controlsEl={isConnected:true,getBoundingClientRect:()=>rect,parentElement:null,getRootNode:()=>({host:null})};
const rootAttrs=new Map();
const root={
 isConnected:true,
 classList:{contains:name=>name==='allplay--hide-controls'&&hiddenControls},
 contains:n=>n===video,
 querySelector:s=>s==='.allplay__controls'?controlsEl:null,
 setAttribute:(k,v)=>rootAttrs.set(k,v),
 removeAttribute:k=>rootAttrs.delete(k),
 getBoundingClientRect:()=>rect,parentElement:null,getRootNode:()=>({host:null})
};
controlsEl.parentElement=root;
const video={isConnected:true,matches:()=>false,closest:s=>s==='.allplay'?root:null,getBoundingClientRect:()=>rect};
const attrs=new Map();
const controls={getAttribute:k=>attrs.get(k),setAttribute:(k,v)=>attrs.set(k,v),removeAttribute:k=>attrs.delete(k),toggleAttribute:(k,on)=>on?attrs.set(k,''):attrs.delete(k)};
let display='';
const toggle={hidden:false,style:{getPropertyValue:()=>display,getPropertyPriority:()=>display?'important':'',setProperty:(k,v)=>{display=v},removeProperty:()=>{display=''}}};
controls.querySelector=s=>s==='#pictureInPictureToggle'?toggle:null;
video.openOrClosedShadowRoot={querySelector:s=>s==='.videocontrols'?controls:null};
hit=video;a.presentationVideo={get:()=>video};a.chromeFullscreen=true;
a.contentWindow={innerWidth:1000,innerHeight:600,mozInnerScreenX:0,mozInnerScreenY:0,devicePixelRatio:2,getComputedStyle:n=>n===controlsEl?{opacity:hiddenControls?'0':'1',visibility:'visible',display:'flex'}:{cursor:'auto'}};
a.document={elementFromPoint:()=>hit,fullscreenElement:null,documentElement:{toggleAttribute(){}}};
assert.deepEqual(a.syncPlayerUI(),{visible:false,source:'allplay-controls'});
assert.equal(rootAttrs.has('data-ultimate-cursor-none'),true,'hidden Allplay controls apply CSS cursor:none marker');
assert.equal(attrs.get('data-ultimate-player-ui'),'hidden');
assert.equal(display,'none','native PiP toggle hides with Allplay controls');
assert.equal(a.readCursor({x:1000,y:300}).css,'none','last device pixel hides cursor over hidden Allplay controls');
hiddenControls=false;assert.deepEqual(a.syncPlayerUI(),{visible:true,source:'allplay-controls'});
assert.equal(rootAttrs.has('data-ultimate-cursor-none'),false,'visible Allplay controls remove CSS cursor:none marker');
assert.equal(attrs.get('data-ultimate-player-ui'),'visible');
assert.equal(display,'','native PiP display restored when controls appear');
assert.equal(a.readCursor({x:1000,y:300}).css,'auto','visible controls keep page cursor');
hiddenControls=true;
hit={localName:'div'};
assert.equal(a.readCursor({x:1000,y:300}).css,'auto','unrelated overlays do not hide cursor');
assert.equal(a.readCursor({x:1001,y:300}).inside,false);
a.setIdle(true);hiddenControls=false;a.syncPlayerUI();
assert.equal(attrs.has('data-ultimate-cursor-hidden'),true);
assert.equal(display,'none','cursor idle still hides PiP while player controls are visible');
a.stopPresentation();
assert.equal(rootAttrs.has('data-ultimate-cursor-none'),false,'teardown removes CSS cursor:none marker');
assert.equal(attrs.has('data-ultimate-cursor-hidden'),false);
assert.equal(display,'','teardown restores native PiP toggle');
console.log('PASS Alloha/Allplay hidden controls: AI-style cursor sync, native PiP hiding, bounds and teardown');
