// Chromium-style local transparent 1x1 NSCursor (NoneNSCursor), without global display cursor hiding.
let bridge=null,owner=null,error=null,hideCalls=0,showCalls=0;
function initialize(){
 if(bridge||error||Services.appinfo.OS!=='Darwin')return;
 try{
  const {ctypes:c}=ChromeUtils.importESModule('resource://gre/modules/ctypes.sys.mjs');
  const cg=c.open('/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics');
  const cf=c.open('/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation');
  const point=c.StructType('CGPoint',[{x:c.double},{y:c.double}]);
  const size=c.StructType('CGSize',[{width:c.double},{height:c.double}]);
  const create=cg.declare('CGEventCreate',c.default_abi,c.voidptr_t,c.voidptr_t);
  const locate=cg.declare('CGEventGetLocation',c.default_abi,point,c.voidptr_t);
  const release=cf.declare('CFRelease',c.default_abi,c.void_t,c.voidptr_t);
  const button=cg.declare('CGEventSourceButtonState',c.default_abi,c.bool,c.int32_t,c.uint32_t);
  const objc=c.open('/usr/lib/libobjc.A.dylib');
  const getClass=objc.declare('objc_getClass',c.default_abi,c.voidptr_t,c.char.ptr);
  const selector=objc.declare('sel_registerName',c.default_abi,c.voidptr_t,c.char.ptr);
  const object=objc.declare('objc_msgSend',c.default_abi,c.voidptr_t,c.voidptr_t,c.voidptr_t);
  const voidCall=objc.declare('objc_msgSend',c.default_abi,c.void_t,c.voidptr_t,c.voidptr_t);
  const initWithSize=objc.declare('objc_msgSend',c.default_abi,c.voidptr_t,c.voidptr_t,c.voidptr_t,size);
  const initWithImageHotSpot=objc.declare('objc_msgSend',c.default_abi,c.voidptr_t,c.voidptr_t,c.voidptr_t,c.voidptr_t,point);
  const integer=objc.declare('objc_msgSend',c.default_abi,c.long,c.voidptr_t,c.voidptr_t);
  const mouse=objc.declare('objc_msgSend',c.default_abi,point,c.voidptr_t,c.voidptr_t);
  const windowAt=objc.declare('objc_msgSend',c.default_abi,c.long,c.voidptr_t,c.voidptr_t,point,c.long);
  const boolean=objc.declare('objc_msgSend',c.default_abi,c.bool,c.voidptr_t,c.voidptr_t);
  const poolPush=objc.declare('objc_autoreleasePoolPush',c.default_abi,c.voidptr_t);
  const poolPop=objc.declare('objc_autoreleasePoolPop',c.default_abi,c.void_t,c.voidptr_t);
  const appClass=getClass('NSApplication'),sharedSel=selector('sharedApplication');
  const cursorClass=getClass('NSCursor'),imageClass=getClass('NSImage');
  const allocSel=selector('alloc'),releaseSel=selector('release');
  const setCursor=selector('set'),currentCursor=selector('currentCursor'),arrowCursor=selector('arrowCursor');
  let sharedApp=null,noneCursor=null,noneCursorKey='';
  const pool=poolPush();
  try{
   sharedApp=object(appClass,sharedSel);
   const blank=initWithSize(object(imageClass,allocSel),selector('initWithSize:'),size(1.0,1.0));
   if(!blank.isNull()){
    const cur=initWithImageHotSpot(object(cursorClass,allocSel),selector('initWithImage:hotSpot:'),blank,point(0.0,0.0));
    voidCall(blank,releaseSel);
    if(!cur.isNull()){noneCursor=cur;noneCursorKey=cur.toString();}
   }
  }finally{poolPop(pool);}
  bridge={c,cg,cf,objc,create,locate,release,button,object,voidCall,boolean,integer,mouse,windowAt,poolPush,poolPop,windowClass:getClass('NSWindow'),eventClass:getClass('NSEvent'),cursorClass,noneCursor,noneCursorKey,releaseSel,setCursor,currentCursor,arrowCursor,mouseLocation:selector('mouseLocation'),windowAtPoint:selector('windowNumberAtPoint:belowWindowWithWindowNumber:'),keyWindow:selector('keyWindow'),windowNumber:selector('windowNumber'),app:appClass,shared:sharedSel,sharedApp,active:selector('isActive')};
 }catch(e){error=String(e);console.error('[Ultimate Glass Cursor]',e);}
}
export function pointerLocation(){
 initialize();if(!bridge)return null;
 const event=bridge.create(bridge.c.voidptr_t(0));if(event.isNull())return null;
 try{const p=bridge.locate(event);return {x:p.x,y:p.y};}finally{bridge.release(event);}
}
export function applicationIsActive(){
 initialize();if(!bridge)return false;
 const pool=bridge.poolPush();
 try{
  const app=bridge.sharedApp?.isNull()?bridge.object(bridge.app,bridge.shared):bridge.sharedApp;
  return !app.isNull()&&bridge.boolean(app,bridge.active);
 }finally{bridge.poolPop(pool);}
}
// AppKit hit-testing includes non-key panels and windows from other apps.
// Use AppKit's own mouse coordinates (bottom-left origin), not Quartz's.
export function pointerOverKeyWindow(){
 initialize();if(!bridge)return false;
 const pool=bridge.poolPush();
 try{
  const app=bridge.sharedApp?.isNull()?bridge.object(bridge.app,bridge.shared):bridge.sharedApp;
  const key=bridge.object(app,bridge.keyWindow);
  if(key.isNull())return false;
  const expected=Number(bridge.integer(key,bridge.windowNumber).toString());
  const actual=Number(bridge.windowAt(bridge.windowClass,bridge.windowAtPoint,bridge.mouse(bridge.eventClass,bridge.mouseLocation),0).toString());
  return expected>0&&actual===expected;
 }catch(e){error='window hit-test: '+String(e);return false;}
 finally{bridge.poolPop(pool);}
}
export function primaryMouseDown(){initialize();return bridge?bridge.button(0,0):false;}
function showOwned(){
 if(!bridge||!bridge.noneCursor)return true;
 const pool=bridge.poolPush();
 try{
  const cur=bridge.object(bridge.cursorClass,bridge.currentCursor);
  const isOurs=!cur.isNull()&&cur.toString()===bridge.noneCursorKey;
  if(isOurs){
   const arrow=bridge.object(bridge.cursorClass,bridge.arrowCursor);
   if(!arrow.isNull())bridge.voidCall(arrow,bridge.setCursor);
  }
  if(owner||isOurs){owner=null;showCalls++;}
  return true;
 }catch(e){error='NSCursor restore: '+String(e);owner=null;return false;}
 finally{bridge.poolPop(pool);}
}
export function nativeCursor(w,hidden){
 initialize();if(!bridge||!bridge.noneCursor)return false;
 if(!hidden)return owner===w?showOwned():true;
 if((Services.focus.activeWindow!==w&&!applicationIsActive())||w.windowUtils.isWindowFullyOccluded)return false;
 const pool=bridge.poolPush();
 try{
  const cur=bridge.object(bridge.cursorClass,bridge.currentCursor);
  const alreadySet=!cur.isNull()&&cur.toString()===bridge.noneCursorKey;
  if(owner===w&&alreadySet)return true;
  bridge.voidCall(bridge.noneCursor,bridge.setCursor);
  owner=w;hideCalls++;return true;
 }catch(e){error='NSCursor hide: '+String(e);return false;}
 finally{bridge.poolPop(pool);}
}
export function nativeCursorStatus(){initialize();return {backend:'AppKit-NoneNSCursor',ready:!!(bridge&&bridge.noneCursor),error,hideCalls,showCalls,owned:!!owner};}
Services.obs.addObserver(function quit(){
 Services.obs.removeObserver(quit,'quit-application-granted');
 if(bridge){
  showOwned();
  if(bridge.noneCursor){
   const pool=bridge.poolPush();
   try{bridge.voidCall(bridge.noneCursor,bridge.releaseSel);}catch{}
   finally{bridge.poolPop(pool);}
   bridge.noneCursor=null;
  }
 }
},'quit-application-granted');
