// SPDX-License-Identifier: MIT
'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path'), vm=require('node:vm');
const {deflateRawSync,crc32}=require('node:zlib');
const app=vm.createContext({Blob,DecompressionStream});
for(const name of ['sport','cities','activity','fit-import']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname,'..','run',name+'.js'),'utf8'),app);
}
const windowDates={start:'2026-11-25',end:'2026-12-24'};
const input=b=>new Blob([b]);
const read=async (...files)=>{
  const result=await app.readGarminFiles(files.map(input),windowDates);
  app.importActivities(result.feed);
  return JSON.parse(JSON.stringify(result));
};

// Synthetic Garmin FIT SDK 21.223.0 output. Includes a record with fake
// coordinates and heart rate. The local start is on the day after the UTC start.
const sdk=Buffer.from('DiDnUsUAAAAuRklUAAVAAAAAAAQAAQABAoQCAoQEBIYABAEAewAox45FQQAAFAAE/QSGAwECAASFAQSFASjHjkWZh9YSAFzqBgBCAAATAAX+AoQIBIYJBIYRAQJQAQICAADQbAQAoIYBAFVAAgEA8LoEAKCGAQBVQEMAABIADP4ChAgEhgkEhhIBAlwBAgIEhgUBAAYBABkChBoChFsChIYChAMAAMAnCQBADQMAVUAox45FAQQAAAIACgnILUQAACIAAv0EhgUEhgSAyY5FADqPRc1U','base64');

function fit(day,subSport=0,sport=1,compressed=false) {
  // Big endian session with an optional fractional cadence and a developer field.
  const stamp=Date.parse(day+'T12:00:00Z')/1000-631065600;
  const def=Buffer.from([0x60,0,1,0,18,9,2,4,134,5,1,0,6,1,0,8,4,134,9,4,134,
    18,1,2,92,1,2,91,2,132,134,2,132,1,40,3,0]);
  const row=Buffer.from([0,0,0,0,0,sport,subSport,0,0,0,0,0,0,0,0,90,255,8,252,39,16,1,2,3]);
  row.writeUInt32BE(stamp,1);
  row.writeUInt32BE(1500000,7);
  row.writeUInt32BE(500000,11);
  const records=[];
  if(compressed) {
    // Full timestamp in slot 2, compressed records in slot 3 across a 32s
    // boundary, then a compressed Activity in slot 1 with a +12h local clock.
    const record=Buffer.from([66,0,0,20,0,1,253,4,134,2,0,0,0,0]);
    record.writeUInt32LE(stamp+1469,10);
    const compressedRecords=Buffer.from([67,0,0,20,0,1,3,1,2,0xfe,152,0xe1,155]);
    const activity=Buffer.from([65,0,0,34,0,1,5,4,134,0xbc,0,0,0,0]);
    activity.writeUInt32LE(stamp+1500+12*3600,10);
    records.push(record,compressedRecords,activity);
  } else {
    const activity=Buffer.from([65,0,0,34,0,2,253,4,134,5,4,134,1,0,0,0,0,0,0,0,0]);
    activity.writeUInt32LE(stamp+1500,13);
    activity.writeUInt32LE(stamp+1500,17);
    records.push(activity);
  }
  const data=Buffer.concat([Buffer.from([12,32,0,0,0,0,0,0]),Buffer.from('.FIT'),def,row,...records]);
  data.writeUInt32LE(data.length-12,4);
  let crc=0;
  for(const byte of data) {
    crc^=byte;
    for(let i=0;i<8;i++) crc=(crc>>>1)^((crc&1)?0xa001:0);
  }
  return Buffer.concat([data,Buffer.from([crc&255,crc>>>8])]);
}

