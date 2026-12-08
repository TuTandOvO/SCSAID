"use strict";

(() => {
    const shell = document.querySelector("[data-st-shell]");
    const sidebar = shell?.querySelector("[data-st-navigation]");
    if (!sidebar) return;

    const base = "/assays/spatial/";
    const currentPage = shell.dataset.stShell;
    const groups = [
        ["molecular", "Spatial Molecular Patterns", "slide-pair", [
            ["deg", "Differentially Expressed Genes (DEGs)"], ["svg-go", "SVG → GO"], ["pathways", "Spatially Variable Pathways"]
        ]],
        ["architecture", "Tissue Architecture", "spotted-section", [
            ["domains", "Spatial Domains"], ["niches", "Niche Discovery"], ["cell-distribution", "Cell-type Distribution"]
        ]],
        ["interactions", "Spatial Interactions", "spot-overlap", [
            ["neighborhood", "Neighborhood Enrichment"], ["cci", "Spatial CCI"], ["gradients", "Spatial Gradients"]
        ]],
        ["regions", "Interactive Region Explorer", "region-selection", [
            ["roi-selection", "ROI Selection"], ["region-comparison", "Region Comparison"]
        ]],
        ["cross-study", "Cross-study Explorer", "slide-pair", [["cross-study-comparison", "Cross-study Comparison"]]]
    ];
    const pageLinks = [];
    const sectionLinks = new Map();
    const mobile = window.matchMedia("(max-width: 960px)");
    const nav = document.createElement("details");
    const toggle = document.createElement("summary");
    const content = document.createElement("div");
    nav.className = "st-navigation-menu";
    toggle.textContent = "Spatial transcriptomics navigation";
    content.className = "st-navigation-content";
    nav.open = !mobile.matches;
    mobile.addEventListener("change", event => { nav.open = !event.matches; });
    nav.append(toggle, content);
    sidebar.setAttribute("aria-label", "Spatial transcriptomics navigation");
    sidebar.append(nav);

    function makeLink(label, page, section, className, icon) {
        const a = document.createElement("a");
        a.textContent = label;
        a.className = className;
        pageLinks.push({ a, page, section });
        if (icon) {
            const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
            const use = document.createElementNS(svg.namespaceURI, "use");
            svg.setAttribute("class", "concept-icon");
            svg.setAttribute("width", "16");
            svg.setAttribute("height", "16");
            svg.setAttribute("aria-hidden", "true");
            use.setAttribute("href", `/assets/vellum-icons.svg#${icon}`);
            svg.append(use);
            a.prepend(svg);
        }
        return a;
    }

    const browser = makeLink("Sample Browser", "browser", "", "st-browser-link");
    const title = document.createElement("p");
    title.className = "st-navigation-title";
    title.textContent = "Analyses";
    const overview = makeLink("Sample Overview", "details", "sample-overview", "st-nav-link");
    if (currentPage === "details") sectionLinks.set("sample-overview", overview);
    content.append(browser, title, overview);
    for (const [page, name, icon, sections] of groups) {
        const group = document.createElement("div");
        const subnav = document.createElement("nav");
        subnav.className = "st-subnav";
        subnav.setAttribute("aria-label", name);
        const heading = makeLink(name, page, sections[0][0], "st-nav-link st-module-name", icon);
        if (currentPage === page) heading.classList.add("st-current-module");
        for (const [section, label] of sections) {
            const item = makeLink(label, page, section, "st-nav-link");
            if (currentPage === page) sectionLinks.set(section, item);
            subnav.append(item);
        }
        group.append(heading, subnav);
        content.append(group);
    }

    function updateLinks() {
        const current = new URL(location.href);
        const dataset = current.searchParams.get("dataset") || current.searchParams.get("id") || "SSC1";
        const gene = current.searchParams.get("gene");
        const returnValue = current.searchParams.get("return");
        const returnUrl = returnValue?.startsWith(base + "?") ? new URL(returnValue, current) : null;
        for (const { a, page, section } of pageLinks) {
            if (currentPage === page && section) {
                a.href = `#${section}`;
                continue;
            }
            const url = new URL(page === "browser" ? returnUrl?.href || base : `${base}${page}.html`, current);
            if (page !== "browser") {
                url.searchParams.set("dataset", dataset);
                if (returnUrl) url.searchParams.set("return", returnUrl.pathname + returnUrl.search);
                if (gene && page !== "details") url.searchParams.set("gene", gene);
            }
            url.hash = page === "browser" && returnUrl ? "dataset-preview" : section;
            a.href = url.href;
        }
    }

    function setCurrent(section) {
        for (const [key, link] of sectionLinks) {
            if (key === section) link.setAttribute("aria-current", "location");
            else link.removeAttribute("aria-current");
        }
    }

    if (currentPage === "browser") browser.setAttribute("aria-current", "page");
    if (sectionLinks.size) {
        const url = new URL(location.href);
        const sections = [...sectionLinks.keys()];
        if (url.searchParams.has("tab")) {
            const index = Number(url.searchParams.get("tab"));
            if (!url.hash && sections[index]) {
                url.hash = sections[index];
                requestAnimationFrame(() => document.getElementById(sections[index])?.scrollIntoView());
            }
            url.searchParams.delete("tab");
            history.replaceState(history.state, "", url);
        }
        let followedSection = sectionLinks.has(url.hash.slice(1)) ? url.hash.slice(1) : null;
        setCurrent(followedSection ?? sections[0]);
        const fromScroll = () => {
            if (followedSection) return;
            const line = (document.querySelector(".topbar")?.getBoundingClientRect().bottom ?? 0) + 100;
            let active = sections[0];
            for (const id of sections) {
                if (document.getElementById(id)?.getBoundingClientRect().top <= line) active = id;
            }
            if (window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 4) active = sections.at(-1);
            setCurrent(active);
        };
        let frame;
        window.addEventListener("scroll", () => {
            if (frame) return;
            frame = requestAnimationFrame(() => { frame = null; fromScroll(); });
        }, { passive: true });
        const resumeScrollTracking = () => { followedSection = null; };
        window.addEventListener("wheel", resumeScrollTracking, { passive: true });
        window.addEventListener("touchmove", resumeScrollTracking, { passive: true });
        window.addEventListener("keydown", event => {
            if (["ArrowDown", "ArrowUp", "End", "Home", "PageDown", "PageUp", " "].includes(event.key)) resumeScrollTracking();
        });
        window.addEventListener("hashchange", () => {
            const section = location.hash.slice(1);
            followedSection = sectionLinks.has(section) ? section : null;
            if (followedSection) setCurrent(followedSection);
            else fromScroll();
        });
        nav.addEventListener("click", event => {
            if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
            const hash = event.target.closest('a[href^="#"]')?.hash;
            const id = hash?.slice(1);
            if (!sectionLinks.has(id)) return;
            event.preventDefault();
            followedSection = id;
            setCurrent(id);
            if (location.hash !== hash) history.pushState(history.state, "", hash);
            requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView());
        });
    }
    nav.addEventListener("click", event => {
        if (mobile.matches && event.target.closest("a")) nav.open = false;
    });
    document.addEventListener("multisaid:spatial-slide", updateLinks);
    document.addEventListener("multisaid:spatial-feature", updateLinks);
    updateLinks();
})();
