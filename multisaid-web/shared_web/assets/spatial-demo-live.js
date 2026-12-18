"use strict";

(() => {
    const spatial = "/api/review/spatial/";
    const inventory = "/api/inventory/spatial/";
    const count = new Intl.NumberFormat("en-US");
    const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 4 });
    const url = new URL(location.href);
    const initial = url.searchParams.get("dataset") || url.searchParams.get("id") || "SSC1";
    const initialGene = url.searchParams.get("gene") || "KRT14";
    const node = id => document.getElementById(id);
    const slideCache = new Map();
    const featureCache = new Map();
    const allRegisters = new Map();
    let catalogPromise;
    let inventoryPromise;

    function element(tag, content = "", className) {
        const result = document.createElement(tag);
        result.textContent = content;
        if (className) result.className = className;
        return result;
    }

    function table(headers, rows) {
        const wrapper = element("div", "", "detail-table-wrap");
        const result = element("table", "", "detail-table");
        result.createTHead().insertRow().append(...headers.map(header => {
            const cell = element("th", header);
            cell.scope = "col";
            return cell;
        }));
        const body = result.createTBody();
        for (const row of rows) body.insertRow().append(...row.map(value => element("td", value ?? "—")));
        wrapper.append(result);
        return wrapper;
    }

    function requestUrl(root, path, params) {
        return root + path + (params ? "?" + new URLSearchParams(params) : "");
    }

    async function read(root, path, params) {
        const response = await window.readSpatialResource(requestUrl(root, path, params), { headers: { Accept: "application/json" } });
        const data = await response.json().catch(() => null);
        if (!response.ok || !data) throw new Error(data?.error || "The spatial service could not complete this request.");
        return data;
    }

    function cached(map, key, load) {
        if (!map.has(key)) map.set(key, load().catch(error => { map.delete(key); throw error; }));
        return map.get(key);
    }

    function catalog() {
        return catalogPromise ??= read(spatial, "catalog").then(data => {
            for (const record of data.slides) {
                allRegisters.set(record.sample, record.sample);
                allRegisters.set(`${record.species}:${record.study}:${record.sample}`, record.sample);
            }
            return data;
        }).catch(error => { catalogPromise = null; throw error; });
    }

    function registeredSample(id) {
        return allRegisters.get(id) || null;
    }

    function slide(slideId) {
        return cached(slideCache, slideId, () => read(spatial, "slide", { slide: slideId }));
    }

    function feature(slideId, query) {
        const key = `${slideId}\n${query.toUpperCase()}`;
        return cached(featureCache, key, async () => {
            const data = await read(spatial, "search", { slide: slideId, q: query });
            const hits = data.matches.filter(record => [record.symbol, record.id].some(value => value?.toUpperCase() === query.trim().toUpperCase()));
            const match = hits.length === 1 && hits[0];
            return match?.targeted ? read(spatial, "expression", { slide: slideId, gene: match.id }) : null;
        });
    }

    function stored(dataset, query, offset = 0) {
        return read(inventory, "query", { dataset, tool: "features", q: query, offset });
    }

    function inventoryCatalog() {
        return inventoryPromise ??= (async () => {
            // Selector rows only need sample, species, study and platform.
            // Use the reviewed index already requested by the page when every
            // released ID and platform matches. Keep the paged fallback for
            // older sites and changes of inventory or review version.
            const review = await window.STReview?.indexReady?.catch(() => null);
            const scope = Object.entries(window.STScopeData || {});
            if (review?.public_admission === 'public' && scope.length && review.samples?.length === scope.length) {
                const platforms = new Map(review.samples.map(row => [row.id, row.platform]));
                const matches = scope.every(([id,row]) => platforms.get(id) === row.platform &&
                    row.study === id.split(':')[1] && id.split(':')[2]);
                if (matches) return scope.map(([id, {study,platform}]) => {
                    const [species,,...name] = id.split(':');
                    return {id, species, study, platform, sample:name.join(':')};
                });
            }
            const first = await read(inventory, "datasets", { offset: 0 });
            const size = first.rows.length;
            const records = [...first.rows];
            let offset = size;
            if (!size) return records;
            async function remaining() {
                while (offset < first.total) {
                    const start = offset;
                    offset += size;
                    const next = await read(inventory, "datasets", { offset: start });
                    if (next.offset !== start || next.total !== first.total) throw new Error("The spatial catalog changed during loading. Refresh to try again.");
                    for (const [index, record] of next.rows.entries()) records[start + index] = record;
                }
            }
            await Promise.all(Array.from({ length: 4 }, remaining));
            if (records.length !== first.total || new Set(records.map(record => record.id)).size !== first.total) {
                throw new Error("The spatial catalog returned incomplete records.");
            }
            return records;
        })().catch(error => { inventoryPromise = null; throw error; });
    }

    function svgNode(tag, attributes = {}) {
        const result = document.createElementNS("http://www.w3.org/2000/svg", tag);
        for (const [key, value] of Object.entries(attributes)) result.setAttribute(key, String(value));
        return result;
    }

    function colors(value, max, palette) {
        const t = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
        if (palette === "blue") return `hsl(207 51% ${95 - 58 * t}%)`;
        return `hsl(${240 - t * 240} 65% 48%)`;
    }

    function drawMap(target, section, expression, options = {}) {
        const { histology = true, regions = [], zoom = 1, layer = "spots", palette = "expression", pair } = options;
        const { slide: record, spots } = section;
        const radius = record.spot_diameter / 2;
        const svg = svgNode("svg", { viewBox: "0 0 560 360", role: "img", "aria-label": `${record.sample} ${expression?.symbol || layer} spatial map`, class: "st-demo-map" });
        const title = svgNode("title");
        title.textContent = `${record.sample} · ${record.geo_sample}`;
        svg.append(title, svgNode("rect", { x: 0, y: 0, width: 560, height: 360, fill: "#f7f8f9" }));
        const pad = radius * 3;
        const bounds = layer === "histology" || !spots.length ? [0, 0, record.image_width, record.image_height] : [
            Math.max(0, Math.min(...spots.map(spot => spot.x)) - pad),
            Math.max(0, Math.min(...spots.map(spot => spot.y)) - pad),
            Math.min(record.image_width, Math.max(...spots.map(spot => spot.x)) + pad),
            Math.min(record.image_height, Math.max(...spots.map(spot => spot.y)) + pad)
        ];
        const resolution = Math.min(532 / (bounds[2] - bounds[0]), 332 / (bounds[3] - bounds[1])) * zoom;
        const left = 280 - (bounds[0] + bounds[2]) * resolution / 2;
        const top = 180 - (bounds[1] + bounds[3]) * resolution / 2;
        const world = svgNode("g", { transform: `translate(${left} ${top}) scale(${resolution})`, "data-map-coordinates": "" });
        if (histology) {
            const image = svgNode("image", { x: 0, y: 0, width: record.image_width, height: record.image_height,
                href: requestUrl(spatial, "histology", { slide: record.sample }), opacity: layer === "histology" ? 1 : 0.78 });
            world.append(image);
        }
        const values = new Map(expression?.values.map(([index, , val]) => [index, val]) ?? []);
        const maximum = options.maximum ?? Math.max(0, ...values.values());
        if (layer !== "histology") {
            for (const [index, spot] of spots.entries()) {
                const value = values.get(index) ?? 0;
                const fill = pair ? pairColor(pair, index) : !expression && layer !== "coverage" ? "#9aaeba" : layer === "coverage" ? colors(spot.stain_fraction, 1, "blue") : colors(value, maximum, palette);
                const dot = svgNode("circle", { cx: spot.x, cy: spot.y, r: radius, fill, stroke: "white",
                    "stroke-width": Math.max(1, radius * .12), opacity: value || !expression ? .92 : .65 });
                const label = svgNode("title");
                label.textContent = `${spot.barcode} · ${layer === "coverage" ? `${number.format(spot.stain_fraction * 100)}% stain` : expression ? `${expression.symbol} ${number.format(value)}` : "Retained spot"} · ${count.format(spot.panel_umi)} panel UMIs · ${count.format(spot.total_umi)} total UMIs`;
                dot.append(label);
                world.append(dot);
            }
        }
        for (const [x, y, x2, y2] of regions) {
            world.append(svgNode("rect", { x, y, width: x2 - x, height: y2 - y, fill: "#337ab71a", stroke: "#245d91", "stroke-width": 2.3 / resolution }));
        }
        svg.append(world);
        target.replaceChildren(svg);
        if (!target.closest("#st-roi-map")) {
            const readout = element("p", "", "analysis-note st-spot-readout");
            readout.setAttribute("role","status");
            svg.addEventListener("click", event=>{
                const dot=event.target.closest("circle");
                if(dot) readout.textContent=dot.querySelector("title")?.textContent || "";
            });
            target.append(readout);
        }
        return svg;
    }

    async function showLabels(host, dataset, ids) {
        host.textContent = 'Reading matched labels…';
        try {
            const data = await read(spatial, "analysis", {view:"overview-map", dataset});
            if (data.dataset !== dataset || !Array.isArray(data.ids)) throw Error();
            const layer = window.STScope?.annotate?.(dataset, data)?.layers.cell || data.layers.cell;
            if (!layer) { host.textContent = 'No matched cell labels.'; return; }
            if (layer.axis || layer.codes.length !== data.ids.length) {
                host.textContent = 'Cell labels use a separate grid. Counts cannot be assigned to these native positions.';
                return;
            }
            const lookup = ids && new Set(ids);
            if (lookup && (lookup.size !== ids.length || new Set(data.ids).size !== data.ids.length)) throw Error();
            const counts = new Map();
            let total = 0;
            data.ids.forEach((id, i) => {
                if (lookup && !lookup.has(id)) return;
                const label = layer.labels[layer.codes[i]];
                if (!label) return;
                counts.set(label, (counts.get(label) || 0) + 1);
                total++;
            });
            if (!total) { host.textContent = 'No exact label matches.'; return; }
            const list = element("details");
            list.append(element("summary", total.toLocaleString() + " of " + (ids || data.ids).length.toLocaleString() + " observations labelled"));
            list.append(element("p", "Percentages use labelled observations. Each observation contributes one label, even for mixed spots.", "analysis-note"));
            for (const [name, n] of [...counts].sort((a,b)=>b[1]-a[1])) {
                const line = element("div", "", "st-label-share");
                const bar = element("meter");
                bar.max = total; bar.value = n; bar.setAttribute("aria-label", name);
                line.append(element("span", /[\u3400-\u9fff]/u.test(name) ? "Untranslated source label" : name),
                    bar, element("span", n.toLocaleString() + " (" + number.format(100*n/total) + "%)"));
                list.append(line);
            }
            host.replaceChildren(list);
        } catch { host.textContent = 'Matched labels are unavailable for this selection.'; }
    }

    window.MultiSAIDSpatialLive = { showLabels, catalog, slide, feature, drawMap, registeredSample, inventoryCatalog, stored };

    function pairColor(pair, index) {
        if (pair.first.has(index) && pair.second.has(index)) return "#602d80";
        if (pair.first.has(index)) return "#337ab7";
        if (pair.second.has(index)) return "#d87064";
        return "#e2e9ee";
    }

    function canonicalId(records, value) {
        return records.find(record => record.id === value)?.id ?? records.find(record => registeredSample(record.id) === value)?.id ?? value;
    }

    function pickSample(select, records, current) {
        select.replaceChildren(...records.map(record => new Option(`${record.sample || record.id} · ${record.platform || record.study}`, record.id)));
        if (!records.some(record => record.id === current)) select.prepend(new Option(current, current));
        select.value = current;
    }

    // Only the primary viewer owns the shared feature. Supplemental probe
    // controls may display another gene without changing the active ROI.
    function storeLocation(dataset) {
        const next = new URL(location.href);
        next.searchParams.set("dataset", dataset);
        next.searchParams.delete("id");
        if (next.href !== location.href) history.replaceState(history.state, "", next);
        document.dispatchEvent(new CustomEvent("multisaid:spatial-slide", { detail: { sample: dataset } }));
    }

    function keyboardSearch(input, execute) {
        input.addEventListener("change", execute);
        input.addEventListener("keydown", event => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            execute();
        });
    }

    function measuredNote(target, result) {
        target.textContent = result ? `${result.symbol} expression · ${count.format(result.detected_spots)} of ${count.format(result.total_spots)} retained spots detected · log(1 + UMI per 10,000 panel UMIs).` : "";
    }

    function measuredSuggestions(list, rows) {
        list?.replaceChildren(...rows.slice(0, 20).map(([symbol, id]) => new Option(`${symbol} · ${id}`, symbol)));
    }

    async function molecular(sample, input) {
        const graph = node("sg-map");
        const title = node("sg-map-title");
        const caption = node("st-sg-scale");
        const mode = node("sg-mode");
        const output = node("sg-rank");
        const zoomButtons = [node("sg-plus"), node("sg-minus"), node("sg-reset")];
        let context;
        let zoom = 1;
        let generation = 0;
        let finishLoading;
        input.value = initialGene;
        const render = () => {
            if (!context) return;
            const { section, expression } = context;
            drawMap(graph, section, expression, { layer: mode.value, palette: "blue", zoom });
            measuredNote(caption, expression);
        };
        async function update(offset = 0) {
            if (!Number.isInteger(offset)) offset=0;
            const issued = ++generation;
            finishLoading?.();
            const q = input.value.trim();
            const selected = sample.value;
            if (!selected) return;
            context = undefined;
            title.textContent = "Spatial Expression";
            caption.textContent = "";
            graph.replaceChildren(element("p", "Loading measured expression…", "sg-note"));
            const sampleId = registeredSample(selected);
            const finish = window.MultiSAIDLoading?.start("Loading measured expression…");
            finishLoading = finish;
            try {
                const [summary, section, expression] = await Promise.all([
                    stored(selected, q, offset), sampleId && slide(sampleId), sampleId && q && feature(sampleId, q)
                ]);
                if (issued !== generation) return;
                measuredSuggestions(node("st-measured-genes"), summary.rows);
                const measured = table(summary.columns, summary.rows);
                if (section) measured.querySelectorAll("tbody tr").forEach((row, index) => {
                    const [symbol, id] = summary.rows[index];
                    const choose = element("button", symbol || id, "st-demo-measured-link");
                    choose.type = "button";
                    choose.addEventListener("click", () => { input.value = id || symbol; void update(); });
                    row.cells[0].replaceChildren(choose);
                });
                const label = section ? "Measured feature records · select a gene for its tissue map" : "Measured feature records · stored units for this sample";
                output.replaceChildren(element("p", label, "sg-note"), measured);
                const pager = element("div", "", "toolbar");
                const page = (title, next) => {
                    const button = element("button",title,"btn");
                    button.type="button";
                    button.disabled=!Number.isInteger(next) || next<0;
                    button.onclick=()=>update(next);
                    pager.append(button);
                };
                page("Previous",offset-50);
                pager.append(element("span",summary.rows.length ? (offset+1)+"–"+(offset+summary.rows.length) : "No matches"));
                page("Next",summary.next_offset);
                output.append(pager);
                mode.disabled = !section;
                zoomButtons.forEach(button => { button.disabled = !section; });
                if (!section) {
                    graph.replaceChildren(element("p", "See the table for measured features. Open the sample overview for its spatial map when available.", "sg-note"));
                    return;
                }
                context = { section, expression };
                if (expression) title.textContent = `${expression.symbol} · Spatial Expression`;
                render();
                if (!expression) caption.textContent = !q ? "Select a measured gene to color these spot positions." : "No measured expression map for this feature on the registered probe panel. The retained spot positions are shown.";
            } catch (error) {
                if (issued === generation) graph.replaceChildren(element("p", error.message, "warn"));
            } finally {
                finish?.();
            }
        }
        mode.addEventListener("change", render);
        zoomButtons.forEach((button, index) => button.addEventListener("click", () => { zoom = index === 2 ? 1 : Math.min(5, Math.max(1, zoom * (index === 0 ? 1.3 : 1 / 1.3))); render(); }));
        const browse = element("button", "Browse all measured genes", "btn");
        browse.type = "button";
        browse.onclick = () => {input.value="";void update();};
        input.closest("label").after(browse);
        keyboardSearch(input, update);
        sample.addEventListener("change", () => { zoom = 1; void update(); });
        await update();
    }

    async function domains(sample) {
        const graph = node("dm-map");
        const facts = node("st-domain-facts");
        const mode = node("dm-mode");
        const buttons = [node("dm-plus"), node("dm-minus"), node("dm-reset")];
        let context;
        let zoom = 1;
        let generation = 0;
        let finishLoading;
        const requested = url.searchParams.get("layer");
        if (requested === "coverage") mode.value = "coverage";
        const render = () => { if (context) drawMap(graph, context, null, { layer: mode.value, zoom }); };
        async function update() {
            const issued = ++generation;
            finishLoading?.();
            const id = registeredSample(sample.value);
            context = undefined;
            facts.replaceChildren();
            graph.replaceChildren(element("p", id ? "Loading registered tissue…" : "No separate stain coverage measurements were released for this sample.", "dm-note"));
            mode.disabled = !id;
            buttons.forEach(button => { button.disabled = !id; });
            if (!id) return;
            const finish = window.MultiSAIDLoading?.start("Loading registered tissue…");
            finishLoading = finish;
            try {
                const record = await slide(id);
                if (issued !== generation) return;
                context = record;
                const coverage = record.spots.map(spot => spot.stain_fraction);
                const details = [
                    ["Retained spots", count.format(coverage.length)], ["Author tissue spots", count.format(record.slide.author_tissue_spots)],
                    ["Mean registered stain coverage", `${number.format(100 * coverage.reduce((sum, value) => sum + value, 0) / coverage.length)}%`]
                ];
                for (const [name, value] of details) facts.append(element("dt", name), element("dd", value));
                render();
            } catch (error) {
                if (issued === generation) graph.replaceChildren(element("p", error.message, "warn"));
            } finally {
                finish?.();
            }
        }
        mode.addEventListener("change", render);
        buttons.forEach((button, index) => button.addEventListener("click", () => { zoom = index === 2 ? 1 : Math.min(5, Math.max(1, zoom * (index === 0 ? 1.3 : 1 / 1.3))); render(); }));
        sample.addEventListener("change", () => { zoom = 1; void update(); });
        await update();
    }

    function detection(section, a, b, bounds) {
        const contains = ({ x, y }) => !bounds || x >= bounds[0] && y >= bounds[1] && x <= bounds[2] && y <= bounds[3];
        const included = section.spots.map(contains);
        const first = new Set(a.values.flatMap(([index]) => included[index] ? [index] : []));
        const second = new Set(b.values.flatMap(([index]) => included[index] ? [index] : []));
        const both = [...first].filter(index => second.has(index)).length;
        const only = [first.size - both, second.size - both];
        const threshold = (2 * section.slide.spot_diameter) ** 2;
        let adjacent = 0;
        let coAdjacent = 0;
        for (let i = 0; i < section.spots.length; i++) {
            if (!included[i]) continue;
            const left = section.spots[i];
            for (let j = i + 1; j < section.spots.length; j++) {
                if (!included[j]) continue;
                const right = section.spots[j];
                if ((left.x - right.x) ** 2 + (left.y - right.y) ** 2 > threshold) continue;
                adjacent++;
                if ((first.has(i) && second.has(j)) || (second.has(i) && first.has(j))) coAdjacent++;
            }
        }
        return { first, second, both, only, included, neither: included.filter(Boolean).length - both - only[0] - only[1], adjacent, coAdjacent };
    }

    function figureLabel(content, x, y, attributes = {}) {
        const label = svgNode("text", { x, y, ...attributes });
        label.textContent = content;
        return label;
    }

    function pairCharts(matrix, ranked, result, one, two) {
        const { both, only, neither, adjacent, coAdjacent } = result;
        const head = matrix.parentElement.querySelector("h3");
        head.textContent = "Measured gene co-detection";
        ranked.parentElement.querySelector("h3").textContent = "Measured spot adjacency";
        matrix.classList.remove("st-demo-empty-chart"); ranked.classList.remove("st-demo-empty-chart");
        matrix.setAttribute("viewBox", "0 0 460 250"); ranked.setAttribute("viewBox", "0 0 460 250");
        matrix.setAttribute("aria-label", `${one.symbol}/${two.symbol}: ${both} co-detected retained spots`);
        ranked.setAttribute("aria-label", `${coAdjacent} pairs with both features across the pair, out of ${adjacent} adjacent pairs`);
        matrix.replaceChildren(figureLabel(`${two.symbol} +`, 215, 32, { "text-anchor": "middle" }),
            figureLabel(`${two.symbol} −`, 331, 32, { "text-anchor": "middle" }), figureLabel(`${one.symbol} +`, 147, 90, { "text-anchor": "end" }),
            figureLabel(`${one.symbol} −`, 147, 185, { "text-anchor": "end" }));
        const cells = [[both, "Both measured features"], [only[0], `${one.symbol} only`], [only[1], `${two.symbol} only`], [neither, "Neither feature"]];
        const maximum = Math.max(1, ...cells.map(([value]) => value));
        cells.forEach(([value, name], index) => {
            const x = 159 + (index % 2) * 117;
            const y = 43 + Math.floor(index / 2) * 95;
            const box = svgNode("rect", { x, y, width: 112, height: 90, rx: 2, fill: colors(value, maximum, "blue") });
            const label = svgNode("title"); label.textContent = `${name}: ${value}`; box.append(label);
            box.setAttribute("role","button");
            box.setAttribute("aria-label",label.textContent);
            box.setAttribute("tabindex","0");
            box.setAttribute("aria-pressed","false");
            box.style.cursor="pointer";
            box.addEventListener("keydown",e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();box.dispatchEvent(new Event("click"));}});
            matrix.append(box, figureLabel(count.format(value), x + 56, y + 51, { "pointer-events":"none", "text-anchor": "middle", fill: value / maximum > .65 ? "white" : "#253b4b" }));
        });
        ranked.replaceChildren();
        for (const [index, [name, value]] of [["All adjacent spot pairs", adjacent], ["Pairs detecting both features", coAdjacent]].entries()) {
            const y = 43 + index * 92;
            ranked.append(figureLabel(name, 28, y), svgNode("rect", { x: 28, y: y + 14, width: 330 * value / Math.max(1, adjacent), height: 19, fill: "#337ab7" }),
                figureLabel(count.format(value), 28, y + 56));
        }
    }

    function roiControl(select) {
        const details = element("details", "", "st-roi-coordinates");
        details.hidden = true;
        const form = element("form", "", "st-roi-form");
        const fields = element("fieldset");
        const hint = element("p", "", "analysis-note");
        const status = element("p", "", "st-roi-status");
        status.setAttribute("role", "status");
        fields.append(element("legend", "Rectangle coordinates (image pixels)"));
        const grid = element("div", "", "st-roi-fields");
        const inputs = ["Left x", "Top y", "Right x", "Bottom y"].map(label => {
            const field = element("label", label);
            const input = element("input");
            input.type = "number";
            input.min = "0";
            input.step = "any";
            input.required = true;
            field.append(input);
            grid.append(field);
            return input;
        });
        const apply = element("button", "Apply ROI", "btn");
        apply.type = "submit";
        fields.append(hint, grid);
        form.append(fields, apply);
        details.append(element("summary", "Enter ROI coordinates"), form);

        function announce(message) { status.textContent = message; }

        function commit(bounds) {
            inputs.forEach((input, index) => {
                input.setCustomValidity("");
                input.value = String(bounds[index]);
            });
            announce(select(bounds));
        }

        form.addEventListener("input", () => {
            inputs[2].setCustomValidity("");
            inputs[3].setCustomValidity("");
        });
        form.addEventListener("submit", event => {
            event.preventDefault();
            const [left, top, right, bottom] = inputs.map(input => input.valueAsNumber);
            const invalid = right <= left ? inputs[2] : bottom <= top ? inputs[3] : null;
            if (invalid) {
                const message = invalid === inputs[2] ? "Right x must be greater than left x." : "Bottom y must be greater than top y.";
                invalid.setCustomValidity(message);
                invalid.reportValidity();
                announce(message);
                return;
            }
            commit([left, top, right, bottom]);
        });

        function setSlide(slide) {
            details.hidden = !slide;
            form.reset();
            for (const input of inputs) input.setCustomValidity("");
            announce("");
            if (!slide) return;
            const { image_width: width, image_height: height } = slide;
            inputs.forEach((input, index) => { input.max = String(index % 2 === 0 ? width : height); });
            hint.textContent = `Enter x between 0 and ${width} and y between 0 and ${height}, measured from the top-left of the registered image.`;
        }

        return { details, status, commit, setSlide, announce };
    }

    function enableRoiPointer(map, slide, control) {
        const plane = map.querySelector("[data-map-coordinates]");
        let pending;
        let firstCorner;
        let cornerMarker;
        let preview;
        map.classList.add("st-demo-accept-roi");

        function point(event) {
            const { x, y } = mapPosition(map, event);
            return [Math.max(0, Math.min(slide.image_width, x)), Math.max(0, Math.min(slide.image_height, y))];
        }
        function rectangle(a, b) {
            return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])]
                .map(value => Number(value.toFixed(2)));
        }
        function showPreview(bounds) {
            if (!preview) {
                preview = svgNode("rect", { fill: "#337ab733", stroke: "#245d91", "vector-effect": "non-scaling-stroke" });
                plane.append(preview);
            }
            const [left, top, right, bottom] = bounds;
            preview.setAttribute("x", left);
            preview.setAttribute("y", top);
            preview.setAttribute("width", right - left);
            preview.setAttribute("height", bottom - top);
        }
        function clearPreview() {
            preview?.remove();
            preview = undefined;
        }
        function clearCorner() {
            firstCorner = undefined;
            cornerMarker?.remove();
            cornerMarker = undefined;
        }

        map.addEventListener("pointerdown", event => {
            if (event.button !== 0 || !event.isPrimary) return;
            pending = { id: event.pointerId, origin: point(event), x: event.clientX, y: event.clientY, drag: false };
            map.setPointerCapture(event.pointerId);
        });
        map.addEventListener("pointermove", event => {
            if (pending?.id !== event.pointerId) return;
            if (Math.hypot(event.clientX - pending.x, event.clientY - pending.y) >= 6) pending.drag = true;
            if (pending.drag) showPreview(rectangle(pending.origin, point(event)));
        });
        map.addEventListener("pointercancel", event => {
            if (pending?.id !== event.pointerId) return;
            pending = undefined;
            clearPreview();
        });
        map.addEventListener("pointerup", event => {
            if (pending?.id !== event.pointerId) return;
            const end = point(event);
            const start = pending.drag ? pending.origin : firstCorner;
            pending = undefined;
            clearPreview();
            clearCorner();
            if (!start) {
                firstCorner = end;
                cornerMarker = svgNode("circle", { cx: end[0], cy: end[1], r: slide.spot_diameter / 2,
                    fill: "white", stroke: "#245d91", "stroke-width": 2, "vector-effect": "non-scaling-stroke" });
                plane.append(cornerMarker);
                control.announce("First corner set. Choose the opposite corner.");
                return;
            }
            const bounds = rectangle(start, end);
            if (bounds[0] === bounds[2] || bounds[1] === bounds[3]) {
                control.announce("Choose two corners that form a rectangle with positive width and height.");
                return;
            }
            control.commit(bounds);
        });
    }

    async function neighborhood(sample) {
        const toolbar = node("st-neighborhood-tools");
        const target = node("st-neighborhood-map");
        const matrix = document.querySelector("#neighborhood .sn-panel:first-child svg");
        const ranked = document.querySelector("#neighborhood .sn-panel:last-child svg");
        const originals = [matrix, ranked].map(chart => ({ body: chart.cloneNode(true), title: chart.parentElement.querySelector("h3").textContent }));
        const form = element("form", "", "sn-toolbar");
        const first = element("input"); first.type = "search"; first.value = initialGene;
        const second = element("input"); second.type = "search"; second.value = "KRT10";
        for (const [label, input] of [["First measured feature", first], ["Second measured feature", second]]) {
            const field = element("label", label); field.append(input); form.append(field);
        }
        const submit = element("button", "Compare co-detection", "btn"); submit.type = "submit"; form.append(submit);
        const draw = element("button", "Select ROI", "btn"); draw.type = "button"; draw.disabled = true;
        const clear = element("button", "Clear ROI", "btn"); clear.type = "button"; clear.disabled = true;
        const summary = element("p", "", "sn-note");
        let generation = 0;
        let finishLoading;
        let bounds;
        let selecting = false;
        let current;
        const roi = roiControl(rectangle => {
            bounds = rectangle;
            selecting = false;
            render();
            return "ROI applied to the co-detection comparison.";
        });
        draw.setAttribute("aria-controls", target.id);
        draw.setAttribute("aria-pressed", "false");
        toolbar.append(form, draw, clear, summary, roi.details, roi.status);

        function render() {
            if (!current) return;
            const { section, one, two } = current;
            const result = detection(section, one, two, bounds);
            pairCharts(matrix, ranked, result, one, two);
            summary.textContent = `${bounds ? "Selected ROI" : "Whole slide"} · detection means at least one UMI. Adjacent spots are within two spot diameters.`;
            const map = drawMap(target, section, one, { pair: result, regions: bounds ? [bounds] : [] });
            const cells = [...matrix.querySelectorAll("rect")];
            const dots = [...map.querySelectorAll("circle")];
            const note = element("p","Select a matrix cell to highlight those spots. Select it again to clear.","analysis-note");
            target.prepend(note);
            const focus = index => {
                cells.forEach((cell,i)=>{
                    cell.setAttribute("aria-pressed",String(i===index));
                    cell.setAttribute("stroke",i===index ? "#153756" : "none");
                });
                dots.forEach((dot,i)=>{
                    const group=(result.first.has(i)?0:2)+(result.second.has(i)?0:1);
                    dot.style.opacity=result.included[i] && (index<0 || index===group) ? "1" : ".1";
                });
                note.textContent=index<0 ? "Select a matrix cell to highlight those spots." :
                    cells[index].getAttribute("aria-label")+". Select again to clear.";
            };
            cells.forEach((cell,i)=>cell.onclick=()=>focus(cell.getAttribute("aria-pressed")==="true" ? -1 : i));
            focus(-1);
            clear.disabled = !bounds;
            draw.setAttribute("aria-pressed", String(selecting));
            if (selecting) enableRoiPointer(map, section.slide, roi);
        }
        draw.addEventListener("click", () => {
            selecting = !selecting;
            roi.announce(selecting ? "Drag a rectangle or tap two opposite corners on the map." : "ROI drawing canceled.");
            render();
        });
        clear.addEventListener("click", () => {
            bounds = undefined;
            selecting = false;
            render();
            roi.announce("ROI cleared. Showing the whole slide.");
            draw.focus({ preventScroll: true });
        });
        async function update() {
            const issued = ++generation;
            finishLoading?.();
            const id = registeredSample(sample.value);
            const a = first.value.trim(); const b = second.value.trim();
            form.hidden = !id;
            [current, bounds, selecting] = [undefined, undefined, false];
            roi.setSlide(null);
            draw.setAttribute("aria-pressed", "false");
            draw.disabled = clear.disabled = true;
            target.replaceChildren();
            [matrix, ranked].forEach((chart, index) => {
                chart.parentElement.querySelector("h3").textContent = originals[index].title;
                for (const attribute of originals[index].body.attributes) chart.setAttribute(attribute.name, attribute.value);
                chart.replaceChildren(...[...originals[index].body.childNodes].map(child => child.cloneNode(true)));
            });
            summary.textContent = id ? "" : "No separate probe-panel co-detection results were released for this sample.";
            if (!id || !a || !b) return;
            const finish = window.MultiSAIDLoading?.start("Comparing measured features…");
            finishLoading = finish;
            try {
                const [section, one, two] = await Promise.all([slide(id), feature(id, a), feature(id, b)]);
                if (issued !== generation) return;
                if (!one || !two) { summary.textContent = "Both features must be measured on the registered probe panel."; return; }
                current = { section, one, two };
                draw.disabled = false;
                roi.setSlide(section.slide);
                render();
            } catch (error) {
                if (issued === generation) summary.textContent = error.message;
            } finally {
                finish?.();
            }
        }
        form.addEventListener("submit", event => { event.preventDefault(); void update(); });
        sample.addEventListener("change", update);
        await update();
    }

    function mapPosition(svg, event) {
        const point = svg.createSVGPoint();
        point.x = event.clientX; point.y = event.clientY;
        return point.matrixTransform(svg.querySelector("[data-map-coordinates]").getScreenCTM().inverse());
    }

    // Export the same completed snapshot used to draw the comparison table.
    // An overlapping spot belongs to each selected ROI. Only absent entries
    // in a successfully measured sparse vector represent measured zeros.
    function saveCsv(regions, query) {
        const headers = ["slide", "barcode", "x_image_px", "y_image_px", "total_spot_umi", "panel_spot_umi", "registered_stain_fraction", "gene_id", "gene_umi", "log1p_umi_per_10000_panel_umi",
            "roi_id", "study", "geo_sample", "shape", "image_vertices_px", "query", "measurement_status"];
        const rows = [];
        for (const [index, { region, feature, values, status }] of regions.entries()) {
            const { study, geo_sample } = region.section.slide;
            const vertices = JSON.stringify(region.polygon ? region.polygon.map(p => [p.x, p.y]) :
                [region.bounds.slice(0, 2), region.bounds.slice(2)]);
            for (const spot of region.indices) {
                const item = region.section.spots[spot];
                const measurement = feature ? values.get(spot) ?? [0, 0] : ["", ""];
                rows.push([region.id, item.barcode, item.x, item.y, item.total_umi, item.panel_umi,
                    item.stain_fraction ?? "", feature?.id ?? "", ...measurement, index + 1, study, geo_sample ?? "",
                    region.polygon ? "polygon" : "rectangle", vertices, query, status]);
            }
        }
        const csvField = value => `"${String(value).replace(/^[=+@-](?=\D)/, "'$&").replaceAll('"', '""')}"`;
        const csv = [headers, ...rows].map(row => row.map(csvField).join(",")).join("\r\n") + "\r\n";
        const link = document.createElement("a");
        link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
        link.download = `${regions.length === 1 ? regions[0].region.id : "all-rois"}-${(query || "spots").replace(/[^A-Za-z0-9._-]/g, "_")}-region.csv`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    }

    async function regions(sample, input) {
        const target = node("st-roi-map");
        const results = node("st-roi-compare");
        const clear = node("st-roi-clear");
        const download = node("st-roi-download");
        const caption = document.querySelector("#roi-selection .analysis-note");
        const selected = [];
        // Older cached pages can still draw rectangles without polygon controls.
        const shape = node("st-roi-shape") || document.createElement("select");
        const finish = node("st-roi-finish") || document.createElement("button");
        const undo = node("st-roi-undo") || document.createElement("button");
        const status = node("st-roi-status") || document.createElement("span");
        let vertices = [];
        function inside({x, y}) {
            let hit = false;
            for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
                const a = vertices[i], b = vertices[j];
                if ((a.y > y) !== (b.y > y) && x < (b.x-a.x)*(y-a.y)/(b.y-a.y)+a.x) hit = !hit;
            }
            return hit;
        }
        function draft() {
            finish.disabled = vertices.length < 3;
            undo.disabled = !vertices.length;
            status.textContent = vertices.length ? vertices.length + " vertices selected" : "";
            const world = target.querySelector("[data-map-coordinates]");
            if (!world) return;
            world.querySelectorAll("[data-draft]").forEach(el => el.remove());
            if (vertices.length) world.append(outline(vertices, true));
        }
        function outline(points, drawing) {
            const poly = svgNode("polygon", {points: points.map(p => [p.x, p.y].join(",")).join(" "),
                fill: "#337ab72e", stroke: "#07518d", "stroke-width": 2, "vector-effect": "non-scaling-stroke"});
            if (drawing) poly.setAttribute("data-draft", "");
            const group = svgNode("g", {});
            if (drawing) group.setAttribute("data-draft", "");
            group.append(poly);
            if (drawing) for (const p of points) group.append(svgNode("circle", {cx:p.x,cy:p.y,r:section.slide.spot_diameter/3,fill:"#07518d"}));
            return group;
        }
        let section;
        let currentFeature;
        let generation = 0;
        let finishLoading;
        let comparison = 0;
        let finishSummary;
        let snapshot;
        function invalidate() {
            comparison++;
            snapshot = undefined;
            download.disabled = true;
        }
        input.value = initialGene;
        const roi = roiControl(bounds => {
            const [left, top, right, bottom] = bounds;
            const indices = section.spots.flatMap(({ x, y }, index) => x >= left && x <= right && y >= top && y <= bottom ? [index] : []);
            if (!indices.length) return "This rectangle contains no retained observations. Choose a larger or different region.";
            selected.push({ id: section.slide.sample, section, bounds, indices });
            render();
            void summarize();
            return `ROI ${selected.length} added. ${count.format(indices.length)} retained observations.`;
        });
        target.before(roi.details, roi.status);

        async function summarize() {
            const issued = ++comparison;
            finishSummary?.();
            clear.disabled = !selected.length;
            snapshot = undefined;
            download.disabled = true;
            if (!selected.length) { results.replaceChildren(element("p", "Select a region to compare measured expression and available labels.")); return; }
            const query = input.value.trim();
            const finish = window.MultiSAIDLoading?.start("Comparing selected regions…");
            finishSummary = finish;
            try {
                const bySlide = new Map();
                const entries = await Promise.all(selected.map(async region => {
                    if (!bySlide.has(region.id)) bySlide.set(region.id, (async () => {
                        let measured = null;
                        let status = query ? "Not measured or unresolved" : "No gene selected";
                        try {
                            measured = query ? await feature(region.id, query) : null;
                            if (measured) status = "Measured";
                        } catch {
                            status = "Lookup failed";
                        }
                        const values = new Map(measured?.values.map(([id, umi, value]) => [id, [umi, value]]) ?? []);
                        return {feature: measured, values, status};
                    })());
                    return {region, ...await bySlide.get(region.id)};
                }));
                if (issued !== comparison || input.value.trim() !== query) return;
                const rows = entries.map(({region, feature, values, status}, index) => {
                    const mean = feature ? number.format(region.indices.reduce((sum, id) => sum + (values.get(id)?.[1] ?? 0), 0) / region.indices.length) : status;
                    return [index + 1, region.id, count.format(region.indices.length), mean, "Checking cell labels…"];
                });
                const summary = table(["ROI", "Sample", "Observations", `Mean ${query || "expression"} (descriptive)`, "Cell labels", "Selection"], rows);
                for (const [i, row] of [...summary.querySelectorAll("tbody tr")].entries()) {
                    const {region} = entries[i];
                    const record = region.section.slide;
                    const dataset = [record.species, record.study, record.sample].join(":");
                    void showLabels(row.cells[4], dataset, region.indices.map(j=>region.section.spots[j].barcode));
                    const remove = element("button", "Remove", "btn");
                    remove.type = "button";
                    remove.setAttribute("aria-label", "Remove ROI " + (i + 1));
                    remove.addEventListener("click", () => {
                        const index = selected.indexOf(entries[i].region);
                        if (index < 0) return;
                        selected.splice(index, 1);
                        render();
                        void summarize();
                    });
                    row.insertCell().append(remove);
                }
                const wrap = element("div", "", "st-region-table");
                wrap.append(summary);
                const means = entries.map(({feature,region,values}) => feature && region.indices.length
                    ? region.indices.reduce((sum, id) => sum + (values.get(id)?.[1] ?? 0), 0) / region.indices.length : null);
                const max = Math.max(1e-12, ...means.filter(v=>v!==null));
                const plot = element("div", "", "st-region-means");
                if (means.some(v=>v!==null)) {
                    plot.append(element("h3", query + " · Mean Expression by ROI"));
                    means.forEach((value,i)=>{
                        if(value===null)return;
                        const bar = element("meter");
                        bar.max=max; bar.value=value;
                        const label="ROI "+(i+1)+" · "+entries[i].region.id;
                        bar.setAttribute("aria-label",label);
                        const line=element("div","","st-label-share");
                        line.append(element("span",label),bar,element("span",number.format(value)));
                        plot.append(line);
                    });
                    plot.append(element("p","Mean log(1 + UMI per 10,000 panel UMIs) across selected spots, including measured zeros. Overlapping regions may share spots.","analysis-note"));
                }
                results.replaceChildren(plot,wrap);
                snapshot = {entries, query};
                download.disabled = false;
            } finally {
                finish?.();
            }
        }

        function render() {
            if (!section) return;
            const id = section.slide.sample;
            const map = drawMap(target, section, currentFeature, { regions: selected.filter(region => region.id === id && region.bounds).map(region => region.bounds) });
            measuredNote(caption, currentFeature);
            const plane = map.querySelector("[data-map-coordinates]");
            for (const r of selected) if (r.id === id && r.polygon) plane.append(outline(r.polygon, false));
            roi.details.hidden = shape.value === "polygon";
            if (shape.value === "polygon") {
                map.addEventListener("click", event => {
                    const point = mapPosition(map, event);
                    vertices.push({
                        x: Math.max(0, Math.min(section.slide.image_width, point.x)),
                        y: Math.max(0, Math.min(section.slide.image_height, point.y))
                    });
                    draft();
                });
            } else enableRoiPointer(map, section.slide, roi);
            draft();
        }

        async function update() {
            const issued = ++generation;
            invalidate();
            vertices = [];
            draft();
            finishLoading?.();
            const id = registeredSample(sample.value);
            const q = input.value.trim();
            section = undefined;
            currentFeature = undefined;
            roi.setSlide(null);
            target.replaceChildren(element("p", id ? "Loading registered tissue…" : "The additional probe-panel selection tool is unavailable for this sample. Use the region explorer above.", "analysis-note"));
            caption.textContent = "";
            if (!id) { void summarize(); return; }
            const finish = window.MultiSAIDLoading?.start("Loading registered tissue…");
            finishLoading = finish;
            try {
                const [position, expression, summary] = await Promise.all([slide(id), q && feature(id, q), q && stored(sample.value, q)]);
                if (issued !== generation) return;
                [section, currentFeature] = [position, expression];
                roi.setSlide(section.slide);
                if (summary) measuredSuggestions(node("st-roi-genes"), summary.rows);
                render(); void summarize();
            } catch (error) {
                if (issued === generation) target.replaceChildren(element("p", error.message, "warn"));
            } finally {
                finish?.();
            }
        }
        shape.addEventListener("change", () => { vertices = []; render(); });
        undo.addEventListener("click", () => { vertices.pop(); draft(); });
        finish.addEventListener("click", () => {
            if (!section || vertices.length < 3) return;
            const indices = section.spots.flatMap((spot, i) => inside(spot) ? [i] : []);
            if (!indices.length) { status.textContent = "No spot centers inside this polygon. Adjust the vertices."; return; }
            selected.push({id:section.slide.sample, section, polygon:vertices, indices});
            vertices = [];
            render();
            void summarize();
            roi.announce("Polygon added. " + count.format(indices.length) + " retained observations.");
        });
        clear.addEventListener("click", () => {
            selected.length = 0;
            vertices = [];
            render();
            void summarize();
            roi.announce("All regions cleared.");
            (roi.details.hidden ? input : roi.details.querySelector("summary")).focus({ preventScroll: true });
        });
        download.addEventListener("click", () => {
            if (snapshot && snapshot.query === input.value.trim()) saveCsv(snapshot.entries, snapshot.query);
        });
        sample.addEventListener("change", update);
        input.addEventListener("input", invalidate);
        keyboardSearch(input, update);
        await update();
    }

    async function start() {
        const page = document.body.dataset.module;
        if (page === "cross-study") { await window.mountSpatialDemoCompare?.(); return; }
        let records;
        const finish = window.MultiSAIDLoading?.start("Loading spatial samples…");
        try {
            [, records] = await Promise.all([catalog(), inventoryCatalog()]);
        } finally {
            finish?.();
        }
        const selected = canonicalId(records, initial);
        const information = document.querySelector("[data-st-demo-context]");
        const images = Object.values(window.STTissueIndex || {});
        const he = images.filter(image => image.stain === 'H&E').length;
        information.textContent = `${count.format(records.length)} spatial datasets · ${images.length} registered references · ${he} H&E`;
        const selects = [...document.querySelectorAll("[data-st-demo-sample]")];
        for (const select of selects) {
            pickSample(select, records, selected);
            select.addEventListener("change", () => {
                for (const peer of selects) if (peer !== select) peer.value = select.value;
                const activeGene = new URL(location.href).searchParams.get('gene');
                if (page === 'regions' && activeGene) node("st-roi-gene").value = activeGene;
                storeLocation(select.value);
                const active = { molecular: node("sg-sample"), architecture: node("dm-sample"), interactions: document.querySelector("#neighborhood [data-st-demo-sample]"), regions: node("st-roi-sample") }[page];
                if (active && active !== select) active.dispatchEvent(new Event("change", { bubbles: false }));
            });
        }
        if (page === "molecular") await molecular(node("sg-sample"), node("sg-search"));
        if (page === "architecture") await domains(node("dm-sample"));
        if (page === "interactions") await neighborhood(document.querySelector("#neighborhood [data-st-demo-sample]"));
        if (page === "regions") await regions(node("st-roi-sample"), node("st-roi-gene"));
    }

    const mount = () => start().catch(error => {
        const status = document.querySelector("[data-st-demo-context]");
        if (status) status.textContent = error.message;
    });
    if (document.readyState === 'complete' || window.STReview) void mount();
    else document.addEventListener('DOMContentLoaded', mount, {once:true});
})();
