"use strict";

(() => {
    const omics = document.querySelector(".home-omics-frame");
    const artwork = omics?.querySelector(".home-omics-icon > img");
    if (artwork) {
        function syncArtwork() {
            omics.toggleAttribute("data-artwork-ready", artwork.naturalWidth > 0);
            omics.toggleAttribute("data-artwork-failed", artwork.complete && !artwork.naturalWidth);
        }
        artwork.addEventListener("load", syncArtwork, {once: true});
        artwork.addEventListener("error", syncArtwork, {once: true});
        syncArtwork();
    }

    const hero = document.querySelector("[data-home-hero]");
    const header = document.querySelector(".inventory-topbar");
    const story = document.querySelector(".home-story");
    const stage = story.querySelector(".home-atlas-stage");
    const board = story.querySelector(".home-atlas-board");
    const specimen = board.querySelector(".home-atlas-lead");
    const caption = story.querySelector("[data-home-atlas-caption]");
    const motion = window.matchMedia("(prefers-reduced-motion: no-preference)");
    const storyMotion = window.matchMedia("(prefers-reduced-motion: no-preference) and (min-height: 600px)");
    let pendingFrame = 0;

    const progressWithin = (value, start, end) => Math.max(0, Math.min(1, (value - start) / (end - start)));

    function render() {
        pendingFrame = 0;
        const headerHeight = header.offsetHeight;
        if (motion.matches) {
            const heroBounds = hero.getBoundingClientRect();
            const travel = progressWithin(headerHeight - heroBounds.top, 0, heroBounds.height);
            hero.style.setProperty("--home-travel", travel.toFixed(3));
        }
        if (!storyMotion.matches) return;

        const storyBounds = story.getBoundingClientRect();
        const travel = Math.max(1, storyBounds.height - stage.offsetHeight);
        const position = progressWithin(headerHeight - storyBounds.top, 0, travel);
        const scan = progressWithin(position, .06, .43);
        const fold = progressWithin(position, .49, .87);
        const result = progressWithin(fold, .34, 1);
        story.style.setProperty("--home-atlas-top", `${headerHeight}px`);
        story.style.setProperty("--home-scan", scan.toFixed(3));
        story.style.setProperty("--home-fold", fold.toFixed(3));
        story.style.setProperty("--home-result", result.toFixed(3));
        story.toggleAttribute("data-home-scanning", scan > 0 && scan < 1);
        const stageLabel = fold > .24 ? "Registered tissue and expression"
            : scan > .1 ? "KRT14 expression overlay" : "Registered H&E";
        if (caption.textContent !== stageLabel) caption.textContent = stageLabel;
    }

    function queueRender() {
        if (!pendingFrame && motion.matches) pendingFrame = window.requestAnimationFrame(render);
    }

    function resizeBoard() {
        if (!specimen.offsetWidth) return;
        story.style.setProperty("--home-atlas-scale", board.clientWidth / specimen.offsetWidth);
        queueRender();
    }

    function syncMotion() {
        story.toggleAttribute("data-home-fold", storyMotion.matches);
        if (!storyMotion.matches) {
            story.removeAttribute("data-home-scanning");
            caption.textContent = "Registered tissue and expression";
        }
        if (!motion.matches) hero.style.removeProperty("--home-travel");
        resizeBoard();
    }

    const observer = new ResizeObserver(resizeBoard);
    observer.observe(board);
    window.addEventListener("scroll", queueRender, {passive: true});
    window.addEventListener("resize", queueRender);
    motion.addEventListener("change", syncMotion);
    storyMotion.addEventListener("change", syncMotion);
    syncMotion();
})();
