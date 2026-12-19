'use strict';

// The local snapshot uses a 10 m grid centred on Hong Kong's latitude.
// Lengths come from the source listings, never from the simplified display paths.
const kinds = {city:'Urban runs', jog:'Jogging trails', park:'Parks & tracks', trail:'Country trails'};
let routeData;
async function showRoutes() {
  main.innerHTML = '<p role="status">Loading Hong Kong routes…</p>';
  const loading = main.firstChild;
  try {
    routeData ??= await fetch('hong-kong.json').then(res => {
      if (!res.ok) throw new Error('Route data unavailable');
      return res.json();
    });
    if (loading.isConnected) explorer(routeData);
  } catch (error) {
    if (!loading.isConnected) return;
    main.innerHTML = '<p role="alert">The route map could not load.</p><button>Retry</button>';
    main.querySelector('button').onclick = showRoutes;
    console.error(error);
  }
}

function explorer({land, routes, asOf}) {
  const get = id => document.getElementById(id);
  const escape = s => s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
  const path = coords => 'M' + coords.join(' ');
  const length = r => r.m.map(n => n < 1000 ? n+' m' : n/1000+' km').join(' / ');
  const districts = [...new Set(routes.flatMap(r => r.districts))].sort();
  const external = (href, title) => `<a target="_blank" rel="noopener noreferrer" href="${escape(href)}">${title} ↗</a>`;
  const data = 'https://data.gov.hk/en-data/dataset/hk-';
  const news = 'https://www.hiking.gov.hk/news';
  const closure = data+'afcd-afcdlist-cpclosedtrailcsdi';
  const trails = data+'afcd-afcdlist-hikingtrailscp';
  const parkData = data+'lcsd-facility-facility-jtft';
  const options = Object.entries(kinds).map(([k,v]) => option(k,v)).join('');
  main.innerHTML = `
    <div class="tools heading"><h2>Hong Kong running routes</h2><output id="count"></output></div>
    <form class="filters" role="search">
      <input type="search" id="search" aria-label="Find a route" placeholder="Route or place">
      <select aria-label="District" id="district"><option value="">All districts</option>
        ${districts.map(d => option(escape(d),escape(d))).join('')}</select>
      <select aria-label="Route type" id="kind"><option value="">All types</option>${options}</select>
      <select aria-label="Distance" id="distance">
        <option value="">Any length</option><option value="0">Under 1 km</option>
        <option value="1">1 to &lt;5 km</option><option value="5">5 to &lt;10 km</option>
        <option value="10">10 km or more</option>
      </select>
    </form>
    <div class="explorer">
      <div class="visual">
        <div id="map">
          <svg id="plot" role="img" aria-label="Hong Kong route map. All matches are selectable in the results list.">
            <path class="coast" d="${land.map(c => path(c)+'Z').join('')}"></path>
            <g id="lines"></g><g id="places"></g><g id="labels"></g><g id="highlight"></g>
          </svg>
          <div class="zoom">
            <button id="in" aria-label="Zoom in">+</button>
            <button id="out" aria-label="Zoom out">−</button>
            <button id="fit" aria-label="Show all matches" title="Show all matches">↺</button>
          </div>
          <span class="scale"></span>
        </div>
        <div class="key">${Object.entries(kinds).map(([k,v]) =>
          `<span class="${k}"><i></i>${v}</span>`).join('')}</div>
        <div id="detail" aria-live="polite"></div>
      </div>
      <div id="matches" role="region" aria-label="Matching routes"></div>
    </div>
    <details class="sources">
      <summary>Sources &amp; coverage · ${asOf}</summary>
      <p>Lines show simplified official paths. Dashes flag access notes. Dots locate facilities or a point along an urban route.
      Urban distances are approximate. Some venues have multiple tracks.
      Country trails are hiking routes with official hiking grades. Conditions and access can change.
      Check ${external(news,'current notices')} and the route guide before heading out.</p>
      <p>Snapshot of public listings across all 18 districts. The three hiking paths listed in the ${external(closure,'closed trails dataset')} were excluded. Other restrictions may apply.
      This selection cannot cover every street combination. The map is for planning only.</p>
      <p>© HKSAR Government and respective data owners.
      ${external(parkData,'LCSD facilities')}, ${external(trails,'AFCD paths')},
      ${external(data+'censtatd-census_geo-2021-population-census-by-dcd','C&amp;SD coastline')},
      ${external(data+'had-json1-hong-kong-administrative-boundaries','HAD districts')}.
      Urban routes from Hong Kong Tourism Board and Great Runs, linked individually.
      Three location corrections © ${external('https://www.openstreetmap.org/copyright','OpenStreetMap contributors')}.</p>
    </details>`;

  const plot = get('plot'), list = get('matches'), details = get('detail');
  const labels = [
    [1650,3490,'LANTAU'], [3940,3570,'HONG KONG ISLAND'], [4130,2460,'KOWLOON'],
    [5650,1660,'SAI KUNG'], [3010,1010,'NEW TERRITORIES']
  ];
  const bounds = items => {
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    for (const r of items) for (const points of r.paths || [r.point]) {
      for (let i=0; i<points.length; i+=2) {
        x1 = Math.min(x1,points[i]); x2 = Math.max(x2,points[i]);
        y1 = Math.min(y1,points[i+1]); y2 = Math.max(y2,points[i+1]);
      }
    }
    return {x:(x1+x2)/2, y:(y1+y2)/2, width:x2-x1, height:y2-y1};
  };
  const all = bounds(routes);
  let matches, selected, box = all, zoom = 1, drag;
  function draw() {
    const {width:w, height:h} = plot.getBoundingClientRect();
    if (!w || !h) return;
    const unit = Math.max(box.width/(w*.89),box.height/(h*.88),3) / zoom;
    plot.setAttribute('viewBox',[box.x-w*unit/2,box.y-h*unit/2,w*unit,h*unit].join(' '));
    plot.style.setProperty('--point',unit*(w < 480 ? 3.6 : 4.5)+'px');
    get('labels').innerHTML = unit > 6 ? labels.map(([x,y,name]) =>
      `<text x="${x}" y="${y}" style="font-size:${unit*(w<480?9:11)}px;stroke-width:${unit*3}px">${name}</text>`).join('') : '';
    const km = [0.1,0.2,0.5,1,2,5,10,20].filter(k => k*100/unit < w*.23).at(-1) || 0.1;
    const scale = main.querySelector('.scale');
    scale.textContent = km < 1 ? km*1000+' m' : km+' km';
    scale.style.width = km*100/unit+'px';
    get('in').disabled = zoom >= 8;
    get('out').disabled = zoom <= 0.5;
    plot.classList.toggle('zoomed',zoom>1 || box.width < all.width);
  }

  function shape(r) {
    const attrs = `data-index="${r.id}" class="${r.kind}${r.notice ? ' advisory' : ''}"`;
    const title = `<title>${escape(r.name)} · ${length(r)}</title>`;
    return r.paths ? `<path ${attrs} d="${r.paths.map(path).join('')}">${title}</path>` :
      `<circle ${attrs} cx="${r.point[0]}" cy="${r.point[1]}">${title}</circle>`;
  }

  function focusRoute(r, fromMap) {
    if (selected) list.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed','false');
    selected = r;
    get('highlight').innerHTML = r ? shape(r) : '';
    plot.classList.toggle('chosen',!!r);
    zoom = 1;
    if (!r) {
      box = matches.length && matches.length < routes.length ? bounds(matches) : {...all};
      details.innerHTML = matches.length
        ? 'Select a line, dot or name to see the route. Dots show approximate locations.'
        : 'No matches. Try a shorter search or clear the filters.';
    } else {
      const button = list.querySelector('[data-index="'+r.id+'"]');
      button.setAttribute('aria-pressed','true');
      if (fromMap) list.scrollTop = button.offsetTop - list.clientHeight/2 + button.offsetHeight/2;
      box = bounds([r]);
      if (r.point) { box.width = r.kind === 'city' ? 1250 : 650; box.height = box.width * .7; }
      let url = r.url || trails;
      if (r.kind === 'park') {
        const lat = (22.57-r.point[1]/11100).toFixed(5);
        const lon = (113.8+r.point[0]/10300).toFixed(5);
        url = r.osm ? 'https://www.openstreetmap.org/way/'+r.osm :
          'https://www.openstreetmap.org/?mlat='+lat+'&mlon='+lon+'#map=17/'+lat+'/'+lon;
      }
      details.innerHTML = `<h3>${escape(r.name)} · ${length(r)}</h3>
        <p>${escape(r.districts.join(' / '))}${r.grade ? ' · '+escape(r.grade) : ''}</p>
        ${r.info ? '<p>'+escape(r.info)+'</p>' : ''}
        ${r.notice ? '<p class="notice">'+escape(r.notice)+' '+external(news,'AFCD notices')+'</p>' : ''}
        ${external(url,r.kind === 'park' ? 'Open location' : r.url ? 'Route guide' : 'AFCD route data')}`;
    }
    draw();
  }

  routes.forEach((r,i) => { r.id = i; });
  function filter() {
    const query = get('search').value.trim().toLowerCase().split(/\s+/);
    const district = get('district').value, kind = get('kind').value, distance = get('distance').value;
    const limits = {'0':1000,'1':5000,'5':10000,'10':Infinity};
    matches = routes.filter(r => {
      const words = [r.name,r.info,...r.districts].join(' ').toLowerCase();
      return query.every(q => words.includes(q))
        && (!district || r.districts.includes(district))
        && (!kind || kind === r.kind)
        && (!distance || r.m.some(m => m >= 1000*distance && m < limits[distance]));
    });
    const exact = matches.find(r => r.name.toLowerCase() === query.join(' '));
    if (exact) matches = [exact];
    const rank = Object.keys(kinds);
    matches.sort((a,b) => rank.indexOf(a.kind) - rank.indexOf(b.kind)
      || a.name.localeCompare(b.name,'en',{numeric:true}));
    get('count').textContent = matches.length + ' of ' + routes.length;
    get('lines').innerHTML = matches.filter(r => r.paths).reverse().map(shape).join('');
    get('places').innerHTML = matches.filter(r => r.point).reverse().map(shape).join('');
    list.innerHTML = matches.map(r =>
      `<button data-index="${r.id}" class="${r.kind}" aria-pressed="false">
      <span>${escape(r.name)}<small>${escape(r.districts[0])}${r.grade ? ' · '+escape(r.grade) : ''}</small></span>
      <b>${length(r)}${r.notice ? '<small class="notice">Access note</small>' : ''}</b></button>`).join('') || '<button id="clear">Clear filters</button>';
    list.scrollTop = 0;
    focusRoute(matches.length === 1 ? matches[0] : null,false);
  }

  const form = main.querySelector('form');
  form.onsubmit = e => e.preventDefault();
  form.oninput = filter;
  list.onclick = e => {
    const button = e.target.closest('button');
    if (!button) return;
    if (button.id === 'clear') { form.reset(); filter(); return; }
    focusRoute(routes[button.dataset.index],false);
    if (get('map').getBoundingClientRect().top < 0) {
      get('map').scrollIntoView({block:'start'});
    }
  };
  get('fit').onclick = () => focusRoute(null,false);
  get('in').onclick = () => { zoom *= 2; draw(); };
  get('out').onclick = () => { zoom /= 2; draw(); };
  plot.onpointerdown = e => {
    if (!plot.classList.contains('zoomed')) return;
    drag = {x:e.clientX,y:e.clientY,cx:box.x,cy:box.y,scale:plot.viewBox.baseVal.width/plot.clientWidth,moved:false};
  };
  plot.onpointermove = e => {
    if (!drag) return;
    const dx = e.clientX-drag.x, dy = e.clientY-drag.y;
    if (!drag.moved && Math.hypot(dx,dy) < 5) return;
    plot.setPointerCapture(e.pointerId);
    drag.moved = true;
    box.x = Math.max(350,Math.min(6750,drag.cx-dx*drag.scale));
    box.y = Math.max(150,Math.min(4500,drag.cy-dy*drag.scale));
    draw();
  };
  plot.onpointercancel = plot.onpointerup = () => { drag = null; };
  plot.onclick = e => {
    const el = e.target.closest('[data-index]');
    if (el) focusRoute(routes[el.dataset.index],true);
  };
  const resize = new ResizeObserver(() => {
    if (!plot.isConnected) resize.disconnect();
    else draw();
  });
  resize.observe(plot);
  filter();
}
