"use strict";

const spatial = Object.fromEntries([
    "catalog", "form", "slide", "query", "search-status", "match-control", "match", "status",
    "result", "gene", "summary", "feature-note", "source", "map", "scale", "zero", "histology", "fit", "spot", "spot-details",
    "region-form", "region-toggle", "region-draw-hint", "region-clear", "region-download", "region-status", "region-results", "region-mean",
    "pair-panel", "pair-map-link", "pair-legend", "pair-legend-a", "pair-legend-b", "pair-legend-outside", "expression-legend",
    "map-layer", "map-status", "histology-legend", "coverage-legend", "tissue-panel"
].map(name => [name, document.getElementById(`spatial-${name}`)]));
const regionInputs = ["x1", "y1", "x2", "y2"].map(name => document.getElementById(`spatial-region-${name}`));
const canvasContext = spatial.map.getContext("2d");
const expressionRamp = spatial["expression-legend"]?.querySelector(".spatial-ramp");
const mapLayers = new Map(Array.from(spatial["map-layer"]?.options ?? [], option => [option.value, option]));
const initialUrl = new URL(window.location.href);
const chapter = spatial.form.closest("[data-spatial-chapter]");
const formatCount = new Intl.NumberFormat();
const formatValue = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 });
const formatFraction = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 });
const colors = ["#e9c552", "#ee9b48", "#dc663d", "#bb3e4b", "#7a225e", "#3d184f"];
const imageError = "The registered image is unavailable. Spot coordinates are shown.";
let operation = 0;
let activeSlide;
let activeExpression;
let image;
let imageUnavailable = false;
let histologyPreference = spatial.histology.checked;
let mapLayer = "analysis";
let pairLegend;
let selected;
let values;
let windowPixels;
let limit;
let regionBounds;
let regionDrag;
let selectingRegion = false;
let regionFrame;
let mapZoom = 1;
const tissueView = window.createSpatialTissue?.();
const pairView = window.createSpatialPair?.({ request, redraw: refreshPairMap, setLegend: setPairLegend });
const patternsView = window.createSpatialPatterns?.({ request, expressionColor, mapBounds });
const regionComparison = window.createSpatialRegionComparison?.({ request, formatCount, formatValue });

async function request(path, params, signal) {
    const suffix = params ? `?${new URLSearchParams(params)}` : "";
    const finish = window.MultiSAIDLoading?.start("Loading spatial evidence…", {signal, announce: false});
    try {
        const response = await fetch(`/api/review/spatial/${path}${suffix}`, { signal });
        if (!response.ok) {
            const error = await response.json().catch(() => ({}));
            throw new Error(error.error || "The spatial reviewer is temporarily unavailable.");
        }
        return await response.json();
    } finally {
        finish?.();
    }
}

function mapBounds(section = activeSlide, fit = spatial.fit.checked) {
    const { image_width: width, image_height: height, spot_diameter: diameter } = section.slide;
    if (!fit) return [0, 0, width, height];
    const xs = section.spots.map(spot => spot.x);
    const ys = section.spots.map(spot => spot.y);
    const padding = Math.max(2 * diameter, 0.035 * width);
    const x = Math.max(0, Math.min(...xs) - padding);
    const y = Math.max(0, Math.min(...ys) - padding);
    return [x, y, Math.min(width, Math.max(...xs) + padding) - x,
        Math.min(height, Math.max(...ys) + padding) - y];
}

function expressionColor(normalized, max) {
    if (!Number.isFinite(normalized) || normalized <= 0 || !Number.isFinite(max) || max <= 0) return "#fff";
    return colors[Math.min(colors.length - 1, Math.floor(normalized / max * colors.length))];
}

