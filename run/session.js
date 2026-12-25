'use strict';

// Only the demo is allowed to start the public feed. Private data lives in this document.
let atlasMode='welcome', sessionRange, loadingSession;
const privateSession=()=>atlasMode==='private';
const sessionDates=()=>sessionRange;

const privateRunLimit=10;
function privateRuns(feed, today) {
  // Both readers order runs by start time before removing the exact timestamps.
  const recent=importActivities(feed).filter(r=>r.date<=today).slice(0,privateRunLimit);
  const days=recent.map(r=>r.date).sort();
  return {recent,range:{start:days[0],end:days.at(-1)}};
}

// Original decorative contours, unrelated to any activity or GPS coordinates.
function drawTerrain(svg) {
  let art='';
  for(const side of [0,1]) {
    const point=(t,k)=>{
      const a=t*Math.PI/180, r=19+k*13;
      const wave=1+.12*Math.sin(3*a+side)+.06*Math.sin(5*a+k*.025)+.034*Math.cos(9*a);
      const x=70+r*wave*Math.cos(a)+.1*r*Math.sin(2*a);
      const y=580+r*1.38*wave*Math.sin(a)+r*.15*Math.cos(3*a);
      return [side?1440-x:x,side?900-y:y].map(v=>Math.round(v*10)/10);
    };
    for(let k=1;k<=34;k++) {
      const vertices=Array.from({length:60},(_,i)=>point(i*6,k));
      const mid=i=>vertices[i].map((v,j)=>(v+vertices[(i+1)%60][j])/2);
      const lines=vertices.map((p,i)=>'Q'+p+' '+mid(i)).join('');
      art+='<path class="'+(k%5?'':'major')+'" d="M'+mid(59)+lines+'Z"/>';
    }
    const trail=Array.from({length:120},(_,i)=>point(-84+i*.82,21));
    const [cx,cy]=trail.at(-1);
    art+='<path class="route-line" pathLength="1" d="M'+trail.join('L')+'"/><circle r="5" cx="'+cx+'" cy="'+cy+'"/>';
  }
  svg.innerHTML=art;
}

// An ephemeral local connector provides a one-use stream. Never put a Garmin key in the browser.
async function localFeed(ticket,progress,signal) {
  const response=await fetch('/personal',{method:'POST',mode:'same-origin',credentials:'omit',
    referrerPolicy:'same-origin',cache:'no-store',redirect:'error',signal,headers:{'X-Atlas-Session':ticket}});
  if(!response.ok||!response.body) throw Error('The local session expired. Start the plug-in again.');
  const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer='';
  try {
    while(true) {
      const {value,done}=await reader.read();
      if(done) break;
      buffer+=value;
      if(buffer.length>12*1024*1024) throw Error('The local response was too large.');
      const lines=buffer.split('\n');
      buffer=lines.pop();
      for(const line of lines) {
        const item=JSON.parse(line);
        if(item.error) throw Error(item.error);
        if(item.feed) return item;
        progress(item.done,item.total,item.status);
      }
    }
    throw Error('The connector stopped. Start it again and keep its window open.');
  } finally {
    await reader.cancel().catch(()=>{});
  }
}

