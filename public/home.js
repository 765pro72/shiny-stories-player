const $=s=>document.querySelector(s),state=window.desktop?.getState()||{};
document.querySelectorAll('a[href^="library.html"]').forEach(a=>{const href=a.getAttribute('href');a.href='guide.html'+href.slice('library.html'.length)+(href.includes('#')?'':'#archive')});
if(window.desktop&&$('#homeResourceHint'))$('#homeResourceHint').textContent=window.desktop.mode==='lite'?'轻量版自动在线加载；在看板设置或剧情旁点击下载，才保存到本地。':'已收录资源可离线使用；检查后续更新需要联网。';
for(const k of ['favorites','recent','overrides','home','homeMusic'])if(state[k])localStorage.setItem(k,state[k]);
function notice(t){$('#notice').textContent=t;$('#info').showModal()}
$('#close').onclick=()=>$('#info').close();
if($('#hide'))$('#hide').onclick=()=>$('.screen').classList.toggle('clean');
if($('#fullscreen'))$('#fullscreen').onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen()}catch(e){notice(e.message)}};
const btnCleanScreen=$('#btnCleanScreen');
function setCleanFullscreen(active,fromShell=false){
 const isClean=!!active;
 const inShell=window.parent!==window&&!!window.parent?.__shinyShell;
 document.body.classList.toggle('is-clean-fullscreen',isClean);
 $('.screen')?.classList.toggle('is-clean-fullscreen',isClean);
 if(isClean){
  if(window.homeStage?.stop)window.homeStage.stop(true);
  if(!inShell){try{if(!document.fullscreenElement&&document.documentElement.requestFullscreen)document.documentElement.requestFullscreen().catch(()=>{});}catch{}}
  if(!fromShell){try{window.parent?.postMessage?.({type:'shiny-clean-fullscreen',active:true},location.origin);}catch{}}
 }else{
  if(!inShell){try{if(document.fullscreenElement&&document.exitFullscreen)document.exitFullscreen().catch(()=>{});}catch{}}
  if(!fromShell){try{window.parent?.postMessage?.({type:'shiny-clean-fullscreen',active:false},location.origin);}catch{}}
 }
}
window.addEventListener('message',e=>{
 if(e.origin===location.origin&&e.data?.type==='shiny-clean-fullscreen-exit'&&document.body.classList.contains('is-clean-fullscreen'))setCleanFullscreen(false,true);
});
if(btnCleanScreen)btnCleanScreen.onclick=()=>setCleanFullscreen(true);
const ambientFrameBtn=$('#ambientFrameBtn');if(ambientFrameBtn)ambientFrameBtn.onclick=()=>{try{(window.parent?.PrismHub?.openAmbientFrame||window.PrismHub?.openAmbientFrame)?.()}catch{}};
document.addEventListener('keydown',e=>{
 if(e.key==='Escape'&&document.body.classList.contains('is-clean-fullscreen'))setCleanFullscreen(false);
});
document.addEventListener('fullscreenchange',()=>{
 if(window.parent!==window&&window.parent?.__shinyShell)return;
 if(!document.fullscreenElement&&document.body.classList.contains('is-clean-fullscreen'))setCleanFullscreen(false);
});
$('#continue').onclick=e=>{e.preventDefault();let keys=[];try{keys=JSON.parse(localStorage.getItem('recent')||'[]')}catch{}location.href='guide.html?'+(keys[0]?'story='+encodeURIComponent(keys[0]):'mode=recent')+'#archive'};
async function counts(){try{const s=await(await fetch('/data/summary.json')).json();$('#count').textContent=s.catalog.toLocaleString();$('#translated').textContent=s.translationFiles.toLocaleString()}catch{$('#count').textContent='读取失败'}}
counts();window.addEventListener('content-updated',counts);
const announcement=$('#announcement');
announcement.onclick=async()=>{
 let summary={};try{summary=await(await fetch('/data/summary.json')).json()}catch{}
 let last=null;try{last=JSON.parse(state.updateNotice||localStorage.getItem('updateNotice')||'null')}catch{}
 const lines=['内容更新公告','当前目录：'+(summary.catalog||'未知')+' 篇剧情；'+(summary.translationFiles||'未知')+' 篇有翻译文件。','有翻译文件不代表每句均已完成；现有译者署名保留。','','最近版本调整：恢复原版画面；修复自动播放与快速点击；剧情导航就地展开并修正顺序；多人空白点击可轮换发言。','','缺失素材自动在线加载，官方优先、镜像兜底；点击保存离线资源才写入下载资源文件夹。','“更新”同步剧情与汉化、卡片与卡面、衣装模型、语音与电话等公开索引；新素材在线读取，保存离线资源才下载。资料仍取决于公开来源，不是游戏账号接口。'];
 if(last)lines.push('','最近一次成功检查：'+new Date(last.at).toLocaleString(),'新增剧情 '+(last.summary.newStories||0)+' 篇；有翻译文件 '+(last.summary.translationFiles||0)+' 篇。');
 else lines.push('','尚无本机成功更新记录。点击“更新”同步各类内容。');
 notice(lines.join('\n'));
};
$('#update').onclick=async()=>{if(window.ShinyUpdates)return window.ShinyUpdates.open();if(!window.desktop)return notice('当前为浏览器预览，请在桌面版中使用数据更新。');$('#update').disabled=true;notice('正在检查数据更新…');try{const r=await window.desktop.update();if(!r.ok)throw Error(r.error);$('#notice').textContent=`更新完成：新增 ${r.summary.newStories||0} 篇剧情，新增卡片 ${r.summary.newCards||0} 张、语音 ${r.summary.newVoices||0} 条、衣装模型 ${r.summary.newModels||0} 套。${r.summary.mirrorFailures?'其中 '+r.summary.mirrorFailures+' 个资源未取得，详见更新报告。':''}`;const record=JSON.stringify({at:new Date().toISOString(),summary:r.summary});localStorage.setItem('updateNotice',record);state.updateNotice=record;window.desktop?.saveState({updateNotice:record});await counts();if(r.summary.warnings?.length)$('#notice').textContent+=' '+r.summary.warnings.length+' 项资料暂未补齐，相关旧资料已保留。';}catch(e){$('#notice').textContent='更新失败，已保留原数据：'+e.message}finally{$('#update').disabled=false}};
window.desktop?.onProgress(t=>$('#notice').textContent=t);
const downloadAll=document.createElement('button');downloadAll.id='downloadAll';downloadAll.textContent='一键下载全部收录资源';$('#wardrobeClose').before(downloadAll);
let downloadWatch=null;
const stopDownloadWatch=()=>{if(downloadWatch){clearInterval(downloadWatch);downloadWatch=null}};
const describeDownload=s=>{const total=Number(s?.total||0),done=Number(s?.completed||0);return s?.message||('正在下载离线资源 '+(total?done.toLocaleString()+'/'+total.toLocaleString():'…'))};
const finishDownload=r=>{const s=r?.summary||r;if(!s)return;if(s.complete){$('#notice').textContent='离线资源已齐全。本次新下载 '+(Number(s.downloaded)||0).toLocaleString()+' 个文件。';downloadAll.textContent='一键下载全部收录资源';return}$('#notice').textContent=(s.aborted?s.aborted+'。':'')+'本次新下载 '+(Number(s.downloaded)||0).toLocaleString()+' 个文件，'+(Number(s.failed)||0).toLocaleString()+' 个失败；再次点击可继续。';downloadAll.textContent='继续下载离线资源'};
const watchDownload=()=>{stopDownloadWatch();downloadWatch=setInterval(async()=>{try{const s=await window.desktop.getDownloadState?.();if(!s)return;renderDownload(s);if(s.running){downloadAll.textContent='下载中…';$('#notice').textContent=describeDownload(s);return}stopDownloadWatch();if(s.summary)finishDownload(s);else if(s.interrupted){$('#notice').textContent='上次下载被中断，可再次点击继续。';downloadAll.textContent='继续下载离线资源'}else if(s.error){$('#notice').textContent='离线下载失败，已下载文件会保留：'+s.error}}catch{}},1500)};
const downloadStatus=document.createElement('p');downloadStatus.id='downloadStatus';downloadStatus.hidden=true;$('#downloadAll').after(downloadStatus);
const downloadPause=document.createElement('button');downloadPause.id='downloadPause';downloadPause.type='button';downloadPause.textContent='暂停下载';downloadPause.hidden=true;$('#downloadStatus').after(downloadPause);
const describeDownloadState=s=>{const total=Number(s?.total||0),done=Number(s?.completed||0),got=Number(s?.downloaded||0);if(s?.running)return (total?'已核对 '+done.toLocaleString()+'/'+total.toLocaleString()+' 项':'正在核对')+'，新下载 '+got.toLocaleString()+' 项';if(s?.aborted)return s.aborted;if(s?.interrupted)return s.message||'上次下载被中断，可再次点击继续';if(s?.summary)return s.summary.complete?'离线资源已齐全。本次新下载 '+(Number(s.summary.downloaded)||0).toLocaleString()+' 个文件':'本次新下载 '+(Number(s.summary.downloaded)||0).toLocaleString()+' 个文件，可再次点击继续';return ''};
const renderDownload=s=>{const text=describeDownloadState(s);downloadStatus.textContent=text;downloadStatus.hidden=!text;downloadPause.hidden=!s?.running;if(s?.running)downloadAll.textContent='下载中…';if(text&&!s?.running)downloadAll.textContent=s?.summary?.complete?'一键下载全部收录资源':'继续下载离线资源'};
const refreshDownload=async()=>{try{const s=await window.desktop?.getDownloadState?.();if(s)renderDownload(s)}catch{}};
downloadPause.onclick=async()=>{if(!window.desktop?.cancelDownload)return;downloadPause.disabled=true;try{await window.desktop.cancelDownload();$('#notice').textContent='正在暂停下载…'}catch(e){$('#notice').textContent='暂停失败：'+e.message}finally{downloadPause.disabled=false}};
if(typeof $('#wardrobe')?.addEventListener==='function')$('#wardrobe').addEventListener('click',()=>{refreshDownload();setTimeout(refreshDownload,700)});
downloadAll.onclick=async()=>{if(!window.desktop?.downloadAll)return notice('当前为浏览器预览；请在桌面版中使用一键离线下载。');try{const current=await window.desktop.getDownloadState?.();if(current&&current.running){$('#notice').textContent=describeDownload(current);watchDownload();return}downloadAll.disabled=true;notice('正在检查本机离线资源…');const r=await window.desktop.downloadAll();if(r&&r.summary){finishDownload(r);return}downloadAll.textContent='下载中…';watchDownload()}catch(e){$('#notice').textContent='离线下载失败，已下载文件会保留：'+e.message}finally{downloadAll.disabled=false}};
(window.desktop?.getDownloadState?.()||Promise.resolve(null)).then(s=>{if(!s)return;renderDownload(s);if(s.running){downloadAll.textContent='下载中…';$('#notice').textContent=describeDownload(s);watchDownload()}else if(s.interrupted||(s.summary&&!s.summary.complete)){downloadAll.textContent='继续下载离线资源'}}).catch(()=>{});
window.desktop?.onDownloadProgress?.(t=>$('#notice').textContent=t);
// Each desktop/mobile launch checks small revision indexes and silently updates in background when changes exist.
const IDOL_BIRTHDAYS = {
 '01-04': [{ id: '18', name: '芹泽朝日', jp: '芹沢あさひ', color: '#f30100' }],
 '01-16': [{ id: '07', name: '三峰结华', jp: '三峰結華', color: '#3b91c4' }],
 '01-31': [{ id: '26', name: '斑鸠路加', jp: '斑鳩ルカ', color: '#1b1d24' }],
 '02-24': [{ id: '12', name: '园田智代子', jp: '園田智代子', color: '#f93b90' }],
 '02-25': [{ id: '04', name: '月冈恋钟', jp: '月岡恋鐘', color: '#f84cad' }],
 '03-04': [{ id: '02', name: '风野灯织', jp: '風野灯織', color: '#144384' }],
 '03-17': [{ id: '22', name: '市川雏菜', jp: '市川雛菜', color: '#ffc639' }],
 '04-05': [{ id: '28', name: '郁田春希', jp: '郁田はるき', color: '#ead7a4' }],
 '04-18': [{ id: '17', name: '桑山千雪', jp: '桑山千雪', color: '#fbfafa' }],
 '04-25': [{ id: '01', name: '樱木真乃', jp: '櫻木真乃', color: '#ffbad6' }],
 '05-04': [{ id: '20', name: '浅仓透', jp: '浅倉透', color: '#50d0d0' }],
 '05-24': [{ id: '05', name: '田中摩美美', jp: '田中摩美々', color: '#a846fb' }],
 '06-27': [{ id: '06', name: '白濑咲耶', jp: '白瀬咲耶', color: '#006047' }],
 '07-22': [{ id: '03', name: '八宫巡', jp: '八宮めぐる', color: '#ffe012' }],
 '07-26': [{ id: '24', name: '七草日花', jp: '七草にちか', color: '#a5cfb6' }],
 '07-29': [{ id: '11', name: '小宫果穗', jp: '小宮果穂', color: '#e5461c' }],
 '08-02': [{ id: '19', name: '和泉爱依', jp: '和泉愛依', color: '#ff00ff' }],
 '08-16': [{ id: '14', name: '有栖川夏叶', jp: '有栖川夏葉', color: '#90e667' }],
 '09-08': [{ id: '25', name: '绯田美琴', jp: '緋田美琴', color: '#760e10' }],
 '09-23': [{ id: '08', name: '幽谷雾子', jp: '幽谷霧子', color: '#d9f2ff' }],
 '10-19': [{ id: '13', name: '杜野凛世', jp: '杜野凛世', color: '#89c3eb' }],
 '10-27': [{ id: '21', name: '樋口圆香', jp: '樋口円香', color: '#be1e3e' }],
 '11-04': [{ id: '27', name: '铃木羽那', jp: '鈴木羽那', color: '#e0b5d3' }],
 '11-11': [{ id: '23', name: '福丸小糸', jp: '福丸小糸', color: '#7967c3' }],
 '11-26': [{ id: '10', name: '西城树里', jp: '西城樹里', color: '#ffc602' }],
 '12-04': [{ id: '17f', name: '黛冬优子', jp: '黛冬優子', color: '#5ce626' }],
 '12-25': [
  { id: '15', name: '大崎甘奈', jp: '大崎甘奈', color: '#f54275' },
  { id: '16', name: '大崎甜花', jp: '大崎甜花', color: '#e75bec' }
 ]
};

