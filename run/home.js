'use strict';

const homeState = {year:'', metric:'distance', month:'', day:'', minimum:0, offset:0};
const homeMonths = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const oneDay = 86400000;
let stopJourney;
function leaveHome() {
  stopJourney?.();
  stopJourney = null;
}

function homeTotals(list) {
  return {km:sum(list.map(r => r.summary.dist)), time:sum(list.map(r => r.summary.time))};
}

function privateHome() {
  return typeof privateSession === 'function' && privateSession();
}

function homeToday() {
  // Convert to a calendar day before shifting days or grouping weeks.
  const parts = new Intl.DateTimeFormat('en-CA', {timeZone:privateHome() ? undefined : 'Asia/Hong_Kong', year:'numeric',
    month:'2-digit', day:'2-digit'}).formatToParts(new Date());
  const part = key => parts.find(item => item.type === key).value;
  return [part('year'),part('month'),part('day')].join('-');
}

function homeDay(n) { return new Date(n).toISOString().slice(0,10); }
function monday(n) { return n - ((new Date(n).getUTCDay()+6)%7)*oneDay; }

function homeIcon(key) {
  const paths = {
    year:'M3 19V11H7V19ZM10 19V7H14V19ZM17 19V3H21V19Z',
    month:'M4 5H20V20H4ZM8 3V7M16 3V7M4 10H20M8 14H10M14 14H16M8 17H10',
    week:'M3 13H8L11 5L14 19L17 11H21',
    streak:'M13 2Q13 7 17 10L18 7Q22 13 19 18Q16 23 9 21Q2 18 6 10L9 13Q8 7 13 2Z',
    time:'M12 3A9 9 0 1 0 12.01 3M12 7V12L16 14',
    path:'M5 8A2 2 0 1 0 5 4A2 2 0 1 0 5 8M19 20A2 2 0 1 0 19 16A2 2 0 1 0 19 20M8 6H16Q21 6 21 9Q21 12 16 12H7Q3 12 3 15Q3 18 7 18H16'
  };
  return `<svg class="home-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[key]}"/></svg>`;
}

function homePeriod(key,title,items,bins,caption) {
  const {km,time} = homeTotals(items);
  const highest = Math.max(...bins,1);
  return `<section class="home-card period">
    <h2>${homeIcon(key)}${title}</h2>
    <div class="period-total">${km.toFixed(1)} <span>km</span></div>
    <div class="period-bars" aria-hidden="true">${bins.map((v,i) =>
      `<i style="height:${Math.max(4,v*100/highest)}%" class="${v ? 'filled' : ''}"></i>`).join('')}</div>
    <div class="period-row"><span>${items.length} ${items.length === 1 ? 'run' : 'runs'}</span><span>${(time/3600).toFixed(1)} h</span></div>
    <div class="period-note">${caption}</div>
  </section>`;
}

function streakInfo(days, today) {
  let longest = 0, chain = 0, last = -Infinity;
  for (const day of [...days].sort()) {
    const n = Date.parse(day);
    if (n > today) continue;
    chain = last + oneDay === n ? chain+1 : 1;
    last = n;
    longest = Math.max(longest,chain);
  }
  return {longest, current:today - last <= oneDay ? chain : 0};
}

