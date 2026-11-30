"use strict";

(() => {
    const section = document.getElementById("home-atac");
    if (!section) return;

    const stage = section.querySelector(".home-atac-stage");
    const tracks = section.querySelector(".home-atac-tracks");
    const clips = Array.from(section.querySelectorAll("[data-home-atac-clip]"));
    const plotWidth = Number(clips[0].getAttribute("width"));
    const target = Number(section.dataset.target);
    const header = document.querySelector(".inventory-topbar");
    const allowsMotion = window.matchMedia("(prefers-reduced-motion: no-preference)");
    const pinned = window.matchMedia("(min-width: 900px) and (min-height: 690px)");
    const clamp = value => Math.min(1, Math.max(0, value));
    let frame = 0;

    function paint(progress) {
        const scan = clamp(progress / .68);
        const focus = clamp((progress - .72) / .28);
        const cursor = scan + (target - scan) * focus;
        clips.forEach(clip => clip.setAttribute("width", (plotWidth * scan).toFixed(2)));
        section.style.setProperty("--home-atac-cursor", (cursor * 100).toFixed(2) + "%");
        section.style.setProperty("--home-atac-band", (.15 + .53 * focus).toFixed(2));
        section.toggleAttribute("data-scanning", progress > 0);
    }

    function render() {
        frame = 0;
        const headerHeight = header?.offsetHeight ?? 0;
        section.style.setProperty("--home-atac-header", headerHeight + "px");
        const bounds = section.getBoundingClientRect();
        if (pinned.matches) {
            const travel = Math.max(1, bounds.height - stage.offsetHeight);
            paint(clamp((headerHeight - bounds.top) / travel));
            return;
        }
        const readingLine = innerHeight * .9;
        const travel = Math.min(innerHeight * .52, 340);
        paint(clamp((readingLine - tracks.getBoundingClientRect().top) / travel));
    }

    function queueRender() {
        if (!frame) frame = window.requestAnimationFrame(render);
    }

    function syncMotion() {
        section.toggleAttribute("data-motion", allowsMotion.matches);
        if (allowsMotion.matches) {
            window.addEventListener("scroll", queueRender, {passive: true});
            window.addEventListener("resize", queueRender);
            queueRender();
            return;
        }
        window.removeEventListener("scroll", queueRender);
        window.removeEventListener("resize", queueRender);
        window.cancelAnimationFrame(frame);
        frame = 0;
        clips.forEach(clip => clip.setAttribute("width", plotWidth));
        section.removeAttribute("data-scanning");
        section.style.removeProperty("--home-atac-band");
        section.style.removeProperty("--home-atac-cursor");
        section.style.removeProperty("--home-atac-header");
    }

    allowsMotion.addEventListener("change", syncMotion);
    syncMotion();
})();
