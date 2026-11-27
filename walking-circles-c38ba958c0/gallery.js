(() => {
  "use strict";

  // Start with a walk in sequence. The remaining figures follow presentation order.
  const opening = ["podium-welcome", "park-lamps", "circle-exercise"];
  const number = value => String(value).padStart(2, "0");
  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  function arrow(direction, label) {
    const button = el("button", "wg-arrow wg-arrow-" + direction);
    button.type = "button";
    button.setAttribute("aria-label", label);
    button.title = label;
    const icon = el("span", "wg-arrow-icon");
    icon.setAttribute("aria-hidden", "true");
    button.append(icon);
    return button;
  }

  function mountWalkGallery() {
    const mount = document.getElementById("field-gallery");
    const source = window.WALK_GALLERY;
    if (!mount || !Array.isArray(source) || !source.length || mount.dataset.galleryMounted) return;
    mount.dataset.galleryMounted = "true";
    mount.classList.add("walk-gallery");
    const lead = opening.map(id => source.find(item => item.id === id)).filter(Boolean);
    const all = [...lead, ...source.filter(item => !lead.includes(item))];
    const categories = [...new Set(source.map(item => item.category))];
    const figureNumbers = new Map(all.map((item, i) => [item.id, i + 1]));
    const assets = new Map();
    function asset(path) {
      if (!assets.has(path)) {
        const result = Promise.resolve().then(() => typeof window.walkAsset === "function"
          ? window.walkAsset(path) : path).catch(err => {
          assets.delete(path);
          throw err;
        });
        assets.set(path, result);
      }
      return assets.get(path);
    }

    const tools = el("div", "wg-tools");
    const filterLabel = el("label", "wg-filter");
    filterLabel.append(el("span", "wg-sr", "Filter gallery by subject"));
    const filter = el("select", "wg-select");
    const options = [
      { value: "", name: "All figures", count: all.length },
      { value: "films", name: "Films", count: all.filter(item => item.video).length },
      ...categories.map(name => ({ value: name, name, count: all.filter(item => item.category === name).length }))
    ];
    for (const item of options) {
      const option = el("option", "", item.name + " (" + item.count + ")");
      option.value = item.value;
      filter.append(option);
    }
    filterLabel.append(filter);
    const navigation = el("div", "wg-navigation");
    const range = el("span", "wg-range");
    const previous = arrow("previous", "Scroll to previous figure");
    const next = arrow("next", "Scroll to next figure");
    navigation.append(range, previous, next);
    tools.append(filterLabel, navigation);

    const strip = el("div", "wg-strip");
    strip.tabIndex = 0;
    strip.setAttribute("role", "region");
    strip.setAttribute("aria-label", "Scrollable field gallery");
    const instructions = el("p", "wg-sr", "Use the left and right arrow keys to browse. Open a figure for the full image or video.");
    instructions.id = "walk-gallery-help";
    strip.setAttribute("aria-describedby", instructions.id);
    const announcement = el("span", "wg-sr");
    announcement.setAttribute("role", "status");

    const dialog = el("dialog", "wg-dialog");
    dialog.setAttribute("aria-label", "Full-size field gallery");
    const top = el("div", "wg-dialog-top");
    const viewerCount = el("span", "wg-dialog-count");
    const close = el("button", "wg-close", "Close");
    close.type = "button";
    close.autofocus = true;
    close.setAttribute("aria-label", "Close full-size gallery");
    const cross = el("span", "wg-cross", "×");
    cross.setAttribute("aria-hidden", "true");
    close.append(cross);
    top.append(viewerCount, close);
    const stage = el("div", "wg-stage");
    const slide = el("div", "wg-slide");
    const back = arrow("previous", "Previous full-size figure");
    const forward = arrow("next", "Next full-size figure");
    const bottom = el("div", "wg-dialog-bottom");
    const caption = el("div", "wg-caption");
    const modalTitle = el("h3", "wg-modal-title");
    const modalAlt = el("p", "wg-modal-alt");
    const modalMeta = el("span", "wg-modal-meta");
    caption.append(modalMeta, modalTitle, modalAlt);
    const modalNav = el("div", "wg-dialog-nav");
    modalNav.append(back, forward);
    bottom.append(caption, modalNav);
    stage.append(slide);
    dialog.append(top, stage, bottom);
    mount.append(tools, instructions, strip, announcement, dialog);

    let selection = all;
    let cards = [];
    let observer;
    let viewerIndex = 0;
    let frame = 0;
    let turn = 0;
    let focusReturn;
    let rememberedOverflow = "";
    function smooth() {
      return window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth";
    }
    function positions() {
      const left = strip.getBoundingClientRect().left;
      return cards.map(card => card.getBoundingClientRect().left - left + strip.scrollLeft);
    }
    function updateRange() {
      frame = 0;
      if (!cards.length) return;
      const stripBox = strip.getBoundingClientRect();
      const visible = [];
      for (const [i, card] of cards.entries()) {
        const box = card.getBoundingClientRect();
        if (box.right > stripBox.left + 4 && box.left < stripBox.right - 4) visible.push(i + 1);
      }
      const first = visible[0] || 1;
      const last = visible.at(-1) || first;
      range.textContent = (first === last ? number(first) : number(first) + "–" + number(last)) + " / " + number(selection.length);
      range.setAttribute("aria-label", "Showing " + first + (first === last ? "" : " to " + last) + " of " + selection.length + " figures");
      previous.disabled = strip.scrollLeft <= 2;
      next.disabled = strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 2;
    }
    function scheduleRange() {
      if (!frame) frame = requestAnimationFrame(updateRange);
    }
    function step(direction) {
      const offsets = positions();
      if (!offsets.length) return;
      const offset = direction > 0
        ? offsets.find(value => value > strip.scrollLeft + 2) ?? strip.scrollWidth
        : offsets.reverse().find(value => value < strip.scrollLeft - 2) ?? 0;
      strip.scrollTo({ left: offset, behavior: smooth() });
    }
    function renderStrip() {
      observer?.disconnect();
      strip.scrollLeft = 0;
      strip.replaceChildren();
      const loadThumb = img => {
        const path = img.dataset.thumb;
        asset(path).then(url => {
          if (img.isConnected) img.src = url;
        }).catch(() => {});
      };
      if ("IntersectionObserver" in window) {
        observer = new IntersectionObserver(entries => {
          for (const entry of entries) {
            if (entry.isIntersecting) {
              loadThumb(entry.target);
              observer.unobserve(entry.target);
            }
          }
        }, { root: strip, rootMargin: "0px 65%" });
      }
      cards = selection.map((item, index) => {
        const card = el("button", "wg-card");
        card.type = "button";
        card.setAttribute("aria-haspopup", "dialog");
        card.setAttribute("aria-label", (item.video ? "Watch " : "Enlarge ") + item.title);
        const photo = el("span", "wg-photo");
        const img = el("img", "wg-thumb");
        img.alt = item.alt;
        img.dataset.thumb = item.thumb || item.src;
        img.decoding = "async";
        photo.append(img);
        if (item.video) {
          const seconds = Math.round(item.duration || 0);
          const length = Math.floor(seconds / 60) + ":" + number(seconds % 60);
          const play = el("span", "wg-clip", "▶  " + length);
          play.setAttribute("aria-hidden", "true");
          photo.append(play);
        }
        const expand = el("span", "wg-enlarge", "↗");
        expand.setAttribute("aria-hidden", "true");
        photo.append(expand);
        const meta = el("span", "wg-card-meta");
        meta.append(el("span", "wg-figure-number", "Fig. " + number(figureNumbers.get(item.id))), el("span", "", item.category));
        card.append(photo, meta, el("span", "wg-card-title", item.title));
        card.addEventListener("click", () => openViewer(index, card));
        strip.append(card);
        if (observer) observer.observe(img);
        else loadThumb(img);
        return card;
      });
      strip.scrollLeft = 0;
      updateRange();
      scheduleRange();
    }

    function stopViewerMedia() {
      const player = slide.querySelector("video");
      if (player) {
        player.pause();
        player.removeAttribute("src");
        player.load();
      }
      slide.replaceChildren();
    }
    function viewerError(token) {
      if (token !== turn || !dialog.open) return;
      slide.replaceChildren(el("p", "wg-error", "This figure could not load. Close it and try again."));
    }
    function showViewer(index) {
      if (index < 0 || index >= selection.length) return;
      viewerIndex = index;
      const token = ++turn;
      stopViewerMedia();
      const item = selection[index];
      viewerCount.textContent = "Field gallery  /  " + number(index + 1) + " of " + number(selection.length);
      back.disabled = index === 0;
      forward.disabled = index === selection.length - 1;
      modalMeta.textContent = "Fig. " + number(figureNumbers.get(item.id)) + "  ·  " + item.category + "  ·  Slide " + item.slide;
      modalTitle.textContent = item.title;
      modalAlt.textContent = item.alt;
      const media = el(item.video ? "video" : "img", "wg-full");
      if (item.video) {
        media.controls = true;
        media.playsInline = true;
        media.preload = "metadata";
        media.setAttribute("aria-label", item.title + ". " + item.alt);
        asset(item.src).then(url => { if (turn === token) media.poster = url; }).catch(() => {});
      } else {
        media.alt = item.alt;
      }
      slide.append(media);
      media.addEventListener("error", () => viewerError(token), { once: true });
      asset(item.video || item.src).then(url => {
        if (token === turn) media.src = url;
      }).catch(() => viewerError(token));
    }
    function openViewer(index, opener) {
      focusReturn = opener;
      rememberedOverflow = document.documentElement.style.overflow;
      dialog.showModal();
      document.documentElement.style.overflow = "hidden";
      showViewer(index);
    }
    function closeViewer() {
      dialog.close();
    }
    close.addEventListener("click", closeViewer);
    dialog.addEventListener("close", () => {
      turn++;
      stopViewerMedia();
      document.documentElement.style.overflow = rememberedOverflow;
      focusReturn?.focus({ preventScroll: true });
    });
    back.addEventListener("click", () => showViewer(viewerIndex - 1));
    forward.addEventListener("click", () => showViewer(viewerIndex + 1));
    dialog.addEventListener("keydown", event => {
      if (event.target.tagName === "VIDEO") return;
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      showViewer(viewerIndex + (event.key === "ArrowRight" ? 1 : -1));
    });
    let touch;
    slide.addEventListener("touchstart", event => {
      touch = event.target.tagName === "IMG" && event.touches.length === 1 ? event.touches[0] : null;
    }, { passive: true });
    slide.addEventListener("touchend", event => {
      if (!touch || !event.changedTouches.length) return;
      const dx = event.changedTouches[0].clientX - touch.clientX;
      const dy = event.changedTouches[0].clientY - touch.clientY;
      touch = null;
      if (Math.abs(dx) > 65 && Math.abs(dx) > 1.5 * Math.abs(dy)) showViewer(viewerIndex + (dx < 0 ? 1 : -1));
    }, { passive: true });

    previous.addEventListener("click", () => step(-1));
    next.addEventListener("click", () => step(1));
    strip.addEventListener("scroll", scheduleRange, { passive: true });
    strip.addEventListener("keydown", event => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const index = cards.indexOf(document.activeElement);
      if (index >= 0) {
        const target = event.key === "Home" ? 0 : event.key === "End" ? cards.length - 1
          : Math.max(0, Math.min(index + (event.key === "ArrowLeft" ? -1 : 1), cards.length - 1));
        cards[target].focus({ preventScroll: true });
        strip.scrollTo({ left: positions()[target], behavior: smooth() });
      } else if (event.key === "Home" || event.key === "End") {
        strip.scrollTo({ left: event.key === "Home" ? 0 : strip.scrollWidth, behavior: smooth() });
      } else {
        step(event.key === "ArrowLeft" ? -1 : 1);
      }
    });
    filter.addEventListener("change", () => {
      selection = filter.value === "films" ? all.filter(item => item.video)
        : filter.value ? all.filter(item => item.category === filter.value) : all;
      renderStrip();
      announcement.textContent = selection.length + " figures. " + (filter.value || "All subjects") + ".";
    });
    if ("ResizeObserver" in window) new ResizeObserver(scheduleRange).observe(strip);
    else window.addEventListener("resize", scheduleRange);
    renderStrip();
  }

  window.mountWalkGallery = mountWalkGallery;
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountWalkGallery, { once: true });
  else mountWalkGallery();
})();
