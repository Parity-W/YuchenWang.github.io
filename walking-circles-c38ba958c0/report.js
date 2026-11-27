(() => {
  "use strict";
  const report = window.WALK_REPORT;
  const figures = window.WALK_GALLERY;
  const icons = {
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18m-14 4h2m3 0h2"/>',
    gallery: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
    pin: '<path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Z"/><circle cx="12" cy="10" r="2.3"/>',
    prev: '<path d="m14.5 5-7 7 7 7"/>',
    next: '<path d="m9.5 5 7 7-7 7"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>'
  };
  function icon(name) {
    return '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">' + icons[name] + '</svg>';
  }
  for (const el of document.querySelectorAll("[data-icon]")) el.innerHTML = icon(el.dataset.icon);

  const covers = ["group-a", "group-b", "group-c", "group-d"].map(id => figures.find(figure => figure.id === id));
  let coverIndex = 0;
  let coverRequest = 0;
  async function showCover(index) {
    coverIndex = (index + covers.length) % covers.length;
    const item = covers[coverIndex];
    const request = ++coverRequest;
    const photo = document.getElementById("cover-photo");
    try {
      const url = window.walkAsset ? await window.walkAsset(item.src) : item.src;
      if (request !== coverRequest) return;
      photo.src = url;
      photo.alt = item.alt;
      document.getElementById("cover-caption").textContent = item.title;
      document.getElementById("cover-position").textContent = (coverIndex + 1) + " / " + covers.length;
    } catch {
      if (request === coverRequest) document.getElementById("cover-caption").textContent = "Photo could not load. Select another group to retry.";
    }
  }
  document.getElementById("cover-prev").addEventListener("click", () => showCover(coverIndex - 1));
  document.getElementById("cover-next").addEventListener("click", () => showCover(coverIndex + 1));
  // Keep vertical scrolling and pinch zoom native while allowing a horizontal photo swipe.
  const coverPhoto = document.getElementById("cover-photo");
  let swipeOrigin;
  coverPhoto.addEventListener("touchstart", event => {
    const point = event.touches.length === 1 ? event.touches[0] : null;
    swipeOrigin = point ? { x: point.clientX, y: point.clientY } : null;
  }, { passive: true });
  coverPhoto.addEventListener("touchcancel", () => { swipeOrigin = null; }, { passive: true });
  coverPhoto.addEventListener("touchend", event => {
    const point = event.changedTouches[0];
    if (!point || !swipeOrigin) return;
    const dx = point.clientX - swipeOrigin.x;
    const dy = point.clientY - swipeOrigin.y;
    swipeOrigin = null;
    if (Math.abs(dx) >= 55 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      showCover(coverIndex + (dx < 0 ? 1 : -1));
    }
  }, { passive: true });
  showCover(0);

  for (const a of document.querySelectorAll('a[href^="#"]')) {
    a.addEventListener("click", event => {
      const target = document.getElementById(a.getAttribute("href").slice(1));
      if (!target) return;
      event.preventDefault();
      target.scrollIntoView({block:"start"});
      if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex","-1");
      target.focus({preventScroll:true});
    });
  }

  // Hash-derived values have passed the integer-only checks in report-data.js.
  const panel = document.getElementById("report-panel");
  const tabList = document.getElementById("report-tabs");
  const missing = '<p class="denominator">Open the complete report link to see these figures.</p>';

  function renderMetrics() {
    const { registration: reg, attendance: att, outcomes } = report;
    const metrics = [];
    if (reg.total !== null) metrics.push([reg.total, "Unique registrations", "Across four colleges"]);
    if (att.totals) metrics.push([att.totals.first, "First-walk residents", "Groups A, B and C"]);
    if (att.returnRate !== null) metrics.push([att.returnRate + "<span>%</span>", "Return rate", att.totals.second + " of " + att.totals.first + " came back for walk two"]);
    if (outcomes.items) metrics.push([outcomes.items[0].value + "<span>/" + outcomes.respondents + "</span>", "Satisfied respondents", "Post-walk resident survey"]);
    if (!metrics.length) return;
    document.getElementById("metric-values").innerHTML = metrics.map(([value, label, detail]) =>
      `<div class="metric"><b>${value}</b><span>${label}</span><small>${detail}</small></div>`).join("");
    document.getElementById("metrics").hidden = false;
  }
  renderMetrics();

  function walkFormat() {
    const f = report.format, baseline = report.baseline;
    const answers = baseline.items.filter(item => item.pair);
    const intro = baseline.respondents === null ? "Residents" : baseline.respondents + " residents";
    return `<h3>${f.title}</h3><p>${f.description}</p>
      <div class="meet-detail"><span><i class="icon">${icon("pin")}</i>${f.meeting}</span><span><i class="icon">${icon("clock")}</i>Meet ${f.meetTime} · Walk ${f.walkTime}</span></div>
      <div class="route-pair">${f.walks.map(w => `<div><small>${w.label}</small><b>${w.route}</b></div>`).join("")}</div>
      <p class="fine">${f.groupStatus}</p>
      <h4>${baseline.title}</h4><p class="fine">${intro} from Groups A, B and C answered a survey before the walks.</p>
      ${answers.length ? '<ul class="simple-list">' + answers.map(i => `<li><strong>${i.pair[0]} in ${i.pair[1]}</strong> ${i.label}.</li>`).join("") + "</ul>" : missing}`;
  }

  const registrationGroups = [
    ["colleges","College"],["residency","Residency"],["study","Year and level of study"],["gender","Gender"],["outreach","How residents heard"]
  ];
  function registration() {
    const reg = report.registration;
    if (reg.total === null) return `<h3>${reg.title}</h3><p>Registration covers residents across all four colleges.</p>${missing}`;
    const available = registrationGroups.filter(([key]) => reg[key]);
    return `<h3>${reg.title}</h3><p>Residents submitted ${reg.forms} forms. After removing ${reg.duplicateForms} repeat submissions, the team counted ${reg.total} individual registrants.</p>
      ${available.length ? '<div class="chart-heading"><h4><label for="breakdown">Registration breakdown</label></h4><select id="breakdown">' +
        available.map(([k,l]) => `<option value="${k}">${l}</option>`).join("") + '</select></div><div id="registration-values" aria-live="polite"></div>' : missing}`;
  }
  function showBreakdown(key) {
    const reg = report.registration, items = reg[key];
    const notes = {outreach:"Residents could name more than one way they heard about the walks.",study:"Year 1 is a year-of-study count. Undergraduate and postgraduate are levels of study."};
    document.getElementById("registration-values").innerHTML = `<div class="chart-rows">${items.map(i =>
      `<div class="chart-row"><span>${i.label}</span><span class="chart-track" aria-hidden="true"><i style="width:${reg.total ? i.value / reg.total * 100 : 0}%"></i></span><b>${i.value}</b></div>`
    ).join("")}</div><p class="denominator">${notes[key] || "Counts out of " + reg.total + " unique registrants."}</p>`;
  }
  function attendance() {
    const a = report.attendance;
    if (!a.groups) return `<h3>${a.title}</h3><p>${a.context}</p>${missing}<p class="fine">${a.groupD}</p>`;
    return `<h3>${a.title}</h3><p>${a.context}</p>
      <table class="report-table"><caption>Resident headcount by group and walk</caption>
      <thead><tr><th scope="col">Group</th><th scope="col">Walk 1</th><th scope="col">Walk 2</th></tr></thead>
      <tbody>${a.groups.map(g=>`<tr><th scope="row">${g.label}</th><td>${g.first}</td><td>${g.second}</td></tr>`).join("")}</tbody>
      <tfoot><tr><th scope="row">Groups A–C</th><td>${a.totals.first}</td><td>${a.totals.second}</td></tr></tfoot></table>
      <p class="denominator">${a.returnRate === null ? "" : a.totals.second + " of " + a.totals.first + " residents returned, a " + a.returnRate + "% return rate. "}${a.groupD}</p>`;
  }
  function responseList(section) {
    return section.items ? section.items.map(i => `<div class="feedback-item"><b>${i.value} of ${section.respondents}</b><span>${i.label}.</span></div>`).join("") : missing;
  }
  function feedback() {
    const r = report.outcomes;
    const intro = r.respondents === null ? "Residents" : r.respondents + " residents";
    return `<h3>${r.title}</h3><p>${intro} answered the post-walk survey.</p><div>${responseList(r)}</div>`;
  }
  function facilitators() {
    const f = report.facilitators;
    const applications = f.applications === null ? "" : f.applications + " people applied to facilitate. ";
    const plan = f.planned === null ? "" : "The team initially planned for " + f.planned + " facilitators. ";
    const responses = f.respondents === null ? "" : f.respondents + " facilitators completed a reflection.";
    return `<h3>${f.title}</h3><p>${report.format.training} ${plan}${applications}${responses}</p><div>${responseList(f)}</div>`;
  }
  function nextSeason() {
    const n = report.nextSeason;
    return `<h3>${n.title}</h3><p>${n.introduction}</p>
        <ul class="notes-list">${n.items.map(i => `<li><h4>${i.title}</h4><p>${i.observation}</p><p><strong>Proposed change.</strong> ${i.change}</p></li>`).join("")}</ul>`;
  }
  const sections = [
    ["format","The walks",walkFormat],["registration","Registration",registration],["attendance","Attendance",attendance],
    ["residents","Resident feedback",feedback],["facilitators","Facilitators",facilitators],["future","The next round",nextSeason]
  ];
  const sectionChoice = document.getElementById("report-section-choice");
  const phoneLayout = window.matchMedia?.("(max-width: 700px)");
  let currentSection = 0;

  function labelPanel() {
    const usesSelect = Boolean(sectionChoice && phoneLayout?.matches);
    panel.setAttribute("role", usesSelect ? "region" : "tabpanel");
    const heading = panel.firstElementChild;
    if (heading) heading.id = "current-report-heading";
    panel.setAttribute("aria-labelledby", usesSelect ? "current-report-heading" : "tab-" + sections[currentSection][0]);
  }
  function selectTab(index, focus) {
    Array.from(tabList.children).forEach((el,j) => {
      el.setAttribute("aria-selected",String(j === index));
      el.tabIndex = j === index ? 0 : -1;
      if (j === index && focus) el.focus();
    });
    const [id,,render] = sections[index];
    currentSection = index;
    if (sectionChoice) sectionChoice.value = id;
    panel.innerHTML = render();
    labelPanel();
    if (id === "registration") {
      const select = document.getElementById("breakdown");
      if (select) {
        select.addEventListener("change",() => showBreakdown(select.value));
        showBreakdown(select.value);
      }
    }
  }
  sections.forEach(([id,label],index) => {
    if (sectionChoice) {
      const option = document.createElement("option");
      option.value = id;
      option.textContent = label;
      sectionChoice.append(option);
    }
    const tab = document.createElement("button");
    tab.type = "button";
    tab.id = "tab-" + id;
    tab.setAttribute("role","tab");
    tab.setAttribute("aria-controls","report-panel");
    tab.innerHTML = label + '<span class="icon">' + icon("next") + '</span>';
    tab.addEventListener("click", () => selectTab(index, false));
    tab.addEventListener("keydown", e => {
      let next;
      if (e.key === "Home") next = 0;
      else if (e.key === "End") next = sections.length-1;
      else if (e.key === "ArrowDown" || e.key === "ArrowRight") next = (index+1)%sections.length;
      else if (e.key === "ArrowUp" || e.key === "ArrowLeft") next = (index+sections.length-1)%sections.length;
      if (next !== undefined) { e.preventDefault(); selectTab(next,true); }
    });
    tabList.append(tab);
  });
  sectionChoice?.addEventListener("change", () => {
    const item = sections.findIndex(([id]) => id === sectionChoice.value);
    if (item !== -1) selectTab(item, false);
  });
  phoneLayout?.addEventListener?.("change", labelPanel);
  selectTab(0,false);
})();
