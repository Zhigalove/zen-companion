const toWeak=v=>v?(typeof Cu!=='undefined'?Cu.getWeakReference(v):{get:()=>v}):null;
const fromWeak=ref=>{try{return ref?.get?.()??null;}catch{return null;}};

export class UltimateGlassVideoChild extends JSWindowActorChild {
  findVideosIn(root,{allowShadowFallback=false}={}){
    const videos=[];
    if(!root)return videos;
    if(root.localName==='video')videos.push(root);
    if(typeof root.querySelectorAll==='function'){
      for(const v of root.querySelectorAll('video'))videos.push(v);
      if(!videos.length&&allowShadowFallback){
        const visit=scope=>{
          for(const node of scope.querySelectorAll('*')){
            if(node.localName==='video')videos.push(node);
            else if(node.openOrClosedShadowRoot)visit(node.openOrClosedShadowRoot);
          }
        };
        visit(root);
      }
    }
    return videos;
  }
  findFullscreenVideo(){
    const fs=this.document.fullscreenElement;
    if(!fs&&!this.chromeFullscreen)return null;
    const cached=fromWeak(this.fullscreenVideo);if(cached?.isConnected)return cached;
    const scope=fs||this.document;
    const videos=this.findVideosIn(scope,{allowShadowFallback:!!fs});
    const found=videos.filter(v=>v.getBoundingClientRect().width>0).sort((a,b)=>(!b.paused-!a.paused)||b.clientWidth*b.clientHeight-a.clientWidth*a.clientHeight)[0]||null;
    this.fullscreenVideo=toWeak(found);return found;
  }
  watchPresentation(candidate=null){
    if(candidate?.localName==='video')this.presentationVideo=toWeak(candidate);
    let video=fromWeak(this.presentationVideo);
    if(!video?.isConnected){
      if(candidate?.localName!=='video'&&Date.now()-(this.noPresentationVideoAt||0)<1500)return;
      const found=this.findVideosIn(this.document,{allowShadowFallback:!!this.document.fullscreenElement});
      video=found.sort((a,b)=>b.clientWidth*b.clientHeight-a.clientWidth*a.clientHeight)[0];
      this.presentationVideo=toWeak(video);
    }
    if(!video){this.noPresentationVideoAt=Date.now();return;}
    if(fromWeak(this.presentationObserved)!==video){
      this.stopPresentation();this.presentationObserved=toWeak(video);
      this.presentationChanged=()=>{
        if(this.presentationTimer)return;
        this.presentationTimer=this.contentWindow.setTimeout(()=>{this.presentationTimer=null;this.reportPresentation();},250);
      };
      this.presentationResize=new this.contentWindow.ResizeObserver(this.presentationChanged);
      this.presentationResize.observe(video);
      if(video.parentElement)this.presentationResize.observe(video.parentElement);
      const playerRoot=video.closest('.html5-video-player, .video-layout, .aon-fs-ui, .allplay');
      if(playerRoot&&playerRoot!==video.parentElement)this.presentationResize.observe(playerRoot);
      this.presentationAttrs=new this.contentWindow.MutationObserver(this.presentationChanged);
      this.presentationAttrs.observe(video,{attributes:true,attributeFilter:['class','style']});
      if(playerRoot)this.presentationAttrs.observe(playerRoot,{attributes:true,attributeFilter:['class','style','hidden']});
      else if(video.parentElement)this.presentationAttrs.observe(video.parentElement,{attributes:true,attributeFilter:['class','style']});
      this.playerUIEvent=()=>{this.schedulePlayerUISync();};
      this.playerTransitionEvent=e=>{
        if(e?.propertyName&&e.propertyName!=='opacity'&&e.propertyName!=='visibility'&&e.propertyName!=='transform')return;
        this.schedulePlayerUISync();
      };
      this.playerUIObserver=new this.contentWindow.MutationObserver(this.playerUIEvent);
      this.observedControlNodes=[];
      this.hasDirectPlayerUIObserver=false;
      if(playerRoot){
        // Observe the player root and known control bars directly without subtree:true
        // so progress bar, subtitle and buffer mutations do not trigger layout flushes.
        this.playerUIObserver.observe(playerRoot,{attributes:true,attributeFilter:['class','style','hidden']});
        const controlTargets=[
          ...playerRoot.querySelectorAll('.ytp-chrome-bottom, .interface-top, .interface-bottom, :scope > .bottom-0, .allplay__controls')
        ];
        for(const ctrl of controlTargets){
          this.playerUIObserver.observe(ctrl,{attributes:true,attributeFilter:['class','style','hidden']});
          ctrl.addEventListener('transitionend',this.playerTransitionEvent,true);
          this.observedControlNodes.push(toWeak(ctrl));
        }
        this.hasDirectPlayerUIObserver=true;
      }else{
        const nativeBar=video.controls?video.openOrClosedShadowRoot?.querySelector?.('.videocontrols .controlBar'):null;
        if(nativeBar){
          this.playerUIObserver.observe(nativeBar,{attributes:true,attributeFilter:['hidden','fadeout','class','style']});
          nativeBar.addEventListener?.('transitionend',this.playerTransitionEvent,true);
          this.observedControlNodes.push(toWeak(nativeBar));
          this.hasDirectPlayerUIObserver=true;
        }
      }
      this.observedPlayerRoot=toWeak(playerRoot);
      this.contentWindow.addEventListener('resize',this.presentationChanged);
      this.contentWindow.addEventListener('scroll',this.presentationChanged,{capture:true,passive:true});
      for(const name of ['play','pause','ended'])video.addEventListener(name,this.playerUIEvent);
    }
    this.reportPresentation();
    this.observeGenericPlayerTargets(video);
    this.syncPlayerUI(video);
    if(!this.genericSettleTimers)this.scheduleGenericSettle(video);
  }
  schedulePlayerUISync(){
    if(this.document.hidden||this.playerUISyncPending)return;
    this.playerUISyncPending=true;
    this.playerUISyncTimer=this.contentWindow.setTimeout(()=>{
      this.playerUISyncPending=false;
      this.playerUISyncTimer=null;
      this.syncPlayerUI();
    },100);
  }
  clearGenericSettle(){
    if(this.genericSettleTimers){
      for(const id of this.genericSettleTimers)this.contentWindow?.clearTimeout?.(id);
      this.genericSettleTimers=null;
    }
  }
  scheduleGenericSettle(v=this.currentPlayerVideo()){
    this.clearGenericSettle();
    const inFullscreenOrPageSized=!!(this.document?.fullscreenElement||this.chromeFullscreen||this.lastPresentationPageSized);
    // Known players and native controls are fully driven by targeted observers.
    // Unknown players get at most two bounded one-shot checks after activity, never an infinite interval.
    const shouldSettle=!this.hasDirectPlayerUIObserver&&inFullscreenOrPageSized&&!!v?.isConnected&&!v.paused&&!v.ended&&!this.document?.hidden&&this.playerUIState?.visible!==false;
    if(!shouldSettle||typeof this.contentWindow?.setTimeout!=='function')return;
    this.genericSettleTimers=[2200,4500].map(delay=>this.contentWindow.setTimeout(()=>{
      const cur=this.currentPlayerVideo();
      const active=!!(this.document?.fullscreenElement||this.chromeFullscreen||this.lastPresentationPageSized);
      if(this.document?.hidden||!active||!cur?.isConnected||cur.paused||cur.ended){this.clearGenericSettle();return;}
      this.observeGenericPlayerTargets(cur);
      const state=this.syncPlayerUI(cur);
      if(state&&!state.visible)this.clearGenericSettle();
    },delay));
  }
  findPlayerSurface(v){
    const w=this.contentWindow;
    if(!v||!w||typeof this.document?.elementFromPoint!=='function')return null;
    const r=v.getBoundingClientRect();
    const left=Math.max(0,r.left),right=Math.min(w.innerWidth,r.right);
    const top=Math.max(0,r.top),bottom=Math.min(w.innerHeight,r.bottom);
    if(right<=left||bottom<=top)return null;
    const x=(left+right)/2,y=(top+bottom)/2;
    let surface=this.document.elementFromPoint(x,y);
    for(let i=0;surface&&surface!==v&&i<16;i++){
      const shadow=surface.openOrClosedShadowRoot;
      const next=shadow?.elementFromPoint?.(x,y);if(!next||next===surface)break;surface=next;
    }
    return surface;
  }
  disconnectGenericObserver(){
    this.genericObserver?.disconnect?.();this.genericObserver=null;
    const tn=fromWeak(this.observedGenericTransitionNode);
    if(tn&&this.playerTransitionEvent)tn.removeEventListener?.('transitionend',this.playerTransitionEvent,true);
    this.observedGenericTransitionNode=null;
    this.observedFullscreenRoot=null;this.observedSurface=null;
  }
  observeGenericPlayerTargets(v=this.currentPlayerVideo()){
    if(this.hasDirectPlayerUIObserver||!v?.isConnected||typeof this.contentWindow?.MutationObserver!=='function')return;
    const inFullscreenOrPageSized=!!(this.document?.fullscreenElement||this.chromeFullscreen||this.lastPresentationPageSized);
    if(!inFullscreenOrPageSized){this.disconnectGenericObserver();return;}
    const fs=this.document.fullscreenElement||null;
    const surface=this.findPlayerSurface(v);
    if(this.genericObserver&&fromWeak(this.observedFullscreenRoot)===fs&&fromWeak(this.observedSurface)===surface)return;
    this.disconnectGenericObserver();
    const NOISY=new Set(['aria-valuenow','aria-valuetext','value','title','data-time','data-progress']);
    this.genericObserver=new this.contentWindow.MutationObserver(records=>{
      for(const r of records){
        if(r.type==='childList'||!NOISY.has(r.attributeName)){this.schedulePlayerUISync();return;}
      }
    });
    const observed=new Set();
    const observeNode=(node,opts)=>{
      if(!node||observed.has(node))return;
      observed.add(node);
      try{this.genericObserver.observe(node,opts);}catch{}
    };
    const stopAt=fs||this.document.body||null;
    if(fs)observeNode(fs,{attributes:true,childList:true});
    if(surface)observeNode(surface,{attributes:true});
    const addAncestors=start=>{
      let cur=start,hops=0;
      while(cur&&hops++<6){
        observeNode(cur,{attributes:true,attributeFilter:['class','style','hidden']});
        if(cur===stopAt)break;
        cur=cur.parentElement||cur.getRootNode?.()?.host||null;
      }
    };
    addAncestors(v);
    if(surface&&surface!==v)addAncestors(surface);
    const transTarget=fs||v.parentElement;
    if(transTarget&&this.playerTransitionEvent){
      transTarget.addEventListener?.('transitionend',this.playerTransitionEvent,true);
      this.observedGenericTransitionNode=toWeak(transTarget);
    }
    this.observedFullscreenRoot=toWeak(fs);
    this.observedSurface=toWeak(surface);
  }
  reportPresentation(){
    const v=fromWeak(this.presentationVideo),w=this.contentWindow;
    if(v?.isConnected&&!v.isCloningElementVisually){
      const r=v.getBoundingClientRect();
      const covers=r.width>=w.innerWidth-8&&r.height>=w.innerHeight-8&&Math.abs(r.x)<=8&&Math.abs(r.y)<=8;
      this.lastPresentationPageSized=covers;
      const x=w.mozInnerScreenX+r.x,y=w.mozInnerScreenY+r.y;
      const key=`1:${covers?1:0}:${Math.round(x)}:${Math.round(y)}:${Math.round(r.width)}:${Math.round(r.height)}`;
      if(key===this.lastPresentationKey)return;
      this.lastPresentationKey=key;
      this.observeGenericPlayerTargets(v);
      this.scheduleGenericSettle(v);
      this.sendAsyncMessage('VideoPresentation',{video:true,pageSized:covers,x,y,width:r.width,height:r.height});
    }else{
      this.lastPresentationPageSized=false;
      if(this.lastPresentationKey==='0')return;
      this.lastPresentationKey='0';
      this.disconnectGenericObserver();
      this.clearGenericSettle();
      this.sendAsyncMessage('VideoPresentation',{video:false,pageSized:false});
    }
  }
  playerElementVisible(el){
    if(!el||!el.isConnected||el.hidden)return false;
    const r=el.getBoundingClientRect();if(r.width<=0||r.height<=0)return false;
    for(let n=el;n;n=n.parentElement||n.getRootNode()?.host){
      if(n.hidden)return false;
      const s=this.contentWindow.getComputedStyle(n);
      if(s.display==='none'||s.visibility==='hidden'||s.visibility==='collapse'||Number(s.opacity)<=.01)return false;
    }
    return true;
  }
  currentPlayerVideo(){
    // A player may replace <video> without navigating the document. Never
    // let a detached presentation reference mask the currently bound video.
    return [this.trackedVideo,this.fullscreenVideo,this.presentationVideo]
      .map(ref=>ref?.get()).find(video=>video?.isConnected)||null;
  }
  syncCursorControls(video=this.currentPlayerVideo()){
    const controls=video?.openOrClosedShadowRoot?.querySelector('.videocontrols');
    const prev=fromWeak(this.cursorControls);
    if(prev&&prev!==controls)prev.removeAttribute('data-ultimate-cursor-hidden');
    this.cursorControls=toWeak(controls);
    controls?.toggleAttribute('data-ultimate-cursor-hidden',!!this.idle);
  }
  releasePipVisibility(){
    const owned=this.pipVisibilityOwner;if(!owned)return;
    const toggle=fromWeak(owned.toggleRef);
    const style=toggle?.style;
    // Restore only our own override; leave any later native change intact.
    if(style&&style.getPropertyValue('display')==='none'&&style.getPropertyPriority('display')==='important'){
      if(owned.value)style.setProperty('display',owned.value,owned.priority);
      else style.removeProperty('display');
    }
    this.pipVisibilityOwner=null;
  }
  syncPipVisibility(){
    const controls=this.currentPlayerVideo()?.openOrClosedShadowRoot?.querySelector('.videocontrols');
    const toggle=controls?.querySelector?.('#pictureInPictureToggle');
    if(fromWeak(this.pipVisibilityOwner?.toggleRef)!==toggle)this.releasePipVisibility();
    if(!toggle?.style)return;
    const hide=!!this.idle||controls.getAttribute('data-ultimate-player-ui')==='hidden';
    if(!hide){this.releasePipVisibility();return;}
    if(!this.pipVisibilityOwner)this.pipVisibilityOwner={toggleRef:toWeak(toggle),value:toggle.style.getPropertyValue('display'),priority:toggle.style.getPropertyPriority('display')};
    if(toggle.style.getPropertyValue('display')!=='none'||toggle.style.getPropertyPriority('display')!=='important')toggle.style.setProperty('display','none','important');
  }
  releaseCursorNoneCSS(){
    const prev=fromWeak(this.cursorNoneTarget);
    prev?.removeAttribute?.('data-ultimate-cursor-none');
    this.cursorNoneTarget=null;
  }
  syncCursorNoneCSS(target,hide){
    if(fromWeak(this.cursorNoneTarget)!==target)this.releaseCursorNoneCSS();
    if(!target||!hide){this.releaseCursorNoneCSS();return;}
    target.setAttribute?.('data-ultimate-cursor-none','');
    this.cursorNoneTarget=toWeak(target);
  }
  syncPlayerUI(v=this.currentPlayerVideo()){

    if(!v?.isConnected||!Services.prefs.getBoolPref('mod.zenliquid.video-companion.enabled',true)){this.stopPresentation();return;}
    const shadow=v.openOrClosedShadowRoot,controls=shadow?.querySelector('.videocontrols');
    let visible=false,source='video-css',cursorNoneTarget=null;
    const youtube=v.closest('.html5-video-player');
    const ytBottom=youtube?.querySelector('.ytp-chrome-bottom');
    if(ytBottom){
      source='youtube-controls';visible=!youtube.classList.contains('ytp-autohide')&&this.playerElementVisible(ytBottom);
    }else{
      const ani=v.closest('.video-layout');
      if(ani?.querySelector('.interface-top, .interface-bottom')){
        source='aniliberty-controls';visible=[...ani.querySelectorAll('.interface-top, .interface-bottom')].some(el=>this.playerElementVisible(el));
      }else{
        const animeon=v.matches('video.player-video')?v.closest('.aon-fs-ui'):null;
        if(animeon?.querySelector(':scope > .bottom-0 button')){
          // AnimeOn's own player fades its controls but keeps cursor:pointer
          // on the video, including at the physical display edge.
          source='animeon-controls';visible=this.playerElementVisible(animeon.querySelector(':scope > .bottom-0'));
          cursorNoneTarget=animeon;
        }else{
          const allplay=v.closest('.allplay');
          const allplayControls=allplay?.querySelector('.allplay__controls');
          if(allplayControls){
            // Alloha/Allplay hides its controls with a class, and only sets
            // cursor:none for its own fullscreen, not in the host page's fullscreen.
            source='allplay-controls';visible=!allplay.classList.contains('allplay--hide-controls')&&this.playerElementVisible(allplayControls);
            cursorNoneTarget=allplay;
          }else if(v.controls&&controls?.querySelector('.controlBar')){
            source='native-controls';visible=this.playerElementVisible(controls.querySelector('.controlBar'));
          }else{
            // Okko publishes cursor:none on a sibling overlay, not on <video>.
            // Read the actual page surface at the visible video's centre; do not
            // depend on hashed site classes or the physical pointer's location.
            source='player-surface-css';
            const surface=this.findPlayerSurface(v);
            visible=!!surface&&this.contentWindow.getComputedStyle(surface).cursor!=='none';
          }
        }
      }
    }
    this.playerUIState={visible,source};
    const inFullscreenOrPageSized=!!(this.document?.fullscreenElement||this.chromeFullscreen||this.lastPresentationPageSized);
    this.syncCursorNoneCSS(cursorNoneTarget,inFullscreenOrPageSized&&!visible);
    const prevUI=fromWeak(this.playerUIControls);
    if(prevUI&&prevUI!==controls){
      prevUI.removeAttribute('data-ultimate-player-ui');
    }
    this.playerUIControls=toWeak(controls);
    this.syncCursorControls(v);
    const value=visible?'visible':'hidden';
    if(controls&&controls.getAttribute('data-ultimate-player-ui')!==value)controls.setAttribute('data-ultimate-player-ui',value);
    this.syncPipVisibility();
    if(inFullscreenOrPageSized){
      if(!visible)this.clearGenericSettle();
      if(this.lastNotifiedUIVisible!==visible){
        this.lastNotifiedUIVisible=visible;
        if(typeof this.sendAsyncMessage==='function')this.sendAsyncMessage('PlayerUIStateChanged',{visible,source});
      }
    }else{
      this.lastNotifiedUIVisible=null;
    }
    return this.playerUIState;
  }
  stopPresentation(){
    this.clearGenericSettle();
    this.disconnectGenericObserver();
    if(this.playerUISyncTimer)this.contentWindow.clearTimeout(this.playerUISyncTimer);
    this.playerUISyncTimer=null;this.playerUISyncPending=false;
    this.lastNotifiedUIVisible=null;
    fromWeak(this.playerUIControls)?.removeAttribute('data-ultimate-player-ui');
    this.playerUIControls=null;this.playerUIState=null;
    fromWeak(this.cursorControls)?.removeAttribute('data-ultimate-cursor-hidden');this.cursorControls=null;
    this.releaseCursorNoneCSS();
    this.releasePipVisibility();
    this.presentationResize?.disconnect();this.presentationResize=null;
    this.presentationAttrs?.disconnect();this.presentationAttrs=null;
    this.playerUIObserver?.disconnect();this.playerUIObserver=null;
    this.hasDirectPlayerUIObserver=false;
    if(this.observedControlNodes&&this.playerTransitionEvent){
      for(const ref of this.observedControlNodes)fromWeak(ref)?.removeEventListener?.('transitionend',this.playerTransitionEvent,true);
    }
    this.observedControlNodes=[];
    const observedVideo=fromWeak(this.presentationObserved);
    if(observedVideo&&this.playerUIEvent){
      for(const name of ['play','pause','ended'])observedVideo.removeEventListener(name,this.playerUIEvent);
    }
    this.observedPlayerRoot=null;this.playerUIEvent=null;this.playerTransitionEvent=null;
    if(this.presentationChanged){this.contentWindow.removeEventListener('resize',this.presentationChanged);this.contentWindow.removeEventListener('scroll',this.presentationChanged,{capture:true});}
    if(this.presentationTimer)this.contentWindow.clearTimeout(this.presentationTimer);
    this.presentationTimer=null;this.presentationObserved=null;this.lastPresentationKey=null;this.lastPresentationPageSized=false;
  }
  readCursor(point){
    const w=this.contentWindow,rawX=point.x-w.mozInnerScreenX,rawY=point.y-w.mozInnerScreenY;
    if(rawX<0||rawY<0||rawX>w.innerWidth||rawY>w.innerHeight||w.innerWidth<=0||w.innerHeight<=0)return {inside:false};
    // Quartz can place the hotspot exactly on the display boundary. DOM hit testing
    // uses a half-open viewport; sample the final device pixel, never outside it.
    const pixel=1/(w.devicePixelRatio||1);
    const x=Math.min(rawX,w.innerWidth-pixel),y=Math.min(rawY,w.innerHeight-pixel);
    let node=this.document.elementFromPoint(x,y);
    if(!node)return {inside:false};
    for(let i=0;i<16;i++){
      const shadow=node.openOrClosedShadowRoot;
      if(!shadow?.elementFromPoint)break;
      const next=shadow.elementFromPoint(x,y);if(!next||next===node)break;node=next;
    }
    let child=null;
    if(node.localName==='iframe'||node.localName==='frame')child=node.browsingContext?.id||null;
    let css=w.getComputedStyle(node).cursor;
    const v=this.currentPlayerVideo();
    const animeon=v?.isConnected&&v.matches('video.player-video')?v.closest('.aon-fs-ui'):null;
    const allplay=v?.isConnected?v.closest('.allplay'):null;
    if(animeon?.contains(node)||allplay?.contains(node)){
      const r=v.getBoundingClientRect(),ui=this.syncPlayerUI();
      if(x>=r.left&&x<r.right&&y>=r.top&&y<r.bottom&&(ui?.source==='animeon-controls'||ui?.source==='allplay-controls')&&!ui.visible)css='none';
    }
    return {inside:true,css:css.includes('url(')?'custom':css,child};
  }
  pipSyncDiagnostics(){
    try{
      const video=this.currentPlayerVideo(),pageVideo=this.document.querySelector('video');
      const controls=video?.openOrClosedShadowRoot?.querySelector('.videocontrols');
      const pageControls=pageVideo?.openOrClosedShadowRoot?.querySelector('.videocontrols');
      const toggle=controls?.querySelector('#pictureInPictureToggle');
      return {revision:'pip-direct-hide-1',idle:!!this.idle,settlePending:!!this.genericSettleTimers,
        inlineDisplay:toggle?.style.getPropertyValue('display')||null,inlinePriority:toggle?.style.getPropertyPriority('display')||null,
        trackedConnected:!!this.trackedVideo?.get()?.isConnected,
        presentationConnected:!!this.presentationVideo?.get()?.isConnected,
        fullscreenConnected:!!this.fullscreenVideo?.get()?.isConnected,
        hasVideo:!!video,hasPageVideo:!!pageVideo,sameVideo:video===pageVideo,
        hasControls:!!controls,sameUI:controls===fromWeak(this.playerUIControls),sameCursor:controls===fromWeak(this.cursorControls),
        cursorMarker:!!controls?.hasAttribute('data-ultimate-cursor-hidden'),
        uiMarker:controls?.getAttribute('data-ultimate-player-ui')||null,
        pageCursorMarker:!!pageControls?.hasAttribute('data-ultimate-cursor-hidden'),
        pageUIMarker:pageControls?.getAttribute('data-ultimate-player-ui')||null};
    }catch(e){return {revision:'pip-direct-hide-1',error:String(e)}}
  }
  receiveMessage(message) {
    if(message.name==='CursorPolicy'){
      // Reconcile the current UA widget on the existing cursor poll. Firefox
      // can recreate it while the cursor remains hidden, without a new edge.
      if(typeof message.data.cursorHidden==='boolean')this.setIdle(message.data.cursorHidden);
      const policy=this.readCursor(message.data);
      if(message.data.diagnostics)policy.pip=this.pipSyncDiagnostics();
      return policy;
    }
    if(message.name==='PlayerUIState')return this.syncPlayerUI();
    if(message.name==='WatchPresentation'){this.watchPresentation();return;}
    if(message.name==='FullscreenContext'){
      this.chromeFullscreen=message.data.active;
      this.handleEvent({type:'fullscreenchange'});
      return;
    }
    if(message.name==='Candidate') {
      const {PictureInPictureChild}=ChromeUtils.importESModule('moz-src:///toolkit/actors/PictureInPictureChild.sys.mjs');
      const launcher=this.manager.getActor('PictureInPictureLauncher');
      const v=launcher.findVideoToPiP(this.document);
      this.candidateVideo=v?Cu.getWeakReference(v):null;
      return v&&!v.muted&&PictureInPictureChild.videoIsPlaying(v)&&PictureInPictureChild.videoIsPiPEligible(v)?v.clientWidth*v.clientHeight:0;
    }
    if(message.name==='PlaybackState'){const v=this.candidateVideo?.get();return {cloning:!!v?.isCloningElementVisually,paused:v?.paused??true};}
    if(message.name==='Restore') {
      const v=this.candidateVideo?.get();
      if(v?.isCloningElementVisually)v.stopCloningElementVisually();
    }
    if(message.name==='CursorIdle')this.setIdle(message.data.idle);
  }
  setIdle(idle) {
    this.idle=idle;
    // A separate hide-only reason: never overwrite the player's own UI state.
    this.syncCursorControls();
    this.syncPipVisibility();
    const fs=this.document.fullscreenElement;
    if(fs)fs.toggleAttribute('data-ultimate-video-idle',idle);
    this.document.documentElement.toggleAttribute('data-ultimate-video-idle',!!this.chromeFullscreen&&idle);
    if(idle)this.hasIdleAttr=true;
    else if(!fs&&!this.chromeFullscreen)this.hasIdleAttr=false;
  }
  bindControls(video){
    if(this._bindingControls)return;
    this._bindingControls=true;
    try{
      if(fromWeak(this.trackedVideo)!==video){
        const old=fromWeak(this.trackedVideo);
        if(old&&this.playbackListener)for(const name of ['play','pause','ended'])old.removeEventListener(name,this.playbackListener);
        this.trackedVideo=toWeak(video);
        this.playbackListener=event=>this.handleEvent(event);
        // Media events inside a closed author shadow tree do not reach the actor's document listener.
        if(video.getRootNode()!==this.document)for(const name of ['play','pause','ended'])video.addEventListener(name,this.playbackListener);
      }
      if(fromWeak(this.presentationVideo)!==video)this.watchPresentation(video);
      else this.observeGenericPlayerTargets(video);
      const shadow=video.openOrClosedShadowRoot;
      if(!shadow)return;
      if(fromWeak(this.observedShadow)!==shadow){
        this.controlObserver?.disconnect();this.observedShadow=toWeak(shadow);
        const weakVideo=toWeak(video);
        this.controlObserver=new this.contentWindow.MutationObserver(()=>{
          if(this._bindingControls)return;
          const current=fromWeak(weakVideo);
          if(current?.isConnected)this.bindControls(current);
        });
        this.controlObserver.observe(shadow,{chromeOnlyNodes:true,subtree:true,childList:true,attributes:true,attributeFilter:['hidden','inDOMFullscreen']});
      }
      const controls=shadow.querySelector('.videocontrols');
      if(controls&&controls!==fromWeak(this.controls)){
        this.controls=toWeak(controls);
        const toggle=controls.querySelector('#pictureInPictureToggle');
        this.toggle=toWeak(toggle);
        this.originalHidden=toggle?.hidden;
      }
      const toggle=fromWeak(this.toggle);
      if(toggle&&toggle.hidden&&Services.prefs.getBoolPref('media.videocontrols.picture-in-picture.video-toggle.enabled',true)&&!video.isCloningElementVisually&&toggle.getAttribute('policy')!=='hidden')toggle.hidden=false;
      if(controls&&controls.getAttribute('data-ultimate-fullscreen-video')!=='active')controls.setAttribute('data-ultimate-fullscreen-video','active');
      this.syncPlayerUI(video);
      this.setIdle(!!this.idle);
    }finally{this._bindingControls=false;}
  }