function getTodayDateParts(){
 const now=new Date();
 const mm=String(now.getMonth()+1).padStart(2,'0');
 const dd=String(now.getDate()).padStart(2,'0');
 return { todayStr:`${now.getFullYear()}-${mm}-${dd}`, todayMD:`${mm}-${dd}` };
}

function openStoryFromHome(storyKey){
 const url=`library.html?story=${encodeURIComponent(storyKey)}`;
 try{
  if(window.parent!==window&&window.parent.__shinyShell?.navigate){
   window.parent.__shinyShell.navigate(url);
   return;
  }
 }catch{}
 location.href=url;
}

async function showIdolBirthdayModal(idols,{force=false}={}){
 if(!Array.isArray(idols)||!idols.length)return;
 const {todayStr}=getTodayDateParts();
 const shownKey=`shiny.idolBirthdayShown.${todayStr}`;
 if(!force){try{if(localStorage.getItem(shownKey)==='1')return;}catch{}}

 let catalog=[];
 try{
  const raw=window.fetchDataset?await window.fetchDataset('/data/catalog.json'):await (await fetch('/data/catalog.json',{cache:'no-store'})).json();
  catalog=Array.isArray(raw)?raw:(raw?.stories||[]);
 }catch{}

 const norm=s=>String(s||'').replace(/[\s　·・]/g,'').toLowerCase();
 const blocks=idols.map(idol=>{
  const targets=new Set([idol.name,idol.jp].map(norm).filter(Boolean));
  const stories=catalog.filter(s=>{
   const idNorm=norm(s.idol);
   const srcNorm=norm(s.source);
   const matchIdol=targets.has(idNorm)||[...targets].some(t=>idNorm.includes(t)||srcNorm.includes(t));
   if(!matchIdol)return false;
   return /生日|誕生|birthday/i.test(`${s.group||''} ${s.title||''} ${s.originalTitle||''} ${s.source||''}`);
  }).sort((a,b)=>{
   const na=Number((String(a.key||'').match(/(\d+)\.json$/)||[])[1]||0);
   const nb=Number((String(b.key||'').match(/(\d+)\.json$/)||[])[1]||0);
   return nb-na;
  });
  return {idol,stories};
 });

 const primaryStory=blocks.find(b=>b.stories.length)?.stories[0]||null;
 try{localStorage.setItem(shownKey,'1');}catch{}

 document.getElementById('idolBirthdayModal')?.remove();
 const dlg=document.createElement('dialog');
 dlg.id='idolBirthdayModal';
 dlg.setAttribute('aria-label','偶像生日庆贺');
 dlg.style.cssText='max-width:min(480px,92vw);width:min(480px,92vw);border:1px solid #f4c6d7;border-radius:22px;padding:22px;background:#fffafd;color:#273444;box-shadow:0 24px 64px rgba(15,23,42,0.28);';

 const namesText=idols.map(i=>i.name).join('、');
 const head=document.createElement('div');
 head.style.cssText='display:flex;align-items:center;gap:10px;margin-bottom:8px;';
 head.innerHTML=`<span style="font-size:26px;line-height:1;">🎂</span><div><h2 style="margin:0;font-size:18px;color:#9b2c59;">今天是 ${namesText} 的生日！</h2><p style="margin:4px 0 0;font-size:12.5px;color:#64748b;">已优先检查最新公开剧情，点击下方按钮立即观看生日剧情。</p></div>`;
 dlg.append(head);

 if(primaryStory){
  const playBtn=document.createElement('button');
  playBtn.type='button';
  playBtn.textContent=`▶ 立即播放最新生日剧情 · ${primaryStory.title}`;
  playBtn.style.cssText='width:100%;margin:10px 0 12px;padding:11px 14px;border:none;border-radius:12px;background:linear-gradient(135deg,#ec4899,#f43f5e);color:#fff;font-size:14px;font-weight:700;cursor:pointer;text-align:left;';
  playBtn.onclick=()=>{dlg.close();openStoryFromHome(primaryStory.key);};
  dlg.append(playBtn);
 }

 const listWrap=document.createElement('div');
 listWrap.style.cssText='display:grid;gap:6px;max-height:38vh;overflow:auto;margin-bottom:12px;';
 for(const {idol,stories} of blocks){
  if(!stories.length){
   const empty=document.createElement('p');
   empty.style.cssText='margin:4px 0;font-size:12.5px;color:#64748b;';
   empty.textContent=`暂未收录 ${idol.name} 的独立生日剧情，可先在剧情馆搜索或等待公开资料同步。`;
   listWrap.append(empty);
   continue;
  }
  if(blocks.length>1){
   const sub=document.createElement('div');
   sub.style.cssText='font-size:12px;font-weight:700;color:#9b2c59;margin-top:4px;';
   sub.textContent=idol.name;
   listWrap.append(sub);
  }
  for(const st of stories.slice(0,8)){
   const item=document.createElement('button');
   item.type='button';
   item.style.cssText='display:flex;justify-content:space-between;align-items:center;gap:8px;width:100%;padding:8px 11px;border:1px solid #f1d4df;border-radius:10px;background:#fff;color:#273444;font-size:13px;cursor:pointer;text-align:left;';
   const tSpan=document.createElement('span');
   tSpan.textContent=st.title;
   const gSpan=document.createElement('small');
   gSpan.style.cssText='color:#9b2c59;flex:none;';
   gSpan.textContent='播放 →';
   item.append(tSpan,gSpan);
   item.onclick=()=>{dlg.close();openStoryFromHome(st.key);};
   listWrap.append(item);
  }
 }
 dlg.append(listWrap);

 const foot=document.createElement('div');
 foot.style.cssText='display:flex;justify-content:flex-end;gap:8px;';
 const closeBtn=document.createElement('button');
 closeBtn.type='button';
 closeBtn.textContent='稍后再看';
 closeBtn.style.cssText='padding:7px 14px;border:1px solid #cbd5e1;border-radius:10px;background:#f8fafc;color:#475569;font-size:13px;cursor:pointer;';
 closeBtn.onclick=()=>dlg.close();
 foot.append(closeBtn);
 dlg.append(foot);

 dlg.addEventListener('click',e=>{if(e.target===dlg)dlg.close();});
 dlg.addEventListener('close',()=>dlg.remove());
 document.body.append(dlg);
 try{dlg.showModal();}catch{dlg.setAttribute('open','');}
}

