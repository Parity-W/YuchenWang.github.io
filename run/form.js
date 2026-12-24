'use strict';

// The same pace bands are used for all three metrics. Each run has one vote.
function medianSample(values) {
  const v=values.filter(n=>Number.isFinite(n)&&n>0).sort((a,b)=>a-b);
  const n=v.length;
  return n ? [n,(v[Math.floor((n-1)/2)]+v[Math.floor(n/2)])/2] : null;
}

function formBands(records, summary) {
  const estimate=records.some(r=>r.synced) && !summary?.[0]?.stride;
  const bands=Array.from({length:7},()=>[]);
  for(const r of records.filter(performanceRun)) {
    const s=r.summary;
    bands[0].push(s);
    bands[paceBand(s.pace??s.time/s.dist)].push(s);
  }
  return {estimate, samples:bands.map((group,i)=>({
    cad:medianSample(group.map(s=>s.cad)),
    stride:summary?.[0]?.stride ? summary[i].stride : medianSample(group.map(s=>
      estimate ? 60000/((s.pace??s.time/s.dist)*s.cad) : s.stride)),
    gct:summary?.[0]?.gct ? summary[i].gct : medianSample(group.map(s=>s.gct))
  }))};
}

let dynamicsSource='sync', dynamicsKey='cad';
const formUnits={
  cad:['Cadence','spm',0],stride:['Step length','m',2],gct:['Ground contact','ms',0]
};
const bandNames=['<4:00','4:00–4:30','4:30–5:00','5:00–5:30','5:30–6:00','6:00+'];

function showDynamics(pool) {
  const host=document.getElementById('dynamics');
  const synced=pool.filter(r=>r.synced);
  const archive=dynamicsSource==='archive'||!synced.length;
  const {samples,estimate}=formBands(archive?training.activities:synced,archive?null:formSummary);
  host.innerHTML=`<div class="tools">
      <h2>Running dynamics</h2>
      <select id="dynamics-source" aria-label="Running dynamics source">
        ${synced.length?option('sync','Garmin',dynamicsSource):''}
        ${option('archive','Original export',archive?'archive':'')}
      </select>
    </div>
    <div class="form-cards" role="group" aria-label="Median per run">
      ${Object.entries(formUnits).map(([key,[name,unit,digits]])=>{
        const sample=samples[0][key];
        return `<button data-dynamic="${key}">
          <span>${name}</span>
          <strong>${sample ? sample[1].toFixed(digits)+' <small>'+unit+'</small>' : '—'}</strong>
          <span>${sample ? sample[0]+' runs'+(key==='stride'&&estimate?' · est.':'') : 'No readings'}</span></button>`;
      }).join('')}
    </div>
    <div id="profile-chart"></div>
    <div class="form-footer">
      <output id="band-note"></output>
      <details><summary>Method</summary>
        <p>Each card shows the median of the available run averages. The chart groups the same runs by average pace, from slower to faster. A run at a boundary goes in the slower group.</p>
        <p>Cadence counts both feet. Step length is the distance between successive footfalls.${estimate?' Estimated step length divides speed by cadence.':''} Ground contact time measures how long each foot stays on the ground.</p>
        <p>${archive?'The original export is separate from Garmin totals.':'Garmin step length and contact time are shared only for groups with at least five readings.'} Pace, hills and workout type can all affect these comparisons. <a href="https://www8.garmin.com/manuals/webhelp/GUID-607F08F6-33FC-40BF-9727-84E54043D82D/EN-US/GUID-881D7B3A-94EF-4305-90F7-198760859291.html" target="_blank" rel="noopener noreferrer">Garmin definitions ↗</a></p>
      </details>
    </div>`;
  document.getElementById('dynamics-source').onchange=e=>{
    dynamicsSource=e.target.value;
    showDynamics(pool);
    document.getElementById('dynamics-source').focus({preventScroll:true});
  };
  const cards=[...host.querySelectorAll('[data-dynamic]')];
  function draw(key) {
    dynamicsKey=key;
    for(const button of cards) button.setAttribute('aria-pressed',button.dataset.dynamic===key);
    const [name,unit,digits]=formUnits[key];
    const fmt=v=>v.toFixed(digits);
    const chart=document.getElementById('profile-chart');
    const note=document.getElementById('band-note');
    const series=samples.slice(1).map((band,i)=>({name:bandNames[i],sample:band[key]})).reverse();
    const values=series.filter(b=>b.sample).map(b=>b.sample[1]);
    note.textContent='';
    if(!values.length) {
      chart.innerHTML=`<p class="profile-empty">${samples[0][key]?'Too few readings in each pace group.':'No '+name.toLowerCase()+' readings from this source.'}
        ${!archive ? '<button id="use-export">View original export →</button>':''}</p>`;
      const button=chart.querySelector('button');
      if(button) button.onclick=()=>{
        dynamicsSource='archive';showDynamics(pool);
        host.querySelector('[aria-pressed=true]').focus({preventScroll:true});
      };
      return;
    }
    const low=Math.min(...values), high=Math.max(...values);
    const y=v=>low===high?50:80-59*(v-low)/(high-low);
    const segments=series.map(({sample},i)=>{
      const prev=series[i-1]?.sample;
      return prev && sample ? `M${i*100-50} ${y(prev[1])} L${i*100+50} ${y(sample[1])}` : '';
    }).join(' ');
    const description=(b)=>b.sample ? b.name+'/km · '+b.sample[0]+(b.sample[0]===1?' run':' runs')+' · '+fmt(b.sample[1])+' '+unit : b.name+'/km · No reading';
    chart.innerHTML=`<div class="profile-label"><b>${name} by pace</b><span>min/km · Faster →</span></div>
      <div class="pace-profile" role="group" aria-label="${name} medians by average pace">
        <svg viewBox="0 0 600 100" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0 20H600 M0 50H600 M0 80H600" class="guides"/>
          <path d="${segments}" class="trend"/>
        </svg>
        ${series.map(({name,sample},i)=>`<button aria-label="${description(series[i])}" style="--pos:${sample?y(sample[1]):50}%">
          ${sample ? '<i></i><strong>'+fmt(sample[1])+'</strong>' : '<span>—</span>'}
          <small>${name.replace('–','–<wbr>')}</small></button>`).join('')}
      </div>`;
    const delta=Number(fmt(values.at(-1)))-Number(fmt(values[0]));
    const caption=values.length<2 ? 'One pace group with readings' :
      'Fastest vs slowest group · '+(delta?signed(delta,digits):'0')+' '+unit;
    note.textContent=caption;
    for(const [i,button] of [...chart.querySelectorAll('button')].entries()) {
      button.onfocus=button.onpointerenter=button.onclick=()=>{note.textContent=description(series[i])};
      button.onblur=button.onpointerleave=()=>{note.textContent=caption};
    }
  }
  for(const button of cards) button.onclick=()=>draw(button.dataset.dynamic);
  draw(dynamicsKey);
}
