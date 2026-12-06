const $=s=>document.querySelector(s),perPage=60;
let cards=[],filtered=[],page=0,current=null,currentIdol='',currentUnit='',pt=null,lines=[],activeMedia=null,cardZoom=1,cardOrigin=null;
let currentSignPath='',activeMediaType='image',activeMediaKind='',currentMovieExportInfo=null;
let overrides=JSON.parse((window.desktop?.getState()?.overrides)||localStorage.getItem('overrides')||'{}');
const volume=Number(localStorage.getItem('volume')||40);
const asset=p=>'/asset-original/'+p;
const art=c=>asset(c.images?.[0]?.path||`images/content/${c.type}/card/${c.id}.jpg`);
const el=(tag,text,cls)=>{const e=document.createElement(tag);if(text!=null)e.textContent=text;if(cls)e.className=cls;return e};
const idolOf=c=>c.idol||c.stories.find(s=>s.idol)?.idol||'其他';
let dualThumbObserver=null,dualCycleTimer=0,dualPageActive=true;
const visibleDualStacks=new Set();
function ensureDualCycleTimer(){
  if(dualCycleTimer)return;
  dualCycleTimer=setInterval(()=>{
    if(!dualPageActive||document.hidden||!visibleDualStacks.size)return;
    const now=Date.now();
    for(const stack of visibleDualStacks){
      if(!stack.isConnected){visibleDualStacks.delete(stack);continue;}
      if(stack.matches(':hover'))continue;
      const cardBtn=stack.closest('.gallery-item');
      if(cardBtn?.dataset.videoControllingPhase==='1')continue;
      const altImg=stack.querySelector('img.card-thumb-alt');
      if(!altImg||!altImg.dataset.loaded)continue;
      const nextAt=Number(stack.dataset.nextFlipAt||0);
      if(now>=nextAt){
        const showAfter=!stack.classList.contains('is-awakened');
        stack.classList.toggle('is-awakened',showAfter);
        const pill=stack.querySelector('.card-phase-pill');
        if(pill)pill.textContent=showAfter?(stack.dataset.afterLabel||'觉醒后'):(stack.dataset.beforeLabel||'觉醒前');
        stack.dataset.nextFlipAt=String(now+3400);
      }
    }
  },420);
}
window.addEventListener('message',e=>{
  if(e.origin===location.origin&&e.data?.type==='shiny-shell-visibility')dualPageActive=!!e.data.active;
});
function render(){
  dualThumbObserver?.disconnect();
  visibleDualStacks.clear();
  const grid=$('#cardGrid');grid.replaceChildren();const start=page*perPage;
  dualThumbObserver=new IntersectionObserver(entries=>{
    const now=Date.now();
    for(const entry of entries){
      const stack=entry.target;
      if(entry.isIntersecting){
        visibleDualStacks.add(stack);
        const altImg=stack.querySelector('img.card-thumb-alt');
        if(altImg&&!altImg.src&&altImg.dataset.src){
          altImg.onload=()=>{
            altImg.dataset.loaded='1';
            if(!stack.dataset.nextFlipAt)stack.dataset.nextFlipAt=String(Date.now()+1800+(Number(stack.dataset.stagger||0)%7)*320);
          };
          altImg.src=altImg.dataset.src;
        }else if(altImg?.dataset.loaded&&!stack.dataset.nextFlipAt){
          stack.dataset.nextFlipAt=String(now+1800+(Number(stack.dataset.stagger||0)%7)*320);
        }
      }else{
        visibleDualStacks.delete(stack);
      }
    }
  },{rootMargin:'120px'});
  let cardIdx=0;
  for(const c of filtered.slice(start,start+perPage)){
    const b=el('button',null,'gallery-item'+(c.movies?.length?' has-movie':''));
    b.dataset.rarity=CardTaxonomy.rarity(c);
    b.dataset.cardId=String(c.id||'');
    b.dataset.cardName=c.name||'';
    b.dataset.cardIdol=idolOf(c);
    if(c.movies?.length){
      b.dataset.movie=c.movies[0].path;
      const movieList=c.movies.map(m=>({
        kind:m.kind||'',
        phase:m.kind==='gasha'?'before':'after',
        label:m.kind==='gasha'?'觉醒前':'觉醒后',
        fullLabel:m.label||(m.kind==='gasha'?'觉醒前演出':'觉醒后演出'),
        path:m.path
      }));
      b.dataset.movies=JSON.stringify(movieList);
    }
    const hasDual=Array.isArray(c.images)&&c.images.length>1&&c.images[1]?.path;
    const hasMovies=Array.isArray(c.movies)&&c.movies.length>0;
    let originEl;
    if(hasDual||hasMovies){
      const stack=el('div',null,'card-thumb-stack');
      stack.dataset.stagger=String(cardIdx);
      stack.dataset.beforeLabel=c.images?.[0]?.label||'觉醒前';
      stack.dataset.afterLabel=c.images?.[1]?.label||'觉醒后';
      const img0=el('img',null,'card-thumb-base');img0.src=art(c);img0.alt=c.name;img0.loading='lazy';img0.onerror=()=>img0.remove();
      stack.append(img0);
      if(hasDual){
        const img1=el('img',null,'card-thumb-alt');img1.dataset.src=asset(c.images[1].path);img1.alt='';img1.loading='lazy';img1.onerror=()=>img1.remove();
        stack.append(img1);
      }
      const pill=el('span',hasDual?(c.images[0]?.label||'觉醒前'):'','card-phase-pill');
      if(!hasDual)pill.hidden=true;
      stack.append(pill);
      if(hasDual)dualThumbObserver.observe(stack);
      originEl=img0;
      const label=el('span',c.name);label.append(el('small',`${CardTaxonomy.rarity(c)} · ${idolOf(c)} · ${c.images?.length||1} 张卡面 · ${c.movies?.length||0} 段演出 · ${c.stories.length} 篇剧情`));
      const badge=el('small',CardTaxonomy.rarity(c),'card-rarity-badge');
      b.append(stack,badge,label);
    }else{
      const img=el('img');img.src=art(c);img.alt=c.name;img.loading='lazy';img.onerror=()=>img.remove();
      originEl=img;
      const label=el('span',c.name);label.append(el('small',`${CardTaxonomy.rarity(c)} · ${idolOf(c)} · ${c.images?.length||1} 张卡面 · ${c.movies?.length||0} 段演出 · ${c.stories.length} 篇剧情`));
      const badge=el('small',CardTaxonomy.rarity(c),'card-rarity-badge');
      b.append(img,badge,label);
    }
    if(window.ShinyNewBadges?.isNew('cards',c.id)){
      b.classList.add('has-new-badge');
      b.append(window.ShinyNewBadges.badgeEl('cards'));
    }
    b.onclick=()=>{window.ShinyNewBadges?.markSeen('cards',c.id,b);show(c,originEl);};grid.append(b);
    cardIdx++;
  }
  ensureDualCycleTimer();
  window.UIFlow?.enter(grid);if(!filtered.length)grid.append(el('p','没有找到符合条件的卡片。','notice'));
  const dualImages=filtered.filter(c=>c.images?.length>1).length,dualMovies=filtered.filter(c=>c.movies?.length>1).length;
  $('#cardCount').textContent=`${filtered.length} 张 · ${dualImages} 张双卡面 · ${dualMovies} 张双演出`;
  $('#activeFilter').textContent=currentIdol?`${currentUnit} / ${currentIdol}`:currentUnit?`当前组合：${currentUnit}`:'全部组合与成员';
  const total=Math.max(1,Math.ceil(filtered.length/perPage));$('#cardPageInput').value=page+1;$('#cardPageInput').max=total;$('#cardPageTotal').textContent=total;$('#prevCards').disabled=page===0;$('#nextCards').disabled=(page+1)*perPage>=filtered.length;
}
function filter(){
  const q=$('#cardSearch').value.trim().toLowerCase(),type=$('#typeFilter').value,media=$('#mediaFilter').value,rarity=$('#rarityFilter').value;
  filtered=cards.filter(c=>{
    if((media==='movie'||media==='two-movies')&&c.name?.includes('白いツバサ'))return false;
    return (!rarity||CardTaxonomy.rarity(c)===rarity)&&(!type||c.type===type)&&(!currentIdol||idolOf(c)===currentIdol)&&(!currentUnit||unitMembers(currentUnit).includes(idolOf(c)))&&(!media||(media==='prelude'&&c.collection==='PreludeCollection')||(media==='two-images'&&c.images?.length>1)||(media==='two-movies'&&c.movies?.length>1)||(media==='movie'&&c.movies?.length))&&`${c.name} ${c.id} ${idolOf(c)}`.toLowerCase().includes(q);
  });
  filtered.sort((a,b)=>{
    const an=window.ShinyNewBadges?.isNew('cards',a.id)?1:0;
    const bn=window.ShinyNewBadges?.isNew('cards',b.id)?1:0;
    if(an!==bn)return bn-an;
    return CardTaxonomy.compare(a,b,$('#sortField').value,$('#sortDirection').value);
  });page=0;render();
}
let groups=[];
const unitMembers=name=>groups.find(g=>g[1]===name)?.[2]||[];
function buildIndex(){
  const counts=new Map;for(const c of cards)counts.set(idolOf(c),(counts.get(idolOf(c))||0)+1);
  const newByIdol=new Map;for(const c of cards)if(window.ShinyNewBadges?.isNew('cards',c.id))newByIdol.set(idolOf(c),(newByIdol.get(idolOf(c))||0)+1);
  const host=$('#unitIndex');host.replaceChildren();
  for(const [icon,name,members] of groups){
    const total=members.reduce((n,idol)=>n+(counts.get(idol)||0),0),unitNew=members.reduce((n,idol)=>n+(newByIdol.get(idol)||0),0),unit=el('section',null,'unit');unit.dataset.unit=name;unit.dataset.unitNumber=String(host.children.length+1).padStart(2,'0');
    const heading=el('button',null,'unit-heading');const hLabel=el('span',`${icon} ${name}`);if(unitNew>0){const dot=el('span','NEW','shiny-new-dot');hLabel.append(dot);}heading.append(hLabel,el('small',`${total} 张`));heading.onclick=()=>selectUnit(name);unit.append(heading);
    for(const idol of members){const count=counts.get(idol)||0,nNew=newByIdol.get(idol)||0,details=el('div',null,'card-idol');const b=el('button');b.dataset.idol=idol;const iLabel=el('span',idol);if(nNew>0)iLabel.append(el('span','NEW','shiny-new-dot'));b.append(iLabel,el('small',`${count} 张`));b.disabled=!count;b.onclick=()=>selectIdol(idol,name);details.append(b);unit.append(details)}host.append(unit)
  }
}
function markUnit(unit){document.querySelectorAll('#unitIndex>.unit').forEach(node=>{node.classList.toggle('is-selected',node.dataset.unit===unit);const heading=node.querySelector('.unit-heading');if(matchMedia('(max-width:850px)').matches)heading?.setAttribute('aria-expanded',String(node.dataset.unit===unit));else heading?.removeAttribute('aria-expanded')})}
function clearSelection(){currentIdol='';currentUnit='';markUnit('');document.querySelectorAll('#unitIndex button').forEach(b=>b.classList.remove('active'));filter()}
function selectUnit(unit){currentIdol='';currentUnit=unit;markUnit(unit);document.querySelectorAll('#unitIndex button').forEach(b=>b.classList.toggle('active',b.classList.contains('unit-heading')&&b.textContent.includes(unit)));filter();if(matchMedia('(min-width:851px)').matches)$('#cardArchive').scrollIntoView({behavior:'smooth',block:'start'})}
function selectIdol(idol,unit){if(currentIdol===idol){clearSelection();return;}currentIdol=idol;currentUnit=unit;markUnit(unit);document.querySelectorAll('#unitIndex button').forEach(b=>b.classList.toggle('active',b.dataset.idol===idol));filter();$('#cardArchive').scrollIntoView({behavior:'smooth',block:'start'})}
function jump(){const n=Number($('#cardPageInput').value);if(Number.isInteger(n))page=Math.min(Math.max(n,1),Math.max(1,Math.ceil(filtered.length/perPage)))-1;render();$('#cardGrid').scrollIntoView({block:'start'})}
let currentMovieIsCostume=false,currentMovieHasBgm=false,activeMovie=null,activeMovieItem=null;
function clearCardMovie(){
  activeMovie=null;
  activeMovieItem=null;
  movieSubtitleBar.hidden=true;
  movieSubZh.textContent=movieSubJa.textContent='';
  $('#cardMovie').pause();
  cardVoiceAudio?.pause();
  cardBgmAudio?.pause();
}
function syncMovieBgmButton(){
  if(!currentMovieHasBgm){
    btnBgmToggle.disabled=true;
    btnBgmToggle.textContent='🎵 本段无BGM';
    btnBgmToggle.classList.add('is-muted');
  }else{
    btnBgmToggle.disabled=false;
    btnBgmToggle.textContent=cardBgmEnabled?'🎵 剧情原配BGM：开':'🔇 剧情原配BGM：关';
    btnBgmToggle.classList.toggle('is-muted',!cardBgmEnabled);
  }
}
let pmPixiApp = null, pmLoadSerial = 0;
let extrasSignatures = {}, pmIdolById = new Map(), pmSupportById = new Map();
fetch('/data/official-extras.json').then(r => (r.ok ? r.json() : null)).then(ex => {
  if (!ex) return;
  extrasSignatures = ex.signatures || {};
  for (const x of (ex.pictureMotions?.idols || [])) pmIdolById.set(String(x.id), x);
  for (const x of (ex.pictureMotions?.support || [])) pmSupportById.set(String(x.id), x);
}).catch(() => {});