function draw() {
    if (!activeSlide) return;
    windowPixels = mapBounds();
    if (mapZoom > 1) {
        const [left, top, width, height] = windowPixels;
        const visibleWidth = width / mapZoom;
        const visibleHeight = height / mapZoom;
        windowPixels = [left + (width - visibleWidth) / 2, top + (height - visibleHeight) / 2, visibleWidth, visibleHeight];
    }
    const [x0, y0, width, height] = windowPixels;
    const zoom = Math.min(1600 / width, 1600 / height);
    spatial.map.width = Math.round(width * zoom);
    spatial.map.height = Math.round(height * zoom);
    canvasContext.setTransform(zoom, 0, 0, zoom, -x0 * zoom, -y0 * zoom);
    canvasContext.fillStyle = "#edf1e9";
    canvasContext.fillRect(x0, y0, width, height);
    if (spatial.histology.checked && image?.complete && image.naturalWidth) {
        canvasContext.drawImage(image, 0, 0);
        if (mapLayer !== "histology") {
            canvasContext.fillStyle = "rgba(255,255,255,0.24)";
            canvasContext.fillRect(x0, y0, width, height);
        }
    }
    const overlay = regionDrag?.bounds || regionBounds;
    if (overlay && mapLayer !== "histology") {
        const [left, top, right, bottom] = overlay;
        canvasContext.fillStyle = "rgba(26,105,147,0.15)";
        canvasContext.fillRect(left, top, right - left, bottom - top);
    }
    const radius = activeSlide.slide.spot_diameter / 2;
    if (mapLayer !== "histology") {
        const coverage = mapLayer === "coverage";
        activeSlide.spots.forEach((spot, i) => {
            const paired = coverage ? null : pairView?.colorsFor(i);
            const value = coverage ? null : values?.get(i);
            const stain = coverage ? tissueView?.color(spot) : null;
            canvasContext.beginPath();
            canvasContext.arc(spot.x, spot.y, radius, 0, 2 * Math.PI);
            canvasContext.fillStyle = stain ?? paired?.fill ?? expressionColor(value?.[1], limit);
            canvasContext.strokeStyle = paired?.stroke ?? (value ? "#351a31" : "#596259");
            canvasContext.lineWidth = 0.13 * radius;
            canvasContext.fill();
            canvasContext.stroke();
        });
    }
    if (selected !== null) {
        const spot = activeSlide.spots[selected];
        canvasContext.beginPath();
        canvasContext.arc(spot.x, spot.y, radius * 1.42, 0, 2 * Math.PI);
        canvasContext.strokeStyle = "#fff";
        canvasContext.lineWidth = radius * 0.62;
        canvasContext.stroke();
        canvasContext.strokeStyle = "#172219";
        canvasContext.lineWidth = radius * 0.30;
        canvasContext.stroke();
    }
    const saved = regionComparison?.forSlide(activeSlide.slide.sample) ?? [];
    const outlines = overlay && !saved.includes(overlay) ? [...saved, overlay] : saved;
    for (const [left, top, right, bottom] of outlines) {
        canvasContext.strokeStyle = "#fff";
        canvasContext.lineWidth = 5 / zoom;
        canvasContext.strokeRect(left, top, right - left, bottom - top);
        canvasContext.strokeStyle = "#145d85";
        canvasContext.lineWidth = 2.5 / zoom;
        canvasContext.strokeRect(left, top, right - left, bottom - top);
    }
}

function setPairLegend(pair) {
    pairLegend = pair;
    if (spatial["pair-legend"]) {
        spatial["pair-map-link"].hidden = !pair;
        if (pair) {
            spatial["pair-legend-a"].textContent = `${pair.geneA} only`;
            spatial["pair-legend-b"].textContent = `${pair.geneB} only`;
            spatial["pair-legend-outside"].hidden = !pair.regionOnly;
        }
    }
    renderMapLegend();
}

