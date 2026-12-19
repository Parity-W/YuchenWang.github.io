(() => {
  'use strict';

  const trigger = document.querySelector('#habit-book-trigger');
  if (!trigger || document.querySelector('#habit-book-dialog')) return;

  const english = document.documentElement.lang.toLowerCase().startsWith('en');
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const text = english ? {
    corner: 'A quiet corner', title: 'Daily habits', password: 'Password:',
    hint: 'YYYYMMDD', enter: 'Open the book', cancel: 'Cancel',
    error: 'That date does not match. Please try again.', close: 'Close the book',
    previous: 'Previous page', next: 'Next page', previousShort: 'Back', nextShort: 'Next',
    instructions: 'Swipe sideways to turn a page. Scroll up or down to read.',
    coverTitle: 'The 7 Habits of Highly Effective People', author: 'Stephen R. Covey',
    notes: 'A personal reading notebook', reflection: 'A question for today',
    coverAlt: 'Cover of The 7 Habits of Highly Effective People by Stephen R. Covey',
    page: (n, title) => `Page ${n} of 8: ${title}`
  } : {
    corner: '一处安静的树洞', title: '每日习惯', password: '密码：',
    hint: 'YYYYMMDD', enter: '打开书页', cancel: '取消',
    error: '日期不匹配，请再试一次。', close: '关闭书页',
    previous: '上一页', next: '下一页', previousShort: '上一页', nextShort: '下一页',
    instructions: '左右滑动翻页，上下滑动阅读。',
    coverTitle: '高效能人士的七个习惯', author: '史蒂芬·柯维',
    notes: '我的阅读手记', reflection: '今天问自己',
    coverAlt: '《高效能人士的七个习惯》书封，作者史蒂芬·柯维',
    page: (n, title) => `第 ${n} 页，共 8 页：${title}`
  };

  // These are personal reminders, not extracts from the book.
  const habits = [
    {
      cn: '积极主动', en: 'Be proactive',
      zhBody: '环境会影响我，但回应由我选择。先停一下，再决定下一步。',
      enBody: 'I can pause and choose how I respond to what happens around me. What I do next is up to me.',
      zhQuestion: '今天，我能主动改变哪一件小事？',
      enQuestion: 'What small thing can I act on today?'
    },
    {
      cn: '以终为始', en: 'Begin with the end in mind',
      zhBody: '先想清楚我要成为什么样的人，再安排今天。让价值观成为内在的支点。',
      enBody: 'Begin with the person I want to become, then plan today. Let my values be a steady inner compass.',
      zhWords: ['安全感', '自我方向', '智慧', '力量'],
      enWords: ['Security', 'Direction', 'Wisdom', 'Strength'],
      zhQuestion: '今天的选择，会把我带向哪里？',
      enQuestion: 'Where will today’s choices take me?'
    },
    {
      cn: '要事第一', en: 'Put first things first',
      zhBody: '把重要的事放进日程，再让琐事寻找空隙。每天留一段不被打断的专注时间。',
      enBody: 'Give important work a place in my day before the small tasks fill it. Protect one stretch of focused time.',
      zhQuestion: '今天最值得先完成的是什么？',
      enQuestion: 'What deserves my attention first today?'
    },
    {
      cn: '双赢思维', en: 'Think win–win',
      zhBody: '寻找彼此都能受益的方案。清楚表达需要，也为对方保留尊重与空间。',
      enBody: 'Look for an outcome that helps both of us. Be clear about my needs and make room for the other person’s.',
      zhQuestion: '怎样让彼此都向前一步？',
      enQuestion: 'How can we both move forward?'
    },
    {
      cn: '知彼解己', en: 'Seek first to understand, then to be understood',
      zhBody: '先听懂对方，再解释自己。少准备一句反驳，多问一句澄清。',
      enBody: 'Listen to understand before explaining myself. Prepare one less rebuttal and ask one more clarifying question.',
      zhQuestion: '我真正听懂了什么？',
      enQuestion: 'What have I really understood?'
    },
    {
      cn: '统合综效', en: 'Synergize',
      zhBody: '让不同的经验补足彼此。一起寻找，比各自答案更好的第三种可能。',
      enBody: 'Let different experiences complement each other. Work together to find a possibility neither of us saw alone.',
      zhQuestion: '哪一种不同观点值得我认真考虑？',
      enQuestion: 'Which different perspective deserves a closer look?'
    },
    {
      cn: '不断更新', en: 'Sharpen the saw',
      zhBody: '照顾身体，安顿情绪，持续学习，维系关系。休息与成长，都是长期前行的一部分。',
      enBody: 'Care for my body, emotions, learning and relationships. Rest and growth both belong in a life I can sustain.',
      zhQuestion: '今天，我怎样为自己补充能量？',
      enQuestion: 'How will I renew my energy today?'
    }
  ];

  const arrow = direction => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${direction < 0 ? 'M14 6l-6 6 6 6' : 'M10 6l6 6-6 6'}"/></svg>`;
  const gate = document.createElement('dialog');
  gate.id = 'habit-password-dialog';
  gate.className = 'habit-password-dialog';
  gate.setAttribute('aria-labelledby', 'habit-password-title');
  gate.innerHTML = `
    <div class="habit-tree-scene" aria-hidden="true">
      <span class="habit-tree-halo"></span><span class="habit-tree-leaf leaf-one"></span>
      <span class="habit-tree-leaf leaf-two"></span><span class="habit-tree-trunk"><span class="habit-tree-hole"></span></span>
    </div>
    <p class="habit-gate-kicker">${text.corner}</p>
    <h2 id="habit-password-title">${text.title}</h2>
    <form id="habit-password-form" novalidate>
      <label for="habit-password-input">${text.password}</label>
      <input id="habit-password-input" name="habit-date" type="password" inputmode="numeric" autocomplete="off" enterkeyhint="go" maxlength="8" aria-describedby="habit-password-hint habit-password-error" required>
      <p id="habit-password-hint">${text.hint}</p>
      <p id="habit-password-error" role="alert" aria-live="polite"></p>
      <div class="habit-gate-actions"><button id="habit-password-cancel" type="button">${text.cancel}</button><button class="habit-primary" type="submit">${text.enter}</button></div>
    </form>`;

  const book = document.createElement('dialog');
  book.id = 'habit-book-dialog';
  book.className = 'habit-book-dialog';
  book.setAttribute('aria-labelledby', 'habit-book-title');
  const cover = `
    <section class="habit-book-page habit-cover-page is-current" data-page="1" aria-label="${text.page(1, text.coverTitle)}">
      <div class="habit-book-sheet"><div class="habit-cover-art">
        <img class="habit-cover-image" src="../img/habits-cover-${english ? 'en' : 'cn'}.jpg" alt="${text.coverAlt}" width="${english ? '472' : '520'}" height="720" loading="lazy" decoding="async" draggable="false">
        <div class="habit-cover-fallback" hidden><span class="habit-cover-seven" aria-hidden="true">7</span><h3>${text.coverTitle}</h3><p>${text.author}</p></div>
      </div></div>
    </section>`;
  const leaves = habits.map((habit, i) => {
    const title = english ? habit.en : habit.cn;
    const words = english ? habit.enWords : habit.zhWords;
    return `<section class="habit-book-page" data-page="${i + 2}" aria-label="${text.page(i + 2, title)}" aria-hidden="true" inert>
      <div class="habit-book-sheet"><div class="habit-page-content">
        <p class="habit-page-kicker">${english ? 'Habit' : '习惯'} <span>${i + 1}</span></p>
        <div class="habit-page-rule" aria-hidden="true"></div>
        <h3 lang="${english ? 'en' : 'zh-CN'}">${title}</h3>
          <p class="habit-page-body">${english ? habit.enBody : habit.zhBody}</p>
        ${words ? `<ul class="habit-keywords">${words.map(word => `<li>${word}</li>`).join('')}</ul>` : ''}
        <div class="habit-reflection"><p>${text.reflection}</p><p>${english ? habit.enQuestion : habit.zhQuestion}</p></div>
      </div></div>
    </section>`;
  }).join('');
  book.innerHTML = `
    <header class="habit-book-header"><div><h2 id="habit-book-title">${text.notes}</h2></div><button id="habit-book-close" type="button" aria-label="${text.close}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button></header>
    <div class="habit-book-stage"><div id="habit-book-pages" class="habit-book-pages" aria-busy="false">${cover}${leaves}</div></div>
    <footer class="habit-book-footer"><nav class="habit-book-navigation" aria-label="${text.title}"><button id="habit-book-prev" type="button" aria-label="${text.previous}" disabled>${arrow(-1)}<span>${text.previousShort}</span></button><p id="habit-book-counter" aria-hidden="true"><strong>01</strong><span>/ 08</span></p><button id="habit-book-next" type="button" aria-label="${text.next}"><span>${text.nextShort}</span>${arrow(1)}</button></nav><p class="habit-book-instructions">${text.instructions}</p><p id="habit-book-status" class="habit-sr-only" role="status" aria-live="polite" aria-atomic="true"></p></footer>`;

  document.body.append(gate, book);
  trigger.setAttribute('aria-controls', gate.id);
  trigger.setAttribute('aria-haspopup', 'dialog');

  const input = gate.querySelector('#habit-password-input');
  const form = gate.querySelector('#habit-password-form');
  const error = gate.querySelector('#habit-password-error');
  const close = book.querySelector('#habit-book-close');
  const previous = book.querySelector('#habit-book-prev');
  const next = book.querySelector('#habit-book-next');
  const pagesRegion = book.querySelector('#habit-book-pages');
  const pages = [...book.querySelectorAll('.habit-book-page')];
  const counter = book.querySelector('#habit-book-counter strong');
  const status = book.querySelector('#habit-book-status');
  let index = 0;
  let introTimer = 0;
  let turnTimer = 0;
  let turn = null;
  let pointer = null;
  let handingOff = false;
  let namePointer = null;
  let lastNameTap = null;

  const coverImage = book.querySelector('.habit-cover-image');
  function coverFallback() {
    coverImage.hidden = true;
    book.querySelector('.habit-cover-fallback').hidden = false;
  }
  coverImage.addEventListener('error', coverFallback);
  if (coverImage.complete && coverImage.naturalWidth === 0) coverFallback();

  function restorePage() {
    document.documentElement.classList.remove('habit-book-open');
    requestAnimationFrame(() => trigger.focus({ preventScroll: true }));
  }

  function openGate() {
    if (gate.open || book.open || document.querySelector('dialog[open]')) return;
    input.value = '';
    input.removeAttribute('aria-invalid');
    error.textContent = '';
    document.documentElement.classList.add('habit-book-open');
    namePointer = null;
    lastNameTap = null;
    gate.classList.toggle('is-arriving', !motion.matches);
    form.inert = !motion.matches;
    input.disabled = !motion.matches;
    coverImage.loading = 'eager';
    gate.showModal();
    const finish = () => {
      introTimer = 0;
      gate.classList.remove('is-arriving');
      form.inert = false;
      input.disabled = false;
      if (gate.open) input.focus({ preventScroll: true });
    };
    if (motion.matches) finish();
    else introTimer = window.setTimeout(finish, 700);
  }

  function localDatePassword() {
    const today = new Date();
    return String(today.getFullYear()) + String(today.getMonth() + 1).padStart(2, '0') + String(today.getDate()).padStart(2, '0');
  }

  function controls() {
    previous.disabled = index === 0;
    next.disabled = index === pages.length - 1;
    [previous, next].forEach(button => {
      if (turn) button.setAttribute('aria-disabled', 'true');
      else button.removeAttribute('aria-disabled');
    });
    pagesRegion.setAttribute('aria-busy', String(Boolean(turn)));
    pagesRegion.dataset.phase = turn ? 'turning' : 'idle';
    counter.textContent = String(index + 1).padStart(2, '0');
  }

  function settle(destination = index) {
    const focused = document.activeElement;
    clearTimeout(turnTimer);
    turnTimer = 0;
    index = destination;
    turn = null;
    pages.forEach((page, i) => {
      page.classList.remove('is-under', 'is-turning-forward', 'is-turning-backward');
      page.classList.toggle('is-current', i === index);
      page.setAttribute('aria-hidden', String(i !== index));
      page.inert = i !== index;
    });
    controls();
    status.textContent = pages[index].getAttribute('aria-label');
    if (focused === previous && previous.disabled) next.focus({ preventScroll: true });
    if (focused === next && next.disabled) previous.focus({ preventScroll: true });
  }

  function goTo(destination) {
    if (!book.open || turn || destination < 0 || destination >= pages.length || destination === index) return;
    const from = pages[index];
    const to = pages[destination];
    to.querySelector('.habit-book-sheet').scrollTop = 0;
    if (motion.matches) {
      settle(destination);
      return;
    }
    turn = { destination };
    controls();
    to.classList.add('is-under');
    if (destination > index) from.classList.add('is-turning-forward');
    else to.classList.add('is-turning-backward');
    // A fixed fallback also completes a turn when animation events are suspended.
    turnTimer = window.setTimeout(() => settle(destination), 520);
  }

  trigger.addEventListener('dblclick', event => {
    event.preventDefault();
    openGate();
  });
  // A native button's keyboard/assistive-technology activation has no click count.
  trigger.addEventListener('click', event => {
    if (event.detail === 0) openGate();
  });
  trigger.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.pointerType === 'mouse') return;
    namePointer = { id: event.pointerId, x: event.clientX, y: event.clientY, time: event.timeStamp };
  });
  trigger.addEventListener('pointermove', event => {
    if (namePointer && namePointer.id === event.pointerId && Math.hypot(event.clientX - namePointer.x, event.clientY - namePointer.y) > 24) {
      namePointer = null;
      lastNameTap = null;
    }
  });
  trigger.addEventListener('pointercancel', () => {
    namePointer = null;
    lastNameTap = null;
  });
  trigger.addEventListener('pointerup', event => {
    if (!namePointer || namePointer.id !== event.pointerId) return;
    const start = namePointer;
    namePointer = null;
    if (event.timeStamp - start.time > 500 || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 24) {
      lastNameTap = null;
      return;
    }
    if (lastNameTap && event.timeStamp - lastNameTap.time <= 400 && Math.hypot(event.clientX - lastNameTap.x, event.clientY - lastNameTap.y) <= 24) {
      event.preventDefault();
      openGate();
      return;
    }
    lastNameTap = { x: event.clientX, y: event.clientY, time: event.timeStamp };
  });
  // Keep the opening tap from also clicking a control in the dialog.
  trigger.addEventListener('touchend', event => {
    if (gate.open && event.cancelable) event.preventDefault();
  }, { passive: false });
  gate.querySelector('#habit-password-cancel').addEventListener('click', () => gate.close());
  gate.addEventListener('close', () => {
    clearTimeout(introTimer);
    introTimer = 0;
    gate.classList.remove('is-arriving');
    form.inert = false;
    input.disabled = false;
    input.value = '';
    if (handingOff) handingOff = false;
    else restorePage();
  });
  input.addEventListener('input', () => {
    input.removeAttribute('aria-invalid');
    error.textContent = '';
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (input.value !== localDatePassword()) {
      error.textContent = text.error;
      input.setAttribute('aria-invalid', 'true');
      input.focus();
      input.select();
      return;
    }
    handingOff = true;
    gate.close();
    settle(0);
    pages[0].querySelector('.habit-book-sheet').scrollTop = 0;
    book.showModal();
    close.focus({ preventScroll: true });
  });

  close.addEventListener('click', () => book.close());
  book.addEventListener('close', () => {
    pointer = null;
    settle();
    restorePage();
  });
  previous.addEventListener('click', () => goTo(index - 1));
  next.addEventListener('click', () => goTo(index + 1));
  book.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const targets = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: pages.length - 1 };
    if (Object.prototype.hasOwnProperty.call(targets, event.key)) {
      event.preventDefault();
      goTo(targets[event.key]);
    }
  });

  // Vertical movement belongs to reading/scrolling, never to a page turn.
  pagesRegion.addEventListener('pointerdown', event => {
    if (!event.isPrimary || (event.pointerType === 'mouse' && event.button !== 0) || turn || pointer) return;
    if (!pages[index].contains(event.target)) return;
    pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, time: event.timeStamp, vertical: false };
    try { pagesRegion.setPointerCapture(event.pointerId); } catch (_) { /* Capture is optional. */ }
  });
  pagesRegion.addEventListener('pointermove', event => {
    if (!pointer || pointer.id !== event.pointerId) return;
    const dx = Math.abs(event.clientX - pointer.x);
    const dy = Math.abs(event.clientY - pointer.y);
    if (dy > 12 && dy > dx * 1.1) pointer.vertical = true;
  });
  pagesRegion.addEventListener('pointerup', event => {
    if (!pointer || pointer.id !== event.pointerId) return;
    const start = pointer;
    pointer = null;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    const elapsed = event.timeStamp - start.time;
    if (start.vertical || elapsed > 1000 || Math.abs(dy) > Math.abs(dx) * 0.7 + 8) return;
    if (Math.abs(dx) >= 45) {
      goTo(index + (dx < 0 ? 1 : -1));
      return;
    }
    if (Math.hypot(dx, dy) < 10 && elapsed < 450 && !String(window.getSelection()).trim()) {
      const rect = pagesRegion.getBoundingClientRect();
      const position = (event.clientX - rect.left) / rect.width;
      if (position > 0.82) goTo(index + 1);
      else if (position < 0.18) goTo(index - 1);
    }
  });
  const cancelPointer = () => { pointer = null; };
  pagesRegion.addEventListener('pointercancel', cancelPointer);
  pagesRegion.addEventListener('lostpointercapture', cancelPointer);
  window.addEventListener('blur', cancelPointer);
  const motionChanged = () => {
    if (!motion.matches) return;
    if (introTimer) {
      clearTimeout(introTimer);
      introTimer = 0;
      gate.classList.remove('is-arriving');
      form.inert = false;
      input.disabled = false;
      if (gate.open) input.focus({ preventScroll: true });
    }
    if (turn) settle(turn.destination);
  };
  if (motion.addEventListener) motion.addEventListener('change', motionChanged);
  else motion.addListener(motionChanged);
  controls();
})();
