'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {rank, baseline, parsePace, gaps} = require('../run/efforts.js');

function activity(times, distances = []) {
  const laps = times.map((time, i) => ({lap: i + 1, time, dist: distances[i] ?? 1}));
  return {laps, summary: {dist: laps.reduce((sum, l) => sum + l.dist, 0)}};
}

test('ranks the fastest overlapping window from each run, preserving lap numbers', () => {
  const first = activity([260, 220.875, 224, 219, 249, 1], [1, 1, 1, 1, 1, .01]);
  const second = activity([200, 219, 235]);
  const runs = [first, second];
  assert.deepEqual(rank(runs, 3), [
    {run: second, start: 1, end: 3, time: 654},
    {run: first, start: 2, end: 4, time: 663.875}
  ]);
  assert.deepEqual(runs, [first, second]);
  assert.deepEqual(rank([first], 1), [{run: first, start: 4, end: 4, time: 219}]);
  assert.deepEqual(rank([first], 5), [{run: first, start: 1, end: 5, time: 1172.875}]);
  assert.deepEqual(rank(runs, 10), []);
});

test('treadmill laps never rank, even if faster, and remain in the source log', () => {
  const treadmill = {...activity([160,165,170]), sport:'treadmill'};
  const track = {...activity([210,215,220]), sport:'track'};
  const runs = [treadmill, track];
  assert.deepEqual(rank(runs, 3), [{run:track, start:1, end:3, time:645}]);
  assert.deepEqual(rank([treadmill], 1), []);
  assert.deepEqual(runs, [treadmill, track]);
});

test('equal times keep the first window and input run order', () => {
  const a = activity([210, 210, 210, 210]), b = activity([220, 210, 200]);
  assert.deepEqual(rank([a, b], 3), [a, b].map(run => ({run, start: 1, end: 3, time: 630})));
});

test('a non-kilometre lap breaks the window, even if nearly complete', () => {
  for (const dist of [.4, .99999, 1.00001, 1.6, 2]) {
    const run = activity([199, 202, 180, 225, 226, 224], [1, 1, dist]);
    assert.deepEqual(rank([run], 3), [{run, start: 4, end: 6, time: 675}]);
    assert.deepEqual(rank([run], 5), []);
  }
  assert.deepEqual(rank([activity([100, 100], [.5, .5])], 1), []);
});

test('accepts up to 5% discrepancy on either side of the activity distance', () => {
  for (const final of [.9, 1.1, .89999, 1.10001]) {
    const run = activity([205, 198], [1, final]);
    run.summary.dist = 2;
    assert.equal(rank([run], 1).length, final === .9 || final === 1.1 ? 1 : 0);
  }
});

test('invalid targets, summaries, gaps and bad measurements cannot produce results', () => {
  const run = activity([215, 201]);
  for (const km of [null, 0, -1, 1.1, '1', Infinity, NaN]) assert.deepEqual(rank([run], km), []);
  assert.deepEqual(rank([null, {}, {laps: []}, {summary: {dist: 1}}], 1), []);
  for (const invalid of [0, -1, NaN, Infinity, null, '1', undefined]) {
    for (const key of ['time', 'dist']) {
      const bad = activity([215, 201]);
      bad.laps[1][key] = invalid;
      assert.deepEqual(rank([bad], 1), []);
    }
    assert.deepEqual(rank([{...run, summary: {dist: invalid}}], 1), []);
  }
  run.laps[1].lap = 3;
  assert.deepEqual(rank([run], 2), []);
});

test('similar pace uses a median, excluding the current run and requiring three peers', () => {
  const samples = [300, 240, 470, 200, 500, 210].map((pace,id) => {
    const dist = [10, 8.5, 10, 11.5, 11.51, 9][id];
    return {id,summary:{dist,time:dist*pace}};
  });
  assert.deepEqual(baseline(samples.slice(0,3), samples[0]),{count:2,pace:null});
  assert.deepEqual(baseline(samples.slice(0,5), samples[0]),{count:3,pace:240});
  assert.deepEqual(baseline(samples, samples[0]),{count:4,pace:225});
});

test('treadmill runs are excluded as both pace references and subjects', () => {
  const runs = [180,240,270,280,300].map((pace,id) => ({
    id, sport:id === 0 ? 'treadmill' : 'run', summary:{dist:5,time:5*pace}
  }));
  assert.deepEqual(baseline(runs,runs[0]), {count:0,pace:null});
  assert.deepEqual(baseline(runs,runs[1]), {count:3,pace:280});
  assert.deepEqual(baseline(runs.slice(0,4),runs[1]), {count:2,pace:null});
});

test('target pace accepts valid minute and second fields', () => {
  assert.equal(parsePace(' 04:07 '),247);
  assert.equal(parsePace('5:00'),300);
  for (const value of ['5','-5:00','0:00','2:3','4:60','10:3x']) assert.equal(parsePace(value),null);
});

test('cumulative gaps use the distance actually recorded and stop at the first unequal boundary', () => {
  const laps = activity([115,120,55],[.4,.4,.2]).laps;
  const other = activity([111,128,55],[.4,.4,.201]).laps;
  assert.deepEqual(gaps(laps,300).map(p => p.gap),[-5,-5,-10]);
  assert.deepEqual(gaps(laps,other),[{distance:.4,gap:4},{distance:.8,gap:-4}]);
  assert.deepEqual(gaps(laps,[]),[]);
  assert.deepEqual(gaps(laps,null),[]);
});
