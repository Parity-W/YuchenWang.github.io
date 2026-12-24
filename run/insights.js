'use strict';

let effortDistance = 5, effortSource = '';
function showEfforts() {
  const section = document.getElementById('best-efforts');
  const pool = sourceRuns(effortSource).filter(performanceRun);
  const rankings = [1,3,5,10].map(km => ({km, rows: AtlasEfforts.rank(pool,km)}));
  const {rows} = rankings.find(item => item.km === effortDistance);
  section.innerHTML = `<div class="tools">
      <h2>Best efforts</h2>
      <select id="effort-source" aria-label="Best efforts source">
       ${option('', completeHistory?'Garmin':'All sources',effortSource)}${completeHistory?'':option('sync','Garmin',effortSource)}${option('archive','Original export',effortSource)}
      </select>
    </div>
    <div class="effort-cards" role="group" aria-label="Best effort distance">
      ${rankings.map(({km,rows}) => `<button data-distance="${km}" aria-pressed="${km === effortDistance}">
        <span>${km} km</span><strong>${rows.length ? clock(rows[0].time) : '—'}</strong>
        <span>${rows.length} ${rows.length === 1 ? 'run' : 'runs'}</span>
      </button>`).join('')}
    </div>
    ${rows.length ? `<div class="ranking-list"><table class="rankings">
      <thead><tr><th>Run</th><th>Laps</th><th>Time</th><th>Pace /km</th><th>Gap</th></tr></thead>
      <tbody>${rows.map(({run,start,end,time},i) => `<tr ${i >= 3 ? 'hidden' : ''}>
        <th scope="row"><a href="#analysis/${run.id}/${start}-${end}">${activityTitle(run)} <span class="jump" aria-hidden="true">↗</span></a></th>
        <td>${start === end ? start : start+'–'+end}</td><td>${clock(time)}</td>
        <td>${clock(time/effortDistance)}</td><td>${i ? '+'+clock(time-rows[0].time) : '—'}</td>
      </tr>`).join('')}</tbody></table></div>` : `<p>No qualifying ${effortDistance} km efforts in this selection.</p>`}
    <div class="effort-footer">
      ${rows.length > 3 ? `<button id="all-efforts" aria-expanded="false">Show all ${rows.length} efforts</button>` : ''}
      <details><summary>Scoring</summary><p>One result per run, using consecutive 1 km laps. A difference over 5% between the lap and run distances excludes a run. The fastest stretch may fall between lap markers.</p></details>
    </div>`;
  const source = document.getElementById('effort-source');
  source.onchange = () => {
    effortSource = source.value;
    showEfforts();
    document.getElementById('effort-source').focus({preventScroll:true});
  };
  for (const button of section.querySelectorAll('[data-distance]')) {
    button.onclick = () => {
      effortDistance = +button.dataset.distance;
      showEfforts();
      section.querySelector('[aria-pressed=true]').focus({preventScroll:true});
    };
  }
  const more = document.getElementById('all-efforts');
  if (more) more.onclick = () => {
    const expanded = more.getAttribute('aria-expanded') === 'true';
    for (const row of section.querySelectorAll('tbody tr:nth-child(n+4)')) row.hidden = expanded;
    more.setAttribute('aria-expanded',!expanded);
    more.textContent = expanded ? `Show all ${rows.length} efforts` : 'Show top three';
    if (expanded) section.scrollIntoView({block:'start'});
  };
}

function gapText(seconds) {
  const amount = Math.abs(seconds);
  if (amount < .05) return 'Level';
  return (amount < 60 ? +amount.toFixed(1)+' s' : clock(amount)) + (seconds < 0 ? ' ahead' : ' behind');
}

