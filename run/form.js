'use strict';

function showDynamics() {
  const host=document.getElementById('dynamics');
  const {paceIndex,view,target,metric:key}=rangeState;
  const report=activeReport;
  document.getElementById('download-note').textContent=downloadCaption(report);
  const {focus,reference,trend,bands,comparison}=report;
  const overTime=view==='time';
  const bandTitle=focus.name.replace('+/-','±');
  const earlier=report.compareStart;
  const values=overTime?focus:formSample(report.performance,'All paces');
  const prev=overTime?reference:report.previous;
  const change=(a,b,digits,unit)=>{
    const diff=+(a-b).toFixed(digits);
    return (diff?signed(diff,digits):'0')+' '+unit;
  };
  const caption=(metric)=>{
    const [,unit,digits]=formUnits[metric];
    const a=values[metric],b=prev?.[metric];
    if(!a) return 'No readings';
    const n=a[0]+(a[0]===1?' run':' runs');
    return n+(earlier && b?' · '+change(a[1],b[1],digits,unit):'');
  };
  host.innerHTML=`<div class="tools">
    <h2>Running dynamics</h2>
    <div class="form-mode" role="group" aria-label="Compare running form">
      <button data-view-form="time" aria-pressed="${overTime}">Over time</button>
      <button data-view-form="pace" aria-pressed="${!overTime}">By pace</button>
    </div>
  </div>
  <div class="match-controls" ${overTime?'':'hidden'}>
    <label for="pace-band">Pace /km</label>
    <select id="pace-band">${bands.map((b,i)=>option(i,b.name+' · '+b.count+(b.count===1?' run':' runs'),paceIndex)).join('')}${option(-1,'Target ±5 s',paceIndex)}</select>
    ${paceIndex===-1 ? `<form id="pace-target"><input id="target-pace" aria-label="Target minutes and seconds per kilometre" value="${clock(target)}" required maxlength="5" placeholder="5:00"><button>Set</button></form>`:
      '<button class="narrow-pace">Target pace</button>'}
  </div>
  <div class="form-cards" role="group" aria-label="Median per run">
    ${Object.entries(formUnits).map(([k,[name,unit,digits]])=>{
      const sample=values[k];
      return `<button data-dynamic="${k}" aria-pressed="${key===k}">
        <span>${name}</span>
        <strong>${sample ? sample[1].toFixed(digits)+' <small>'+unit+'</small>' : '—'}</strong>
        <span>${caption(k)}</span></button>`;
    }).join('')}
  </div>
  <div id="profile-chart"></div>
  <div class="form-footer"><output id="band-note"></output>
    <details><summary>Method</summary>
      <p>Each point is the median of the available run averages. Date labels mark the start of each period. Cadence counts both feet. Step length measures successive footfalls. Ground contact is the time each foot spends on the ground.</p>
      <p>Over time groups runs by average pace for the whole activity. Each lower pace boundary is inclusive. A target includes runs within five seconds per kilometre in either direction.</p>
      <p>Changes compare the selected median with the earlier median. A month or year compares with the preceding calendar period through the same day, capped at its last day. Custom ranges compare with the preceding equal number of days. Gaps mean no readings.</p>
      <p>Different terrain, distances and workouts can change these metrics. A change alone does not establish better running form. <a href="https://www8.garmin.com/manuals/webhelp/GUID-607F08F6-33FC-40BF-9727-84E54043D82D/EN-US/GUID-881D7B3A-94EF-4305-90F7-198760859291.html" target="_blank" rel="noopener noreferrer">Garmin definitions ↗</a></p>
    </details>
  </div>`;
  const refresh=(selector,update=false)=>{
    if(update) activeReport=makeReport(runs,rangeState,homeToday());
    showDynamics();
    host.querySelector(selector)?.focus({preventScroll:true});
  };
  for(const b of host.querySelectorAll('[data-view-form]')) b.onclick=()=>{
    rangeState.view=b.dataset.viewForm;
    refresh('[data-view-form][aria-pressed=true]');
  };
  for(const b of host.querySelectorAll('[data-dynamic]')) b.onclick=()=>{
    rangeState.metric=b.dataset.dynamic;refresh('[data-dynamic][aria-pressed=true]');
  };
  host.querySelector('#pace-band').onchange=e=>{
    rangeState.paceIndex=Number(e.target.value);
    refresh(rangeState.paceIndex===-1?'#target-pace':'#pace-band',true);
  };
  const narrow=host.querySelector('.narrow-pace');
  if(narrow) narrow.onclick=()=>{
    rangeState.paceIndex=-1;refresh('#target-pace',true);
    host.querySelector('#target-pace').select();
  };
  const input=host.querySelector('#target-pace');
  if(input) {
    input.oninput=()=>input.setCustomValidity('');
    input.form.onsubmit=e=>{
      e.preventDefault();
      const seconds=AtlasEfforts.parsePace(input.value);
      if(!seconds) {
        input.setCustomValidity('Enter a pace such as 5:00 per km.');input.reportValidity();return;
      }
      rangeState.target=seconds;refresh('#target-pace',true);
    };
  }
  const [name,unit,digits]=formUnits[key];
  const fmt=v=>v.toFixed(digits);
  const chart=document.getElementById('profile-chart'),note=document.getElementById('band-note');
  const series=overTime?trend:bands.slice().reverse();
  const points=series.map(b=>b[key]);
  const valid=points.filter(Boolean).map(p=>p[1]);
  const priorValue=prev?.[key];
  let message='';
  if(earlier) {
    message='vs '+dateSpan(earlier,report.compareEnd)+' · '+(priorValue?
      fmt(priorValue[1])+' '+unit+' ('+priorValue[0]+(priorValue[0]===1?' run)':' runs)'):'No readings');
  } else if(valid.length>1) {
    message=(overTime?'Last vs first period':'Fastest vs slowest group')+' · '+change(valid.at(-1),valid[0],digits,unit);
  }
  note.textContent=message;
  if(!valid.length) {
    chart.innerHTML=`<p class="profile-empty">${!report.performance.length?'No non-treadmill runs in this period.':!values.count?'No runs at this pace. Choose a different pace or a wider date range.':'No '+name.toLowerCase()+' measurements for these runs.'}</p>`;
    return;
  }
  const low=Math.min(...valid),high=Math.max(...valid);
  const y=v=>low===high?50:80-59*(v-low)/(high-low);
  const segments=points.map((p,i)=>{
    const previous=points[i-1];
    return previous && p ? `M${i*100-50} ${y(previous[1])} L${i*100+50} ${y(p[1])}` : '';
  }).join(' ');
  const describe=(b)=> (overTime?dateSpan(b.start,b.end):b.name+'/km')+' · '+
    (b[key]?b[key][0]+(b[key][0]===1?' run':' runs')+' · '+fmt(b[key][1])+' '+unit:'No readings');
  chart.innerHTML=`<div class="profile-label"><b>${overTime?name+' · '+bandTitle+'/km':name+' by pace'}</b><span>${overTime?'Median · '+unit:'min/km · Faster →'}</span></div>
    <div class="pace-profile ${overTime?'over-time':''} ${series.length>6?'many-bins':''}" role="group" aria-label="${name} medians">
      <svg viewBox="0 0 ${series.length*100} 100" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 20H1200 M0 50H1200 M0 80H1200" class="guides"/>
        <path d="${segments}" class="trend"/>
      </svg>
      ${series.map((b,i)=>`<button aria-label="${describe(b)}" style="--pos:${points[i]?y(points[i][1]):50}%">
        ${points[i]?'<i></i><strong>'+fmt(points[i][1])+'</strong>':'<span>—</span>'}
        <small>${overTime?b.label:b.name.replace('–','–<wbr>')}</small></button>`).join('')}
    </div>`;
  for(const [i,b] of [...chart.querySelectorAll('button')].entries()) {
    b.onfocus=b.onpointerenter=b.onclick=()=>{note.textContent=describe(series[i])};
    b.onblur=b.onpointerleave=()=>{note.textContent=message};
  }
}