function homePeriods(dated, days, now) {
  const windowDates = privateHome() ? sessionDates() : null;
  if (windowDates) now = windowDates.end;
  const millis = Date.parse(now);
  if (!dated.length && !windowDates) {
    // Distance and sequence remain available even when no days may be disclosed.
    const recent = runs.filter(r => r.synced);
    const cards = (recent.length ? [['All runs',runs],['Last 30 runs',recent.slice(0,30)],['Last 7 runs',recent.slice(0,7)]] :
      [['All runs',runs],['5 km or more',runs.filter(r=>r.summary.dist>=5)],['10 km or more',runs.filter(r=>r.summary.dist>=10)]]);
    const pairs = comparable().map(r => compare(r,'pace').change);
    const faster = pairs.filter(v => v < 0).length;
    return cards.map(([title,list],i) => {
      const {time,km} = homeTotals(list);
      return homePeriod(['year','month','week'][i],title,list,list.slice(0,32).reverse().map(r=>r.summary.dist),
        km ? clock(time/km)+'/km average pace' : 'No runs in this range');
    }).join('')+`<section class="home-card period"><h2>${homeIcon('streak')}Faster finishes</h2>
      <div class="period-total">${faster} <span>of ${pairs.length} runs</span></div>
      <div class="finish-strip">${pairs.slice(0,18).reverse().map(v => `<i class="${v < 0 ? 'gain' : ''}"></i>`).join('')}</div>
      <div class="period-row">Equal opening and closing blocks</div>
      <a class="period-note" href="#analysis?section=comparison">Compare splits →</a></section>`;
  }
  const y = +now.slice(0,4), m = +now.slice(5,7)-1;
  const periods = [
    ['year',String(y),Date.UTC(y,0),Date.UTC(y-1,0),12,n=>new Date(n).getUTCMonth()],
    ['month',homeMonths[m]+' '+y,Date.UTC(y,m),Date.UTC(y,m-1),new Date(Date.UTC(y,m+1,0)).getUTCDate(),n=>new Date(n).getUTCDate()-1],
    ['week',windowDates?'Latest week':'This week',monday(millis),monday(millis)-7*oneDay,7,n=>(n-monday(millis))/oneDay]
  ];
  const cards = periods.map(([key,title,start,before,size,bin]) => {
    // One bar per imported run even when the last ten span several years.
    if (windowDates && key==='year') {
      return homePeriod(key,'Imported runs',dated,dated.map(r=>r.summary.dist).reverse(),dateSpan(windowDates.start,now));
    }
    const bars = Array(size).fill(0), items = [], earlier = [];
    for (const r of dated) {
      const n = Date.parse(dayOf(r));
      if (n >= start && n <= millis) { items.push(r); bars[bin(n)] += r.summary.dist; }
      if (n >= before && n < start) earlier.push(r);
    }
    if (windowDates) {
      return homePeriod(key,title,items,bars,dateSpan(homeDay(Math.max(start,Date.parse(windowDates.start))),now));
    }
    const last = earlier.length ? homeTotals(earlier).km.toFixed(1)+' km' : 'No dated runs';
    return homePeriod(key,title,items,bars,last+' last '+key);
  });
  const streak = streakInfo(days.keys(),millis);
  return cards.join('')+`<section class="home-card period"><h2>${homeIcon('streak')}${windowDates?'Streak at last run':'Run streak'}</h2>
    <div class="period-total">${streak.current} <span>${streak.current === 1 ? 'day' : 'days'}</span></div>
    <div class="week-strip">${[...'MTWTFSS'].map((c,i)=>{
      const day = homeDay(monday(millis)+i*oneDay);
      return `<div class="${days.has(day)?'ran ':''}${day === now?'today':''}"><span>${c}</span><b>${+day.slice(-2)}</b></div>`;
    }).join('')}</div>
    <div class="period-note">${windowDates?'Longest in import':'Longest'} · ${streak.longest} ${streak.longest === 1 ? 'day' : 'days'}</div></section>`;
}

