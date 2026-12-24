'use strict';

const logDefaults = { source: '', sport: 'performance', group: '', order: 'date', query: '', page: 0, chart: 'distance' };
const logState = {...logDefaults};
const pageSize = 12;
const distanceBands = [
  ['short', 'Under 3 km', d => d < 3],
  ['medium', '3 to <5 km', d => d >= 3 && d < 5],
  ['long', '5 to <10 km', d => d >= 5 && d < 10],
  ['extended', '10 km and up', d => d >= 10]
];

function logSelection() {
  const {source, sport, group, query, order} = logState;
  const band = distanceBands.find(([id]) => id === group);
  const terms = query.trim().toLowerCase().split(/\s+/);
  const selected = sourceRuns(source).filter(r => {
    if (sport==='performance' ? !performanceRun(r) : sport && r.sport!==sport) return false;
    if (band ? !band[2](r.summary.dist) : group && r.group !== group) return false;
    const text = [label(r), sportName(r), r.source, r.group, r.summary.dist.toFixed(2), r.city, dayOf(r)].join(' ').toLowerCase();
    return terms.every(term => text.includes(term));
  });
  const sort = {
    group: (a,b) => a.summary.dist - b.summary.dist,
    longest: (a,b) => b.summary.dist - a.summary.dist,
    pace: (a,b) => pace(a.summary) - pace(b.summary),
    date: (a,b) => (b.number || 0) - (a.number || 0) || dayOf(b).localeCompare(dayOf(a))
  };
  return selected.sort(sort[order]);
}

function overview(selected) {
  const distance = sum(selected.map(r => r.summary.dist));
  const time = sum(selected.map(r => r.summary.time));
  const indoor = selected.filter(r=>!performanceRun(r));
  const treadmillKm = sum(indoor.map(r=>r.summary.dist));
  const longest = Math.max(0,...selected.map(r=>r.summary.dist));
  return `<div class="overview">
    <div class="totals">
      <div class="overline">Total distance · All runs</div>
      <div class="mileage">${distance.toFixed(2)} <span>km</span></div>
      <dl class="summary-metrics">
        <div><dt>Runs</dt><dd>${selected.length}</dd></div>
        <div><dt>Time</dt><dd>${(time/3600).toFixed(1)} <span>h</span></dd></div>
        <div><dt>Avg pace</dt><dd>${distance ? clock(time / distance) : '—'} <span>/km</span></dd></div>
        <div><dt>Longest</dt><dd>${longest.toFixed(2)} <span>km</span></dd></div>
      </dl>
      <div class="tread-share">${indoor.length ?
        `<a href="#analysis?type=treadmill">${indoor.length} treadmill runs · ${treadmillKm.toFixed(2)} km ↗</a>
        <span class="share-track" aria-hidden="true"><i style="width:${100*treadmillKm/distance}%"></i></span>
        <span>${(100*treadmillKm/distance).toFixed(1)}% of distance</span>` : 'No treadmill runs in these totals'}</div>
    </div>
    <section class="history" aria-label="Run history">
      <div class="chart-head">
        <h2 id="chart-title"></h2>
        <div class="metric-switch" aria-label="Chart metric" role="group">
          ${['distance','pace','cadence'].map(k => `<button data-chart="${k}">${k[0].toUpperCase()+k.slice(1)}</button>`).join('')}
        </div>
      </div>
      <div id="run-chart"></div><small class="chart-scope">Treadmill excluded</small>
    </section>
  </div>`;
}

