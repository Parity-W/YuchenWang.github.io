'use strict';

// All dates are local calendar days from Garmin. UTC arithmetic avoids DST shifts.
const rangeState={mode:'all',start:'',end:'',paceIndex:2,target:300,metric:'cad',view:'time'};
const bandNames=['<4:00','4:00–4:30','4:30–5:00','5:00–5:30','5:30–6:00','6:00+'];
const formUnits={cad:['Cadence','spm',0],stride:['Step length','m',2],gct:['Ground contact','ms',0]};
const periodChoices=[['all','All time'],['month','This month'],['year','This year'],['custom','Custom']];
let activeReport;
const dateLabel=s=>activityDate.format(new Date(s));
const inPeriod=(list,start,end)=>list.filter(r=>r.date>=start&&r.date<=end);
const dateSpan=(a,b)=>a===b?dateLabel(a):dateLabel(a)+' – '+dateLabel(b);
function analysisDates(state,all,today) {
  const range=typeof privateSession==='function' && privateSession() ? sessionDates() : null;
  if(range) today=range.end;
  const [y,m,d]=today.split('-').map(Number);
  const iso=(y,m,d)=>homeDay(Date.UTC(y,m-1,d));
  const dates=all.map(r=>r.date).filter(validDay).sort();
  let start=dates[0]||today,end=dates.at(-1)||today,compareStart='',compareEnd='';
  if(state.mode==='year'||state.mode==='month') {
    const year=state.mode==='year';
    start=iso(y,year?1:m,1);
    end=today;
    const py=year?y-1:y,pm=year?m:m-1;
    compareStart=iso(py,year?1:pm,1);
    compareEnd=iso(py,pm,Math.min(d,new Date(Date.UTC(py,pm,0)).getUTCDate()));
  } else if(state.mode==='custom') {
    start=state.start;end=state.end;
    if(!validDay(start)||!validDay(end)||start>end||start<'1970-01-01') throw Error('Invalid period');
    compareEnd=homeDay(Date.parse(start)-oneDay);
    compareStart=homeDay(Date.parse(compareEnd)-(Date.parse(end)-Date.parse(start)));
  }
  if(range) {
    if(state.mode==='custom' && (start<range.start || end>range.end)) throw Error('Outside imported dates');
    if(state.mode==='all'||start<range.start) start=range.start;
    if(state.mode==='all'||end>range.end) end=range.end;
    // The ten-run limit can split the oldest day between two activities.
    if(compareStart<=range.start) compareStart=compareEnd='';
  }
  return {start,end,compareStart,compareEnd,label:dateSpan(start,end)};
}

function medianSample(values) {
  const v=values.filter(n=>Number.isFinite(n)&&n>0).sort((a,b)=>a-b);
  const n=v.length;
  return n ? [n,(v[Math.floor((n-1)/2)]+v[Math.floor(n/2)])/2] : null;
}
function formSample(list,name) {
  const sample={name,count:list.length};
  for(const key of Object.keys(formUnits)) sample[key]=medianSample(list.map(r=>r.summary[key]));
  return sample;
}
function formBands(list) {
  const buckets=bandNames.map(()=>[]);
  for(const r of list) if(performanceRun(r)) buckets[paceBand(r.summary.pace)-1].push(r);
  return buckets.map((rows,i)=>formSample(rows,bandNames[i]));
}
function matchesPace(r,state) {
  return state.paceIndex===-1 ? Math.abs(r.summary.pace-state.target)<=5 :
    paceBand(r.summary.pace)===state.paceIndex+1;
}
function trendGroups(rows,start,end) {
  const begin=Date.parse(start),last=Date.parse(end);
  const days=1+(last-begin)/oneDay;
  const bounds=[];
  if(days<=90) {
    const size=days<=10?1:days<=35?Math.ceil(days/6):Math.ceil(days/9);
    for(let i=0;i<days;i+=size) bounds.push(begin+i*oneDay);
  } else {
    const a=new Date(begin),b=new Date(last);
    const monthCount=1+(b.getUTCFullYear()-a.getUTCFullYear())*12+b.getUTCMonth()-a.getUTCMonth();
    const size=Math.ceil(monthCount/12);
    for(let i=0;i<monthCount;i+=size) bounds.push(Math.max(begin,Date.UTC(a.getUTCFullYear(),a.getUTCMonth()+i,1)));
  }
  return bounds.map((t,i)=>{
    const from=homeDay(t), to=homeDay((bounds[i+1]??(last+oneDay))-oneDay);
    const date=new Date(t), month=homeMonths[date.getUTCMonth()];
    const label=days<=90 ? date.getUTCDate()+' '+month : month+" '"+from.slice(2,4);
    return {...formSample(inPeriod(rows,from,to),label),label,start:from,end:to};
  });
}
function makeReport(all,state,today) {
  const period=analysisDates(state,all,today);
  const selected=inPeriod(all,period.start,period.end);
  const performance=selected.filter(performanceRun);
  const previous=period.compareStart ? inPeriod(all,period.compareStart,period.compareEnd).filter(performanceRun):[];
  const bands=formBands(performance),comparison=formBands(previous);
  const paceIndex=state.paceIndex;
  const name=paceIndex===-1?clock(state.target)+' +/- 5s':bandNames[paceIndex];
  const matched=performance.filter(r=>matchesPace(r,state));
  const focus=formSample(matched,name);
  const reference=formSample(previous.filter(r=>matchesPace(r,state)),name);
  const trend=trendGroups(matched,period.start,period.end);
  const efforts=[1,3,5,7,10,15,21,42].map(km=>({km,rows:AtlasEfforts.rank(performance,km)}));
  return {...period,runs:selected,performance,efforts,bands,comparison,previous:formSample(previous,'All paces'),paceIndex,focus,reference,trend};
}
function bestSplits(list) {
  return list.flatMap(({km,rows})=>rows.length?[{dist:km,time:rows[0].time}]:[]);
}

