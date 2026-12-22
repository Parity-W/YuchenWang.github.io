'use strict';

// The map only draws fixed city centers on local coastline data.
let journeyCoast;
function cityTour(list) {
  const places = new Map();
  for (const r of [...list].reverse()) {
    if(!r.city) continue;
    const name = r.city;
    if(!places.has(name)) places.set(name,{name, center:cityCenters[name], km:0, count:0});
    const place = places.get(name);
    place.km += r.summary.dist;
    place.count++;
  }
  return [...places.values()];
}

function mountJourney(host, list) {
  const groups = cityTour(list);
  if(!groups.length) {
    host.innerHTML='<h2>Journey map</h2><p class="home-note">Cities appear here when Garmin supplies a location.</p>';
    return;
  }
  let disposed=false, cancel=()=>{};
  host.innerHTML='<h2>Journey map</h2><p class="home-note">Loading the map…</p>';
  async function setup() {
    const get = async file=>{
      const result=await fetch(file,{credentials:'omit'});
      if(!result.ok) throw Error('Map unavailable');
      return result.json();
    };
    journeyCoast ??= get('coast.json');
    const coast=await journeyCoast;
    if(disposed || !host.isConnected) return;
    cancel=drawJourney(host,coast,groups);
  }
  setup().catch(()=>{
    journeyCoast=undefined;
    if(disposed) return;
    host.innerHTML='<h2>Journey map</h2><p class="home-note">The map could not load.</p><button>Try again</button>';
    host.querySelector('button').onclick=()=>{host.innerHTML='<h2>Journey map</h2>';setup()};
  });
  return ()=>{disposed=true;cancel()};
}

// Projection and land geometry change only when switching places or resizing.
// The animation redraws only the lightweight overlay.
function landLayer(canvas,coast,points) {
  const w=canvas.clientWidth, h=canvas.clientHeight;
  const dpr=Math.min(devicePixelRatio||1,2.5);
  const layer=document.createElement('canvas');
  canvas.width=layer.width=Math.round(w*dpr);
  canvas.height=layer.height=Math.round(h*dpr);
  const c=layer.getContext('2d');
  c.scale(dpr,dpr);
  const xs=points.map(p=>p[0]), ys=points.map(p=>p[1]);
  const minX=Math.min(...xs),maxX=Math.max(...xs),minY=Math.min(...ys),maxY=Math.max(...ys);
  const cx=(minX+maxX)/2,cy=(minY+maxY)/2;
  const cos=Math.max(.2,Math.cos(cy*Math.PI/180));
  const scale=Math.min((w-76)/Math.max(.035,(maxX-minX)*cos),(h-105)/Math.max(.035,maxY-minY));
  const xy=([lon,lat])=>[w/2+(lon-cx)*scale*cos,h/2-(lat-cy)*scale];
  const halfW=w/(2*scale*cos),halfH=h/(2*scale);
  const detail=cx-halfW>104&&cx+halfW<126&&cy-halfH>15&&cy+halfH<32;
  c.fillStyle='#cae1df';c.fillRect(0,0,w,h);
  c.beginPath();
  for(const ring of (detail?coast.detail:coast.world)) {
    c.moveTo(...xy(ring[0]));
    for(let i=1;i<ring.length;i++) c.lineTo(...xy(ring[i]));
    c.closePath();
  }
  c.fillStyle='#eef2df';c.fill();
  c.strokeStyle='#adc5af';c.lineWidth=.7;c.stroke();
  c.strokeStyle='rgba(34,91,78,.07)';c.beginPath();
  for(let x=w/2%42;x<w;x+=42){c.moveTo(x,0);c.lineTo(x,h)}
  for(let y=h/2%42;y<h;y+=42){c.moveTo(0,y);c.lineTo(w,y)}
  c.stroke();
  const km=100*111/scale;
  const unit=[.01,.02,.05,.1,.2,.5,1,2,5,10,20,50,100,200,500,1000,2000,5000].filter(n=>n<=km*.75).at(-1)||.01;
  c.fillStyle='#365d52';c.font='11px system-ui';
  c.fillText(unit>=1?unit+' km':Math.round(unit*1000)+' m',12,h-16);
  c.fillRect(12,h-11,unit*scale/111,1.5);
  return {w,h,dpr,layer,xy};
}

function journeyLine(lines) {
  const edges=[];
  let total=0;
  for(const line of lines) {
    for(let i=1;i<line.length;i++) {
      const a=line[i-1],b=line[i],length=Math.hypot(b[0]-a[0],b[1]-a[1]);
      if(!length) continue;
      edges.push({a,b,start:total,length});
      total+=length;
    }
  }
  return {edges,total};
}

function traceJourney(c,path,to,color,width,from=0) {
  c.beginPath();
  let end;
  for(const {a,b,start,length} of path.edges) {
    if(start+length<from) continue;
    if(start>to) break;
    const lerp=t=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];
    c.moveTo(...lerp(Math.max(0,(from-start)/length)));
    end=lerp(Math.min(1,(to-start)/length));
    c.lineTo(...end);
  }
  c.lineWidth=width;c.strokeStyle=color;c.stroke();
  return end;
}

