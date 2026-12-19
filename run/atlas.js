'use strict';

const main = document.querySelector('main');
let runs = training.activities;
let syncStatus = 'Checking the public Garmin feed…';
const records = training.personalRecords;
const dateKey = 'runAtlasDatesV2';
const dates = loadDates();
let current = runs[0], metric = 'pace', group = '', order = 'date', target = 10;

function loadDates() {
  try {
    const raw = JSON.parse(localStorage.getItem(dateKey));
    return Object.fromEntries(runs.filter(a => /^\d{4}-\d\d-\d\d$/.test(raw?.[a.id]))
      .map(a => [a.id, raw[a.id]]));
  } catch { return {}; }
}

function saveFile(name, text, type) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([text], { type }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

const sum = numbers => numbers.reduce((a, b) => a + b, 0);
const mean = numbers => sum(numbers) / numbers.length;
const pad = n => String(n).padStart(2, '0');
function clock(seconds) {
  const t = Math.round(seconds);
  const m = Math.floor(t / 60);
  return (m >= 60 ? Math.floor(m / 60) + ':' + pad(m % 60) : m) + ':' + pad(t % 60);
}
function signed(n, decimals = 0) {
  const value = n.toFixed(decimals);
  return +value === 0 ? '0' : (+value > 0 ? '+' : '−') + Math.abs(+value).toFixed(decimals);
}
function option(id, label, selected) {
  return `<option value="${id}" ${id === selected ? 'selected' : ''}>${label}</option>`;
}
function stats(items) {
  return '<dl class="stats">' + items.map(([label, value]) =>
    `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('') + '</dl>';
}
function day(date) {
  return new Date(date + 'T12:00:00Z').toLocaleDateString('en-GB', {
    day:'numeric', month:'short', year:'2-digit', timeZone:'UTC'
  });
}
function label(run) {
  if (run.date) return day(run.date) + (run.suffix || '');
  return run.group + ' · ' + (training.activities.filter(r => r.group === run.group).indexOf(run) + 1);
}

const pace = lap => lap.time / lap.dist;
const full = run => {
  // Compare consecutive equal-length laps only. Keep a 10 m tolerance for GPS rounding.
  const length = run.laps[0]?.dist;
  const splits = [];
  for (const lap of run.laps) {
    if (Math.abs(lap.dist - length) > Math.min(.01001, length*.02)) break;
    splits.push(lap);
  }
  return splits.length >= run.laps.length-1 ? splits : [];
};
const comparable = () => runs.filter(r => full(r).length >= 2);
function measureRun(r, key) {
  const value = r.summary[key] ?? weighted(r.laps,key);
  return Number.isFinite(value) ? Math.round(value) : '—';
}
function summary(distance, time, items) {
  return `<div class="hero">
    <div class="feature"><span>Distance</span><strong>${distance.toFixed(2)} <small>km</small></strong></div>
    ${stats([['Time',clock(time)],['Avg pace',clock(time/distance)+' /km'],...items])}
  </div>`;
}
function weighted(laps, key) {
  const valid = laps.filter(l => Number.isFinite(l[key]));
  return sum(valid.map(l => l.time * l[key])) / sum(valid.map(l => l.time));
}
function spark(run) {
  const values = full(run).map(pace);
  if (values.length < 2) return '—';
  const mid = mean(values);
  const points = values.map((v, i) =>
    (2 + i * 112 / (values.length - 1)) + ',' + (18 + Math.max(-16, Math.min(16, (v - mid) / 3))));
  return `<svg viewBox="0 0 116 36" class="spark" aria-hidden="true"><path d="M2 18H114"/>
    <polyline points="${points.join(' ')}"/></svg>`;
}
function showLog() {
  if (group && !runs.some(r => r.group === group)) group = '';
  const selected = runs.filter(r => !group || r.group === group);
  const sort = {
    group: (a,b) => a.summary.dist - b.summary.dist,
    pace: (a,b) => pace(a.summary) - pace(b.summary),
    date: (a,b) => (b.date || dates[b.id] || '').localeCompare(a.date || dates[a.id] || '')
  };
  selected.sort(sort[order]);
  const distance = sum(selected.map(r => r.summary.dist));
  const time = sum(selected.map(r => r.summary.time));
  const groups = [...new Set(runs.map(r => r.group))].sort((a,b) => parseInt(a)-parseInt(b));
  main.innerHTML = `
    ${summary(distance,time,[['Runs',selected.length],['Longest',Math.max(...selected.map(r=>r.summary.dist)).toFixed(2)+' km']])}
    <div class="panel">
    <div class="tools">
      <h2>Training log</h2>
      <div class="filters-inline">
        <select id="group" aria-label="Filter by distance">
          ${option('', 'All distances', group)}${groups.map(g => option(g,g,group)).join('')}
        </select>
        <select id="order" aria-label="Sort runs">
          ${option('date','Latest first',order)}${option('group','By distance',order)}${option('pace','Fastest pace',order)}
        </select>
      </div>
    </div>
    <table class="log">
      <thead><tr><th>Run</th><th>km</th><th>Time</th><th>/ km</th>
        <th class="wide">Splits</th><th class="wide">bpm</th><th class="wide">spm</th></tr></thead>
      <tbody>${selected.map(r => `<tr><th scope="row">
        <a href="#splits/${r.id}">${label(r)} →</a>${!r.date && dates[r.id] ? '<small>'+dates[r.id]+'</small>' : ''}
        </th><td>${r.summary.dist.toFixed(2)}</td><td>${clock(r.summary.time)}</td>
        <td>${clock(pace(r.summary))}</td><td class="wide">${spark(r)}</td>
        <td class="wide">${measureRun(r,'hr')}</td><td class="wide">${measureRun(r,'cad')}</td></tr>`).join('')}
      </tbody>
    </table>
    <details><summary>Data &amp; dates</summary>
      <p id="sync-state" role="status">${syncStatus}</p>
      <p>Garmin exports through ${training.meta.generated}. Numbered runs have no original date.
      Added dates stay in this browser. New public Garmin runs use the recorded date.</p>
      <p>Pace uses total time divided by total distance. Split lines show deviations from each run’s mean, faster above the line. A dash means the reading is unavailable.</p>
      <button id="dates">Export dates</button>
    </details></div>`;
  for (const id of ['group','order']) {
    document.getElementById(id).onchange = e => {
      if (id === 'group') group = e.target.value;
      else order = e.target.value;
      showLog();
      document.getElementById(id).focus();
    };
  }
  document.getElementById('dates').onclick = () => saveFile('run-dates.json', JSON.stringify(dates,null,2), 'application/json');
}

function value(l, key) {
  if (key === 'pace') return pace(l);
  if (key === 'ei') return 60000 / (pace(l) * l.hr);
  return l[key];
}
function reading(l, m) {
  const v = value(l,m.key);
  if (!Number.isFinite(v)) return '—';
  return m.type === 'pace' ? clock(v) : String(+v.toFixed(2));
}
function showSplits() {
  const r = current, s = r.summary;
  const metrics = training.metrics.filter(m => r.laps.some(l => Number.isFinite(value(l,m.key))));
  if (!metrics.some(m => m.key === metric)) metric = 'pace';
  const m = metrics.find(m => m.key === metric) || training.metrics[0];
  const laps = full(r), values = laps.map(l => value(l,metric)).filter(Number.isFinite);
  const low = Math.min(...values), high = Math.max(...values);
  const rows = r.laps.map(l => {
    const complete = laps.includes(l), v = value(l,metric);
    const position = high === low ? 50 : 100 * (v - low) / (high - low);
    return `<details class="split">
      <summary><b>${l.lap}</b><span>${l.dist}</span><span>${clock(l.cum)}</span>
        <span class="ruler">${complete && Number.isFinite(v) ? `<i style="left:${position}%"></i>` : ''}</span>
        <strong>${reading(l,m)}</strong></summary>
      <dl class="readings"><div><dt>Split time</dt><dd>${clock(l.time)}</dd></div>${metrics.filter(x => x !== m).map(x =>
        `<div><dt>${x.name}</dt><dd>${reading(l,x)} ${x.unit}</dd></div>`).join('')}</dl>
      </details>`;
  }).join('');
  main.innerHTML = `${summary(s.dist,s.time,[['Avg HR',measureRun(r,'hr')+' bpm'],['Cadence',measureRun(r,'cad')+' spm']])}
    <div class="panel">
      <div class="tools">
        <select aria-label="Run" id="run">${runs.map(a => option(a.id,label(a)+' · '+a.summary.dist.toFixed(2)+' km',r.id)).join('')}</select>
        ${rows ? `<select aria-label="Split metric" id="metric">${metrics.map(x => option(x.key,x.name+' ('+x.unit+')',metric)).join('')}</select>` : ''}
      </div>
      ${rows ? `<p class="note">Open a split for all readings. ${values.length ? 'Dots compare equal splits, from '+(m.type==='pace' ? clock(low) : +low.toFixed(2))+' to '+(m.type==='pace' ? clock(high) : +high.toFixed(2))+' '+m.unit+'.' : ''}</p>
      <div class="split-head"><span>Lap</span><span>km</span><span>Elapsed</span><span></span><span>${m.unit}</span></div>
      ${rows}
      <div class="tools">
        <label>Date <input id="date" type="date" ${r.date ? 'disabled' : ''} value="${r.date || dates[r.id] || ''}"></label>
        <button id="csv">Export splits ↓</button>
      </div>` : '<p>Garmin provided a summary only. No usable lap data is available.</p>'}
      <p class="note" id="source" role="status">${r.source}${r.date ? '' : ' · Dates stay in this browser.'}</p>
    </div>`;
  document.getElementById('run').onchange = e => location.hash = 'splits/' + e.target.value;
  if (!r.laps.length) return;
  document.getElementById('metric').onchange = e => {
    metric = e.target.value;
    showSplits();
    document.getElementById('metric').focus();
  };
  document.getElementById('date').oninput = e => {
    if (e.target.value) dates[r.id] = e.target.value;
    else delete dates[r.id];
    try { localStorage.setItem(dateKey,JSON.stringify(dates)); }
    catch { document.getElementById('source').textContent = 'Storage unavailable. This date will last only until reload.'; }
  };
  document.getElementById('csv').onclick = () => {
    const header = ['Date','Lap','Distance (km)','Time (s)',...metrics.map(x => x.name+' ('+(x.type==='pace' ? 's/km' : x.unit)+')')];
    const data = r.laps.map(l => [r.date || dates[r.id] || '',l.lap,l.dist,l.time,...metrics.map(x => {
      const v = value(l,x.key);
      return Number.isFinite(v) ? +v.toFixed(4) : '';
    })]);
    saveFile(r.id+'.csv',[header,...data].map(row => row.join(',')).join('\r\n'),'text/csv');
  };
}

// Equal distances on either side. Leave the middle split out of odd-length comparisons.
function compare(r, key) {
  const laps = full(r), count = Math.floor(laps.length / 2);
  const first = laps.slice(0,count), last = laps.slice(-count);
  const times = laps.map(pace), center = mean(times);
  const average = part => key === 'pace' ? mean(part.map(pace)) : part.every(l => Number.isFinite(l[key])) ? weighted(part,key) : NaN;
  return {
    r, count, change: average(last) - average(first),
    cv: 100 * Math.sqrt(mean(times.map(t => (t-center)**2))) / center
  };
}
function pacing(key) {
  const rows = comparable().map(r => compare(r,key));
  const range = Math.max(...rows.map(row => Number.isFinite(row.change) ? Math.abs(row.change) : 0)) || 1;
  const unit = {pace:'s/km',hr:'bpm',cad:'spm',power:'W'}[key];
  document.getElementById('comparison').innerHTML = `<table>
    <thead><tr><th>Run</th><th>Blocks</th><th>Δ ${unit}</th><th>Pace CV</th></tr></thead>
    <tbody>${rows.map(({r,count,change,cv}) => `<tr>
      <th scope="row"><a href="#splits/${r.id}">${label(r)}</a></th>
      <td>2 × ${+(count*r.laps[0].dist).toFixed(2)} km</td>
      <td>${Number.isFinite(change) ? `<div class="delta"><span><i style="width:${50*Math.abs(change)/range}%;${change < 0 ? 'right:50%' : 'left:50%'}"></i></span>${signed(change,1)}</div>` : '—'}</td>
      <td>${cv.toFixed(1)}%</td></tr>`).join('')}</tbody></table>
      <p class="note">Δ = last block minus first. ${key === 'pace' ? 'Negative means a faster finish.' : 'Block averages are weighted by time.'}
      Blocks cover equal distances, skipping partial laps and any unpaired middle lap.
      Pace CV is the standard deviation of all full-split paces divided by their mean. Lower values mean steadier pacing.</p>`;
}

// Use one session at a time so that between-run differences do not drive the slope.
function formPlot() {
  const r = runs.find(a => a.id === document.getElementById('form-run').value);
  const key = document.getElementById('form-metric').value;
  const metric = training.metrics.find(m => m.key === key);
  const laps = full(r).filter(l => Number.isFinite(l[key]));
  if (laps.length < 2) {
    document.getElementById('form-chart').textContent = 'Insufficient readings for this metric.';
    return;
  }
  const x = laps.map(pace), y = laps.map(l => l[key]);
  const mx = mean(x), my = mean(y);
  const dx = x.map(v => v-mx), dy = y.map(v => v-my);
  const xy = sum(dx.map((v,i) => v*dy[i]));
  const xx = sum(dx.map(v => v*v)), yy = sum(dy.map(v => v*v));
  const lo = Math.min(...x), hi = Math.max(...x);
  const from = Math.min(...y), to = Math.max(...y);
  const px = t => 52 + 288*(hi === lo ? .5 : (t-lo)/(hi-lo));
  const py = v => 127 - 104*(from === to ? .5 : (v-from)/(to-from));
  const fit = t => my + (t-mx)*xy/xx;
  const enough = laps.length >= 5 && xx > 0 && yy > 0;
  const correlation = enough ? ' · Pearson r = ' + signed(xy/Math.sqrt(xx*yy),2) : '';
  document.getElementById('form-chart').innerHTML = `
    <svg class="scatter" viewBox="0 0 366 173" role="img" aria-label="${metric.name} against pace, ${laps.length} full splits${correlation}">
      <path d="M52 17 V127 H346"/>
      ${enough ? `<line x1="52" y1="${py(fit(lo))}" x2="340" y2="${py(fit(hi))}"/>` : ''}
      ${laps.map((l,i) => `<circle cx="${px(x[i])}" cy="${py(y[i])}" r="4"><title>Lap ${l.lap} · ${clock(x[i])}/km · ${y[i]} ${metric.unit}</title></circle>`).join('')}
      <text x="43" y="130" text-anchor="end">${from}</text>
      <text x="43" y="26" text-anchor="end">${to}</text>
      <text x="52" y="146">${clock(lo)}</text>
      <text x="340" y="146" text-anchor="end">${clock(hi)}</text>
      <text x="196" y="163" text-anchor="middle">Pace (min/km)</text>
    </svg>
    <p>${laps.length} × ${laps[0].dist} km${correlation}. Slower splits are on the right. A trend line requires five or more splits with variation on both axes. Associations within a single run do not establish cause.</p>`;
}

function showAnalysis() {
  const x = records.map(p => Math.log(p.dist)), y = records.map(p => Math.log(p.time));
  const mx = mean(x), my = mean(y);
  const b = sum(x.map((v,i) => (v-mx)*(y[i]-my))) / sum(x.map(v => (v-mx)**2));
  const predict = d => Math.exp(my + b*(Math.log(d)-mx));
  const tens = comparable().filter(r => r.group === '10K' && full(r).length === 10 && Math.abs(r.laps[0].dist-1)<.01).map(r => compare(r,'pace')).sort((a,b) => a.cv-b.cv);
  const steady = tens[0];
  const choices = [...new Set([...records.map(p => p.dist), ...training.targets.filter(d => d > 22)])];
  main.innerHTML = `<div class="panel"><div class="tools">
      <h2>First vs last</h2>
      <select aria-label="Comparison metric" id="compare">
        <option value="pace">Pace</option><option value="hr">Heart rate</option>
        <option value="cad">Cadence</option><option value="power">Power</option>
      </select>
    </div>
    <p class="note">Of ${tens.length} 10K runs with kilometre splits, <b>${label(steady.r)}</b> had the steadiest splits. Its second 5 km was ${Math.abs(Math.round(steady.change*steady.count))} seconds ${steady.change < 0 ? 'faster' : 'slower'} than its first.</p>
    <div id="comparison"></div>
    <details>
      <summary>Running form vs pace</summary>
      <div class="tools">
        <select id="form-run" aria-label="Run for form comparison">${comparable().map(r => option(r.id,label(r),runs[0].date ? comparable()[0].id : steady.r.id)).join('')}</select>
        <select id="form-metric" aria-label="Form metric">${training.metrics.filter(m => ['cad','stride','gct','vr','power','hr'].includes(m.key))
          .map(m => option(m.key,m.name+' ('+m.unit+')','cad')).join('')}</select>
      </div>
      <div id="form-chart"></div>
    </details>
    </div>
    <section class="panel">
      <h2>Personal bests</h2>
      <table><thead><tr><th>Distance</th><th>Time</th><th>/ km</th><th>vs fit</th></tr></thead>
      <tbody>${records.map(p => `<tr><th scope="row">${p.dist} km</th><td>${clock(p.time)}</td>
        <td>${clock(pace(p))}</td><td>${signed(p.time-predict(p.dist))} s</td></tr>`).join('')}</tbody></table>
      <p class="note">Records from the ${training.meta.generated} export are separate from synced run totals. A negative gap means the record is faster than the fitted time.</p>
      <div class="tools model">
        <label>Estimate <select id="target">${choices.map(d => option(d,d+' km',target)).join('')}</select></label>
        <output id="estimate" for="target"></output>
      </div>
      <details><summary>How the estimate works</summary>
        <p>Least squares on log time and log distance gives time (seconds) = ${predict(1).toFixed(1)} × distance (km)<sup>${b.toFixed(3)}</sup>.
        Each of the ${records.length} records has equal weight. A 1% increase in distance corresponds to roughly ${b.toFixed(2)}% more time in this fit.</p>
        <p>These efforts come from different dates and conditions. This curve describes the records.
        It cannot measure current fitness. <a href="https://pmc.ncbi.nlm.nih.gov/articles/PMC5000509/" target="_blank" rel="noopener noreferrer">Race prediction limits ↗</a></p>
      </details>
    </section>`;
  document.getElementById('form-run').onchange = formPlot;
  document.getElementById('form-metric').onchange = formPlot;
  formPlot();
  function update() {
    const t = predict(target);
    document.getElementById('estimate').textContent = clock(t)+' · '+clock(t/target)+'/km' +
      (target > Math.max(...records.map(p => p.dist)) ? ' · Extrapolation beyond recorded distances' : ' · Fitted time');
  }
  document.getElementById('target').onchange = e => { target = +e.target.value; update(); };
  document.getElementById('compare').onchange = e => pacing(e.target.value);
  pacing('pace');
  update();
}

function render() {
  const [name, id] = location.hash.slice(1).split('/');
  if (name === 'content') return main.focus();
  const views = {log:showLog, splits:showSplits, analysis:showAnalysis, share:showRoutes};
  const alias = {session:'splits', lab:'analysis', models:'analysis'};
  const page = Object.hasOwn(views,name) ? name : Object.hasOwn(alias,name) ? alias[name] : 'log';
  if (page === 'splits' && id) current = runs.find(r => r.id === id) || runs[0];
  for (const link of document.querySelectorAll('.primary-nav a')) {
    if (link.hash === '#' + page) {
      link.setAttribute('aria-current','page');
      document.title = link.textContent + ' · Run Atlas · Yuchen Wang';
    } else link.removeAttribute('aria-current');
  }
  main.dataset.view = page;
  views[page]();
}
window.addEventListener('hashchange', () => {
  render();
  if (location.hash !== '#content') {
    main.focus({preventScroll:true});
    window.scrollTo({top:0,behavior:'instant'});
  }
});
document.querySelector('.skip-link').onclick = e => { e.preventDefault(); main.focus(); };
render();

// Only the CI-generated numeric feed is read here. No Garmin credentials in the browser.
const feedURL = 'https://raw.githubusercontent.com/Parity-W/YuchenWang.github.io/run-data/garmin.json';
let lastUpdate = '', checking = false;
function importActivities(feed) {
  if (feed.version !== 1 || !Array.isArray(feed.activities) ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(feed.updated)) throw Error('Invalid feed');
  const counts = new Map(), ids = new Set();
  function numeric(row) {
    return row?.dist > 0 && row?.time > 0 && Object.values(row).every(Number.isFinite);
  }
  return feed.activities.map(r => {
    if (!/^gc_\d+$/.test(r.id) || ids.has(r.id) || !/^\d{4}-\d\d-\d\d$/.test(r.date) ||
        !numeric(r.summary) || !Array.isArray(r.laps) ||
        !r.laps.every(l => numeric(l) && Number.isFinite(l.lap) && Number.isFinite(l.cum))) {
      throw Error('Invalid activity');
    }
    ids.add(r.id);
    const number = (counts.get(r.date) || 0) + 1;
    counts.set(r.date,number);
    const distance = r.summary.dist;
    const km = [1,3,5,7,10,21,42].find(k => Math.abs(k-distance) <= Math.max(.1,k*.025));
    return {id:r.id,date:r.date,group:km ? km+'K' : 'Other',summary:r.summary,laps:r.laps,
      suffix:number > 1 ? ' · '+number : '',source:'Garmin Connect'};
  });
}
async function refreshFeed() {
  if (checking || document.hidden) return;
  checking = true;
  try {
    const response = await fetch(feedURL + '?minute=' + Math.floor(Date.now()/60000),
      {credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(15000)});
    if (!response.ok) throw Error('Feed unavailable');
    const feed = await response.json();
    if (feed.updated === null && !lastUpdate) {
      syncStatus = 'Showing imported runs. No Garmin account sync has completed yet.';
      return;
    }
    if (feed.updated < lastUpdate) return;
    const fresh = importActivities(feed);
    syncStatus = 'Garmin Connect · Last data change ' + new Date(feed.updated).toLocaleString('en-GB') + '.';
    if (feed.updated === lastUpdate) return;
    lastUpdate = feed.updated;
    const requested = location.hash.split('/')[1];
    runs = [...fresh,...training.activities];
    current = runs.find(r => r.id === requested) || runs[0];
    const page = document.querySelector('.primary-nav [aria-current]')?.hash;
    if (page !== '#share') render();
  } catch {
    syncStatus = 'The Garmin feed is unavailable. Showing the last loaded runs.';
  } finally {
    checking = false;
    const state = document.getElementById('sync-state');
    if (state) state.textContent = syncStatus;
  }
}
refreshFeed();
setInterval(refreshFeed,60000);
document.addEventListener('visibilitychange',refreshFeed);