window.previewIdolBirthdayModal=(mmdd)=>{
 const key=mmdd||getTodayDateParts().todayMD;
 const list=IDOL_BIRTHDAYS[key]||[];
 if(!list.length)return false;
 showIdolBirthdayModal(list,{force:true});
 return true;
};

let startupCheck=null;
const clearUpdateBadges=()=>{
 announcement.classList.remove('has-update');
 const sm=announcement.querySelector('small');if(sm)sm.textContent='公告';
 announcement.title='';
 document.querySelectorAll('#update').forEach(btn=>btn.classList.remove('has-update'));
};
window.addEventListener('content-updated',clearUpdateBadges);
if(window.desktop?.checkUpdates)setTimeout(async()=>{
 const {todayStr,todayMD}=getTodayDateParts();
 const todayBirthdayIdols=IDOL_BIRTHDAYS[todayMD]||[];
 let isFirstLoginToday=false;
 try{isFirstLoginToday=localStorage.getItem('shiny.lastDailyCheckDate')!==todayStr;}catch{}
 try{
  startupCheck=await window.desktop.checkUpdates();
  try{localStorage.setItem('shiny.lastDailyCheckDate',todayStr);}catch{}
  const changed=startupCheck?.sources?.filter(s=>s.changed===true||s.newStories>0||s.newVoices>0||s.newAssets>0)||[];
  const hasPending=Boolean(startupCheck?.newStories?.length||startupCheck?.newVoices?.length||startupCheck?.newAssets?.length);
  if(!startupCheck?.offline&&(changed.length||hasPending)){
   announcement.classList.add('has-update');
   announcement.querySelector('small').textContent='有更新';
   announcement.title='检测到公开资料有新版本，正在后台自动同步';
   document.querySelectorAll('#update').forEach(btn=>btn.classList.add('has-update'));
   if(window.desktop?.startUpdate){
    const st=await window.desktop.getUpdateState?.().catch(()=>null);
    if(st?.status!=='running'){
     const fp=JSON.stringify({r:startupCheck.revisions||{},c:changed.map(s=>[s.name,s.revision,s.newStories,s.newVoices,s.newAssets]),p:hasPending});
     let lastAttempt=null;
     try{lastAttempt=JSON.parse(localStorage.getItem('shiny.lastAutoUpdateAttempt')||'null');}catch{}
     if(isFirstLoginToday||todayBirthdayIdols.length>0||!lastAttempt||lastAttempt.fp!==fp||(Date.now()-Number(lastAttempt.at||0))>1800000){
      try{localStorage.setItem('shiny.lastAutoUpdateAttempt',JSON.stringify({fp,at:Date.now()}));}catch{}
      const updateDone=new Promise(resolve=>{
       const onDone=()=>{window.removeEventListener('content-updated',onDone);resolve();};
       window.addEventListener('content-updated',onDone);
       setTimeout(()=>{window.removeEventListener('content-updated',onDone);resolve();},12000);
      });
      await window.desktop.startUpdate().catch(()=>{});
      if(todayBirthdayIdols.length>0)await updateDone;
     }
    }
   }
  }
 }catch(e){startupCheck={sources:[{name:'检查',error:e.message}]};}
 if(todayBirthdayIdols.length>0){
  showIdolBirthdayModal(todayBirthdayIdols).catch(()=>{});
 }
},2200);
else{
 const {todayMD}=getTodayDateParts();
 const todayBirthdayIdols=IDOL_BIRTHDAYS[todayMD]||[];
 if(todayBirthdayIdols.length>0){
  setTimeout(()=>{showIdolBirthdayModal(todayBirthdayIdols).catch(()=>{});},2200);
 }
}
announcement.addEventListener('click',()=>{
 if(!startupCheck)return;const labels={official:'官方资源索引','ShinyGroup/SCTranslationData':'社区汉化资料','ShinyColorsDB/ShinyColorsDB-Album':'公开剧情目录'};
 const lines=startupCheck.offline?['启动检查：当前为离线模式。']:['','启动自动检查：'+new Date(startupCheck.checkedAt).toLocaleString(),...(startupCheck.sources||[]).map(s=>(labels[s.name]||s.name)+'：'+(s.error?'检查失败，保留本地内容':s.newStories||s.newVoices?'新增脚本 '+s.newStories+' 个、语音 '+s.newVoices+' 条（待整理）':s.changed===true?'检测到变化':s.changed===false?'未变化':'已建立检查基线')),'官方索引变化可能涉及任意资源，不等同于已确认新增剧情或语音。点“更新”更新公开目录；素材仍由下载按钮保存。'];
 $('#notice').textContent+='\n'+lines.join('\n');
});

