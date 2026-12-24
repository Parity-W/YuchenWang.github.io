'use strict';

// Public city centroids in longitude, latitude order. Never geocode a run in the browser.
const cityCenters = {
  ...regionalCenters,
  'Hong Kong':[114.17,22.32], Shenzhen:[114.06,22.54], Guangzhou:[113.26,23.13],
  Macau:[113.54,22.2], Zhuhai:[113.58,22.27], Beijing:[116.4,39.9], Shanghai:[121.47,31.23],
  Chengdu:[104.07,30.67], Hangzhou:[120.16,30.27], Nanjing:[118.8,32.06], Wuhan:[114.3,30.59],
  Xiamen:[118.09,24.48], Taipei:[121.56,25.04], Singapore:[103.85,1.3], Tokyo:[139.69,35.68],
  Osaka:[135.5,34.69], Seoul:[126.98,37.57], Sydney:[151.21,-33.87], London:[-.13,51.51],
  Paris:[2.35,48.86], Berlin:[13.4,52.52], Boston:[-71.06,42.36], Chicago:[-87.63,41.88],
  'New York':[-74.01,40.71], 'San Francisco':[-122.42,37.77], 'Los Angeles':[-118.24,34.05],
  Vancouver:[-123.12,49.28], Toronto:[-79.38,43.65]
};

function validDay(day) {
  return typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) &&
    Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0,10) === day;
}

function dayOf(run, local = true) {
  const day = run.date || (!run.synced && local && dates[run.id]);
  return validDay(day) ? day : '';
}

const activityDate = new Intl.DateTimeFormat('en-GB', {
  day:'numeric', month:'short', year:'numeric', timeZone:'UTC'
});
function label(run, local = true) {
  const day = dayOf(run,local);
  if (run.sport === 'treadmill') return (day ? activityDate.format(new Date(day))+' · ' : '')+sportName(run);
  const distance = run.summary.dist.toFixed(2)+' km';
  if (day) return activityDate.format(new Date(day))+' · '+(run.city || distance);
  return distance+' · '+clock(pace(run.summary))+'/km';
}

// The form summary is optional. It contains rounded group medians only.
const paceLimits = [240,270,300,330,360];
function paceBand(seconds) {
  return 1 + paceLimits.filter(limit=>seconds>=limit).length;
}
function performanceRun(run) {
  return run.sport!=='treadmill';
}
function validateForm(form,list) {
  const invalid=()=>{throw Error('Invalid form summary')};
  if(!Array.isArray(form)||form.length!==7) invalid();
  const counts=Array(7).fill(0);
  for(const r of list) if(performanceRun(r)) {
    counts[0]++;
    counts[paceBand(r.summary.pace)]++;
  }
  const bounds={gct:[50,600,10],stride:[.2,3,1000]};
  for(const [i,bucket] of form.entries()) {
    if(!bucket||typeof bucket!=='object'||Array.isArray(bucket)||(!i&&!Object.keys(bucket).length)) invalid();
    for(const [key,item] of Object.entries(bucket)) {
      if(!Object.hasOwn(bounds,key)||!Array.isArray(item)||item.length!==2) invalid();
      const [min,max,scale]=bounds[key], [n,value]=item;
      if(!Number.isInteger(n)||n<5||n>counts[i]||!Number.isFinite(value)||value<min||
          value>max||Math.round(value*scale)/scale!==value) invalid();
    }
  }
  for(const key of Object.keys(bounds)) {
    let left=form[0][key]?.[0]||0, hidden=0;
    for(let i=1;i<form.length;i++) {
      if(form[i][key]) left-=form[i][key][0];
      else hidden+=Math.min(4,counts[i]);
    }
    if(left<0||left>hidden) invalid();
  }
}

function importActivities(feed) {
  if (![2,3,4,5].includes(feed.version) || !Array.isArray(feed.activities) ||
      !Object.keys(feed).every(k => ['version','revision','activities'].includes(k) || (feed.version===4 && k==='form')) ||
      (Object.hasOwn(feed,'revision') && (!Number.isSafeInteger(feed.revision) || feed.revision < 0 || feed.revision >= 1e9))) {
    throw Error('Invalid feed');
  }
  function measurement(row, formAllowed=false) {
    const keys = ['dist','pace','cad'];
    if(formAllowed) {
      for(const [key,lo,hi,scale] of [['stride',.2,3,1000],['gct',50,600,10]]) {
        keys.push(key);
        if(!Object.hasOwn(row,key)) continue;
        const value=row[key];
        if(!Number.isFinite(value)||value<lo||value>hi||Math.round(value*scale)/scale!==value)
          throw Error('Invalid running dynamics');
      }
    }
    if (!row || !Object.hasOwn(row,'dist') || !Object.hasOwn(row,'pace') ||
        !Object.entries(row).every(([k,v]) => keys.includes(k) && Number.isFinite(v) && v > 0 && v < 1e8) ||
        row.cad > 350) throw Error('Invalid measurement');
    // Derived durations weight the averages. No starting timestamp or activity ID is needed.
    return {...row,time:row.dist*row.pace};
  }
  // Preserve links to the original synced runs after loading the older history.
  const legacyStart = '2026-10-31';
  const prior = feed.version>=4 ? feed.activities.filter(a=>a.date<legacyStart).length : 0;
  const result = feed.activities.map((activity,i) => {
    const {laps, date, city, sport, ...row} = activity;
    if (feed.version>=4 ? (!validDay(date) || typeof sport!=='string' || !Object.hasOwn(runSports,sport)) :
        sport!==undefined) throw Error('Invalid activity type or day');
    if ([date,city].some(v => v !== undefined)) {
      if (feed.version < 3 || !validDay(date) || date < '1970-01-01' ||
          (city !== undefined && (typeof city !== 'string' || !Object.hasOwn(cityCenters,city)))) throw Error('Invalid activity geography');
    }
    const summary = measurement(row,feed.version===5&&sport!=='treadmill');
    if (!Array.isArray(laps)) throw Error('Invalid splits');
    const number = feed.activities.length-i;
    const km = [1,3,5,7,10,21,42].find(k => Math.abs(k-summary.dist) <= Math.max(.1,k*.025));
    const id = number<=prior ? 'history_'+number : 'sync_'+(number-prior);
    return {id,number,synced:true,date,city,sport:sport||'run',group:km ? km+'K' : 'Other',summary,
      laps:laps.map((l,j) => ({...measurement(l),lap:j+1})),source:'Garmin Connect'};
  });
  if(Object.hasOwn(feed,'form')) validateForm(feed.form,result);
  return result;
}