let paceTarget = '5:00';
let comparisonChoice;
function showBenchmark(run) {
  const host = document.getElementById('benchmark');
  if(!performanceRun(run)) {
    host.innerHTML='<p class="note">Treadmill distance and time count toward totals. Performance comparisons exclude treadmill runs.</p>';
    return;
  }
  const pool = (completeHistory && !run.synced ? training.activities : runs).filter(performanceRun);
  const baseline = AtlasEfforts.baseline(pool,run);
  const distance = run.summary.dist;
  const range = (distance*.85).toFixed(2)+'–'+(distance*1.15).toFixed(2)+' km';
  const delta = baseline.pace ? Math.round(pace(run.summary)-baseline.pace) : null;
  const description = baseline.pace
    ? `<strong>${delta ? Math.abs(delta)+' s/km '+(delta < 0 ? 'faster' : 'slower') : 'Within 1 s/km of the median'}</strong>${delta ? ' than the median' : ''} (${clock(baseline.pace)}/km) across ${baseline.count} other runs of ${range}.`
    : `${baseline.count} other ${baseline.count === 1 ? 'run' : 'runs'} within 15% of this distance (${range}). A median needs at least three.`;
  if (!run.laps.length || distanceMismatch(run)) {
    host.innerHTML = `<p class="note">${description}</p>`;
    return;
  }
  const peers = pool.filter(r => r.id !== run.id && !distanceMismatch(r) &&
    AtlasEfforts.gaps(run.laps,r.laps).length >= 2)
    .sort((a,b) => Math.abs(a.summary.dist-distance) - Math.abs(b.summary.dist-distance));
  host.innerHTML = `<div class="tools"><h2>Pace comparison</h2>
      <div class="bench-controls">
        <select id="reference" aria-label="Compare cumulative time against">
          ${baseline.pace ? '<option value="median">Similar distance · median</option>' : ''}
          <option value="average">This run · average pace</option>
          <option value="target">Target pace</option>
          ${peers.length ? `<optgroup label="Matching first laps">${peers.map(r =>
            option(r.id,runOption(r))).join('')}</optgroup>` : ''}
        </select>
        <label id="goal-field" hidden><input aria-label="Target pace, minutes and seconds per kilometre" id="goal-pace" type="text" maxlength="5" placeholder="5:00"> /km</label>
      </div>
    </div>
    <p class="note">${description}</p>
    <div id="gap-chart"></div>`;
  const select = document.getElementById('reference');
  const field = document.getElementById('goal-field');
  const input = document.getElementById('goal-pace');
  const chart = document.getElementById('gap-chart');
  input.value = paceTarget;
  if (comparisonChoice?.run === run && [...select.options].some(o => o.value === comparisonChoice.key)) {
    select.value = comparisonChoice.key;
  }
  function draw() {
    const key = select.value;
    comparisonChoice = {run,key};
    field.hidden = key !== 'target';
    const peer = peers.find(r => r.id === key);
    const reference = peer ? peer.laps : key === 'median' ? baseline.pace :
      key === 'average' ? pace(run.summary) : AtlasEfforts.parsePace(input.value);
    const points = AtlasEfforts.gaps(run.laps, reference);
    if (!points.length) {
      chart.innerHTML = '<p role="status">Enter a pace in minutes and seconds, such as 4:45.</p>';
      return;
    }
    if (key === 'target') paceTarget = input.value;
    const bound = Math.max(1,...points.map(p => Math.abs(p.gap)));
    const caption = p => gapText(p.gap)+' at '+p.distance.toFixed(2)+' km';
    const referenceLabel = peer ? label(peer) : clock(reference)+'/km';
    chart.innerHTML = `<div class="gap-summary"><output>${caption(points.at(-1))}</output>
        <span class="basis">Cumulative gap · recorded laps</span>
        <span>vs ${referenceLabel}</span></div>
      <div class="gap-bars" role="group" aria-label="Cumulative time difference. Select a bar to open that lap.">
        ${points.map((p,i) => `<button aria-label="Lap ${i+1}, ${caption(p)}">
          <i class="${p.gap < -.05 ? 'ahead' : p.gap >= .05 ? 'behind' : 'level'}" style="height:${Math.abs(p.gap)*48/bound}%"></i>
        </button>`).join('')}
      </div>
      <div class="gap-scale"><span>Lap 1</span><span>Ahead ↑ &nbsp; Behind ↓</span><span>${points.length > 1 ? 'Lap '+points.length : ''}</span></div>
      ${peer ? `<p class="note">Compared through ${points.length} matching laps from the start. <a href="#analysis/${peer.id}">View ${label(peer)} →</a></p>` : ''}`;
    const output = chart.querySelector('output');
    for (const [i,button] of chart.querySelectorAll('button').entries()) {
      button.onfocus = button.onpointerenter = () => { output.textContent = caption(points[i]); };
      button.onblur = button.onpointerleave = () => { output.textContent = caption(points.at(-1)); };
      button.onclick = () => {
        const lap = main.querySelectorAll('details.split')[i];
        lap.open = true;
        lap.querySelector('summary').focus({preventScroll:true});
        lap.scrollIntoView({block:'center'});
      };
    }
  }
  input.oninput = select.onchange = draw;
  draw();
}
