"use strict";

(() => {
    const chapter = document.querySelector(".home-discovery");
    if (!chapter) return;

    const header = document.querySelector(".inventory-topbar");
    const stage = chapter.querySelector(".home-discovery-stage");
    const viewport = chapter.querySelector(".home-discovery-viewport");
    const rail = chapter.querySelector(".home-discovery-rail");
    const items = [...rail.children];
    const controls = chapter.querySelector(".home-discovery-controls");
    const [previous, next] = controls.querySelectorAll("button");
    const motion = matchMedia("(min-width: 980px) and (min-height: 680px) and (hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)");
    let overflow = 0;
    let span = 0;
    let headerHeight = 0;
    let stops = [];
    let shift = 0;
    let frame = 0;

    function paint() {
        frame = 0;
        const pinned = chapter.hasAttribute("data-discovery-motion");
        const position = pinned
            ? (headerHeight - chapter.getBoundingClientRect().top) / span
            : viewport.scrollLeft / overflow;
        const progress = overflow ? Math.min(1, Math.max(0, position)) : 0;
        shift = Math.round(progress * overflow);
        chapter.style.setProperty("--discovery-travel", -shift + "px");
        chapter.style.setProperty("--discovery-progress", progress.toFixed(4));
        viewport.dataset.scVerifyState = shift + "px";
        previous.setAttribute("aria-disabled", String(shift <= 1));
        next.setAttribute("aria-disabled", String(shift >= overflow - 1));
    }

    function queue() {
        if (!frame) frame = requestAnimationFrame(paint);
    }

    function measure() {
        overflow = Math.max(0, rail.scrollWidth - viewport.clientWidth);
        span = Math.round(overflow * 1.16);
        headerHeight = header?.offsetHeight || 0;
        chapter.style.setProperty("--discovery-header", headerHeight + "px");
        chapter.style.setProperty("--discovery-scroll-span", span + "px");

        const pinned = motion.matches && overflow > 1;
        chapter.toggleAttribute("data-discovery-motion", pinned);
        chapter.style.setProperty("--discovery-stage-size", stage.offsetHeight + "px");
        const start = items[0].offsetLeft;
        stops = [...new Set(items.map(item => Math.min(overflow, item.offsetLeft - start)))];
        stops.push(overflow);
        viewport.tabIndex = pinned ? -1 : 0;
        controls.hidden = overflow < 2;
        queue();
    }

    function seek(target) {
        if (target === undefined) return;
        if (chapter.hasAttribute("data-discovery-motion")) {
            const start = chapter.getBoundingClientRect().top + scrollY - headerHeight;
            scrollTo({top: start + span * target / overflow, behavior: "instant"});
        } else {
            viewport.scrollTo({left: target, behavior: "instant"});
        }
        queue();
    }

    previous.addEventListener("click", () => seek(stops.findLast(stop => stop < shift - 1)));
    next.addEventListener("click", () => seek(stops.find(stop => stop > shift + 1)));
    rail.addEventListener("focusin", event => {
        if (!chapter.hasAttribute("data-discovery-motion")) return;
        const item = event.target.closest(".home-discovery-item");
        if (!item) return;
        const bounds = item.getBoundingClientRect();
        const windowBounds = viewport.getBoundingClientRect();
        if (bounds.left < windowBounds.left || bounds.right > windowBounds.right) {
            seek(Math.min(overflow, item.offsetLeft - items[0].offsetLeft));
        }
    });

    window.addEventListener("scroll", queue, {passive: true});
    window.addEventListener("resize", measure);
    viewport.addEventListener("scroll", queue, {passive: true});
    motion.addEventListener("change", measure);
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    if (header) observer.observe(header);
    measure();
})();