function renderMapLegend() {
    const analysis = mapLayer === "analysis";
    if (spatial["expression-legend"]) spatial["expression-legend"].hidden = !analysis || Boolean(pairLegend);
    if (spatial["pair-legend"]) spatial["pair-legend"].hidden = !analysis || !pairLegend;
    if (spatial["histology-legend"]) spatial["histology-legend"].hidden = mapLayer !== "histology";
    if (spatial["coverage-legend"]) spatial["coverage-legend"].hidden = mapLayer !== "coverage";
    if (mapLayers.has("analysis")) mapLayers.get("analysis").textContent = pairLegend ? "Co-detection" : "Expression";
    if (!activeSlide) return;
    const sample = activeSlide.slide.sample;
    let label = `Retained spot locations on ${sample}.`;
    if (mapLayer === "histology") {
        label = `Registered H&E tissue image for ${sample}.`;
    } else if (mapLayer === "coverage") {
        label = `Registered stain coverage of retained spots on ${sample}.`;
    } else if (pairLegend) {
        const { geneA, geneB, regionOnly } = pairLegend;
        label = `${geneA} and ${geneB} co-detection on ${sample}, ${regionOnly ? "selected region" : "whole slide"}.`;
    } else if (activeExpression) {
        const { symbol, targeted, detected_spots: detected } = activeExpression;
        label = targeted
            ? `${symbol} expression on ${sample}. ${detected} retained spots have detected expression.`
            : `${sample} spot locations. ${symbol} is outside the probe panel.`;
    }
    spatial.map.setAttribute("aria-label", label);
}

function syncHistologyControls() {
    const option = mapLayers.get("histology");
    if (option) option.disabled = imageUnavailable;
    spatial.histology.disabled = mapLayer === "histology" || imageUnavailable;
    spatial.histology.checked = !imageUnavailable && (mapLayer === "histology" || histologyPreference);
}

function setUrlParameter(name, value) {
    const url = new URL(window.location.href);
    if (value) url.searchParams.set(name, value);
    else url.searchParams.delete(name);
    if (url.href !== window.location.href) history.replaceState(history.state, "", url);
}

function setMapLayer(layer) {
    if (spatial["map-layer"]) {
        const previous = mapLayer;
        const option = mapLayers.get(layer);
        mapLayer = option && !option.disabled ? layer : "analysis";
        spatial["map-layer"].value = mapLayer;
        setUrlParameter("layer", mapLayer === "analysis" ? null : mapLayer);
        if (mapLayer !== "analysis" && mapLayer !== previous && spatial["tissue-panel"]) {
            spatial["tissue-panel"].open = true;
        }
    }
    syncHistologyControls();
    renderImageStatus();
    renderMapLegend();
    if (activeSlide) selectSpot(selected ?? null);
}

function refreshPairMap() {
    if (activeSlide) selectSpot(selected ?? null);
}

function replaceFacts(list, entries) {
    list.replaceChildren(...entries.map(([label, text]) => {
        const row = document.createElement("div");
        const title = document.createElement("dt");
        const detail = document.createElement("dd");
        title.textContent = label;
        detail.textContent = text;
        row.append(title, detail);
        return row;
    }));
}

function selectSpot(index) {
    selected = index;
    spatial.spot.value = index === null ? "" : index;
    const spot = index === null ? null : activeSlide.spots[index];
    const [count, value] = values?.get(index) || [0, 0];
    const measured = activeExpression?.targeted || count;
    const entries = spot ? [
        ...(activeExpression ? [
            ["Gene UMI", measured ? formatCount.format(count) : "Outside panel"],
            ["Log-normalized expression", measured ? formatValue.format(value) : "Outside panel"]
        ] : []),
        ["Panel spot UMI", formatCount.format(spot.panel_umi)],
        ["Total spot UMI", formatCount.format(spot.total_umi)],
        ["Registered stain coverage", `${formatValue.format(100 * spot.stain_fraction)}%`],
        ...(mapLayer === "analysis" ? pairView?.spotFacts?.(index) || [] : [])
    ] : [["Selection", "Use the map or choose a barcode."]];
    replaceFacts(spatial["spot-details"], entries);
    draw();
}

function mapPoint(event) {
    const bounds = spatial.map.getBoundingClientRect();
    const [left, top, width, height] = windowPixels;
    const x = left + width * clamp((event.clientX - bounds.left) / bounds.width, 1);
    const y = top + height * clamp((event.clientY - bounds.top) / bounds.height, 1);
    return { x, y, pixelsPerClientX: width / bounds.width };
}

function clamp(value, max) {
    return Math.min(max, Math.max(0, value));
}

function rectangle(x1, y1, x2, y2) {
    const { image_width: width, image_height: height } = activeSlide.slide;
    return [clamp(Math.min(x1, x2), width), clamp(Math.min(y1, y2), height),
        clamp(Math.max(x1, x2), width), clamp(Math.max(y1, y2), height)];
}

