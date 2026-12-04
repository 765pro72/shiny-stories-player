const assert=require('node:assert/strict');
const HomeLayout=require('../public/home-layout.js');

const viewport={width:1920,height:1080};
const short={x:-240,y:-12,width:480,height:800};
const tall={x:-270,y:-8,width:540,height:920};
const scale=HomeLayout.sharedScale([short,tall],viewport,'middle');
const shortPlace=HomeLayout.place(short,0,2,viewport,'middle',scale);
const tallPlace=HomeLayout.place(tall,1,2,viewport,'middle',scale);
assert.equal(shortPlace.scale,tallPlace.scale,'characters share one camera scale; no per-idol bio-height guess');
assert.ok(tallPlace.top<shortPlace.top,'native model bounds retain authored height differences');
assert.equal(shortPlace.bottom,tallPlace.bottom,'feet align to a common ground line');

const modes={short:[1.45,215],middle:[1,8],long:[.82,4],super_long:[.72,4]};
for(const [name,[ratio,offset]] of Object.entries(modes)){
  assert.equal(HomeLayout.distances[name].scale,ratio,`${name} official zoom scale`);
  assert.equal(HomeLayout.distances[name].offset,offset,`${name} official camera offset`);
  const placed=HomeLayout.place(short,0,2,viewport,name,scale*ratio);
  assert.equal(placed.distance,name);
  const f=HomeLayout.frame(viewport.width,viewport.height);
  assert.equal(placed.bottom,f.top+f.height+14+offset);
  assert.ok(placed.bottom>=f.top+f.height,`${name} feet never float above bottom edge`);
}
assert.equal(HomeLayout.distanceForCount(1),'short');
assert.equal(HomeLayout.distanceForCount(2),'middle');
assert.equal(HomeLayout.distanceForCount(3),'long');
assert.equal(HomeLayout.distanceForCount(5),'super_long');
assert.ok(HomeLayout.place(short,0,2,viewport,'middle',scale).center<HomeLayout.place(tall,1,2,viewport,'middle',scale).center,'members keep distinct left-to-right positions');

// Mixed group: adult + casual chibi (cb ~495px) + stage costume chibi (cb_costume ~192px)
const adult={x:-200,y:-980,width:400,height:980};
const cb={x:-95,y:-495,width:190,height:495};
const cbCostume={x:-38,y:-192,width:76,height:192};
const mixed=HomeLayout.layoutGroup([
  {slot:0,bounds:adult,isChibi:false},
  {slot:1,bounds:cb,isChibi:true},
  {slot:2,bounds:cbCostume,isChibi:true}
],viewport,'middle');
const cbH=cb.height*mixed[1].scale;
const cbCostumeH=cbCostume.height*mixed[2].scale;
assert.ok(Math.abs(cbH-cbCostumeH)<1,'cb and cb_costume chibis normalize to the same rendered height');
assert.equal(mixed[0].scale,HomeLayout.sharedScale([adult],viewport,'middle'),'adult keeps native sharedScale');
assert.equal(mixed[0].bottom,mixed[1].bottom,'mixed adult and chibi feet align at middle zoom');
assert.equal(mixed[1].bottom,mixed[2].bottom,'chibi feet align across cb and cb_costume');

// Short zoom keeps chibis inside viewport instead of sinking 215px off-screen
const mixedShort=HomeLayout.layoutGroup([
  {slot:0,bounds:adult,isChibi:false},
  {slot:1,bounds:cb,isChibi:true},
  {slot:2,bounds:cbCostume,isChibi:true}
],viewport,'short');
const frameShort=HomeLayout.frame(viewport.width,viewport.height);
assert.ok(mixedShort[1].top>=0&&mixedShort[1].bottom<=frameShort.top+frameShort.height+40,'cb stays visible at short zoom');
assert.ok(mixedShort[2].top>=0&&mixedShort[2].bottom<=frameShort.top+frameShort.height+40,'cb_costume stays visible at short zoom');

// Solo chibi group
const chibisOnly=HomeLayout.layoutGroup([
  {slot:0,bounds:cb,isChibi:true},
  {slot:1,bounds:cbCostume,isChibi:true}
],viewport,'middle');
assert.ok(Math.abs(cb.height*chibisOnly[0].scale-cbCostume.height*chibisOnly[1].scale)<1,'all-chibi group normalizes cb and cb_costume identically');

console.log('PASS official home zoom presets, shared character scale, native height differences, chibi normalization, and aligned feet.');
