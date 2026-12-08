"use strict";

window.createSpatialPatterns = function createSpatialPatterns({ request, expressionColor, mapBounds }) {
    const controls = Object.fromEntries([
        "panel", "form", "slide", "histology", "status", "results", "scale", "zero", "ramp",
        "a", "a-title", "a-stats", "a-source", "b", "b-title", "b-stats", "b-source"
    ].map(name => [name, document.getElementById(`spatial-patterns-${name}`)]));
    const { panel, form, slide, histology, status, results, scale, zero, ramp } = controls;
    const chapter = panel.closest('[data-spatial-chapter="cross-study"]');
    const submit = form.querySelector('button[type="submit"]');
    const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 });
    const percent = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 });
    const units = ["spot_index", "umi", "log1p_umi_per_10000_panel_umi"];
    const samplePattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
    const requested = new URL(window.location.href).searchParams.getAll("compare");
    let preferred = requested.length === 1 && samplePattern.test(requested[0]) ? requested[0] : null;
    let directEntry = requested.length > 0;
    let catalog;
    let section;
    let primary;
    let selectionNotice = "";
    let pending;
    let displayed;

    function setAddress(sample) {
        const url = new URL(window.location.href);
        if (sample) url.searchParams.set("compare", sample);
        else url.searchParams.delete("compare");
        if (url.href !== window.location.href) history.replaceState(history.state, "", url);
    }

    function registered(record) {
        return record?.study === "GSE312129" && record.species === "human" && record.platform === "Visium" &&
            typeof record.sample === "string" && samplePattern.test(record.sample) &&
            typeof record.panel === "string" && Boolean(record.panel) && /^GSM\d+$/.test(record.geo_sample);
    }

    function matchingRecord(record, expected) {
        return registered(record) && record.sample === expected?.sample && record.panel === expected.panel &&
            record.geo_sample === expected.geo_sample;
    }

    function invalidate() {
        pending?.abort();
        pending = null;
        displayed = null;
        results.hidden = true;
        histology.disabled = true;
    }

    function setOptions() {
        const draft = slide.value;
        const anchor = catalog.find(record => matchingRecord(section.slide, record));
        const neighbors = anchor ? catalog.filter(record => record.sample !== anchor.sample && record.panel === anchor.panel) : [];
        slide.replaceChildren(new Option("Choose a slide", "", false, true), ...neighbors.map(record =>
            new Option(`${record.sample} · ${record.geo_sample}`, record.sample)));
        slide.value = neighbors.some(record => record.sample === (preferred || draft)) ? preferred || draft : "";
        slide.disabled = neighbors.length === 0;
        return neighbors;
    }

    function readiness() {
        if (!primary) return "Find a gene to compare its expression across slides.";
        if (primary.targeted === false) {
            return `Comparison unavailable because ${primary.symbol || primary.id} is outside the deposited probe panel.`;
        }
        if (primary.targeted !== true) return "The current feature has no available expression measurements.";
        return "";
    }

    function reconcile() {
        invalidate();
        panel.hidden = !section || !catalog;
        submit.disabled = true;
        if (panel.hidden) return;

        const options = setOptions();
        const invalid = (directEntry || preferred) && !options.some(record => record.sample === preferred);
        if (directEntry) {
            panel.open = true;
            directEntry = false;
        }
        const sameSlide = preferred === section.slide.sample;
        if (invalid) {
            preferred = null;
            setAddress(null);
            selectionNotice = sameSlide ? "Choose a different slide for comparison."
                : "The requested comparison slide is unavailable. Choose another slide.";
        }
        if (chapter && !preferred && !selectionNotice && options.length) {
            preferred = slide.value || options[0].sample;
            slide.value = preferred;
        }
        const unavailable = readiness();
        submit.disabled = Boolean(unavailable || !slide.value);
        if (selectionNotice) {
            status.textContent = selectionNotice;
        } else if (!options.length) {
            status.textContent = "No compatible registered comparison slide is available.";
        } else if (unavailable) {
            status.textContent = unavailable;
        } else if (preferred) {
            compare(options.find(record => record.sample === preferred));
        } else {
            status.textContent = "Choose a second slide to compare with the current slide.";
        }
    }

    function matchingExpression(expression, sample, id) {
        return expression?.slide === sample && expression.id === id &&
            Array.isArray(expression.value_columns) && expression.value_columns.length === units.length &&
            units.every((unit, i) => expression.value_columns[i] === unit);
    }

    function observations(coordinates, expression, id) {
        const { slide: record, spots } = coordinates;
        if (!matchingExpression(expression, record.sample, id)) {
            throw new Error(`The feature identity or normalization did not match on ${record.sample}.`);
        }
        if (expression.targeted === false) throw new Error(`${expression.symbol || id} is outside the deposited probe panel on ${record.sample}.`);
        if (expression.targeted !== true || !Array.isArray(spots) || !spots.length || spots.length !== record.retained_spots ||
            expression.total_spots !== spots.length || !Array.isArray(expression.values) ||
            expression.detected_spots !== expression.values.length ||
            ![record.image_width, record.image_height, record.spot_diameter].every(value => Number.isFinite(value) && value > 0) ||
            spots.some(spot => !Number.isFinite(spot?.x) || spot.x < 0 || spot.x >= record.image_width ||
                !Number.isFinite(spot?.y) || spot.y < 0 || spot.y >= record.image_height)) {
            throw new Error(`Complete registered expression data are unavailable on ${record.sample}.`);
        }
        const values = new Map();
        let maximum = 0;
        let umis = 0;
        for (const entry of expression.values) {
            const [index, count, normalized] = Array.isArray(entry) ? entry : [];
            if (!Number.isSafeInteger(index) || index < 0 || index >= spots.length || values.has(index) ||
                !Number.isSafeInteger(count) || count <= 0 || !Number.isFinite(normalized) || normalized <= 0) {
                throw new Error(`Spot measurements could not be verified on ${record.sample}.`);
            }
            values.set(index, normalized);
            maximum = Math.max(maximum, normalized);
            umis += count;
        }
        if (umis !== expression.umi) throw new Error(`The reported gene UMIs did not reconcile on ${record.sample}.`);
        return { coordinates, record, values, maximum, expression, imageState: null };
    }

    function drawMap(side, maximum) {
        const { canvas, coordinates, record, image, imageState, values } = side;
        const [left, top, width, height] = mapBounds(coordinates, true);
        const zoom = Math.min(1600 / width, 1600 / height);
        canvas.width = Math.round(width * zoom);
        canvas.height = Math.round(height * zoom);
        const context = canvas.getContext("2d");
        context.setTransform(zoom, 0, 0, zoom, -left * zoom, -top * zoom);
        context.fillStyle = "#edf1e9";
        context.fillRect(left, top, width, height);
        if (histology.checked && imageState === "ready") {
            context.drawImage(image, 0, 0);
            context.fillStyle = "rgba(255,255,255,0.24)";
            context.fillRect(left, top, width, height);
        }
        const radius = record.spot_diameter / 2;
        coordinates.spots.forEach(({ x, y }, index) => {
            const normalized = values.get(index) ?? 0;
            context.beginPath();
            context.arc(x, y, radius, 0, 2 * Math.PI);
            context.fillStyle = expressionColor(normalized, maximum);
            context.strokeStyle = normalized ? "#351a31" : "#596259";
            context.lineWidth = 0.13 * radius;
            context.fill();
            context.stroke();
        });
    }

    function renderStatus(view) {
        const loading = view.sides.filter(side => side.imageState === "loading").map(side => side.record.sample);
        const missing = view.sides.filter(side => side.imageState === "unavailable").map(side => side.record.sample);
        const messages = [view.message];
        if (histology.checked && loading.length) messages.push(`Loading registered histology for ${loading.join(" and ")}.`);
        if (histology.checked && missing.length) {
            messages.push(`Registered histology is unavailable for ${missing.join(" and ")}. Measured spots are shown.`);
        }
        status.textContent = messages.join(" ");
    }

    function drawComparison() {
        const view = displayed;
        if (!view) return;
        for (const side of view.sides) {
            if (histology.checked && !side.imageState) {
                const image = new Image();
                side.image = image;
                side.imageState = "loading";
                const settled = ready => {
                    if (displayed !== view) return;
                    side.imageState = ready ? "ready" : "unavailable";
                    drawMap(side, view.maximum);
                    renderStatus(view);
                };
                image.onload = () => settled(image.naturalWidth === side.record.image_width &&
                    image.naturalHeight === side.record.image_height);
                image.onerror = () => settled(false);
                image.src = `/api/review/spatial/histology?${new URLSearchParams({ slide: side.record.sample })}`;
            }
            drawMap(side, view.maximum);
        }
        renderStatus(view);
    }

    function facts(target, entries) {
        target.replaceChildren(...entries.map(([name, value]) => {
            const row = document.createElement("div");
            const label = document.createElement("dt");
            const text = document.createElement("dd");
            label.textContent = name;
            text.textContent = value;
            row.append(label, text);
            return row;
        }));
    }

    function renderComparison(a, b) {
        const maximum = Math.max(a.maximum, b.maximum);
        const range = `0–${number.format(maximum)}`;
        const feature = a.expression.symbol || a.expression.id;
        for (const [key, side] of [["a", a], ["b", b]]) {
            const { sample, geo_sample: accession } = side.record;
            const { detected_spots: detected, total_spots: retained, umi } = side.expression;
            const count = `${number.format(detected)} of ${number.format(retained)}`;
            controls[`${key}-title`].textContent = sample;
            controls[`${key}-source`].href = `https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=${encodeURIComponent(accession)}`;
            controls[`${key}-source`].setAttribute("aria-label", `GEO slide record for ${sample} (${accession})`);
            facts(controls[`${key}-stats`], [
                ["Detected spots", count], ["Detection fraction", percent.format(detected / retained)], ["Gene UMIs", number.format(umi)]
            ]);
            side.canvas = controls[key];
            side.canvas.setAttribute("aria-label", `${feature} expression on ${sample}. ${count} retained spots have detected expression. Shared scale ${range} log(1 + UMI per 10,000 panel UMIs).`);
        }
        scale.textContent = `Shared scale: ${range} log(1 + UMI per 10,000 panel UMIs)`;
        zero.textContent = "Undetected retained spot (0)";
        if (ramp) ramp.hidden = maximum === 0;
        const message = maximum === 0
            ? `${feature} was measured on both slides. No retained spots detected this feature on either slide.`
            : `Comparing ${feature} (${a.expression.id}) on ${a.record.sample} and ${b.record.sample}.`;
        displayed = { sides: [a, b], maximum, message };
        histology.disabled = false;
        results.hidden = false;
        drawComparison();
    }

    async function compare(record) {
        const finishLoading = window.MultiSAIDLoading?.start("Loading expression for both regions…");
        try {
            invalidate();
            const source = section;
            const feature = primary;
            const attempt = new AbortController();
            pending = attempt;
            submit.disabled = true;
            status.textContent = `Loading ${record.sample} for comparison…`;
            try {
                const first = observations(source, feature, feature.id);
                const [coordinates, expression] = await Promise.all([
                    request("slide", { slide: record.sample }, attempt.signal),
                    request("expression", { slide: record.sample, gene: feature.id }, attempt.signal),
                ]);
                if (pending !== attempt) return;
                if (!matchingRecord(coordinates?.slide, record) || coordinates.slide.panel !== source.slide.panel) {
                    preferred = null;
                    setAddress(null);
                    throw new Error("The returned slide does not match the registered comparison slide.");
                }
                if (!matchingExpression(expression, record.sample, feature.id) || expression.targeted === false) setAddress(null);
                renderComparison(first, observations(coordinates, expression, feature.id));
                setAddress(record.sample);
            } catch (error) {
                if (pending !== attempt) return;
                invalidate();
                status.textContent = `Comparison unavailable. ${error.message}`;
            }
            pending = null;
            submit.disabled = Boolean(readiness() || !slide.value);
        } finally {
            finishLoading?.();
        }
    }

    form.addEventListener("submit", event => {
        event.preventDefault();
        if (submit.disabled) return;
        const comparison = catalog.find(record => record.sample === slide.value);
        if (!comparison) return;
        preferred = comparison.sample;
        compare(comparison);
    });
    slide.addEventListener("change", () => {
        if (preferred !== slide.value) {
            preferred = null;
            selectionNotice = "";
            setAddress(null);
            reconcile();
        }
    });
    histology.addEventListener("change", drawComparison);

    return {
        setCatalog(slides) {
            const records = Array.isArray(slides) ? slides.filter(registered) : [];
            const counts = new Map();
            for (const record of records) counts.set(record.sample, (counts.get(record.sample) ?? 0) + 1);
            catalog = records.filter(record => counts.get(record.sample) === 1);
            reconcile();
        },
        update(slideSection, expression) {
            if (section === slideSection && primary === expression) return;
            section = slideSection;
            primary = expression;
            reconcile();
        }
    };
};
