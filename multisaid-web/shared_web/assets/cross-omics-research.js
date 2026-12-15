"use strict";

(() => {
    const form = document.getElementById("research-form");
    if (!form) return;
    const el = id => document.getElementById(`research-${id}`);
    const tabs = [...document.querySelectorAll("[data-research-mode]")];
    const modes = {
        compartment: ["Tissue regions", "Compare two annotated regions within each slide, then summarize the paired differences across donors."],
        "rna-atac": ["RNA–ATAC contrasts", "Compare RNA and accessibility effects for the same gene–peak pairs and cell state using complete specimen-level measurements."],
        neighborhood: ["Spatial neighborhoods", "Compare gene set scores in spots near and far from selected anchors on the same slide."],
        "shared-program": ["Shared programs", "Compare the direction of gene expression changes across independently defined cohort contrasts."],
    };
    const requiredColumns = ["study", "donor", "condition", "cell_state", "species", "assembly", "gene", "rna", "rna_unit"];
    const templateColumns = [...requiredColumns, "tissue", "specimen", "peak", "atac", "atac_unit"];
    const classifications = {
        concordant_up: "Both increase", concordant_down: "Both decrease",
        opposite_directions: "Opposite directions", atac_only: "ATAC exceeds cutoff", rna_only: "RNA exceeds cutoff",
        neither: "Below cutoffs", insufficient: "Insufficient measurements",
        mixed_across_studies: "Varies across studies", shared_up: "Shared increase", shared_down: "Shared decrease",
        subset_only: "Changes in a subset of studies", unavailable: "Unavailable",
    };
    const numeric = new Intl.NumberFormat("en-US", {maximumFractionDigits: 5});
    const fileLimit = 10 * 1024 * 1024;
    let mode = "compartment";
    let livePicker;
    let active;
    let cohortData;
    let spatialData;
    let exportData;
    let contrastControls = [];

    const isSpatial = () => mode === "compartment" || mode === "neighborhood";
    const useLive = () => el("spatial-source").value === "live";
    const list = value => value.split(",").map(part => part.trim()).filter(Boolean);
    const format = value => value == null ? "—" : value && Math.abs(value) < .00001 ? value.toExponential(3) : numeric.format(value);

    function text(tag, content, className) {
        const node = document.createElement(tag);
        node.textContent = content;
        if (className) node.className = className;
        return node;
    }

    function status(message, error = false) {
        const line = el("status");
        line.textContent = message;
        line.dataset.error = String(error);
    }

    let invalidField;
    let fieldMessage;
    let previousDescription;

    function clearFieldError() {
        if (!invalidField) return;
        invalidField.removeAttribute("aria-invalid");
        if (previousDescription) invalidField.setAttribute("aria-describedby", previousDescription);
        else invalidField.removeAttribute("aria-describedby");
        fieldMessage.remove();
        invalidField = undefined;
    }

    function showFieldError(control, message) {
        clearFieldError();
        invalidField = control;
        previousDescription = control.getAttribute("aria-describedby");
        fieldMessage = text("span", message, "research-status");
        fieldMessage.id = "research-field-error";
        fieldMessage.dataset.error = "true";
        control.after(fieldMessage);
        control.setAttribute("aria-invalid", "true");
        control.setAttribute("aria-describedby", [previousDescription, fieldMessage.id].filter(Boolean).join(" "));
        control.focus();
    }

    function clearResult() {
        active?.abort();
        clearFieldError();
        exportData = null;
        el("results").hidden = true;
        el("export").hidden = true;
        el("tsv").hidden = true;
        el("run").disabled = false;
        status("");
    }

    function updateSpatialSource() {
        el("spatial-upload").hidden = useLive();
        el("live-spatial").hidden = !useLive();
        el("target-field").hidden = useLive();
        el("radius-unit").textContent = useLive() ? "spot diameters" : spatialData?.units || "file units";
        if (isSpatial() && useLive()) {
            livePicker ??= globalThis.createCrossOmicsLiveSpatial(el("live-spatial"), {
                onChange: clearResult,
                onSlide: slide => {
                    const url = new URL(location.href);
                    url.searchParams.set("slide", slide);
                    if (url.searchParams.has("assembly") && !["GRCh38", "hg38"].includes(url.searchParams.get("assembly"))) {
                        for (const key of ["chrom", "start", "end"]) url.searchParams.delete(key);
                    }
                    url.searchParams.set("assembly", "GRCh38");
                    history.replaceState(history.state, "", url);
                },
            });
            livePicker.setMode(mode);
        }
    }

    function setMode(requested) {
        mode = Object.hasOwn(modes, requested) ? requested : "compartment";
        clearResult();
        tabs.forEach(tab => tab.setAttribute("aria-pressed", String(tab.dataset.researchMode === mode)));
        [el("mode-title").textContent, el("mode-description").textContent] = modes[mode];
        el("spatial-fields").hidden = !isSpatial();
        el("cohort-fields").hidden = isSpatial();
        el("region-fields").hidden = mode !== "compartment";
        el("neighborhood-fields").hidden = mode !== "neighborhood";
        el("match-field").hidden = mode !== "rna-atac";
        el("program-field").hidden = mode !== "shared-program";
        el("pair-controls").hidden = mode !== "rna-atac";
        const archived = mode === "rna-atac" && el("pair-source").value === "archive";
        el("pairs").hidden = !archived;
        form.hidden = archived;
        chartObserver?.disconnect();
        if (archived) showPanel();
        if (isSpatial()) updateSpatialSource();
    }

    function geneSets(control, maxGenes) {
        const fail = message => { throw Object.assign(new Error(message), {control}); };
        const rows = control.value.trim().split(/\r?\n/).filter(line => line.trim());
        const modules = new Map();
        for (const row of rows) {
            const separator = row.indexOf(":");
            if (separator === -1) fail("Use one gene set per line in the form Set name: GENE1, GENE2.");
            const name = row.slice(0, separator).trim();
            const genes = list(row.slice(separator + 1));
            if (!name || name.length > 160 || !genes.length || genes.length > maxGenes ||
                genes.some(gene => gene.length > 160) || new Set(genes).size !== genes.length || modules.has(name)) {
                fail(`Provide unique names and up to ${maxGenes} distinct gene IDs per set.`);
            }
            modules.set(name, genes);
        }
        if (!modules.size || modules.size > 8) fail("Enter between one and eight gene sets.");
        return Object.fromEntries(modules);
    }

    async function digest(data) {
        if (!globalThis.crypto?.subtle) return null;
        const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
        return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
    }

    async function readFile(file) {
        if (!file?.size) throw new Error("Choose a nonempty data file.");
        if (file.size > fileLimit) throw new Error("Choose a file under 10 MiB or select a smaller subset.");
        const data = await file.arrayBuffer();
        return {content: new TextDecoder().decode(data), sha256: await digest(data)};
    }

    function readTsv(source) {
        const lines = source.replace(/^\uFEFF/, "").split(/\r?\n/);
        const columns = lines.shift().split("\t").map(value => value.trim());
        if (new Set(columns).size !== columns.length || requiredColumns.some(key => !columns.includes(key))) {
            throw new Error(`The TSV needs unique headers and all of: ${requiredColumns.join(", ")}.`);
        }
        const rows = [];
        for (const [index, line] of lines.entries()) {
            if (!line.trim()) continue;
            const fields = line.split("\t").map(value => value.trim());
            if (fields.length !== columns.length) throw new Error(`TSV line ${index + 2} has the wrong number of fields.`);
            rows.push(Object.fromEntries(columns.map((key, i) => [key, fields[i]])));
        }
        if (!rows.length) throw new Error("The TSV has no donor rows.");
        return {columns, rows};
    }

    function setOptions(select, labels, placeholder) {
        select.replaceChildren(new Option(placeholder, ""), ...labels.map(label => new Option(label, label)));
        select.disabled = !labels.length;
    }

    function field(label, control) {
        const wrapper = text("label", label);
        wrapper.append(control);
        return wrapper;
    }

    function setCohorts() {
        el("confirm-matching").checked = false;
        const selected = el("cell-state").value;
        const tissue = el("tissue").value;
        const studies = new Map();
        for (const row of cohortData?.rows ?? []) {
            if (row.cell_state !== selected || (tissue && row.tissue !== tissue) || !row.study || !row.condition) continue;
            if (!studies.has(row.study)) studies.set(row.study, new Set());
            studies.get(row.study).add(row.condition);
        }
        contrastControls = [];
        el("cohorts").replaceChildren();
        for (const [study, groups] of studies) {
            if (groups.size < 2) continue;
            const section = document.createElement("fieldset");
            const use = document.createElement("input");
            use.type = "checkbox";
            use.setAttribute("aria-label", `Include ${study}`);
            const reference = document.createElement("select");
            const target = document.createElement("select");
            const design = document.createElement("select");
            const include = text("label", "", "research-check");
            include.append(use, document.createTextNode("Use this study"));
            setOptions(reference, [...groups].sort(), "Choose reference");
            setOptions(target, [...groups].sort(), "Choose target");
            design.append(new Option("Independent donors", "independent"), new Option("Paired donors", "paired"));
            section.append(text("legend", study), include, field("Reference condition", reference),
                field("Target condition", target), field("Donor design", design));
            el("cohorts").append(section);
            contrastControls.push({study, use, reference, target, design});
        }
        if (selected && !contrastControls.length) el("cohorts").append(text("p", "No study has two conditions for this selection."));
        else if (selected && studies.size > contrastControls.length) {
            const skipped = [...studies].filter(([, groups]) => groups.size < 2).map(([study]) => study);
            el("cohorts").append(text("p", "Only one available condition: " + skipped.join(", "), "research-note"));
        }
    }

    async function openCohortFile() {
        const finishLoading = window.MultiSAIDLoading?.start("Reading donor-level measurements…");
        try {
            const control = el("cohort-file");
            const file = control.files[0];
            cohortData = null;
            setOptions(el("cell-state"), [], "Open a TSV to choose");
            setOptions(el("tissue"), [], "All declared tissue rows");
            setCohorts();
            try {
                const {content, sha256} = await readFile(file);
                const data = readTsv(content);
                if (control.files[0] !== file) return;
                cohortData = {...data, name: file.name, sha256};
                const states = [...new Set(data.rows.map(row => row.cell_state).filter(Boolean))].sort();
                const tissues = [...new Set(data.rows.map(row => row.tissue).filter(Boolean))].sort();
                setOptions(el("cell-state"), states, "Choose a cell state");
                setOptions(el("tissue"), tissues, "All declared tissue rows");
                if (states.length === 1) el("cell-state").value = states[0];
                setCohorts();
                status(`${numeric.format(data.rows.length)} donor measurement rows loaded.`);
            } catch (error) {
                if (control.files[0] === file && !control.closest("[hidden]")) {
                    status("");
                    showFieldError(control, error.message);
                }
            }
        } finally {
            finishLoading?.();
        }
    }

    async function openSpatialFile() {
        const finishLoading = window.MultiSAIDLoading?.start("Reading spatial measurements…");
        try {
            const control = el("spatial-file");
            const file = control.files[0];
            spatialData = null;
            try {
                const {content: source, sha256} = await readFile(file);
                if (control.files[0] !== file) return;
                let data;
                try { data = JSON.parse(source); } catch { throw new Error("Choose a valid annotated spatial JSON file."); }
                if (!Array.isArray(data?.spots) || !data.spots.length) throw new Error("The JSON needs a nonempty spots array.");
                if (typeof data.units !== "string" || !data.units.trim() || data.units.length > 160) {
                    throw new Error("Specify the shared coordinate unit in the JSON field units.");
                }
                spatialData = {name: file.name, sha256, units: data.units.trim(), spots: data.spots, anchors: data.anchors ?? []};
                updateSpatialSource();
                status(`${numeric.format(data.spots.length)} spot records loaded.`);
            } catch (error) {
                if (control.files[0] === file && !control.closest("[hidden]")) {
                    status("");
                    showFieldError(control, error.message);
                }
            }
        } finally {
            finishLoading?.();
        }
    }

    function table(title, headers, rows, cells = row => row) {
        const fragment = document.createDocumentFragment();
        const scroll = document.createElement("div");
        scroll.className = "research-result-table";
        scroll.setAttribute("role", "region");
        scroll.setAttribute("aria-label", title);
        scroll.tabIndex = 0;
        const grid = document.createElement("table");
        const header = grid.createTHead().insertRow();
        header.append(...headers.map(name => {
            const label = text("th", name);
            label.scope = "col";
            return label;
        }));
        const body = grid.createTBody();
        scroll.append(grid);
        fragment.append(text("h3", title), scroll);
        const controls = text("div", "", "research-result-controls");
        const previous = text("button", "Previous", "secondary");
        const next = text("button", "Next", "secondary");
        const range = text("p", "");
        previous.type = next.type = "button";
        range.setAttribute("role", "status");
        controls.append(previous, next, range);
        if (rows.length > 40) fragment.append(controls);
        let start = 0;
        function render() {
            body.replaceChildren(...rows.slice(start, start + 40).map(cells).map(values => {
                const row = document.createElement("tr");
                row.append(...values.map(value => {
                    const cell = document.createElement("td");
                    cell.append(value);
                    return cell;
                }));
                return row;
            }));
            previous.disabled = start === 0;
            next.disabled = start + 40 >= rows.length;
            range.textContent = `${start + 1}–${Math.min(start + 40, rows.length)} of ${rows.length}`;
        }
        previous.addEventListener("click", () => { start -= 40; render(); });
        next.addEventListener("click", () => { start += 40; render(); });
        render();
        return fragment;
    }

    function spatialResults(result, source) {
        const [reference, comparison] = result.groups;
        const difference = `${comparison} − ${reference}`;
        const output = el("output");
        const distance = result.mode === "neighborhood" ? ` Radius ${numeric.format(result.radius)} ${result.units}.` : "";
        output.append(text("p", `${source.label}.${distance} Donor effects average paired slides equally. Each paired slide requires at least ${result.minSpots} measured spots per group.`, "research-result-note"));
        output.append(text("p", `${reference}: ${numeric.format(result.classified[0])} classified spots. ${comparison}: ${numeric.format(result.classified[1])}. Outside selection: ${numeric.format(result.excluded.outside)}. Slides without an anchor: ${numeric.format(result.excluded.noAnchor)} spots.`, "research-result-note"));
        output.append(table("Across donors", ["Gene set", "Donors with paired slides", `Mean ${difference}`, `Median ${difference}`],
            result.summary.map(row => [row.module, row.donorCount, format(row.meanDifference), format(row.medianDifference)])));
        const rows = result.donors.flatMap(donor => result.modules.map(({name}) => {
            const value = donor.modules[name];
            return [donor.donor, name, format(value.groups[0].mean), value.groups[0].n,
                format(value.groups[1].mean), value.groups[1].n, format(value.difference), value.pairedSlides, value.unpairedSlides];
        }));
        output.append(table("Donor-level comparisons", ["Donor", "Gene set", `${reference} mean`, `${reference} spots`,
            `${comparison} mean`, `${comparison} spots`, difference, "Paired slides", "Slides below requirements"], rows));
        output.append(table("Slide eligibility", ["Slide", "Gene set", reference + " spots", comparison + " spots", difference, "Status"],
            result.slides.flatMap(slide => slide.modules.map(row => [slide.slide, row.name, row.measurements[0].n,
                row.measurements[1].n, format(row.difference), row.included ? "Included" : "Below minimum measured spots"]))));
        output.append(text("p", "Spots within a section share a donor. These descriptive differences do not establish a population effect. Export JSON for full selections and parameters.", "research-result-note"));
        if (source.references?.length) {
            output.append(text("p", "Scale: " + source.measurement + ". Unmeasured genes are excluded from scoring. A spot requires every member of the gene set.", "research-result-note"));
            output.append(table("Slide sources and feature coverage", ["Study", "Slide", "GEO sample", "Specimen", "Gene", "Feature ID", "Detected / retained spots"],
                source.references.flatMap(ref => ref.features.map(feature => [ref.study, ref.slide, ref.source, ref.specimen,
                    feature.gene, feature.id ?? "Unresolved", feature.measured ? feature.detectedSpots + " / " + ref.retainedSpots : "Not measured"]))));
        }
    }

    function pairedResults(result) {
        const output = el("output");
        const rows = result.results.flatMap(item => item.cohorts.map(cohort => {
            const counts = (target, reference, pairs) => pairs === null ? `${target} / ${reference}` : `${pairs} pairs`;
            const overall = result.mode === "shared-program" && item.atacClassification !== "unavailable"
                ? `${classifications[item.classification]} (RNA) · ${classifications[item.atacClassification]} (ATAC)`
                : classifications[item.classification];
            if (result.mode === "shared-program" && !result.atacUnit) {
                return [item.gene, cohort.study, overall, format(cohort.rna),
                    counts(cohort.nTarget, cohort.nReference, cohort.nPairs)];
            }
            return [item.gene, item.peak ?? "—", cohort.study, overall,
                format(cohort.rna), counts(cohort.nTarget, cohort.nReference, cohort.nPairs),
                format(cohort.atac), counts(cohort.atacNTarget, cohort.atacNReference, cohort.atacNPairs)];
        }));
        output.append(text("p", `${result.cellState} · ${result.species} · ${result.assembly} · RNA in ${result.rnaUnit}${result.atacUnit ? ` · ATAC in ${result.atacUnit}` : ""}. Independent designs subtract the reference donor median from the target donor median. Paired designs report the median within-donor difference.`, "research-result-note"));
        if (result.missingGenes.length) output.append(text("p", "Absent from selected rows: " + result.missingGenes.join(", "), "research-result-note"));
        output.append(text("p", "At least " + result.minDonors + " independent donors per group or complete donor pairs are required. Effects and thresholds use the original units. No significance tests are performed.", "research-result-note"));
        output.append(table("Cohort definitions", ["Study", "Target condition", "Reference condition", "Donor design", "Target donors", "Reference donors", "Shared donors"],
            result.cohorts.map(cohort => [cohort.study, cohort.target, cohort.reference, cohort.design,
                cohort.targetDonors, cohort.referenceDonors, cohort.sharedDonors])));
        if (result.mode === "rna-atac") renderEffectsPlot(result, output);
        if (result.programs?.length) {
            output.append(table("Named program summary", ["Program", "Genes requested", "Shared increase", "Shared decrease", "Opposite directions",
                "Subset only", "Below cutoffs", "Insufficient measurements", "Absent from selected data"], result.programs.map(program => {
                const counts = program.classificationCounts;
                return [program.name, program.geneCount, counts.shared_up, counts.shared_down, counts.opposite_directions,
                    counts.subset_only, counts.neither, counts.insufficient, program.missingCount];
            })));
            output.append(table("Program directions within each cohort", ["Program", "Study", "Increase", "Decrease", "Below cutoff", "Unavailable"],
                result.programs.flatMap(program => program.cohorts.map(cohort => [program.name, cohort.study, cohort.up, cohort.down, cohort.small, cohort.missing]))));
        }
        if (result.mode === "shared-program" && !result.atacUnit) {
            output.append(table("RNA contrasts", ["Gene", "Study", "Pattern across selected studies", "RNA effect", "Donors (target / reference)"], rows));
            return;
        }
        output.append(table("Gene and peak contrasts", ["Gene", "Peak", "Study", "Pattern across selected studies", "RNA effect", "RNA donors (target / reference)",
            "ATAC effect", "ATAC donors (target / reference)"], rows));
    }

    function renderEffectsPlot(result, output) {
        const chooser = document.createElement("select");
        for (const [index, cohort] of result.cohorts.entries()) chooser.add(new Option(cohort.study, index));
        const figure = document.createElement("figure");
        figure.className = "research-effect-plot";
        const canvas = document.createElement("canvas");
        canvas.width = 680;
        canvas.height = 390;
        canvas.setAttribute("role", "img");
        const caption = text("figcaption", "");
        figure.append(canvas, caption);
        const context = canvas.getContext("2d");
        const plot = {left: 78, top: 25, right: 650, bottom: 321};
        function draw() {
            const rows = result.results.map(item => item.cohorts[Number(chooser.value)])
                .filter(row => row.rna !== null && row.atac !== null);
            canvas.hidden = rows.length === 0;
            caption.textContent = rows.length
                ? `${numeric.format(rows.length)} gene–peak effects. Orange highlights ATAC at or above cutoff with RNA below cutoff. Dashed lines show the chosen cutoffs.`
                : "This cohort has no gene–peak effects supported in both assays at the chosen minimum donor count.";
            if (!rows.length || !context) return;
            canvas.setAttribute("aria-label", `RNA versus ATAC effects for ${chooser.selectedOptions[0].text}. ${caption.textContent}`);
            const rangeX = rows.reduce((bound, row) => Math.max(bound, Math.abs(row.rna)), result.rnaThreshold || 0.01);
            const rangeY = rows.reduce((bound, row) => Math.max(bound, Math.abs(row.atac)), result.atacThreshold || 0.01);
            const x = value => plot.left + (value / (rangeX * 1.12) + 1) * (plot.right - plot.left) / 2;
            const y = value => plot.bottom - (value / (rangeY * 1.12) + 1) * (plot.bottom - plot.top) / 2;
            function line(x1, y1, x2, y2, color, dash = []) {
                context.strokeStyle = color;
                context.setLineDash(dash);
                context.beginPath();
                context.moveTo(x1, y1);
                context.lineTo(x2, y2);
                context.stroke();
            }
            context.fillStyle = "#fff";
            context.fillRect(0, 0, canvas.width, canvas.height);
            line(plot.left, y(0), plot.right, y(0), "#8b9bac");
            line(x(0), plot.top, x(0), plot.bottom, "#8b9bac");
            for (const side of [-1, 1]) {
                if (result.rnaThreshold) line(x(side * result.rnaThreshold), plot.top, x(side * result.rnaThreshold), plot.bottom, "#bbc7d2", [4, 4]);
                if (result.atacThreshold) line(plot.left, y(side * result.atacThreshold), plot.right, y(side * result.atacThreshold), "#bbc7d2", [4, 4]);
            }
            for (const row of rows) {
                context.fillStyle = row.classification === "atac_only" ? "#ae581c" : "#337ab7";
                context.beginPath();
                context.arc(x(row.rna), y(row.atac), 3.7, 0, 2 * Math.PI);
                context.fill();
            }
            context.fillStyle = "#333";
            context.font = `300 15px ${getComputedStyle(canvas).fontFamily}`;
            context.textAlign = "center";
            for (const tick of [-1, 0, 1]) {
                context.fillText(format(tick * rangeX), x(tick * rangeX), 345);
                context.fillText(format(tick * rangeY), 51, y(tick * rangeY) + 5);
            }
            context.fillText("RNA effect", (plot.left + plot.right) / 2, 375);
            context.save();
            context.translate(16, (plot.top + plot.bottom) / 2);
            context.rotate(-Math.PI / 2);
            context.fillText("ATAC effect", 0, 0);
            context.restore();
        }
        chooser.addEventListener("change", draw);
        output.append(text("h3", "RNA and ATAC effects"), field("Plot cohort", chooser), figure);
        draw();
        document.fonts?.load('300 15px "Inter Variable"').then(faces => {
            if (faces.length && canvas.isConnected) draw();
        }, () => {});
    }

    async function runSpatial(signal) {
        const modules = geneSets(el("modules"), 20);
        const settings = {mode, modules, minSpots: el("min-spots").valueAsNumber};
        if (useLive() && Object.values(modules).flat().some(gene => !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(gene))) {
            throw new Error("Use gene symbols or stable feature IDs for the live Visium slides.");
        }
        const live = useLive();
        const data = live ? await livePicker.prepare(mode, modules, signal) : spatialData;
        if (signal.aborted) return null;
        if (!data) throw new Error("Open an annotated spatial JSON file.");
        const request = {...settings, spots: data.spots};
        if (mode === "compartment") {
            const regions = [el("reference-region").value.trim(), el("comparison-region").value.trim()];
            request.regions = regions;
            if (live) {
                request.spots = data.spots.map(spot => ({...spot,
                    region: spot.region === data.regions[0] ? regions[0] : spot.region === data.regions[1] ? regions[1] : null}));
            }
        } else {
            request.anchors = data.anchors;
            request.units = data.units;
            request.radius = el("radius").valueAsNumber;
            const targets = list(el("target-regions").value);
            if (!live && targets.length) request.targetRegions = targets;
        }
        const result = globalThis.crossOmicsSpatial.analyze(request);
        const source = live ? {label: "MultiSAID · annotated Visium selections", references: data.references,
            selections: data.selections, measurement: "log1p(UMI per 10,000 panel UMIs)"} : {label: data.name, sha256: data.sha256};
        const {spots, ...parameters} = request;
        return {result, source, parameters};
    }

    function runCohorts() {
        if (!cohortData) throw new Error("Open a donor-level measurement TSV.");
        if (mode === "rna-atac" && !el("confirm-matching").checked) throw new Error("Confirm the specimen and cell-state alignment of the submitted RNA–ATAC rows.");
        if (mode === "rna-atac" && ["specimen", "peak", "atac", "atac_unit"].some(key => !cohortData.columns.includes(key))) {
            throw new Error("The paired workflow requires the specimen, peak, atac and atac_unit columns.");
        }
        const cohorts = contrastControls.filter(control => control.use.checked).map(control => ({
            study: control.study, target: control.target.value, reference: control.reference.value, design: control.design.value,
        }));
        for (const cohort of cohorts) {
            if (!cohort.target || !cohort.reference) throw new Error(`Choose both conditions for ${cohort.study}.`);
        }
        const programInput = el("programs").value.trim();
        const programs = mode === "shared-program" && programInput ? geneSets(el("programs"), 500) : {};
        const genes = [...new Set([...list(el("genes").value), ...Object.values(programs).flat()])];
        const parameters = {mode, cohorts, cellState: el("cell-state").value, tissue: el("tissue").value,
            minDonors: el("min-donors").valueAsNumber, rnaThreshold: el("rna-threshold").valueAsNumber,
            atacThreshold: el("atac-threshold").valueAsNumber, genes, programs};
        if (mode === "rna-atac") parameters.specimenAndCellStateAlignmentConfirmed = true;
        const result = globalThis.crossOmicsPaired.analyze(cohortData.rows, parameters);
        if (Object.keys(programs).length) result.programs = globalThis.crossOmicsPaired.summarizePrograms(result, programs);
        return {result, source: {label: cohortData.name, sha256: cohortData.sha256}, parameters};
    }

    async function run(event) {
        const finishLoading = window.MultiSAIDLoading?.start("Preparing comparison…");
        try {
            event.preventDefault();
            clearResult();
            const controller = new AbortController();
            active = controller;
            const {signal} = controller;
            const spatial = isSpatial();
            el("run").disabled = true;
            status("Preparing comparison…");
            try {
                const data = spatial ? await runSpatial(signal) : runCohorts();
                if (signal.aborted || !data) return;
                const {result, source, parameters} = data;
                el("output").replaceChildren();
                if (spatial) spatialResults(result, source);
                else pairedResults(result);
                exportData = {schema_version: 1, analysis_version: "20261215-research1", exported_at: new Date().toISOString(), source, parameters, result};
                el("tsv").hidden = false;
                el("results").hidden = false;
                el("export").hidden = false;
                el("result-title").focus();
                status("Comparison ready.");
            } catch (error) {
                if (!signal.aborted) {
                    if (error.control) {
                        status("");
                        showFieldError(error.control, error.message);
                    } else status(error.message, true);
                }
            } finally {
                if (!signal.aborted) el("run").disabled = false;
            }
        } finally {
            finishLoading?.();
        }
    }

    function download(name, content, type) {
        const href = URL.createObjectURL(new Blob([content], {type}));
        const link = document.createElement("a");
        link.href = href;
        link.download = name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(href), 2000);
    }

    function saveTable(filename, rows) {
        if (!rows.length) return;
        const keys = Object.keys(rows[0]);
        function cell(value) {
            if (value == null) return "";
            if (typeof value !== "string") return String(value);
            // Labels can come from a local file. Keep spreadsheet formulas inert.
            const safe = /^\s*[=+@-]/.test(value) ? "'" + value : value;
            return /["\t\r\n]/.test(safe) ? '"' + safe.replaceAll('"', '""') + '"' : safe;
        }
        const lines = [keys.join("\t"), ...rows.map(row => keys.map(key => cell(row[key])).join("\t"))];
        download(filename, lines.join("\r\n") + "\r\n", "text/tab-separated-values;charset=utf-8");
    }

    function exportRows({result, source, parameters}) {
        const info = {source: source.label, source_sha256: source.sha256, mode: result.mode};
        if (result.slides) {
            const [reference, comparison] = result.groups;
            return result.slides.flatMap(slide => slide.modules.map(item => {
                const [a, b] = item.measurements;
                const ref = source.references?.find(row => row.slide === slide.slide);
                return {...info, donor: slide.donor, slide: slide.slide, geo_sample: ref?.source, scale: source.measurement,
                    gene_set: item.name, genes: parameters.modules[item.name].join(","), reference, comparison,
                    radius: result.radius, units: result.units, min_spots: result.minSpots,
                    reference_spots: a.n, comparison_spots: b.n, reference_mean: a.mean, comparison_mean: b.mean,
                    included: item.included, comparison_minus_reference: item.difference};
            }));
        }
        return result.results.flatMap(item => item.cohorts.map(row => ({
            ...info, gene: item.gene, peak: item.peak, species: result.species, assembly: result.assembly,
            tissue: result.tissue, cell_state: result.cellState, min_donors: result.minDonors,
            rna_unit: result.rnaUnit, atac_unit: result.atacUnit, rna_cutoff: result.rnaThreshold,
            atac_cutoff: result.atacThreshold, overall_pattern: item.classification, ...row,
        })));
    }

    // This immutable public subset is the eight-gene family. The earlier three-gene
    // pilot had its own testing family and must never be merged with these rows.
    const panelPath = "/data/assay-supplement/20261214-v1/atac.json";
    const panelHash = "271e16f35c0047279682c4cc6d02562e0c428936e2ef6f4eb0b1f48b59ba1ac6";
    let panelRequest;

    async function fetchPanel() {
        const response = await fetch(panelPath, {headers: {Accept: "application/json"}});
        if (!response.ok) throw new Error("The paired archive returned HTTP " + response.status + ".");
        const data = await response.arrayBuffer();
        const hash = await digest(data);
        if (hash && hash !== panelHash) throw new Error("The paired archive differs from the verified release.");
        const panel = JSON.parse(new TextDecoder().decode(data));
        if (panel.study !== "GSE312129" || panel.version !== "20261214-v1" || panel.assembly !== "GRCh38" ||
            panel.genes.length !== 8 || panel.rows.length !== 637 || panel.rows.filter(row => row.fdr < .05).length !== 12) {
            throw new Error("The eight-gene analysis could not be verified.");
        }
        return panel;
    }

    function pairedPlot(rows) {
        const figure = text("figure", "", "research-paired-plot");
        const canvas = document.createElement("canvas");
        const detail = text("p", "", "research-pair-detail");
        detail.setAttribute("role", "status");
        canvas.setAttribute("role", "img");
        canvas.setAttribute("aria-label", "Condition-centered rank correlation by distance from TSS. All values appear in the table.");
        const ctx = canvas.getContext("2d");
        const selected = rows.find(row => row.fdr < .05) ?? rows[0];
        let focus = selected;
        let points = [];
        function draw() {
            const width = canvas.clientWidth, height = canvas.clientHeight;
            if (!ctx || !width || !height) return;
            const scale = Math.min(window.devicePixelRatio || 1, 3);
            canvas.width = Math.round(width * scale);
            canvas.height = Math.round(height * scale);
            ctx.scale(scale, scale);
            const x = distance => 50 + (distance + 50000) * (width - 78) / 100000;
            const y = rho => 18 + (1 - rho) * (height - 68) / 2;
            ctx.font = "13px " + getComputedStyle(canvas).fontFamily;
            ctx.fillStyle = "#485a68";
            for (const tick of [-1, -.5, 0, .5, 1]) {
                const xx = x(50000 * tick), yy = y(tick);
                ctx.strokeStyle = tick === 0 ? "#8799a7" : "#e2e7ec";
                ctx.beginPath();
                ctx.moveTo(x(-50000), yy);
                ctx.lineTo(x(50000), yy);
                ctx.moveTo(xx, y(-1));
                ctx.lineTo(xx, y(1));
                ctx.stroke();
                ctx.textAlign = "right";
                ctx.fillText(tick.toString(), 41, yy + 4);
                ctx.textAlign = "center";
                ctx.fillText((tick * 50).toString(), xx, height - 29);
            }
            ctx.fillText("Distance from TSS (kb)", x(0), height - 8);
            ctx.fillText("ρ", 13, y(0) + 4);
            points = rows.map(row => ({row, x: x(row.distance_tss), y: y(row.rho)}));
            for (const {row, x, y} of points.slice().reverse()) {
                const significant = row.fdr < .05;
                ctx.fillStyle = significant ? "#b94c18" : "rgba(50,111,158,.64)";
                ctx.beginPath();
                ctx.arc(x, y, significant ? 4.5 : 3.2, 0, 2 * Math.PI);
                ctx.fill();
            }
            ctx.strokeStyle = "#143e5b";
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(x(focus.distance_tss), y(focus.rho), 7.5, 0, 2 * Math.PI);
            ctx.stroke();
        }
        function inspect(row) {
            focus = row;
            const link = text("a", row.gene);
            link.href = "/cross-omics/?" + new URLSearchParams({gene: row.gene, assembly: "GRCh38"});
            detail.replaceChildren(link, " · " + row.region + " · " + row.chr + ":" + row.start + "–" + row.end +
                " · ρ " + format(row.rho) + " · FDR " + format(row.fdr) +
                " · Leave-one-out ρ " + format(row.loo_min) + " to " + format(row.loo_max));
            draw();
        }
        canvas.addEventListener("click", event => {
            let distance = 18, match;
            for (const point of points) {
                const d = Math.hypot(event.offsetX - point.x, event.offsetY - point.y);
                if (d < distance) { distance = d; match = point.row; }
            }
            if (match) inspect(match);
        });
        figure.append(canvas, text("figcaption", "Orange points pass BH FDR < 0.05. Select a point or a cCRE in the table to inspect it."), detail);
        inspect(selected);
        return {figure, inspect, draw};
    }

    let chartObserver;
    async function showPanel() {
        const output = el("paired-catalog");
        output.replaceChildren(text("p", "Loading paired associations…"));
        let panel;
        try {
            panelRequest ??= fetchPanel();
            panel = await panelRequest;
        } catch (error) {
            panelRequest = null;
            const retry = text("button", "Try again", "secondary");
            retry.addEventListener("click", showPanel);
            output.replaceChildren(text("p", error.message, "research-status"), retry);
            return;
        }
        if (el("pairs").hidden) return;
        const query = new URLSearchParams(location.search);
        const filter = text("div", "", "research-fields research-pair-filter");
        const gene = document.createElement("select");
        setOptions(gene, panel.genes, "All genes");
        const geneIDs = new Map([
            ["ENSG00000108821", "COL1A1"], ["ENSG00000164692", "COL1A2"],
            ["ENSG00000186847", "KRT14"], ["ENSG00000186081", "KRT5"],
            ["ENSG00000186395", "KRT10"], ["ENSG00000163207", "IVL"],
            ["ENSG00000107796", "ACTA2"], ["ENSG00000011465", "DCN"],
        ]);
        const value = (query.get("panelGene") ?? query.get("gene") ?? "").toUpperCase();
        const requested = geneIDs.get(value.replace(/\.\d+$/, "")) ?? value;
        if (panel.genes.includes(requested)) gene.value = requested;
        const evidence = document.createElement("select");
        evidence.append(new Option("All tests", "all"), new Option("BH FDR < 0.05", "passed"));
        if (query.get("pairFdr") === "passed") evidence.value = "passed";
        const search = document.createElement("input");
        search.type = "search";
        search.maxLength = 32;
        search.placeholder = "Search by cCRE ID";
        search.value = (query.get("ccre") ?? "").slice(0, 32);
        const save = text("button", "Download filtered TSV", "secondary");
        const result = text("div", "");
        const notice = text("p", "", "research-note");
        if (requested && !gene.value) notice.textContent = requested.slice(0, 64) + " is outside this eight-gene panel. All panel genes are selected.";
        const metrics = text("p", "", "research-pair-count");
        metrics.setAttribute("role", "status");
        const methods = document.createElement("details");
        const json = text("a", "Full aggregate JSON");
        json.href = panelPath;
        json.download = "GSE312129-paired-20261214-v1.json";
        const atac = text("a", "Open ATAC study analysis");
        atac.href = "/assays/accessibility/?dataset=human%3AGSE312129%3AGSM9338143#atac-expanded-pairs";
        methods.append(text("summary", "Methods and source · " + panel.version),
            text("p", "One whole-skin pseudobulk per donor (10 systemic sclerosis, 4 healthy). RNA and ATAC were matched by barcode in 39,493 nuclei passing RNA QC. RNA used log1p UMIs per million and ATAC used log1p insertions per million common cCRE insertions."),
            text("p", "Candidate cis-regulatory elements (cCREs) within ±50 kb of the GENCODE v50 TSS were tested by midpoint. Distances follow transcription direction. Coordinates use GRCh38 with zero-based starts and exclusive ends."),
            text("p", "ρ is the correlation of ranks centered by condition. Two-sided P values use 9,999 permutations within condition. Benjamini–Hochberg correction covers all 637 tests, regardless of filters. The earlier three-gene pilot used a separate family. The leave-one-donor-out range checks sensitivity to individual donors."),
            json, " · ", atac);
        filter.append(field("Panel gene", gene), field("Evidence", evidence), field("Candidate element", search), save);
        output.replaceChildren(text("p", "14 donors · 39,493 nuclei · 8 genes · 12 of 637 associations at BH FDR < 0.05"), methods, notice, filter, metrics, result);
        function render(event) {
            chartObserver?.disconnect();
            if (event) {
                const url = new URL(location.href);
                url.searchParams.set("panelGene", gene.value);
                url.searchParams.set("pairFdr", evidence.value);
                if (search.value.trim()) url.searchParams.set("ccre", search.value.trim());
                else url.searchParams.delete("ccre");
                history.replaceState(history.state, "", url);
                if (event.target === gene) notice.textContent = "";
            }
            const rows = panel.rows.filter(row => (!gene.value || row.gene === gene.value) &&
                (evidence.value === "all" || row.fdr < .05) && row.region.includes(search.value.trim().toUpperCase()));
            metrics.textContent = rows.length + " of 637 tests in view · " + rows.filter(row => row.fdr < .05).length + " pass FDR < 0.05";
            save.disabled = !rows.length;
            save.onclick = () => saveTable("GSE312129-paired-" + panel.version + ".tsv", rows.map(row => ({
                study: panel.study, version: panel.version, analysis: "condition_centered_rank_correlation",
                assembly: panel.assembly, donors: panel.donors, nuclei: panel.cells, status: panel.status, scientific_status: panel.scientific_status,
                correction: "BH", tests: panel.region_count, permutations: panel.permutations,
                coordinates: "0-based half-open", source_sha256: panelHash, ...row, source: new URL(panelPath, location.origin).href,
            })));
            if (!rows.length) {
                result.replaceChildren(text("p", "No associations match these filters. Try all tests or clear the cCRE search."));
                return;
            }
            const chart = pairedPlot(rows);
            const rowCells = row => {
                const button = text("button", row.region, "research-ccre");
                button.addEventListener("click", () => {
                    chart.inspect(row);
                    chart.figure.scrollIntoView({block: "center"});
                });
                return [row.gene, button, row.chr + ":" + row.start + "–" + row.end, format(row.distance_tss), format(row.rho),
                    format(row.p), format(row.fdr), format(row.loo_min) + " to " + format(row.loo_max)];
            };
            result.replaceChildren(chart.figure, table("Association statistics", ["Gene", "cCRE", "GRCh38 · 0-based, end-exclusive",
                "TSS distance (bp)", "ρ", "P", "BH FDR", "Leave-one-out ρ"], rows, rowCells));
            chartObserver = new ResizeObserver(chart.draw);
            chartObserver.observe(chart.figure.querySelector("canvas"));
            chart.draw();
        }
        filter.addEventListener("input", render);
        render();
    }

    el("pair-source").addEventListener("change", () => setMode(mode));
    el("tsv").addEventListener("click", () => {
        if (exportData) saveTable("cross-omics-" + mode + "-results.tsv", exportRows(exportData));
    });
    tabs.forEach(tab => tab.addEventListener("click", () => {
        const nextMode = tab.dataset.researchMode;
        if (nextMode === mode) return;
        const next = new URL(location.href);
        next.searchParams.set("mode", nextMode);
        history.pushState(null, "", next);
        setMode(nextMode);
    }));
    window.addEventListener("popstate", () => setMode(new URLSearchParams(location.search).get("mode")));
    form.addEventListener("submit", run);
    form.addEventListener("input", event => {
        if (!el("live-spatial").contains(event.target) && event.target.matches('textarea, input:not([type="file"])')) clearResult();
    });
    form.addEventListener("change", event => {
        if (el("live-spatial").contains(event.target)) return;
        clearResult();
        if (event.target === el("spatial-source")) updateSpatialSource();
        if (event.target === el("cohort-file")) openCohortFile();
        if (event.target === el("spatial-file")) openSpatialFile();
        if (event.target === el("cell-state") || event.target === el("tissue")) setCohorts();
    });
    form.querySelectorAll("[data-research-template]").forEach(button => button.addEventListener("click", () => {
        if (button.dataset.researchTemplate === "spatial") {
            download("cross-omics-spatial-template.json", JSON.stringify({units: "", spots: [], anchors: []}, null, 2), "application/json");
        } else {
            download("cross-omics-donor-template.tsv", `${templateColumns.join("\t")}\n`, "text/tab-separated-values");
        }
    }));
    el("export").addEventListener("click", () => {
        if (exportData) download(`cross-omics-${mode}-results.json`, JSON.stringify(exportData, null, 2), "application/json");
    });
    const query = new URLSearchParams(location.search);
    const initialGene = query.get("gene") ?? "";
    if (/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(initialGene)) {
        el("modules").value = `Selected gene: ${initialGene}`;
        el("genes").value = initialGene;
        const returnLink = document.querySelector(".research-return");
        if (returnLink) {
            const context = new URLSearchParams({gene: initialGene});
            for (const key of ["assembly", "chrom", "start", "end", "slide", "library", "methylome", "experiment"]) {
                if (query.has(key)) context.set(key, query.get(key));
            }
            returnLink.href = "/cross-omics/?" + context;
        }
    }
    setMode(query.get("mode"));
})();