function regionMembers() {
    const [left, top, right, bottom] = regionBounds;
    return activeSlide.spots.flatMap((spot, index) => {
        const { x, y } = spot;
        // Missing sparse entries represent zeros for measured features. Off-panel values are withheld by callers.
        return x >= left && x <= right && y >= top && y <= bottom
            ? [{ spot, measurement: values?.get(index) || [0, 0] }]
            : [];
    });
}

function renderRegion() {
    if (!spatial["region-form"]) return;
    spatial["region-clear"].disabled = !regionBounds && !selectingRegion;
    const status = spatial["region-status"];
    const results = spatial["region-results"];
    if (spatial["region-mean"]) spatial["region-mean"].hidden = !activeExpression;
    if (!regionBounds) {
        spatial["region-download"].disabled = true;
        status.textContent = selectingRegion ? "Drag on the map to draw a region." : "Draw a rectangle or enter its coordinates.";
        results.hidden = true;
        results.replaceChildren();
        return;
    }

    const members = regionMembers();
    const retained = members.length;
    spatial["region-download"].disabled = retained === 0 || !activeExpression;
    status.textContent = retained
        ? `${formatCount.format(retained)} retained ${retained === 1 ? "spot" : "spots"} in region.`
        : "The region contains no retained spot centers.";
    const facts = [["Retained spots", formatCount.format(retained)]];
    if (activeExpression) {
        const detected = members.filter(({ measurement }) => measurement[0] > 0).length;
        const umi = members.reduce((sum, { measurement }) => sum + measurement[0], 0);
        const normalized = members.reduce((sum, { measurement }) => sum + measurement[1], 0);
        const measured = value => activeExpression.targeted ? value : "Outside panel";
        facts.push(
            ["Detected spots", measured(formatCount.format(detected))],
            ["Detection fraction", measured(retained ? formatFraction.format(detected / retained) : "Unavailable")],
            ["Gene UMIs", measured(formatCount.format(umi))],
            ["Mean log-normalized expression", measured(retained ? formatValue.format(normalized / retained) : "Unavailable")]
        );
    }
    replaceFacts(results, facts);
    results.hidden = false;
}

function commitRegion(coordinates) {
    if (!coordinates.every(Number.isFinite)) {
        spatial["region-status"].textContent = "Enter all four region coordinates.";
        return;
    }
    const bounds = rectangle(...coordinates);
    if (bounds[0] === bounds[2] || bounds[1] === bounds[3]) {
        spatial["region-status"].textContent = "Choose a region with positive width and height within the image.";
        draw();
        return;
    }
    regionBounds = bounds;
    regionComparison?.add(activeSlide, bounds);
    regionInputs.forEach((input, index) => { input.value = bounds[index]; });
    renderRegion();
    pairView?.update(activeSlide, activeExpression, regionBounds);
    tissueView?.update(activeSlide, regionBounds);
    draw();
}

function cancelRegionDrag() {
    if (!regionDrag) return;
    const { id } = regionDrag;
    regionDrag = null;
    if (spatial.map.hasPointerCapture(id)) spatial.map.releasePointerCapture(id);
}

function setRegionMode(enabled) {
    if (!spatial["region-form"]) return;
    selectingRegion = enabled;
    if (!enabled) cancelRegionDrag();
    spatial["region-toggle"].setAttribute("aria-pressed", String(enabled));
    if (spatial["region-draw-hint"]) spatial["region-draw-hint"].hidden = !enabled;
    spatial.map.classList.toggle("is-selecting-region", enabled);
    renderRegion();
    if (enabled) spatial["region-status"].textContent = "Drag on the map to draw a region.";
}

function clearRegion() {
    if (!spatial["region-form"]) return;
    regionBounds = null;
    regionInputs.forEach(input => { input.value = ""; });
    setRegionMode(false);
    pairView?.update(activeSlide, activeExpression, regionBounds);
    tissueView?.update(activeSlide, regionBounds);
}

