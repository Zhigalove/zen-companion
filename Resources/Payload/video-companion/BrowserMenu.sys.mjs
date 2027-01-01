// Chrome-style context action, using Firefox's local full-page translation engine.
import {TranslationsParent} from 'resource://gre/actors/TranslationsParent.sys.mjs';
// Prefer the actual text identification when HTML claims the target language.
// Patch the public actor boundary so the native panel and context action agree.
const originalGetLangTags=TranslationsParent.prototype.getLangTags;
TranslationsParent.prototype.getLangTags=async function(...args){
 const tags=await originalGetLangTags.apply(this,args);
 if(!tags||!Services.prefs.getBoolPref('mod.zenliquid.video-companion.enabled',true))return tags;
 const target=await TranslationsParent.getTopPreferredSupportedToLang();
 const base=tag=>tag?.split('-')[0];
 let source=tags.docLangTag;
 if(base(source)===base(target)&&tags.identified?.language&&
    base(tags.identified.language)!==base(target)&&tags.identified.languages?.some(
     row=>base(row.languageCode)===base(tags.identified.language)&&row.percent>=50)){
  const pairs=await TranslationsParent.getNonPivotLanguagePairs();
  source=TranslationsParent.findCompatibleSourceLangTagSync(tags.identified.language,pairs)||source;
 }
 if(base(source)===base(target))return tags;
 const corrected={...tags,docLangTag:source,isDocLangTagSupported:source!==tags.docLangTag||tags.isDocLangTagSupported,userLangTag:target};
 if(this.languageState?.detectedLanguages===tags)this.languageState.detectedLanguages=corrected;
 return corrected;
};
function runAfterMenuHide(w,menu,action){
 const run=()=>w.setTimeout(action,0);
 if(['open','showing','hiding'].includes(menu.state)){
  const hidden=e=>{if(e.target!==menu)return;menu.removeEventListener('popuphidden',hidden);run();};
  menu.addEventListener('popuphidden',hidden);menu.hidePopup();
 }else run();
}
function attachHardReloadItem(w,menu){
 const d=w.document;
 if(d.getElementById('ultimate-context-reload-skip-cache'))return()=>{};
 const item=d.createXULElement('menuitem');
 item.id='ultimate-context-reload-skip-cache';
 item.setAttribute('label','Очистить кэш и перезагрузить');
 item.hidden=true;
 const anchor=d.getElementById('context-reload')?.nextSibling
  ||d.getElementById('context-stop')
  ||d.getElementById('context-sep-navigation')
  ||menu.firstChild;
 menu.insertBefore(item,anchor);
 const update=event=>{
  if(event.target!==menu)return;
  const ctx=w.gContextMenu,browser=w.gBrowser?.selectedBrowser;
  const spec=browser?.currentURI?.spec||'';
  const enabled=Services.prefs.getBoolPref('mod.zenliquid.video-companion.enabled',true);
  const isNavContext=!!ctx&&!ctx.isContentSelected&&!ctx.onLink&&!ctx.onImage&&!ctx.onCanvas&&
   !ctx.onVideo&&!ctx.onAudio&&!ctx.onTextInput&&!w.browsingContext?.isDocumentPiP&&ctx.inTabBrowser!==false;
  item.hidden=!enabled||!isNavContext||!/^(https?|file|view-source):/.test(spec);
  item.disabled=item.hidden||!w.gBrowser;
 };
 const onCommand=()=>{
  const browser=w.gBrowser?.selectedBrowser,tab=w.gBrowser?.selectedTab;
  if(!browser)return;
  runAfterMenuHide(w,menu,()=>{
   if(w.closed||w.gBrowser?.selectedBrowser!==browser||w.gBrowser?.selectedTab!==tab)return;
   try{
    if(typeof w.BrowserCommands?.reloadSkipCache==='function'){
     w.BrowserCommands.reloadSkipCache();
    }else{
     const nav=w.Ci?.nsIWebNavigation??globalThis.Ci?.nsIWebNavigation;
     const flags=nav?nav.LOAD_FLAGS_BYPASS_PROXY|nav.LOAD_FLAGS_BYPASS_CACHE:0;
     w.gBrowser.reloadWithFlags(flags);
    }
   }catch(e){console.error('[Ultimate Glass reload]',e);}
  });
 };
 item.addEventListener('command',onCommand);
 menu.addEventListener('popupshowing',update);
 return()=>{menu.removeEventListener('popupshowing',update);item.removeEventListener('command',onCommand);item.remove();};
}
const ruLangNames=typeof Intl!=='undefined'&&Intl.DisplayNames?new Intl.DisplayNames(['ru'],{type:'language'}):null;
function formatLangName(tag){
 try{const n=ruLangNames?.of(tag);if(n)return n.toLocaleLowerCase('ru');}catch{}
 return String(tag||'ru').toLocaleLowerCase('ru');
}
export function attachPageMenu(w){
 const d=w.document,menu=d.getElementById('contentAreaContextMenu');
 if(!menu)return;
 const detachReload=attachHardReloadItem(w,menu);
 if(d.getElementById('ultimate-context-translate-page')){
  w.addEventListener('unload',detachReload,{once:true});
  return;
 }
 const item=d.createXULElement('menuitem');
 item.id='ultimate-context-translate-page';item.hidden=true;
 const selection=d.getElementById('context-translate-selection');
 menu.insertBefore(item,selection?.nextSibling||d.getElementById('context-viewsource'));
 let pending=false,target='ru',revision=0;
 const label=()=>{
  item.setAttribute('label',`Перевести на ${formatLangName(target)}`);
 };
 const update=event=>{
  if(event.target!==menu)return;
  const ctx=w.gContextMenu,browser=w.gBrowser.selectedBrowser,rev=++revision;
  const type=browser.documentContentType;
  item.hidden=!Services.prefs.getBoolPref('mod.zenliquid.video-companion.enabled',true)||!ctx||!/^(https?|file):/.test(browser.currentURI.spec)||
   (type&&type!=='text/html'&&type!=='application/xhtml+xml')||ctx.onTextInput||ctx.onVideo||ctx.onAudio;
  item.disabled=pending||!Services.prefs.getBoolPref('browser.translations.enable',true);
  if(item.hidden)return;
  target=Services.prefs.getStringPref('browser.translations.mostRecentTargetLanguages','').split(',')[0]||Services.locale.appLocaleAsBCP47.split('-')[0];
  const translated=!!TranslationsParent.getTranslationsActor(browser)?.languageState.requestedLanguagePair;
  if(translated){item.setAttribute('label','Показать оригинал');return;}
  label();
  TranslationsParent.getTopPreferredSupportedToLang().then(lang=>{
   if(w.closed||revision!==rev||w.gBrowser.selectedBrowser!==browser)return;
   target=lang;label();
  }).catch(e=>console.error('[Ultimate Glass translate]',e));
 };
 item.addEventListener('command',event=>{
  if(pending)return;
  const browser=w.gBrowser.selectedBrowser,inner=browser.browsingContext.currentWindowGlobal?.innerWindowId,to=target;
  const valid=()=>!w.closed&&w.gBrowser.selectedBrowser===browser&&browser.browsingContext.currentWindowGlobal?.innerWindowId===inner;
  const run=async()=>{
   if(!valid())return;
   pending=true;
   try{
    const actor=TranslationsParent.getTranslationsActor(browser);
    if(actor.languageState.requestedLanguagePair){actor.restorePage();return;}
    {
     const tags=await actor.getLangTags();
     if(!valid())return;
     if(tags?.isDocLangTagSupported&&tags.docLangTag&&tags.docLangTag.split('-')[0]!==to.split('-')[0]){
      // The context action translates silently; the URL bar icon retains settings.
      await actor.translate({sourceLanguage:tags.docLangTag,targetLanguage:to},false);
      return;
     }
    }
    if(valid())await w.FullPageTranslationsPanel.open(event);
   }catch(e){console.error('[Ultimate Glass translate]',e);if(valid())w.FullPageTranslationsPanel.open(event);}
   finally{pending=false;}
  };
  runAfterMenuHide(w,menu,run);
 });
 menu.addEventListener('popupshowing',update);
 w.addEventListener('unload',()=>{revision++;menu.removeEventListener('popupshowing',update);item.remove();detachReload();},{once:true});
}
