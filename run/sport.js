'use strict';

// One running pose, with a different surface or setting for each activity.
const runSports = {
  run:       ['Run', '', ''],
  treadmill: ['Treadmill', 'translate(-.6 0) scale(.8)', 'M2 21h16.3l3.4-13H19M3.5 18.8h13'],
  trail:     ['Trail run', 'translate(-.6 0) scale(.8)', 'M2 21.5l5-2.3 3.5 1.7 7.7-6 3.8 1.4'],
  track:     ['Track run', 'translate(2 -.4) scale(.77)', 'M2 21q6-4 20-4M8 22q5-2 14-2'],
  indoor:    ['Indoor run', 'translate(3.2 6) scale(.74)', 'M2 19V8l10-6 10 6v11'],
  virtual:   ['Virtual run', 'translate(4 2) scale(.66)', 'M2 2h20v16H2zM12 18v4m-4 0h8']
};

function sportName(r) {
  return Object.hasOwn(runSports, r.sport) ? runSports[r.sport][0] : runSports.run[0];
}

function sportIcon(r) {
  const [name, pose, setting] = Object.hasOwn(runSports, r.sport) ? runSports[r.sport] : runSports.run;
  const belt = r.sport === 'treadmill';
  const accessibility = belt ? 'aria-hidden="true"' : `role="img" aria-label="${name}"`;
  return `<span class="sport-icon${belt ? ' sport-belt' : ''}" title="${name}">
    <svg viewBox="0 0 24 24" focusable="false" ${accessibility}>
      <g${pose ? ' transform="'+pose+'"' : ''}>
        <circle cx="15.2" cy="3.6" r="2.3" fill="currentColor" stroke="none"/>
        <path d="M4.5 10.7 8 7.3l5.1.6 4.2 3.2 3.8-2.7M13.1 7.9l-3.1 5 5.2 2.8-1.7 5.5M10 12.9l-3.9 4.5-4-1.8"/>
      </g>
      ${setting ? '<path d="'+setting+'" stroke-width="2"/>' : ''}
    </svg>${belt ? name : ''}</span>`;
}
