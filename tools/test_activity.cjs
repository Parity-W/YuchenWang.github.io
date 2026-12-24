'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = vm.createContext({sum:values=>values.reduce((a,b)=>a+b,0), clock:String});
for (const file of ['sport','cities','activity','journey','home','form','log']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname,'..','run',file+'.js'),'utf8'),app);
}
const base = {date:'2026-11-01',sport:'run',dist:5,pace:290,laps:[],city:'Hong Kong'};
const treadmill = {date:base.date,sport:'treadmill',dist:3,pace:315,laps:[]};
const from = (...activities) => app.importActivities({version:4,activities});

test('a treadmill session and an outdoor run count together on their local day',()=>{
  const runs=from(base,treadmill);
  const day=app.homeDaySummary(base.date,runs);
  assert.match(day,/2 runs \(1 treadmill\)/);
  assert.match(day,/8.00 km/);
  assert.equal(app.homeTotals(runs).time,2395);
  assert.match(app.sportIcon(runs[1]),/sport-belt/);
  assert.equal(app.sportName(runs[0]),'Run');
  assert.match(app.label(runs[0]),/1 Nov 2026 · Hong Kong/);
  assert.equal(app.label(runs[1]),'1 Nov 2026 · Treadmill');
});

test('v5 permits only measured summary dynamics for non-treadmill runs',()=>{
  const row={...base,cad:172,gct:235.2,stride:1.205};
  const parse=a=>app.importActivities({version:5,activities:[a]});
  const r=parse(row)[0];
  assert.equal(r.summary.gct,235.2);
  assert.equal(r.summary.stride,1.205);
  assert.equal(r.id,from(base)[0].id);
  assert.equal(parse(treadmill)[0].summary.gct,undefined);
  for(const fields of [{sport:'treadmill'},{gct:0},{gct:235.29},{stride:120},{stride:1.2011},
      {stride:'1.2'},{hr:170},{lat:22},{route:[]},{date:undefined},{sport:undefined},
      {laps:[{dist:1,pace:231,gct:215}]},{laps:[{dist:1,pace:231,stride:1.3}]}]){
    assert.throws(()=>parse({...row,...fields}));
  }
  assert.throws(()=>from(row));
});

test('treadmill titles replace the location and only the icon is highlighted',()=>{
  const [indoor,outdoor]=from({...treadmill,city:'Hong Kong'},{...base,city:undefined});
  assert.equal(app.label(indoor),'1 Nov 2026 · Treadmill');
  assert.equal(app.label(outdoor),'1 Nov 2026 · 5.00 km');
  const icon=app.sportIcon(indoor);
  assert.match(icon,/sport-belt/);
  assert.match(icon,/<svg/);
  assert.equal(icon.replace(/<[^>]*>/g,'').trim(),'');
  assert.doesNotMatch(app.sportIcon(outdoor),/sport-belt/);
});