/* ── Producer Birthday Office Celebration ── */
window.triggerHomeBirthdayCelebration = () => {
  const container = document.createElement('div');
  container.className = 'bday-confetti-container';
  container.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:99999;overflow:hidden;';
  document.body.append(container);

  const colors = ['#ff8da1', '#ffc107', '#4dd0e1', '#b388ff', '#81c784', '#ff80ab', '#ffd54f'];
  const symbols = ['✦', '★', '●', '✿', '✧', '♦'];
  for (let i = 0; i < 48; i++) {
    const p = document.createElement('span');
    const color = colors[i % colors.length];
    const symbol = symbols[i % symbols.length];
    const left = Math.random() * 100;
    const size = 12 + Math.random() * 16;
    const dur = 2.5 + Math.random() * 2;
    const delay = Math.random() * 0.8;
    p.textContent = symbol;
    p.style.cssText = `position:absolute;left:${left}vw;top:-30px;font-size:${size}px;color:${color};opacity:${0.8 + Math.random()*0.2};animation:bdayFall ${dur}s ease-in ${delay}s both;transform:rotate(${Math.random()*360}deg);text-shadow:0 0 8px ${color}88;`;
    container.append(p);
  }

  if (!document.getElementById('bdayAnimStyle')) {
    const style = document.createElement('style');
    style.id = 'bdayAnimStyle';
    style.textContent = `@keyframes bdayFall { 0% { transform: translateY(0) rotate(0deg) scale(0.8); opacity: 1; } 50% { transform: translateY(50vh) rotate(180deg) scale(1.1); } 100% { transform: translateY(105vh) rotate(360deg) scale(0.6); opacity: 0; } }`;
    document.head.append(style);
  }

  setTimeout(() => container.remove(), 5500);

  // If multiple idols are on screen, randomly pick one idol to speak and deliver the birthday greeting
  try {
    const inspected = window.homeMulti?.inspect?.();
    const count = (inspected && inspected.length > 0) ? inspected.length : 1;
    const randomSlot = Math.floor(Math.random() * count);
    if (randomSlot > 0 && typeof window.homeMulti?.speakExtra === 'function') {
      window.homeMulti.speakExtra(randomSlot);
    } else {
      window.homeStage?.speak?.();
    }
  } catch {
    try { window.homeStage?.speak?.(); } catch {}
  }

  let pName = '';
  try {
    pName = (localStorage.getItem('shiny.producerName') || window.desktop?.getState()?.[KEY_NAME] || '').trim();
  } catch {}
  const banner = document.getElementById('producerBirthdayHomeBanner') || document.createElement('div');
  banner.id = 'producerBirthdayHomeBanner';
  banner.className = 'producer-birthday-banner';
  banner.style.cssText = 'position:fixed;top:80px;left:50%;transform:translateX(-50%);z-index:92;display:flex;align-items:center;gap:10px;padding:10px 22px;border-radius:999px;background:linear-gradient(135deg,#fff8e7f8,#fff0f5f8);border:1.5px solid #ffb6c1;box-shadow:0 8px 26px rgba(220,100,140,0.28);font-size:14px;font-weight:600;color:#9b335c;backdrop-filter:blur(10px);pointer-events:auto;animation:bday-zoom 0.4s cubic-bezier(0.16,1,0.3,1) both;';
  banner.innerHTML = `<span>🎂</span><span>祝<strong>${pName ? '【' + pName + '】' : ''}</strong>制作人先生，诞生日快乐！✨</span><button type="button" style="margin-left:6px;background:none;border:none;color:#b33966;cursor:pointer;font-size:16px;line-height:1;padding:0 4px;" aria-label="关闭">✕</button>`;
  banner.querySelector('button').onclick = () => banner.remove();
  document.body.append(banner);
  setTimeout(() => { if (banner.parentNode) banner.remove(); }, 12000);
};
