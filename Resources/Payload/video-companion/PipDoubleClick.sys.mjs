const attached=new WeakSet();
export function attachPipDoubleClick(w){
 if(attached.has(w))return;
 attached.add(w);
 const doubleClick=e=>{
  if(w.closed||e.button!==0||e.target?.id!=='controls'||!Services.prefs.getBoolPref('mod.zenliquid.video-companion.enabled',true))return;
  const back=w.document.getElementById('unpip');
  if(!back||back.disabled)return;
  // Reuse Firefox's return-to-tab action, including Space/workspace focus,
  // video restoration and native PiP cleanup. Do not synthesize fullscreen.
  e.preventDefault();e.stopImmediatePropagation();back.click();
 };
 w.addEventListener('dblclick',doubleClick,true);
 w.addEventListener('unload',()=>w.removeEventListener('dblclick',doubleClick,true),{once:true});
}