// Sequence is supplied by the feed. Undated archive rows have no chronological order.
function drawHistory(selected) {
  const {chart} = logState;
  const synced = selected.filter(r => r.synced).sort((a,b) => a.number-b.number);
  const series = synced.length ? synced.slice(-32) : training.activities.filter(r => selected.includes(r));
  const host = document.getElementById('run-chart');
  document.getElementById('chart-title').textContent = synced.length ? 'Recent runs' : 'Export order';
  for (const button of main.querySelectorAll('[data-chart]')) {
    button.setAttribute('aria-pressed', button.dataset.chart === chart);
    button.onclick = () => { logState.chart = button.dataset.chart; drawHistory(selected); };
  }
  const values = series.map(r => chart === 'distance' ? r.summary.dist :
    chart === 'pace' ? pace(r.summary) : r.summary.cad);
  const valid = values.filter(Number.isFinite);
  if (!valid.length) {
    host.innerHTML = series.length ? '<p>No cadence readings for these runs.</p>' : '<p>No runs outside the treadmill yet.</p>';
    return;
  }
  const top = Math.max(...valid);
  const step = chart === 'pace' ? 120 : chart === 'cadence' ? 20 : top > 10 ? 4 : top > 2 ? 2 : .5;
  const ceiling = Math.ceil(top / step) * step;
  const unit = chart === 'distance' ? 'km' : chart === 'pace' ? '/km' : 'spm';
  const fmt = v => chart === 'pace' ? clock(v) : String(+v.toFixed(chart === 'distance' ? 2 : 0));
  const tick = (r, edge) => {
    const day = dayOf(r);
    return day ? new Date(day).toLocaleDateString('en-GB', {day:'numeric',month:'short',timeZone:'UTC'}) : edge;
  };
  const describe = (r,i) => label(r)+' · '+(Number.isFinite(values[i]) ? fmt(values[i])+' '+unit : 'No reading');
  host.innerHTML = `<div class="chart-body">
      <div class="tick-labels"><span>${fmt(ceiling)}</span><span>${fmt(ceiling/2)}</span><span>${fmt(0)}</span></div>
      <div class="bars">${series.map((r,i) => `<a href="#analysis/${r.id}" aria-label="${describe(r,i)}, view splits">
        <i style="height:${Number.isFinite(values[i]) ? 100*values[i]/ceiling : 0}%"></i></a>`).join('')}</div>
    </div>
    <div class="chart-key"><span>${tick(series[0],synced.length ? 'Earlier' : 'First')}</span><output></output><span>${series.length > 1 ? tick(series.at(-1),synced.length ? 'Latest' : 'Last') : ''}</span></div>`;
  const output = host.querySelector('output');
  const instructions = `${series.length} ${series.length === 1 ? 'run' : 'runs'} · ${unit}`;
  output.textContent = instructions;
  for (const [i,bar] of host.querySelectorAll('a').entries()) {
    bar.onfocus = bar.onpointerenter = () => { output.classList.add('reading'); output.textContent = describe(series[i],i); };
    bar.onblur = bar.onpointerleave = () => { output.classList.remove('reading'); output.textContent = instructions; };
  }
}

function logRow(r, longest) {
  const laps = performanceRun(r) ? full(r) : [];
  const delta = laps.length >= 2 ? compare(r,'pace').change : null;
  const subtitle = r.synced ? 'Garmin' : 'Export';
  const splits = !performanceRun(r) ? '—' : !r.laps.length ? 'Summary only' : distanceMismatch(r) ? 'Check distance' :
    laps.length < 2 ? r.laps.length + (r.laps.length === 1 ? ' lap' : ' laps') : '';
  return `<tr>
    <th scope="row"><a href="#analysis/${r.id}">${activityTitle(r)} <span class="jump" aria-hidden="true">↗</span></a><small>${subtitle}</small></th>
    <td><div class="distance-cell"><i class="wide" style="--fill:${100*r.summary.dist/longest}%"></i>${r.summary.dist.toFixed(2)}</div></td>
    <td>${clock(pace(r.summary))}</td>
    <td>${measureRun(r,'cad')}</td>
    <td class="finish">${delta === null ? '—' : `<span class="${delta < -.05 ? 'faster' : delta >= .05 ? 'slower' : ''}">${signed(delta,1)}</span>`}</td>
    <td class="wide">${splits ? `<small>${splits}</small>` : spark(r)}</td>
  </tr>`;
}