function archive(data,deflate=true,size=data.length) {
  const name=Buffer.from('original/ACTIVITY.FIT');
  const payload=deflate?deflateRawSync(data):data;
  const head=Buffer.alloc(30), dir=Buffer.alloc(46), end=Buffer.alloc(22);
  head.writeUInt32LE(0x04034b50);
  head.writeUInt16LE(20,4);
  head.writeUInt16LE(deflate?8:0,8);
  head.writeUInt32LE(crc32(data),14);
  head.writeUInt32LE(payload.length,18);
  head.writeUInt32LE(size,22);
  head.writeUInt16LE(name.length,26);
  dir.writeUInt32LE(0x02014b50);
  head.copy(dir,6,4,30);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(1,8);
  end.writeUInt16LE(1,10);
  end.writeUInt32LE(dir.length+name.length,12);
  end.writeUInt32LE(head.length+name.length+payload.length,16);
  return Buffer.concat([head,name,payload,dir,name,end]);
}

test('Garmin FIT export uses local date and approved summary fields and laps only',async()=>{
  const {feed}=await read(sdk);
  assert.deepEqual(feed,{version:5,activities:[{
    date:'2026-12-24',sport:'track',dist:2,pace:300,cad:171,gct:231.4,stride:1.172,
    laps:[{dist:1,pace:290,cad:171},{dist:1,pace:310,cad:171}]
  }]});
});

test('FIT, stored and deflated ZIP imports share deduplication and newest-first order',async()=>{
  const {feed,duplicates,skipped,outside}=await read(
    fit('2026-11-25',1),archive(sdk),archive(sdk,false),sdk,
    fit('2026-11-24'),fit('2026-12-25'),fit('2026-11-26',3),fit('2026-12-02',0,2));
  assert.equal(duplicates,2);
  assert.equal(skipped,1);
  assert.equal(outside,2);
  assert.deepEqual(feed.activities.map(r=>r.sport),['track','trail','treadmill']);
  assert.deepEqual(feed.activities[2],{date:'2026-11-25',sport:'treadmill',dist:5,pace:300,cad:180,laps:[]});
  assert.deepEqual(feed.activities[1],{date:'2026-11-26',sport:'trail',dist:5,pace:300,cad:180,gct:230,stride:1,laps:[]});
});

test('outside-window runs are reported without exposing any data',async()=>{
  const result=await read(fit('2026-11-01'));
  assert.equal(result.outside,1);
  assert.deepEqual(result.feed.activities,[]);
});

test('compressed timestamps use the right definitions and recover local time after rollover',async()=>{
  const result=await read(fit('2026-11-24',0,1,true));
  assert.equal(result.feed.activities[0].date,'2026-11-25');
  assert.equal(result.feed.activities[0].pace,300);
});

test('invalid records, bad FIT checksums and incomplete ZIPs are isolated',async()=>{
  const corrupt=Buffer.from(sdk);
  corrupt[85]^=1;
  const result=await read(corrupt,Buffer.from('bad'),archive(sdk).subarray(0,45),sdk);
  assert.equal(result.skipped,3);
  assert.equal(result.feed.activities.length,1);
  await assert.rejects(read(corrupt),/No readable runs/);
  await assert.rejects(read(archive(sdk,true,4)),/No readable runs/);
});

test('batch and declared archive limits are checked before allocation',async()=>{
  await assert.rejects(read(archive(sdk,true,25*1024*1024)),/24 MB/);
  await assert.rejects(read(...Array(101).fill(sdk)),/100 activities/);
  await assert.rejects(app.readGarminFiles([{size:30*1024*1024}],windowDates),/24 MB/);
});

test('progress counts input files and cancellation stops the next one',async()=>{
  const steps=[], ctl=new AbortController();
  const files=[input(sdk),input(fit('2026-12-01'))];
  await assert.rejects(app.readGarminFiles(files,windowDates,(done,total)=>{
    steps.push([done,total]);
    ctl.abort();
  },ctl.signal),{name:'AbortError'});
  assert.deepEqual(steps,[[1,2]]);
  await app.readGarminFiles(files,windowDates,(...step)=>steps.push(step));
  assert.deepEqual(steps.slice(1),[[1,2],[2,2]]);
});