  cleanup() {
    this.clearGenericSettle();
    this.disconnectGenericObserver();
    this.releaseCursorNoneCSS();
    this.lastNotifiedUIVisible=null;
    const tracked=fromWeak(this.trackedVideo);
    if(tracked&&this.playbackListener)for(const name of ['play','pause','ended'])tracked.removeEventListener(name,this.playbackListener);
    this.trackedVideo=null;this.playbackListener=null;
    this.controlObserver?.disconnect();this.controlObserver=null;this.observedShadow=null;this.idle=false;
    if(this.timer)this.contentWindow.clearTimeout(this.timer);
    this.timer=null;
    if(this.hasIdleAttr){
      for(const el of this.document.querySelectorAll('[data-ultimate-video-idle]'))el.removeAttribute('data-ultimate-video-idle');
      this.hasIdleAttr=false;
    }
    const controls=fromWeak(this.controls);
    if(controls)controls.removeAttribute('data-ultimate-fullscreen-video');
    const toggle=fromWeak(this.toggle);
    if(toggle&&this.originalHidden!=null)toggle.hidden=this.originalHidden;
    fromWeak(this.cursorControls)?.removeAttribute('data-ultimate-cursor-hidden');this.cursorControls=null;
    this.releasePipVisibility();
    this.controls=null;this.toggle=null;this.originalHidden=null;
  }
  handleEvent(event) {
    const d=this.document;
    // Fast path: ignore pointer/keyboard events when not in fullscreen video.
    if(event.type==='mousemove'||event.type==='pointerdown'||event.type==='keydown'){
      if(!this.wasVideoFullscreen&&!d.fullscreenElement&&!this.chromeFullscreen)return;
    }
    if(event.type==='visibilitychange'||event.type==='play'||event.type==='pause'||event.type==='ended'){
      const cur=this.currentPlayerVideo();
      if(cur){this.observeGenericPlayerTargets(cur);this.syncPlayerUI(cur);this.scheduleGenericSettle(cur);}
    }
    if(event.type==='play'||event.type==='loadedmetadata')this.watchPresentation(event.target);
    if(event.type==='pagehide'){this.stopPresentation();this.sendAsyncMessage('VideoPresentation',{video:false,pageSized:false});}
    if(event.type==='fullscreenchange'||event.type==='pagehide')this.fullscreenVideo=null;
    if(event.type==='play'&&event.target?.localName==='video')this.fullscreenVideo=toWeak(event.target);
    if(event.type==='mousemove'&&Number.isFinite(event.screenX)&&Number.isFinite(event.screenY)){
      if(event.screenX===this.lastX&&event.screenY===this.lastY&&(!this.idle||!event.isTrusted))return;
      this.lastX=event.screenX;this.lastY=event.screenY;
    }
    if(!Services.prefs.getBoolPref('mod.zenliquid.video-companion.enabled',true)){if(this.wasVideoFullscreen||this.controls)this.cleanup();return;}
    const video=this.findFullscreenVideo();
    if(event.type==='pagehide'||!video){
      if(this.wasVideoFullscreen||this.controls||this.trackedVideo||this.hasIdleAttr)this.cleanup();
      if(this.wasVideoFullscreen)this.sendAsyncMessage('FullscreenState',{video:false,playing:false});
      this.wasVideoFullscreen=false;
      return;
    }
    const wasIdle=!!this.idle;
    this.wasVideoFullscreen=true;
    this.bindControls(video);
    const playing=!video.paused&&!video.ended;
    if(event.type==='fullscreenchange'||event.type==='play'||event.type==='pause'||event.type==='ended'){
      this.observeGenericPlayerTargets(video);
      this.scheduleGenericSettle(video);
      this.sendAsyncMessage('FullscreenState',{video:true,playing,score:video.clientWidth*video.clientHeight});
    }else if(wasIdle||!this.lastActivity||Date.now()-this.lastActivity>120){
      this.lastActivity=Date.now();
      this.scheduleGenericSettle(video);
      this.sendAsyncMessage('VideoActivity',{kind:event.type});
    }
  }
  didDestroy(){try{this.stopPresentation();this.cleanup();}catch{}}
}