function updateLog() {
  const selected = logSelection();
  const count = selected.length;
  const longest = Math.max(...selected.map(r => r.summary.dist));
  const pages = Math.ceil(count / pageSize);
  logState.page = Math.max(0, Math.min(logState.page,pages-1));
  const offset = logState.page * pageSize;
  const visible = selected.slice(offset,offset+pageSize);
  const active = !!(logState.group || logState.source || logState.sport!==logDefaults.sport || logState.query || logState.order!==logDefaults.order);
  document.getElementById('reset-filters').hidden = !active;
  const distance=sum(selected.map(r=>r.summary.dist));
  const time=sum(selected.map(r=>r.summary.time));
  document.getElementById('selection-totals').textContent=count ? distance.toFixed(2)+' km · '+(time/3600).toFixed(1)+' h · '+clock(time/distance)+'/km' : '';
  document.getElementById('result-count').textContent = count + (count === 1 ? ' run' : ' runs');
  document.getElementById('log-table').hidden = !count;
  document.querySelector('.log tbody').innerHTML = visible.map(r => logRow(r,longest)).join('');
  document.getElementById('empty-log').hidden = !!count;
  document.getElementById('pagination').hidden = pages <= 1;
  document.getElementById('page-label').textContent = `${offset+1}–${offset+visible.length} of ${count}`;
  document.getElementById('prev').disabled = !offset;
  document.getElementById('next').disabled = logState.page >= pages-1;
  const exportButton = document.getElementById('export-log');
  exportButton.disabled = !count;
  exportButton.onclick = () => {
    const header = ['Run','Source','Type','Date','City','Distance (km)','Pace (s/km)','Cadence (spm)','Laps','Finish delta (s/km)'];
    const rows = selected.map(r => [label(r,false),r.synced ? 'Garmin' : 'Original export',sportName(r),r.date||'',r.city||'',r.summary.dist,
      +pace(r.summary).toFixed(3),r.summary.cad ?? '',r.laps.length,
      performanceRun(r) && full(r).length >= 2 ? +compare(r,'pace').change.toFixed(2) : '']);
    const cell = x => typeof x === 'string' && /[,"\r\n]/.test(x) ? '"'+x.replaceAll('"','""')+'"' : x;
    saveFile('run-atlas.csv',[header,...rows].map(row => row.map(cell).join(',')).join('\r\n'),'text/csv');
  };
}

function showLog() {
  const groups = [...new Set(allRecords().map(r => r.group))].sort((a,b) => (parseInt(a)||Infinity)-(parseInt(b)||Infinity));
  if (![...groups,...distanceBands.map(([key]) => key)].includes(logState.group)) logState.group = '';
  const sports = Object.keys(runSports).filter(key => runs.some(r => r.sport===key));
  if(logState.sport && logState.sport!=='performance' && !sports.includes(logState.sport)) sports.push(logState.sport);
  document.getElementById('run-log').innerHTML = `
      <div class="log-heading"><div><h2>Run log</h2><div class="log-summary"><span id="result-count" role="status"></span>
        <span id="selection-totals"></span></div></div>
        <div class="log-actions"><button id="reset-filters">Reset</button><button id="export-log"><svg aria-hidden="true" viewBox="0 0 20 20"><path d="M10 2v10m-4-4 4 4 4-4M3 12v4h14v-4"/></svg>Export CSV</button></div>
      </div>
      <div class="log-controls">
        <label class="lookup"><svg aria-hidden="true" viewBox="0 0 20 20"><circle cx="8" cy="8" r="5.5"/><path d="m12 12 5 5"/></svg>
          <input type="search" id="search-log" aria-label="Search by date, city, distance or source" placeholder="Find a run" maxlength="80"></label>
        <select id="source-filter" aria-label="Filter by source">
          ${option('', completeHistory?'Garmin':'All sources',logState.source)}${completeHistory ? '' : option('sync','Garmin',logState.source)}${option('archive','Original export',logState.source)}
        </select>
        <select id="sport" aria-label="Filter by running type" ${logState.source==='archive'?'disabled':''}>
          ${option('performance','Excl. treadmill',logState.sport)}${option('','All types',logState.sport)}${sports.map(sport=>option(sport,sportName({sport}),logState.sport)).join('')}
        </select>
        <select id="group" aria-label="Filter by distance">
          ${option('', 'All distances', logState.group)}
          <optgroup label="Ranges">${distanceBands.map(([k,name]) => option(k,name,logState.group)).join('')}</optgroup>
          <optgroup label="Distance groups">${groups.map(g => option(g,g,logState.group)).join('')}</optgroup>
        </select>
        <select id="order" aria-label="Sort runs">
          ${option('date','Latest first',logState.order)}${option('longest','Longest first',logState.order)}
          ${option('group','Shortest first',logState.order)}${option('pace','Fastest pace',logState.order)}
        </select>
      </div>
      <table class="log" id="log-table">
        <thead><tr><th>Run</th><th>Distance <span>km</span></th><th>Pace <span>/km</span></th><th>Cadence <span>spm</span></th>
          <th title="Last block pace minus first block pace">Finish Δ <span>s/km</span></th><th class="wide">Split pace</th></tr></thead>
        <tbody></tbody>
      </table>
      <p id="empty-log">No runs match this selection. Try another distance or clear the filters.</p>
      <div id="pagination"><span id="page-label"></span><button id="prev">← Previous</button><button id="next">Next →</button></div>
      <p class="log-caption">Finish Δ compares the last and first equal blocks. A negative value means a faster finish. <a href="#analysis?section=efforts">Best efforts ↑</a></p>
      <details><summary>Data &amp; dates</summary>
        <p id="sync-state" role="status">${syncStatus}</p>
        <p>Select a run to open its splits. Filters affect the log and CSV. The totals above always include treadmill runs.</p>
        <p>The original export covers runs through ${training.meta.generated}.${completeHistory?' Select Original export to view its '+training.activities.length+' records separately. Only the Garmin history counts toward your totals.':''} Dates added to archived runs stay in this browser. The log CSV includes all matches and omits locally added dates.</p>
        <p>Average pace uses total time divided by distance. Split lines show deviations from each run’s mean, faster above the line. A dash means the reading is unavailable.</p>
        <button id="dates">Export dates</button>
      </details>
  `;
  // The query describes the initial selection. Let explicit filter edits take over.
  const clearQuery = () => {
    if(location.hash.includes('?')) history.replaceState(null,'','#analysis?section=log');
  };
  document.querySelector('.log-controls').addEventListener('input', clearQuery);
  const search = document.getElementById('search-log');
  search.value = logState.query;
  search.oninput = () => { logState.query = search.value; logState.page = 0; updateLog(); };
  for (const id of ['group','order','sport','source-filter']) {
    document.getElementById(id).onchange = e => {
      logState[id === 'source-filter' ? 'source' : id] = e.target.value;
      if(id==='source-filter') {
        logState.sport=e.target.value==='archive'?'':logDefaults.sport;
        document.getElementById('sport').value=logState.sport;
      }
      document.getElementById('sport').disabled = logState.source==='archive';
      logState.page = 0;
      updateLog();
    };
  }
  document.getElementById('reset-filters').onclick = () => {
    clearQuery();
    Object.assign(logState,logDefaults);
    showLog();
    document.getElementById('search-log').focus({preventScroll:true});
  };
  for (const id of ['prev','next']) {
    document.getElementById(id).onclick = () => {
      logState.page += id === 'prev' ? -1 : 1;
      updateLog();
      document.querySelector('.log-panel').scrollIntoView({block:'start'});
      document.querySelector('.log a')?.focus({preventScroll:true});
    };
  }
  document.getElementById('dates').onclick = () => saveFile('run-dates.json', JSON.stringify(dates,null,2), 'application/json');
  updateLog();
}
