'use strict';

// Keep shared invitations, private applications and browser backups as distinct formats.
const APP_TYPE = 'walking-circles-application';
const BACKUP_TYPE = 'walking-circles-backup';
const VERSION = 1;
const BOOKING = ['to-check', 'not-required', 'requested', 'confirmed', 'unavailable'];
const DECISIONS = ['pending', 'accepted', 'waitlisted', 'declined'];
const ATTENDANCE = ['unmarked', 'present', 'absent'];
const SESSION = ['planned', 'completed', 'cancelled'];
const fields = {title: 100, meeting: 180, routeName: 150, reply: 160};
const clean = (value, limit) => typeof value === 'string' ? value.trim().slice(0, limit) : '';
const member = (value, values) => values.includes(value) ? value : values[0];
const validId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{4,80}$/.test(value);
const validEmail = value => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value);
const validTime = value => typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + 'T12:00:00Z');
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
function dateText(value) {
  return new Intl.DateTimeFormat('en-GB', {weekday:'short', day:'numeric', month:'short', year:'numeric', timeZone:'Asia/Hong_Kong'}).format(new Date(value + 'T12:00:00Z'));
}
function publicDetails(raw) {
  if (!raw || !validId(raw.id) || !validDate(raw.date) || !validTime(raw.start) || !validTime(raw.end) || raw.end <= raw.start) throw Error('The walk details are incomplete.');
  const walk = {id:raw.id, date:raw.date, start:raw.start, end:raw.end};
  for (const [key, max] of Object.entries(fields)) walk[key] = clean(raw[key], max);
  if (!walk.title || !walk.routeName || !walk.meeting || (walk.reply && !validEmail(walk.reply))) throw Error('Check the walk name, route, meeting point and organizer email.');
  return walk;
}
function makeInvite(walk) {
  const payload = JSON.stringify(publicDetails(walk));
  if (typeof window.walkShareURL === 'function') return window.walkShareURL('./organise.html', payload);
  const url = new URL('./organise.html', location.href);
  url.hash = new URLSearchParams({invite: payload});
  return url.href;
}
function readInvite(hash) {
  const raw = new URLSearchParams(hash.replace(/^#/, '')).get('invite');
  if (raw === null) return null;
  if (raw.length > 2200) throw Error('This invitation is too long.');
  return publicDetails(JSON.parse(raw));
}
function normalizeApplication(raw) {
  if (!raw || raw.type !== APP_TYPE || raw.version !== VERSION || !validId(raw.id) ||
      (raw.walkId !== null && !validId(raw.walkId)) || !['resident','facilitator'].includes(raw.role)) throw Error('This is not a Walking Circles application file.');
  const name = clean(raw.name, 100);
  const email = clean(raw.email, 160);
  if (!name || !validEmail(email)) throw Error('The application needs a name and a valid email.');
  return {type:APP_TYPE, version:VERSION, id:raw.id, walkId:raw.walkId, name, email, role:raw.role,
    preference:clean(raw.preference, 150), experience:raw.role === 'facilitator' ? clean(raw.experience, 500) : ''};
}
function mergeApplicants(event, applications) {
  const result = {added:0, duplicate:0, mismatched:0};
  const emails = new Set(event.people.map(p => p.email.toLowerCase()));
  const ids = new Set(event.people.map(p => p.id));
  for (const input of applications) {
    const app = normalizeApplication(input);
    if (app.walkId && app.walkId !== event.id) { result.mismatched++; continue; }
    const email = app.email.toLowerCase();
    if (emails.has(email) || ids.has(app.id)) { result.duplicate++; continue; }
    event.people.push({...app, decision:'pending', attendance:'unmarked'});
    emails.add(email); ids.add(app.id); result.added++;
  }
  return result;
}
function normalizeWalk(raw) {
  const walk = publicDetails(raw);
  const booking = raw.booking || {}, record = raw.record || {};
  if (!Array.isArray(raw.people) || raw.people.length > 5000) throw Error('This backup has an invalid register.');
  walk.booking = {status:member(booking.status, BOOKING), contact:clean(booking.contact, 120), email:clean(booking.email, 160), reference:clean(booking.reference, 1000)};
  walk.record = {status:member(record.status, SESSION), notes:clean(record.notes, 3500)};
  walk.people = [];
  for (const item of raw.people) {
    const app = normalizeApplication(item);
    if (app.walkId && app.walkId !== walk.id) throw Error('The register contains an application for another walk.');
    walk.people.push({...app, decision:member(item.decision, DECISIONS), attendance:member(item.attendance, ATTENDANCE)});
  }
  return walk;
}
function csv(rows) {
  const cell = value => {
    let s = String(value ?? '');
    if (/^[\s]*[=+@-]/.test(s) || /^[\t\r\n]/.test(s)) s = "'" + s;
    return '"' + s.replaceAll('"', '""') + '"';
  };
  return '\uFEFF' + rows.map(row => row.map(cell).join(',')).join('\r\n');
}

// Interface
const $ = selector => document.querySelector(selector);
const $$ = selector => Array.from(document.querySelectorAll(selector));
const storageKey = 'village-care.walk-planner.v1.' + location.pathname.replace(/[^/]*$/, '');
let state = {revision:0, walks:[]};
let selectedId = null, panel = 'details', invitation = null, prepared = null, noticeTimer;
let storageBlocked = false;
const current = () => state.walks.find(w => w.id === selectedId);
const serial = form => Object.fromEntries(new FormData(form));
function freshId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}
function node(tag, text, className) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (className) el.className = className;
  return el;
}
function tell(message, error = false) {
  const el = $('#flash');
  clearTimeout(noticeTimer);
  el.dataset.kind = error ? 'error' : 'info';
  el.textContent = message;
  noticeTimer = setTimeout(() => { el.textContent = ''; }, error ? 15000 : 5500);
}
function readState() {
  const raw = localStorage.getItem(storageKey);
  if (raw === null) return {revision:0, walks:[]};
  const data = JSON.parse(raw);
  if (!Number.isSafeInteger(data.revision) || !Array.isArray(data.walks)) throw Error('The local register could not be read.');
  return {revision:data.revision, walks:data.walks.map(normalizeWalk)};
}
function change(edit, onSuccess) {
  if (storageBlocked) { tell('This browser cannot save walk records. Enable browser storage or open the planner in a fresh browser profile.', true); return; }
  try {
    const next = readState();
    if (next.revision !== state.revision) {
      state = next;
      if (!current()) selectedId = null;
      renderWalk();
      tell('Another tab updated the planner. Review the latest records and try your change again.', true);
      return;
    }
    edit(next);
    next.revision++;
    localStorage.setItem(storageKey, JSON.stringify(next));
    state = next;
  } catch (error) {
    tell('Could not save. ' + error.message, true);
    return;
  }
  onSuccess?.();
}
function updateWalk(update, done, id = selectedId) {
  change(next => {
    const walk = next.walks.find(w => w.id === id);
    if (!walk) throw Error('Select a saved walk first.');
    update(walk);
  }, done);
}
function setFields(form, data) {
  for (const [key, val] of Object.entries(data)) {
    const control = form.elements.namedItem(key);
    if (control && typeof val === 'string') control.value = val;
  }
}
function download(name, body, type = 'application/json') {
  const text = type === 'application/json' ? JSON.stringify(body, null, 2) : body;
  const url = URL.createObjectURL(new Blob([text], {type}));
  const a = node('a'); a.href = url; a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
function mail(recipient, subject, body) {
  return 'mailto:' + encodeURIComponent(recipient).replace('%40', '@') + '?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body);
}
function showView(view) {
  const join = view === 'join';
  $('#manage-view').hidden = join; $('#join-view').hidden = !join;
  for (const [id, active] of [['#join-nav',join],['#manage-nav',!join]]) {
    $(id).setAttribute('aria-pressed', active); $(id).classList.toggle('active', active);
  }
  document.title = (join ? 'Join a walk' : 'Walk planner') + ' · Walking Circles';
}
function showPanel(key) {
  panel = key;
  for (const el of $$('[data-panel]')) el.setAttribute('aria-pressed', el.dataset.panel === key);
  for (const el of $$('[data-section]')) el.hidden = el.dataset.section !== key;
}
function selectWalk(id) {
  selectedId = id;
  panel = 'details';
  renderWalk();
}
function renderWalk() {
  const walk = current(), saved = !!walk;
  const list = $('#walk-list');
  const picker = $('#walk-picker');
  const placeholder = node('option', 'Select a walk');
  placeholder.value = ''; placeholder.disabled = true;
  picker.replaceChildren(placeholder);
  $('#walk-picker-label').hidden = state.walks.length === 0;
  list.replaceChildren();
  if (!state.walks.length) list.append(node('p', 'Your saved walks will appear here.', 'empty'));
  for (const option of [...state.walks].sort((a,b) => (b.date+b.start).localeCompare(a.date+a.start))) {
    const btn = node('button', undefined, 'walk-row');
    btn.type = 'button'; btn.setAttribute('aria-current', option.id === selectedId);
    btn.append(node('span', option.title), node('small', dateText(option.date) + ' · ' + option.start));
    btn.onclick = () => selectWalk(option.id);
    list.append(btn);
    const item = node('option', dateText(option.date) + ' · ' + option.start + ' · ' + option.title);
    item.value = option.id;
    picker.append(item);
  }
  picker.value = selectedId || '';
  $('#sections').hidden = !saved; $('#invite-box').hidden = !saved; $('#delete-walk').hidden = !saved;
  $('#backup').disabled = !state.walks.length;
  $('#walk-title').textContent = walk?.title || 'Plan a walk';
  $('#walk-context').textContent = saved ? 'Selected walk' : 'Walk details';
  $('#walk-subtitle').textContent = saved ? dateText(walk.date) + ' · ' + walk.start + '–' + walk.end + ' HKT' : 'Start with the date and meeting point.';
  $('#walk-form').reset(); $('#walk-form').elements.end.setCustomValidity('');
  if (walk) {
    setFields($('#walk-form'),walk); setFields($('#route-form'),walk.booking); setFields($('#record-form'),walk.record);
    const url = makeInvite(walk); $('#invite-url').value = url; $('#preview-invite').href = url;
    $('#share-invite').hidden = !shareSupported({url});
    renderRoster();
  }
  showPanel(saved ? panel : 'details');
}
const titleCase = s => s.charAt(0).toUpperCase() + s.slice(1);
function selectFor(labelText, choices, value, onChange) {
  const label = node('label', labelText), select = node('select');
  for (const choice of choices) {
    const option = node('option', titleCase(choice)); option.value = choice; select.append(option);
  }
  select.value = value; select.addEventListener('change', () => onChange(select.value)); label.append(select);
  return label;
}
function renderRoster() {
  const walk = current();
  if (!walk) return;
  const roster = $('#roster'), attendance = $('#attendance');
  roster.replaceChildren(); attendance.replaceChildren();
  $('#export-csv').disabled = !walk.people.length;
  if (!walk.people.length) {
    roster.append(node('p','No applications yet. Share the invitation from Details to open registration.','empty'));
    attendance.append(node('p','Import applications to start an attendance list.','empty'));
    return;
  }
  const applications = node('div',undefined,'people'), records = node('div',undefined,'people');
  roster.append(node('p',walk.people.length + (walk.people.length === 1 ? ' application' : ' applications'),'tally'), applications);
  const attending = walk.people.filter(p => p.decision === 'accepted' || p.attendance !== 'unmarked');
  const present = attending.filter(p => p.attendance === 'present').length;
  attendance.append(node('p',present + ' marked present · ' + attending.length + ' on attendance list','tally'),records);
  if (!attending.length) records.append(node('p','Accept an application to add that person to the attendance list.','empty'));
  function updatePerson(id, key, value) {
    updateWalk(w => { w.people.find(p => p.id === id)[key] = value; }, () => {
      renderRoster();
      const target = Array.from(document.querySelectorAll('select[data-person]')).find(e => e.dataset.person === id && e.dataset.field === key);
      target?.focus({preventScroll:true}); tell('Register saved.');
    });
  }
  for (const person of walk.people) {
    const row = node('div',undefined,'person'), info = node('div');
    const email = node('a',person.email); email.href = mail(person.email, 'Walking Circles · ' + walk.title, '');
    const contact = node('small'); contact.append(email);
    info.append(node('strong',person.name),node('small',titleCase(person.role)),contact);
    if (person.preference) info.append(node('p','Preferred walk: ' + person.preference));
    if (person.experience) info.append(node('p',person.experience));
    const rm = node('button','Remove application','quiet danger'); rm.type = 'button';
    rm.onclick = () => { if (confirm('Remove this application and its attendance entry?')) updateWalk(w => {w.people = w.people.filter(p => p.id !== person.id);},() => {renderRoster(); tell('Application removed.');}); };
    info.append(rm); row.append(info);
    const decision = selectFor('Decision',DECISIONS,person.decision,val => updatePerson(person.id,'decision',val));
    const ds = decision.querySelector('select'); ds.dataset.person = person.id; ds.dataset.field = 'decision'; ds.setAttribute('aria-label','Decision for ' + person.name);
    row.append(decision); applications.append(row);
    if (person.decision !== 'accepted' && person.attendance === 'unmarked') continue;
    const entry = node('div',undefined,'person'), name = node('div');
    name.append(node('strong',person.name),node('small',titleCase(person.role)));
    const result = selectFor('Attendance',ATTENDANCE,person.attendance,val => updatePerson(person.id,'attendance',val));
    const as = result.querySelector('select'); as.dataset.person = person.id; as.dataset.field = 'attendance'; as.setAttribute('aria-label','Attendance for ' + person.name);
    entry.append(name, result); records.append(entry);
  }
}
function renderJoin() {
  const summary = $('#join-summary'); summary.replaceChildren();
  $('#preference-label').hidden = !!invitation;
  if (!invitation) {
    $('#join-title').textContent = 'Open application';
    summary.append(node('p','Use an invitation link for a specific walk, or send a general application to the Walking Circles organizer you know.'));
    return;
  }
  $('#join-title').textContent = invitation.title;
  const details = node('dl');
  const rows = [['Date',dateText(invitation.date)],['Time',invitation.start+'–'+invitation.end+' HKT'],['Meet at',invitation.meeting],['Route',invitation.routeName]];
  if (invitation.reply) rows.push(['Organizer email',invitation.reply]);
  for (const [label, value] of rows) details.append(node('dt',label),node('dd',value));
  summary.append(details);
}

$('#walk-picker').onchange = ev => selectWalk(ev.currentTarget.value);
$('#device-backup').open = Boolean(window.matchMedia?.('(min-width: 781px)').matches);
$('#manage-nav').onclick = () => showView('manage');
$('#join-nav').onclick = () => showView('join');
$('#new-walk').onclick = () => {
  selectedId = null; panel = 'details'; renderWalk(); $('#walk-form').elements.title.focus();
};
for (const btn of $$('[data-panel]')) btn.onclick = () => showPanel(btn.dataset.panel);
const walkForm = $('#walk-form');
for (const field of [walkForm.elements.start, walkForm.elements.end]) field.oninput = () => walkForm.elements.end.setCustomValidity('');
walkForm.onsubmit = ev => {
  ev.preventDefault();
  const raw = serial(walkForm);
  if (raw.end <= raw.start) {
    walkForm.elements.end.setCustomValidity('Choose an end time after the start time.');
    walkForm.elements.end.reportValidity(); return;
  }
  const id = selectedId || freshId();
  let details;
  try { details = publicDetails({...raw,id}); } catch (error) { tell(error.message,true); return; }
  change(next => {
    const existing = next.walks.find(w => w.id === id);
    if (existing) Object.assign(existing,details);
    else next.walks.push(normalizeWalk({...details,people:[]}));
  }, () => { selectedId = id; renderWalk(); tell('Walk saved. Your invitation link is ready.'); });
};
function shareSupported(payload) {
  const browser = window.navigator;
  if (!browser || typeof browser.share !== 'function') return false;
  try {
    return typeof browser.canShare === 'function' ? browser.canShare(payload) : !payload.files;
  } catch {
    return false;
  }
}
async function share(payload, fallback) {
  try { await window.navigator.share(payload); }
  catch (error) {
    if (error?.name !== 'AbortError') tell(fallback, true);
  }
}
$('#share-invite').onclick = () => share({url: $('#invite-url').value}, 'Sharing is unavailable. Use Copy link to send the invitation.');
$('#copy-invite').onclick = async () => {
  const input = $('#invite-url');
  try { await navigator.clipboard.writeText(input.value); tell('Invitation link copied.'); }
  catch { input.focus(); input.select(); tell('The invitation link is selected. Use your device’s Copy command.'); }
};
$('#delete-walk').onclick = () => {
  const walk = current();
  if (!walk || !confirm('Delete this walk, its register and its booking record from this browser?')) return;
  change(next => { next.walks = next.walks.filter(w => w.id !== walk.id); },() => {
    selectedId = state.walks[0]?.id || null; panel = 'details'; renderWalk(); tell('Walk deleted.');
  });
};
$('#route-form').onsubmit = ev => {
  ev.preventDefault();
  const data = serial(ev.currentTarget);
  updateWalk(w => { w.booking = {status:member(data.status,BOOKING),contact:clean(data.contact,120),email:clean(data.email,160),reference:clean(data.reference,1000)}; },() => tell('Booking details saved.'));
};
$('#booking-email').onclick = () => {
  const walk = current(), form = $('#route-form');
  if (!walk || !form.reportValidity()) return;
  const {contact,email} = serial(form);
  const text = 'Hello' + (contact ? ' ' + contact : '') + ',\n\nCould you confirm whether we can use ' + walk.routeName +
    ' for our Walking Circles session on ' + dateText(walk.date) + ', ' + walk.start + '–' + walk.end + ' HKT? We plan to meet at ' + walk.meeting +
    '. Please let us know if a reservation, permit or change of route is needed.\n\nThank you,\nWalking Circles';
  const link = node('a'); link.href = mail(email,'Route request · ' + walk.title,text); document.body.append(link); link.click(); link.remove();
  tell('Send the draft through your email app, then update the booking status here.');
};
$('#record-form').onsubmit = ev => {
  ev.preventDefault();
  const data = serial(ev.currentTarget);
  updateWalk(w => {w.record = {status:member(data.status,SESSION),notes:clean(data.notes,3500)};},() => tell('Walk record saved.'));
};
$('#backup').onclick = () => {
  if (!state.walks.length) return;
  download('walking-circles-backup.json',{type:BACKUP_TYPE,version:VERSION,walks:state.walks});
};
$('#restore').onclick = () => $('#backup-file').click();
$('#backup-file').onchange = async ev => {
  const input = ev.currentTarget, file = input.files[0]; input.value = '';
  if (!file) return;
  try {
    if (file.size > 10 * 1024 * 1024) throw Error('Choose a backup smaller than 10 MB.');
    const data = JSON.parse(await file.text());
    if (data.type !== BACKUP_TYPE || data.version !== VERSION || !Array.isArray(data.walks) || data.walks.length > 1500) throw Error('Choose a Walking Circles backup file.');
    const walks = data.walks.map(normalizeWalk);
    let added = 0;
    change(next => {
      const ids = new Set(next.walks.map(w => w.id));
      for (const walk of walks) if (!ids.has(walk.id)) {
        next.walks.push(walk); ids.add(walk.id); added++;
      }
    },() => {
      if (!current()) selectedId = state.walks[0]?.id || null;
      renderWalk(); tell(added + ' walks imported. ' + (walks.length-added) + ' already on this device.');
    });
  } catch (error) { tell('Backup import failed. ' + error.message,true); }
};
$('#import-app').onclick = () => $('#app-files').click();
$('#app-files').onchange = async ev => {
  const input = ev.currentTarget, files = Array.from(input.files), targetId = selectedId;
  input.value = '';
  if (!files.length || !targetId) return;
  const valid = [];
  let unreadable = 0;
  for (const file of files) {
    try {
      if (file.size > 32 * 1024) throw Error();
      valid.push(normalizeApplication(JSON.parse(await file.text())));
    } catch { unreadable++; }
  }
  let result;
  updateWalk(walk => { result = mergeApplicants(walk,valid); },() => {
    renderRoster();
    const notes = [result.added + ' added'];
    if (result.duplicate) notes.push(result.duplicate + ' duplicate');
    if (result.mismatched) notes.push(result.mismatched + ' for another walk');
    if (unreadable) notes.push(unreadable + ' invalid file(s)');
    tell('Import results: ' + notes.join(' · '), Boolean(result.mismatched || unreadable));
  },targetId);
};
$('#export-csv').onclick = () => {
  const walk = current();
  if (!walk || !walk.people.length) return;
  const columns = ['Walk','Date','Name','Email','Role','Decision','Attendance'];
  const rows = walk.people.map(p => [walk.title,walk.date,p.name,p.email,p.role,p.decision,p.attendance]);
  download('walk-register-' + walk.date + '.csv', csv([columns,...rows]),'text/csv;charset=utf-8');
};
const joinForm = $('#join-form');
const defaultSendHelp = $('#send-help').textContent;
const applicationName = app => 'walk-application-' + app.id.slice(0, 8) + '.json';
let sharedFile = null;
function configureApplicationSharing(app) {
  sharedFile = null;
  if (typeof window.File === 'function' && typeof window.navigator?.canShare === 'function') {
    const file = new window.File([JSON.stringify(app, null, 2)], applicationName(app), {type: 'application/json'});
    if (shareSupported({files: [file]})) sharedFile = file;
  }
  $('#share-app').hidden = !sharedFile;
  $('#send-help').textContent = sharedFile ? 'Share the application file privately with the organizer, or download it and attach it to an email. They will confirm your place directly.' : defaultSendHelp;
}
$('#share-app').onclick = () => {
  if (prepared && sharedFile) return share({files: [sharedFile]}, 'Sharing is unavailable. Download the application and attach it to a private message or email.');
};
joinForm.oninput = () => {
  $('#experience-label').hidden = joinForm.elements.role.value !== 'facilitator';
  prepared = null; sharedFile = null; $('#application-ready').hidden = true;
};
joinForm.onsubmit = ev => {
  ev.preventDefault();
  const raw = serial(joinForm);
  try {
    prepared = normalizeApplication({...raw,id:freshId(),walkId:invitation?.id || null,type:APP_TYPE,version:VERSION,preference:invitation?'':raw.preference});
    const subject = 'Walking Circles ' + (prepared.role === 'facilitator' ? 'facilitator application' : 'resident registration') + (invitation ? ' · ' + invitation.title : '');
    const message = 'Hello,\n\nI would like to ' + (prepared.role === 'facilitator' ? 'apply as a peer facilitator' : 'register as a resident') +
      (invitation ? ' for ' + invitation.title : ' for a Walking Circles session') + '. My application file is attached. Please confirm the next steps.\n\nThank you,\n' + prepared.name;
    $('#send-app').href = mail(invitation?.reply || '', subject, message);
    configureApplicationSharing(prepared);
    $('#application-ready').hidden = false; $('#application-ready').focus(); tell('Application ready to send.');
  } catch (error) { tell(error.message,true); }
};
$('#download-app').onclick = () => {
  if (prepared) download(applicationName(prepared),prepared);
};
$('#clear-app').onclick = () => {
  prepared = null; sharedFile = null;
  joinForm.reset();
  $('#experience-label').hidden = true;
  $('#application-ready').hidden = true;
  $('#send-app').removeAttribute('href');
  joinForm.elements.name.focus();
  tell('Application details cleared from this form.');
};
const initialFragment = new URLSearchParams(location.hash.slice(1));
window.addEventListener('hashchange', () => {
  const next = new URLSearchParams(location.hash.slice(1));
  if (['invite', 'k'].some(key => next.get(key) !== initialFragment.get(key))) location.reload();
});
function start() {
  try { state = readState(); } catch { storageBlocked = true; tell('Local records are unavailable. Open this page in a browser that allows local storage to save walks.',true); }
  let invalid = false;
  try { invitation = readInvite(location.hash); } catch { invalid = true; }
  selectedId = state.walks[0]?.id || null;
  renderWalk(); renderJoin();
  if (invalid) {
    $('#join-title').textContent = 'Invitation unavailable';
    $('#join-summary').replaceChildren(node('p','Ask the organizer for a fresh invitation, or apply using this general form.'));
  }
  const params = new URLSearchParams(location.search);
  showView(invitation || invalid || params.get('view') === 'join' ? 'join' : 'manage');
}
start();
