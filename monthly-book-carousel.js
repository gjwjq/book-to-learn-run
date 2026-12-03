"use strict";

function mountMonthlyBookCarousel(root, books, { getHref, onSelect, showToolbar = true, showPagination = false }) {
  if (!root || !books.length) return;

  const duration = 5500;
  const compactLayout = window.matchMedia("(max-width: 780px)");
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  // Prefer the visible positions when several positions wrap to the same book.
  const offsets = { active: 0, next: 1, prev: -1, after: 2, left: -2, right: 3 };
  const slots = Object.entries(offsets);
  const visibleSlots = ["prev", "active", "next", "after"];
  const wrap = (index) => (index + books.length) % books.length;
  const formatIndex = (index) => String(index).padStart(2, "0");

  root.dataset.size = String(books.length);
  root.innerHTML = `
    ${showPagination && books.length > 1 ? '<div class="monthly-pagination" role="group" aria-label="추천도서 선택"></div>' : ""}
    <div class="monthly-shelf">
      <div class="monthly-track" role="group" aria-label="추천도서 슬라이드"></div>
    </div>
    ${showToolbar ? `
    <div class="monthly-carousel-footer"${books.length === 1 ? " hidden" : ""}>
      <progress class="monthly-progress" aria-label="자동 넘김 진행률" value="0" max="${duration}"></progress>
      <div class="monthly-controls" role="group" aria-label="추천도서 슬라이드 조작">
        <p class="monthly-count" aria-live="off"><strong data-monthly-position></strong> / ${formatIndex(books.length)}</p>
        <button class="monthly-control" type="button" data-monthly-playback data-playing="true">
          <span class="monthly-play-icon" aria-hidden="true"></span>
        </button>
        <button class="monthly-control" type="button" data-monthly-previous aria-label="이전 도서">
          <span class="monthly-chevron" aria-hidden="true"></span>
        </button>
        <button class="monthly-control" type="button" data-monthly-next aria-label="다음 도서">
          <span class="monthly-chevron" aria-hidden="true"></span>
        </button>
      </div>
    </div>` : ""}
    <span class="monthly-announcement" role="status" aria-atomic="true"></span>
  `;

  const track = root.querySelector(".monthly-track");
  const pagination = root.querySelector(".monthly-pagination");
  const progress = root.querySelector(".monthly-progress");
  const position = root.querySelector("[data-monthly-position]");
  const playback = root.querySelector("[data-monthly-playback]");
  const previous = root.querySelector("[data-monthly-previous]");
  const next = root.querySelector("[data-monthly-next]");
  const announcement = root.querySelector(".monthly-announcement");
  const slides = books.map(createSlide);
  track.append(...slides);

  const dots = pagination ? books.map((_, index) => {
    const dot = document.createElement("button");
    dot.type = "button";
    dot.className = "monthly-dot";
    dot.innerHTML = '<span class="monthly-dot-marker" aria-hidden="true"></span>';
    dot.addEventListener("click", () => {
      const distance = index - activeIndex;
      if (distance === 0) {
        setPlaying(!playing);
      } else {
        const step = Math.abs(distance) > books.length / 2
          ? distance - Math.sign(distance) * books.length
          : distance;
        move(step, true);
      }
    });
    return dot;
  }) : [];
  pagination?.append(...dots);

  let activeIndex = books.length > 1 ? 1 : 0;
  let playing = books.length > 1 && !reducedMotion.matches;
  let inView = !("IntersectionObserver" in window);
  let hovering = false;
  let elapsed = 0;
  let lastFrameAt;
  let timerFrame = null;
  let swipeStart;
  let suppressClickUntil = 0;

  function createSlide(book, index) {
    const slide = document.createElement("a");
    slide.className = "monthly-slide";
    slide.dataset.slot = "hidden";
    slide.href = getHref(book);
    slide.draggable = false;
    slide.setAttribute("aria-label", `${book.title} 상세 보기`);
    slide.innerHTML = `
      <span class="monthly-cover-area"><span class="monthly-jacket"></span></span>
      <span class="monthly-caption"><strong class="monthly-title"></strong><span class="monthly-note"></span></span>
    `;
    const jacket = slide.querySelector(".monthly-jacket");
    slide.querySelector(".monthly-title").textContent = book.title;
    const note = slide.querySelector(".monthly-note");
    note.id = `${root.id}-note-${index + 1}`;
    note.textContent = book.shortDescription;
    slide.setAttribute("aria-describedby", note.id);

    function showFallback() {
      const fallback = document.createElement("span");
      fallback.className = "monthly-cover-fallback";
      fallback.textContent = book.title;
      jacket.replaceChildren(fallback);
    }

    const coverSource = book.recommendationCover || book.thumbnail;
    if (coverSource) {
      const cover = document.createElement("img");
      cover.alt = "";
      cover.draggable = false;
      cover.loading = "lazy";
      if (book.coverRatio) jacket.style.setProperty("--cover-ratio", book.coverRatio);
      cover.addEventListener("load", () => {
        if (cover.naturalWidth && cover.naturalHeight) {
          jacket.style.setProperty("--cover-ratio", cover.naturalWidth / cover.naturalHeight);
        }
      }, { once: true });
      cover.addEventListener("error", () => {
        if (book.recommendationCover && book.thumbnail && book.thumbnail !== coverSource) {
          cover.addEventListener("error", showFallback, { once: true });
          cover.src = book.thumbnail;
        } else {
          showFallback();
        }
      }, { once: true });
      cover.src = coverSource;
      jacket.append(cover);
    } else {
      showFallback();
    }
    return slide;
  }

  function updateSlideAccessibility(focusActive = false) {
    const compact = compactLayout.matches;
    root.toggleAttribute("data-compact", compact);
    const active = slides[activeIndex];
    const offscreen = slides.filter((slide) => !visibleSlots.includes(slide.dataset.slot)
      || (compact && slide.dataset.slot === "after"));
    if (focusActive || offscreen.includes(document.activeElement)) {
      active.removeAttribute("aria-hidden");
      active.tabIndex = 0;
      active.focus({ preventScroll: true });
    }
    slides.forEach((slide) => {
      const hidden = offscreen.includes(slide);
      slide.tabIndex = hidden ? -1 : 0;
      if (hidden) slide.setAttribute("aria-hidden", "true");
      else slide.removeAttribute("aria-hidden");
      if (slide === active) slide.setAttribute("aria-current", "true");
      else slide.removeAttribute("aria-current");
    });
  }

  function render(step = 0, announce = false, focusActive = false) {
    const destinations = slides.map((slide, index) => {
      const match = slots.find(([, offset]) => wrap(activeIndex + offset) === index);
      return { slide, slot: match?.[0] || "hidden" };
    });
    const direction = Math.sign(step);
    const enteringSide = direction > 0 ? "right" : "left";
    const leavingSide = direction > 0 ? "left" : "right";
    const staged = [];

    // Wrap the offscreen book to the entering edge before animating its new slot.
    for (const destination of destinations) {
      const { slide, slot } = destination;
      const oldSlot = slide.dataset.slot;
      const visible = visibleSlots.includes(slot);
      const wasVisible = visibleSlots.includes(oldSlot);

      if (step && wasVisible && !visible) {
        destination.slot = leavingSide;
      } else if (!step || (!wasVisible && !visible)
        || (books.length > 2 && visible && (offsets[slot] - offsets[oldSlot]) * direction > 0)) {
        slide.dataset.instant = "";
        slide.dataset.slot = step && visible ? enteringSide : slot;
        staged.push(slide);
      }
    }
    if (staged.length) {
      void track.offsetWidth;
      staged.forEach((slide) => delete slide.dataset.instant);
    }

    destinations.forEach(({ slide, slot }) => { slide.dataset.slot = slot; });
    updateSlideAccessibility(focusActive);
    updateDots();
    if (position) position.textContent = formatIndex(activeIndex + 1);
    const book = books[activeIndex];
    onSelect?.(book);
    if (announce) announcement.textContent = `${book.title}, ${books.length}권 중 ${activeIndex + 1}번째`;
  }

  function updateDots() {
    const keepDotFocus = dots.includes(document.activeElement);
    const action = playing ? "자동 넘김 일시 정지" : "자동 넘김 재생";
    dots.forEach((dot, index) => {
      const selected = index === activeIndex;
      dot.tabIndex = selected ? 0 : -1;
      dot.setAttribute("aria-current", String(selected));
      dot.setAttribute("aria-label", selected ? `${books[index].title} · ${action}` : `${books[index].title} 보기`);
      dot.title = selected ? action : books[index].title;
    });
    if (keepDotFocus && document.activeElement !== dots[activeIndex]) {
      dots[activeIndex].focus({ preventScroll: true });
    }
    if (pagination) pagination.dataset.playing = String(playing);
  }

  function showElapsed() {
    if (progress) progress.value = elapsed;
    if (pagination) pagination.style.setProperty("--monthly-dot-progress", `${elapsed / duration * 100}%`);
  }

  function stopClock() {
    if (timerFrame !== null) cancelAnimationFrame(timerFrame);
    timerFrame = null;
  }

  function tick() {
    if (elapsed === duration) {
      move(1);
      return;
    }

    const now = performance.now();
    elapsed = Math.min(duration, elapsed + now - lastFrameAt);
    lastFrameAt = now;
    showElapsed();
    timerFrame = requestAnimationFrame(tick);
  }

  function syncPlayback() {
    const focus = document.activeElement;
    const reading = track.contains(focus) || (dots.includes(focus) && focus.matches(":focus-visible"));
    const running = playing && inView && !document.hidden && !hovering && !reading;
    if (!running) {
      stopClock();
    } else if (timerFrame === null) {
      lastFrameAt = performance.now();
      timerFrame = requestAnimationFrame(tick);
    }
  }

  function move(step, announce = false, focusActive = false) {
    stopClock();
    elapsed = 0;
    showElapsed();
    activeIndex = wrap(activeIndex + step);
    render(step, announce, focusActive);
    syncPlayback();
  }

  function setPlaying(value) {
    playing = value;
    if (playback) {
      playback.dataset.playing = String(playing);
      playback.setAttribute("aria-label", playing ? "자동 넘김 일시 정지" : "자동 넘김 재생");
    }
    updateDots();
    syncPlayback();
  }

  render();
  if (books.length === 1) return;

  previous?.addEventListener("click", () => move(-1, true));
  next?.addEventListener("click", () => move(1, true));
  playback?.addEventListener("click", () => setPlaying(!playing));

  root.addEventListener("keydown", (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    move(event.key === "ArrowLeft" ? -1 : 1, true, track.contains(event.target));
  });

  track.addEventListener("click", (event) => {
    if (event.detail > 0 && performance.now() < suppressClickUntil) event.preventDefault();
  });
  const hoverTargets = pagination ? track.querySelectorAll(".monthly-jacket, .monthly-caption") : [track];
  hoverTargets.forEach((target) => {
    target.addEventListener("pointerenter", (event) => {
      if (event.pointerType !== "mouse") return;
      hovering = true;
      syncPlayback();
    });
    target.addEventListener("pointerleave", (event) => {
      if (event.pointerType !== "mouse") return;
      hovering = false;
      syncPlayback();
    });
  });
  track.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary || event.pointerType === "mouse") return;
    swipeStart = { id: event.pointerId, x: event.clientX, y: event.clientY };
  });
  track.addEventListener("pointerup", (event) => {
    if (swipeStart?.id !== event.pointerId) return;
    const x = event.clientX - swipeStart.x;
    const y = event.clientY - swipeStart.y;
    swipeStart = undefined;
    if (Math.abs(x) < 42 || Math.abs(x) < Math.abs(y) * 1.25) return;

    suppressClickUntil = performance.now() + 350;
    move(x < 0 ? 1 : -1, true);
  });
  track.addEventListener("pointercancel", () => { swipeStart = undefined; });

  track.addEventListener("focusin", syncPlayback);
  track.addEventListener("focusout", () => queueMicrotask(syncPlayback));
  pagination?.addEventListener("focusin", syncPlayback);
  pagination?.addEventListener("focusout", () => queueMicrotask(syncPlayback));
  document.addEventListener("visibilitychange", syncPlayback);
  compactLayout.addEventListener("change", () => updateSlideAccessibility());
  reducedMotion.addEventListener("change", (event) => setPlaying(!event.matches));
  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver(([entry]) => {
      inView = entry.intersectionRatio >= .25;
      syncPlayback();
    }, { threshold: .25 });
    observer.observe(track);
  }
  setPlaying(playing);
}
