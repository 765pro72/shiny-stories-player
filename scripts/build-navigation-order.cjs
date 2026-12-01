const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..'),workspace=process.argv[2],ranks={},dates={},groupPositions={};
const albumDir=path.join(workspace||root,'research/Album/album');
const guideFile=workspace?path.join(workspace,'data/guide-reference.json'):path.join(root,'public/guide-reference.json');
const output=workspace?path.join(workspace,'data/navigation-order.json'):path.join(root,'public/navigation-order.json');let position=0;
for(const file of fs.readdirSync(albumDir).filter(f=>f.endsWith('.json'))){
 const album=JSON.parse(fs.readFileSync(path.join(albumDir,file),'utf8'));
 for(const list of album.continuousPlaybackLists||[])for(const event of list.events||[])ranks['produce_events/'+event.eventId+'.json']=Number(event.order);
}
const reference=JSON.parse(fs.readFileSync(guideFile,'utf8'));
for(const year of reference.timeline)for(const entry of year.entries){for(const group of entry.groups){if(!dates[group]||dates[group]>entry.date)dates[group]=entry.date;if(groupPositions[group]===undefined)groupPositions[group]=position;}position++;}
fs.writeFileSync(output,JSON.stringify({ranks,dates,groupPositions,source:'Album continuousPlaybackLists + saved user story guide timeline'}));
console.log({ranks:Object.keys(ranks).length,datedGroups:Object.keys(dates).length});