function homeProfile() {
  const {km,time} = homeTotals(runs);
  const latest = runs.find(r=>r.synced);
  const places = new Set(runs.map(r=>r.city).filter(Boolean)).size;
  return `<section class="home-card profile">
    <div class="profile-head"><span class="profile-symbol">${homeIcon('path')}</span>
      <div><h1>Run Atlas</h1><div class="profile-distance">${km.toFixed(2)} <span>km</span></div></div></div>
    <dl><div><dt>Runs</dt><dd>${runs.length}</dd></div><div><dt>Avg pace</dt><dd>${km?clock(time/km):'—'}<span>/km</span></dd></div>
      <div><dt>Time</dt><dd>${(time/3600).toFixed(1)}<span> h</span></dd></div></dl>
    <div class="profile-latest"><span>${latest ? 'Latest activity' : 'Garmin Connect'}${places ? ' · '+places+(places===1?' city':' cities'):''}</span>
      <a href="#analysis${latest ? '/'+latest.id : ''}">${latest ? label(latest) : 'View analysis'} ↗</a></div>
  </section>`;
}

function homeLevel(km,time) {
  if (time && homeState.metric === 'time') {
    return time >= 4500 ? 5 : time >= 2700 ? 4 : time >= 1800 ? 3 : time >= 900 ? 2 : 1;
  }
  return km >= 15 ? 5 : km >= 10 ? 4 : km >= 5 ? 3 : km >= 3 ? 2 : km > 0 ? 1 : 0;
}
function homeLegend(timed) {
  const unit = timed ? 'min' : 'km';
  const scale = timed ? ['0','<15','15–30','30–45','45–75','75+'] : ['0','<3','3–5','5–10','10–15','15+'];
  return `<span class="heat-key">0 ${unit} ${scale.map((label,i)=>`<i class="level-${i}" title="${label} ${unit}"></i>`).join('')} ${scale.at(-1)} ${unit}</span>`;
}

const dayStamp = new Intl.DateTimeFormat('en-GB',{weekday:'short',day:'numeric',month:'short',timeZone:'UTC'});
function homeDaySummary(day,list) {
  if (!list?.length) return 'No recorded runs';
  const {km,time} = homeTotals(list);
  const indoor = list.filter(r=>r.sport==='treadmill').length;
  return `${dayStamp.format(new Date(day))} · ${list.length} ${list.length===1?'run':'runs'}${indoor?' ('+indoor+' treadmill)':''} · ${km.toFixed(2)} km · ${clock(time)} · ${clock(time/km)}/km`;
}

