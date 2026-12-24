// SPDX-License-Identifier: MIT
'use strict';

// A local reader for activity FIT files and Garmin's Export Original ZIP.
// No file names, timestamps, positions, device IDs or health data in the feed.
// Field numbers and scales follow https://developer.garmin.com/fit/articles/fit-protocol/fit_protocol.html
// and the FIT SDK Profile for Session, Lap and Activity messages.
async function readGarminFiles(files, {start,end}, progress=()=>{}, signal) {
  const MiB=1024*1024, maxFile=24*MiB, maxBatch=128*MiB, maxRuns=100;
  const limit=Error('Select up to 100 activities, at most 24 MB each and 128 MB in total.');
  const unsupported=Error('Unzip your Garmin export and choose the FIT files inside.');
  const invalid=Error('Invalid activity file.');
  const batch=Array.from(files);
  if(!batch.length) throw Error('Choose a FIT file or a Garmin ZIP export.');
  if(batch.length>maxRuns || batch.some(f=>f.size>maxFile) ||
     batch.reduce((n,f)=>n+f.size,0)>maxBatch) throw limit;
  const runs=new Map(), result={skipped:0,duplicates:0,outside:0};
  let expanded=0, members=0;
  const viewOf=bytes=>new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const check=()=>signal?.throwIfAborted();

  // Only FIT entries are read. No directory is created and no archive is nested.
  // Bound both the declared sizes and the actual stream before parsing records.
  async function unpack(data,method,size) {
    if(method===0 && data.length===size) return data;
    if(method!==8) throw unsupported;
    let decoder;
    try { decoder=new DecompressionStream('deflate-raw'); } catch { throw unsupported; }
    const reader=new Blob([data]).stream().pipeThrough(decoder).getReader();
    const out=new Uint8Array(size);
    let offset=0;
    try {
      while(true) {
        check();
        const {value,done}=await reader.read();
        if(done) break;
        if(offset+value.length>size) throw invalid;
        out.set(value,offset);
        offset+=value.length;
      }
    } finally { await reader.cancel().catch(()=>{}); }
    if(offset!==size) throw invalid;
    return out;
  }
  async function* fitFiles(bytes) {
    function reserve(n) {
      expanded+=n;
      if(++members>maxRuns || expanded>maxBatch || n>maxFile) throw limit;
    }
    const view=viewOf(bytes);
    const u16=i=>view.getUint16(i,true), u32=i=>view.getUint32(i,true);
    if(u32(0)!==0x04034b50) {
      reserve(bytes.length);
      yield bytes;
      return;
    }
    // Locate the ZIP central directory (the optional comment is at most 65535 bytes).
    let end=bytes.length-22;
    const min=Math.max(0,end-65535);
    while(end>=min && (u32(end)!==0x06054b50 || end+22+u16(end+20)!==bytes.length)) end--;
    if(end<min || u32(end+4)!==0 || u16(end+8)!==u16(end+10)) throw invalid;
    const count=u16(end+10), table=u32(end+16);
    if(count>512 || table+u32(end+12)!==end) throw unsupported;
    let p=table, found=false;
    for(let i=0;i<count;i++) {
      check();
      if(u32(p)!==0x02014b50) throw invalid;
      const flags=u16(p+8), method=u16(p+10), len=u32(p+20), size=u32(p+24);
      const nameEnd=p+46+u16(p+28), local=u32(p+42);
      p=nameEnd+u16(p+30)+u16(p+32);
      if(p>end) throw invalid;
      if(String.fromCharCode(...bytes.subarray(nameEnd-4,nameEnd)).toLowerCase()!=='.fit') continue;
      if(flags&1 || u32(local)!==0x04034b50 || u16(local+8)!==method) throw unsupported;
      const a=local+30+u16(local+26)+u16(local+28);
      if(a+len>table) throw invalid;
      found=true;
      reserve(Math.max(len,size));
      yield await unpack(bytes.subarray(a,a+len),method,size);
    }
    if(!found) throw invalid;
  }

  // Check FIT CRC-16 over the header, payload and trailing checksum.
  const crcTable=Uint16Array.from({length:256},(_,v)=>{
    for(let i=0;i<8;i++) v=(v>>>1)^((v&1)?0xa001:0);
    return v;
  });
  function decode(bytes) {
    const v=viewOf(bytes), end=bytes.length-2;
    let p=bytes[0];
    if((p!==12 && p!==14) || v.getUint32(8)!==0x2e464954 || p+v.getUint32(4,true)!==end) throw invalid;
    let crc=0;
    for(let i=0;i<bytes.length;i++) crc=(crc>>>8)^crcTable[(crc^bytes[i])&255];
    if(crc!==0) throw invalid;

    // Only decode fixed-width scalar fields needed for a run. Skip all records,
    // developer extensions and unknown fields by their declared byte sizes.
    const fields={
      0:{0:1}, // file type
      18:{2:4,5:1,6:1,8:4,9:4,18:1,25:2,26:2,91:2,92:1,134:2},
      19:{8:4,9:4,17:1,80:1,254:2},
      34:{5:4,253:4}
    };
    const defs=[], sessions=[], laps=[];
    let offset,stamp,records=0,definitions=0;
    while(p<end) {
      const header=bytes[p++], compressed=header&0x80;
      const slot=compressed ? (header>>>5)&3 : header&15;
      if(++records>500000) throw invalid;
      if(!compressed && (header&0x40)) {
        if(++definitions>4096 || p+5>end || bytes[p+1]>1) throw invalid;
        const little=bytes[p+1]===0, type=v.getUint16(p+2,little);
        const take=[], n=bytes[p+4];
        p+=5;
        let size=0,timeAt;
        for(let i=0;i<n;i++,p+=3) {
          const id=bytes[p], length=bytes[p+1];
          if(!length) throw invalid;
          if(id===253 && length===4) timeAt=size;
          if(fields[type]?.[id]===length) take.push({id,length,at:size});
          size+=length;
        }
        if(header&0x20) {
          const ext=bytes[p++];
          for(let i=0;i<ext;i++,p+=3) size+=bytes[p+1];
        }
        if(!size || p>end) throw invalid;
        defs[slot]={type,size,little,take,timeAt};
        continue;
      }
      const def=defs[slot];
      if(!def || p+def.size>end) throw invalid;
      const {type,size,little,take,timeAt}=def;
      const base=p;
      p+=size;
      // Compressed messages have their own definition. Their low five bits
      // give the timestamp modulo 32, including rollover from the last sample.
      if(compressed && stamp!==undefined) stamp+=(header-stamp)&31;
      if(timeAt!==undefined) {
        const value=v.getUint32(base+timeAt,little);
        if(value!==0xffffffff) stamp=value;
      }
      if(!take.length) continue;
      const row={};
      if(type===34 && compressed) row[253]=stamp;
      for(const {id,length,at} of take) {
        const a=base+at;
        const value=length===1?bytes[a]:length===2?v.getUint16(a,little):v.getUint32(a,little);
        if(value!==2**(length*8)-1) row[id]=value;
      }
      if(type===0 && row[0]!==4) throw invalid;
      if(type===18 && sessions.push(row)>64) throw invalid;
      if(type===19 && laps.push(row)>1024) throw invalid;
      if(type===34 && Math.abs(row[5]-row[253])<=14*3600) offset=row[5]-row[253];
    }
    if(!sessions.length) throw invalid;
    return {sessions,laps,offset};
  }

  // Garmin FIT measures cadence in full cycles and distance in centimetres.
  function metrics(row,lap=false) {
    if(!(row[9]>=100 && row[8]>=1000)) return null;
    const dist=row[9]/100000, pace=+(row[8]/1000/dist).toFixed(3);
    if(!pace || pace>=1e8) return null;
    const out={dist,pace};
    const cad=2*(row[lap?17:18]+(row[lap?80:92]||0)/128);
    if(cad>0 && cad<=350) out.cad=+cad.toFixed(2);
    return out;
  }
  function add({sessions,laps,offset}) {
    for(const row of sessions) {
      const run=metrics(row);
      if(row[5]!==1 || !(row[2]>=0x10000000) || !run) { result.skipped++; continue; }
      const t=Date.UTC(1989,11,31)+row[2]*1000;
      const local=offset??(-new Date(t).getTimezoneOffset()*60);
      run.date=new Date(t+local*1000).toISOString().slice(0,10);
      if(run.date<start || run.date>end) { result.outside++; continue; }
      if(runs.has(t)) { result.duplicates++; continue; }
      if(runs.size>=maxRuns) throw limit;
      run.sport=({1:'treadmill',3:'trail',4:'track',45:'indoor',58:'virtual'})[row[6]]||'run';
      if(run.sport!=='treadmill') {
        if(row[91]>=500 && row[91]<=6000) run.gct=row[91]/10;
        if(row[134]>=2000 && row[134]<=30000) run.stride=+(row[134]/10000).toFixed(3);
      }
      const first=row[25], count=row[26];
      const group=sessions.length===1 ? laps : laps.filter((l,i)=>{
        const n=l[254]===undefined ? i : l[254]&0xfff;
        return n>=first && n<first+count;
      });
      const splits=group.map(l=>metrics(l,true)).filter(Boolean);
      const time=splits.reduce((s,l)=>s+l.pace*l.dist,0);
      const dist=splits.reduce((s,l)=>s+l.dist,0);
      const error=Math.abs(time/(run.pace*run.dist)-1);
      run.laps=error<=.01 || (error<=.05 && Math.abs(dist/run.dist-1)<=.05) ? splits : [];
      runs.set(t,run);
    }
  }

  for(const [index,file] of batch.entries()) {
    check();
    try {
      const bytes=new Uint8Array(await file.arrayBuffer());
      for await(const fit of fitFiles(bytes)) {
        check();
        try { add(decode(fit)); }
        catch(e) { if(e===limit) throw e; result.skipped++; }
      }
    } catch(e) {
      check();
      if(e===limit || e===unsupported) throw e;
      result.skipped++;
    }
    check();
    progress(index+1,batch.length);
  }
  check();
  if(!runs.size && !result.outside) throw Error('No readable runs. Choose original FIT files or Garmin activity ZIP exports.');
  const activities=[...runs.entries()].sort((a,b)=>b[0]-a[0]).map(pair=>pair[1]);
  return {feed:{version:5,activities},...result};
}
