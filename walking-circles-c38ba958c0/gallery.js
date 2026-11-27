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
    const photos = source.filter(item => !item.video);
    const lead = opening.map(id => photos.find(item => item.id === id)).filter(Boolean);
    const all = [...lead, ...photos.filter(item => !lead.includes(item))];
    const categories = [...new Set(all.map(item => item.category))];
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

    const videoMount = document.getElementById("field-videos");
    if (videoMount) {
      const players = [];
      const prepareVideo = new Map();
      const nearby = "IntersectionObserver" in window ? new IntersectionObserver(entries => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            prepareVideo.get(entry.target)?.();
            nearby.unobserve(entry.target);
          }
        }
      }, { rootMargin: "320px 0px" }) : null;
      for (const [index, item] of source.filter(item => item.video).entries()) {
        const card = el("figure", "wg-video");
        const frame = el("div", "wg-video-frame");
        const player = el("video", "wg-video-player");
        player.controls = true;
        player.playsInline = true;
        player.preload = "none";
        const start = el("button", "wg-video-start", "Play video");
        start.type = "button";
        start.setAttribute("aria-label", "Play " + item.title);
        frame.append(player, start);

        const caption = el("figcaption", "wg-video-caption");
        const title = el("h3", "wg-video-title", item.title);
        title.id = "video-title-" + item.id;
        player.setAttribute("aria-labelledby", title.id);
        const description = el("p", "wg-video-description", item.alt);
        description.id = "video-description-" + item.id;
        player.setAttribute("aria-describedby", description.id);
        const meta = el("div", "wg-card-meta");
        const seconds = Math.round(item.duration || 0);
        const duration = Math.floor(seconds / 60) + ":" + number(seconds % 60);
        meta.append(el("span", "wg-figure-number", "Video " + number(index + 1)), el("span", "", duration));
        caption.append(meta, title, description);

        const status = el("p", "wg-video-status");
        status.setAttribute("role", "status");
        const retry = el("button", "wg-video-retry", "Reload video");
        retry.type = "button";
        retry.hidden = true;
        card.append(frame, caption, status, retry);
        videoMount.append(card);
        players.push(player);
        let pending;
        function failed() {
          pending = null;
          start.hidden = true;
          status.textContent = "This video could not load.";
          retry.hidden = false;
        }
        function load() {
          if (pending) return pending;
          retry.hidden = true;
          status.textContent = "";
          asset(item.src).then(url => { player.poster = url; }).catch(() => {});
          pending = asset(item.video).then(url => {
            player.src = url;
            if (document.activeElement === start) player.focus({ preventScroll: true });
            start.hidden = true;
            status.textContent = "";
            return true;
          }).catch(() => { failed(); return false; });
          return pending;
        }
        start.addEventListener("click", async () => {
          status.textContent = "Loading video…";
          if (await load()) player.play().catch(() => { player.focus({ preventScroll: true }); });
        });
        retry.addEventListener("click", () => { load(); player.focus({ preventScroll: true }); });
        player.addEventListener("error", failed);
        player.addEventListener("play", () => {
          for (const other of players) if (other !== player) other.pause();
        });
        card.addEventListener("focusin", load, { once: true });
        card.addEventListener("pointerenter", load, { once: true });
        prepareVideo.set(card, load);
        if (nearby) nearby.observe(card);
        else load();
      }
    }

    const tools = el("div", "wg-tools");
    const filterLabel = el("label", "wg-filter");
    filterLabel.append(el("span", "wg-sr", "Filter photos by subject"));
    const filter = el("select", "wg-select");
    const options = [
      { value: "", name: "All photos", count: all.length },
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
    const previous = arrow("previous", "Scroll to previous photo");
    const next = arrow("next", "Scroll to next photo");
    navigation.append(range, previous, next);
    tools.append(filterLabel, navigation);

    const strip = el("div", "wg-strip");
    strip.tabIndex = 0;
    strip.setAttribute("role", "region");
    strip.setAttribute("aria-label", "Scrollable photos");
    const instructions = el("p", "wg-sr", "Use the left and right arrow keys to browse. Open a photo to enlarge it.");
    instructions.id = "walk-gallery-help";
    strip.setAttribute("aria-describedby", instructions.id);
    const announcement = el("span", "wg-sr");
    announcement.setAttribute("role", "status");

    const dialog = el("dialog", "wg-dialog");
    dialog.setAttribute("aria-label", "Full-size photos");
    const top = el("div", "wg-dialog-top");
    const viewerCount = el("span", "wg-dialog-count");
    const close = el("button", "wg-close", "Close");
    close.type = "button";
    close.autofocus = true;
    close.setAttribute("aria-label", "Close full-size photo");
    const cross = el("span", "wg-cross", "×");
    cross.setAttribute("aria-hidden", "true");
    close.append(cross);
    top.append(viewerCount, close);
    const stage = el("div", "wg-stage");
    const slide = el("div", "wg-slide");
    const back = arrow("previous", "Previous full-size photo");
    const forward = arrow("next", "Next full-size photo");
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
      range.setAttribute("aria-label", "Showing " + first + (first === last ? "" : " to " + last) + " of " + selection.length + " photos");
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
        card.setAttribute("aria-label", "Enlarge " + item.title);
        const photo = el("span", "wg-photo");
        const img = el("img", "wg-thumb");
        img.alt = item.alt;
        img.dataset.thumb = item.thumb || item.src;
        img.decoding = "async";
        photo.append(img);
        const expand = el("span", "wg-enlarge", "↗");
        expand.setAttribute("aria-hidden", "true");
        photo.append(expand);
        const meta = el("span", "wg-card-meta");
        meta.append(el("span", "wg-figure-number", "Photo " + number(figureNumbers.get(item.id))), el("span", "", item.category));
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

    function viewerError(token) {
      if (token !== turn || !dialog.open) return;
      slide.replaceChildren(el("p", "wg-error", "This photo could not load. Close it and try again."));
    }
    function showViewer(index) {
      if (index < 0 || index >= selection.length) return;
      viewerIndex = index;
      const token = ++turn;
      slide.replaceChildren();
      const item = selection[index];
      viewerCount.textContent = "Photos  /  " + number(index + 1) + " of " + number(selection.length);
      back.disabled = index === 0;
      forward.disabled = index === selection.length - 1;
      modalMeta.textContent = "Photo " + number(figureNumbers.get(item.id)) + "  ·  " + item.category + "  ·  Slide " + item.slide;
      modalTitle.textContent = item.title;
      modalAlt.textContent = item.alt;
      const media = el("img", "wg-full");
      media.alt = item.alt;
      slide.append(media);
      media.addEventListener("error", () => viewerError(token), { once: true });
      asset(item.src).then(url => {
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
      slide.replaceChildren();
      document.documentElement.style.overflow = rememberedOverflow;
      focusReturn?.focus({ preventScroll: true });
    });
    back.addEventListener("click", () => showViewer(viewerIndex - 1));
    forward.addEventListener("click", () => showViewer(viewerIndex + 1));
    dialog.addEventListener("keydown", event => {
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
      selection = filter.value ? all.filter(item => item.category === filter.value) : all;
      renderStrip();
      announcement.textContent = selection.length + " photos. " + (filter.value || "All subjects") + ".";
    });
    if ("ResizeObserver" in window) new ResizeObserver(scheduleRange).observe(strip);
    else window.addEventListener("resize", scheduleRange);
    renderStrip();
  }

  window.mountWalkGallery = mountWalkGallery;
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountWalkGallery, { once: true });
  else mountWalkGallery();
})();
