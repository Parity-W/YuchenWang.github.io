import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getNotice, displayNotice } from '../js/codex-resets.mjs';

const post = {
  id: '2136595292728484104', reset_type: 'regular', announced_at: '2026-12-25T22:49:48.000Z',
  source: { type: 'x_post', author: 'thsottiaux', url: 'https://x.com/thsottiaux/status/2136595292728484104' },
  text: 'Second reset landing tomorrow by 4pm PST.'
};
const scheduled = { ...post, status: 'scheduled', scheduled_for: '2026-12-27T00:00:00.000Z' };
const atPost = Date.parse(post.announced_at);

test('a single post can confirm one reset and announce a second deadline', () => {
  const notice = getNotice({ data: { latest_reset: post, scheduled_reset: scheduled } });
  const view = displayNotice(notice, atPost);
  assert.equal(view.beijing, '12月27日 08:00 前');
  assert.equal(view.eastern, '12月26日 19:00 前');
  assert.match(displayNotice(notice, Date.parse(scheduled.scheduled_for)).label, /待确认/);
});

test('Eastern daylight saving and midnight are local to the target date', () => {
  const next = { ...scheduled, text: 'Reset at 9am PT', scheduled_for: '2027-07-10T16:00:00Z' };
  const view = displayNotice(getNotice({ data: { scheduled_reset: next } }), atPost);
  assert.equal(view.beijing, '7月11日 00:00');
  assert.equal(view.eastern, '7月10日 12:00');
});

test('unknown reset times stay unknown, even with a forecast', () => {
  const pending = { ...scheduled, scheduled_for: null };
  const notice = getNotice({ data: { scheduled_reset: pending, active_watch: scheduled } });
  assert.equal(notice.target, null);
  assert.match(displayNotice(notice).label, /待定/);
  const latest = getNotice({ data: { latest_reset: post, active_watch: scheduled } });
  assert.equal(latest.target, null);
  assert.equal(displayNotice(latest).time, post.announced_at);
  assert.match(displayNotice(latest).label, /公告/);
});

test('exclude forecasts, observations and other accounts', () => {
  for (const source of [{ type: 'observed' }, { ...post.source, author: 'other' },
    { ...post.source, url: 'https://example.org/' }]) {
    assert.throws(() => getNotice({ data: { latest_reset: { ...post, source }, active_watch: scheduled } }));
  }
});