function startAtlas() {
  const el=id=>document.getElementById(id);
  const gate=el('welcome'), choice=el('choices'), panel=el('personal'), files=el('activity-files');
  const status=el('sync-progress'), bar=status.querySelector('progress'), msg=status.querySelector('p');
  const error=el('entry-error'), back=el('entry-back'), pick=el('file-choice');
  const loopback=location.hostname==='127.0.0.1' && location.protocol==='http:';
  const local=loopback && /^#personal=[\w-]{43}$/.test(location.hash);
  drawTerrain(gate.querySelector('.terrain'));

  function openDashboard(mode) {
    atlasMode=mode;
    gate.hidden=true;
    document.body.classList.remove('at-entry');
    el('exit-session').textContent=privateSession()?'End session':'Exit demo';
    el('session-kind').textContent=privateSession()?'Private · '+runs.length+(runs.length===1?' run · ':' runs · ')+dateSpan(sessionRange.start,sessionRange.end):'';
    el('more-runs').hidden=!privateSession();
    render(true,true);
    if(!privateSession()) refreshFeed();
  }

  function clearSession() {
    atlasMode='welcome';
    loadingSession?.abort();
    loadingSession=null;
    sessionRange=undefined;
    if(main.dataset.view==='home') leaveHome();
    runs=[]; current=undefined; activeReport=undefined;
    lastUpdate=''; revision=0; awaitingFeed=true;
    syncStatus='Checking for Garmin runs…';
    main.replaceChildren();
    delete main.dataset.view;
    document.title='Run Atlas';
    el('session-kind').textContent='';
    files.value='';
    el('more-runs').hidden=true;
    document.body.classList.add('at-entry');
  }
  function endSession() {
    clearSession();
    history.replaceState(null,'',location.pathname);
    // A fresh document also releases chart handlers and any derived values.
    location.reload();
  }
  el('exit-session').onclick=endSession;
  window.addEventListener('pagehide',()=>{
    if(privateSession()||loadingSession) clearSession();
  });
  window.addEventListener('pageshow',e=>{
    if(e.persisted && atlasMode==='welcome') location.reload();
  });

  function enterPrivate() {
    el('session-period').textContent='Latest '+privateRunLimit+' runs'+(local?'':' from your files');
    choice.hidden=true;
    panel.hidden=false;
    pick.hidden=local;
    error.hidden=true;
    status.hidden=true;
    back.textContent='← Back';
    el('personal-title').focus({preventScroll:true});
  }
  async function load(read) {
    if(loadingSession || atlasMode!=='welcome') return;
    const task=new AbortController();
    loadingSession=task;
    enterPrivate();
    pick.hidden=true;
    bar.hidden=false;
    bar.removeAttribute('value');
    status.hidden=false;
    msg.textContent=local?'Connecting to Garmin…':'Reading your activities…';
    back.textContent='Cancel';
    const update=(done,total,message)=>{
      if(task.signal.aborted) return;
      if(message) {
        bar.hidden=message.startsWith('[SIGNIN-401]');
        msg.textContent=message;
        return;
      }
      if(!(total>0)) return;
      bar.max=total;
      bar.value=done;
      const label=local?(total===1?'run':'runs'):(total===1?'file':'files');
      msg.textContent=Math.round(done*100/total)+'% · '+done+' of '+total+' '+label+(local?' synced':' checked');
    };
    try {
      const now=new Date(), end=homeDay(Date.UTC(now.getFullYear(),now.getMonth(),now.getDate()));
      const result=await read({start:'1970-01-01',end},update,task.signal);
      if(task.signal.aborted) return;
      const feed=result.feed;
      if(feed.version!==5) throw Error('Unsupported data format.');
      const {recent:fresh,range}=privateRuns(feed,end);
      if(!fresh.length) throw Error(local?'No eligible runs found in Garmin Connect.':'Choose Garmin running activities dated today or earlier.');
      sessionRange=range;
      let note=fresh.length+(fresh.length===1?' run':' runs')+' · '+fresh.filter(r=>r.laps.length).length+' with splits';
      if(result.skipped) note+=' · '+result.skipped+' skipped';
      if(result.duplicates) note+=' · '+result.duplicates+(result.duplicates===1?' duplicate':' duplicates');
      if(result.outside) note+=' · '+result.outside+' outside valid dates';
      if(feed.activities.length>fresh.length) note+=' · '+(feed.activities.length-fresh.length)+' older runs omitted';
      bar.max=1;bar.value=1;
      msg.textContent=note;
      await new Promise(resolve=>setTimeout(resolve,200));
      if(task.signal.aborted) return;
      runs=fresh;
      current=runs[0];
      // A short import may have no runs in the demo's default pace band or distance.
      const bands=formBands(runs);
      const counts=bands.map(b=>b.count);
      if(!counts[rangeState.paceIndex]&&counts.some(Boolean))
        rangeState.paceIndex=counts.indexOf(Math.max(...counts));
      effortDistance=[5,3,1].find(km=>AtlasEfforts.rank(runs,km).length)||5;
      syncStatus='Private session · '+note;
      awaitingFeed=false;
      history.replaceState(null,'','#home');
      openDashboard('private');
    } catch(err) {
      if(task.signal.aborted) return;
      status.hidden=true;
      pick.hidden=local;
      error.textContent=err instanceof TypeError || err instanceof SyntaxError ?
        (local?'Unable to reach the connector. Start the plug-in again.':'Unable to read these files. Try an original Garmin FIT or ZIP export.') : err.message;
      error.hidden=false;
      back.textContent=local?'Close session':'← Back';
    } finally {
      if(loadingSession===task) loadingSession=null;
    }
  }
  function selectFiles(list) {
    if(!list.length||pick.hidden||panel.hidden) return;
    const chosen=Array.from(list);
    files.value='';
    load((range,progress,signal)=>readGarminFiles(chosen,range,progress,signal));
  }
  el('choose-files').onclick=()=>files.click();
  files.onchange=()=>selectFiles(files.files);
  gate.ondragover=e=>{
    e.preventDefault();
    if(!pick.hidden&&!panel.hidden) panel.classList.add('drag');
  };
  gate.ondragleave=()=>panel.classList.remove('drag');
  gate.ondrop=e=>{
    e.preventDefault();
    panel.classList.remove('drag');
    selectFiles(e.dataTransfer.files);
  };
  back.onclick=()=>{
    loadingSession?.abort();
    loadingSession=null;
    files.value='';
    if(local) {
      // A cancelled or rejected sign-in shuts down the local server.
      status.hidden=error.hidden=back.hidden=true;
      el('personal-title').textContent='Session closed';
      el('session-period').textContent='Open Run-Atlas-Personal.cmd to start again.';
      return;
    }
    panel.hidden=true;
    choice.hidden=false;
    el('login').focus();
  };
  gate.onkeydown=e=>{if(e.key==='Escape'&&!panel.hidden) back.click()};
  el('login').onclick=enterPrivate;
  el('demo').onclick=()=>{
    if(loopback) {
      location.assign('https://parity-w.github.io/YuchenWang.github.io/run/index.html#demo');
      return;
    }
    openDashboard('demo');
  };
  if(local) {
    const ticket=location.hash.slice('#personal='.length);
    history.replaceState(null,'',location.pathname);
    load((range,progress,signal)=>localFeed(ticket,progress,signal));
  } else if(location.hash.startsWith('#personal=')) {
    history.replaceState(null,'',location.pathname);
  } else if(location.hash==='#login') enterPrivate();
  else if(location.hash==='#demo'&&!loopback) {
    history.replaceState(null,'','#home');
    openDashboard('demo');
  }
}
