'use strict';

// The static site generates a searchable, vector PDF directly in the browser.
// It uses only PDF's standard fonts and the same filtered data as Analysis.
function performanceReport(report) {
  const {runs,performance,efforts,bands,paceIndex,comparison,trend}=report;
  const W=595, H=842, L=37, R=W-L, area=R-L;
  const forest='0.063 0.29 0.25', ink='0.09 0.2 0.17', muted='0.29 0.40 0.36';
  const line='0.81 0.86 0.82', lime='0.83 0.92 0.57', mist='0.925 0.96 0.92';
  const teal='0.10 0.48 0.37', white='1 1 1', light='0.82 0.91 0.86';
  const sheets=[];
  let stream;
  const n=value=>String(+value.toFixed(3));
  // Standard Helvetica character widths, ASCII 32 through 126, in 1/1000 em.
  const widths=[
    [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584],
    [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584]
  ];
  const clean=s=>String(s).normalize('NFKD').replace(/[\u2010-\u2015\u2212]/g,'-')
    .replace(/\u00b1/g,'+/-').replace(/\u2265/g,'>=').replace(/\u2264/g,'<=').replace(/[^\x20-\x7e]/g,'');
  const width=(s,size,bold)=>[...s].reduce((w,ch)=>w+widths[+bold][ch.charCodeAt(0)-32],0)*size/1000;
  function text(x,y,raw,size=10,color=ink,bold=false,align=0,max=area) {
    const s=clean(raw);
    const w=width(s,size,bold);
    if(w>max) size*=max/w;
    x-=align*Math.min(w,max);
    const value=s.replace(/[()\\]/g,'\\$&');
    stream.push('BT /'+(bold?'B':'R')+' '+n(size)+' Tf '+color+' rg '+n(x)+' '+n(H-y)+' Td ('+value+') Tj ET');
  }
  function box(x,y,w,h,fill) {
    stream.push(fill+' rg '+[x,H-y-h,w,h].map(n).join(' ')+' re f');
  }
  function rule(x,y,u,v,color=line,weight=.6) {
    stream.push(color+' RG '+n(weight)+' w '+n(x)+' '+n(H-y)+' m '+n(u)+' '+n(H-v)+' l S');
  }
  function dot(x,y,r,fill) {
    const k=r*.552285;
    y=H-y;
    const path=(...points)=>points.map(n).join(' ');
    stream.push(fill+' rg '+path(x+r,y)+' m '+path(x+r,y+k,x+k,y+r,x,y+r)+' c '+
      path(x-k,y+r,x-r,y+k,x-r,y)+' c '+path(x-r,y-k,x-k,y-r,x,y-r)+' c '+
      path(x+k,y-r,x+r,y-k,x+r,y)+' c f');
  }
  const dateFmt=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
  const day=iso=>iso?dateFmt.format(new Date(iso)):'-';
  const period=(from,to)=>from&&to?(from===to?day(from):day(from)+' - '+day(to)):'All dates';
  const selected=period(report.start,report.end);
  const prior=report.compareStart&&report.compareEnd?period(report.compareStart,report.compareEnd):null;
  const pad=k=>String(k).padStart(2,'0');
  function clock(seconds) {
    if(!Number.isFinite(seconds)||seconds<=0) return '-';
    const t=Math.round(seconds), m=Math.floor(t/60);
    return (m>=60?Math.floor(m/60)+':'+pad(m%60):m)+':'+pad(t%60);
  }
  const count=k=>k+(k===1?' run':' runs');
  const metrics=[['cad','Cadence','spm',1],['stride','Step length','m',2],['gct','Ground contact time','ms',1]];
  const valid=pair=>pair?.[0]>0&&Number.isFinite(pair[1]);
  const sample=(pair,digits)=>valid(pair)?pair[1].toFixed(digits)+' ('+pair[0]+')':'-';
  const focus=report.focus??bands[paceIndex], reference=report.reference??comparison?.[paceIndex];
  const focusName=clean(focus.name).replace(' +/- ',' min/km +/- ')+(paceIndex<0?'/km':' min/km');

  function page(title,index) {
    stream=[];
    sheets.push(stream);
    box(L,27,23,23,forest);
    stream.push('1 J');
    for(const [weight,color] of [[13,lime],[11,forest],[8,lime],[6,forest]]) {
      rule(L+9,41,L+14,36,color,weight);
    }
    stream.push('0 J');
    text(L+31,44,'Run Atlas',16,forest,true);
    text(R,42,'RUNNING PERFORMANCE     /     '+pad(index),9,muted,true,1);
    rule(L,62,R,62);
    text(L,97,title,25,forest,true);
    text(R,95,selected,10,muted,false,1,214);
    rule(L,798,R,798);
    text(L,816,'Garmin Connect    /    Run Atlas    /    Activity dates are local',8.5,muted);
    text(R,816,'Page '+index+' of 2',8.5,muted,true,1);
  }
  function section(y,title,aside='') {
    text(L,y,title,15,forest,true);
    if(aside) text(R,y,aside,9,muted,false,1,245);
  }
  function headings(y,labels) {
    for(const [x,label] of labels) text(x,y,label,8,muted,true,+(x!==L));
    rule(L,y+7,R,y+7);
  }

  // Volume includes the treadmill. Performance, pace groups and trends exclude it.
  page('Training overview',1);
  const total=(list,field)=>list.reduce((sum,r)=>sum+r.summary[field],0);
  const km=total(runs,'dist'), seconds=total(runs,'time');
  const indoor=runs.filter(r=>r.sport==='treadmill'), indoorKm=total(indoor,'dist');
  box(L,117,area,102,forest);
  const stats=[
    [L+15,'DISTANCE',km.toFixed(2)+' km'],[L+171,'RUNS',runs.length],
    [L+248,'TOTAL TIME',clock(seconds)],[L+382,'AVG PACE',km?clock(seconds/km)+' /km':'-']
  ];
  for(const [x,title,value] of stats) {
    text(x,138,title,8,light,true);
    text(x,163,value,19,white,true,0,130);
  }
  box(L+15,178,area-30,5,'0.36 0.63 0.55');
  if(km) box(L+15,178,(area-30)*indoorKm/km,5,lime);
  text(L+15,202,'Treadmill     '+count(indoor.length)+'  /  '+indoorKm.toFixed(2)+' km',9.3,lime,true);
  text(R-15,202,'Non-treadmill     '+count(performance.length)+'  /  '+total(performance,'dist').toFixed(2)+' km',9.3,white,true,1);
  section(250,'Running dynamics by pace','Treadmill runs excluded');
  const groupInfo=paceIndex<0?'Page 2 uses a custom pace.':'The selected group is shaded.';
  text(L,268,'Medians of run averages. Numbers in parentheses count available readings. '+groupInfo,9.4,muted);
  headings(292,[[L,'PACE / KM'],[240,'RUNS'],[342,'CADENCE (spm)'],[445,'STEP LENGTH (m)'],[R,'CONTACT (ms)']]);
  const peak=Math.max(1,...bands.map(b=>b.count));
  bands.forEach((b,i)=>{
    const y=317+i*24;
    if(i===paceIndex) {
      box(L-5,y-16,area+10,23,mist);
      box(L-5,y-16,3,23,teal);
    }
    text(L,y,b.name,10,forest,true,0,73);
    box(118,y-7,81,6,line);
    if(b.count) box(118,y-7,81*b.count/peak,6,i===paceIndex?forest:teal);
    text(240,y,b.count,10,ink,true,1);
    metrics.forEach(([key,,,digits],j)=>text([342,445,R][j],y,sample(b[key],digits),10,ink,false,1));
    rule(L,y+8,R,y+8);
  });
  section(478,'Best effort by distance','Fastest qualifying stretch in the selected period');
  headings(502,[[L,'DISTANCE'],[193,'DATE'],[267,'LAPS'],[358,'TIME'],[449,'PACE / KM'],[R,'ELIGIBLE RUNS']]);
  efforts.forEach(({km,rows},i)=>{
    const y=527+i*25, best=rows[0];
    text(L,y,km+' km',10,forest,true);
    text(193,y,best?day(best.run.date):'-',10,ink,false,1);
    text(267,y,best?(best.start===best.end?best.start:best.start+'-'+best.end):'-',10,muted,false,1);
    text(358,y,best?clock(best.time):'-',10,forest,true,1);
    text(449,y,best?clock(best.time/km):'-',10,ink,false,1);
    text(R,y,rows.length,10,muted,false,1);
    rule(L,y+8,R,y+8);
  });
  text(L,738,'How to read these results',10,forest,true);
  text(L,755,'Efforts use consecutive 1 km laps, one result per run. Runs with a lap distance discrepancy over 5% are excluded.',9.3,muted);
  text(L,770,'A faster stretch may fall between lap markers. A dash indicates no eligible effort or no available measurement.',9.3,muted);

  page('Matched pace analysis',2);
  const priorCount=reference?.count??0;
  box(L,117,area,66,forest);
  text(L+15,138,'SELECTED PACE GROUP',8,light,true);
  text(L+15,164,focusName,19,white,true,0,216);
  text(R-15,141,count(focus.count)+' in the selected period',11,lime,true,1);
  text(R-15,161,prior?count(priorCount)+' in the previous period':'All dates selected',10,white,false,1);
  // All time has no earlier baseline. Compare the endpoints of this same trend
  // when two or more periods contain runs at the chosen pace.
  const filled=trend.filter(bin=>bin.count>0);
  const endpoints=!prior&&filled.length>=2;
  const a=endpoints?filled[0]:reference, b=endpoints?filled.at(-1):focus;
  const context=prior?'Previous period    '+prior:endpoints?
    'First and last matching periods     '+period(a.start,a.end)+'   vs   '+period(b.start,b.end):
    'At least two periods with matching runs are needed to show a change.';
  section(216,'Change in median readings');
  text(L,235,context,9.6,muted);
  headings(260,[[L,'MEASURE'],[322,endpoints?'FIRST (n)':'PREVIOUS (n)'],[454,endpoints?'LAST (n)':'SELECTED (n)'],[R,'CHANGE']]);
  metrics.forEach(([key,label,unit,digits],i)=>{
    const y=287+i*30, now=b[key], before=a?.[key];
    text(L,y,label+' ('+unit+')',10,ink,true);
    text(322,y,prior||endpoints?sample(before,digits):'-',10,muted,false,1);
    text(454,y,sample(now,digits),10,ink,true,1);
    let delta='-';
    if((prior||endpoints)&&valid(before)&&valid(now)) {
      const difference=Number((now[1]-before[1]).toFixed(digits));
      delta=(difference>0?'+':'')+difference.toFixed(digits);
    }
    text(R,y,delta,10,forest,true,1);
    rule(L,y+11,R,y+11);
  });
  const missing=!focus.count?'No runs matched this pace group. Choose another group or a wider date range.':
    prior&&!priorCount?'The previous period had no runs at this pace. A change cannot be calculated.':
    'Change is the later median minus the earlier median, calculated before rounding. Counts may vary by metric.';
  text(L,377,missing,9.1,muted);

  section(413,'Form over time',focusName);
  text(L,431,'Labels mark period starts. Counts show runs at this pace. Points show medians and gaps indicate missing readings.',9.2,muted);
  const left=L+132, column=(R-left)/Math.max(1,trend.length);
  const center=i=>left+(i+.5)*column;
  text(L,455,'PERIOD',8,muted,true);
  text(L,470,'RUNS',8,muted,true);
  trend.forEach((bin,i)=>{
    text(center(i),455,bin.label,8.1,muted,true,.5,column-2);
    text(center(i),470,bin.count,8.7,forest,true,.5,column-2);
  });
  metrics.forEach(([key,label,unit,digits],j)=>{
    const y=480+71*j;
    rule(L,y,R,y);
    text(L,y+31,label,10,ink,true);
    text(L,y+46,unit,9,muted);
    const values=trend.map(b=>valid(b[key])?b[key][1]:null);
    const observed=values.filter(v=>v!==null);
    if(!observed.length) {
      text(left+4,y+39,'No readings for this pace group in the selected period.',9.5,muted);
      return;
    }
    const lo=Math.min(...observed), hi=Math.max(...observed);
    const py=v=>hi===lo?y+41:y+58-32*(v-lo)/(hi-lo);
    let prev=null;
    values.forEach((v,i)=>{
      if(v===null) {
        text(center(i),y+42,'-',9,muted,false,.5);
        prev=null;
        return;
      }
      if(prev!==null) rule(center(i-1),py(prev),center(i),py(v),teal,1.4);
      prev=v;
    });
    values.forEach((v,i)=>{
      if(v===null) return;
      dot(center(i),py(v),3.7,forest);
      dot(center(i),py(v),2.1,lime);
      const label=v.toFixed(digits), w=Math.min(width(label,8.4,true)+2,column);
      box(center(i)-w/2,py(v)-16,w,8,white);
      text(center(i),py(v)-9,label,8.4,forest,true,.5,column-1);
    });
  });
  rule(L,693,R,693);
  text(L,716,'Interpretation and limits',10.5,forest,true);
  text(L,734,'Each run counts once by average pace. A run on a boundary in the page 1 table enters the slower group.',9.4,muted);
  text(L,749,'Pace can still vary within each group. Terrain, workout type and small samples may affect the comparison.',9.4,muted);
  text(L,764,'Each chart uses its own range. Changes describe this sample and do not by themselves establish improved fitness.',9.4,muted);

  // The stream and object table use ASCII only, so lengths are byte offsets.
  const objects=[
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 2 /Kids [5 0 R 7 0 R] >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>'
  ];
  sheets.forEach(commands=>{
    const body=commands.join('\n')+'\n';
    objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 '+W+' '+H+'] /Resources << /Font << /R 3 0 R /B 4 0 R >> >> /Contents '+(objects.length+2)+' 0 R >>');
    objects.push('<< /Length '+body.length+' >>\nstream\n'+body+'endstream');
  });
  let pdf='%PDF-1.4\n', index='0000000000 65535 f \n';
  objects.forEach((object,i)=>{
    index+=String(pdf.length).padStart(10,'0')+' 00000 n \n';
    pdf+=(i+1)+' 0 obj\n'+object+'\nendobj\n';
  });
  const start=pdf.length, countObjects=objects.length+1;
  pdf+='xref\n0 '+countObjects+'\n'+index+'trailer\n<< /Size '+countObjects+' /Root 1 0 R >>\nstartxref\n'+start+'\n%%EOF\n';
  return new Blob([pdf],{type:'application/pdf'});
}
