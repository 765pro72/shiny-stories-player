(()=>{
 const $=s=>document.querySelector(s);let catalog=[],model,selected,clothes,loadSerial=0,voiceSerial=0,voicePending=false,audio=null,userGesture=false,lastVoice=null;
 let prefs={idol:'1',outfit:'1040010010-plain',volume:60,idle:true,silent:false,language:"zh",trustById:{}};try{Object.assign(prefs,JSON.parse(localStorage.getItem('home')||'{}'))}catch{}
 if(localStorage.getItem('shiny.homeSilent')==='1')prefs.silent=true;
 try{if(localStorage.getItem('shiny.homeSilentCleanFixV1')!=='1'){if(prefs.silent||localStorage.getItem('shiny.homeSilent')==='1'){prefs.silent=false;localStorage.setItem('shiny.homeSilent','0');const v=JSON.stringify(prefs);localStorage.setItem('home',v);window.desktop?.saveState?.({home:v});}localStorage.setItem('shiny.homeSilentCleanFixV1','1');}}catch{}
 // One-time default migration: ensure Home subtitle defaults to Chinese-only (JP fallback when missing) instead of legacy bilingual 'both'
 try{if(localStorage.getItem('shiny.homeSubZhDefaultV1')!=='1'){if(prefs.language==='both'||!['zh','both','jp'].includes(prefs.language)){prefs.language='zh';const v=JSON.stringify(prefs);localStorage.setItem('home',v);window.desktop?.saveState?.({home:v});}localStorage.setItem('shiny.homeSubZhDefaultV1','1');}}catch{}
 // CSS must override autoDensity's fixed inline logical size at desktop resolutions.
 const isMobile=/ShinyStoriesAndroid|Android|iPhone|iPad|iPod|Mobile|HarmonyOS|JoyTrans|Droitong|KirinSoC/i.test(navigator.userAgent)||document.documentElement.dataset.platform==='android'||document.documentElement.dataset.mobile==='1';
 const isJoyTrans=document.documentElement.dataset.joytrans==='1'||document.documentElement.dataset.kirin==='1';
 if(window.PIXI?.settings&&window.PIXI?.MIPMAP_MODES)PIXI.settings.MIPMAP_TEXTURES=PIXI.MIPMAP_MODES.ON;
 const initRes=isJoyTrans?1.5:isMobile?Math.min(2,Math.max(1.5,window.devicePixelRatio||1.5)):Math.min(2.8,Math.max(1.6,((window.innerWidth||1380)*(window.devicePixelRatio||1))/1136));
 const app=new PIXI.Application({width:1136,height:640,resolution:initRes,autoDensity:true,backgroundAlpha:0,antialias:!isMobile,preserveDrawingBuffer:!isMobile,powerPreference:isMobile?'default':'high-performance'});
 const applySpineFps=(mode)=>{const v=mode||(localStorage.getItem('shiny.spineFps')||(isJoyTrans?'30':isMobile?'60':'auto'));app.ticker.maxFPS=v==='30'?30:v==='60'?60:0;};
 applySpineFps();
 $('#idol').append(app.view);app.view.style.width='100%';app.view.style.height='100%';
 window.ShinyAnime4K?.attach(app,{fill:true});
 const qualitySettings=document.createElement('section');$('#wardrobeClose').before(qualitySettings);window.ShinyAnime4K?.mountControl(qualitySettings,{detailed:true});
 const fpsRow=document.createElement('label');fpsRow.style.marginTop='8px';fpsRow.textContent='立绘刷新率（Spine 原生插值）';const fpsSel=document.createElement('select');fpsSel.id='spineFpsSelect';fpsSel.innerHTML='<option value="auto">跟随屏幕高刷（60 / 120 / 144Hz）</option><option value="60">标准 60fps</option><option value="30">省电 30fps（卓易通推荐）</option>';fpsSel.value=localStorage.getItem('shiny.spineFps')||(isJoyTrans?'30':isMobile?'60':'auto');fpsSel.onchange=()=>{localStorage.setItem('shiny.spineFps',fpsSel.value);window.desktop?.saveState?.({'shiny.spineFps':fpsSel.value});applySpineFps(fpsSel.value);};fpsRow.append(fpsSel);qualitySettings.append(fpsRow);
 const idleSel=$('#idleIntervalSelect'),idleCustomWrap=$('#idleCustomWrap'),idleVal=$('#idleCustomValue'),idleUnit=$('#idleCustomUnit'),chkIdleCompat=$('#idleTalk');
 const IDLE_PRESETS=new Set([0,60,180,300,480,600,-1]);
 const syncIdleUI=()=>{
  const raw=prefs.idle===false?-1:(Number.isFinite(Number(prefs.idleIntervalSec))?Number(prefs.idleIntervalSec):0);
  if(chkIdleCompat)chkIdleCompat.checked=raw>=0;
  if(!idleSel)return;
  if(IDLE_PRESETS.has(raw)){
   idleSel.value=String(raw);
   if(idleCustomWrap)idleCustomWrap.style.display='none';
  }else{
   idleSel.value='custom';
   if(idleCustomWrap)idleCustomWrap.style.display='flex';
   const useMin=raw>=60&&raw%60===0;
   if(idleUnit)idleUnit.value=useMin?'min':'sec';
   if(idleVal)idleVal.value=String(useMin?Math.round(raw/60):Math.max(5,Math.round(raw)));
  }
 };
 const applyIdleSec=(sec)=>{
  const n=sec<0?-1:(sec===0?0:Math.max(5,Math.min(3600,Math.round(sec))));
  prefs.idleIntervalSec=n;
  prefs.idle=n>=0;
  if(chkIdleCompat)chkIdleCompat.checked=prefs.idle;
  save();
  scheduleOfficialIdleTalk(false);
  window.homeMulti?.rescheduleConversation?.();
 };
 if(idleSel){
  syncIdleUI();
  idleSel.onchange=()=>{
   if(idleSel.value==='custom'){
    if(idleCustomWrap)idleCustomWrap.style.display='flex';
    const v=Math.max(1,Number(idleVal?.value)||5);
    const mult=idleUnit?.value==='sec'?1:60;
    applyIdleSec(v*mult);
   }else{
    if(idleCustomWrap)idleCustomWrap.style.display='none';
    applyIdleSec(Number(idleSel.value)||0);
   }
  };
  const onCustom=()=>{
   if(idleSel.value!=='custom')return;
   const v=Math.max(1,Number(idleVal?.value)||5);
   const mult=idleUnit?.value==='sec'?1:60;
   applyIdleSec(v*mult);
  };
  idleVal?.addEventListener('change',onCustom);
  idleUnit?.addEventListener('change',onCustom);
 }
 // Idle clips contain an intro and a loop_start event. Narrow the animation
 // range at that event, before the runtime renders a frame from the intro again.
 function installIdleLoop(m){m.state.addListener({event(entry,event){if(entry.trackIndex!==0||!entry.loop||!entry.animation.name.startsWith('wait')||event.data?.name!=='loop_start'||entry.animationStart>0)return;const start=event.time;if(start<=0||start>=entry.animationEnd)return;entry.animationStart=start;entry.trackTime=0;entry.trackLast=0;entry.nextTrackLast=0;entry.animationLast=start;entry.nextAnimationLast=start}})}
 window.installHomeIdleLoop=installIdleLoop;
 window.homeStage={app,prefs,getCatalog:()=>catalog,getModel:()=>model,getSelected:()=>selected,getOutfit:()=>clothes,getAudio:()=>audio,chooseIdol,setOutfit,save,stop,speak};
 function showSubtitle(v){window.currentSubtitleVoice=v;const clean=t=>(t||'').replace(/\\n/g,'\n');const original=clean(v.original),override=(()=>{try{const map=JSON.parse(localStorage.getItem('overrides')||'{}')['home:voices']||{};return map[v.id]||map[v.original]||map[original]||map[v.path]||''}catch(e){return''}})(),translation=override?clean(override):clean(v.translation);$('#greeting').textContent=prefs.language==='jp'?original||'这条语音的原文暂未收录。':prefs.language==='both'&&translation?translation+'\n'+original:translation||original||'这条语音的台词暂未收录，待补字幕。';$('.caption strong').textContent=v.speaker||selected.name;const editBtn=$('#editSubtitle');if(editBtn)editBtn.disabled=false;}
window.addEventListener('translation-overrides-changed',()=>{if(window.currentSubtitleVoice)showSubtitle(window.currentSubtitleVoice);});
 function save(){const value=JSON.stringify(prefs);localStorage.setItem('home',value);window.desktop?.saveState({home:value})}
 function options(el,items){el.replaceChildren(...items.map(x=>new Option(x.label||x.name,x.key||x.id)))}
 function anim(name,track,loop=true){
  return HomeVoicePolicy.animate(model,name,track,loop);
 }
 function idle(){if(!model)return;HomeVoicePolicy.stopMouth(model);const names=model.spineData.animations.map(a=>a.name),isChibi=clothes?.isChibi||clothes?.path?.includes('/cb/')||clothes?.path?.includes('/cb_costume/'),name=isChibi?(['wait','wait_01','talk_wait'].find(n=>names.includes(n))||names[0]):(names.includes('wait1')?'wait1':names.find(n=>n.startsWith('wait')));if(name)anim(name,0);if(!anim('blank',1)){const face=model.state.getCurrent(1);if(face&&face.animation.name!=='<empty>')model.state.setEmptyAnimation(1,.3)}for(let track=2;track<model.state.tracks.length;track++){const current=model.state.getCurrent(track);if(current&&current.animation.name!=='<empty>')model.state.setEmptyAnimation(track,.3)}}
 // Official MyPage idle motion cycle: smoothly alternate among wait* clips every 10–16s while idle
 let shellActive=true;
 const isHomeActive=()=>{try{return Boolean(shellActive&&!document.hidden&&(!window.frameElement||(window.frameElement.classList.contains('is-active')&&!window.frameElement.inert)));}catch{return Boolean(shellActive&&!document.hidden);}};
 const syncTickerPower=()=>{try{if(isHomeActive()){if(typeof app.render==='function')app.render();if(!app.ticker.started)app.ticker.start();}else{if(app.ticker.started)app.ticker.stop();}}catch{}};
 let idleMotionTimer=0;
 function scheduleOfficialIdleMotion(){
  clearTimeout(idleMotionTimer);
  if(!isHomeActive())return;
  idleMotionTimer=setTimeout(()=>{
   try{
    const speaking=voicePending||(audio&&!audio.paused)||window.homeMulti?.isConversationPlaying?.();
    if(model&&isHomeActive()&&!speaking){
     const waits=model.spineData.animations.map(a=>a.name).filter(n=>/^wait\d*$/i.test(n)||/^wait_/i.test(n));
     const base=waits.includes('wait1')?'wait1':waits[0];
     const alts=waits.filter(n=>n!==base);
     if(alts.length){
      const pick=alts[Math.floor(Math.random()*alts.length)];
      anim(pick,0,false);
      if(base)model.state.addAnimation(0,base,true,0);
     }
    }
   }catch{}
   scheduleOfficialIdleMotion();
  },10000+Math.floor(Math.random()*6500));
 }
 scheduleOfficialIdleMotion();
 function stop(resetPose=true){window.dispatchEvent(new CustomEvent('home-voice',{detail:false}));voiceSerial++;voicePending=false;HomeVoicePolicy.cancelIdle(model);if(audio){audio.pause();try{audio.currentTime=0}catch{}audio=null}if(resetPose)idle();$('#voiceStatus').textContent='点击偶像，听主页原声'}
 const retryModel=document.createElement('button');retryModel.textContent='重新加载当前服装';retryModel.hidden=true;$('#outfitStatus').after(retryModel);retryModel.onclick=()=>setOutfit($('#outfitSelect').value);
 async function setOutfit(key){retryModel.hidden=true;const choice=selected.outfits.find(x=>x.key===key);if(!choice)return;delete $('#idol').dataset.sceneReady;stop();const serial=++loadSerial;$('#outfitStatus').textContent='正在加载服装…';$('#idolTouch').disabled=true;
 const url=choice.id==='1040210030'&&choice.key.endsWith('-plain')?'/home-assets/madoka/data.json':'/asset-original/'+choice.path;
 try{const spineData=await(window.getSpineData?window.getSpineData(url):new Promise((resolve,reject)=>{const loader=new PIXI.Loader();let settled=false;loader.onError.add(e=>{if(!settled){settled=true;reject(Error(e.message||'资源不可用'))}});loader.add('idol',url).load((l,r)=>{if(!settled){settled=true;r.idol?.spineData?resolve(r.idol.spineData):reject(Error('没有可用的立绘数据'))}})}) );if(serial!==loadSerial)return;const next=new PIXI.spine.Spine(spineData);try{next.skeleton.setSkinByName('normal')}catch{if(next.spineData.skins.some(x=>x.name==='default'))next.skeleton.setSkinByName('default')}next.skeleton.setToSetupPose();next.stateData.defaultMix=.3;installIdleLoop(next);const isCb=choice.isChibi||choice.path?.includes('/cb/')||choice.path?.includes('/cb_costume/');if(isCb){try{next.update(0.016);}catch{}const b=next.getLocalBounds(),bw=Math.max(40,b.width||240),bh=Math.max(40,b.height||320),fit=(640*0.56)/bh;next.scale.set(fit);next.position.set(568-(b.x+bw/2)*fit,615-(b.y+bh)*fit);}else{next.position.set(568,640);}if(model){app.stage.removeChild(model);model.destroy({children:true,texture:false,baseTexture:false})}model=next;app.stage.addChild(model);clothes=choice;options($('#voiceSelect'),[...(choice.homeVoices?.length?choice.homeVoices:selected.voices),...(selected.castingVoices||[])]);idle();try{next.update(0.016);next.skeleton.updateWorldTransform();next.updateTransform()}catch{}prefs.idol=selected.id;prefs.outfit=choice.key;prefs.outfitPath=choice.path;save();$('.caption strong').textContent=selected.name;lastVoice=null;$('#replayVoice').disabled=true;$('#greeting').textContent='点击偶像，听听她想说什么。';$('#outfitStatus').textContent='已换装：'+choice.label;$('#idolTouch').disabled=false;window.homeReady=true;
 if(window.homeMulti?.layout)window.homeMulti.layout();
 }catch(e){if(serial!==loadSerial)return;console.error('Home model load failed',choice.path,e);window.homeModelError={path:choice.path,message:e.message||String(e),stack:e.stack};retryModel.hidden=false;window.dispatchEvent(new CustomEvent('home-scene-error'));$('#outfitStatus').textContent='角色加载失败：'+(e.message||String(e))+'。可重新加载当前服装。';if(model){selected=catalog.find(x=>x.id===prefs.idol);$('#idolSelect').value=selected.id;options($('#outfitSelect'),selected.outfits);$('#outfitSelect').value=prefs.outfit;options($('#voiceSelect'),selected.voices);$('#idolTouch').disabled=false}else $('#greeting').textContent='角色加载失败，请打开看板设置查看原因并重试。';} }
 function chooseIdol(id,preferredOutfit){stop();selected=catalog.find(x=>x.id===id)||catalog[0];if(!model)$('.caption strong').textContent=selected.name;$('#trustLevel').value=prefs.trustById?.[selected.id]||0;$('#trustValue').textContent=$('#trustLevel').value;options($('#outfitSelect'),selected.outfits);options($('#voiceSelect'),selected.voices);const wanted=preferredOutfit ?? (selected.id===prefs.idol ? prefs.outfit : undefined);const key=selected.outfits.find(x=>x.key===wanted)?.key||selected.outfits[0].key;$('#outfitSelect').value=key;setOutfit(key)}
 async function speak(specific=false){if(!isHomeActive()||prefs.silent||localStorage.getItem('shiny.homeSilent')==='1')return;userGesture=true;if(!model||$('#idolTouch').disabled)return;stop(false);const hasZh=v=>Boolean(v&&v.translation&&v.translation.trim());const hasText=v=>Boolean(v&&((v.translation&&v.translation.trim())||(v.original&&v.original.trim())));const voicePool=[...(clothes?.homeVoices?.length?clothes.homeVoices:selected.voices),...(selected.castingVoices||[])];const isHomeV=v=>v.homeVoice||/^mypage_\d+_\d+$/.test(v.id);const preferZh=prefs.language!=='jp';const normalZh=preferZh?voicePool.filter(v=>hasZh(v)&&isHomeV(v)):[];const anyZh=preferZh?voicePool.filter(hasZh):[];const normalWithText=voicePool.filter(v=>hasText(v)&&isHomeV(v));const normal=normalZh.length?normalZh:anyZh.length?anyZh:normalWithText.length?normalWithText:voicePool.filter(v=>hasText(v));const list=normal.length?normal:voicePool;const region=typeof specific==='string'&&specific.startsWith('touch:')?specific.slice(6):null;const trust=Number(prefs.trustById?.[selected.id]||0);const rawAvail=region?HomeInteraction.voices(selected,clothes,trust,region):[];const zhAvail=preferZh?rawAvail.filter(hasZh):[];const available=zhAvail.length?zhAvail:rawAvail;const v=region?available[Math.floor(Math.random()*available.length)]:specific==='replay'?lastVoice:specific?voicePool.find(v=>v.id===$('#voiceSelect').value):list[Math.floor(Math.random()*list.length)];if(!v){idle();$('#voiceStatus').textContent=region?'当前信赖度下暂无此部位语音':'暂无可用主页语音';return}const serial=++voiceSerial;lastVoice=v;$('#replayVoice').disabled=false;showSubtitle(v);$('#voiceStatus').textContent='原声准备中…';
 const performance=HomeVoicePolicy.plan(model.spineData.animations.map(a=>a.name),v,{generic:clothes?.source==='story-model'||v.genericHome});
 performance.animations.forEach((name,i)=>anim(name,i,!(i===0&&performance.returnToIdle)));
 if(performance.returnToIdle&&performance.idle)model.state.addAnimation(0,performance.idle,true,0);
 window.dispatchEvent(new CustomEvent("home-voice",{detail:true}));
 const current=window.homeStage.audioFor?.(v.path)||new Audio('/asset/'+v.path);audio=current;voicePending=true;try{current.currentTime=0}catch{}current.volume=prefs.volume/100;
 current.onplaying=()=>{if(serial===voiceSerial)voicePending=false};current.onended=()=>{if(serial===voiceSerial){voicePending=false;window.dispatchEvent(new CustomEvent('home-voice',{detail:false}));HomeVoicePolicy.scheduleIdle(model,()=>{if(serial===voiceSerial)idle()},1400);$('#voiceStatus').textContent='播放结束 · 点击偶像再听一句'}};current.onerror=()=>{if(serial===voiceSerial){voicePending=false;window.dispatchEvent(new CustomEvent('home-voice',{detail:false}));idle();$('#voiceStatus').textContent='该语音暂时不可用，请重试或换一条'}};
 try{await current.play();voicePending=false;if(serial!==voiceSerial)return;const speakingMouth=HomeVoicePolicy.bindMouth(model,performance.lip,current);$('#voiceStatus').textContent=v.translation?'原声播放中 · 已有译文':v.original?'原声播放中 · 中文待补':'原声播放中 · 台词原文待补';if(speakingMouth&&HomeVoicePolicy.mouthMode(model)==='compatible')$('#voiceStatus').textContent+=' · 使用原素材兼容嘴型';if(!speakingMouth)$('#voiceStatus').textContent+=' · 当前模型未提供说话嘴型，可换用日常或剧情模型'}catch(e){voicePending=false;if(serial===voiceSerial){window.dispatchEvent(new CustomEvent('home-voice',{detail:false}));idle();$('#voiceStatus').textContent='语音未能播放，请点击重试'}} }
 $('#wardrobe').onclick=()=>{const d=$('#wardrobeDialog');d.showModal();d.setAttribute('tabindex','-1');d.focus();const sc=d.querySelector('.settings-scroll');if(sc)sc.scrollTop=0;userGesture=true};$('#wardrobeClose').onclick=()=>$('#wardrobeDialog').close();$('#idolSelect').onchange=e=>chooseIdol(e.target.value);$('#outfitSelect').onchange=e=>setOutfit(e.target.value);$('#idolTouch').onclick=e=>{if(e.detail===0)return speak();const rect=e.currentTarget.getBoundingClientRect(),y=(e.clientY-rect.top)/rect.height;return speak('touch:'+(y<.40?'head':y<.70?'breast':'belly'))};$('#trustLevel').oninput=e=>{prefs.trustById??={};prefs.trustById[selected.id]=Number(e.target.value);$('#trustValue').textContent=e.target.value;save()};$('#replayVoice').onclick=()=>speak('replay');$('#subtitleLanguage').value=prefs.language;$('#subtitleLanguage').onchange=e=>{prefs.language=e.target.value;save();if(lastVoice)showSubtitle(lastVoice)};$('#playVoice').onclick=()=>speak(true);$('#stopVoice').onclick=stop;$('#voiceVolume').value=prefs.volume;$('#idleTalk').checked=prefs.idle;$('#voiceVolume').oninput=e=>{prefs.volume=Number(e.target.value);if(audio)audio.volume=prefs.volume/100;save()};$('#idleTalk').onchange=e=>{prefs.idle=e.target.checked;userGesture=true;save()};
 function applySilent(silent){prefs.silent=!!silent;localStorage.setItem('shiny.homeSilent',prefs.silent?'1':'0');document.body.classList.toggle('home-silent',prefs.silent);const sc=$('.screen');if(sc)sc.classList.toggle('home-silent',prefs.silent);const chk=$('#homeSilent');if(chk)chk.checked=prefs.silent;if(prefs.silent){stop(true);const cap=$('.caption');if(cap)cap.style.setProperty('display','none','important');}else{const cap=$('.caption');if(cap)cap.style.removeProperty('display');}save();}
 window.homeStage.applySilent=applySilent;
 const chkSilent=$('#homeSilent');if(chkSilent){chkSilent.checked=!!prefs.silent;chkSilent.onchange=e=>applySilent(e.target.checked);}
 if(prefs.silent)applySilent(true);
 const tcApi=()=>window.parent?.ShinyTitleCall||window.ShinyTitleCall;
 const chkTitleCall=$('#bootTitleCallToggle');
 if(chkTitleCall){
  const api=tcApi();
  chkTitleCall.checked=api?api.isEnabled():(localStorage.getItem('shiny.titleCall')!=='0');
  chkTitleCall.onchange=e=>{const v=!!e.target.checked;window.ShinyTitleCall?.setEnabled?.(v);try{window.parent?.ShinyTitleCall?.setEnabled?.(v)}catch{}if(!v)try{localStorage.setItem('shiny.titleCall','0')}catch{}};
 }
 const btnPreviewTc=$('#btnPreviewTitleCall'),tcStatus=$('#titleCallPreviewStatus');
 if(btnPreviewTc){
  btnPreviewTc.onclick=async()=>{
   const api=tcApi();if(!api)return;
   if(tcStatus)tcStatus.textContent='准备播放…';
   await api.play({force:true,onPick:p=>{if(tcStatus&&p)tcStatus.textContent=`正在播放：${p.name}（${p.unit}）`;},onEnd:()=>{if(tcStatus)tcStatus.textContent+=' · 播放完成';}});
  };
 }
 window.addEventListener('message',e=>{
  if(e.origin!==location.origin)return;
  if(e.data?.type==='shiny-home-refresh-canvas'){
   try{
    if(app?.view){app.view.style.width='100%';app.view.style.height='100%';}
    if(window.homeMulti?.layout)window.homeMulti.layout();
    syncTickerPower();
   }catch{}
   return;
  }
  if(e.data?.type!=='shiny-shell-visibility')return;
  shellActive=!!e.data.active;syncTickerPower();
  if(!shellActive){clearTimeout(idleMotionTimer);clearTimeout(idleTalkTimer);stop();}
  else{scheduleOfficialIdleMotion();scheduleOfficialIdleTalk(false);}
 });
 window.homeStage.isVoiceActive=()=>Boolean(voicePending||(audio&&!audio.paused&&!audio.ended));
 let idleTalkTimer=0;const nextIdleTalkDelay=(first=false)=>{const sec=Number(prefs.idleIntervalSec||0);if(sec<0)return -1;if(sec>0)return sec*1000;return first?6500:(18000+Math.floor(Math.random()*8000));};const scheduleOfficialIdleTalk=(first=false)=>{clearTimeout(idleTalkTimer);if(!isHomeActive())return;const delay=nextIdleTalkDelay(first);if(delay<0)return;idleTalkTimer=setTimeout(()=>{const tcPlaying=Boolean(window.__shinyTitleCallPlaying||window.parent?.__shinyTitleCallPlaying);if(isHomeActive()&&prefs.idle&&!prefs.silent&&localStorage.getItem('shiny.homeSilent')!=='1'&&!$('#wardrobeDialog').open&&!voicePending&&(!audio||audio.paused)&&!tcPlaying&&!window.homeMulti?.isConversationPlaying?.())(window.homeMulti?.speakBlank||speak)();scheduleOfficialIdleTalk(false)},delay)};scheduleOfficialIdleTalk(true);document.addEventListener('visibilitychange',()=>{syncTickerPower();if(document.hidden){clearTimeout(idleMotionTimer);clearTimeout(idleTalkTimer);stop();}else{scheduleOfficialIdleMotion();scheduleOfficialIdleTalk(false);}});window.addEventListener('pagehide',stop);
 // Speculatively start fetching saved Spine model in parallel with 2MB catalog.json!
 if(prefs.outfitPath&&window.getSpineData){const fastUrl=prefs.outfit==='1040210030-plain'?'/home-assets/madoka/data.json':'/asset-original/'+prefs.outfitPath;window.getSpineData(fastUrl).catch(()=>{});}
 Promise.all([fetch('/home-assets/catalog.json').then(r=>r.json()),fetch('/home-assets/generic-voices.json').then(r=>r.json()),fetch('/data/chibi-catalog.json').then(r=>r.ok?r.json():[]).catch(()=>[])]).then(([c,generic,chibiRows])=>{if(Array.isArray(chibiRows)&&chibiRows.length){for(const grp of chibiRows){const idol=c.find(x=>String(x.id)===String(grp.id));if(!idol)continue;const cOutfits=(grp.outfits||[]).map(o=>({key:o.key||('cb-'+o.id),id:o.id,label:'🐾【两头身小人】'+(o.label||'').replace(/^两头身(常服|演出服)\s*·\s*/,''),path:o.path,icon:o.icon,isChibi:true}));idol.outfits=[...idol.outfits,...cOutfits];}}HomeVoicePolicy.prepare(c,generic);catalog=c;window.dispatchEvent(new CustomEvent('home-catalog-ready'));options($('#idolSelect'),c);$('#idolSelect').value=c.some(x=>x.id===prefs.idol)?prefs.idol:c[0].id;chooseIdol($('#idolSelect').value)}).catch(e=>$('#greeting').textContent='看板目录载入失败：'+e.message);
})();

