const hour = 60 * 60 * 1000;
const api = 'https://codex-resets.com/api/v1/status';
const backup = 'https://raw.githubusercontent.com/Parity-W/YuchenWang.github.io/codex-resets/latest.json';
const profile = 'https://x.com/thsottiaux';

function validTime(value) {
  return typeof value === 'string' && /(?:Z|[+-]\d\d:\d\d)$/.test(value) && Number.isFinite(Date.parse(value));
}

// Ignore predictions, community observations and any other account.
export function getNotice({ data }) {
  for (const post of [data.scheduled_reset, data.latest_reset]) {
    if (!post || post.source?.type !== 'x_post' || post.source.author !== 'thsottiaux') continue;
    if (!/^\d{15,22}$/.test(post.id) || post.source.url !== profile + '/status/' + post.id) continue;
    if (!validTime(post.announced_at) || !['regular', 'banked'].includes(post.reset_type)) continue;

    const scheduled = post === data.scheduled_reset;
    const target = scheduled ? post.scheduled_for : null;
    if (scheduled && (post.status !== 'scheduled' || (target !== null && !validTime(target)))) continue;
    const deadline = /\b(by|before|no later than)\b/i.test(post.text);
    const approximate = /\b(around|about|roughly|approximately)\b/i.test(post.text);
    return {
      id: post.id, banked: post.reset_type === 'banked', announced: post.announced_at,
      scheduled, target, suffix: target ? (deadline ? ' 前' : approximate ? ' 左右' : '') : ''
    };
  }
  throw new Error('No attributable Tibo reset announcement');
}

export async function fetchNotice() {
  const response = await readJSON(api);
  const generated = response.meta?.generated_at;
  if (!validTime(generated) || Math.abs(Date.now() - Date.parse(generated)) > 2 * hour) {
    throw new Error('Stale Codex Resets response');
  }
  return getNotice(response);
}

async function readJSON(url) {
  const res = await fetch(url, {
    cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(8000)
  });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}

export function displayNotice(notice, now = Date.now()) {
  const { target, announced, scheduled, banked, suffix } = notice;
  const time = target || announced;
  const kind = banked ? '备用重置' : '重置';
  let label = '最近' + kind + '公告';
  if (scheduled) {
    label = !target ? kind + '时间待定' :
      Date.parse(target) <= now ? '原定时间 · 待确认' : '下次' + kind;
  }
  function format(timeZone) {
    const parts = new Intl.DateTimeFormat('zh-CN', {
      timeZone, month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    });
    return parts.format(new Date(time)) + suffix;
  }
  return { label, time, beijing: format('Asia/Shanghai'), eastern: format('America/New_York') };
}

function track() {
  const byId = id => document.getElementById('reset-' + id);
  let current, cached, timeout, lastCheck = 0;

  function render() {
    clearTimeout(timeout);
    if (!current) {
      byId('status').textContent = '暂时无法获取';
      byId('note').textContent = '请查看 Tibo 的 X 主页';
      return;
    }
    const view = displayNotice(current);
    byId('status').textContent = view.label;
    for (const zone of ['beijing', 'eastern']) {
      byId(zone).dateTime = view.time;
      byId(zone).textContent = view[zone];
    }
    byId('post').href = profile + '/status/' + current.id;
    byId('post').textContent = 'Tibo 的 X 原帖 ↗';
    byId('note').textContent = (current.target ? '' : '所示为发帖时间 · ') +
      (cached ? '更新失败，显示缓存' : '每小时检查');

    // Passing a deadline is not confirmation that a reset happened.
    const remaining = Date.parse(current.target) - Date.now();
    if (remaining > 0 && remaining <= hour) timeout = setTimeout(render, remaining + 50);
  }

  async function refresh() {
    lastCheck = Date.now();
    try {
      current = await fetchNotice();
      cached = false;
    } catch {
      cached = true;
      try {
        const saved = await readJSON(backup);
        if (/^\d{15,22}$/.test(saved.id) && validTime(saved.announced) &&
            (!saved.target || validTime(saved.target)) &&
            (!current || Date.parse(saved.announced) > Date.parse(current.announced))) current = saved;
      } catch { /* Keep the last good announcement while offline. */ }
    }
    render();
  }

  refresh();
  setInterval(refresh, hour);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - lastCheck >= hour) refresh();
  });
}

if (typeof document !== 'undefined') track();
