'use strict';

const main = document.querySelector('main');
let runs = training.activities;
let completeHistory = false;
let formSummary;
// The original spreadsheet is a reference copy. It may overlap Garmin history.
function allRecords() { return completeHistory ? [...runs,...training.activities] : runs; }
function sourceRuns(source) {
  return source === 'archive' ? training.activities : source === 'sync' ? runs.filter(r=>r.synced) : runs;
}
let syncStatus = 'Checking for Garmin runs…';
const records = training.personalRecords;
const dateKey = 'runAtlasDatesV2';
const dates = loadDates();
let current = runs[0], metric = 'pace', target = 10;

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
// Reuse date and place labels without repeating a fallback distance in run pickers.
function runOption(r) {
  if (r.sport === 'treadmill') return label(r);
  const title = label(r), distance = r.summary.dist.toFixed(2)+' km';
  const type = !r.synced ? 'Export · ' : r.sport==='run' ? '' : sportName(r)+' · ';
  return type+(title.includes(distance) ? title : title+' · '+distance);
}
function runOptions(list, selected) {
  // The picker has no distance column to distinguish treadmill sessions on the same day.
  const sessions=new Map();
  for(const r of list) if(r.sport==='treadmill') {
    if(!sessions.has(r.date)) sessions.set(r.date,[]);
    sessions.get(r.date).push(r);
  }
  return list.map(r=>{
    const group=r.sport==='treadmill' && sessions.get(r.date);
    const prefix=group && group.length>1 ? `${group.indexOf(r)+1}/${group.length} · ` : '';
    return option(r.id,prefix+runOption(r),selected);
  }).join('');
}
function activityText(r, suffix='') {
  const [first,...rest] = (label(r)+suffix).split(' · ');
  return rest.length ? `${first}<span class="activity-divider"> · </span><span class="activity-place">${rest.join(' · ')}</span>` : first;
}
function activityTitle(r) {
  return sportIcon(r)+activityText(r);
}

