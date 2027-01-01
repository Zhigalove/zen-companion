// User-scoped settings bridge. No network, page data or executable commands.
let timer,timerDelay=0,stamp=-1,working=false,onApproved,started=false,materialCleared=false,lastError='',lastChangeAt=0,bootPayloadHash=null;
const bridgeVersion = '0.3.11';
const path=Services.dirsvc.get('ProfD',Ci.nsIFile).path+'/ultimate-glass-settings.json';
const uiPreferences={"ui.textSelectAttentionBackground": "#3873c5", "ui.textSelectAttentionForeground": "#ffffff", "ui.textHighlightBackground": "#d9e8ff", "ui.textHighlightForeground": "#1b2b42", "ui.textSelectAttentionBackground.dark": "#90baff", "ui.textSelectAttentionForeground.dark": "#14243c", "ui.textHighlightBackground.dark": "#304c70", "ui.textHighlightForeground.dark": "#f2f6fc", "ui.-moz-autofill-background": "#edf3fc", "ui.-moz-autofill-background.dark": "#283b52"};
function apply(enabled,transparency,appearance="system",windowMaterial=1,tabStyle="glass"){
 for(const [key,value] of Object.entries(uiPreferences)){if(enabled)Services.prefs.setStringPref(key,value);else Services.prefs.clearUserPref(key);}
 Services.prefs.setBoolPref('mod.zenliquid.app-disabled',!enabled);
 Services.prefs.setBoolPref('mod.zenliquid.video-companion.enabled',enabled);
 Services.prefs.setStringPref('mod.zenliquid.appearance',appearance);
 Services.prefs.setStringPref('mod.zenliquid.tab-style',tabStyle);
 if(enabled){
  Services.prefs.setBoolPref('zen.widget.macos.window-vibrancy',transparency>0);
  Services.prefs.setBoolPref('zen.view.grey-out-inactive-windows',true);
  Services.prefs.setIntPref?.('zen.widget.macos.window-material',windowMaterial);
  const scheme=appearance==='dark'?0:appearance==='light'?1:2;
  Services.prefs.setIntPref?.('zen.view.window.scheme',scheme);
 }else{
  Services.prefs.clearUserPref('zen.widget.macos.window-vibrancy');
  Services.prefs.clearUserPref('zen.widget.macos.window-material');
  Services.prefs.clearUserPref('zen.view.window.scheme');
 }
 if(!materialCleared&&typeof ChromeUtils!=='undefined'){
  materialCleared=true;
  ChromeUtils.importESModule('resource://ultimate-glass-video/UniversalMaterial.sys.mjs').setUniversalMaterial(false);
 }
 Services.prefs.setStringPref('mod.zenliquid.transparency',transparency+'%');
 for(const w of Services.wm.getEnumerator('navigator:browser')){
  w.document.documentElement.style.setProperty('--lg-transparency',transparency+'%');
  const holder=w.document.getElementById('theme-Ultimate-Liquid-Glass');
  holder?.setAttribute('mod-zenliquid-transparency',transparency+'%');
 }
}
function desiredDelay(){
 // Poll slowly (5s) while the user stays inside Zen with steady settings;
 // switch to 1.5s when Zen is unfocused (Companion may be open) or right after changes.
 const recentChange=Date.now()-lastChangeAt<30000;
 const zenFocused=!!Services.focus?.activeWindow;
 return (!zenFocused||recentChange)?1500:5000;
}
function rescheduleTimer(){
 if(!timer)return;
 const next=desiredDelay();
 if(next===timerDelay)return;
 timerDelay=next;
 timer.cancel();
 timer.initWithCallback(()=>readSettings(),timerDelay,Ci.nsITimer.TYPE_REPEATING_SLACK);
}
export async function readSettings(){
 if(working)return;working=true;
 try{
  const stat=await IOUtils.stat(path);
  if(stat.lastModified===stamp){rescheduleTimer();return;}
  const s=await IOUtils.readJSON(path);
  if(s.schema!==1||typeof s.enabled!=='boolean'||!Number.isInteger(s.transparency)||s.transparency<0||s.transparency>100)throw Error('Invalid settings');
  if(bootPayloadHash===null&&typeof s.payloadHash==='string'&&s.payloadHash)bootPayloadHash=s.payloadHash;
  const approved=s.testedZen?.some(z=>z.version===Services.appinfo.version&&z.buildID===Services.appinfo.appBuildID);
  const appearance=["light","dark","system"].includes(s.appearance)?s.appearance:"system";
  const windowMaterial=Number.isInteger(s.windowMaterial)&&s.windowMaterial>=0&&s.windowMaterial<=6?s.windowMaterial:1;
  const tabStyle=["glass","clean","card"].includes(s.tabStyle)?s.tabStyle:"glass";
  apply(s.enabled&&!!approved,s.transparency,appearance,windowMaterial,tabStyle);stamp=stat.lastModified;lastError='';lastChangeAt=Date.now();
  if(approved&&onApproved&&!started){started=true;try{onApproved()}catch(e){started=false;throw e}}
  const ack={schema:1,bridgeVersion,companionStarted:started,revision:s.revision,enabled:s.enabled&&!!approved,transparency:s.transparency,appearance,windowMaterial,tabStyle,compatible:!!approved,appliedAt:Date.now()};
  if(bootPayloadHash!==null)ack.bootPayloadHash=bootPayloadHash;
  await IOUtils.writeJSON(path+'.applied.json',ack);
  rescheduleTimer();
 }catch(e){
  const msg=String(e);
  if(msg!==lastError){lastError=msg;apply(false,40);console.error('[Ultimate Glass settings]',e);}
 }finally{working=false;}
}
export function startSettingsBridge(callback){
 if(callback)onApproved=callback;
 if(timer)return;
 timer=Cc['@mozilla.org/timer;1'].createInstance(Ci.nsITimer);
 timerDelay=1500;
 timer.initWithCallback(()=>readSettings(),timerDelay,Ci.nsITimer.TYPE_REPEATING_SLACK);
 Services.obs.addObserver(function quit(){Services.obs.removeObserver(quit,'quit-application-granted');timer?.cancel();timer=null;timerDelay=0;},'quit-application-granted');
 readSettings();
}