function homeHeatmap(dated,days,years,now) {
  const timed = homeState.metric === 'time';
  const coverage = privateHome() ? sessionDates() : null;
  const year = +homeState.year, week = 7*oneDay;
  const start = Date.UTC(year,0), end = Date.UTC(year+1,0);
  const first = monday(start), columns = Math.ceil((end-first)/week);
  let active = 0, latestDay = '', blocks = '';
  const visible = [];
  // Split on Mondays so narrow screens can wrap the year without duplicating days.
  for (let block=0;block<4;block++) {
    const from=first+block*13*week, cols=block===3 ? columns-39 : 13;
    let monthLabels='', cells='';
    for (let m=block*3;m<block*3+3;m++) {
      const column = m%3===0 ? 1 : 1+Math.floor((Date.UTC(year,m)-from)/week);
      monthLabels+=`<span style="grid-column:${column}">${homeMonths[m]}</span>`;
    }
    for (let n=from;n<Math.min(from+cols*week,end);n+=oneDay) {
      if (n<start) { cells+='<i></i>';continue; }
      const day=homeDay(n), list=days.get(day);
      const current=day===now ? 'aria-current="date"' : '';
      const stamp=`<span aria-hidden="true">${+day.slice(-2)}</span>`;
      if (!list) {
        const outside=coverage && (day<coverage.start || day>coverage.end);
        cells+=`<i class="${day>now||outside?'upcoming':'level-0'}" ${current} title="${day}${day>now?'':outside?' · Outside import':' · No recorded runs'}">${stamp}</i>`;
        continue;
      }
      active++;
      latestDay=day;
      visible.push(...list);
      const {km,time} = homeTotals(list), summary=homeDaySummary(day,list);
      cells+=`<button data-day="${day}" aria-controls="recent-runs" aria-pressed="${day===homeState.day}" ${current}
        class="level-${homeLevel(km,time)}" aria-label="${summary} · ${year}">${stamp}</button>`;
    }
    blocks+=`<div class="heat-block" style="--cols:${cols}">
      <div class="month-axis">${monthLabels}</div>
      <div class="week-band">
        <div class="day-axis" aria-hidden="true">${['Mon','','Wed','','Fri','','Sun'].map(name=>`<span>${name}</span>`).join('')}</div>
        <div class="day-grid">${cells}</div>
      </div>
    </div>`;
  }
  const {km,time} = homeTotals(visible);
  const undated = runs.length-dated.length;
  const selected = homeState.day && Date.parse(homeState.day)>=start && Date.parse(homeState.day)<end ? homeState.day : latestDay;
  return `<section class="home-card home-heat">
    <div class="home-line"><h2>Activity heatmap</h2>
      <div class="heat-controls">
        <div class="heat-switch" role="group" aria-label="Color by">
          <button data-heat="distance" aria-pressed="${!timed}">Distance</button><button data-heat="time" aria-pressed="${timed}">Time</button>
        </div>
        <select id="heat-year" aria-label="Heatmap year">${years.map(y=>option(y,y,homeState.year)).join('')}</select>
      </div>
    </div>
    <div class="heat-totals"><b>${active} active ${active===1?'day':'days'}</b><span>${visible.length} ${visible.length===1?'run':'runs'}</span>
      <span>${km.toFixed(1)} km</span><span>${(time/3600).toFixed(1)} h</span></div>
    <div class="heat-frame annual" style="--last:${columns-39}fr" role="group"
      aria-label="Daily ${timed?'running time':'distance'} in ${year}. Use arrow keys to explore active days.">${blocks}</div>
    <div class="heat-bottom">
      <span id="day-detail">${active ? homeDaySummary(selected,days.get(selected)) : 'No dated runs in '+year}</span>
      ${homeLegend(timed)}
    </div>
    ${active || undated ? `<p class="home-note">${active?'Select a highlighted day to see its runs.':''}${undated?` ${undated} undated ${undated===1?'run is':'runs are'} excluded.`:''}</p>` : ''}
  </section>`;
}

function homeCalendar(days) {
  if (!days.size) return '';
  const [year,month] = homeState.month.split('-').map(Number);
  const start=Date.UTC(year,month-1), end=Date.UTC(year,month);
  let cells = '<i></i>'.repeat((start-monday(start))/oneDay);
  for(let n=start;n<end;n+=oneDay) {
    const day = homeDay(n), items=days.get(day), index=+day.slice(-2);
    cells += items ? `<button data-day="${day}" aria-controls="recent-runs" aria-pressed="${day===homeState.day}" aria-label="${homeDaySummary(day,items)}">${index}</button>` : `<span>${index}</span>`;
  }
  return `<section class="home-card home-calendar"><div class="home-line"><h2>${homeMonths[month-1]} ${year}</h2>
    <div><button id="month-prev" aria-label="Previous month">‹</button><button id="month-next" aria-label="Next month">›</button></div></div>
    <div class="month-grid">${[...'MTWTFSS'].map(c=>`<b>${c}</b>`).join('')}${cells}</div></section>`;
}

