"use strict";

(() => {
    const form = document.querySelector("[data-cross-omics-search]");
    if (!form) return;
    const el = id => document.getElementById(`cross-${id}`);
    const input = el("gene");
    const status = document.querySelector("[data-cross-omics-status]");
    const number = new Intl.NumberFormat("en-US");
    const decimal = new Intl.NumberFormat("en-US", {maximumFractionDigits: 4});
    const chromosomes = [248956422, 242193529, 198295559, 190214555, 181538259, 170805979,
        159345973, 145138636, 138394717, 133797422, 135086622, 133275309, 114364328, 107043718,
        101991189, 90338345, 83257441, 80373285, 58617616, 64444167, 46709983, 50818468];
    const library = "GSM9338143"; // The shared cCRE catalog uses the paired RNA accession as its key.
    const methylome = "GSM3633635";
    const experiment = "EXP__human__CHIP__H3K27ac__GSE68257__GSE68257_H3K27ac_NHEK_D__a5fa2ea0d7";
    const slide = "SSC1";
    const ramp = ["#e9c552", "#ee9b48", "#dc663d", "#bb3e4b", "#7a225e", "#3d184f"];
    const layers = ["spatial", "atac", "wgbs", "chip"];
    const cache = new Map();
    let active;
    let evidence;
    let drawMap;

    // Fixed, explicitly sourced example. Counts from different atlases are
    // intentionally kept separate even when the GEO study is shared.
    const sources = {
        rna: ["GSE312129", "GSM9338143", library, "Multiome RNA"],
        spatial: ["GSE312129", "GSM9338171", slide, "Same donor, separate biopsy"],
        atac: ["GSE312129", "GSM9338144", library, "Same Multiome specimen as RNA"],
        wgbs: ["GSE127285", methylome, methylome, "Independent study"],
        chip: ["GSE68257", "GSM1666386", experiment, "Independent study"]
    };
    const download = text("button", "Download evidence TSV");
    download.id = "cross-export";
    download.type = "button";
    download.disabled = true;
    el("histology").disabled = true;
    el("evidence").querySelector("nav").append(download);
    const scope = text("p", "");
    scope.className = "cross-note";
    el("evidence").querySelector(".cross-cohort").after(scope);
    const spotInfo = text("output", "");
    spotInfo.id = "cross-point";
    el("spatial-figure").append(spotInfo);
    const sampleBox = text("div", "");
    sampleBox.className = "cross-files";
    el("spatial-figure").after(sampleBox);
    const caption = text("p", "");
    caption.className = "cross-note";
    el("window").after(caption);
    const isEvidence = () => !["#integration", "#regulatory", "#priority"].includes(location.hash);
    const fmtLocus = r => r.chrom + ":" + r.start + "-" + r.end;
    const validCount = v => Number.isSafeInteger(v) && v >= 0;
    const ensure = ok => { if (!ok) throw new Error("Evidence inconsistent with the requested record"); };
    const tsv = v => typeof v === "string" ? v.replace(/[\r\n\t]/g, " ") : v ?? "";
    const slice = (chrom, start, end) => ({chrom, start, end});

    function chromosomeSize(chrom) {
        if (chrom === "chrX") return 156040895;
        if (chrom === "chrY") return 57227415;
        return /^chr(?:[1-9]|1\d|2[0-2])$/.test(chrom) ? chromosomes[Number(chrom.slice(3)) - 1] : null;
    }

    function cpgWindow({anchor, region: {chrom}}) {
        // Centre base of the TSS range plus 1,000 bases on each side, clipped to GRCh38.
        return slice(chrom, Math.max(0, anchor - 1000), Math.min(chromosomeSize(chrom), anchor + 1001));
    }

    function save(name, rows) {
        const body = rows.map(row => row.map(tsv).join("\t")).join("\n") + "\n";
        const url = URL.createObjectURL(new Blob([body], {type: "text/tab-separated-values;charset=utf-8"}));
        const link = document.createElement("a");
        link.href = url;
        link.download = name + ".tsv";
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
    }

    function valuesFile(run, key, label, fields, rows, region, metadata = {}) {
        const button = text("button", label);
        button.type = "button";
        button.className = "cross-save";
        button.onclick = () => {
            const ids = [run.gene.id, run.gene.symbol, ...sources[key].slice(0, 3)];
            const context = {species: "human", ...metadata};
            if (region) Object.assign(context, {
                window_start0: region.start, window_end0_exclusive: region.end,
                TSS_range_start0: run.gene.tss[1], TSS_range_end0_exclusive: run.gene.tss[2]
            });
            const extra = Object.values(context);
            save(run.gene.id + "-" + key, [
                ["gene_id", "gene_symbol", "study", "GEO_accession", "catalog_key", ...fields, ...Object.keys(context)],
                ...rows.map(row => [...ids, ...row, ...extra])
            ]);
        };
        (key === "spatial" ? sampleBox : el(key + "-result")).append(button);
    }

    function addMetric(run, key, measure, value, unit, loc, notes) {
        run.metrics[key].push([loc?.chrom, loc?.start, loc?.end, measure, value, unit, notes]);
    }

    function ready(run) {
        if (run.signal.aborted) return;
        download.disabled = layers.some(key => run.states[key] === "loading");
    }

    function exportSummary(run) {
        const rows = [["gene_id", "gene_symbol", "assembly", "TSS_chrom", "TSS_range_start0", "TSS_range_end0_exclusive",
            "assay", "study", "GEO_accession", "catalog_key", "relationship", "state", "chrom", "start0", "end0_exclusive",
            "metric", "value", "unit", "notes", "query_url"]];
        for (const key of Object.keys(sources)) {
            const head = [run.gene.id, run.gene.symbol, "GRCh38", ...(run.gene.tss || ["", "", ""]), key,
                ...sources[key], run.states[key]];
            const metrics = run.metrics[key];
            if (metrics.length) for (const entry of metrics) rows.push([...head, ...entry, run.url]);
            else rows.push([...head, "", "", "", "", "", "", run.reasons[key], run.url]);
        }
        save(run.gene.id + "-gene-evidence", rows);
    }

    async function interval(path, params, signal) {
        const rows = [];
        const seen = new Set();
        let libraryInfo;
        for (let offset = 0; ; ) {
            const data = await json(address(path, {...params, offset}), signal);
            ensure(data?.assembly === "GRCh38" && data.chrom === params.chrom && data.start0 === params.start &&
                data.end0 === params.end && data.offset === offset && Array.isArray(data.rows) &&
                data.page_size === 80 && data.rows.length <= data.page_size && (!offset || data.rows.length) &&
                (data.next_offset === null || data.rows.length === data.page_size));
            if (params.library) {
                const lib = data.libraries?.[0];
                ensure(data.libraries?.length === 1 && lib.accession === params.library && lib.study === sources.atac[0] &&
                    validCount(lib.ccre_insertions) && lib.ccre_insertions > 0 && validCount(lib.nuclei) && lib.nuclei > 0 &&
                    (!libraryInfo || (lib.ccre_insertions === libraryInfo.ccre_insertions && lib.nuclei === libraryInfo.nuclei)));
                libraryInfo = lib;
            } else ensure(data.experiment === params.experiment && data.peak_type === "narrowPeak" &&
                (data.peak_set == null || data.peak_set === params.peak_set));
            for (const row of data.rows) {
                ensure(validCount(row.start0) && row.start0 < params.end && row.end0 > params.start &&
                    row.start0 < row.end0 && validCount(row.end0) && row.end0 <= chromosomeSize(params.chrom));
                // Several narrowPeak records can share an interval and have distinct summits.
                const id = params.library ? row.element : row.name;
                const key = params.library ? id : [row.start0, row.end0, id].join("|");
                ensure(typeof id === "string" && id && !seen.has(key));
                seen.add(key);
                if (params.library) {
                    const total = libraryInfo.ccre_insertions;
                    ensure(row.insertions?.length === 1 && validCount(row.insertions[0]) && row.insertions[0] <= total &&
                        row.per_million_ccre_insertions?.length === 1 && Number.isFinite(row.per_million_ccre_insertions[0]) &&
                        Math.abs(row.per_million_ccre_insertions[0] - row.insertions[0] * 1e6 / total) <= 1e-6);
                } else {
                    ensure([row.signal_value, row.minus_log10_p, row.minus_log10_q].every(v => v === null || Number.isFinite(v)) &&
                        (row.caller_score === null || validCount(row.caller_score)) &&
                        (row.summit0 === null || (validCount(row.summit0) && row.summit0 >= row.start0 && row.summit0 < row.end0)));
                }
            }
            rows.push(...data.rows);
            if (data.next_offset === null) {
                ensure(!(params.library && offset >= 20000 && data.rows.length === data.page_size));
                return {rows, library: libraryInfo, peakType: data.peak_type};
            }
            ensure(data.next_offset === rows.length && data.next_offset > offset && rows.length <= 20000);
            offset = data.next_offset;
        }
    }

    async function correctedSites(window, signal) {
        const params = {view: "sites", sample: methylome, assembly: "hg38", locus: fmtLocus(window), depth: 5};
        const sites = [];
        let total;
        do {
            const data = await json(address("/api/review/wgbs/analysis", {...params, offset: sites.length}), signal);
            ensure(Array.isArray(data?.rows) && data.offset === sites.length && validCount(data.total) &&
                (total === undefined || data.total === total));
            total = data.total;
            for (const r of data.rows) {
                ensure(r.chrom === window.chrom && validCount(r.start0) && r.start0 >= window.start && r.start0 < window.end &&
                    r.end0 === r.start0 + 1 && (!sites.length || r.start0 > sites[sites.length - 1].start0) &&
                    validCount(r.m) && validCount(r.u) && r.depth === r.m + r.u && r.depth >= 5 &&
                    Number.isFinite(r.beta) && Math.abs(r.beta - r.m / r.depth) <= 1e-6);
                sites.push(r);
            }
            ensure(sites.length <= total && (data.rows.length || sites.length === total));
        } while (sites.length < total);
        return sites;
    }

    function address(path, params) {
        return `${path}?${new URLSearchParams(params)}`;
    }

    async function json(path, signal) {
        const response = await fetch(path, {signal, headers: {Accept: "application/json"}});
        if (response.status === 404) return null;
        if (!response.ok) throw new Error(`Request returned ${response.status}`);
        return response.json();
    }

    async function lookup(term, signal) {
        const upper = term.toUpperCase();
        const id = upper.match(/^(ENSG\d{11})(?:\.\d+)?$/)?.[1];
        const key = id ? `id-${id.slice(-2)}` : `symbol-${upper.slice(0, 2)}`;
        if (!cache.has(key)) cache.set(key, await json(`/cross-omics/data/${key}.json`, signal));
        const index = cache.get(key);
        const genes = index?.genes.filter(gene => id ? gene.id === id : gene.symbol.toUpperCase() === upper) ?? [];
        return {genes, index};
    }

    function text(tag, content) {
        const node = document.createElement(tag);
        node.textContent = content;
        return node;
    }

    function facts(container, values) {
        container.replaceChildren(...values.map(([label, value]) => {
            const item = document.createElement("div");
            item.append(text("dt", label), text("dd", value));
            return item;
        }));
    }

    function trackFacts(name, values) {
        const list = document.createElement("dl");
        list.className = "cross-track-facts";
        facts(list, values);
        el(`${name}-result`).replaceChildren(list);
    }

    function link(run, name, path, params) {
        const anchor = el(`${name}-link`);
        // Keep display context separate from strict per-assay API parameters.
        const source = new URL(run.url).searchParams;
        const context = {};
        for (const key of ["gene", "assembly", "chrom", "start", "end", "slide", "library", "experiment", "methylome"]) {
            if (source.has(key)) context[key] = source.get(key);
        }
        anchor.href = address(path, {...context, ...params});
        anchor.hidden = false;
    }

    function renderRna(gene, index) {
        facts(el("rna-metrics"), [
            ["Nuclei with signal", `${number.format(gene.detected)} / ${number.format(index.nuclei)}`],
            ["Detection rate", `${(100 * gene.detected / index.nuclei).toFixed(2)}%`],
            ["Raw UMIs", number.format(gene.umis)],
        ]);
        el("rna-bins").replaceChildren(...index.bins.map((label, i) => {
            const row = document.createElement("li");
            const meter = document.createElement("meter");
            meter.max = index.nuclei;
            meter.value = gene.bins[i];
            meter.setAttribute("aria-label", `${label} UMIs per nucleus`);
            row.append(text("span", label), meter, text("span", number.format(gene.bins[i])));
            return row;
        }));
    }

    function paintSpots(section, expression, run) {
        const {signal} = run;
        const canvas = el("spot-map");
        const context = canvas.getContext("2d");
        const { image_width: width, image_height: height, spot_diameter: diameter } = section.slide;
        const xs = section.spots.map(spot => spot.x);
        const ys = section.spots.map(spot => spot.y);
        const padding = 2 * diameter;
        const left = Math.max(0, Math.min(...xs) - padding);
        const top = Math.max(0, Math.min(...ys) - padding);
        const w = Math.min(width, Math.max(...xs) + padding) - left;
        const h = Math.min(height, Math.max(...ys) + padding) - top;
        const scale = 720 / Math.max(w, h);
        const values = new Map(expression.values.map(([position, , value]) => [position, value]));
        const max = Math.max(0, ...values.values());
        const histology = new Image();
        canvas.width = Math.ceil(w * scale);
        canvas.height = Math.ceil(h * scale);
        canvas.setAttribute("aria-label", `${expression.symbol} expression on slide ${slide}, ${expression.detected_spots} of ${expression.total_spots} retained spots detected`);
        const labels = el("spatial-figure").querySelectorAll(".cross-legend > span");
        labels[0].textContent = max ? ">0" : "No positive spots";
        labels[1].hidden = !max;
        labels[2].textContent = max ? decimal.format(max) : "";
        let focus = null;
        const raw = new Map(expression.values.map(([i, count]) => [i, count]));
        const hint = "Point or tap to inspect a spot. Use ← and → to move by spot index.";
        spotInfo.textContent = hint;
        function inspect(i) {
            if (i === focus) return;
            focus = i;
            const spot = section.spots[i];
            spotInfo.textContent = spot ? (i + 1) + " · " + spot.barcode + " · " + (raw.get(i) || 0) +
                " UMIs · log signal " + decimal.format(values.get(i) || 0) : hint;
            drawMap();
        }
        function pick(e) {
            const box = canvas.getBoundingClientRect();
            const ratio = Math.min(box.width / canvas.width, box.height / canvas.height);
            const x = left + (e.clientX - box.left - (box.width - canvas.width * ratio) / 2) / ratio / scale;
            const y = top + (e.clientY - box.top - (box.height - canvas.height * ratio) / 2) / ratio / scale;
            let best = null, distance = diameter * diameter * 0.55;
            section.spots.forEach((s, i) => {
                const next = (s.x - x) ** 2 + (s.y - y) ** 2;
                if (next < distance) { distance = next; best = i; }
            });
            inspect(best);
        }
        canvas.tabIndex = 0;
        canvas.setAttribute("aria-describedby", spotInfo.id);
        canvas.addEventListener("pointermove", e => { if (e.pointerType === "mouse") pick(e); }, {signal});
        canvas.addEventListener("click", pick, {signal});
        canvas.addEventListener("keydown", e => {
            if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
                e.preventDefault();
                const n = section.spots.length;
                inspect(((focus ?? (e.key === "ArrowRight" ? -1 : 0)) + (e.key === "ArrowRight" ? 1 : -1) + n) % n);
            } else if (e.key === "Escape") inspect(null);
        }, {signal});
        valuesFile(run, "spatial", "Download spots", ["spot_number", "barcode", "image_x", "image_y",
            "panel_UMIs", "gene_UMIs", "log1p_per_10000_panel_UMIs"], section.spots.map((s, i) => [
                i + 1, s.barcode, s.x, s.y, s.panel_umi, raw.get(i) || 0, values.get(i) || 0]),
            null, {platform: "Visium", panel: section.slide.panel});
        drawMap = () => {
            if (signal.aborted) return;
            context.setTransform(scale, 0, 0, scale, -left * scale, -top * scale);
            context.fillStyle = "#edf1e9";
            context.fillRect(left, top, w, h);
            if (el("histology").checked && histology.naturalWidth) {
                context.drawImage(histology, 0, 0, width, height);
                context.fillStyle = "rgba(255,255,255,.22)";
                context.fillRect(left, top, w, h);
            }
            section.spots.forEach((spot, i) => {
                const value = values.get(i);
                const shade = value ? ramp[Math.min(ramp.length - 1, Math.floor(value / max * ramp.length))] : "#fff";
                context.beginPath();
                context.arc(spot.x, spot.y, diameter * .44, 0, 2 * Math.PI);
                context.fillStyle = shade;
                context.strokeStyle = value ? "#503350" : "#596259";
                context.lineWidth = diameter * .06;
                context.fill();
                context.stroke();
            });
            if (focus !== null) {
                const spot = section.spots[focus];
                context.beginPath();
                context.arc(spot.x, spot.y, diameter * 0.76, 0, 2 * Math.PI);
                context.strokeStyle = "#0260a0";
                context.lineWidth = diameter * 0.28;
                context.stroke();
            }
        };
        el("histology").disabled = true;
        histology.onload = () => {
            if (signal.aborted) return;
            el("histology").disabled = false;
            drawMap();
        };
        histology.onerror = () => {
            if (!signal.aborted) el("spatial-status").textContent = "Histology image unavailable. Registered spot coordinates are shown.";
        };
        histology.src = address("/api/review/spatial/histology", {slide});
        drawMap();
    }

    async function renderSpatial(gene, run) {
        const {signal} = run;
        const expression = await json(address("/api/review/spatial/expression", {slide, gene: gene.id}), signal);
        if (signal.aborted) return;
        link(run, "spatial", "/assays/spatial/molecular.html", {dataset: "human:GSE312129:" + slide});
        el("spatial-link").hash = "svg-go";
        if (expression) ensure(expression.slide === slide && expression.id === gene.id);
        if (!expression?.targeted) {
            run.states.spatial = expression ? "outside_panel" : "absent_from_slide";
            run.reasons.spatial = expression ? "This gene was not targeted by the SSC1 probe panel." : "No matching feature in the SSC1 matrix.";
            el("spatial-status").textContent = run.reasons.spatial;
            return;
        }
        const section = await json(address("/api/review/spatial/slide", {slide}), signal);
        if (signal.aborted) return;
        if (!section || section.spots.length !== expression.total_spots) throw new Error("Slide evidence differs from expression axis");
        ensure(section.slide.sample === slide && section.slide.geo_sample === sources.spatial[1] &&
            expression.values.length === expression.detected_spots &&
            new Set(expression.values.map(row => row[0])).size === expression.detected_spots &&
            expression.values.every(([i, n, v]) => validCount(i) && i < section.spots.length && validCount(n) && n > 0 &&
                Math.abs(v - Math.log1p(10000 * n / section.spots[i].panel_umi)) <= 0.000001) &&
            expression.values.reduce((sum, row) => sum + row[1], 0) === expression.umi);
        addMetric(run, "spatial", "retained_spots", expression.total_spots, "spots", null, section.slide.panel);
        addMetric(run, "spatial", "positive_spots", expression.detected_spots, "spots");
        addMetric(run, "spatial", "gene_UMIs", expression.umi, "UMIs");
        facts(el("spatial-metrics"), [
            ["Spots with signal", `${number.format(expression.detected_spots)} / ${number.format(expression.total_spots)}`],
            ["Panel UMIs for this gene", number.format(expression.umi)],
        ]);
        paintSpots(section, expression, run);
        el("spatial-metrics").hidden = false;
        el("spatial-figure").hidden = false;
        el("spatial-status").textContent = "";
    }

    function locusFor(tss) {
        if (!tss) return null;
        const [chrom, left, right] = tss;
        const size = chromosomeSize(chrom);
        if (!validCount(left) || !validCount(right) || !size || left < 0 || left >= right || right > size || right - left > 480000) return null;
        const anchor = Math.floor((left + right - 1) / 2);
        return {region: {chrom, start: Math.max(0, left - 10000), end: Math.min(size, right + 10000)},
            anchor, left, right};
    }

    const coordinates = (chrom, start, end) => `${chrom}:${number.format(start)}–${number.format(end)}`;

    async function renderAtac(locus, run) {
        const {signal} = run;
        const {left, right, region} = locus;
        const data = await interval("/api/review/atac/interval", {...region, library}, signal);
        if (signal.aborted) return;
        const rows = data.rows.filter(r => r.insertions[0] > 0);
        const overlap = rows.filter(r => r.start0 < right && r.end0 > left);
        const example = (overlap.length ? overlap : rows).reduce((best, r) => !best || r.insertions[0] > best.insertions[0] ? r : best, null);
        const values = [["cCREs with insertions", rows.length + " of " + data.rows.length],
            ["Nuclei in this ATAC index", number.format(data.library.nuclei)],
            ["Library cCRE insertions", number.format(data.library.ccre_insertions)]];
        const note = "ATAC fragments from GSM9338144. Paired filtered matrix key GSM9338143.";
        addMetric(run, "atac", "indexed_nuclei", data.library.nuclei, "nuclei", null, note);
        addMetric(run, "atac", "library_cCRE_insertions", data.library.ccre_insertions, "fragment endpoints", null,
            "Denominator for insertions per million cCRE insertions");
        addMetric(run, "atac", "indexed_cCREs", data.rows.length, "elements", region);
        addMetric(run, "atac", "cCREs_with_insertions", rows.length, "elements", region);
        addMetric(run, "atac", "cCREs_with_insertions_overlapping_TSS_range", overlap.length, "elements", slice(region.chrom, left, right));
        const view = {dataset: library, ...region};
        if (example) {
            const where = overlap.length ? "overlapping TSS range" : "in window";
            values.push(["Highest insertion count " + where, example.element + " · " + example.classes],
                ["Fragment endpoints", number.format(example.insertions[0]) + " · " + decimal.format(example.per_million_ccre_insertions[0]) + " per million cCRE insertions"]);
            view.element = example.element;
        }
        trackFacts("atac", values);
        el("atac-result").append(text("p", "Paired RNA catalog key " + library + ". The RNA and ATAC filters retain different numbers of nuclei."));
        if (data.rows.length) valuesFile(run, "atac", "Download cCREs", ["assembly", "chrom", "start0", "end0_exclusive", "element",
            "class", "insertions", "per_million_cCRE_insertions", "library_cCRE_insertions", "overlaps_TSS_range"],
            data.rows.map(r => ["GRCh38", region.chrom, r.start0, r.end0, r.element, r.classes, r.insertions[0],
                r.per_million_ccre_insertions[0], data.library.ccre_insertions, r.start0 < right && r.end0 > left]),
            region, {indexed_nuclei: data.library.nuclei});
        el("atac-status").textContent = !data.rows.length ? "No indexed cCREs overlap this window." :
            !rows.length ? "No insertions in the indexed cCREs overlapping this window." : "";
        if (!data.rows.length) run.states.atac = "no_indexed_elements";
        link(run, "atac", "/review/atac/", view);
    }

    async function renderWgbs(locus, run) {
        const {signal} = run;
        const {region, anchor} = locus;
        const window = cpgWindow(locus);
        const [current, historical] = await Promise.allSettled([
            correctedSites(window, signal),
            json(address("/api/inventory/wgbs/query", {
                ...window, dataset: methylome, tool: "cpg_methylation"
            }), signal)
        ]);
        if (signal.aborted) return;
        if (current.status === "rejected") throw current.reason;
        const sites = current.value;
        const m = sites.reduce((sum, r) => sum + r.m, 0);
        const total = sites.reduce((sum, r) => sum + r.depth, 0);
        const values = [["TSS range midpoint ±1 kb", coordinates(window.chrom, window.start, window.end)],
            ["Corrected CpG methylation", total ? decimal.format(100 * m / total) + "% · " +
                number.format(m) + " / " + number.format(total) + " calls" : "No qualifying sites"],
            ["Strand-collapsed C anchors", number.format(sites.length) + " CpGs at ≥5×"]];
        addMetric(run, "wgbs", "corrected_sites", sites.length, "CpGs", window, "Depth ≥5, strand-collapsed reference C anchors");
        if (total) {
            addMetric(run, "wgbs", "corrected_methylated", m, "calls", window);
            addMetric(run, "wgbs", "corrected_depth", total, "calls", window);
            addMetric(run, "wgbs", "corrected_weighted_methylation", 100 * m / total, "%", window, "100 × sum(m) / sum(m + u)");
        } else run.states.wgbs = "no_qualifying_CpGs";
        trackFacts("wgbs", values);
        if (sites.length) valuesFile(run, "wgbs", "Download CpGs", ["assembly", "chrom", "start0", "end0_exclusive", "m", "u", "depth", "beta"],
            sites.map(r => ["GRCh38", r.chrom, r.start0, r.end0, r.m, r.u, r.depth, r.m/r.depth]),
            window, {min_depth: 5, counting_method: "corrected strand-collapsed reference C anchors"});
        const history = document.createElement("details");
        history.append(text("summary", "Historical 10 kb track"));
        const bin = historical.value?.rows?.find(r => r[0] === region.chrom && r[1] <= anchor && r[2] > anchor);
        if (bin) {
            const [chrom, start, end, count, methylated, unmethylated, pct, depth] = bin;
            history.append(text("p", coordinates(chrom, start, end) + " · " + decimal.format(pct) + "% · " +
                number.format(methylated) + " / " + number.format(methylated + unmethylated) + " calls · " +
                count + " CpGs at ≥5× · " + decimal.format(depth) + "× mean depth. This track uses the earlier counting method and a different interval."));
            addMetric(run, "wgbs", "historical_bin_methylation", pct, "%", slice(chrom, start, end), "Historical counts, different window");
        } else history.append(text("p", historical.value?.rows ? "No qualifying bin at this midpoint." : "Historical track unavailable."));
        el("wgbs-result").append(history);
        el("wgbs-status").textContent = "";
        link(run, "wgbs", "/assays/methylation/", {dataset: methylome, locus: fmtLocus(region),
            "wg.sites": fmtLocus(window), depth: 5});
        el("wgbs-link").hash = "wg-private-sites";
    }

    // The interval response carries the measurements. The catalog identifies the archive and review.
    async function chipArchive(signal) {
        const key = "chromatin-archive";
        if (cache.has(key)) return cache.get(key);
        const catalog = await json("/api/review/chromatin/catalog", signal).catch(() => null);
        signal.throwIfAborted();
        if (!catalog) return {release: "Unreported", QC: "Unreported"};
        const entry = catalog.experiments?.find(row => row.id === experiment);
        ensure(entry?.study === sources.chip[0] && entry.replicates?.length === 1 &&
            entry.replicates[0] === sources.chip[1] && entry.species === "human" && entry.assembly === "GRCh38" &&
            entry.assay === "CHIP" && entry.target === "H3K27ac" && entry.peak_type === "narrowPeak");
        const archive = {release: catalog.archive || "Unreported", QC: catalog.summary?.public_status || "Unreported"};
        cache.set(key, archive);
        return archive;
    }

    async function renderChip(locus, run) {
        const {signal} = run;
        const {left, right, region} = locus;
        const [data, archive] = await Promise.all([
            interval("/api/review/chromatin/interval", {...region, experiment, peak_set: "archive"}, signal),
            chipArchive(signal)
        ]);
        if (signal.aborted) return;
        const overlap = data.rows.filter(r => r.start0 < right && r.end0 > left);
        const peak = (overlap.length ? overlap : data.rows).reduce((best, r) =>
            !best || (r.signal_value ?? -Infinity) > (best.signal_value ?? -Infinity) ? r : best, null);
        const provenance = ["Archived " + data.peakType, "Release " + archive.release, "Review " + archive.QC].join(" · ");
        const values = [["Archived peak records", number.format(data.rows.length)], ["Overlapping the TSS range", number.format(overlap.length)]];
        addMetric(run, "chip", "H3K27ac_peaks", data.rows.length, "peaks", region, provenance);
        addMetric(run, "chip", "H3K27ac_peaks_overlapping_TSS_range", overlap.length, "peaks", slice(region.chrom, left, right), provenance);
        if (peak) {
            const label = (peak.signal_value === null ? "Example peak " : "Highest signal ") +
                (overlap.length ? "overlapping TSS range" : "in window");
            const where = slice(region.chrom, peak.start0, peak.end0);
            values.push([label, peak.name + " · " + coordinates(where.chrom, where.start, where.end)]);
            for (const [field, title, unit] of [
                ["signal_value", "Native caller signal", "native signal"],
                ["caller_score", "Caller score", "native score"],
                ["summit0", "Summit (0-based)", "0-based genomic position"],
                ["minus_log10_p", "−log₁₀ P", "−log10 P"],
                ["minus_log10_q", "−log₁₀ Q", "−log10 Q"]
            ]) {
                values.push([title, peak[field] ?? "Unavailable"]);
                addMetric(run, "chip", "H3K27ac_selected_" + field, peak[field], unit, where,
                    [peak.name, label, provenance, peak[field] == null ? "Unavailable" : ""].filter(Boolean).join(" · "));
            }
        }
        trackFacts("chip", values);
        el("chip-result").append(text("p", provenance));
        if (data.rows.length) valuesFile(run, "chip", "Download peaks", ["assembly", "chrom", "start0", "end0_exclusive",
            "peak_name", "native_caller_signal", "overlaps_TSS_range", "caller_score", "summit0", "minus_log10_p", "minus_log10_q"],
            data.rows.map(r => ["GRCh38", region.chrom, r.start0, r.end0, r.name, r.signal_value,
                r.start0 < right && r.end0 > left, r.caller_score, r.summit0, r.minus_log10_p, r.minus_log10_q]),
            region, {assay: "CHIP", target: "H3K27ac", peak_type: data.peakType, peak_set: "archive", ...archive});
        else run.states.chip = "no_archived_peaks";
        el("chip-status").textContent = peak ? "" : "No archived H3K27ac peak records in this window.";
        link(run, "chip", "/review/chromatin/", {dataset: experiment, peak_set: "archive", ...region});
    }

    async function load(name, work, run) {
        const {signal} = run;
        run.states[name] = "loading";
        run.metrics[name] = [];
        ready(run);
        const panelStatus = el(`${name}-status`);
        const finishLoading = window.MultiSAIDLoading?.start("Loading gene evidence…", {signal});
        panelStatus.textContent = "Loading evidence…";
        try {
            await work();
            if (run.states[name] === "loading") run.states[name] = "available";
        } catch {
            if (signal.aborted) return;
            run.states[name] = "unavailable";
            run.reasons[name] = "Request failed or response inconsistent. Retry before interpretation.";
            run.metrics[name] = [];
            const retry = document.createElement("button");
            retry.type = "button";
            retry.textContent = "Retry";
            retry.addEventListener("click", () => {
                panelStatus.tabIndex = -1;
                load(name, work, run);
                panelStatus.focus({preventScroll: true});
            }, {once: true, signal});
            panelStatus.replaceChildren("Evidence temporarily unavailable. ", retry);
        } finally {
            ready(run);
            finishLoading?.();
        }
    }

    function renderGene(gene, index, signal) {
        el("symbol").textContent = gene.symbol;
        el("identity").textContent = `Human · ${gene.id} · GRCh38`;

        ensure(validCount(index.nuclei) && index.nuclei > 0 && gene.bins.length === index.bins.length &&
            gene.bins.every(validCount) && gene.bins.reduce((sum, n) => sum + n, 0) === index.nuclei &&
            index.nuclei - gene.bins[0] === gene.detected && validCount(gene.umis));
        const run = {gene, signal, states: {rna: "available"}, metrics: {rna: []}, reasons: {}};
        addMetric(run, "rna", "nuclei", index.nuclei, "nuclei", null, "Author filtered matrix");
        addMetric(run, "rna", "positive_nuclei", gene.detected, "nuclei");
        addMetric(run, "rna", "gene_UMIs", gene.umis, "UMIs");
        index.bins.forEach((label, i) => addMetric(run, "rna", "UMI_bin_" + label, gene.bins[i], "nuclei"));
        download.onclick = () => exportSummary(run);
        download.disabled = true;
        sampleBox.replaceChildren();
        renderRna(gene, index);
        el("spatial-figure").hidden = true;
        el("spatial-metrics").hidden = true;
        drawMap = undefined;
        layers.forEach(name => { el(`${name}-link`).hidden = true; });
        ["atac", "wgbs", "chip"].forEach(name => el(`${name}-result`).replaceChildren());
        const locus = locusFor(gene.tss);
        const current = new URL(location.href);
        const query = current.searchParams;
        let custom = false;
        const incoming = ["chrom","start","end"].some(k => query.has(k));
        const mismatch = Object.entries({slide, library, methylome, experiment}).some(
            ([key, v]) => query.has(key) && v !== query.get(key) && !(key === "library" && query.get(key) === sources.atac[1]));
        let accepted = false;
        if (locus && ["GRCh38", "hg38"].includes(query.get("assembly")) && query.get("chrom") === locus.region.chrom &&
            /^\d+$/.test(query.get("start")) && /^\d+$/.test(query.get("end"))) {
            const start = Number(query.get("start")), end = Number(query.get("end"));
            const chrom = locus.region.chrom;
            const size = chromosomeSize(chrom);
            if (start <= locus.left && end >= locus.right && end <= size && end - start <= 500000) {
                custom = start !== locus.region.start || end !== locus.region.end;
                locus.region = {chrom, start, end};
                accepted = true;
            }
        }
        // These are the actual records used by the fixed matched-study example.
        // A sample identifier from one assay must never select a different assay.
        const context = {gene: gene.symbol, assembly: "GRCh38", ...(locus?.region || {}),
            slide, library, methylome, experiment};
        for (const key of ["chrom", "start", "end"]) query.delete(key);
        for (const [key, value] of Object.entries(context)) query.set(key, value);
        // Keep an unambiguous Ensembl lookup reloadable when symbols are shared.
        if (/^ENSG\d{11}/i.test(input.value)) query.set("gene", gene.id);
        history.replaceState(history.state, "", current);
        lastQuery = location.search;
        run.url = current.origin + current.pathname + current.search;
        scope.textContent = [mismatch ? "Gene evidence uses the fixed sources below. Other library selections are available in Cross-omics Integration." : "",
            incoming && !accepted ? "The requested interval was not applied. Use a GRCh38 interval containing the full TSS range and no longer than 500 kb." : ""
        ].filter(Boolean).join(" ");
        scope.hidden = !scope.textContent;
        window.dispatchEvent(new Event("cross-gene-ready"));
        el("epigenomic-tracks").hidden = !locus;
        el("window").textContent = locus
            ? `GRCh38 · ${coordinates(locus.region.chrom, locus.region.start, locus.region.end)} · 0-based, end-exclusive · ${custom ? "Selected interval around the annotated TSS range" : "10 kb flanks around the annotated TSS range"}`
            : gene.tss ? "The annotated TSS range exceeds the indexed viewer's 500 kb limit with flanks."
                : "No primary GRCh38 transcription start interval is indexed for this gene.";
        caption.textContent = locus ? "Annotated TSS range " + coordinates(locus.region.chrom, locus.left, locus.right) +
            ". ATAC and histone tracks summarize the flanking window. Methylation uses a separate 2,001 bp window centred on the range midpoint, clipped at chromosome ends. Proximity does not establish regulation." : "";
        caption.hidden = !locus;
        for (const key of layers) {
            run.metrics[key] = [];
            run.states[key] = key === "spatial" || locus ? "loading" : "no_usable_TSS_range";
            run.reasons[key] = el("window").textContent;
        }
        el("evidence").hidden = false;
        load("spatial", () => renderSpatial(gene, run), run);
        if (locus) {
            load("atac", () => renderAtac(locus, run), run);
            load("wgbs", () => renderWgbs(locus, run), run);
            load("chip", () => renderChip(locus, run), run);
        }
    }

    async function search(term, push = false) {
        lastQuery = location.search;
        el("evidence").hidden = true;
        evidence?.abort();
        active?.abort();
        active = new AbortController();
        const {signal} = active;
        const finishLoading = window.MultiSAIDLoading?.start("Loading gene evidence…", {signal});
        try {
            input.removeAttribute("aria-invalid");
            input.value = term;
            if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(term)) {
                input.setAttribute("aria-invalid", "true");
                status.textContent = "Enter a supported gene symbol or human Ensembl gene ID.";
                input.focus({preventScroll: true});
                return;
            }
            const q = new URLSearchParams(location.search);
            if (!push && q.get("assembly") && !["GRCh38", "hg38"].includes(q.get("assembly"))) {
                status.textContent = "This view uses human GRCh38. The requested assembly is incompatible. Submit a human gene to start a new search.";
                return;
            }
            status.textContent = "Searching the human gene index…";
            try {
                const {genes, index} = await lookup(term, signal);
                if (signal.aborted) return;
                if (!isEvidence()) { lastQuery = undefined; return; }
                if (genes.length !== 1) {
                    status.textContent = genes.length
                        ? `This symbol matches multiple records. Search an exact Ensembl ID: ${genes.map(gene => gene.id).join(", ")}.`
                        : `No indexed evidence for ${term}. Try another human gene or KRT14.`;
                    return;
                }
                if (push) history.pushState(null, "", address("/cross-omics/", {gene: term.toUpperCase()}));
                evidence?.abort();
                evidence = new AbortController();
                renderGene(genes[0], index, evidence.signal);
                status.textContent = "";
            } catch {
                if (!signal.aborted) status.textContent = "The gene index is temporarily unavailable. Search again to retry.";
            }
        } finally {
            finishLoading?.();
        }
    }

    window.crossSource = {lookup, locusFor, cpgWindow, experiment, library, methylome, slide, chromosomes};
    function fromUrl() {
        return new URLSearchParams(location.search).get("gene") ?? "KRT14";
    }

    status.id ||= "cross-search-status";
    input.setAttribute("aria-describedby", status.id);
    input.addEventListener("input", () => input.removeAttribute("aria-invalid"));
    form.addEventListener("submit", event => {
        event.preventDefault();
        search(input.value.trim(), true);
    });
    document.querySelector("[data-cross-example]").addEventListener("click", event => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        search("KRT14", true);
    });
    el("histology").addEventListener("change", () => drawMap?.());
    let lastQuery;
    function restore() {
        if (!isEvidence()) {
            active?.abort();
            evidence?.abort();
            lastQuery = undefined;
            return;
        }
        if (lastQuery !== location.search || el("evidence").hidden && !active) search(fromUrl());
    }
    window.addEventListener("popstate", restore);
    window.addEventListener("hashchange", restore);
    restore();
})();
