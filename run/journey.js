'use strict';

// A location here is a public city center. No watch coordinates or map services.
let journeyRegions;
// Remember the selected tab when a feed refresh or a return to Home rebuilds the map.
let selectedRegion;
function cityTour(list) {
  const places = new Map();
  for (const r of list) {
    const name = r.city;
    if (!name || !Object.hasOwn(cityCenters,name)) continue;
    if (!places.has(name)) places.set(name,{name,center:cityCenters[name],km:0,count:0});
    const place = places.get(name);
    place.km += r.summary.dist;
    place.count++;
  }
  return [...places.values()].sort((a,b)=>b.km-a.km);
}

function regionalTours(list, shapes) {
  const places = cityTour(list);
  return [['gba','Greater Bay Area'],['shanxi','Shanxi']].map(([id,title])=>{
    const cities=places.filter(p=>Object.hasOwn(shapes[id],p.name));
    return {id,title,land:shapes[id],cities,km:cities.reduce((n,p)=>n+p.km,0),
      count:cities.reduce((n,p)=>n+p.count,0)};
  });
}

function journeyCityLinks(host,cities) {
  const local=privateHome();
  host.innerHTML=cities.map((p,i)=>
    `<a href="#analysis?${local ? 'section=log' : 'city='+encodeURIComponent(p.name)}" data-place="${i}">
      <b>${p.name} ↗</b><span>${p.count} ${p.count===1?'run':'runs'}</span><strong>${p.km.toFixed(2)} km</strong></a>`
  ).join('')||'<span class="home-note">No runs with a verified city in this region.</span>';
  // Keep a guest's city out of URLs and browser history.
  if(local) for(const [i,a] of [...host.querySelectorAll('a')].entries()) {
    a.onclick=()=>Object.assign(logState,logDefaults,{sport:'',query:cities[i].name});
  }
}

function mountJourney(host,list) {
  let disposed=false, cancel=()=>{};
  async function setup() {
    host.innerHTML='<h2>Journey map</h2><p class="home-note">Loading the regions…</p>';
    try {
      journeyRegions ??= fetch('regions.json?v=1',{credentials:'omit'}).then(response=>{
        if(!response.ok) throw Error('Regions unavailable');
        return response.json();
      });
      const shapes=await journeyRegions;
      if(disposed || !host.isConnected) return;
      const regions=regionalTours(list,shapes);
      if(privateHome() && !regions.some(r=>r.count)) {
        const cities=cityTour(list);
        host.innerHTML=`<h2>Journey map</h2>
          <p class="home-note">${cities.length?'The map covers the Greater Bay Area and Shanxi. Your runs were recorded elsewhere.':'No verified cities in this import.'}</p>
          ${cities.length?'<div class="journey-landmark" role="group" aria-label="City training logs"></div>':''}`;
        if(cities.length) journeyCityLinks(host.querySelector('.journey-landmark'),cities);
        return;
      }
      selectedRegion??=privateHome() && !regions[0].count ? 1 : 0;
      cancel=drawJourney(host,regions);
    } catch {
      if(disposed) return;
      journeyRegions=undefined;
      host.innerHTML='<h2>Journey map</h2><p class="home-note">The map could not load.</p><button>Try again</button>';
      host.querySelector('button').onclick=setup;
    }
  }
  setup();
  return ()=>{disposed=true;cancel()};
}

const mapClamp = value=>Math.max(0,Math.min(1,value));
function mapEase(value) {
  const x=mapClamp(value);
  return x*x*(3-2*x);
}

// Keep the points exact. Look for room around each one for the name and its leader.
function cityLabels(points,width,height,labels) {
  const placed=[];
  for(const [i,[x,y]] of points.entries()) {
    const w=labels[i], h=23;
    let best, score=Infinity;
    for(const dy of [0,-29,29,-53,53,-78,78]) {
      for(const dx of [1,-1,0]) {
        if(!dx && !dy) continue;
        const left=Math.max(5,Math.min(width-w-5,x+dx*(w/2+17)-w/2));
        const top=Math.max(5,Math.min(height-h-5,y+dy-h/2));
        const right=left+w, bottom=top+h;
        const overlap=placed.some(b=>left<b.left+b.w+4 && right>b.left-4 &&
          top<b.top+b.h+4 && bottom>b.top-4);
        const covered=points.some(([a,b])=>a>left-9&&a<right+9&&b>top-9&&b<bottom+9);
        const corner=(top<40&&right>width-39)||(bottom>height-31&&left<70);
        const cost=10000*overlap+2000*covered+1000*corner+Math.abs(dy)+
          Math.abs(left+w/2-x)*.18;
        if(cost<score) {
          score=cost;
          best={left,top,w,h,endX:Math.min(right-6,Math.max(left+6,x)),
            endY:Math.min(bottom-5,Math.max(top+5,y))};
        }
      }
    }
    placed.push(best);
  }
  return placed;
}

