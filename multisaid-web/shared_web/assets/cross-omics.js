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

    function link(name, path, params) {
        const anchor = el(`${name}-link`);
        // Keep display context separate from strict per-assay API parameters.
        const source = new URLSearchParams(location.search);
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

    function paintSpots(section, expression, signal) {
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

    async function renderSpatial(gene, signal) {
        const expression = await json(address("/api/review/spatial/expression", {slide, gene: gene.id}), signal);
        if (signal.aborted) return;
        link("spatial", "/assays/spatial/molecular.html", {dataset: "human:GSE312129:" + slide});
        el("spatial-link").hash = "svg-go";
        if (!expression?.targeted) {
            el("spatial-status").textContent = "No expression measurement for this gene on the SSC1 probe panel.";
            return;
        }
        const section = await json(address("/api/review/spatial/slide", {slide}), signal);
        if (signal.aborted) return;
        if (!section || section.spots.length !== expression.total_spots) throw new Error("Slide evidence differs from expression axis");
        facts(el("spatial-metrics"), [
            ["Spots with signal", `${number.format(expression.detected_spots)} / ${number.format(expression.total_spots)}`],
            ["Panel UMIs for this gene", number.format(expression.umi)],
        ]);
        paintSpots(section, expression, signal);
        el("spatial-metrics").hidden = false;
        el("spatial-figure").hidden = false;
        el("spatial-status").textContent = "";
    }

    function locusFor(tss) {
        if (!tss) return null;
        const [chrom, left, right] = tss;
        const size = chrom === "chrX" ? 156040895 : chrom === "chrY" ? 57227415 : chromosomes[Number(chrom.slice(3)) - 1];
        if (!size || left < 0 || left >= right || right > size || right - left > 480000) return null;
        const anchor = Math.floor((left + right - 1) / 2);
        return {region: {chrom, start: Math.max(0, left - 10000), end: Math.min(size, right + 10000)},
            anchor, left, right};
    }

    const coordinates = (chrom, start, end) => `${chrom}:${number.format(start)}–${number.format(end)}`;

    async function renderAtac(locus, signal) {
        const {left, right, region} = locus;
        const data = await json(address("/api/review/atac/interval", {...region, library}), signal);
        if (signal.aborted) return;
        if (!data || data.assembly !== "GRCh38") throw new Error("Unexpected ATAC reference");
        const rows = data.rows.filter(row => row.insertions[0] > 0);
        const promoter = rows.find(row => row.start0 < right && row.end0 > left);
        const example = promoter ?? rows.reduce((best, row) => !best || row.insertions[0] > best.insertions[0] ? row : best, null);
        const values = [[data.next_offset === null ? "cCREs with insertions" : "cCREs with insertions on first page", `${rows.length} of ${data.rows.length}`]];
        const view = {dataset: library, ...region};
        if (example) {
            values.push([promoter ? "TSS-overlapping cCRE" : "Example cCRE in window", `${example.element} · ${example.classes}`],
                ["Fragment endpoints", `${number.format(example.insertions[0])} · ${decimal.format(example.per_million_ccre_insertions[0])} per million cCRE insertions`]);
            view.element = example.element;
        }
        trackFacts("atac", values);
        el("atac-status").textContent = rows.length ? "" : "No indexed cCREs with insertions in this window.";
        link("atac", "/review/atac/", view);
    }

    async function renderWgbs(locus, signal) {
        const {anchor, left, right, region} = locus;
        const data = await json(address("/api/inventory/wgbs/query", {...region, dataset: methylome, tool: "cpg_methylation"}), signal);
        if (signal.aborted) return;
        const bin = data?.rows.find(row => row[1] <= anchor && row[2] > anchor);
        if (bin) {
            const [chrom, start, end, sites, methylated, unmethylated, percent, depth] = bin;
            trackFacts("wgbs", [[right - left === 1 ? "10 kb bin containing TSS" : "10 kb bin at TSS range midpoint", coordinates(chrom, start, end)],
                ["CpG methylation", `${decimal.format(percent)}% · ${number.format(methylated)} / ${number.format(methylated + unmethylated)} calls`],
                ["Coverage", `${number.format(sites)} CpGs at ≥5× · ${decimal.format(depth)}× mean depth`]]);
        }
        el("wgbs-status").textContent = bin ? "" : "No CpG bin with qualifying coverage at the TSS range midpoint.";
        link("wgbs", "/assays/methylation/", {
            dataset: methylome, locus: region.chrom + ":" + region.start + "-" + region.end
        });
        el("wgbs-link").hash = "genome";
    }

    async function renderChip(locus, signal) {
        const {left, right, region} = locus;
        const data = await json(address("/api/review/chromatin/interval", {...region, experiment, peak_set: "archive"}), signal);
        if (signal.aborted) return;
        if (!data || data.assembly !== "GRCh38") throw new Error("Unexpected chromatin reference");
        const overlap = data.rows.find(row => row.start0 < right && row.end0 > left);
        const peak = overlap ?? data.rows.reduce((best, row) => !best || row.signal_value > best.signal_value ? row : best, null);
        const values = [[data.next_offset === null ? "Archived peak records" : "Archived peak records on first page", number.format(data.rows.length)]];
        if (peak) {
            values.push([overlap ? "TSS-overlapping peak" : "Example peak in window", `${peak.name} · ${coordinates(region.chrom, peak.start0, peak.end0)}`],
                ["Native caller signal", peak.signal_value === null ? "Unavailable" : decimal.format(peak.signal_value)]);
        }
        trackFacts("chip", values);
        el("chip-status").textContent = peak ? "" : "No archived H3K27ac peak records in this window.";
        link("chip", "/review/chromatin/", {dataset: experiment, peak_set: "archive", ...region});
    }

    async function load(name, work, signal) {
        const panelStatus = el(`${name}-status`);
        const finishLoading = window.MultiSAIDLoading?.start("Loading gene evidence…", {signal});
        panelStatus.textContent = "Loading evidence…";
        try {
            await work();
        } catch {
            if (signal.aborted) return;
            const retry = document.createElement("button");
            retry.type = "button";
            retry.textContent = "Retry";
            retry.addEventListener("click", () => {
                panelStatus.tabIndex = -1;
                load(name, work, signal);
                panelStatus.focus({preventScroll: true});
            }, {once: true, signal});
            panelStatus.replaceChildren("Evidence temporarily unavailable. ", retry);
        } finally {
            finishLoading?.();
        }
    }

    function renderGene(gene, index, signal) {
        el("symbol").textContent = gene.symbol;
        el("identity").textContent = `Human · ${gene.id} · GRCh38`;
        const research = el("research-link");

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
        if (locus && query.get("assembly") === "GRCh38" && query.get("chrom") === locus.region.chrom &&
            /^\d+$/.test(query.get("start")) && /^\d+$/.test(query.get("end"))) {
            const start = Number(query.get("start")), end = Number(query.get("end"));
            const chrom = locus.region.chrom;
            const size = chrom === "chrX" ? 156040895 : chrom === "chrY" ? 57227415 : chromosomes[Number(chrom.slice(3)) - 1];
            if (start <= locus.left && end >= locus.right && end <= size && end - start <= 500000) {
                custom = start !== locus.region.start || end !== locus.region.end;
                locus.region = {chrom, start, end};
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
        if (research) research.href = address("/cross-omics/research/", context);
        el("epigenomic-tracks").hidden = !locus;
        el("window").textContent = locus
            ? `GRCh38 · ${coordinates(locus.region.chrom, locus.region.start, locus.region.end)} · 0-based, end-exclusive · ${custom ? "Selected interval around the annotated TSS range" : "10 kb flanks around the annotated TSS range"}`
            : gene.tss ? "The annotated TSS range exceeds the indexed viewer's 500 kb limit with flanks."
                : "No primary GRCh38 transcription start interval is indexed for this gene.";
        el("evidence").hidden = false;
        load("spatial", () => renderSpatial(gene, signal), signal);
        if (locus) {
            load("atac", () => renderAtac(locus, signal), signal);
            load("wgbs", () => renderWgbs(locus, signal), signal);
            load("chip", () => renderChip(locus, signal), signal);
        }
    }

    async function search(term, push = false) {
        el("evidence").hidden = true;
        evidence?.abort();
        const finishLoading = window.MultiSAIDLoading?.start("Loading gene evidence…");
        try {
            active?.abort();
            active = new AbortController();
            const {signal} = active;
            input.removeAttribute("aria-invalid");
            input.value = term;
            if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(term)) {
                input.setAttribute("aria-invalid", "true");
                status.textContent = "Enter a supported gene symbol or human Ensembl gene ID.";
                input.focus({preventScroll: true});
                return;
            }
            status.textContent = "Searching the human gene index…";
            try {
                const {genes, index} = await lookup(term, signal);
                if (signal.aborted) return;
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
                if (push) el("symbol").focus({preventScroll: true});
            } catch {
                if (!signal.aborted) status.textContent = "The gene index is temporarily unavailable. Search again to retry.";
            }
        } finally {
            finishLoading?.();
        }
    }

    window.crossSource = {lookup, locusFor, experiment, library, methylome, slide, chromosomes};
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
    window.addEventListener("popstate", () => {
        if (!['#integration','#regulatory','#priority'].includes(location.hash) &&
            (el('evidence').hidden || fromUrl() !== input.value)) search(fromUrl());
    });
    if (!['#integration','#regulatory','#priority'].includes(location.hash)) search(fromUrl());

})();