function homeList() {
  const area = document.getElementById('recent-runs');
  const page = 8, {minimum,day} = homeState;
  for (const btn of main.querySelectorAll('[data-day]')) btn.setAttribute('aria-pressed',String(btn.dataset.day===day));
  const highlighted = main.querySelector('.day-grid [aria-pressed=true]') || [...main.querySelectorAll('.day-grid button')].at(-1);
  if (highlighted) {
    const preview = highlighted.dataset.day;
    document.getElementById('day-detail').textContent = homeDaySummary(preview,runs.filter(r=>dayOf(r)===preview));
  }
  const byDay = day ? runs.filter(r=>dayOf(r)===day) : runs;
  const items = byDay.filter(r=>r.summary.dist>=minimum);
  if (homeState.offset>=items.length) homeState.offset=0;
  const from = homeState.offset, visible=items.slice(from,from+page);
  area.innerHTML=`<div class="home-line"><h2>Run log</h2><a href="#analysis?type=all">All runs →</a></div>
    ${day?`<p class="home-note">${homeDaySummary(day,byDay)}</p>`:''}
    <div class="home-list-tools">
      <div class="distance-switch" role="group" aria-label="Minimum distance">
      ${[0,5,10,21].map(n=>`<button data-km="${n}" aria-pressed="${n===minimum}">${n?n+' km+':'All'}</button>`).join('')}</div>
      ${day?`<button id="clear-day" aria-label="Show all dates">${day} ×</button>`:`<small>${items.length} ${items.length===1?'run':'runs'}</small>`}
    </div>
    ${visible.length?`<table><thead><tr><th>Activity</th><th>km</th><th>Time</th><th>Pace /km</th><th class="wide">spm</th></tr></thead>
    <tbody>${visible.map(r=>`<tr><th scope="row"><a href="#analysis/${r.id}">${sportIcon(r)}<span class="home-run-label">${activityText(r,' ↗')}</span></a></th><td>${r.summary.dist.toFixed(2)}</td>
      <td>${clock(r.summary.time)}</td><td>${clock(pace(r.summary))}</td><td class="wide">${measureRun(r,'cad')}</td></tr>`).join('')}</tbody>
    </table>`:`<p class="home-note">${privateHome() && !runs.length ? 'No runs were imported.' : 'No runs match these filters.'}</p>`}
    ${items.length>page?`<div class="home-pager"><span>${from+1}–${from+visible.length} of ${items.length}</span>
      <button id="home-prev" ${from?'':'disabled'}>← Previous</button><button id="home-next" ${from+page>=items.length?'disabled':''}>Next →</button></div>`:''}`;
  for (const b of area.querySelectorAll('[data-km]')) b.onclick=()=>{
    homeState.minimum=+b.dataset.km;homeState.offset=0;homeList();
    area.querySelector('[aria-pressed=true]').focus({preventScroll:true});
  };
  const clear=area.querySelector('#clear-day');
  if(clear) clear.onclick=()=>{
    homeState.day='';homeState.offset=0;homeList();
    area.querySelector('[aria-pressed=true]').focus({preventScroll:true});
  };
  for (const [id,n] of [['home-prev',-1],['home-next',1]]) {
    const button=document.getElementById(id);
    if(button) button.onclick=()=>{homeState.offset+=page*n;homeList();area.scrollIntoView({block:'start'})};
  }
}