function mapBuffer(width,height,dpr) {
  const canvas=document.createElement('canvas');
  canvas.width=Math.round(width*dpr);
  canvas.height=Math.round(height*dpr);
  const ctx=canvas.getContext('2d');
  ctx.scale(dpr,dpr);
  return ctx;
}

// Project each region independently so the long trip between them never
// compresses Hong Kong, Shenzhen and Dongguan into one point.
function regionalLayer(region,w,h,dpr) {
  const c=mapBuffer(w,h,dpr);
  let west=180,east=-180,north=-90,south=90;
  for(const rings of Object.values(region.land)) for(const ring of rings) {
    for(const [x,y] of ring) {
      west=Math.min(west,x);east=Math.max(east,x);
      north=Math.max(north,y);south=Math.min(south,y);
    }
  }
  const cx=(west+east)/2, cy=(north+south)/2;
  const cos=Math.cos(cy*Math.PI/180);
  const scale=Math.min((w-35)/((east-west)*cos),(h-32)/(north-south));
  const xy=([lon,lat])=>[w/2+(lon-cx)*scale*cos, h/2-(lat-cy)*scale];
  const paths=[],outline=new Path2D();
  for(const [name,rings] of Object.entries(region.land)) {
    const path=new Path2D();
    for(const ring of rings) {
      path.moveTo(...xy(ring[0]));
      for(let i=1;i<ring.length;i++) path.lineTo(...xy(ring[i]));
      path.closePath();
    }
    paths.push({name,path});
    outline.addPath(path);
  }
  c.lineJoin='round';
  // Soft edges and a raised paper silhouette stay cached between frames.
  for(const [line,color] of [[24,'#31766a08'],[13,'#31766a10'],[5,'#32756816']]) {
    c.strokeStyle=color;c.lineWidth=line;c.stroke(outline);
  }
  c.save();
  c.translate(0,3);
  c.shadowColor='#124b403d';c.shadowBlur=8*dpr;c.shadowOffsetY=3*dpr;
  c.fillStyle='#89b5a2';c.fill(outline);c.restore();
  const wash=c.createLinearGradient(0,0,w,h);
  wash.addColorStop(0,'#fafbe8');wash.addColorStop(1,'#d1e4cd');
  c.fillStyle=wash;c.fill(outline);
  for(const {name,path} of paths) {
    const index=region.cities.findIndex(city=>city.name===name);
    if(index>=0) {
      c.fillStyle=['#50a180','#88bd85','#b6d98d'][Math.min(index,2)];
      c.fill(path);
    }
    c.lineWidth=1.1;c.strokeStyle='#81ab94';c.stroke(path);
    c.lineWidth=.6;c.strokeStyle='#f5ffec';c.stroke(path);
  }
  const dots=region.cities.map(city=>xy(city.center));
  c.font='600 12px system-ui';
  const widths=region.cities.map(city=>Math.ceil(c.measureText(city.name).width)+17);
  return {image:c.canvas,scale,dots,labels:cityLabels(dots,w,h,widths)};
}

function mapBackground(w,h,dpr) {
  const c=mapBuffer(w,h,dpr);
  const fill=c.createLinearGradient(0,0,w*.6,h);
  fill.addColorStop(0,'#e7f3e9');fill.addColorStop(1,'#c4e1df');
  c.fillStyle=fill;c.fillRect(0,0,w,h);
  c.fillStyle='#31736330';
  for(let x=w/2%15;x<w;x+=15) for(let y=h/2%15;y<h;y+=15) {
    c.fillRect(x,y,1.2,1.2);
  }
  c.save();c.translate(w-20,24);
  c.textAlign='center';c.font='bold 10px system-ui';c.fillStyle='#215948';
  c.fillText('N',0,-5);
  c.beginPath();c.moveTo(0,-2);c.lineTo(5,13);c.lineTo(0,10);c.lineTo(-5,13);c.fill();
  c.restore();
  return c.canvas;
}

function mapDot(c,x,y,r,fill) {
  c.fillStyle=fill;c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fill();
}

