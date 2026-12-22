'use strict';

// Public city centroids in longitude, latitude order. Never geocode a run in the browser.
const cityCenters = {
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

function validRoute(route) {
  let count = 0;
  return Array.isArray(route) && route.every(line => Array.isArray(line) && line.length >= 2 &&
    line.every(p => ++count <= 512 && Array.isArray(p) && p.length === 2 &&
      p.every(Number.isInteger) && Math.abs(p[0]) <= 180000 && Math.abs(p[1]) <= 90000 &&
      (p[0] !== 0 || p[1] !== 0)));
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
  const distance = run.summary.dist.toFixed(2)+' km';
  if (day) return activityDate.format(new Date(day))+' · '+(run.city || distance);
  return distance+' · '+clock(pace(run.summary))+'/km';
}

function importActivities(feed) {
  if (![2,3].includes(feed.version) || !Array.isArray(feed.activities) ||
      !Object.keys(feed).every(k => ['version','revision','activities'].includes(k)) ||
      (Object.hasOwn(feed,'revision') && (!Number.isSafeInteger(feed.revision) || feed.revision < 0 || feed.revision >= 1e9))) {
    throw Error('Invalid feed');
  }
  function measurement(row) {
    const keys = ['dist','pace','cad'];
    if (!row || !Object.hasOwn(row,'dist') || !Object.hasOwn(row,'pace') ||
        !Object.entries(row).every(([k,v]) => keys.includes(k) && Number.isFinite(v) && v > 0 && v < 1e8) ||
        row.cad > 350) throw Error('Invalid measurement');
    // Derived durations weight the averages. No starting timestamp or activity ID is needed.
    return {...row,time:row.dist*row.pace};
  }
  return feed.activities.map((activity,i) => {
    const {laps, date, city, route, ...row} = activity;
    if ([date,city,route].some(v => v !== undefined)) {
      if (feed.version !== 3 || !validDay(date) || date < '2026-10-31' ||
          (city !== undefined && (typeof city !== 'string' || !Object.hasOwn(cityCenters,city))) ||
          (route !== undefined && !validRoute(route))) throw Error('Invalid activity geography');
    }
    const summary = measurement(row);
    if (!Array.isArray(laps)) throw Error('Invalid splits');
    const number = feed.activities.length-i;
    const km = [1,3,5,7,10,21,42].find(k => Math.abs(k-summary.dist) <= Math.max(.1,k*.025));
    return {id:'sync_'+number,number,synced:true,date,city,route,group:km ? km+'K' : 'Other',summary,
      laps:laps.map((l,j) => ({...measurement(l),lap:j+1})),source:'Garmin Connect'};
  });
}