function csvCell(value) {
    const text = typeof value === "string" && /^(?:[\t\r\n]|\s*[=+@-])/.test(value) ? `'${value}` : String(value);
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function downloadRegion() {
    if (!regionBounds || !activeExpression) return;
    const { study, sample, geo_sample: geoSample } = activeSlide.slide;
    const { id: featureId, targeted } = activeExpression;
    const header = ["study", "slide", "geo_sample", "barcode", "x_image_px", "y_image_px", "total_spot_umi",
        "panel_spot_umi", "registered_stain_fraction", "gene_id", "gene_umi", "log1p_umi_per_10000_panel_umi"];
    const rows = regionMembers().map(({ spot, measurement }) => [
        study, sample, geoSample, spot.barcode, spot.x, spot.y, spot.total_umi, spot.panel_umi,
        spot.stain_fraction, featureId, ...(targeted ? measurement : ["", ""])
    ]);
    if (!rows.length) return;
    const csv = [header, ...rows].map(row => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${sample}-${featureId}-region.csv`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function renderImageStatus() {
    if (spatial["map-status"]) {
        spatial["map-status"].textContent = imageUnavailable ? imageError
            : mapLayer === "histology" && image && !image.complete ? "Loading registered H&E…" : "";
    } else if (imageUnavailable) {
        spatial.status.textContent = imageError;
    }
}

function resetSlide() {
    spatial.result.hidden = true;
    if (activeSlide) patternsView?.update(null, null);
    activeSlide = null;
    activeExpression = null;
    image = null;
    imageUnavailable = false;
    selected = null;
    values = null;
    windowPixels = null;
    mapZoom = 1;
    clearRegion();
    renderImageStatus();
    syncHistologyControls();
}

function clearExpression() {
    if (!activeSlide) return;
    activeExpression = null;
    values = null;
    limit = 0;
    spatial.gene.textContent = activeSlide.slide.sample;
    spatial.summary.textContent = "";
    spatial["feature-note"].hidden = true;
    if (spatial["pair-panel"]) spatial["pair-panel"].hidden = true;
    if (expressionRamp) expressionRamp.hidden = true;
    spatial.scale.textContent = "Choose a matching gene to show expression.";
    spatial.zero.textContent = "Retained spot";
    pairView?.update(activeSlide, null, regionBounds);
    patternsView?.update(activeSlide, null);
    regionComparison?.update(activeSlide, null);
    renderMapLegend();
    selectSpot(selected);
    renderRegion();
}

function showSlide(slide) {
    activeSlide = slide;
    const { sample, geo_sample: geoSample } = slide.slide;
    setUrlParameter("dataset", sample);
    if (chapter) setUrlParameter("id", null);
    if (chapter) document.dispatchEvent(new CustomEvent("multisaid:spatial-slide", { detail: slide.slide }));
    const options = slide.spots.map(({ barcode }, i) => new Option(barcode, i));
    options.sort((a, b) => a.text.localeCompare(b.text));
    spatial.spot.replaceChildren(new Option("Choose a barcode", ""), ...options);
    spatial.source.href = `https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=${encodeURIComponent(geoSample)}`;
    const pendingImage = new Image();
    image = pendingImage;
    pendingImage.onload = () => {
        if (pendingImage === image) {
            renderImageStatus();
            draw();
        }
    };
    pendingImage.onerror = () => {
        if (pendingImage === image) {
            imageUnavailable = true;
            setMapLayer(mapLayer === "histology" ? "coverage" : mapLayer);
        }
    };
    pendingImage.src = `/api/review/spatial/histology?${new URLSearchParams({ slide: sample })}`;
    renderImageStatus();
    tissueView?.update(slide, regionBounds);
    clearExpression();
    spatial.result.hidden = false;
    if (regionComparison) setRegionMode(true);
}

function showExpression(expression) {
    const { slide } = activeSlide;
    values = new Map(expression.values.map(([i, count, value]) => [i, [count, value]]));
    activeExpression = expression;
    if (chapter) {
        setUrlParameter("gene", expression.id);
        document.dispatchEvent(new Event("multisaid:spatial-feature"));
    }
    regionComparison?.update(activeSlide, expression);
    limit = Math.max(0, ...expression.values.map(row => row[2]));
    spatial.gene.textContent = `${expression.symbol} · ${slide.sample}`;
    spatial.summary.textContent = expression.targeted
        ? `${expression.id} · ${formatCount.format(expression.detected_spots)} of ${formatCount.format(expression.total_spots)} retained spots detected · ${formatCount.format(expression.umi)} UMIs`
        : expression.id;
    spatial["feature-note"].hidden = expression.targeted;
    spatial["feature-note"].textContent = `Outside the deposited ${slide.panel}. Expression is unavailable for this feature.`;
    if (spatial["pair-panel"]) spatial["pair-panel"].hidden = !pairView;
    if (expressionRamp) expressionRamp.hidden = false;
    spatial.scale.textContent = limit > 0
        ? `Detected expression · 0–${formatValue.format(limit)} log(1 + UMI per 10,000 panel UMIs)`
        : expression.targeted ? "No retained spot has detected expression" : "Feature outside the probe panel";
    spatial.zero.textContent = expression.targeted ? "Undetected retained spot" : "Retained spot without panel coverage";
    pairView?.update(activeSlide, expression, regionBounds);
    patternsView?.update(activeSlide, expression);
    renderMapLegend();
    selectSpot(selected);
    renderRegion();
    spatial.status.textContent = imageUnavailable && !spatial["map-status"] ? imageError : "";
}

async function loadExpression(gene, issued) {
    const sample = spatial.slide.value;
    spatial.status.textContent = "Loading spot expression…";
    const expression = await request("expression", { slide: sample, gene });
    if (issued === operation) showExpression(expression);
}

function showError(error, issued) {
    if (issued === operation) {
        clearExpression();
        spatial.status.textContent = error.message;
    }
}

async function search() {
    const issued = ++operation;
    const sample = spatial.slide.value;
    if (!sample) return;
    const q = spatial.query.value.trim();
    if (activeSlide?.slide.sample !== sample) resetSlide();
    spatial["match-control"].hidden = true;
    spatial["search-status"].textContent = "";
    spatial.status.textContent = "Searching the slide's expression matrix…";
    try {
        const slideRequest = activeSlide || request("slide", { slide: sample }).then(slide => {
            if (issued === operation) showSlide(slide);
        });
        const [answer] = await Promise.all([request("search", { slide: sample, q }), slideRequest]);
        if (issued !== operation) return;
        if (!answer.matches.length) {
            clearExpression();
            spatial.status.textContent = "No matching feature on this slide.";
            return;
        }
        spatial.match.replaceChildren(...answer.matches.map(({ id, symbol, targeted, detected_spots: detected }) =>
            new Option(`${symbol} · ${id} · ${targeted ? `${formatCount.format(detected)} detected spots` : "Outside panel"}`, id)));
        spatial["match-control"].hidden = answer.matches.length === 1;
        if (answer.more) spatial["search-status"].textContent = "Showing the first 20 matches. Enter a longer query to narrow the results.";
        await loadExpression(spatial.match.value, issued);
    } catch (error) {
        showError(error, issued);
    }
}

spatial.form.addEventListener("submit", event => {
    event.preventDefault();
    search();
});
spatial.slide.addEventListener("change", search);
spatial.match.addEventListener("change", () => {
    const issued = ++operation;
    loadExpression(spatial.match.value, issued).catch(error => showError(error, issued));
});
spatial["map-layer"]?.addEventListener("change", () => setMapLayer(spatial["map-layer"].value));
spatial["pair-map-link"]?.addEventListener("click", () => setMapLayer("analysis"));
spatial.histology.addEventListener("change", () => {
    histologyPreference = spatial.histology.checked;
    draw();
});
spatial.fit.addEventListener("change", draw);
chapter?.querySelectorAll("[data-st-map-zoom]").forEach(button => button.addEventListener("click", () => {
    const action = button.dataset.stMapZoom;
    mapZoom = action === "reset" ? 1 : Math.max(1, Math.min(4, mapZoom * (action === "in" ? 1.3 : 1 / 1.3)));
    draw();
}));
spatial.spot.addEventListener("change", () => selectSpot(spatial.spot.value === "" ? null : Number(spatial.spot.value)));
spatial.map.addEventListener("click", event => {
    if (selectingRegion || !windowPixels) return;
    const { x, y, pixelsPerClientX } = mapPoint(event);
    let nearest = null;
    let distance = Math.max(activeSlide.slide.spot_diameter * 0.72, 7 * pixelsPerClientX);
    activeSlide.spots.forEach((spot, index) => {
        const delta = Math.hypot(spot.x - x, spot.y - y);
        if (delta < distance) {
            nearest = index;
            distance = delta;
        }
    });
    selectSpot(nearest);
});

if (spatial["region-form"]) {
    spatial["region-form"].addEventListener("submit", event => {
        event.preventDefault();
        if (activeSlide) commitRegion(regionInputs.map(input => input.valueAsNumber));
    });
    spatial["region-toggle"].addEventListener("click", () => {
        setRegionMode(!selectingRegion);
        draw();
    });
    spatial["region-clear"].addEventListener("click", () => {
        regionComparison?.clear();
        clearRegion();
        if (regionComparison) setRegionMode(true);
        draw();
    });
    spatial["region-download"].addEventListener("click", downloadRegion);
    spatial.map.addEventListener("pointerdown", event => {
        if (!selectingRegion || event.button !== 0 || regionDrag || !windowPixels) return;
        event.preventDefault();
        const { x, y } = mapPoint(event);
        spatial.map.setPointerCapture(event.pointerId);
        regionDrag = { id: event.pointerId, x, y };
    });
    spatial.map.addEventListener("pointermove", event => {
        if (event.pointerId !== regionDrag?.id) return;
        const { x, y } = mapPoint(event);
        regionDrag.bounds = rectangle(regionDrag.x, regionDrag.y, x, y);
        if (!regionFrame) regionFrame = requestAnimationFrame(() => {
            regionFrame = null;
            draw();
        });
    });
    spatial.map.addEventListener("pointerup", event => {
        if (event.pointerId !== regionDrag?.id) return;
        const { x, y } = mapPoint(event);
        const coordinates = [regionDrag.x, regionDrag.y, x, y].map(value => Number(value.toFixed(4)));
        cancelRegionDrag();
        commitRegion(coordinates);
    });
    const cancel = event => {
        if (event.pointerId !== regionDrag?.id) return;
        cancelRegionDrag();
        spatial["region-status"].textContent = "Drawing canceled. Drag on the map to try again.";
        draw();
    };
    spatial.map.addEventListener("pointercancel", cancel);
    spatial.map.addEventListener("lostpointercapture", cancel);
}

const requestedLayers = initialUrl.searchParams.getAll("layer");
const requestedLayer = requestedLayers.length === 1 ? requestedLayers[0] : chapter?.dataset.initialLayer ?? "analysis";
setMapLayer(requestedLayer);

request("catalog").then(catalog => {
    patternsView?.setCatalog(catalog.slides);
    spatial.slide.replaceChildren(...catalog.slides.map(slide =>
        new Option(`${slide.sample} · ${slide.geo_sample} · ${formatCount.format(slide.retained_spots)} retained spots`, slide.sample)));
    const count = catalog.slides.length;
    const access = document.body.dataset.release === "public-data" ? "" : " · Private preview";
    spatial.catalog.textContent = `${count} reviewed Visium ${count === 1 ? "slide" : "slides"} · ${catalog.catalog}${access}`;
    spatial.form.hidden = false;

    const requested = initialUrl.searchParams.getAll("dataset");
    const chapterSlide = chapter?.dataset.requestedSlide;
    const datasets = chapterSlide && requested.length < 2 ? [chapterSlide] : requested;
    if (datasets.length) {
        if (datasets.length !== 1 || !catalog.slides.some(slide => slide.sample === datasets[0])) {
            const prompt = new Option("Choose a slide", "");
            prompt.disabled = true;
            spatial.slide.prepend(prompt);
            spatial.slide.value = "";
            spatial.status.textContent = chapter ? "The registered Visium tools are not connected for this sample. Choose a registered slide to explore its expression."
                : "The requested spatial dataset is unavailable. Choose a slide to explore its expression.";
            return;
        }
        spatial.slide.value = datasets[0];
    }
    search();
}).catch(error => {
    spatial.catalog.textContent = error.message;
});