test('default heatmap is annual distance, with every active day once, including leap day',()=>{
  const calendar=vm.runInContext('homeState',app);
  assert.equal(calendar.metric,'distance');
  app.option=(y)=>'<option>'+y+'</option>';
  const list=from(...['2024-01-01','2024-02-29','2024-12-31','2023-12-31'].map(date=>({...base,date})));
  app.runs=list;
  const days=new Map(list.map(r=>[r.date,[r]]));
  calendar.year='2024';
  const render=()=>app.homeHeatmap(list,days,['2025','2024','2023'],'2025-01-03');
  const grid=render();
  assert.equal(grid.match(/data-day=/g).length,3);
  assert.equal(grid.match(/data-day="2024-02-29"/g).length,1);
  assert.doesNotMatch(grid,/12 weeks|recent"|2023-12-31/);
  assert.match(grid,/data-heat="distance" aria-pressed="true"/);
  calendar.year='2025';
  assert.match(render(),/No dated runs in 2025/);
});

test('activity types and days are validated before rendering',()=>{
  for (const extra of [{date:'2026-02-29'},{date:'2026-01-01T15:00'},{sport:'bad'},
      {sport:'constructor'},{sport:null},{city:'unknown'},{city:'toString'}]) {
    assert.throws(()=>from({...base,...extra}));
  }
  assert.equal(from({...base,date:'2024-02-29'})[0].date,'2024-02-29');
});

test('rejects GPS and extra private fields even inside splits',()=>{
  for (const extra of [{route:[]},{lat:22},{startLongitude:114},{locationName:'address'},
                       {startTimeLocal:'10:10'},{activityId:1},{hr:123}]) {
    assert.throws(()=>from({...base,...extra}));
    assert.throws(()=>from({...base,laps:[{dist:1,pace:290,...extra}]}));
  }
});

test('the map totals only verified cities and never creates tracks',()=>{
  const groups=app.cityTour(from(base,treadmill,base));
  assert.equal(groups.length,1);
  assert.equal(groups[0].name,'Hong Kong');
  assert.equal(groups[0].count,2);
  assert.equal(groups[0].km,10);
  assert.deepEqual(Object.keys(groups[0]).sort(),['center','count','km','name']);
  assert.equal(app.cityTour(from(treadmill)).length,0);
});

test('the Journey map includes just the Greater Bay Area and Shanxi',()=>{
  const shapes=JSON.parse(fs.readFileSync(path.join(__dirname,'..','run','regions.json'),'utf8'));
  assert.deepEqual(Object.keys(shapes).sort(),['gba','shanxi']);
  for(const layer of Object.values(shapes)){
    assert.equal(Object.keys(layer).length,11);
    for(const rings of Object.values(layer)){
      assert.ok(rings.length);
      for (const ring of rings) assert.deepEqual(ring[0],ring.at(-1));
    }
  }
  const [south,north]=app.regionalTours(from(base,{...base,city:'Dongguan'},treadmill,
    {...base,city:'Changzhi'},{...base,city:'Tokyo'}),shapes);
  assert.equal(south.count,2);
  assert.equal(south.km,10);
  assert.equal(north.count,1);
  assert.equal(north.km,5);
  assert.equal(north.cities[0].name,'Changzhi');
  assert.equal(app.regionalTours(from(treadmill),shapes).length,2);
});

test('crowded city names remain separate from each other and the markers',()=>{
  const points=[[140,170],[134,157],[121,140]];
  const labels=app.cityLabels(points,264,235,[84,72,80]);
  for(const [i,{left,top,w,h}] of labels.entries()) {
    assert.ok(left>=0 && left+w<=264 && top>=0 && top+h<=235);
    for(const b of labels.slice(0,i)) assert.ok(left>b.left+b.w || left+w<b.left || top>b.top+b.h || top+h<b.top);
    for(const [x,y] of points) assert.ok(x<left||x>left+w||y<top||y>top+h);
  }
});

test('every offline city has a fixed public marker',()=>{
  const grid=JSON.parse(fs.readFileSync(path.join(__dirname,'city_grid.json'),'utf8'));
  for(const city of Object.keys(grid)){
    const place=app.cityTour(from({...base,city}))[0];
    assert.equal(place.name,city);
    assert.equal(place.center.length,2);
    assert.ok(place.center.every(Number.isFinite));
    assert.match(city,/^[A-Za-z' ()]+$/);
  }
});

test('backfill keeps original synced links separate from historical links',()=>{
  const days=from(base,treadmill,{...base,date:'2025-01-04'});
  assert.equal(days[0].id,'sync_2');
  assert.equal(days[1].id,'sync_1');
  assert.equal(days[2].id,'history_1');
  assert.equal(app.importActivities({version:2,activities:[{dist:1,pace:310,laps:[]}]}).length,1);
  assert.equal(app.importActivities({version:3,activities:[{date:base.date,dist:1,pace:310,laps:[]}]}).length,1);
});

test('all-run totals and log filters are separate from performance samples',()=>{
  const list=from({...base,cad:162},{...treadmill,cad:210},{...base,cad:170});
  app.sourceRuns=()=>list;
  app.pace=row=>row.time/row.dist;
  const state=vm.runInContext('logState',app);
  assert.equal(app.logSelection().length,2);
  assert.ok(app.logSelection().every(app.performanceRun));
  state.sport='';
  assert.equal(app.logSelection().length,3);
  state.sport='treadmill';
  assert.equal(app.logSelection()[0].sport,'treadmill');
  state.sport='performance';
  assert.match(app.overview(list),/13\.00 <span>km/);
  const {samples,estimate}=app.formBands(list);
  assert.equal(estimate,true);
  assert.equal(samples[0].cad[0],2);
  assert.equal(samples[0].cad[1],166);
  assert.equal(samples[0].gct,null);
  assert.equal(samples[0].stride[0],2);
  assert.ok(Math.abs(samples[0].stride[1]-(60000/(162*290)+60000/(170*290))/2)<1e-10);
});

test('pace boundaries and missing samples keep their intended meaning',()=>{
  assert.deepEqual([239.999,240,270,300,330,360,455].map(app.paceBand),[1,2,3,4,5,6,6]);
  const {samples}=app.formBands(from(base,treadmill));
  assert.equal(samples[0].cad,null);
  assert.equal(samples[0].stride,null);
  assert.equal(samples[0].gct,null);
  const archive=app.formBands([{summary:{dist:1,time:249,cad:170,stride:1.41,gct:220}}]);
  assert.equal(archive.samples[2].stride[1],1.41);
  assert.equal(archive.samples[2].gct[1],220);
});

test('Garmin form medians are aggregate only and sparse groups stay blank',()=>{
  const activities=[...Array(5).fill({...base,cad:169}),treadmill];
  const summary={stride:[5,1.212],gct:[5,231.5]};
  const form=[summary,{},{},summary,{},{},{}];
  const feed={version:4,activities,form};
  const list=app.importActivities(feed);
  const {samples,estimate}=app.formBands(list,form);
  assert.equal(estimate,false);
  assert.equal(samples[0].stride[1],1.212);
  assert.equal(samples[3].gct[1],231.5);
  assert.equal(samples[2].gct,undefined);
  assert.equal(list[0].summary.gct,undefined);
  for(const extra of [{gct:231},{stride:1.21}]) {
    assert.throws(()=>from({...base,...extra}));
    assert.throws(()=>from({...base,laps:[{dist:1,pace:280,...extra}]}));
  }
  for(const bad of [null,[],[summary], [summary,{},{},{},{},{},{}],
      ...[{gps:[5,231]},{gct:[6,231]},{gct:[4,231]},{gct:[5,231.15]},{gct:[5,720]},
        {stride:[5,121]},{stride:[5,'1.2']},{stride:[5,1,'xx']}].map(b=>[b,{},{},b,{},{},{}])]) {
    assert.throws(()=>app.importActivities({...feed,form:bad}));
  }
});
