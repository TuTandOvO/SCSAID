"use strict";

window.createSpatialPair = function createSpatialPair({ request, redraw, setLegend }) {
    const controls = Object.fromEntries([
        "form", "query", "match-control", "match", "scope", "status", "results", "overlay"
    ].map(name => [name, document.getElementById(`spatial-pair-${name}`)]));
    const { form, query, match, scope, status, results, overlay } = controls;
    const matchControl = controls["match-control"];
    const submit = form.querySelector('button[type="submit"]');
    const regionOption = scope.querySelector('option[value="region"]');
    const format = new Intl.NumberFormat();
    const outsideRegion = 4;
    const colors = [
        { fill: "#fff", stroke: "#596259" },
        { fill: "#1d6597", stroke: "#133e58" },
        { fill: "#b45f06", stroke: "#693600" },
        { fill: "#762a83", stroke: "#45174d" },
        { fill: "#d9ddde", stroke: "#777f81" },
    ];
    let slide;
    let primary;
    let secondary;
    let region;
    let adjacent;
    let classes;
    let legend;
    let requestVersion = 0;

    function featureName(feature) {
        return feature.symbol || feature.id;
    }

    function pairNames() {
        const geneA = featureName(primary);
        const geneB = featureName(secondary);
        return geneA === geneB
            ? { geneA: `${geneA} (${primary.id})`, geneB: `${geneB} (${secondary.id})` }
            : { geneA, geneB };
    }

    function outsidePanel(feature) {
        return `Co-detection is unavailable because ${featureName(feature)} is outside the deposited probe panel.`;
    }

    function sameFeature() {
        return `Choose a different gene or feature to compare with ${featureName(primary)}.`;
    }

    function clearResults(message) {
        const wasEnabled = overlay.checked && Boolean(legend);
        overlay.checked = false;
        overlay.disabled = true;
        legend = classes = null;
        results.hidden = true;
        results.replaceChildren();
        status.textContent = message;
        if (wasEnabled) refreshMap();
    }

    function refreshMap() {
        setLegend(overlay.checked ? legend : null);
        redraw();
    }

    function renderCounts(entries) {
        results.replaceChildren(...entries.map(([label, count]) => {
            const row = document.createElement("div");
            const term = document.createElement("dt");
            const value = document.createElement("dd");
            term.textContent = label;
            value.textContent = format.format(count);
            row.append(term, value);
            return row;
        }));
        results.hidden = false;
    }

    function firstRingPairs({ spots, slide: { spot_diameter: diameter } }) {
        // In the reviewed Visium sections, twice the spot diameter lies between the first two rings.
        const limitSquared = (2 * diameter) ** 2;
        const pairs = [];
        for (let i = 0; i < spots.length; i++) {
            for (let j = i + 1; j < spots.length; j++) {
                const distance = (spots[i].x - spots[j].x) ** 2 + (spots[i].y - spots[j].y) ** 2;
                if (distance > 0 && distance <= limitSquared) pairs.push([i, j]);
            }
        }
        return pairs;
    }

    function classifySpots(bounds) {
        const flags = new Uint8Array(slide.spots.length);
        for (const [index, count] of primary.values) if (count > 0) flags[index] |= 1;
        for (const [index, count] of secondary.values) if (count > 0) flags[index] |= 2;
        if (bounds) {
            const [left, top, right, bottom] = bounds;
            slide.spots.forEach(({ x, y }, index) => {
                if (x < left || x > right || y < top || y > bottom) flags[index] = outsideRegion;
            });
        }
        return flags;
    }

    function renderPair(enableOverlay = false) {
        if (!slide || !primary) return clearResults("Choose a slide and find the first gene.");
        if (!primary.targeted) return clearResults(outsidePanel(primary));
        if (!secondary) return clearResults("Find a second gene or feature to compare.");
        if (secondary.id === primary.id) return clearResults(sameFeature());
        if (!secondary.targeted) return clearResults(outsidePanel(secondary));

        const bounds = scope.value === "region" ? region : null;
        classes = classifySpots(bounds);
        const counts = [0, 0, 0, 0, 0];
        classes.forEach(flag => { counts[flag]++; });
        const [neither, onlyA, onlyB, both, outside] = counts;
        const assessed = classes.length - outside;
        let totalPairs = 0;
        let detectedPairs = 0;
        adjacent ??= firstRingPairs(slide);
        for (const [i, j] of adjacent) {
            const a = classes[i];
            const b = classes[j];
            if (a === outsideRegion || b === outsideRegion) continue;
            totalPairs++;
            if (((a & 1) && (b & 2)) || ((a & 2) && (b & 1))) detectedPairs++;
        }
        renderCounts([
            ["Spots assessed", assessed], ["Both detected", both], ["A only", onlyA], ["B only", onlyB],
            ["Neither detected", neither], ["Adjacent pairs assessed", totalPairs],
            ["Adjacent pairs with A/B detection", detectedPairs],
        ]);
        legend = { ...pairNames(), regionOnly: Boolean(bounds) };
        status.textContent = assessed
            ? `A is ${legend.geneA}. B is ${legend.geneB}. Neither counts spots with zero UMIs for both measured features.`
            : `A is ${legend.geneA}. B is ${legend.geneB}. The region contains no retained spot centers.`;
        overlay.disabled = false;
        if (enableOverlay) overlay.checked = true;
        refreshMap();
    }

    function resetMatches() {
        matchControl.hidden = true;
        match.replaceChildren();
    }

    async function loadSecondary(id, issued) {
        const finishLoading = window.MultiSAIDLoading?.start("Loading the comparison slide…");
        try {
            const sample = slide.slide.sample;
            secondary = null;
            clearResults("Loading the second feature…");
            try {
                const feature = await request("expression", { slide: sample, gene: id });
                if (issued !== requestVersion) return;
                if (feature.slide !== sample || feature.id !== id) throw new Error("The result did not match the selected feature.");
                secondary = feature;
                renderPair(true);
            } catch (error) {
                if (issued === requestVersion) clearResults(error.message);
            }
        } finally {
            finishLoading?.();
        }
    }

    async function findSecondary() {
        const finishLoading = window.MultiSAIDLoading?.start("Finding comparison data…");
        try {
            if (!slide || !primary?.targeted) return;
            const issued = ++requestVersion;
            const sample = slide.slide.sample;
            secondary = null;
            resetMatches();
            const q = query.value.trim();
            if (!q) return clearResults("Enter a second gene symbol or feature ID.");
            clearResults("Searching for the second feature…");
            try {
                const answer = await request("search", { slide: sample, q });
                if (issued !== requestVersion) return;
                if (answer.slide !== sample) throw new Error("The search result did not match the selected slide.");
                if (!answer.matches.length) return clearResults("No matching feature on this slide.");

                const normalized = q.toUpperCase();
                const exactId = answer.matches.find(item => item.id.toUpperCase() === normalized);
                const exactSymbols = answer.matches.filter(item => item.symbol.toUpperCase() === normalized);
                const exact = exactId || (exactSymbols.length === 1 ? exactSymbols[0] : null);
                const distinct = answer.matches.filter(item => item.id !== primary.id);
                if (!distinct.length || exact?.id === primary.id) return clearResults(sameFeature());

                const ambiguous = !exact && (distinct.length > 1 || exactSymbols.length > 1 || answer.more);
                match.replaceChildren(...distinct.map(item => {
                    const measurement = item.targeted ? `${format.format(item.detected_spots)} detected spots` : "Outside panel";
                    return new Option(`${featureName(item)} · ${item.id} · ${measurement}`, item.id);
                }));
                matchControl.hidden = distinct.length === 1 && !ambiguous;
                if (ambiguous) {
                    const prompt = new Option("Choose a feature", "", false, true);
                    prompt.disabled = true;
                    match.prepend(prompt);
                    match.value = "";
                    clearResults(answer.more ? "Choose a feature or narrow the results with a longer query." : "Choose a matching feature.");
                    return;
                }
                match.value = (exact ?? distinct[0]).id;
                await loadSecondary(match.value, issued);
            } catch (error) {
                if (issued === requestVersion) clearResults(error.message);
            }
        } finally {
            finishLoading?.();
        }
    }

    function update(nextSlide, nextPrimary, nextRegion) {
        const slideChanged = slide?.slide.sample !== nextSlide?.slide.sample;
        const primaryChanged = primary !== nextPrimary;
        const regionWasSelected = scope.value === "region";
        const regionChanged = region !== nextRegion;
        slide = nextSlide;
        primary = nextPrimary;
        region = nextRegion;
        query.disabled = submit.disabled = scope.disabled = !slide || !primary?.targeted;
        regionOption.disabled = !region;
        if (!region) scope.value = "slide";
        if (slideChanged || !slide) {
            secondary = null;
            adjacent = null;
        }
        if (slideChanged || primaryChanged || !slide) {
            requestVersion++;
            resetMatches();
            renderPair();
        } else if (regionChanged && regionWasSelected && secondary) {
            renderPair();
        }
    }

    function spotFacts(index) {
        if (!overlay.checked || !classes || classes[index] === undefined) return [];
        const category = [
            "Neither detected", `Only ${legend.geneA} detected`, `Only ${legend.geneB} detected`,
            "Both detected", "Outside selected region",
        ][classes[index]];
        const counts = secondary.values.find(([spot]) => spot === index);
        return [["B gene UMIs", format.format(counts?.[1] ?? 0)], ["Co-detection", category]];
    }

    form.addEventListener("submit", event => {
        event.preventDefault();
        findSecondary();
    });
    query.addEventListener("input", () => {
        requestVersion++;
        secondary = null;
        resetMatches();
        renderPair();
    });
    match.addEventListener("change", () => {
        if (slide && primary?.targeted && match.value) loadSecondary(match.value, ++requestVersion);
    });
    scope.addEventListener("change", () => {
        if (secondary) renderPair();
    });
    overlay.addEventListener("change", refreshMap);

    update(null, null, null);
    return { update, spotFacts, colorsFor: index => overlay.checked && classes ? colors[classes[index]] ?? null : null };
};
