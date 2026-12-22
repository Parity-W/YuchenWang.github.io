'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = vm.createContext({sum:values=>values.reduce((a,b)=>a+b,0), clock:String});
for (const file of ['sport','cities','activity','journey','home']) {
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
  assert.match(app.label(runs[1]),/1 Nov 2026 · 3.00 km/);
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

test('nearby cities keep their actual centers and have distinct touch targets',()=>{
  const points=[[140,180],[135,52],[138,178],[136,174]];
  const badges=app.cityBadges(points,280,232);
  assert.deepEqual(points,[[140,180],[135,52],[138,178],[136,174]]);
  for (const [i,[x,y]] of badges.entries()){
    assert.ok(x>=16 && x<=264 && y>=16 && y<=216);
    for (const [bx,by] of badges.slice(0,i)) assert.ok(Math.hypot(x-bx,y-by)>=32);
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