function cityOverlay(c,region,layer,w,h,elapsed,highlight) {
  const {dots,labels,scale}=layer;
  const km=[1,2,5,10,20,50,100,200].filter(n=>n*scale/111<=Math.min(66,w*.2)).at(-1)||1;
  c.fillStyle='#335d50';c.textAlign='left';c.font='10px system-ui';
  c.fillText(km+' km',11,h-15);c.fillRect(11,h-11,km*scale/111,1.5);
  if(!dots.length) return;
  const at=elapsed/3200;
  const index=highlight>=0?highlight:Math.floor(at)%dots.length;
  const [x,y]=dots[index];
  const pulse=(elapsed%2050)/2050;
  mapDot(c,x,y,9+16*pulse,'rgba(19,87,66,'+(.35*(1-pulse))+')');
  if(dots.length>1) {
    // Sweep between the displayed city centers, never along activity paths.
    const [u,v]=dots[(index+1)%dots.length];
    const t=mapEase((at%1-.35)/.65);
    const bendX=(v-y)*.37,bendY=(x-u)*.37;
    const point=s=>[x+(u-x)*s+2*s*(1-s)*bendX,y+(v-y)*s+2*s*(1-s)*bendY];
    c.beginPath();c.moveTo(x,y);
    for(let i=1;i<=24;i++) c.lineTo(...point(i/24));
    c.strokeStyle='#164e4185';c.lineWidth=1.4;c.setLineDash([2,3]);c.stroke();c.setLineDash([]);
    if(t>0&&t<1) {
      c.beginPath();c.moveTo(x,y);
      for(let i=1;i<=24;i++) c.lineTo(...point(i*t/24));
      c.strokeStyle='#195b45';c.lineWidth=2;c.stroke();
      mapDot(c,...point(t),4.3,'#12473f');mapDot(c,...point(t),2.6,'#edffa0');
    }
  }
  c.font='600 12px system-ui';c.textAlign='center';
  for(const [i,[px,py]] of dots.entries()) {
    const {left,top,w:width,h:height,endX,endY}=labels[i];
    const active=i===index;
    c.beginPath();c.moveTo(px,py);c.lineTo(endX,endY);
    c.strokeStyle='#246455';c.lineWidth=1.3;c.stroke();
    mapDot(c,px,py,active?7:5.7,'#114b40');mapDot(c,px,py,active?4:3,active?'#e5fa95':'#fffefa');
    c.beginPath();c.roundRect(left,top,width,height,7);
    c.fillStyle=active?'#104a40':'#fffefa';c.fill();
    c.strokeStyle=active?'#104a40':'#9abfb1';c.lineWidth=1;c.stroke();
    c.fillStyle=active?'#efffc6':'#12473f';
    c.fillText(region.cities[i].name,left+width/2,top+15.7);
  }
}

// A short pullback puts the two regional views on a common stage.
// This is a conceptual flight between layers, independent of the run data.
function transport(c,w,h,layers,regions,from,to,t) {
  const pull=mapEase(t/.29), land=mapEase((t-.71)/.29);
  const mid=[[w*.74,h*.72],[w*.26,h*.28]];
  const show=(i,x,y,s,alpha)=>{
    c.globalAlpha=alpha;
    c.drawImage(layers[i].image,x-w*s/2,y-h*s/2,w*s,h*s);
  };
  const [sx,sy]=mid[from], [ex,ey]=mid[to];
  show(from,w/2+(sx-w/2)*pull,h/2+(sy-h/2)*pull,1-.59*pull,1-land);
  show(to,ex+(w/2-ex)*land,ey+(h/2-ey)*land,.41+.59*land,pull);
  const opacity=pull*(1-land);
  c.globalAlpha=opacity;
  c.font='bold 12px system-ui';c.fillStyle='#104a40';c.textAlign='center';
  c.fillText(regions[0].title,w*.74,h*.72+Math.min(h*.235,h*.28-10));
  c.fillText(regions[1].title,w*.26,h*.28+Math.min(h*.235,h*.28-10));
  const travel=mapEase((t-.18)/.64);
  const dx=ex-sx,dy=ey-sy;
  const side=from===0?1:-1;
  const point=u=>[sx+dx*u-dy*side*u*(1-u),sy+dy*u+dx*side*u*(1-u)];
  function line(u,trail) {
    c.beginPath();c.moveTo(sx,sy);
    for(let i=1;i<=40;i++) c.lineTo(...point(i*u/40));
    c.lineWidth=2;c.strokeStyle=trail?'#176450':'#447d70a3';
    c.setLineDash(trail?[]:[3,5]);c.stroke();
  }
  line(1,false);line(travel,true);
  for(const [x,y] of mid) {
    mapDot(c,x,y,5,'#144938');mapDot(c,x,y,2.8,'#ddf39b');
  }
  const [x,y]=point(travel),turn=side*(1-2*travel);
  c.save();c.translate(x,y);c.rotate(Math.atan2(dy+dx*turn,dx-dy*turn));
  c.scale(Math.min(1.5,w/320),Math.min(1.5,w/320));
  const plane=new Path2D('M15 0Q14 -2.5 10 -2.5H4L-3 -13H-6L-3 -2.5L-10 -2L-13 -6H-15L-14 0L-15 6H-13L-10 2L-3 2.5L-6 13H-3L4 2.5H10Q14 2.5 15 0Z');
  c.lineWidth=3;c.lineJoin='round';c.strokeStyle='#fcfff0';c.stroke(plane);
  c.fillStyle='#104a40';c.fill(plane);c.restore();
  c.globalAlpha=1;
}