const pace = lap => lap.time / lap.dist;
function distanceMismatch(r) {
  return r.synced && Math.abs(sum(r.laps.map(l => l.dist)) - r.summary.dist) > .05 * r.summary.dist;
}
const full = run => {
  if (distanceMismatch(run)) return [];
  // Compare consecutive equal-length laps only. Keep a 10 m tolerance for GPS rounding.
  const length = run.laps[0]?.dist;
  const splits = [];
  for (const lap of run.laps) {
    if (Math.abs(lap.dist - length) > Math.min(.01001, length*.02)) break;
    splits.push(lap);
  }
  if (splits.length === run.laps.length) return splits;
  return splits.length === run.laps.length-1 && run.laps.at(-1).dist < length ? splits : [];
};
const comparable = () => runs.filter(r => performanceRun(r) && full(r).length >= 2);
function measureRun(r, key) {
  const value = r.summary[key] ?? weighted(r.laps,key);
  return Number.isFinite(value) ? Math.round(value) : '—';
}
function summary(distance, time, first, items) {
  return `<div class="hero">
    <div class="feature"><span>Distance</span><strong>${distance.toFixed(2)} <small>km</small></strong></div>
    ${stats([first,['Avg pace',clock(time/distance)+' /km'],...items])}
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
  if (!current) {
    main.innerHTML = `<section class="panel"><h2>${awaitingFeed ? 'Loading activity…' : 'Run unavailable'}</h2>
      <p id="sync-state" role="status">${syncStatus}</p>
      <a class="data-back" href="#analysis?section=log">← Back to Analysis</a></section>`;
    return;
  }
  const r = current, s = r.summary;
  const [start,end] = (location.hash.split('/')[2] || '').split('-').map(Number);
  const effort = AtlasEfforts.rank([r],end-start+1).find(e => e.start === start && e.end === end);
  const metrics = training.metrics.filter(m => r.laps.some(l => Number.isFinite(value(l,m.key))));
  if (!metrics.some(m => m.key === metric)) metric = 'pace';
  const m = metrics.find(m => m.key === metric) || training.metrics[0];
  const laps = full(r), values = laps.map(l => value(l,metric)).filter(Number.isFinite);
  const low = Math.min(...values), high = Math.max(...values);
  const best = laps.length >= 2 ? clock(Math.min(...laps.map(pace)))+' /km' : '—';
  let km = 0;
  const rows = r.laps.map(l => {
    km += l.dist;
    const complete = laps.includes(l), v = value(l,metric);
    const position = high === low ? 50 : 100 * (v - low) / (high - low);
    return `<details class="split${effort && l.lap >= start && l.lap <= end ? ' marked' : ''}">
      <summary><b>${l.lap}</b><span>${r.synced ? +l.dist.toFixed(3) : l.dist}</span><span>${r.synced ? km.toFixed(2) : clock(l.cum)}</span>
        <span class="ruler">${complete && Number.isFinite(v) ? `<i style="left:${position}%"></i>` : ''}</span>
        <strong>${reading(l,m)}</strong></summary>
      <dl class="readings">${r.synced ? `<div><dt>Distance</dt><dd>${l.dist} km</dd></div>` : `<div><dt>Split time</dt><dd>${clock(l.time)}</dd></div>`}${metrics.filter(x => x !== m).map(x =>
        `<div><dt>${x.name}</dt><dd>${reading(l,x)} ${x.unit}</dd></div>`).join('')}</dl>
      </details>`;
  }).join('');
  const difference = r.synced && Math.abs(km-s.dist) > .01
    ? `Recorded laps total ${km.toFixed(2)} km. Garmin’s activity total is ${s.dist.toFixed(2)} km.
       ${distanceMismatch(r) ? 'The difference exceeds 5%, so this run is excluded from split comparisons.' : ''}` : '';
  main.innerHTML = `<div class="activity-heading">
      <div class="activity-actions">
        <a class="data-back" href="#analysis?section=log">← Back to Analysis</a>
      </div>
      <h1>${sportIcon(r)}<span id="run-title">${label(r)}</span></h1>
    </div>
    ${summary(s.dist,s.time,r.synced ? ['Splits',r.laps.length] : ['Time',clock(s.time)],
    [r.synced ? ['Best full split',best] : ['Avg HR',measureRun(r,'hr')+' bpm'],['Cadence',measureRun(r,'cad') === '—' ? '—' : measureRun(r,'cad')+' spm']])}
    <div class="panel">
      <div class="tools">
        <select aria-label="Run" id="run">${runOptions(allRecords(),r.id)}</select>
        ${rows ? `<select aria-label="Split metric" id="metric">${metrics.map(x => option(x.key,x.name+' ('+x.unit+')',metric)).join('')}</select>` : ''}
      </div>
      <section id="benchmark" aria-label="Pacing context"></section>
      ${effort ? `<p class="effort-note">Highlighted · ${end-start+1} km in ${clock(effort.time)} · ${start === end ? 'Lap '+start : 'Laps '+start+'–'+end} <a href="#analysis?section=efforts">Back to best efforts →</a></p>` : ''}
      ${rows ? `<p class="note">${difference} Open a split for all readings. ${values.length ? 'Dots compare equal splits, from '+(m.type==='pace' ? clock(low) : +low.toFixed(2))+' to '+(m.type==='pace' ? clock(high) : +high.toFixed(2))+' '+m.unit+'.' : ''}</p>
      <div class="split-head"><span>Lap</span><span>km</span><span>${r.synced ? 'Σ km' : 'Elapsed'}</span><span></span><span>${m.unit}</span></div>
      ${rows}
      <div class="tools">
        ${r.synced ? '' : `<label>Date <input id="date" type="date" value="${dates[r.id] || ''}"></label>`}
        <button id="csv">Export splits ↓</button>
      </div>` : '<p>Garmin provided a summary only. No usable lap data is available.</p>'}
      <p class="note" id="source" role="status">${r.source}${r.synced ? '' : ' · Dates stay in this browser.'}</p>
    </div>`;
  showBenchmark(r);
  document.getElementById('run').onchange = e => location.hash = 'analysis/' + e.target.value;
  if (!r.laps.length) return;
  document.getElementById('metric').onchange = e => {
    metric = e.target.value;
    showSplits();
    document.getElementById('metric').focus();
  };
  if (!r.synced) document.getElementById('date').oninput = e => {
    if (e.target.value) dates[r.id] = e.target.value;
    else delete dates[r.id];
    document.getElementById('run-title').textContent = label(r);
    document.getElementById('run').selectedOptions[0].textContent = runOption(r);
    document.title = label(r)+' · Analysis · Run Atlas';
    try { localStorage.setItem(dateKey,JSON.stringify(dates)); }
    catch { document.getElementById('source').textContent = 'Storage unavailable. This date will last only until reload.'; }
  };
  document.getElementById('csv').onclick = () => {
    if (r.synced) {
      const lines = ['Lap,Distance (km),Pace (s/km),Cadence (spm)',
        ...r.laps.map(l => [l.lap,l.dist,l.pace,l.cad ?? ''].join(','))];
      saveFile(r.id+'.csv',lines.join('\r\n'),'text/csv');
      return;
    }
    const header = ['Date','Lap','Distance (km)','Time (s)',...metrics.map(x => x.name+' ('+(x.type==='pace' ? 's/km' : x.unit)+')')];
    const data = r.laps.map(l => [dates[r.id] || '',l.lap,l.dist,l.time,...metrics.map(x => {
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
  const archive = ['hr','power','stride','gct'].includes(key);
  const pool = (archive ? training.activities : runs).filter(performanceRun);
  const rows = pool.filter(r => full(r).length>=2)
    .map(r => compare(r,key));
  const range = Math.max(...rows.map(row => Number.isFinite(row.change) ? Math.abs(row.change) : 0)) || 1;
  const available = rows.filter(row => Number.isFinite(row.change)).length;
  const unit = {pace:'s/km',hr:'bpm',cad:'spm',power:'W',stride:'m',gct:'ms'}[key];
  document.getElementById('comparison').innerHTML = `<table>
    <thead><tr><th>Run</th><th>Blocks</th><th>Δ ${unit}</th><th>Pace CV</th></tr></thead>
    <tbody>${rows.map(({r,count,change,cv},i) => `<tr ${i >= 8 ? 'hidden' : ''}>
      <th scope="row"><a href="#analysis/${r.id}">${activityTitle(r)}</a></th>
      <td>2 × ${+(count*r.laps[0].dist).toFixed(2)} km</td>
      <td>${Number.isFinite(change) ? `<div class="delta"><span><i style="width:${50*Math.abs(change)/range}%;${change < 0 ? 'right:50%' : 'left:50%'}"></i></span>${signed(change,1)}</div>` : '—'}</td>
      <td>${cv.toFixed(1)}%</td></tr>`).join('')}</tbody></table>
      ${rows.length > 8 ? `<button id="expand-pacing" aria-expanded="false">Show all ${rows.length} runs</button>` : ''}
      <p class="note">${available} of ${pool.length} ${archive?'archived runs':'runs'} have both blocks for this metric. Δ = last block minus first. ${key === 'pace' ? 'Negative means a faster finish.' : 'Block averages are weighted by time.'}
      Blocks cover equal distances, skipping partial laps and any unpaired middle lap.
      Pace CV is the standard deviation of all full-split paces divided by their mean. Lower values mean steadier pacing.</p>`;
  const more = document.getElementById('expand-pacing');
  if (more) more.onclick = () => {
    const expanded = more.getAttribute('aria-expanded') === 'true';
    for (const row of main.querySelectorAll('#comparison tbody tr:nth-child(n+9)')) row.hidden = expanded;
    more.setAttribute('aria-expanded',!expanded);
    more.textContent = expanded ? `Show all ${rows.length} runs` : 'Show first eight';
    if (expanded) document.getElementById('comparison').scrollIntoView({block:'start'});
  };
}

// Use one session at a time so that between-run differences do not drive the slope.
function formPlot() {
  const r = allRecords().find(a => performanceRun(a) && a.id === document.getElementById('form-run').value);
  if(!r) return;
  const select = document.getElementById('form-metric');
  for (const item of select.options) item.disabled = r.synced && item.value !== 'cad';
  if (r.synced) select.value = 'cad';
  const key = select.value;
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
  const splits=comparable();
  const tens = splits.filter(r => r.group === '10K' && full(r).length === 10 && Math.abs(r.laps[0].dist-1)<.01).map(r => compare(r,'pace')).sort((a,b) => a.cv-b.cv);
  const steady = tens[0];
  const pool=runs.filter(performanceRun);
  const formRuns=allRecords().filter(r=>performanceRun(r)&&full(r).length>=2);
  const initial = splits.find(r => r.synced && full(r).filter(l => Number.isFinite(l.cad)).length >= 2) || steady?.r || formRuns[0];
  const choices = [...new Set([...records.map(p => p.dist), ...training.targets.filter(d => d > 22)])];
  main.innerHTML = `<div class="analysis-title">
      <h1>Analysis</h1>
      <a href="#analysis?section=log">Run log ↓</a>
    </div>
    <div id="overview">${overview(runs)}</div>
    <div class="analysis-scope"><h2>Performance</h2><span>${pool.length} runs · Treadmill excluded</span></div>
    <div class="performance-panels">
      <section class="panel" id="dynamics"></section>
      <section class="panel" id="best-efforts"></section>
    </div>
    <div class="deep-dives">
    <details id="comparison-panel">
      <summary>Split comparison <span>${splits.length} runs</span></summary>
      <div class="tools">
        <h2>First vs last</h2>
        <select aria-label="Comparison metric" id="compare">
          <option value="pace">Pace</option><option value="cad">Cadence</option>
          <optgroup label="Original export only">
            <option value="stride">Step length</option><option value="gct">Ground contact time</option>
            <option value="hr">Heart rate</option><option value="power">Power</option>
          </optgroup>
        </select>
      </div>
      ${steady ? `<p class="note">Steadiest of ${tens.length} 10K runs with ten 1 km splits · <a href="#analysis/${steady.r.id}">${label(steady.r)}</a>. The second 5 km was ${Math.abs(Math.round(steady.change*steady.count))} seconds ${steady.change < 0 ? 'faster' : 'slower'}.</p>` : ''}
      <div id="comparison"></div>
    </details>
    <details id="form-panel" ${initial ? '' : 'hidden'}>
      <summary>Form vs pace <span>By split</span></summary>
      <div class="tools">
        <select id="form-run" aria-label="Run for form comparison">${runOptions(formRuns,initial?.id)}</select>
        <select id="form-metric" aria-label="Form metric">${training.metrics.filter(m => ['cad','stride','gct','vr','power','hr'].includes(m.key))
          .map(m => option(m.key,m.name+' ('+m.unit+')','cad')).join('')}</select>
      </div>
      <p class="note">Garmin splits show cadence. Choose an original export for recorded step length, ground contact time and other split metrics.</p>
      <div id="form-chart"></div>
    </details>
    <details id="records-panel">
      <summary>Personal bests <span>Race estimate</span></summary>
      <h2>Original records</h2>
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
    </details>
    </div>
    <section id="run-log" class="panel log-panel" aria-label="Run log"></section>`;
  drawHistory(pool);
  showDynamics(pool);
  showLog();
  document.getElementById('form-run').onchange = formPlot;
  document.getElementById('form-metric').onchange = formPlot;
  if (initial) formPlot();
  showEfforts();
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

// Preserve bookmarks from the old Data, Log and Splits tabs.
function render(navigating=false, firstFeed=false) {
  const [path,params] = location.hash.slice(1).split('?');
  const [name, id] = path.split('/');
  if (name === 'content') return main.focus();
  if (main.dataset.view === 'home') leaveHome();
  const page = ['analysis','data','log','splits','session','lab','models'].includes(name) ? 'analysis' :
    name==='share' ? 'share' : 'home';
  const detail = page==='analysis' && (id || name==='splits' || name==='session');
  const link=new URLSearchParams(params), city=link.get('city'), type=link.get('type');
  let section=link.get('section');
  if (detail) current = id ? allRecords().find(r => r.id === id) : current || runs[0];
  else if(page==='analysis') {
    if(city && Object.hasOwn(cityCenters,city)) {
      Object.assign(logState,logDefaults,{sport:'',query:city});
      section='log';
    } else if(type==='treadmill'||type==='all'||name==='log'||name==='data') {
      Object.assign(logState,logDefaults,{sport:type==='treadmill'?'treadmill':''});
      section='log';
    } else if(navigating && !params) Object.assign(logState,logDefaults);
  }
  for (const link of document.querySelectorAll('.primary-nav a')) {
    if (link.hash === '#' + page) {
      link.setAttribute('aria-current','page');
      document.title = detail && current ? label(current)+' · Analysis · Run Atlas' :
        link.textContent + ' · Run Atlas';
    } else link.removeAttribute('aria-current');
  }
  main.dataset.view = detail ? 'data' : page;
  if(detail) showSplits();
  else if(page==='analysis') showAnalysis();
  else if(page==='share') showRoutes();
  else showHome();
  if(navigating) {
    main.focus({preventScroll:true});
    window.scrollTo({top:0,behavior:'instant'});
  }
  if(page==='analysis' && !detail && section) {
    const ids={log:'run-log',efforts:'best-efforts',comparison:'comparison-panel',records:'records-panel'};
    const target=Object.hasOwn(ids,section) && document.getElementById(ids[section]);
    if(target) {
      if(target.tagName==='DETAILS') target.open=true;
      if(navigating || firstFeed) target.scrollIntoView({block:'start'});
    }
  }
}
window.addEventListener('hashchange',()=>render(true));
document.querySelector('.skip-link').onclick = e => { e.preventDefault(); main.focus(); };

// Only the CI-filtered public feed is read here. No Garmin credentials in the browser.
const feedURL = 'https://raw.githubusercontent.com/Parity-W/YuchenWang.github.io/run-data/garmin.json';
let lastUpdate = '', revision = 0, checking = false;
let awaitingFeed = true;
render(false,true);

async function refreshFeed() {
  if (checking || document.hidden) return;
  checking = true;
  try {
    const response = await fetch(feedURL + '?minute=' + Math.floor(Date.now()/60000),
      {credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(15000)});
    if (!response.ok) throw Error('Feed unavailable');
    const body = await response.text();
    const feed = JSON.parse(body);
    const fresh = importActivities(feed);
    // An older cached response must never replace a newer snapshot.
    if ((feed.revision ?? 0) < revision) return;
    revision = feed.revision ?? 0;
    syncStatus = 'Garmin Connect · ' + fresh.length + ' runs · ' +
      fresh.filter(r => r.laps.length).length + ' with splits';
    if (body === lastUpdate) return;
    const previous = lastUpdate && current?.id;
    const firstFeed=awaitingFeed;
    lastUpdate = body;
    awaitingFeed = false;
    completeHistory = feed.version===4;
    formSummary = feed.form;
    runs = completeHistory ? fresh : [...fresh,...training.activities];
    current = allRecords().find(r => r.id === previous) || runs[0];
    if (main.dataset.view !== 'share') {
      const search = document.activeElement?.id === 'search-log' ? document.activeElement : null;
      const caret = search && [search.selectionStart,search.selectionEnd];
      render(false,firstFeed);
      if (caret) {
        const input = document.getElementById('search-log');
        input?.focus({preventScroll:true});
        input?.setSelectionRange(...caret);
      }
    }
  } catch {
    awaitingFeed = false;
    syncStatus = 'The Garmin feed is unavailable. Showing the last loaded runs.';
    if (main.dataset.view === 'data' && !current) showSplits();
  } finally {
    checking = false;
    const state = document.getElementById('sync-state');
    if (state) state.textContent = syncStatus;
  }
}
refreshFeed();
setInterval(refreshFeed,60000);
document.addEventListener('visibilitychange',refreshFeed);