function journeyArc(a,b) {
  const dx=b[0]-a[0],dy=b[1]-a[1];
  const length=Math.hypot(dx,dy)||1;
  const bend=Math.min(42,length*.25);
  return Array.from({length:51},(_,i)=>{
    const t=i/50, offset=4*bend*t*(1-t)/length;
    return [a[0]+t*dx+dy*offset,a[1]+t*dy-dx*offset];
  });
}

// Keep the city points georeferenced. Fan out only their numbered badges.
function cityBadges(dots,width,height) {
  const badges=dots.slice();
  const remaining=new Set(dots.keys());
  for (const first of remaining) {
    const group=[first];
    remaining.delete(first);
    for (const i of group) {
      const [x,y]=dots[i];
      for(const j of remaining) {
        if(Math.hypot(x-dots[j][0],y-dots[j][1])<32) {
          group.push(j);
          remaining.delete(j);
        }
      }
    }
    if(group.length===1) continue;
    group.sort((a,b)=>dots[a][0]-dots[b][0]);
    const step=Math.min(34,(width-40)/(group.length-1)), span=step*(group.length-1);
    const center=group.reduce((total,i)=>total+dots[i][0],0)/group.length;
    const left=Math.max(20,Math.min(width-20-span,center-span/2));
    const ys=group.map(i=>dots[i][1]);
    const bottom=Math.max(...ys);
    const y=bottom+28<height-12 ? bottom+28 : Math.max(13,Math.min(...ys)-28);
    group.forEach((i,j)=>{ badges[i]=[left+step*j,y]; });
  }
  return badges;
}