function showHome() {
  const days=new Map(), dated=[];
  for (const r of runs) {
    const day=dayOf(r);
    if(!day) continue;
    if(!days.has(day)) days.set(day,[]);
    days.get(day).push(r);dated.push(r);
  }
  const records=bestSplits(makeReport(runs,{...rangeState,mode:'all'},homeToday()).efforts);
  const ordered=[...days.keys()].sort().reverse();
  const now=homeToday(), defaultYear=(privateHome() && ordered.length ? ordered[0] : now).slice(0,4);
  const years=[...new Set([defaultYear,...ordered.map(day=>day.slice(0,4))])].sort().reverse();
  if(!years.includes(homeState.year)) homeState.year=defaultYear;
  if(!homeState.month) homeState.month=ordered[0]?.slice(0,7)||'';
  if(!days.has(homeState.day)) homeState.day='';
  main.innerHTML=`<div class="home-layout">
    <div class="home-left">
      <div class="home-stats">${homePeriods(dated,days,now)}</div>
      <div id="home-heat">${homeHeatmap(dated,days,years,now)}</div>
      <section class="home-card" id="recent-runs"></section>
    </div>
    <div class="home-right">
    ${homeProfile()}
    <div id="journey-card" class="home-card"></div>
    <div class="home-side"><section class="home-card home-best">
      <div class="home-line"><h2>${privateHome()?'Best efforts this period':'Personal bests'}</h2><a href="#analysis?section=records">Analysis →</a></div>
      <dl>${records.map(r=>`<div><dt>${r.dist} km</dt><dd>${clock(r.time)}</dd></div>`).join('')}</dl>
      <p class="home-note">${privateHome() && !records.length ? 'No qualifying 1 km laps in this period.' : 'Fastest consecutive 1 km laps.'}</p>
    </section><div id="home-month">${homeCalendar(days)}</div></div></div>
  </div><p class="home-note" role="status" id="sync-state">${syncStatus}</p>`;
  homeList();
  const heat=document.getElementById('home-heat'), cal=document.getElementById('home-month');
  function bindDates() {
    for (const btn of main.querySelectorAll('[data-day]')) btn.onclick=()=>{
      Object.assign(homeState,{day:btn.dataset.day,minimum:0,offset:0});
      homeList();
      const list=document.getElementById('recent-runs');
      list.scrollIntoView({block:'start'});list.querySelector('tbody a')?.focus({preventScroll:true});
    };
    const frame=heat.querySelector('.heat-frame');
    const detail=heat.querySelector('#day-detail');
    const buttons=[...heat.querySelectorAll('.day-grid button')];
    const current=()=>buttons.find(b=>b.dataset.day===homeState.day) || buttons.at(-1);
    function preview(btn) {
      if(!btn) return;
      detail.textContent=homeDaySummary(btn.dataset.day,days.get(btn.dataset.day));
    }
    if(buttons.length) {
      const active=current();
      frame.onmouseleave=()=>preview(frame.querySelector('button:focus') || current());
      frame.onfocusout=()=>preview(current());
      for (const [index,btn] of buttons.entries()) {
        btn.tabIndex=btn===active ? 0 : -1;
        btn.onmouseenter=()=>preview(btn);
        btn.onfocus=()=>{
          preview(btn);
          for(const button of buttons) button.tabIndex=button===btn ? 0 : -1;
        };
        btn.onkeydown=e=>{
          const jump={ArrowUp:-1,ArrowDown:1,ArrowLeft:-7,ArrowRight:7}[e.key];
          if(!jump && !['Home','End'].includes(e.key)) return;
          e.preventDefault();
          let target=e.key==='Home'?buttons[0]:buttons.at(-1);
          if(jump) {
            const day=homeDay(Date.parse(btn.dataset.day)+jump*oneDay);
            target=buttons.find(b=>b.dataset.day===day) || buttons[index+Math.sign(jump)];
          }
          target?.focus();
        };
      }
    }
    const select=document.getElementById('heat-year');
    if(select) select.onchange=()=>{
      homeState.year=select.value;
      homeState.day='';
      homeList();
      heat.innerHTML=homeHeatmap(dated,days,years,now);bindDates();
      document.getElementById('heat-year').focus({preventScroll:true});
    };
    for(const button of heat.querySelectorAll('[data-heat]')) button.onclick=()=>{
      homeState.metric=button.dataset.heat;
      heat.innerHTML=homeHeatmap(dated,days,years,now);bindDates();
      heat.querySelector('[data-heat][aria-pressed=true]').focus({preventScroll:true});
    };
    for(const [id,delta] of [['month-prev',-1],['month-next',1]]) {
      const button=document.getElementById(id);
      if(button) button.onclick=()=>{
        const [y,m]=homeState.month.split('-').map(Number);
        homeState.month=homeDay(Date.UTC(y,m-1+delta)).slice(0,7);
        cal.innerHTML=homeCalendar(days);bindDates();document.getElementById(id).focus({preventScroll:true});
      };
    }
  }
  bindDates();
  stopJourney=mountJourney(document.getElementById('journey-card'),runs);
}
