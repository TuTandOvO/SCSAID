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
    const format = value => value === null ? "—" : numeric.format(value);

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
        el("run").disabled = false;
        status("");
    }

    function updateSpatialSource() {
        el("spatial-upload").hidden = useLive();
        el("live-spatial").hidden = !useLive();
        el("target-field").hidden = useLive();
        el("radius-unit").textContent = useLive() ? "spot diameters" : spatialData?.units || "file units";
        if (isSpatial() && useLive()) {
            livePicker ??= globalThis.createCrossOmicsLiveSpatial(el("live-spatial"), {onChange: clearResult});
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

    async function readFile(file) {
        if (!file?.size) throw new Error("Choose a nonempty data file.");
        if (file.size > fileLimit) throw new Error("Choose a file under 10 MiB or select a smaller subset.");
        return file.text();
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
                const data = readTsv(await readFile(file));
                if (control.files[0] !== file) return;
                cohortData = {...data, name: file.name};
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
                const source = await readFile(file);
                if (control.files[0] !== file) return;
                let data;
                try { data = JSON.parse(source); } catch { throw new Error("Choose a valid annotated spatial JSON file."); }
                if (!Array.isArray(data?.spots) || !data.spots.length) throw new Error("The JSON needs a nonempty spots array.");
                if (typeof data.units !== "string" || !data.units.trim() || data.units.length > 160) {
                    throw new Error("Specify the shared coordinate unit in the JSON field units.");
                }
                spatialData = {name: file.name, units: data.units.trim(), spots: data.spots, anchors: data.anchors ?? []};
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

    function table(title, headers, rows) {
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
            body.replaceChildren(...rows.slice(start, start + 40).map(values => {
                const row = document.createElement("tr");
                row.append(...values.map(value => text("td", value)));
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
        if (source.references?.length) output.append(table("Slide sources", ["Study", "Slide", "GEO sample", "Specimen"],
            source.references.map(ref => [ref.study, ref.slide, ref.source, ref.specimen])));
    }

    function pairedResults(result) {
        const output = el("output");
        const rows = result.results.flatMap(item => item.cohorts.map(cohort => {
            const counts = (target, reference, pairs) => pairs === null ? `${target} / ${reference}` : `${pairs} pairs`;
            const overall = result.mode === "shared-program" && item.atacClassification !== "unavailable"
                ? `${classifications[item.classification]} (RNA) · ${classifications[item.atacClassification]} (ATAC)`
                : classifications[item.classification];
            return [item.gene, item.peak ?? "—", cohort.study, overall,
                format(cohort.rna), counts(cohort.nTarget, cohort.nReference, cohort.nPairs),
                format(cohort.atac), counts(cohort.atacNTarget, cohort.atacNReference, cohort.atacNPairs)];
        }));
        output.append(text("p", `${result.cellState} · ${result.species} · ${result.assembly} · RNA in ${result.rnaUnit}${result.atacUnit ? ` · ATAC in ${result.atacUnit}` : ""}. Independent designs subtract the reference donor median from the target donor median. Paired designs report the median within-donor difference.`, "research-result-note"));
        output.append(table("Cohort definitions", ["Study", "Target condition", "Reference condition", "Donor design"],
            result.cohorts.map(cohort => [cohort.study, cohort.target, cohort.reference, cohort.design])));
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
            selections: data.selections, measurement: "log1p(UMI per 10,000 panel UMIs)"} : {label: data.name};
        const {spots, ...parameters} = request;
        return {result, source, parameters};
    }

    function runCohorts() {
        if (!cohortData) throw new Error("Open a donor-level measurement TSV.");
        if (mode === "rna-atac" && !el("confirm-matching").checked) throw new Error("Confirm the specimen and cell-state alignment of the submitted RNA–ATAC rows.");
        if (mode === "rna-atac" && ["peak", "atac", "atac_unit"].some(key => !cohortData.columns.includes(key))) {
            throw new Error("The paired workflow requires the peak, atac and atac_unit columns.");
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
        return {result, source: {label: cohortData.name}, parameters};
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
                exportData = {schema_version: 1, source, parameters, result};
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
