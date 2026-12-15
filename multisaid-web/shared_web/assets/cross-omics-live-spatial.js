"use strict";

(() => {
    const routes = "/api/review/spatial/";
    const modes = ["compartment", "neighborhood"];
    const regions = ["Reference", "Comparison"];
    const colors = ["#337ab7", "#a94622"];

    function node(tag, label) {
        const element = document.createElement(tag);
        if (label) element.textContent = label;
        return element;
    }

    function control(label, input) {
        const wrapper = node("label", label);
        wrapper.append(input);
        return wrapper;
    }

    function button(label, handler) {
        const item = node("button", label);
        item.type = "button";
        item.className = "secondary";
        item.addEventListener("click", handler);
        return item;
    }

    function inputs(names, wrapper) {
        return names.map(name => {
            const input = node("input");
            input.type = "number";
            input.min = "0";
            input.step = "any";
            wrapper.append(control(name, input));
            return input;
        });
    }

    async function read(route, params, signal) {
        const query = params ? `?${new URLSearchParams(params)}` : "";
        const controller = new AbortController();
        const stop = () => controller.abort();
        if (signal?.aborted) stop();
        signal?.addEventListener("abort", stop, {once: true});
        const timeout = setTimeout(stop, 30000);
        try {
            const response = await fetch(routes + route + query, {
                signal: controller.signal, headers: {Accept: "application/json"},
            });
            if (response.status === 404 && route === "expression") return null;
            if (!response.ok) throw new Error("Spatial " + route + " returned HTTP " + response.status + ". Try again.");
            return await response.json();
        } catch (error) {
            if (controller.signal.aborted && !signal?.aborted) throw new Error("Spatial " + route + " timed out. Try again.");
            throw error;
        } finally {
            clearTimeout(timeout);
            signal?.removeEventListener("abort", stop);
        }
    }

    // Visium sample titles in the GSE312129 family record. Do not turn
    // accession order into an inferred Multiome or donor assignment.
    const visium = new Map([
        ["GSM9338171", "SSC1"], ["GSM9338172", "SSC2"], ["GSM9338173", "SSC3"],
        ["GSM9338174", "SSC4"], ["GSM9338175", "SSC5"], ["GSM9338176", "SSC6"],
        ["GSM9338177", "SSC7"], ["GSM9338178", "SSC8"], ["GSM9338179", "SSC9"],
        ["GSM9338180", "SSC10"],
    ]);
    function donorFor(slide) {
        if (slide.study === "GSE312129" && visium.get(slide.geo_sample) === slide.sample && slide.sample) {
            return "GSE312129/" + slide.sample.replace("SSC", "SSc");
        }
        return null;
    }

    function coordinates(fields) {
        return fields.map(field => field.value.trim() ? Number(field.value) : NaN);
    }

    function within(point, width, height) {
        const [x, y] = point;
        return Number.isFinite(x) && Number.isFinite(y) && x >= 0 && x < width && y >= 0 && y < height;
    }

    function validRect(box, width, height) {
        const [x1, y1, x2, y2] = box;
        return within([x1, y1], width, height) && Number.isFinite(x2) && Number.isFinite(y2)
            && x2 > x1 && y2 > y1 && x2 <= width && y2 <= height;
    }

    function contains(box, x, y) {
        return x >= box[0] && y >= box[1] && x < box[2] && y < box[3];
    }

    function overlap(a, b) {
        return a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
    }

    function create(container, {onChange = () => {}, onSlide = () => {}} = {}) {
        container.classList.add("live-spatial");
        const select = node("select");
        select.disabled = true;
        const source = node("a");
        source.hidden = true;
        const status = node("p", "Loading registered Visium sections…");
        status.className = "live-spatial-status";
        status.setAttribute("role", "status");
        const retry = button("Retry section", () => loadSlide(select.value));
        retry.hidden = true;
        const canvas = node("canvas");
        canvas.hidden = true;
        canvas.setAttribute("role", "img");
        const map = node("figure");
        map.append(canvas);
        const context = canvas.getContext("2d");

        const regionControls = node("div");
        const drawing = node("select");
        regions.forEach((label, index) => drawing.append(new Option(label, index)));
        regionControls.append(control("Region to draw on the image", drawing));
        const regionFields = regions.map(label => {
            const fieldset = node("fieldset");
            const grid = node("div");
            grid.className = "live-spatial-coordinates";
            fieldset.append(node("legend", `${label} rectangle (image pixels)`), grid);
            regionControls.append(fieldset);
            return inputs(["Left x", "Top y", "Right x", "Bottom y"], grid);
        });

        const anchorControls = node("div");
        const anchorGrid = node("div");
        anchorGrid.className = "live-spatial-coordinates";
        const anchorFields = inputs(["Anchor x", "Anchor y"], anchorGrid);
        const anchorList = node("ul");
        anchorControls.append(node("p", "Mark an anchor by clicking the registered image or entering its image coordinates."),
            anchorGrid, button("Add anchor", () => addAnchor(coordinates(anchorFields))), anchorList);

        const saveButton = button("Save slide selection", save);
        saveButton.disabled = true;
        const savedList = node("ul");
        const selection = node("div");
        selection.className = "live-spatial-editor";
        selection.append(regionControls, anchorControls, saveButton, savedList);
        const layout = node("div");
        layout.className = "live-spatial-layout";
        layout.append(map, selection);
        container.append(control("Registered Visium section", select), source, status, retry, layout);
        const radius = document.getElementById("research-radius");
        radius.addEventListener("input", () => repaint());
        const measurementCache = new Map();
        const unsaved = Object.fromEntries(modes.map(key => [key, new Set()]));
        function changed() {
            const sample = current.slide.sample;
            saved[mode].delete(sample);
            unsaved[mode].add(sample);
            updateSaved();
            onChange();
            status.textContent = "Selection changed. Save this slide before running the comparison.";
        }

        const drafts = new Map();
        const samples = new Map();
        const saved = Object.fromEntries(modes.map(mode => [mode, new Map()]));
        let mode = "compartment";
        let current;
        let image;
        let drawingStart;
        let slideRequest;

        function updateSaved() {
            savedList.replaceChildren(...[...saved[mode]].map(([slide, selection]) => {
                const item = node("li");
                const detail = mode === "compartment"
                    ? `${selection.counts[0]} reference spots · ${selection.counts[1]} comparison spots`
                    : `${selection.points.length} marked anchors`;
                const remove = button("Remove", () => {
                    saved[mode].delete(slide);
                    updateSaved();
                    onChange();
                });
                remove.setAttribute("aria-label", `Remove saved selection for ${slide}`);
                item.append(node("span", `${slide} · ${detail}`), remove);
                return item;
            }));
            for (const sample of unsaved[mode]) {
                const item = node("li");
                const discard = button("Exclude slide", () => {
                    unsaved[mode].delete(sample);
                    updateSaved();
                    onChange();
                    status.textContent = sample + " excluded from this workflow.";
                });
                item.append(node("span", sample + " · unsaved"), discard);
                savedList.append(item);
            }
        }

        function repaint() {
            if (!current) return;
            const {slide, spots} = current;
            const {image_width: width, image_height: height, spot_diameter: diameter} = slide;
            context.fillStyle = "#f5f5f5";
            context.fillRect(0, 0, width, height);
            if (image?.complete && image.naturalWidth) context.drawImage(image, 0, 0, width, height);
            context.fillStyle = "rgba(25, 57, 84, .57)";
            context.beginPath();
            for (const {x, y} of spots) {
                context.moveTo(x + diameter / 4, y);
                context.arc(x, y, diameter / 4, 0, Math.PI * 2);
            }
            context.fill();
            if (mode === "compartment") {
                regionFields.map(coordinates).forEach((box, index) => {
                    if (!validRect(box, width, height)) return;
                    context.strokeStyle = colors[index];
                    context.lineWidth = Math.max(4, width / 450);
                    context.strokeRect(box[0], box[1], box[2] - box[0], box[3] - box[1]);
                });
            } else {
                context.strokeStyle = colors[1];
                context.lineWidth = Math.max(5, width / 400);
                for (const [x, y] of drafts.get(slide.sample).anchors) {
                    context.beginPath();
                    context.moveTo(x + diameter * .25, y);
                    context.arc(x, y, diameter * .25, 0, Math.PI * 2);
                    const size = radius.valueAsNumber * diameter;
                    if (size > 0 && size <= Math.hypot(width, height)) {
                        context.moveTo(x + size, y);
                        context.arc(x, y, size, 0, Math.PI * 2);
                    }
                    context.stroke();
                }
            }
        }

        function updateAnchors() {
            anchorList.replaceChildren(...(current ? drafts.get(current.slide.sample).anchors : []).map(([x, y], i) => {
                const item = node("li");
                const remove = button("Remove", () => {
                    drafts.get(current.slide.sample).anchors.splice(i, 1);
                    changed();
                    updateAnchors();
                    repaint();
                });
                remove.setAttribute("aria-label", `Remove anchor ${i + 1}`);
                item.append(node("span", `Anchor ${i + 1} · ${x}, ${y}`), remove);
                return item;
            }));
        }

        function addAnchor(point) {
            if (!current || !within(point, current.slide.image_width, current.slide.image_height)) {
                status.textContent = "Enter an anchor point inside the registered image.";
                return;
            }
            const anchors = drafts.get(current.slide.sample).anchors;
            if (anchors.some(([x, y]) => x === point[0] && y === point[1])) return;
            anchors.push(point);
            anchorFields.forEach((input, i) => { input.value = point[i]; });
            changed();
            updateAnchors();
            repaint();
        }

        function save() {
            if (!current) return;
            const {slide, spots} = current;
            const {sample, image_width: width, image_height: height} = slide;
            const draft = drafts.get(sample);
            const boxes = regionFields.map(coordinates);
            const points = draft.anchors.map(point => [...point]);
            let counts;
            if (mode === "compartment") {
                if (boxes.some(box => !validRect(box, width, height)) || overlap(...boxes)) {
                    status.textContent = "Draw or enter two valid, nonoverlapping rectangles inside the image.";
                    return;
                }
                counts = boxes.map(box => spots.filter(({x, y}) => contains(box, x, y)).length);
                if (counts.includes(0)) {
                    status.textContent = "Each rectangle needs at least one retained spot.";
                    return;
                }
            } else if (!points.length) {
                status.textContent = "Mark at least one anchor on this section.";
                return;
            }
            unsaved[mode].delete(sample);
            saved[mode].set(sample, {section: current, boxes, points, counts});
            status.textContent = `${sample} saved for this workflow.`;
            updateSaved();
            onChange();
        }

        function setMode(value) {
            if (!modes.includes(value)) throw new Error("Unknown spatial workflow.");
            mode = value;
            drawingStart = null;
            regionControls.hidden = value !== "compartment";
            anchorControls.hidden = value !== "neighborhood";
            updateSaved();
            repaint();
        }

        function mapPoint(event) {
            const view = canvas.getBoundingClientRect();
            return [Math.max(0, Math.min(canvas.width - 1, Math.round((event.clientX - view.left) * canvas.width / view.width))),
                Math.max(0, Math.min(canvas.height - 1, Math.round((event.clientY - view.top) * canvas.height / view.height)))];
        }

        canvas.addEventListener("pointerdown", event => {
            if (!current || event.button !== 0) return;
            drawingStart = mapPoint(event);
            canvas.setPointerCapture(event.pointerId);
        });
        canvas.addEventListener("pointercancel", () => { drawingStart = null; });
        canvas.addEventListener("pointerup", event => {
            if (!drawingStart || !current) return;
            const point = mapPoint(event);
            const [x, y] = drawingStart;
            drawingStart = null;
            if (mode === "neighborhood") {
                addAnchor(point);
                return;
            }
            const fields = regionFields[Number(drawing.value)];
            const bounds = [Math.min(x, point[0]), Math.min(y, point[1]), Math.max(x, point[0]), Math.max(y, point[1])];
            fields.forEach((input, i) => { input.value = bounds[i]; });
            drafts.get(current.slide.sample).boxes = regionFields.map(group => group.map(input => input.value));
            changed();
            repaint();
        });
        regionFields.flat().forEach(input => input.addEventListener("input", () => {
            if (!current) return;
            drafts.get(current.slide.sample).boxes = regionFields.map(group => group.map(field => field.value));
            changed();
            repaint();
        }));

        async function loadSlide(sample) {
            const finishLoading = window.MultiSAIDLoading?.start("Loading the spatial slide…");
            try {
                slideRequest?.abort();
                slideRequest = new AbortController();
                const {signal} = slideRequest;
                current = null;
                image = null;
                drawingStart = null;
                saveButton.disabled = true;
                canvas.hidden = true;
                source.hidden = true;
                retry.hidden = true;
                status.textContent = `Loading ${sample}…`;
                try {
                    if (!samples.has(sample)) samples.set(sample, await read("slide", {slide: sample}, signal));
                    if (signal.aborted) return;
                    const section = samples.get(sample);
                    const {slide, spots} = section;
                    if (slide.sample !== sample || !donorFor(slide) || !Number.isFinite(slide.spot_diameter)
                        || slide.spot_diameter <= 0 || !Array.isArray(spots) || spots.length !== slide.retained_spots) {
                        throw new Error("The section could not be matched to its registered specimen and spots.");
                    }
                    if (!drafts.has(sample)) drafts.set(sample, {boxes: [[], []], anchors: []});
                    current = section;
                    const draft = drafts.get(sample);
                    canvas.width = slide.image_width;
                    canvas.height = slide.image_height;
                    canvas.setAttribute("aria-label", `Registered H&E and retained spots for ${sample}`);
                    regionFields.forEach((fields, index) => fields.forEach((input, i) => { input.value = draft.boxes[index][i] ?? ""; }));
                    anchorFields.forEach(input => { input.value = ""; });
                    source.textContent = `${slide.geo_sample} · ${spots.length} retained Visium spots`;
                    source.href = `https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=${encodeURIComponent(slide.geo_sample)}`;
                    source.hidden = false;
                    canvas.hidden = false;
                    saveButton.disabled = false;
                    status.textContent = `${sample} ready. Use the registered image or enter image coordinates.`;
                    repaint();
                    image = new Image();
                    image.onload = () => { if (!signal.aborted) repaint(); };
                    image.onerror = () => {
                        if (!signal.aborted) status.textContent = `The registered image for ${sample} is unavailable. Retained spot coordinates are shown.`;
                    };
                    image.src = `${routes}histology?${new URLSearchParams({slide: sample})}`;
                    updateAnchors();
                } catch (error) {
                    if (!signal.aborted) {
                        samples.delete(sample);
                        retry.hidden = false;
                        status.textContent = error.message;
                    }
                }
            } finally {
                finishLoading?.();
            }
        }

        select.addEventListener("change", () => {
            onChange();
            onSlide(select.value);
            loadSlide(select.value);
        });
        setMode(mode);
        const ready = read("catalog").then(catalog => {
            if (catalog.normalization !== "log1p_umi_per_10000_panel_umi") throw new Error("Spatial measurement scale changed. Check the source release.");
            const available = catalog.slides.filter(donorFor);
            if (!available.length) throw new Error("No registered Visium sections with verified donor mappings are available.");
            select.replaceChildren(...available.map(slide => new Option(`${slide.sample} · ${slide.geo_sample}`, slide.sample)));
            select.disabled = false;
            const params = new URLSearchParams(location.search);
            const requested = params.get("slide");
            const mismatch = params.has("assembly") && !["GRCh38", "hg38"].includes(params.get("assembly"));
            if (requested || mismatch) {
                const choice = !mismatch && available.find(row => [row.sample, row.geo_sample, "human:GSE312129:" + row.sample].includes(requested));
                if (!choice) {
                    select.prepend(new Option("Choose a GSE312129 slide", "", true, true));
                    select.options[0].disabled = true;
                    select.value = "";
                    status.textContent = "The incoming section or assembly does not match this human Visium cohort. Choose a registered slide explicitly.";
                    return;
                }
                select.value = choice.sample;
            }
            return loadSlide(select.value);
        }).catch(error => { status.textContent = error.message; });

        async function prepare(value, modules, signal) {
            if (!modes.includes(value)) throw new Error("Unknown spatial workflow.");
            if (unsaved[value].size) {
                throw new Error("Save the edited selection or exclude the slide: " + [...unsaved[value]].join(", ") + ".");
            }
            const selections = [...saved[value].values()];
            if (!selections.length) throw new Error("Save a selection for at least one registered slide first.");
            const genes = [...new Set(Object.values(modules).flat())];
            if (!genes.length || genes.length > 20) throw new Error("Use 1–20 distinct genes for a registered-slide analysis.");
            const results = {spots: [], anchors: [], regions: [...regions], units: "spot diameters", references: [], selections: []};
            const normalization = "log1p(UMI per 10,000 panel UMIs)";
            let lastQuery = 0;
            async function query(route, params) {
                const key = JSON.stringify([route, params]);
                if (measurementCache.has(key)) return measurementCache.get(key);
                const finishLoading = window.MultiSAIDLoading?.start("Loading spatial measurements…");
                try {
                    const delay = Math.max(0, lastQuery + 190 - performance.now());
                    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
                    signal?.throwIfAborted();
                    lastQuery = performance.now();
                    const data = await read(route, params, signal);
                    if (signal?.aborted) return null;
                    if (data) {
                        if (measurementCache.size >= 160) measurementCache.delete(measurementCache.keys().next().value);
                        measurementCache.set(key, data);
                    }
                    return data;
                } finally {
                    finishLoading?.();
                }
            }
            for (const selection of selections) {
                const resolved = new Map();
                const {slide: info, spots} = selection.section;
                const slide = info.sample;
                const donor = donorFor(info);
                const diameter = info.spot_diameter;
                const values = new Map();
                const featureIDs = new Map();
                status.textContent = `Reading expression for ${slide}…`;
                try {
                    for (const gene of genes) {
                        const term = gene.toUpperCase().replace(/^(ENSG\d{11})\.\d+$/, "$1");
                        if (!/^[A-Z0-9][A-Z0-9_.-]{0,63}$/.test(term)) throw new Error(`Invalid feature identifier ${gene}.`);
                        let id = term;
                        if (!/^ENSG\d{11}$/.test(term)) {
                            if (!resolved.has(term)) {
                                const search = await query("search", {slide, q: term});
                                const hits = search.matches.filter(match => match.symbol.toUpperCase() === term);
                                if (hits.length > 1) throw new Error(`${gene} matches multiple features. Enter a stable Ensembl ID.`);
                                resolved.set(term, hits[0]?.id || null);
                            }
                            id = resolved.get(term);
                        }
                        featureIDs.set(gene, id);
                        const expression = id ? await query("expression", {slide, gene: id}) : null;
                        if (expression && (expression.slide !== slide || expression.id !== id || expression.total_spots !== spots.length)) {
                            throw new Error(`${gene} expression does not align with the retained spots for ${slide}.`);
                        }
                        if (expression?.targeted) {
                            const scores = new Map();
                            let total = 0;
                            for (const [index, count, score] of expression.values) {
                                if (!Number.isInteger(index) || !spots[index] || scores.has(index) ||
                                    !Number.isFinite(score) || !Number.isSafeInteger(count) || count < 1) {
                                    throw new Error("Invalid retained spot measurement in " + slide + " for " + gene + ".");
                                }
                                scores.set(index, score);
                                total += count;
                            }
                            if (scores.size !== expression.detected_spots || total !== expression.umi) {
                                throw new Error("Incomplete measurements in " + slide + " for " + gene + ".");
                            }
                            values.set(gene, scores);
                        } else values.set(gene, null);
                    }
                    for (const [name, members] of Object.entries(modules)) {
                        const ids = members.map(gene => featureIDs.get(gene)).filter(Boolean);
                        if (new Set(ids).size !== ids.length) throw new Error(`Gene set ${name} lists the same feature more than once. Use one symbol or ID per feature.`);
                    }
                } catch (error) {
                    if (!signal?.aborted) status.textContent = error.message;
                    throw error;
                }
                const {boxes, points} = selection;
                spots.forEach(({barcode, x, y}, index) => {
                    const regionIndex = value === "compartment" ? boxes.findIndex(box => contains(box, x, y)) : -1;
                    results.spots.push({donor, slide, spot: barcode, x: x / diameter, y: y / diameter,
                        region: regions[regionIndex] || null, values: Object.fromEntries(genes.map(gene => {
                            const scores = values.get(gene);
                            return [gene, scores ? scores.get(index) ?? 0 : null];
                        }))});
                });
                if (value === "neighborhood") {
                    results.anchors.push(...points.map(([x, y]) => ({donor, slide, x: x / diameter, y: y / diameter})));
                }
                results.references.push({study: info.study, slide, source: info.geo_sample, specimen: donor.split("/")[1], normalization,
                    panel: info.panel, retainedSpots: spots.length,
                    features: genes.map(gene => ({gene, id: featureIDs.get(gene), measured: values.get(gene) !== null,
                        detectedSpots: values.get(gene)?.size ?? null}))});
                const geometry = value === "compartment" ? {reference: boxes[0], comparison: boxes[1]} : {anchors: points};
                results.selections.push({donor, slide, coordinates: "registered image pixels", spotDiameter: diameter, ...geometry});
            }
            status.textContent = `${selections.length} registered section${selections.length === 1 ? "" : "s"} read.`;
            return results;
        }

        return {prepare, setMode, ready};
    }

    globalThis.createCrossOmicsLiveSpatial = create;
})();