function drawJourney(host,regions) {
  const icons={
    replay:'M4 11a8 8 0 1 1 2 6M4 5v6h6',
    pause:'M8 6v12M16 6v12',
    play:'M7 5v14l11-7z',
    expand:'M4 9V4h5m6 0h5v5m0 6v5h-5M9 20H4v-5',
    close:'M5 5l14 14M19 5L5 19'
  };
  const icon=key=>`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${icons[key]}"/></svg>`;
  const runCount=n=>n+(n===1?' run':' runs');
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  let active=selectedRegion, elapsed=0, flight=null, last, frame, width, height, dpr, layers, paper;
  let paused=reduced.matches, visible=true, hold=false, highlight=-1, disposed=false;
  host.innerHTML=`<div class="home-line">
    <h2>Journey map</h2>
    <div class="map-actions">
      <button class="replay-map" aria-label="Replay map animation" title="Replay">${icon('replay')}</button>
      <button class="pause-map"></button>
      <button class="expand-map" aria-label="Expand map" title="Expand map">${icon('expand')}</button>
    </div></div>
    <div class="region-choices" role="group" aria-label="Journey region">
      ${regions.map(r=>`<button data-region="${r.id}"><b>${r.title}</b>
        <span>${runCount(r.count)} · ${r.km.toFixed(1)} km</span></button>`).join('')}
    </div>
    <div class="journey-wrap"><canvas class="journey" role="img"></canvas></div>
    <div class="journey-landmark" role="group" aria-label="City training logs"></div>
    <div class="journey-foot"><span>City centers only · GPS private</span>
    <details><summary>Map info</summary>
      <p>Choose a tab to fly to that region. Select a city to open its runs.
      Distances include all runs with a verified city in that region. The plane and arcs illustrate connections between cities.
      No personal routes or travel records are shown.</p>
      <p>Regional boundaries adapted from <a href="https://data.humdata.org/dataset/cod-ab-chn">OCHA COD-AB</a>
      (<a href="https://creativecommons.org/licenses/by/3.0/igo/">CC BY-IGO 3.0</a>).
      Macau from <a href="https://www.naturalearthdata.com/">Natural Earth</a>.
      Hong Kong coastline © HKSAR Government,
      <a href="https://data.gov.hk/en-data/dataset/hk-censtatd-census_geo-2021-population-census-by-dcd">C&amp;SD</a>.</p>
    </details></div>`;
  const get=s=>host.querySelector(s);
  const canvas=get('canvas'),c=canvas.getContext('2d');
  const pause=get('.pause-map'),expand=get('.expand-map'),info=get('.journey-landmark');
  const buttons=[...host.querySelectorAll('[data-region]')];
  function controls() {
    pause.title=paused?'Play animation':'Pause animation';
    pause.setAttribute('aria-label',pause.title);
    pause.innerHTML=icon(paused?'play':'pause');
    for(const [i,b] of buttons.entries()) b.setAttribute('aria-pressed',i===selectedRegion);
  }
  function showCities() {
    const region=regions[active];
    canvas.setAttribute('aria-label',region.title+' · '+runCount(region.count)+
      (region.cities.length?' in '+region.cities.map(p=>p.name).join(', '):''));
    highlight=-1;
    journeyCityLinks(info,region.cities);
    for(const [i,a] of [...info.querySelectorAll('a')].entries()) {
      a.onpointerenter=a.onfocus=()=>{highlight=i;hold=true;paint()};
      a.onpointerleave=a.onblur=()=>{highlight=-1;hold=false;paint()};
    }
    controls();
  }
  function resize() {
    const w=canvas.clientWidth,h=canvas.clientHeight;
    if(!w||!h) return;
    width=w;height=h;dpr=Math.min(window.devicePixelRatio||1,2.5);
    canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);
    c.setTransform(dpr,0,0,dpr,0,0);c.lineCap='round';
    layers=regions.map(r=>regionalLayer(r,w,h,dpr));
    paper=mapBackground(w,h,dpr);
    paint();
  }
  function paint() {
    if(!layers) return;
    c.drawImage(paper,0,0,width,height);
    if(flight) {
      transport(c,width,height,layers,regions,active,flight.to,flight.time/flight.duration);
      return;
    }
    c.drawImage(layers[active].image,0,0,width,height);
    cityOverlay(c,regions[active],layers[active],width,height,elapsed,highlight);
  }
  function arrive(i) {
    flight=null;active=i;elapsed=0;hold=false;
    showCities();paint();
  }
  function selectRegion(i) {
    if(i===selectedRegion) return;
    selectedRegion=i;
    if(i===active||paused) {arrive(i);return}
    flight={to:i,time:0,duration:1700};
    controls();
  }
  function animate(now) {
    if(disposed||paused||!visible) return;
    const dt=last===undefined?0:Math.min(100,now-last);
    last=now;
    if(flight) {
      flight.time+=dt;
      if(flight.time>=flight.duration) arrive(flight.to);
      else paint();
    } else if(!hold) {
      elapsed+=dt;
      paint();
    }
    frame=requestAnimationFrame(animate);
  }
  function play() {
    cancelAnimationFrame(frame);last=undefined;
    if(!paused && visible && !disposed) frame=requestAnimationFrame(animate);
    controls();
  }
  for(const [i,b] of buttons.entries()) b.onclick=()=>selectRegion(i);
  pause.onclick=()=>{paused=!paused;play()};
  get('.replay-map').onclick=()=>{
    paused=false;
    if(flight) flight.time=0;
    else elapsed=0;
    play();
  };
  function hit(event) {
    if(flight||!layers) return -1;
    const {offsetX:x,offsetY:y}=event, {labels,dots}=layers[active];
    return labels.findIndex(({left,top,w,h},i)=>
      (x>=left-2&&x<=left+w+2&&y>=top-4&&y<=top+h+4) ||
      Math.hypot(x-dots[i][0],y-dots[i][1])<10);
  }
  canvas.onpointermove=e=>{
    if(e.pointerType==='touch') return;
    const i=hit(e);
    canvas.style.cursor=i>=0?'pointer':'';
    if(i!==highlight) {highlight=i;hold=i>=0;paint()}
  };
  canvas.onpointerleave=()=>{highlight=-1;hold=false;paint()};
  canvas.onclick=e=>{
    const i=hit(e);
    if(i>=0) info.querySelector(`[data-place="${i}"]`).click();
  };
  function motionChanged() {
    if(reduced.matches) {paused=true;arrive(selectedRegion);play()}
  }
  reduced.addEventListener('change',motionChanged);
  const modal=document.createElement('dialog'),anchor=document.createComment('map');
  modal.className='journey-dialog';modal.setAttribute('aria-label','Journey map');
  host.after(anchor);main.append(modal);
  function setExpanded(open) {
    expand.title=open?'Close map':'Expand map';
    expand.innerHTML=icon(open?'close':'expand');
    expand.setAttribute('aria-label',expand.title);
    expand.focus({preventScroll:true});
    // Moving the canvas between the page and the dialog can queue an old
    // offscreen record. Start observing it again in its new parent.
    visibility.disconnect();
    visibility.takeRecords();
    visibility.observe(canvas);
  }
  modal.onclose=()=>{
    if(anchor.isConnected) anchor.before(host);
    setExpanded(false);
  };
  expand.onclick=()=>{
    if(modal.open) {modal.close();return}
    modal.append(host);modal.showModal();setExpanded(true);
  };
  showCities();
  const size=new ResizeObserver(resize);
  size.observe(canvas);
  const visibility=new IntersectionObserver(entries=>{
    visible=entries.at(-1).isIntersecting;
    play();
  });
  visibility.observe(canvas);
  return ()=>{
    disposed=true;
    size.disconnect();visibility.disconnect();cancelAnimationFrame(frame);
    reduced.removeEventListener('change',motionChanged);
    modal.onclose=null;modal.remove();anchor.remove();
  };
}