function periodPicker(report) {
  const {mode}=rangeState;
  const range=privateSession()?sessionDates():{start:'1970-01-01',end:homeToday()};
  const year=range.end.slice(0,4);
  const labels=privateSession()?{all:'Imported runs',month:homeMonths[+range.end.slice(5,7)-1]+' '+year,year}:{};
  return `<div class="period-top">
    <div class="period-pills" role="group" aria-label="Analysis period">
      ${periodChoices.map(([key,label])=>`<button data-period="${key}" aria-pressed="${mode===key}">${labels[key]||label}</button>`).join('')}
    </div>
    <span id="period-caption">${report.label}</span></div>
    <form id="date-filter" hidden>
      <label>From <input id="period-from" type="date" min="${range.start}" max="${range.end}" value="${report.start}" required></label>
      <label>To <input id="period-to" type="date" min="${range.start}" max="${range.end}" value="${report.end}" required></label>
      <button id="apply-period">Apply</button>
      <button id="cancel-period" type="button">Cancel</button>
    </form>`;
}
function bindPeriods() {
  const form=document.getElementById('date-filter');
  const start=form.querySelector('#period-from'),end=form.querySelector('#period-to');
  function apply(mode) {
    Object.assign(rangeState,{mode,start:start.value,end:end.value});
    logState.page=0;
    showAnalysis();
    main.querySelector('[data-period][aria-pressed=true]').focus({preventScroll:true});
  }
  for(const b of main.querySelectorAll('[data-period]')) b.onclick=()=>{
    if(b.dataset.period!=='custom') return apply(b.dataset.period);
    form.hidden=!form.hidden;
    if(!form.hidden) start.focus();
  };
  form.querySelector('#cancel-period').onclick=()=>{form.hidden=true};
  form.oninput=()=>end.setCustomValidity('');
  form.onsubmit=e=>{
    e.preventDefault();
    if(start.value>end.value) {
      end.setCustomValidity('Choose an end date on or after the start date.');
      end.reportValidity();
    } else apply('custom');
  };
}

function downloadCaption(report) {
  const count=report.runs.length;
  return count ? report.label+' · '+count+(count===1?' run':' runs')+' · '+report.focus.name.replace('+/-','±')+'/km' : 'No activities in this period';
}
function downloadPanel(report) {
  return `<section class="report-strip" aria-label="Download analysis">
    <div><h2>Download analysis</h2>
      <p id="download-note" role="status">${downloadCaption(report)}</p></div>
    <div class="download-buttons">
    ${[['excel','Best performances','XLSX','M4 3h16v18H4zM4 9h16M4 15h16M10 9v12'],
       ['pdf','Scientific report','PDF','M5 2h10l4 4v16H5zM14 2v6h5M8 17l3-4 2 2 3-5']].map(([key,title,type,path])=>
      `<button id="export-${key}" ${report.runs.length?'':'disabled'}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>
        <span>${title}</span><b>${type}</b></button>`).join('')}
    </div></section>`;
}
function bindDownloads() {
  for(const [id,ext,make] of [['excel','xlsx',performanceWorkbook],['pdf','pdf',performanceReport]]) {
    const button=document.getElementById('export-'+id);
    button.onclick=async()=>{
      if(button.disabled) return;
      const data=activeReport;
      const note=document.getElementById('download-note');
      const caption=downloadCaption(data);
      button.disabled=true;
      try {
        const blob=await make(data);
        saveFile('Run-Atlas-'+data.start+'_'+data.end+'.'+ext,blob);
        note.textContent=caption;
      } catch {
        note.textContent='Could not create the '+ext.toUpperCase()+'. Please try again.';
      } finally {button.disabled=false}
    };
  }
}
