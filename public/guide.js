window.storyNavigationReady=(async()=>{
 const el=(tag,text,cls)=>{const e=document.createElement(tag);if(text)e.textContent=text;if(cls)e.className=cls;return e};
 const [groups,source,order,artByStory,cardMedia]=await Promise.all(['/guide-groups.json','/data/catalog.json','/navigation-order.json','/data/card-art.json','/data/card-media.json'].map(async p=>(await fetch(p)).json()));
 const cardInfo=new Map();for(const card of (cardMedia||[])){if(!card||!card.name)continue;const key=String(card.name).normalize('NFKC').replace(/\s+/g,'');cardInfo.set(key,{kind:/^P/i.test(String(card.cardType||''))?'P':'S',date:String(card.releaseDate||''),rarity:String(card.rarity||'')})}
 const cardOf=g=>cardInfo.get(String(g||'').normalize('NFKC').replace(/\s+/g,''))||{kind:/^【/.test(String(g||''))?'S':'S',date:'',rarity:''};
 const rankOf=row=>order.ranks[row.key]??10000;
 const aliases={wing:'W.I.N.G.篇',fan_meeting:'粉丝感谢祭篇','3rd_produce_area':'G.R.A.D.篇','4th_produce_area':'Landing Point篇','5th_produce_area':'S.T.E.P.篇',common:'共通剧情',Morning:'晨间问候'};
 const CORE_ARC_DATES={'W.I.N.G.篇':'2018/04/24','粉丝感谢祭篇':'2019/04/12','G.R.A.D.篇':'2020/05/13','Landing Point篇':'2021/05/10','S.T.E.P.篇':'2022/08/10','晨间问候':'2018/04/24','共通剧情':'2018/04/24'};
 const areaNames={1:'W.I.N.G.篇',2:'粉丝感谢祭篇',3:'G.R.A.D.篇',4:'Landing Point篇',5:'S.T.E.P.篇'};
 const areaAlias=type=>{const m=/^(\d)(?:st|nd|rd|th)_produce_area$/.exec(String(type||''));if(!m)return null;const n=Number(m[1]);return areaNames[n]||('第'+n+'章')};
 const catalog=source.map(row=>{let alias=row.category==='偶像剧情'?(areaAlias(row.albumGroup)||aliases[row.albumGroup]):null;if(row.category==='偶像剧情'&&(row.group==='common'||row.albumGroup==='common'||row.group==='Morning')){alias=/^Morning/i.test(row.title||'')||row.group==='Morning'?'晨间问候':'共通剧情';}return{...row,group:alias||row.group}});
 const main=['W.I.N.G.篇','粉丝感谢祭篇','G.R.A.D.篇','Landing Point篇','S.T.E.P.篇'];
 const canonical=g=>/感謝祭|感谢祭/.test(g)?main[1]:(g==='common'?'共通剧情':(g==='Morning'?'晨间问候':g));
 catalog.forEach(row=>row.group=canonical(row.group));
 const normOrderKey=s=>String(s||'').normalize('NFKC').replace(/編/g,'篇').replace(/ファン感謝祭|感謝祭|粉丝感谢祭|感谢祭/g,'粉丝感谢祭').replace(/[·・•･]/g,'·').replace(/[―─—–-]/g,'-').replace(/[：:]/g,':').replace(/[～~]/g,'~').replace(/\s+/g,'').toLowerCase();
 const orderDateByNorm=new Map(),orderPosByNorm=new Map();
 for(const [k,v] of Object.entries(order.dates||{})){const nk=normOrderKey(k);if(!orderDateByNorm.has(nk)||orderDateByNorm.get(nk)>v)orderDateByNorm.set(nk,v)}
 for(const [k,v] of Object.entries(order.groupPositions||{})){const nk=normOrderKey(k);if(!orderPosByNorm.has(nk)||orderPosByNorm.get(nk)>v)orderPosByNorm.set(nk,v)}
 const docDateOf=g=>CORE_ARC_DATES[g]||order.dates?.[g]||orderDateByNorm.get(normOrderKey(g))||'';
 const docPosOf=g=>order.groupPositions?.[g]??orderPosByNorm.get(normOrderKey(g))??999999;
 const chronoDateOf=g=>{const d=docDateOf(g)||String(cardOf(g).date||'').replace(/-/g,'/');return /^\d{4}\/\d{2}\/\d{2}$/.test(d)?d:''};
 const compareChronoGroups=(a,b)=>{const da=chronoDateOf(a),db=chronoDateOf(b);if(da&&db&&da!==db)return da.localeCompare(db);if(da&&!db)return -1;if(!da&&db)return 1;const pa=docPosOf(a),pb=docPosOf(b);if(pa!==pb)return pa-pb;return compareGroups(a,b)};
 const compareChronoGroupsNewest=(a,b)=>{if(a===b)return 0;const da=chronoDateOf(a),db=chronoDateOf(b);if(da&&db&&da!==db)return db.localeCompare(da);if(da&&!db)return -1;if(!da&&db)return 1;const pa=docPosOf(a),pb=docPosOf(b);if(pa!==pb)return pb-pa;return compareGroups(a,b)};
 const groupRank=g=>{const index=main.indexOf(g);if(index>=0)return index;const numbered=/^第(\d+)章$/.exec(String(g||''));return numbered?10+Number(numbered[1]):99};
 const compareGroups=(a,b)=>groupRank(a)-groupRank(b)||(order.groupPositions[a]??99999)-(order.groupPositions[b]??99999)||a.localeCompare(b,'zh-CN');
 const episodeRank=row=>{const m=row.title.match(/第\s*(\d+)\s*[话話]/);return /序章|オープニング/.test(row.title)?0:m?Number(m[1]):/终章|終章|エンディング/.test(row.title)?999:500};
 const compareEpisodes=(a,b)=>rankOf(a)-rankOf(b)||episodeRank(a)-episodeRank(b)||a.key.localeCompare(b.key,undefined,{numeric:true});
 window.getStoryChronoDate=rowOrGroup=>chronoDateOf(typeof rowOrGroup==='string'?rowOrGroup:rowOrGroup?.group);
 window.compareStoryChronology=(a,b)=>compareChronoGroups(a.group,b.group)||compareEpisodes(a,b);
 window.compareStoryChronologyNewest=(a,b)=>compareChronoGroupsNewest(a.group,b.group)||compareEpisodes(a,b);
 window.dispatchEvent(new CustomEvent('story-chronology-ready'));
 function stories(rows){const list=el('div','','stories');for(const row of [...rows].sort(compareEpisodes)){const b=el('button',row.title,'inline-story');b.type='button';b.dataset.storyKey=row.key;b.onclick=()=>window.openStoryByKey(row.key);window.ShinyWatchedStories?.decorateInlineStory?.(b,row.key);const rowWrap=el('div','','story-download-row');const cluster=el('div','','story-actions-cluster');cluster.append(window.storyDownloadButton(row.key),window.storyTextActions(row));if(window.StoryQueue)cluster.append(StoryQueue.addButton(row));rowWrap.append(b,cluster);list.append(rowWrap)}return list}
 window.inlineStoryGroups=(rows,title)=>{const d=el('details','','inline-series');const keysJson=JSON.stringify(rows.map(r=>r.key));d.dataset.storyKeys=keysJson;const summary=el('summary');summary.dataset.storyKeys=keysJson;summary.append(el('span',title+' · '+rows.length+' 篇'));const art=rows.map(r=>artByStory[r.key]).find(Boolean);if(art){const img=el('img','','series-cover');img.src='/asset-original/images/content/'+art.type+'/card/'+art.id+'.jpg';img.alt='对应卡面：'+art.name;img.loading='lazy';img.onerror=()=>img.remove();summary.prepend(img);summary.classList.add('has-card-cover')}d.append(summary);window.ShinyWatchedStories?.decorateSeries?.(d);d.addEventListener('toggle',()=>{if(d.open&&!d.dataset.loaded){d.dataset.loaded='1';d.append(stories(rows));window.ShinyWatchedStories?.syncAll?.();}});return d};
 window.navigationCatalog=catalog;
 const ids=new Map(groups.slice(0,8).flatMap(g=>g[2]).map((name,i)=>[name,String(i+1).padStart(3,'0')]));
 const palette=[['#759fbe','#e4f0fa'],['#a190bb','#eee8f5'],['#d593a8','#f9e6ee'],['#cfa278','#fbefdf'],['#b7a65c','#f7f1d9'],['#83b6bf','#e2f1f2'],['#9d9ac5','#eceafa'],['#839d92','#e5eee9']];
 const stats=document.querySelector('#storyStats');if(stats){stats.replaceChildren(...[[catalog.length,'收录剧情'],[catalog.filter(r=>r.translated).length,'有译文条目'],[ids.size,'283偶像'],[groups.length,'导航分组']].map(([value,label])=>{const stat=el('div','','collection-stat');stat.append(el('b',value.toLocaleString()),el('span',label));return stat}))}
 function decorate(unit,name,members){const index=groups.findIndex(g=>g[1]===name),[color,wash]=palette[index%palette.length];unit.style.setProperty('--unit-color',color);unit.style.setProperty('--unit-wash',wash);const visual=el('div','','unit-visual');visual.dataset.unitNumber=String(index+1).padStart(2,'0');visual.append(el('small','UNIT '+visual.dataset.unitNumber));const portraits=el('div','','unit-portraits');members.forEach((member,i)=>{const button=el('button','','unit-portrait');button.type='button';button.title=member;button.setAttribute('aria-label','展开'+member+'的剧情分类');window.CharacterPortraits?.mount?window.CharacterPortraits.mount(button,member):window.addEventListener('DOMContentLoaded',()=>window.CharacterPortraits?.mount?.(button,member),{once:true});button.onclick=()=>{const details=unit.querySelectorAll(':scope>.idol')[i];if(details){details.open=true;details.querySelector('summary').scrollIntoView({behavior:'smooth',block:'start'})}};portraits.append(button)});visual.append(portraits);unit.prepend(visual);const totalRows=catalog.filter(r=>members.includes(r.idol));unit.dataset.unitKeys=JSON.stringify(totalRows.map(r=>r.key));const metaEl=el('p',members.length+' 位成员 · '+totalRows.length.toLocaleString()+' 篇剧情','unit-meta');const progWrap=el('div','','unit-progress-wrap');const progTrack=el('div','','unit-progress-track');progTrack.append(el('div','','unit-progress-fill'));const progText=el('span','已看 0 / '+totalRows.length+' (0%)','unit-progress-text');progWrap.append(progTrack,progText);unit.querySelector('h2').after(metaEl,progWrap);}

 for(const [icon,name,members]of groups){const unit=el('section','','unit');unit.append(el('h2',icon+' '+name));for(const member of members){const rows=catalog.filter(x=>x.idol===member),d=el('details','','idol'),summary=el('summary',member);d.dataset.idolKeys=JSON.stringify(rows.map(r=>r.key));summary.append(el('span',rows.length+' 篇','count'),el('span','','idol-progress-pill'));d.append(summary);const list=el('div','','stories');const chapters=rows.filter(x=>x.category==='偶像剧情'),cards=rows.filter(x=>x.category==='卡片剧情'),events=rows.filter(x=>x.category==='活动剧情'),others=rows.filter(x=>!['偶像剧情','卡片剧情','活动剧情'].includes(x.category));
  const groupSections=(title,picked)=>{if(!picked.length)return;list.append(el('div',title,'subhead'));for(const group of [...new Set(picked.map(x=>x.group))].sort(compareGroups))list.append(window.inlineStoryGroups(picked.filter(x=>x.group===group),group))};
  const byCard=(picked,kind)=>picked.filter(x=>cardOf(x.group).kind===kind).sort((m,n)=>{const a=cardOf(m.group),b=cardOf(n.group);return a.date.localeCompare(b.date)||a.rarity.localeCompare(b.rarity)||String(m.group).localeCompare(String(n.group),'ja')});
  const chapterSort=(m,n)=>compareGroups(m.group,n.group)||rankOf(m)-rankOf(n);
  list.append(el('div','培育篇章','subhead'));
  for(const group of [...new Set(chapters.map(x=>x.group))].sort(compareGroups))list.append(window.inlineStoryGroups(chapters.filter(x=>x.group===group).sort(chapterSort),group));
  const pCards=byCard(cards,'P'),sCards=byCard(cards,'S');
  groupSections('P卡（培育卡）',pCards);groupSections('S卡（支援卡）',sCards);groupSections('活动剧情',events);groupSections('其他剧情',others);
  const chronoGroups=[...new Set(rows.map(x=>x.group))].sort(compareChronoGroups);
  if(chronoGroups.length){list.append(el('div','时序（按腾讯文档官方先后）','subhead'));for(const group of chronoGroups){const gRows=rows.filter(x=>x.group===group);const dt=chronoDateOf(group);list.append(window.inlineStoryGroups(gRows,dt?`${dt} · ${group}`:group))}}d.append(list);unit.append(d)}decorate(unit,name,members);document.querySelector('#units').append(unit)}
})().catch(e=>document.querySelector('#units').textContent='目录加载失败：'+e.message);
const toggle=document.querySelector('#toggleDirectory');toggle?.addEventListener('click',()=>{const nodes=[document.querySelector('#units'),...document.querySelectorAll('#directory>.note')];const hidden=!nodes[0].hidden;nodes.forEach(x=>x.hidden=hidden);toggle.textContent=hidden?'展开导航':'收起导航';toggle.setAttribute('aria-expanded',String(!hidden))});
document.querySelector('#directory').addEventListener('click',async event=>{const link=event.target.closest('a');if(!link)return;const url=new URL(link.href,location.href),group=url.searchParams.get('group');if(!group)return;event.preventDefault();await window.storyNavigationReady;const rows=window.navigationCatalog.filter(x=>x.group===group);if(!rows.length)return;const details=window.inlineStoryGroups(rows,link.textContent);link.replaceWith(details);details.open=true;});
(() => {
  const hub = () => window.parent?.PrismHub || window.PrismHub;
  document.querySelectorAll('[data-hub]').forEach(btn => {
    btn.addEventListener('click', () => {
      const h = hub();
      const act = btn.dataset.hub;
      if (act === 'search') h?.openSearch?.(document.getElementById('search')?.value?.trim() || '');
      else if (act === 'chain') h?.openChain?.('chain');
      else if (act === 'matrix') h?.openMatrix?.();
      else if (act === 'dossier') h?.openDossier?.();
    });
  });
  document.getElementById('btnDialogueSearchInline')?.addEventListener('click', () => {
    hub()?.openSearch?.(document.getElementById('search')?.value?.trim() || '');
  });
})();