function clearPictureMotionSpine() {
  pmLoadSerial++;
  if (pmPixiApp) {
    try { pmPixiApp.destroy(true, { children: true, texture: false, baseTexture: false }); } catch {}
    pmPixiApp = null;
  }
  const host = $('#cardPictureMotionHost');
  if (host) { host.replaceChildren(); host.hidden = true; }
}

function mountCardSignature(c) {
  const head = document.querySelector('#cardDetail .card-detail-head');
  if (!head) return;
  let img = head.querySelector('.card-detail-sign');
  const num = parseInt(String(c?.id || '').slice(3, 6), 10);
  const oid = num === 91 ? 'staff' : (Number.isFinite(num) ? String(num) : '');
  const sp = oid ? extrasSignatures[oid] : '';
  currentSignPath = sp || '';
  if (!sp) {
    if (img) img.hidden = true;
    return;
  }
  if (!img) {
    img = document.createElement('img');
    img.className = 'card-detail-sign';
    img.alt = '官方亲笔签名';
    img.title = '点击将签名贴到卡面/视频上自由拖动';
    img.style.cssText = 'height:34px;width:auto;max-width:130px;object-fit:contain;margin-left:auto;margin-right:10px;opacity:0.9;cursor:pointer;pointer-events:auto;';
    img.onclick = () => toggleCardSignature();
    const closeBtn = $('#closeCard');
    if (closeBtn) head.insertBefore(img, closeBtn);
    else head.append(img);
  }
  img.src = '/asset-original/' + sp;
  img.hidden = false;
  img.onerror = () => { img.hidden = true; };
}

