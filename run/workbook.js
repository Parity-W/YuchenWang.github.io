'use strict';

// Browser-only .xlsx export. All cell data comes from the selected report.
// Excel stores dates as serial days and durations as fractions of a day.
function performanceWorkbook(report) {
  const {runs, efforts} = report;
  const custom=report.paceIndex===-1 && report.focus;
  const bands=custom?[...report.bands,report.focus]:report.bands;
  const comparison=custom && report.reference && report.comparison?
    [...report.comparison,report.reference]:report.comparison;
  const paceIndex=custom?bands.length-1:report.paceIndex;
  const day = 86400;
  const period = (start,end) => start && end ? start+' to '+end : 'All dates';
  const range = period(report.start,report.end);
  const excelDate = value => Date.parse(value+'T00:00:00Z') / (day*1000) + 25569;
  const total = (list,key) => list.reduce((s,r)=>s+r.summary[key],0);
  const xml = s => String(s).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g,'')
    .replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
  const heading = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const bookNS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const packageNS = 'http://schemas.openxmlformats.org/package/2006';
  const relNS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const names = {run:'Run',treadmill:'Treadmill',trail:'Trail run',track:'Track run',
    indoor:'Indoor run',virtual:'Virtual run'};
  const serial = new Map(runs.map((r,i)=>[r.id,i+1]));
  const cell = (v,fmt='text',formula) => ({v,fmt,formula});
  const link = (v,to) => ({v,to,fmt:'link'});
  const code = i => String.fromCharCode(65+i); // All layouts end before Z.
  const formats = {number:'#,##0',km:'#,##0.00',date:'dd mmm yyyy',duration:'[h]:mm:ss',
    pace:'[m]:ss',lap:'[m]:ss.0',metres:'0.000',reading:'0.0',split:'0.00000'};
  const styleMap = new Map(), styles = [];
  function style(fmt,fill) {
    const key=fmt+'-'+fill;
    if(!styleMap.has(key)) {
      const font=({title:1,header:2,section:3,link:4,note:5,mark:6})[fmt]||0;
      const num=Object.hasOwn(formats,fmt) ? 164+Object.keys(formats).indexOf(fmt) : 0;
      const align=fmt==='header'||fmt==='date'?'center':num?'right':'left';
      const border=fmt==='title'?1:fmt==='header'?2:0;
      styleMap.set(key,styles.length);
      styles.push(`<xf xfId="0" fontId="${font}" fillId="${fill}" borderId="${border}" numFmtId="${num}"
        applyFont="1" applyFill="1" applyBorder="1" applyNumberFormat="1" applyAlignment="1">
        <alignment horizontal="${align}" vertical="center" wrapText="${fmt==='header'?1:0}"/></xf>`);
    }
    return styleMap.get(key);
  }
  style('text',0);

  const sheets=[];
  function sheet(name,title,widths,subtitle=range,freeze=0) {
    const rows=[],links=[];
    const item={name,widths,rows,links,freeze};
    sheets.push(item);
    function row(cells,fill=0,height=20) {
      const n=rows.length+1;
      const contents=cells.map((entry,i)=>{
        if(entry==null) {
          if(!fill||!i) return '';
          entry=cell(null);
        }
        const {v,fmt,formula,to}=typeof entry==='object'?entry:cell(entry);
        const ref=code(i)+n;
        const attrs=`r="${ref}" s="${style(fmt,i===0?0:fill)}"`;
        if(to) links.push(`<hyperlink ref="${ref}" location="'${xml(to)}'!B2" display="${xml(v)}"/>`);
        if(v==null||typeof v==='number'&&!Number.isFinite(v)) return `<c ${attrs}/>`;
        if(typeof v==='number') return `<c ${attrs}>${formula?'<f>'+xml(formula)+'</f>':''}<v>${v}</v></c>`;
        // Untrusted text is always an inline string, never an executable formula.
        return `<c ${attrs} t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
      }).join('');
      rows.push(`<row r="${n}" ht="${height}" customHeight="1">${contents}</row>`);
      return n;
    }
    item.line=(cells,fill,height)=>row([null,...cells],fill,height);
    item.header=labels=>item.line(labels.map(x=>cell(x,'header')),2,34);
    item.section=text=>row([cell('x','mark'),...widths.map((_,i)=>cell(i?null:text,'section'))],3,23);
    item.note=text=>item.line([cell(text,'note')],0,22);
    item.blank=()=>row([],0,8);
    item.blank();
    item.line(widths.map((_,i)=>cell(i?null:title,'title')),0,29);
    item.line([name,...(name==='Personal Recording'?[]:[link('Back to records','Personal Recording')])]);
    item.blank();
    item.note(subtitle);
    return item;
  }

  const summary=sheet('Personal Recording','Run Atlas     Best performances',[23,19,18,19,22,15,16]);
  summary.header(['Category','Best time','Pace\nmin/km','Date','City','Laps','Eligible runs']);
  const winners=[];
  for(const {km,rows} of efforts) {
    const best=rows[0];
    if(!best) {
      summary.line([km+' km','No effort',null,null,null,null,cell(0,'number')]);
      continue;
    }
    const {run,start,end,time}=best;
    const tab=km+'k_1';
    const finish=8+run.laps.length;
    summary.line([link(km+' km',tab),cell(time/day,'duration',`'${tab}'!C${finish}`),
      cell(time/km/day,'pace',`'${tab}'!F${finish}`),cell(excelDate(run.date),'date'),
      run.city||'',start===end?String(start):start+'–'+end,cell(rows.length,'number')],winners.length%2?4:0);
    winners.push({km,tab,...best});
  }
  summary.note('Select a distance for its splits. Only consecutive 1 km laps qualify. Treadmill runs are excluded.');
  summary.blank();
  summary.section('Training totals');
  summary.header(['Activity','Runs','Distance\nkm','Time','Pace\nmin/km']);
  const logRange=col=>`'Run log'!${col}7:${col}${Math.max(7,runs.length+6)}`;
  for(const [type,filter] of [['All runs',''],['Non-treadmill','<>Treadmill'],['Treadmill','Treadmill']]) {
    const selected=runs.filter(r=>!filter || (filter==='Treadmill')===(r.sport==='treadmill'));
    const n=summary.rows.length+1, km=total(selected,'dist'), t=total(selected,'time')/day;
    const criteria=logRange('D')+',"'+filter+'"';
    const aggregate=col=>filter?`SUMIF(${criteria},${logRange(col)})`:`SUM(${logRange(col)})`;
    summary.line([type,cell(selected.length,'number',filter?`COUNTIF(${criteria})`:`COUNT(${logRange('B')})`),
      cell(km,'km',aggregate('F')),cell(t,'duration',aggregate('G')),
      km?cell(t/km,'pace',`IF(D${n}>0,E${n}/D${n},"n.a.")`):'n.a.'],filter?0:5);
  }
  summary.blank();
  summary.line([link('Running form','Running form'),link('Rankings','Rankings'),link('Run log','Run log')]);
  summary.note('Efforts start and end at recorded lap boundaries. Garmin may report a faster time between markers.');

  const form=sheet('Running form','Run Atlas     Form at matched paces',[23,18,18,16,17,13,16,13]);
  const metrics=[['cad','Cadence\nspm','reading'],['stride','Step length\nm','metres'],['gct','Contact time\nms','reading']];
  const prior=Boolean(report.compareStart && report.compareEnd && comparison?.length);
  function bandTable(title,groups) {
    form.section(title);
    form.header(['Pace\nmin/km','Runs',...metrics.flatMap(([,title])=>[title,'Readings'])]);
    const first=form.rows.length+1;
    groups.forEach((b,i)=>form.line([b.name,cell(b.count,'number'),...metrics.flatMap(([key,,fmt])=>
      [cell(b[key]?.[1],fmt),cell(b[key]?.[0],'number')])],i===paceIndex?5:i%2?4:0));
    form.blank();
    return first;
  }
  const first=bandTable('Selected period',bands);
  if(prior) {
    const other=bandTable('Comparison period     '+period(report.compareStart,report.compareEnd),comparison);
    form.section('Change in medians at each pace');
    form.header(['Pace\nmin/km',...metrics.map(([,title])=>title)]);
    bands.forEach((b,i)=>form.line([b.name,...metrics.map(([key,,fmt],j)=>{
      const col=code(4+j*2);
      const a=b[key]?.[1], prev=comparison[i]?.[key]?.[1];
      if(a==null||prev==null) return null;
      const now=col+(first+i), then=col+(other+i);
      return cell(a-prev,fmt,`IF(COUNT(${now},${then})=2,${now}-${then},"")`);
    })],i===paceIndex?5:i%2?4:0));
    form.note('Change equals the selected median minus the comparison median. Each recorded run carries equal weight.');
  }
  form.note(custom?'The highlighted pace overlaps the fixed groups. Blank cells mean no data.':
    'Pace groups use whole-run averages. The highlighted group is the selected pace. Blank cells mean no data.');

  for(const {km,tab,run,start,end,time} of winners) {
    const laps=sheet(tab,`Run Atlas     Fastest ${km} km`,[19,20,21,17,18,19,19],
      `${run.date}${run.city?'     '+run.city:''}     Run ${serial.get(run.id)}     The highlighted laps form the best effort.`,6);
    laps.header(['Lap','Time','Cumulative\ntime','Distance\nkm','Pace\nmin/km','Cadence\nspm','Effort time']);
    let elapsed=0, segment=0;
    run.laps.forEach((l,i)=>{
      const n=i+7, selected=i+1>=start && i+1<=end;
      elapsed+=l.time;
      if(selected) segment+=l.time;
      laps.line([cell(i+1,'number'),cell(l.time/day,'lap'),cell(elapsed/day,'duration',`SUM(C$7:C${n})`),
        cell(l.dist,'split'),cell(l.time/day/l.dist,'pace',`IF(E${n}>0,C${n}/E${n},"n.a.")`),
        cell(l.cad,'reading'),selected?cell(segment/day,'lap',`SUM(C$${start+6}:C${n})`):null],
        selected?5:i%2?4:0);
    });
    laps.blank();
    const n=laps.rows.length+1;
    laps.line(['Best effort',cell(time/day,'duration','H'+(end+6)),null,
      cell(km,'km',`SUM(E${start+6}:E${end+6})`), cell(time/km/day,'pace',`IF(E${n}>0,C${n}/E${n},"n.a.")`)],3);
    const s=run.summary;
    laps.line(['Whole run',cell(s.time/day,'duration'),null,cell(s.dist,'km'),cell(s.pace/day,'pace'),cell(s.cad,'reading')]);
    laps.note('Garmin reports the whole run separately. Its totals can differ slightly from the sum of the laps.');
  }
  const ranks=sheet('Rankings','Run Atlas     Best effort per run',[18,12,16,19,21,18,18,18,17],
    range+'     One result per run for each distance. Gaps compare times with the fastest effort at that distance.',6);
  ranks.header(['Category\nkm','Rank','Run','Date','City','Laps','Time','Pace\nmin/km','Gap']);
  for(const {km,rows} of efforts) {
    rows.forEach(({run,start,end,time},i)=>{
      const n=ranks.rows.length+1;
      ranks.line([cell(km,'number'),cell(i+1,'number'),cell(serial.get(run.id),'number'),
        cell(excelDate(run.date),'date'),run.city||'',start===end?String(start):start+'–'+end,
        cell(time/day,'duration'),cell(time/km/day,'pace',`H${n}/B${n}`),
        cell((time-rows[0].time)/day,'lap')],i===0?5:i%2?4:0);
    });
  }
  if(ranks.rows.length>6) ranks.filter='B6:J'+ranks.rows.length;
  else ranks.note('No qualifying efforts in this period.');

  const log=sheet('Run log','Run Atlas     Training history',[13,20,19,21,16,19,16,17,18,18,13],
    'Garmin Connect     '+range+'     All runs, including treadmill sessions. Blank cells mean no reading.',6);
  log.header(['Run','Date','Type','City','Distance\nkm','Time','Pace\nmin/km','Cadence\nspm','Step length\nm','Contact time\nms','Laps']);
  runs.forEach(({summary:s,date,sport,city,laps},i)=>{
    const n=i+7;
    log.line([cell(i+1,'number'),cell(excelDate(date),'date'),names[sport]||'Run',city||'',
      cell(s.dist,'km'),cell(s.time/day,'duration'),cell(s.time/s.dist/day,'pace',`IF(F${n}>0,G${n}/F${n},"n.a.")`),
      cell(s.cad,'reading'),cell(s.stride,'metres'),cell(s.gct,'reading'),cell(laps.length,'number')],i%2?4:0);
  });
  if(runs.length) log.filter='B6:L'+log.rows.length;

  // Keep the package self-contained: links point to worksheets in this file.
  const fonts=[['183F36'],['104A40','<b/>',15],['FFFFFF','<b/>'],['104A40','<b/>'],
    ['12685A','<u/>'],['516C65','<i/>'],['9EBCAB']];
  const fills=['104A40','D6E8D9','F1F6F0','E4F3B3'];
  const styleXML=heading+`<styleSheet xmlns="${bookNS}">
    <numFmts count="${Object.keys(formats).length}">${Object.values(formats).map((f,i)=>
      `<numFmt numFmtId="${164+i}" formatCode="${xml(f)}"/>`).join('')}</numFmts>
    <fonts count="${fonts.length}">${fonts.map(([color,extra='',size=11])=>
      `<font>${extra}<sz val="${size}"/><color rgb="FF${color}"/><name val="Microsoft YaHei UI"/></font>`).join('')}</fonts>
    <fills count="${fills.length+2}"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>
      ${fills.map(color=>`<fill><patternFill patternType="solid"><fgColor rgb="FF${color}"/><bgColor indexed="64"/></patternFill></fill>`).join('')}</fills>
    <borders count="3"><border/><border><bottom style="thin"><color rgb="FF8EBAA4"/></bottom></border>
      <border><right style="thin"><color rgb="FFFFFFFF"/></right></border></borders>
    <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
    <cellXfs count="${styles.length}">${styles.join('')}</cellXfs>
    <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
  </styleSheet>`;
  const type='application/vnd.openxmlformats-officedocument.spreadsheetml.';
  const relationships=parts=>heading+`<Relationships xmlns="${packageNS}/relationships">`+
    parts.map(([kind,path],i)=>`<Relationship Id="rId${i+1}" Type="${relNS}/${kind}" Target="${path}"/>`).join('')+'</Relationships>';
  const paths=sheets.map((_,i)=>'worksheets/sheet'+(i+1)+'.xml');
  const parts={
    '[Content_Types].xml':heading+`<Types xmlns="${packageNS}/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="xml" ContentType="application/xml"/>
      <Override PartName="/xl/workbook.xml" ContentType="${type}sheet.main+xml"/>
      <Override PartName="/xl/styles.xml" ContentType="${type}styles+xml"/>
      ${paths.map(p=>`<Override PartName="/xl/${p}" ContentType="${type}worksheet+xml"/>`).join('')}</Types>`,
    '_rels/.rels':relationships([['officeDocument','xl/workbook.xml']]),
    'xl/_rels/workbook.xml.rels':relationships([...paths.map(p=>['worksheet',p]),['styles','styles.xml']]),
    'xl/styles.xml':styleXML,
    'xl/workbook.xml':heading+`<workbook xmlns="${bookNS}" xmlns:r="${relNS}">
      <bookViews><workbookView activeTab="0"/></bookViews><sheets>${sheets.map((s,i)=>
        `<sheet name="${xml(s.name)}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join('')}</sheets>
      <calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`
  };
  sheets.forEach(({widths,rows,freeze,links,filter},i)=>{
    parts['xl/'+paths[i]]=heading+`<worksheet xmlns="${bookNS}">
      <dimension ref="A1:${code(widths.length)}${rows.length}"/>
      <sheetViews><sheetView workbookViewId="0" showGridLines="0">
        ${freeze?`<pane xSplit="2" ySplit="${freeze}" topLeftCell="C${freeze+1}" activePane="bottomRight" state="frozen"/>`:''}
      </sheetView></sheetViews>
      <cols>${[2,...widths].map((w,j)=>`<col min="${j+1}" max="${j+1}" width="${w}" customWidth="1"/>`).join('')}</cols>
      <sheetData>${rows.join('')}</sheetData>
      ${filter?`<autoFilter ref="${filter}"/>`:''}
      ${links.length?'<hyperlinks>'+links.join('')+'</hyperlinks>':''}
    </worksheet>`;
  });
  return xlsxPackage(parts,type+'sheet');
}

// ZIP's stored method keeps this download available without a network or a library.
function xlsxPackage(parts,type) {
  const encode=new TextEncoder(), data=[], directory=[];
  const table=Uint32Array.from({length:256},(_,n)=>{
    for(let i=0;i<8;i++) n=(n>>>1)^((n&1)?0xedb88320:0);
    return n;
  });
  let offset=0, size=0;
  function record(bytes) {
    const view=new DataView(new ArrayBuffer(bytes));
    return {buffer:view.buffer,word:(i,n)=>view.setUint16(i,n,true),long:(i,n)=>view.setUint32(i,n,true)};
  }
  for(const [path,text] of Object.entries(parts)) {
    const name=encode.encode(path), body=encode.encode(text);
    let crc=-1;
    for(const byte of body) crc=table[(crc^byte)&255]^(crc>>>8);
    const local=record(30), entry=record(46);
    local.long(0,0x04034b50);
    entry.long(0,0x02014b50);
    entry.word(4,20);
    entry.long(42,offset);
    for(const [header,i] of [[local,4],[entry,6]]) {
      header.word(i,20);
      header.word(i+8,33); // 1980-01-01 in the ZIP date field.
      header.long(i+10,~crc);
      header.long(i+14,body.length);
      header.long(i+18,body.length);
      header.word(i+22,name.length);
    }
    data.push(local.buffer,name,body);
    directory.push(entry.buffer,name);
    size+=46+name.length;
    offset+=30+name.length+body.length;
  }
  const end=record(22);
  end.long(0,0x06054b50);
  end.word(8,directory.length/2);
  end.word(10,directory.length/2);
  end.long(12,size);
  end.long(16,offset);
  return new Blob([...data,...directory,end.buffer],{type});
}