function drawJourney(host,coast,groups) {
  const heading='Journey map';
  let selected=groups.length>1?-1:0;
  let frame,origin,passed=0,paused=matchMedia('(prefers-reduced-motion: reduce)').matches;
  let geometry,paths=[],dots=[],badges=[],tour,sequence=[],duration,focus=-1,active=true;
  host.innerHTML=`<div class="home-line">
    <h2>${heading}</h2>
    <div class="map-actions">
      <button class="replay-map" aria-label="Replay map animation" title="Replay">↻</button>
      <button class="pause-map"></button>
      <button class="expand-map" aria-label="Expand map" title="Expand map">⛶</button>
    </div></div>
    <div class="journey-wrap"><canvas class="journey" role="img" aria-label="${heading}"></canvas></div>
    <div class="journey-choices" role="group" aria-label="Map locations">
      ${groups.length>1?'<button data-place="-1">All</button>':''}
      ${groups.map((g,i)=>`<button data-place="${i}">${g.name}</button>`).join('')}
    </div>
    <div class="journey-landmark"></div>
    <div class="journey-foot"><span>City centers only · GPS private</span>
    <details><summary>Map info</summary>
      <p>Markers show city centers. Lines connect cities for illustration. Runs without a verified city still count toward training totals.
      Regional city boundaries and centers adapted from <a href="https://data.humdata.org/dataset/cod-ab-chn">OCHA COD-AB</a>
      (<a href="https://creativecommons.org/licenses/by/3.0/igo/">CC BY-IGO 3.0</a>).
      Land from <a href="https://www.naturalearthdata.com/">Natural Earth</a>. Hong Kong coastline © HKSAR Government,
      <a href="https://data.gov.hk/en-data/dataset/hk-censtatd-census_geo-2021-population-census-by-dcd">C&amp;SD</a>.</p>
    </details></div>`;
  const get=s=>host.querySelector(s);
  const canvas=get('canvas'), c=canvas.getContext('2d');
  const pause=get('.pause-map'), expand=get('.expand-map');
  const info=get('.journey-landmark');
  const buttons=[...host.querySelectorAll('[data-place]')];
  function state() {
    pause.textContent=paused?'▶':'Ⅱ';
    pause.title=paused?'Play animation':'Pause animation';
    pause.setAttribute('aria-label',pause.title);
    for(const b of buttons) b.setAttribute('aria-pressed',+b.dataset.place===selected);
  }
  function showInfo(group) {
    info.innerHTML=`<a href="#data?city=${encodeURIComponent(group.name)}">${group.name} ↗<small>${group.km.toFixed(2)} km · ${group.count} ${group.count===1?'run':'runs'}</small></a>`;
  }
  function layout() {
    if(!canvas.clientWidth||!canvas.clientHeight) return;
    tour=selected===-1;
    sequence=tour?groups:[groups[selected]];
    const coords=sequence.map(g=>g.center);
    const [lon,lat]=coords[0];
    const bounds=coords.length===1?[[lon-.13,lat-.09],[lon+.13,lat+.09]]:coords;
    geometry=landLayer(canvas,coast,bounds);
    const {xy}=geometry;
    dots=coords.map(xy);
    badges=cityBadges(dots,geometry.w,geometry.h);
    paths=dots.slice(1).map((b,i)=>journeyLine([journeyArc(dots[i],b)]));
    duration=Math.max(1,paths.length)*1950;
    focus=-1;
    if(!tour) showInfo(sequence[0]);
    state();
  }

  function paint(t) {
    if(!geometry) return;
    const {w,h,dpr,layer}=geometry;
    c.setTransform(1,0,0,1,0,0);
    c.drawImage(layer,0,0);
    c.scale(dpr,dpr);
    c.lineCap='round';
    const progress=Math.min(t/duration,1)*paths.length;
    const stop=Math.min(Math.floor(progress),dots.length-1);
    const dot=(x,y,r,fill)=>{
      c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fillStyle=fill;c.fill();
    };
    let head;
    for(const [i,path] of paths.entries()) {
      const length=path.total;
      const f=Math.max(0,Math.min(1,(progress-i)*1.16));
      traceJourney(c,path,length,'#236c552e',1.4);
      if(f===0) continue;
      const n=f*length;
      traceJourney(c,path,n,'#12604c',2);
      if(f<1) {
        traceJourney(c,path,n,'#62bf74',3,Math.max(0,n-32));
        head=traceJourney(c,path,n,'#efffb0',2,Math.max(0,n-13));
      }
    }
    if(dots.length) {
      const [x,y]=dots[stop], g=sequence[stop];
      if(tour && focus!==stop) {
        focus=stop;showInfo(g);
        for(const b of buttons) b.classList.toggle('visiting',groups[+b.dataset.place]===g);
      }
      const pulse=(t%1900)/1900;
      dot(x,y,16+pulse*27,'rgba(13,104,64,'+(.22*(1-pulse))+')');
      dot(x,y,16+Math.sin(t/230)*2,'#0d684030');
      badges.forEach(([px,py],i)=>{
        if (badges[i]!==dots[i]) {
          const [cx,cy]=dots[i];
          c.beginPath();c.moveTo(cx,cy);c.lineTo(px,py);
          c.lineWidth=i===stop?2:1;c.strokeStyle=i===stop?'#134b42':'#498471';c.stroke();
          dot(cx,cy,2.4,'#134b42');
        }
        dot(px,py,10.5,'#134b42');
        dot(px,py,9,i===stop?'#dcf29b':'#f7faf0');
        c.fillStyle='#133f38';c.font='bold 11px system-ui';c.textAlign='center';
        c.fillText(String(tour?i+1:selected+1),px,py+3.7);
      });
      const tag=g.name+'  '+g.km.toFixed(1)+' km';
      c.font='600 12px system-ui';
      const width=c.measureText(tag).width+20,left=Math.min(w-width-6,Math.max(6,x-width/2));
      const top=y<53?(badges[stop]!==dots[stop]?badges[stop][1]+15:y+18):y-44;
      c.beginPath();c.roundRect(left,top,width,25,12);c.fillStyle='#104a40';c.fill();
      c.fillStyle='#f1ffd3';c.fillText(tag,left+width/2,top+16.7);
    }
    if(head) {
      dot(...head,10,'#0f764839');dot(...head,5.4,'#164a38');dot(...head,3.3,'#f3ff9b');
    }
  }
  function animate(now) {
    if(!active || paused) return;
    origin ??= now-passed;
    passed=(now-origin)%(duration+1800);
    paint(passed);
    frame=requestAnimationFrame(animate);
  }
  function play() {
    cancelAnimationFrame(frame);
    origin=null;
    if(!paused&&active) frame=requestAnimationFrame(animate);
    state();
  }
  function start() {
    for(const b of buttons) b.classList.remove('visiting');
    layout();passed=paused?duration:0;paint(passed);play();
  }
  for(const b of buttons) b.onclick=()=>{selected=+b.dataset.place;start()};
  canvas.onclick=e=>{
    if(!tour) return;
    const i=badges.findIndex(([x,y])=>Math.hypot(e.offsetX-x,e.offsetY-y)<16);
    if(i>=0) {selected=i;start()}
  };
  pause.onclick=()=>{paused=!paused;play()};
  get('.replay-map').onclick=()=>{paused=false;start()};
  const modal=document.createElement('dialog'), anchor=document.createComment('map');
  modal.className='journey-dialog';host.after(anchor);main.append(modal);
  function restore() {
    if(anchor.isConnected) anchor.before(host);
    expand.setAttribute('aria-label','Expand map');expand.title='Expand map';
    expand.focus({preventScroll:true});
  }
  modal.onclose=restore;
  expand.onclick=()=>{
    if(modal.open) {modal.close();return}
    modal.append(host);modal.showModal();
    expand.title='Close map';expand.setAttribute('aria-label','Close map');
    expand.focus({preventScroll:true});
  };
  start();
  const size=new ResizeObserver(()=>{layout();paint(passed)});
  size.observe(canvas);
  const visibility=new IntersectionObserver(entries=>{
    active=entries[0].isIntersecting;
    play();
  });
  visibility.observe(canvas);
  return ()=>{
    size.disconnect();visibility.disconnect();cancelAnimationFrame(frame);
    modal.onclose=null;modal.remove();
  };
}
