'use strict';

// Only recorded lap boundaries are candidates. A shorter effort between
// boundaries would require a sample stream, which the public feed omits.
const AtlasEfforts = (() => {
  const positive = n => Number.isFinite(n) && n > 0;

  function best(run, km) {
    if (run?.sport === 'treadmill') return null;
    const laps = run?.laps, distance = run?.summary?.dist;
    if (!Array.isArray(laps) || laps.length < km || !positive(distance)) return null;

    let total = 0, count = 0, time = 0, result = null;
    for (let i = 0; i < laps.length; i++) {
      const lap = laps[i];
      if (!positive(lap?.dist) || !positive(lap.time) ||
          (lap.lap !== undefined && lap.lap !== i + 1)) return null;
      total += lap.dist;
      if (lap.dist !== 1) {
        count = time = 0;
        continue;
      }
      // Slide a window of exactly km consecutive one-kilometre laps.
      if (count === km) time -= laps[i - km].time;
      else count++;
      time += lap.time;
      if (!Number.isFinite(time)) return null;
      if (count === km && (!result || time < result.time)) {
        result = {run, start: i + 2 - km, end: i + 1, time};
      }
    }
    return total >= distance * .95 && total <= distance * 1.05 ? result : null;
  }

  function rank(runs, km) {
    if (!Array.isArray(runs) || !Number.isSafeInteger(km) || km < 1) return [];
    return runs.map(run => best(run, km)).filter(Boolean).sort((a, b) => a.time - b.time);
  }

  // Treat each other activity as one observation, regardless of its duration.
  function baseline(runs, run) {
    if (run.sport === 'treadmill') return {count: 0, pace: null};
    const distance = run.summary.dist;
    const paces = runs.filter(r => r.sport !== 'treadmill' && r.id !== run.id && r.summary.dist >= distance * .85 &&
      r.summary.dist <= distance * 1.15).map(r => r.summary.time / r.summary.dist)
      .filter(positive).sort((a,b) => a-b);
    const n = paces.length;
    return {count: n, pace: n < 3 ? null : (paces[Math.floor((n-1)/2)] + paces[Math.floor(n/2)]) / 2};
  }

  function parsePace(text) {
    const parts = /^(\d{1,2}):([0-5]\d)$/.exec(text.trim());
    return parts ? +parts[1] * 60 + +parts[2] || null : null;
  }

  // A peer can be compared only until the first nonmatching lap boundary.
  function gaps(laps, reference) {
    const peer = Array.isArray(reference);
    if (!peer && !positive(reference)) return [];
    let elapsed = 0, benchmark = 0, distance = 0;
    const points = [];
    for (const [index,lap] of laps.entries()) {
      if (!positive(lap.dist) || !positive(lap.time)) break;
      const other = peer && reference[index];
      if (peer && (other?.dist !== lap.dist || !positive(other.time))) break;
      distance += lap.dist;
      elapsed += lap.time;
      benchmark += peer ? other.time : reference * lap.dist;
      points.push({distance, gap: elapsed - benchmark});
    }
    return points;
  }

  return {rank, baseline, parsePace, gaps};
})();

if (typeof module !== 'undefined') module.exports = AtlasEfforts;