function showMedia(item,type){
  window.cardUpscale?.clear();clearPictureMotionSpine();$('#cardDetail').dataset.content=type;
  $('#mediaTabs').querySelectorAll('button').forEach(b=>b.classList.toggle('active',b.dataset.key===`${type}:${item?.kind||''}`));
  $('#cardStoryPane').hidden=true;$('#cardMediaPane').hidden=false;const img=$('#fullCard'),video=$('#cardMovie'),pmHost=$('#cardPictureMotionHost');
  video.onplay=video.onplaying=video.onwaiting=video.onpause=video.onseeking=video.onended=video.oncanplay=video.onvolumechange=null;
  clearCardMovie();video.removeAttribute('src');video.muted=false;video.load();
  if(cardVoiceAudio){cardVoiceAudio.onerror=null;cardVoiceAudio.pause();cardVoiceAudio.removeAttribute('src');}
  if(cardBgmAudio){cardBgmAudio.pause();cardBgmAudio.removeAttribute('src');}
  currentMovieIsCostume=false;currentMovieHasBgm=false;currentMovieExportInfo=null;
  activeMedia=type==='image'?item:null;activeMediaType=type;activeMediaKind=item?.kind||'';
  $('.card-media-tools').hidden=false;$('.card-media-tools').dataset.kind=(type==='image'||type==='pm_spine')?'image':'video';$('#cardImageViewport').hidden=type!=='image';$('#downloadMovie').hidden=type!=='movie';
  if($('#saveCard'))$('#saveCard').hidden=type!=='image';
  if(btnExportMovie)btnExportMovie.hidden=(type!=='movie'&&type!=='pm_movie');
  setCardZoom(1);
  activeMovieItem=type==='movie'?item:null;
  btnVoiceToggle.hidden=type!=='movie';btnBgmToggle.hidden=type!=='movie';
  if(type==='image'){video.hidden=true;if(pmHost)pmHost.hidden=true;img.hidden=false;movieSubtitleBar.hidden=true;img.src=asset(item.path);window.cardUpscale?.show(img);$('#cardMediaStatus').textContent=item.label+' · 可缩放并保存';syncSignatureOverlayForCurrentMedia();}
  else if(type==='pm_movie'){
    img.hidden=true;if(pmHost)pmHost.hidden=true;video.hidden=false;movieSubtitleBar.hidden=true;
    currentMovieExportInfo={moviePath:item.path,voicePath:'',bgmPath:'',useMovieAudio:true};
    video.muted=false;video.loop=true;video.src='/asset-original/'+item.path;video.load();video.play().catch(()=>{});
    $('#cardMediaStatus').textContent=`${item.label} · 官方 UR 动态插画视频`;
    syncSignatureOverlayForCurrentMedia();
  }
  else if(type==='pm_spine'){
    img.hidden=true;video.hidden=true;movieSubtitleBar.hidden=true;
    if(!pmHost||!window.PIXI?.spine?.Spine){$('#cardMediaStatus').textContent='PIXI-Spine 运行时未就绪';return;}
    pmHost.hidden=false;
    const token=++pmLoadSerial;
    $('#cardMediaStatus').textContent='正在加载官方 UR 动态插画（Spine）…';
    const loader=new PIXI.Loader();
    loader.add('pm_'+token,'/asset-original/'+item.path).load((l,res)=>{
      if(token!==pmLoadSerial||!$('#cardDetail').open)return;
      const data=res['pm_'+token]?.spineData;
      if(!data){$('#cardMediaStatus').textContent='UR 动态插画加载失败';return;}
      const isLt=document.documentElement.dataset.joytrans==='1'||document.documentElement.dataset.android==='1';
      const w=1136,h=640;
      const app=new PIXI.Application({width:w,height:h,backgroundAlpha:0,antialias:!isLt,resolution:isLt?1.25:Math.min(2,window.devicePixelRatio||1.5),autoDensity:true});
      if(isLt)app.ticker.maxFPS=30;
      pmPixiApp=app;
      pmHost.style.overflow='hidden';
      pmHost.replaceChildren(app.view);
      app.view.style.width='100%';app.view.style.height='100%';app.view.style.objectFit='contain';app.view.style.transformOrigin='center center';
      const spine=new PIXI.spine.Spine(data);
      const anims=(spine.spineData.animations||[]).map(a=>a.name);
      const animName=anims.includes('wait')?'wait':anims[0];
      if(animName)spine.state.setAnimation(0,animName,true);
      try{spine.update(0.016);}catch{}
      const dw=Number(spine.spineData.width)||0,dh=Number(spine.spineData.height)||0;
      if(dw>=3000){
        const FW=5810,FH=3328;
        const scale=Math.max(w/FW,h/FH);
        spine.scale.set(scale);
        spine.position.set((w-FW*scale)/2,(h-FH*scale)/2);
      }else if(dw>=400&&dh>=240){
        const scale=Math.min(w/dw,h/dh);
        spine.scale.set(scale);
        const sx=Number(spine.spineData.x)||0,sy=Number(spine.spineData.y)||0;
        spine.position.set(w/2-(sx+dw/2)*scale,h/2-(sy+dh/2)*scale);
      }else{
        spine.position.set(w/2,h/2);
      }
      app.stage.addChild(spine);
      setCardZoom(1);
      pmHost.onwheel=e=>{e.preventDefault();setCardZoom(cardZoom+(e.deltaY<0?0.15:-0.15));};
      $('#cardMediaStatus').textContent=`${item.label} · 官方 UR 原生 Spine 动态插画（滚轮或 −/＋ 可缩放）`;
    });
    loader.onError.add(()=>{if(token===pmLoadSerial)$('#cardMediaStatus').textContent='UR 动态插画在线加载失败，请重试';});
  }
  else{
    img.hidden=true;video.hidden=false;window.cardUpscale?.show(video);$('#cardMediaStatus').textContent=`${item.label}：${item.path}`;
    const card=current;
    const movie={resumeVoice:null};
    activeMovie=movie;
    video.oncanplay=()=>{
      if(activeMovie!==movie||!$('#cardDetail').open)return;
      video.oncanplay=null;
      window.ShinyBanners?.registerLoadedMovie?.(card,item.path,item.label);
    };
    const isCostume=item.kind==='costume'||String(item.path||'').includes('/card_costume/');
    const movieId=String(item.path||'').split('/').pop().replace(/\.mp4$/i,'');
    const vKind=(isCostume||item.kind==='awake')?'awake':'gasha';
    currentMovieExportInfo={moviePath:item.path,voicePath:'',bgmPath:'',useMovieAudio:isCostume};
    const applyMovieAudio=()=>{
      if(activeMovie!==movie||!$('#cardDetail').open)return;
      const voiceInfo=cardVoiceIndex?.get(String(card.id));
      const voiceEntry=vKind==='awake'
        ?(voiceInfo?.awake||voiceInfo?.awake_step_5||voiceInfo?.awake_step_4||voiceInfo?.awake_step_3||voiceInfo?.awake_step_2||voiceInfo?.awake_step_1||null)
        :(voiceInfo?.gasha||null);
      const audioInfo=cardMovieAudioIndex?.[movieId]||null;
      const sePath=isCostume?'':(audioInfo?.se||(/^\d{8,}$/.test(movieId)?`sounds/se/event/${movieId}.m4a`:''));
      const voicePath=voiceEntry?.key||'';
      const hasBgm=Boolean(audioInfo?.bgm);
      currentMovieExportInfo={moviePath:item.path,voicePath:sePath||voicePath,bgmPath:audioInfo?.bgm||'',useMovieAudio:isCostume};
      if(isCostume&&!sePath&&!voicePath&&!hasBgm){
        currentMovieIsCostume=true;
        currentMovieHasBgm=false;
        syncMovieBgmButton();
        video.muted=!cardVoiceEnabled;
        video.src=asset(item.path);video.load();
        return;
      }
      currentMovieIsCostume=false;
      if(!cardVoiceAudio)cardVoiceAudio=new Audio();
      cardVoiceAudio.volume=0.9;
      let audioPath=sePath||voicePath;
      const hideSubtitle=()=>{movieSubtitleBar.hidden=true;};
      cardVoiceAudio.onplaying=()=>{
        if(activeMovie!==movie||!$('#cardDetail').open||!cardVoiceEnabled||video.paused||video.seeking||cardVoiceAudio.paused||!voicePath||audioPath!==voicePath)return;
        movieSubZh.textContent=voiceEntry.translation||'';
        movieSubJa.textContent=voiceEntry.original||'';
        movieSubtitleBar.hidden=!movieSubZh.textContent&&!movieSubJa.textContent;
      };
      cardVoiceAudio.onpause=cardVoiceAudio.onwaiting=cardVoiceAudio.onseeking=cardVoiceAudio.onended=hideSubtitle;
      cardVoiceAudio.onerror=()=>{
        hideSubtitle();
        if(activeMovie!==movie||!$('#cardDetail').open)return;
        if(voicePath&&audioPath!==voicePath){
          audioPath=voicePath;
          if(currentMovieExportInfo)currentMovieExportInfo.voicePath=voicePath;
          cardVoiceAudio.src=asset(voicePath);
          if(!video.paused&&!video.seeking)movie.resumeVoice();
        }else{
          if(currentMovieExportInfo)currentMovieExportInfo.voicePath='';
          if(isCostume)video.muted=!cardVoiceEnabled;
          cardVoiceAudio.onerror=null;
          cardVoiceAudio.removeAttribute('src');
        }
      };
      if(audioPath)cardVoiceAudio.src=asset(audioPath);
      if(!cardBgmAudio){cardBgmAudio=new Audio();cardBgmAudio.loop=true;}
      cardBgmAudio.volume=0.32;
      if(audioInfo?.bgm){
        currentMovieHasBgm=true;
        cardBgmAudio.src=asset(audioInfo.bgm);
      }else{
        currentMovieHasBgm=false;
        cardBgmAudio.removeAttribute('src');
      }
      syncMovieBgmButton();
      video.muted=(!cardVoiceEnabled&&!cardBgmEnabled);
      const syncNativeVolume=()=>{
        const v=Number.isFinite(video.volume)?video.volume:1;
        const m=Boolean(video.muted);
        if(cardVoiceAudio){
          cardVoiceAudio.muted=m||!cardVoiceEnabled;
          cardVoiceAudio.volume=Math.max(0,Math.min(1,0.9*v));
        }
        if(cardBgmAudio){
          cardBgmAudio.muted=m||!cardBgmEnabled;
          cardBgmAudio.volume=Math.max(0,Math.min(1,0.32*v));
        }
      };
      video.onvolumechange=syncNativeVolume;
      syncNativeVolume();
      const syncSe=()=>{
        if(!cardVoiceAudio?.src)return;
        const vt=Number(video.currentTime)||0;
        const ct=Number(cardVoiceAudio.currentTime)||0;
        if(Math.abs(ct-vt)>0.15){
          const dur=Number.isFinite(cardVoiceAudio.duration)?cardVoiceAudio.duration:999;
          cardVoiceAudio.currentTime=Math.max(0,Math.min(vt,dur));
        }
      };
      movie.resumeVoice=()=>{
        if(!cardVoiceEnabled||!cardVoiceAudio.hasAttribute('src'))return;
        syncSe();
        if(cardVoiceAudio.paused)cardVoiceAudio.play().catch(()=>{});
      };
      video.onplay=video.onplaying=()=>{movie.resumeVoice();if(cardBgmEnabled&&cardBgmAudio?.src&&cardBgmAudio.paused)cardBgmAudio.play().catch(()=>{});};
      video.onwaiting=()=>{hideSubtitle();cardVoiceAudio.pause();};
      video.onpause=video.onended=()=>{hideSubtitle();cardVoiceAudio.pause();cardBgmAudio?.pause();};
      video.onseeking=()=>{hideSubtitle();syncSe();};
      video.src=asset(item.path);video.load();
    };
    if(cardMovieAudioIndex&&cardVoiceIndex)applyMovieAudio();
    else Promise.all([cardMovieAudioReady,cardVoiceReady]).then(applyMovieAudio);
    syncSignatureOverlayForCurrentMedia();
  }
}
async function downloadCurrentMovie(){
  const item=activeMovieItem;if(!item?.path)return;
  await cardMovieAudioReady.catch(()=>{});await cardVoiceReady.catch(()=>{});
  const keys=[item.path];
  // Costume videos carry their soundtrack in the MP4. Gasha videos use the
  // same companion files as playback (SE/voice and optional original BGM).
  if(!currentMovieIsCostume){
    const isCostume=item.kind==='costume'||String(item.path||'').includes('/card_costume/');
    const id=String(item.path).split('/').pop().replace(/\.mp4$/i,'');
    const kind=(isCostume||item.kind==='awake')?'awake':'gasha';
    const info=cardMovieAudioIndex?.[id];
    const vi=cardVoiceIndex?.get(String(current?.id));
    const voice=kind==='awake'?(vi?.awake||vi?.awake_step_5||vi?.awake_step_4||vi?.awake_step_3||vi?.awake_step_2||vi?.awake_step_1):vi?.gasha;
    for(const p of [isCostume?null:info?.se,info?.bgm,voice?.key])if(typeof p==='string'&&p)keys.push(p);
  }
  const b=$('#downloadMovie');await window.downloadResources([...new Set(keys)],b);
}
function setCardZoom(value){cardZoom=Math.min(4,Math.max(.5,value));$('#fullCard').style.setProperty('--card-zoom',cardZoom);$('#cardZoomValue').textContent=Math.round(cardZoom*100)+'%';const pmCanvas=$('#cardPictureMotionHost canvas');if(pmCanvas){pmCanvas.style.transformOrigin='center center';pmCanvas.style.transform=`scale(${cardZoom})`;}window.cardUpscale?.setZoom(cardZoom)}
function saveCurrentCard(){
  if(!activeMedia)return;
  const baseName=`${current?.name||current?.id||'card'}-${activeMedia.label||activeMedia.kind}`.replace(/[\\/:*?"<>|]/g,'_');
  const fullImg=$('#fullCard');
  if(window.cardSignatureOverlay?.isActive?.()&&fullImg?.naturalWidth&&fullImg?.naturalHeight){
    const canvas=document.createElement('canvas');
    canvas.width=fullImg.naturalWidth;
    canvas.height=fullImg.naturalHeight;
    const ctx=canvas.getContext('2d');
    ctx.drawImage(fullImg,0,0,canvas.width,canvas.height);
    window.cardSignatureOverlay.drawOnCanvas(ctx,canvas.width,canvas.height);
    const a=document.createElement('a');
    a.href=canvas.toDataURL('image/png');
    a.download=`${baseName}-signed.png`;
    document.body.append(a);a.click();a.remove();
    return;
  }
  const a=document.createElement('a');a.href=asset(activeMedia.path);a.download=`${baseName}.jpg`;document.body.append(a);a.click();a.remove();
}
function showStories(){$('#cardDetail').dataset.content='stories';clearCardMovie();clearPictureMotionSpine();window.cardUpscale?.clear();$('#mediaTabs').querySelectorAll('button').forEach(b=>b.classList.toggle('active',b.dataset.key==='stories'));$('#cardMediaPane').hidden=true;$('#cardStoryPane').hidden=false}
function renderTabs(c){
  const tabs=$('#mediaTabs');tabs.replaceChildren();
  for(const item of c.images||[]){const b=el('button',item.label);b.dataset.key=`image:${item.kind}`;b.onclick=()=>showMedia(item,'image');tabs.append(b)}
  for(const item of c.movies||[]){const b=el('button',item.label);b.dataset.key=`movie:${item.kind}`;b.onclick=()=>showMedia(item,'movie');tabs.append(b)}
  const pmIdol=pmIdolById.get(String(c.id));
  if(pmIdol){
    if(pmIdol.movie){const b=el('button','✨ UR 动态插画');b.dataset.key='pm_movie:pm';b.onclick=()=>showMedia({kind:'pm',label:'UR 动态插画',path:pmIdol.movie},'pm_movie');tabs.append(b);}
    if(pmIdol.costumeMovie){const b=el('button','✨ UR 演出动态插画');b.dataset.key='pm_movie:pm_costume';b.onclick=()=>showMedia({kind:'pm_costume',label:'UR 演出动态插画',path:pmIdol.costumeMovie},'pm_movie');tabs.append(b);}
  }
  const pmSup=pmSupportById.get(String(c.id));
  if(pmSup?.spine){
    const b=el('button','✨ UR 动态插画 (Spine)');b.dataset.key='pm_spine:pm_sup';b.onclick=()=>showMedia({kind:'pm_sup',label:'UR 动态插画',path:pmSup.spine},'pm_spine');tabs.append(b);
  }
  const stories=el('button',`关联剧情 ${c.stories.length}`);stories.dataset.key='stories';stories.onclick=showStories;tabs.append(stories)
}
function renderStories(c){const list=$('#cardStoryList');list.replaceChildren();for(const s of c.stories){const b=el('button',null,'story-item'),img=el('img');img.src=art(c);img.alt='';img.loading='lazy';img.onerror=()=>img.remove();const info=el('span',null,'story-item-info');info.append(el('span',s.category||'卡片剧情','tag'),el('b',s.title),el('small',[s.idol,s.group].filter(Boolean).join(' / ')));b.append(img,info,el('span',!s.translated?'待汉化':s.missing?`汉化 · ${s.missing} 句待补`:'已有汉化',s.missing?'pending':'good'));b.onclick=()=>playStory(s);const row=el('div',null,'story-download-row');const cluster=el('div',null,'story-actions-cluster');cluster.append(window.storyDownloadButton(s.key),window.storyTextActions(s));row.append(b,cluster);list.append(row)}$('#cardStoryHint').textContent=c.stories.length?'点任意一篇即可在此播放。':'当前目录未收录这张卡片的剧情。'}
function notifyCardModalState(isOpen){
  document.body.classList.toggle('has-card-modal-open', !!isOpen);
  const bannerVid = document.querySelector('video.archive-banner-video');
  if (bannerVid) {
    if (isOpen) {
      try { bannerVid.pause(); } catch {}
    } else if (!document.hidden && !document.querySelector('dialog[open]')) {
      bannerVid.play().catch(() => {});
    }
  }
  document.querySelectorAll('video.pm-live-preview').forEach(v => {
    if (isOpen) {
      try { v.pause(); } catch {}
    }
  });
  window.dispatchEvent(new CustomEvent('card-modal-state', { detail: { isOpen: !!isOpen } }));
}
function show(c,origin){
 cardOrigin=origin;
 const open=()=>{
   current=c;
   $('#cardTitle').textContent=c.name;
   $('#cardMeta').textContent=`${c.id} · ${c.type==='idols'?'偶像卡':'支援卡'} · ${CardTaxonomy.rarity(c)} · ${idolOf(c)}`;
   mountCardSignature(c);
   renderTabs(c);
   renderStories(c);
   showMedia(c.images[0],'image');
   if(!$('#cardDetail').open){
     $('#cardDetail').showModal();
     notifyCardModalState(true);
   }
 };
 if(window.UIFlow)UIFlow.morph(origin,()=>$('#cardImageViewport'),open);else open();
}
function closeCard(){
 const close=()=>$('#cardDetail').close();
 if(window.UIFlow&&cardOrigin?.isConnected&&!$('#cardImageViewport').hidden)UIFlow.morph($('#cardImageViewport'),cardOrigin,close);else close();
}
function init(){lines=[];const biBtn=$('#btnBranchInspector');if(biBtn){biBtn.hidden=true;biBtn.classList.remove('has-branches','pulse-choice');}$('#transcript').replaceChildren();$('#status').textContent='正在载入剧情脚本与翻译…';$('#auto').textContent='自动播放：关';$('#frame').src='/player/main.html?key='+encodeURIComponent(pt.key)+'&lang='+$('#lang').value}
function playStory(s){pt=s;$('#storyTitle').textContent=s.title;$('#storyGroup').textContent=[s.idol,s.group].filter(Boolean).join(' / ');const cover=$('#storyArt');cover.hidden=false;cover.src=art(current);$('#cardDetail').close();$('#storyViewer').showModal();notifyCardModalState(true);init()}
function send(type,value){$('#frame').contentWindow.postMessage({type,value},location.origin)}
const imageViewport=document.createElement('div');imageViewport.id='cardImageViewport';$('#fullCard').before(imageViewport);imageViewport.append($('#fullCard'));const mediaTools=document.createElement('div');mediaTools.className='card-media-tools';mediaTools.innerHTML='<button id="cardZoomOut" title="缩小卡面">−</button><output id="cardZoomValue">100%</output><button id="cardZoomIn" title="放大卡面">＋</button><button id="cardZoomReset">适应窗口</button><button id="saveCard">保存当前卡面</button><button id="downloadMovie" hidden>下载动态视频和声音</button>';imageViewport.before(mediaTools);window.cardUpscale?.mountTools(mediaTools);$('#cardZoomOut').onclick=()=>setCardZoom(cardZoom-.25);$('#cardZoomIn').onclick=()=>setCardZoom(cardZoom+.25);$('#cardZoomReset').onclick=()=>setCardZoom(1);$('#saveCard').onclick=saveCurrentCard;$('#downloadMovie').onclick=downloadCurrentMovie;imageViewport.ondblclick=()=>setCardZoom(cardZoom===1?2:1);imageViewport.onwheel=e=>{if(!e.ctrlKey)return;e.preventDefault();setCardZoom(cardZoom+(e.deltaY<0?.25:-.25))};

const movieSubtitleBar=document.createElement('div');movieSubtitleBar.id='cardMovieSubtitleBar';movieSubtitleBar.className='card-movie-subtitle-bar';movieSubtitleBar.hidden=true;const movieSubZh=document.createElement('div');movieSubZh.id='cardMovieSubZh';movieSubZh.className='card-movie-sub-zh';const movieSubJa=document.createElement('div');movieSubJa.id='cardMovieSubJa';movieSubJa.className='card-movie-sub-ja';movieSubtitleBar.append(movieSubZh,movieSubJa);$('#cardMovie').after(movieSubtitleBar);
let cardVoiceAudio=null,cardBgmAudio=null,cardVoiceEnabled=localStorage.getItem('shiny.cardVoiceEnabled')!=='0',cardBgmEnabled=localStorage.getItem('shiny.cardBgmEnabled')!=='0',cardVoiceIndex=null,cardMovieAudioIndex=null;
const cardMovieAudioReady=fetch('/data/card-movie-audio.json').then(r=>r.json()).then(m=>{cardMovieAudioIndex=m||{};}).catch(()=>{cardMovieAudioIndex={};});
const cardVoiceReady=fetch('/data/voice-index.json?v=20261126').then(r=>r.json()).then(vi=>{cardVoiceIndex=new Map();vi.filter(x=>x.kind==='卡片语音').forEach(v=>{const m=v.key.match(/sounds\/voice\/idols\/(\d+)\/(\w+)\.m4a/);if(m){const [,cId,vKind]=m;if(!cardVoiceIndex.has(cId))cardVoiceIndex.set(cId,{});cardVoiceIndex.get(cId)[vKind]=v;}});}).catch(()=>{cardVoiceIndex=new Map();});
const btnVoiceToggle=document.createElement('button');btnVoiceToggle.id='btnCardVoiceToggle';btnVoiceToggle.className='btn-card-voice-toggle';btnVoiceToggle.textContent=cardVoiceEnabled?'🔊 演出原声：开':'🔈 演出原声：关';
btnVoiceToggle.onclick=()=>{
  cardVoiceEnabled=!cardVoiceEnabled;
  localStorage.setItem('shiny.cardVoiceEnabled',cardVoiceEnabled?'1':'0');
  btnVoiceToggle.textContent=cardVoiceEnabled?'🔊 演出原声：开':'🔈 演出原声：关';
  btnVoiceToggle.classList.toggle('is-muted',!cardVoiceEnabled);
  const video=$('#cardMovie');
  if(currentMovieIsCostume){video.muted=!cardVoiceEnabled;return;}
  const v=Number.isFinite(video.volume)?video.volume:1;
  if(cardVoiceAudio){
    cardVoiceAudio.muted=Boolean(video.muted)||!cardVoiceEnabled;
    cardVoiceAudio.volume=Math.max(0,Math.min(1,0.9*v));
  }
  if(!cardVoiceEnabled){cardVoiceAudio?.pause();movieSubtitleBar.hidden=true;}
  else{if(video.muted&&cardBgmEnabled)video.muted=false;if(!video.paused&&!video.seeking)activeMovie?.resumeVoice?.();}
};
const btnBgmToggle=document.createElement('button');btnBgmToggle.id='btnCardBgmToggle';btnBgmToggle.className='btn-card-voice-toggle';btnBgmToggle.textContent=cardBgmEnabled?'🎵 剧情原配BGM：开':'🔇 剧情原配BGM：关';btnBgmToggle.onclick=()=>{if(!currentMovieHasBgm)return;cardBgmEnabled=!cardBgmEnabled;localStorage.setItem('shiny.cardBgmEnabled',cardBgmEnabled?'1':'0');syncMovieBgmButton();const video=$('#cardMovie'),v=Number.isFinite(video.volume)?video.volume:1;if(cardBgmAudio){cardBgmAudio.muted=Boolean(video.muted)||!cardBgmEnabled;cardBgmAudio.volume=Math.max(0,Math.min(1,0.32*v));}if(!cardBgmEnabled){cardBgmAudio?.pause();}else{if(video.muted)video.muted=false;if($('#cardDetail').dataset.content==='movie'&&!video.paused&&cardBgmAudio?.src){cardBgmAudio.play().catch(()=>{});}}};
mediaTools.append(btnVoiceToggle,btnBgmToggle);

// ── Combined Video + Audio + Signature Export & Draggable Signature Overlay ──
const btnExportMovie=document.createElement('button');
btnExportMovie.id='btnExportMovie';
btnExportMovie.type='button';
btnExportMovie.hidden=true;
btnExportMovie.textContent='🎬 导出合成视频';
btnExportMovie.title='将视频、配音/音效、BGM 与自定义签名合成为单个文件下载';
const dlBtn=$('#downloadMovie');
if(dlBtn)dlBtn.after(btnExportMovie);
else mediaTools.append(btnExportMovie);

const SIGN_STORAGE_KEY='shiny.cardSignatures';
const SIGN_DEFAULT={x:0.82,y:0.84,scale:0.22,rotate:0,opacity:0.95};
let signStore=null;
function readSignStore(){
  if(signStore)return signStore;
  try{signStore=JSON.parse(localStorage.getItem(SIGN_STORAGE_KEY)||'{}')||{};}catch{signStore={};}
  return signStore;
}
function writeSignStore(){
  const store=readSignStore();
  const keys=Object.keys(store).filter(k=>k!=='_last');
  while(keys.length>500){delete store[keys.shift()];}
  try{localStorage.setItem(SIGN_STORAGE_KEY,JSON.stringify(store));}catch{}
}
function signKey(type=activeMediaType,kind=activeMediaKind){
  return current?`${current.id}:${type}:${kind||'default'}`:'';
}
function getSignState(){
  const store=readSignStore();
  const k=signKey();
  if(k&&store[k])return {...SIGN_DEFAULT,...store[k]};
  if(current&&(activeMediaType==='movie'||activeMediaType==='pm_movie')){
    const prefix=`${current.id}:image:`;
    const imgKey=Object.keys(store).find(x=>x.startsWith(prefix)&&store[x]?.enabled);
    if(imgKey)return {...SIGN_DEFAULT,...store[imgKey],enabled:false};
  }
  const last=store._last||{};
  return {...SIGN_DEFAULT,...last,enabled:false};
}
function saveSignState(patch,persist=true){
  const k=signKey();if(!k)return;
  const store=readSignStore();
  const next={...getSignState(),...patch};
  store[k]=next;
  store._last={x:next.x,y:next.y,scale:next.scale,rotate:next.rotate,opacity:next.opacity};
  if(persist)writeSignStore();
  return next;
}

const btnSignToggle=document.createElement('button');
btnSignToggle.id='btnCardSignToggle';
btnSignToggle.type='button';
btnSignToggle.hidden=true;
btnSignToggle.textContent='✍️ 贴上签名';

const signControls=document.createElement('div');
signControls.id='cardSignControls';
signControls.className='card-sign-controls';
signControls.hidden=true;
signControls.innerHTML='<label>大小 <input id="cardSignScale" type="range" min="0.08" max="0.55" step="0.01" value="0.22"></label><label>角度 <input id="cardSignRotate" type="range" min="-45" max="45" step="1" value="0"></label><label>透明 <input id="cardSignOpacity" type="range" min="0.3" max="1" step="0.05" value="0.95"></label><button id="btnCardSignReset" type="button">重置</button>';
mediaTools.append(btnSignToggle,signControls);

const signScaleInput=signControls.querySelector('#cardSignScale');
const signRotateInput=signControls.querySelector('#cardSignRotate');
const signOpacityInput=signControls.querySelector('#cardSignOpacity');
const btnSignReset=signControls.querySelector('#btnCardSignReset');

const signLayer=document.createElement('div');
signLayer.className='card-sign-layer';
signLayer.hidden=true;
const signItem=document.createElement('div');
signItem.className='card-sign-item';
const signImg=document.createElement('img');
signImg.className='card-sign-img';
signImg.draggable=false;
signImg.alt='偶像亲笔签名';
const signHit=document.createElement('div');
 signHit.className='card-sign-hit';
 signItem.append(signImg,signHit);
let signBox={x:0,y:0,w:1,h:1};
function applySignBox(){signHit.style.left=(signBox.x*100).toFixed(2)+'%';signHit.style.top=(signBox.y*100).toFixed(2)+'%';signHit.style.width=(signBox.w*100).toFixed(2)+'%';signHit.style.height=(signBox.h*100).toFixed(2)+'%';}
function measureSignBox(){try{const nw=signImg.naturalWidth,nh=signImg.naturalHeight;if(!nw||!nh)return;const k=Math.min(1,256/Math.max(nw,nh)),cw=Math.max(1,Math.round(nw*k)),ch=Math.max(1,Math.round(nh*k));const c=document.createElement('canvas');c.width=cw;c.height=ch;const cx=c.getContext('2d',{willReadFrequently:true});cx.drawImage(signImg,0,0,cw,ch);const d=cx.getImageData(0,0,cw,ch).data;let x0=cw,y0=ch,x1=-1,y1=-1;for(let y=0;y<ch;y++)for(let x=0;x<cw;x++){if(d[(y*cw+x)*4+3]>24){if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y;}}if(x1<0){signBox={x:0,y:0,w:1,h:1};}else{const pad=2;x0=Math.max(0,x0-pad);y0=Math.max(0,y0-pad);x1=Math.min(cw-1,x1+pad);y1=Math.min(ch-1,y1+pad);signBox={x:x0/cw,y:y0/ch,w:(x1-x0+1)/cw,h:(y1-y0+1)/ch};}}catch{signBox={x:0,y:0,w:1,h:1};}applySignBox();}
signImg.addEventListener('load',measureSignBox);
signLayer.append(signItem);

function applySignStyle(st){
  signItem.style.left=`${(st.x*100).toFixed(2)}%`;
  signItem.style.top=`${(st.y*100).toFixed(2)}%`;
  signItem.style.width=`${(st.scale*100).toFixed(2)}%`;
  signItem.style.opacity=String(st.opacity);
  signItem.style.transform=`translate(-50%, -50%) rotate(${st.rotate}deg)`;
  if(signScaleInput)signScaleInput.value=String(st.scale);
  if(signRotateInput)signRotateInput.value=String(st.rotate);
  if(signOpacityInput)signOpacityInput.value=String(st.opacity);
}
function mountSignLayerToTarget(){
  if(activeMediaType==='image'){
    const host=$('#cardImageViewport .card-image-render')||$('#cardImageViewport');
    if(host&&signLayer.parentElement!==host)host.append(signLayer);
  }else if(activeMediaType==='movie'||activeMediaType==='pm_movie'){
    const host=$('#cardMediaPane .card-video-render');
    if(host&&signLayer.parentElement!==host)host.append(signLayer);
  }
}
function syncSignatureOverlayForCurrentMedia(){
  const supportsSign=Boolean(currentSignPath)&&(activeMediaType==='image'||activeMediaType==='movie'||activeMediaType==='pm_movie');
  btnSignToggle.hidden=!supportsSign;
  if(!supportsSign){
    signLayer.hidden=true;
    signControls.hidden=true;
    btnSignToggle.classList.remove('is-active');
    return;
  }
  const st=getSignState();
  const enabled=Boolean(st.enabled);
  btnSignToggle.classList.toggle('is-active',enabled);
  btnSignToggle.textContent=enabled?'✍️ 已贴签名':'✍️ 贴上签名';
  signControls.hidden=!enabled;
  signLayer.hidden=!enabled;
  if(enabled){
    const targetSrc='/asset-original/'+currentSignPath;
    if(signImg.getAttribute('src')!==targetSrc)signImg.src=targetSrc;
    mountSignLayerToTarget();
    applySignStyle(st);
  }
}
function toggleCardSignature(forceState){
  if(!currentSignPath)return;
  if(activeMediaType!=='image'&&activeMediaType!=='movie'&&activeMediaType!=='pm_movie')return;
  const cur=getSignState();
  const nextEnabled=typeof forceState==='boolean'?forceState:!cur.enabled;
  const store=readSignStore();
  const k=signKey();
  if(nextEnabled&&!store[k]&&current&&(activeMediaType==='movie'||activeMediaType==='pm_movie')){
    const imgKey=Object.keys(store).find(x=>x.startsWith(`${current.id}:image:`)&&store[x]?.enabled);
    if(imgKey){
      const {x,y,scale,rotate,opacity}=store[imgKey];
      saveSignState({enabled:true,x,y,scale,rotate,opacity},true);
      syncSignatureOverlayForCurrentMedia();
      return;
    }
  }
  saveSignState({enabled:nextEnabled},true);
  syncSignatureOverlayForCurrentMedia();
}
btnSignToggle.onclick=()=>toggleCardSignature();
signScaleInput.oninput=()=>{const st=saveSignState({scale:Number(signScaleInput.value)},false);applySignStyle(st);};
signScaleInput.onchange=()=>writeSignStore();
signRotateInput.oninput=()=>{const st=saveSignState({rotate:Number(signRotateInput.value)},false);applySignStyle(st);};
signRotateInput.onchange=()=>writeSignStore();
signOpacityInput.oninput=()=>{const st=saveSignState({opacity:Number(signOpacityInput.value)},false);applySignStyle(st);};
signOpacityInput.onchange=()=>writeSignStore();
btnSignReset.onclick=()=>{const st=saveSignState({...SIGN_DEFAULT,enabled:true},true);applySignStyle(st);};

let signDrag=null;
signHit.addEventListener('pointerdown',e=>{
  if(e.button!==0)return;
  e.preventDefault();e.stopPropagation();
  const rect=signLayer.getBoundingClientRect();
  if(!rect.width||!rect.height)return;
  const st=getSignState();
  signDrag={id:e.pointerId,sx:e.clientX,sy:e.clientY,ox:st.x,oy:st.y,w:rect.width,h:rect.height};
  signHit.classList.add('is-dragging');
  try{signHit.setPointerCapture(e.pointerId);}catch{}
});
signHit.addEventListener('pointermove',e=>{
  if(!signDrag||e.pointerId!==signDrag.id)return;
  const nx=Math.max(0.04,Math.min(0.96,signDrag.ox+(e.clientX-signDrag.sx)/signDrag.w));
  const ny=Math.max(0.04,Math.min(0.96,signDrag.oy+(e.clientY-signDrag.sy)/signDrag.h));
  const st=saveSignState({x:nx,y:ny},false);
  applySignStyle(st);
});
const endSignDrag=e=>{
  if(!signDrag||e.pointerId!==signDrag.id)return;
  signDrag=null;
  signHit.classList.remove('is-dragging');
  writeSignStore();
};
signHit.addEventListener('pointerup',endSignDrag);
signHit.addEventListener('pointercancel',endSignDrag);
signHit.addEventListener('dblclick',e=>e.stopPropagation());
signHit.addEventListener('wheel',e=>{
  if(e.ctrlKey)return;
  e.preventDefault();e.stopPropagation();
  const cur=getSignState();
  const nextScale=Math.max(0.08,Math.min(0.55,Number((cur.scale+(e.deltaY<0?0.02:-0.02)).toFixed(2))));
  const st=saveSignState({scale:nextScale},true);
  applySignStyle(st);
},{passive:false});

window.addEventListener('card-image-render-ready',()=>{if(activeMediaType==='image')syncSignatureOverlayForCurrentMedia();});
window.addEventListener('card-video-render-ready',()=>{if(activeMediaType==='movie'||activeMediaType==='pm_movie')syncSignatureOverlayForCurrentMedia();});

window.cardSignatureOverlay={
  isActive:()=>Boolean(currentSignPath&&getSignState().enabled&&signImg.complete&&signImg.naturalWidth>0),
  getConfig:()=>currentSignPath&&getSignState().enabled?{path:currentSignPath,...getSignState()}:null,
  drawOnCanvas(ctx,w,h){
    if(!this.isActive()||!w||!h)return;
    const st=getSignState();
    const drawW=st.scale*w;
    const drawH=drawW*(signImg.naturalHeight/signImg.naturalWidth);
    ctx.save();
    ctx.globalAlpha=st.opacity;
    ctx.translate(st.x*w,st.y*h);
    ctx.rotate((st.rotate*Math.PI)/180);
    ctx.drawImage(signImg,-drawW/2,-drawH/2,drawW,drawH);
    ctx.restore();
  }
};

async function exportMovieInBrowser(payload,onProgress){
  if(typeof MediaRecorder==='undefined')throw new Error('当前环境不支持浏览器端录制合成');
  const vid=document.createElement('video');
  vid.crossOrigin='anonymous';
  vid.preload='auto';
  vid.playsInline=true;
  vid.muted=!payload.useMovieAudio;
  vid.src='/asset-original/'+payload.moviePath;
  await new Promise((res,rej)=>{
    vid.onloadeddata=()=>res();
    vid.onerror=()=>rej(new Error('视频加载失败'));
  });
  const w=vid.videoWidth||1136,h=vid.videoHeight||640,dur=Number.isFinite(vid.duration)&&vid.duration>0?vid.duration:12;
  const canvas=document.createElement('canvas');
  canvas.width=w;canvas.height=h;
  const ctx=canvas.getContext('2d');
  const vStream=canvas.captureStream(30);
  const ac=new (window.AudioContext||window.webkitAudioContext)();
  const dest=ac.createMediaStreamDestination();
  if(payload.useMovieAudio){
    try{const srcNode=ac.createMediaElementSource(vid);srcNode.connect(dest);}catch{}
  }
  const loadAudioBuf=async(p)=>{
    if(!p)return null;
    try{
      const r=await fetch('/asset-original/'+p);
      if(!r.ok)return null;
      return await ac.decodeAudioData(await r.arrayBuffer());
    }catch{return null;}
  };
  const [vBuf,bBuf]=await Promise.all([loadAudioBuf(payload.voicePath),loadAudioBuf(payload.bgmPath)]);
  const mime=['video/mp4;codecs=avc1,mp4a.40.2','video/webm;codecs=vp9,opus','video/webm;codecs=vp8,opus','video/webm'].find(m=>MediaRecorder.isTypeSupported(m))||'video/webm';
  const combinedStream=new MediaStream([...vStream.getVideoTracks(),...dest.stream.getAudioTracks()]);
  const chunks=[];
  const rec=new MediaRecorder(combinedStream,{mimeType:mime,videoBitsPerSecond:6000000});
  rec.ondataavailable=e=>{if(e.data?.size)chunks.push(e.data);};
  const stopped=new Promise(res=>{rec.onstop=()=>res();});
  let vSrc=null,bSrc=null;
  if(vBuf){
    vSrc=ac.createBufferSource();vSrc.buffer=vBuf;
    const g=ac.createGain();g.gain.value=payload.voiceVolume??0.9;
    vSrc.connect(g);g.connect(dest);
  }
  if(bBuf){
    bSrc=ac.createBufferSource();bSrc.buffer=bBuf;bSrc.loop=true;
    const g=ac.createGain();g.gain.value=payload.bgmVolume??0.32;
    bSrc.connect(g);g.connect(dest);
  }
  vid.loop=false;
  vid.currentTime=0;
  rec.start(200);
  await ac.resume().catch(()=>{});
  vSrc?.start(0);bSrc?.start(0);
  await vid.play();
  await new Promise(resolve=>{
    let raf=0;
    const draw=()=>{
      ctx.drawImage(vid,0,0,w,h);
      if(payload.signature&&window.cardSignatureOverlay?.isActive?.()){
        window.cardSignatureOverlay.drawOnCanvas(ctx,w,h);
      }
      if(typeof onProgress==='function')onProgress(Math.min(99,Math.round(((vid.currentTime||0)/dur)*100)));
      if(vid.ended||vid.paused){cancelAnimationFrame(raf);resolve();return;}
      raf=requestAnimationFrame(draw);
    };
    vid.onended=()=>{cancelAnimationFrame(raf);resolve();};
    raf=requestAnimationFrame(draw);
  });
  try{vSrc?.stop();bSrc?.stop();}catch{}
  rec.stop();
  await stopped;
  try{ac.close();}catch{}
  const ext=mime.includes('mp4')?'mp4':'webm';
  return {blob:new Blob(chunks,{type:mime}),ext};
}

btnExportMovie.onclick=async()=>{
  const info=currentMovieExportInfo;
  if(!info?.moviePath)return;
  const sigCfg=window.cardSignatureOverlay?.getConfig?.()||null;
  const baseName=`${current?.name||current?.id||'card'}-${activeMediaKind||'movie'}${sigCfg?'-signed':''}`.replace(/[\\/:*?"<>|]/g,'_');
  const dsk=window.desktop||window.parent?.desktop;
  let desktopSavePath='';
  if(dsk?.pickSavePath){
    const pick=await dsk.pickSavePath(baseName+'.mp4');
    if(!pick||pick.canceled||!pick.filePath)return;
    desktopSavePath=pick.filePath;
  }
  const origText=btnExportMovie.textContent;
  btnExportMovie.disabled=true;
  btnExportMovie.textContent='🎬 正在合成视频…';
  $('#cardMediaStatus').textContent='正在合成视频、声音与签名，请稍候…';
  const payload={
    moviePath:info.moviePath,
    voicePath:cardVoiceEnabled?info.voicePath:'',
    bgmPath:cardBgmEnabled?info.bgmPath:'',
    useMovieAudio:Boolean(info.useMovieAudio&&cardVoiceEnabled),
    voiceVolume:0.9,
    bgmVolume:0.32,
    filename:baseName+'.mp4',
    signature:sigCfg
  };
  const deliverBlob=async(blob,ext)=>{
    if(desktopSavePath&&dsk?.savePickedFile){
      let targetPath=desktopSavePath;
      if(ext==='webm'&&/\.mp4$/i.test(targetPath)){
        targetPath=targetPath;
      }
      const buf=new Uint8Array(await blob.arrayBuffer());
      const saved=await dsk.savePickedFile(targetPath,buf);
      if(saved?.ok){
        $('#cardMediaStatus').textContent=`✓ 已导出合成视频：${saved.filePath}`;
        return;
      }
    }
    const fname=`${baseName}.${ext}`;
    if(typeof window.showSaveFilePicker==='function'){
      try{
        const handle=await window.showSaveFilePicker({suggestedName:fname,types:[{description:'视频文件',accept:{'video/mp4':['.mp4'],'video/webm':['.webm']}}]});
        const w=await handle.createWritable();
        await w.write(blob);
        await w.close();
        $('#cardMediaStatus').textContent=`✓ 已导出合成视频：${handle.name||fname}（已保存至所选位置）`;
        return;
      }catch(e){if(e?.name==='AbortError'){$('#cardMediaStatus').textContent='已取消导出';return;}}
    }
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a');
    a.href=url;a.download=fname;
    document.body.append(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),4000);
    $('#cardMediaStatus').textContent=`✓ 已导出合成视频：${fname}（已保存到系统默认“下载”文件夹）`;
  };
  try{
    const res=await fetch('/api/card-export-movie',{
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify(payload)
    });
    if(res.ok){
      const blob=await res.blob();
      await deliverBlob(blob,'mp4');
      return;
    }
    const errJson=await res.json().catch(()=>({}));
    if(res.status===501||errJson.code==='NO_FFMPEG'){
      const out=await exportMovieInBrowser(payload,pct=>{
        btnExportMovie.textContent=`🎬 浏览器合成 ${pct}%…`;
      });
      await deliverBlob(out.blob,out.ext);
      return;
    }
    throw new Error(errJson.error||`HTTP ${res.status}`);
  }catch(err){
    $('#cardMediaStatus').textContent='✕ 导出合成视频失败：'+(err?.message||String(err));
  }finally{
    btnExportMovie.disabled=false;
    btnExportMovie.textContent=origText;
  }
};
$('#closeCard').onclick=closeCard;$('#cardDetail').oncancel=e=>{e.preventDefault();closeCard()};$('#cardDetail').onclose=()=>{clearCardMovie();clearPictureMotionSpine();window.cardUpscale?.clear();notifyCardModalState(false);if(document.fullscreenElement)document.exitFullscreen().catch(()=>{})};$('#cardSearch').oninput=filter;$('#typeFilter').onchange=filter;$('#mediaFilter').onchange=filter;$('#rarityFilter').onchange=filter;$('#sortField').onchange=filter;$('#sortDirection').onchange=filter;$('#prevCards').onclick=()=>{page--;render()};$('#nextCards').onclick=()=>{page++;render()};$('#cardPageInput').onchange=jump;$('#cardPageInput').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();jump()}};
$('#allCards').onclick=clearSelection;
$('#btnOpenComicsGallery')?.addEventListener('click', () => {
  (window.parent?.PrismHub || window.PrismHub)?.openComics?.();
});
$('#closeStory').onclick=()=>$('#storyViewer').close();$('#storyViewer').onclose=()=>{$('#frame').src='about:blank';notifyCardModalState(false);if(document.fullscreenElement)document.exitFullscreen().catch(()=>{})};$('#advance').onclick=()=>send('next');$('#auto').onclick=()=>send('auto');$('#lang').onchange=()=>send('lang',$('#lang').value);$('#volume').value=volume;$('#volume').oninput=()=>send('volume',Number($('#volume').value)/100);$('#restart').onclick=init;const btnBi=$('#btnBranchInspector');if(btnBi)btnBi.onclick=()=>send('openBranchInspector');
window.addEventListener('message',e=>{if(e.origin!==location.origin||e.source!==$('#frame').contentWindow||!pt)return;const d=e.data;if(d.type==='ready')send('settings',{overrides:overrides[pt.key]||{},volume:Number($('#volume').value)/100});if(d.type==='status')$('#status').textContent=d.value;if(d.type==='auto')$('#auto').textContent='自动播放：'+(d.value?'开':'关');if(d.type==='branchInfo'&&d.value){const biBtn=$('#btnBranchInspector');if(biBtn){biBtn.hidden=false;biBtn.classList.toggle('has-branches',!!d.value.hasBranches);biBtn.classList.remove('pulse-choice');biBtn.textContent=d.value.hasBranches?`🌳 分支透视 (${d.value.groupCount}组·${d.value.optionCount}项)`:'📋 剧本大纲';}}if(d.type==='branchChoiceActive'){$('#btnBranchInspector')?.classList.toggle('pulse-choice',!!d.value);}if(d.type==='lines'){
  lines=d.value;
  const div=$('#transcript');
  if(window.mountTranscriptLines){
    window.mountTranscriptLines(div,lines,pt?.key,updatedOverrides=>{
      send('settings',{overrides:updatedOverrides,volume:Number($('#volume').value)/100});
    },trackIndex=>{
      send('jump',trackIndex);
      $('#stage')?.scrollIntoView?.({behavior:'smooth',block:'nearest'});
    });
  }else{
    div.replaceChildren();
    for(const r of lines){
      const p=el('div',null,'line');
      p.append(el('strong',r.speaker+'：'),el('div',r.translation||'【待翻译】'+r.original),el('small',r.original));
      div.append(p);
    }
  }
}});
function openCardById(cardId,preferMovie=true){
  if(!cardId||!cards.length)return false;
  const c=cards.find(x=>String(x.id)===String(cardId));
  if(!c)return false;
  current=c;$('#cardTitle').textContent=c.name;$('#cardMeta').textContent=`${c.id} · ${c.type==='idols'?'偶像卡':'支援卡'} · ${CardTaxonomy.rarity(c)} · ${idolOf(c)}`;
  mountCardSignature(c);
  renderTabs(c);renderStories(c);
  if(!$('#cardDetail').open){
    $('#cardDetail').showModal();
    notifyCardModalState(true);
  }
  if(preferMovie&&c.movies?.length)showMedia(c.movies[0],'movie');
  else if(c.images?.length)showMedia(c.images[0],'image');
  return true;
}
window.openCardById=openCardById;
window.addEventListener('message',e=>{
  if(e.origin!==location.origin||e.data?.type!=='shiny-open-card')return;
  openCardById(e.data.cardId,e.data.preferMovie!==false);
});
let cardLoadRevision = 0;
let cardGalleryReady = false;
const groupData = window.fetchDataset
  ? window.fetchDataset('/guide-groups.json')
  : fetch('/guide-groups.json').then(response => response.json());

async function loadCardGallery() {
  const revision = ++cardLoadRevision;
  try {
    const [rows, unitGroups] = await Promise.all([
      fetch('/data/card-media.json', {cache: 'no-store'}).then(response => {
        if (!response.ok) throw Error('卡片目录 HTTP ' + response.status);
        return response.json();
      }),
      groupData,
    ]);
    const badges = window.ShinyNewBadges;
    if (badges) await badges.ready;
    if (revision !== cardLoadRevision) return;
    cards = rows.map(card => card.name?.includes('白いツバサ')
      ? {...card, movies: [], hasMovie: false}
      : card);
    groups = unitGroups;
    if (badges) {
      badges.reconcile('cards', cards.map(card => card.id));
      if (!cardGalleryReady) {
        badges.mountClearButton(document.querySelector('#cardArchive .collection-heading'), 'cards', () => { buildIndex(); filter(); });
        badges.onChange(() => { buildIndex(); render(); });
      }
    }
    const verifiedCards = cards.filter(card => !card.metadataPending);
    window.ModuleDirectory?.stats('cards', [
      [cards.length, '条卡片目录'],
      [verifiedCards.reduce((count, card) => count + (card.images?.length || 0), 0), '张静态卡面'],
      [verifiedCards.reduce((count, card) => count + (card.movies?.length || 0), 0), '段动态演出'],
      [new Set(cards.flatMap(card => card.stories.map(story => story.key))).size, '篇关联剧情'],
    ]);
    for (const option of $('#rarityFilter').options) {
      if (!option.value) continue;
      const count = cards.filter(card => CardTaxonomy.rarity(card) === option.value).length;
      option.textContent = option.value + ' · ' + count;
      option.disabled = !count;
    }
    buildIndex();
    markUnit(currentUnit);
    document.querySelectorAll('#unitIndex button').forEach(button => {
      button.classList.toggle('active', currentIdol
        ? button.dataset.idol === currentIdol
        : Boolean(currentUnit && button.classList.contains('unit-heading') && button.closest('.unit').dataset.unit === currentUnit));
    });
    filter();
    if (!cardGalleryReady) {
      cardGalleryReady = true;
      const query = new URLSearchParams(location.search);
      if (query.get('card')) openCardById(query.get('card'), query.get('movie') !== '0');
    }
  } catch (error) {
    if (revision === cardLoadRevision) $('#cardCount').textContent = '相册加载失败：' + error.message;
  }
}

window.addEventListener('content-updated', loadCardGallery);
loadCardGallery();

window.addEventListener('translation-overrides-changed',e=>{overrides=e.detail});
