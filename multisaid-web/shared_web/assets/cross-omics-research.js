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
        el("run").removeAttribute("aria-disabled");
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
        panelRequest?.abort();
        panelRequest = null;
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

    function table(title, headers, rows, cells = row => row, selection) {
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
        let start = selection ? Math.floor(selection.index / 40) * 40 : 0;
        function mark() {
            if (!selection) return;
            for (const [i, row] of Array.from(body.rows).entries()) {
                const current = start + i === selection.index;
                row.classList.toggle("research-selected", current);
                row.querySelector("button").setAttribute("aria-current", String(current));
            }
        }
        if (selection) selection.reveal = index => {
            selection.index = index;
            const page = Math.floor(index / 40) * 40;
            if (start !== page) { start = page; render(); }
            else mark();
            const item = body.rows[index - start];
            const rect = item.getBoundingClientRect(), view = scroll.getBoundingClientRect();
            if (rect.bottom > view.bottom || rect.top < view.top + grid.tHead.offsetHeight) {
                scroll.scrollTop += rect.top - view.top - (view.height - rect.height) / 2;
            }
        };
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
            scroll.scrollTop = 0;
            mark();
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

    function donorSensitivity(result, output) {
        const rows = [];
        const shared = result.mode === "shared-program";
        const seen = new Set();
        for (const item of result.results) {
            for (const cohort of item.cohorts) {
                if (!shared || !seen.has(item.gene)) rows.push([item.gene, shared ? null : item.peak, cohort, "rna"]);
                if (item.peak && result.atacUnit) rows.push([item.gene, item.peak, cohort, "atac"]);
            }
            seen.add(item.gene);
        }
        const headings = ["Gene", "Study", "Assay", "Full effect", "Omissions used", "Effect range", "Largest shift", "Direction changes"];
        if (result.atacUnit) headings.splice(1, 0, "Peak");
        let supported = 0, changed = 0, partial = 0;
        for (const [, , cohort, assay] of rows) {
            const check = cohort[assay + "Omission"];
            if (!check.valid) continue;
            supported++;
            if (check.valid < check.total) partial++;
            if (check.changed) changed++;
        }
        const summary = supported
            ? `Removing one donor changed the direction category for ${changed} of ${supported} tested effects.`
            : "No donor can be omitted while meeting the minimum donor count.";
        const coverage = partial || supported < rows.length
            ? ` Partial coverage for ${partial} of ${rows.length} effects. Untested effects total ${rows.length - supported}.` : "";
        const section = table("Leave-one-donor-out sensitivity", headings, rows, ([gene, peak, cohort, assay]) => {
            const check = cohort[assay + "Omission"];
            const cells = [gene, cohort.study, assay.toUpperCase(), format(cohort[assay]),
                check.total ? `${check.valid} / ${check.total}` : "—",
                check.valid ? `${format(check.min)} to ${format(check.max)}` : "—",
                format(check.maxShift), check.valid ? `${check.changed} / ${check.valid}` : "—"];
            if (result.atacUnit) cells.splice(1, 0, peak ?? "—");
            return cells;
        });
        section.querySelector("h3").after(text("p", summary + coverage, "research-result-note"));
        output.append(section);
        output.append(text("p", "Each omission removes one donor, including both observations for a pair. Only estimates meeting your minimum count toward the range. A dash indicates missing evidence. Direction changes include shifts across the cutoff as well as reversals. Scroll sideways in the table to see all columns.", "research-result-note"));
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
        } else {
            output.append(table("Gene and peak contrasts", ["Gene", "Peak", "Study", "Pattern across selected studies", "RNA effect", "RNA donors (target / reference)",
                "ATAC effect", "ATAC donors (target / reference)"], rows));
        }
        donorSensitivity(result, output);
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
                ? `${numeric.format(rows.length)} gene–peak effect${rows.length === 1 ? "" : "s"}. Orange highlights ATAC at or above cutoff with RNA below cutoff. Dashed lines show the chosen cutoffs.`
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
        event.preventDefault();
        if (el("run").getAttribute("aria-disabled") === "true") return;
        clearResult();
        active = new AbortController();
        const {signal} = active;
        const finishLoading = window.MultiSAIDLoading?.start("Preparing comparison…", {signal});
        try {
            const spatial = isSpatial();
            el("run").setAttribute("aria-disabled", "true");
            status("Preparing comparison…");
            // Allow the non-blocking loader to paint before local calculations.
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            if (signal.aborted) return;
            const data = spatial ? await runSpatial(signal) : runCohorts();
            if (signal.aborted || !data) return;
            const {result, source, parameters} = data;
            el("output").replaceChildren();
            if (spatial) spatialResults(result, source);
            else pairedResults(result);
            exportData = {schema_version: 1, analysis_version: spatial ? "20261215-research1" : "20261215-omissions", exported_at: new Date().toISOString(), source, parameters, result};
            el("tsv").hidden = false;
            el("results").hidden = false;
            el("export").hidden = false;
            status("Comparison ready.");
        } catch (error) {
            if (!signal.aborted) {
                if (error.control) {
                    status("");
                    showFieldError(error.control, error.message);
                } else status(error.message, true);
            }
        } finally {
            if (!signal.aborted) el("run").removeAttribute("aria-disabled");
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

    function exampleCohorts() {
        const rows = [];
        for (const study of ["Synthetic independent", "Synthetic paired"]) {
            for (const condition of ["Target", "Reference"]) {
                for (let i = 0; i < 4; i++) {
                    const donor = (study === "Synthetic paired" ? "P" : condition) + (i + 1);
                    const target = condition === "Target";
                    rows.push({study, donor, condition, cell_state: "Example cells", species: "human",
                        assembly: "GRCh38", gene: "EXAMPLE", rna: target ? [1, 2, 5, 6][i] : 3,
                        rna_unit: "logCPM", tissue: "Skin", specimen: donor + "-" + condition,
                        peak: "Example peak", atac: target ? 5 : 4, atac_unit: "logCPM"});
                }
            }
        }
        saveTable("synthetic-donor-example.tsv", rows);
    }

    function omissionColumns(prefix, check) {
        return Object.fromEntries(Object.entries(check).map(([name, value]) => [prefix + "_omission_" + name, value]));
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
        return result.results.flatMap(item => item.cohorts.map(({rnaOmission, atacOmission, ...row}) => ({
            ...info, gene: item.gene, peak: item.peak, species: result.species, assembly: result.assembly,
            tissue: result.tissue, cell_state: result.cellState, min_donors: result.minDonors,
            rna_unit: result.rnaUnit, atac_unit: result.atacUnit, rna_cutoff: result.rnaThreshold,
            atac_cutoff: result.atacThreshold, overall_pattern: item.classification, ...row,
            ...omissionColumns("rna", rnaOmission), ...omissionColumns("atac", atacOmission),
        })));
    }

    // This immutable public subset is the eight-gene family. The earlier three-gene
    // pilot had its own testing family and must never be merged with these rows.
    const panelPath = "/data/assay-supplement/20261214-v1/atac.json";
    const panelHash = "271e16f35c0047279682c4cc6d02562e0c428936e2ef6f4eb0b1f48b59ba1ac6";
    // Leave-one-out extrema are aggregate estimates. Near-zero rank residuals
    // can be a few floating point units away from zero after centering.
    const zeroTolerance = 1e-12;
    const cleanRho = v => Math.abs(v) <= zeroTolerance ? 0 : v;
    const signLabels = {positive: "Always positive", negative: "Always negative",
        crosses: "Crosses zero", touches: "Reaches zero"};
    function sensitivity(row) {
        const lo = cleanRho(row.loo_min), hi = cleanRho(row.loo_max);
        const sign = lo > 0 ? "positive" : hi < 0 ? "negative" : lo < 0 && hi > 0 ? "crosses" : "touches";
        return {...row, loo_sign: sign, loo_span: row.loo_max - row.loo_min,
            max_abs_shift: Math.max(Math.abs(row.loo_max - row.rho), Math.abs(row.loo_min - row.rho))};
    }
    function rangeBar(row) {
        const bar = text("span", "", "research-range");
        bar.setAttribute("aria-hidden", "true");
        const limits = text("span", "", "research-limits");
        limits.style.left = (cleanRho(row.loo_min) + 1) * 50 + "%";
        limits.style.width = row.loo_span * 50 + "%";
        const estimate = text("span", "", "research-estimate");
        estimate.style.left = (row.rho + 1) * 50 + "%";
        bar.append(limits, estimate);
        return bar;
    }

    let cachedPanel, panelRequest;
    async function fetchPanel(signal) {
        const response = await fetch(panelPath, {signal, headers: {Accept: "application/json"}});
        if (!response.ok) throw new Error("The paired archive returned HTTP " + response.status + ".");
        const data = await response.arrayBuffer();
        const hash = await digest(data);
        if (!hash || hash !== panelHash) throw new Error("The paired archive could not be verified against the release checksum.");
        const panel = JSON.parse(new TextDecoder().decode(data));
        if (panel.study !== "GSE312129" || panel.version !== "20261214-v1" || panel.assembly !== "GRCh38" ||
            panel.donors !== 14 || panel.cells !== 39493 || panel.region_count !== 637 ||
            panel.scientific_status !== "HOLD" || panel.scope !== "Aggregate only" ||
            panel.genes.length !== 8 || panel.rows.length !== 637 || panel.rows.filter(row => row.fdr < .05).length !== 12 ||
            new Set(panel.rows.map(row => row.region)).size !== panel.rows.length ||
            panel.rows.some(row => ![row.rho, row.loo_min, row.loo_max].every(x => Number.isFinite(x) && Math.abs(x) <= 1) ||
                row.loo_min > row.loo_max || !panel.genes.includes(row.gene))) {
            throw new Error("The eight-gene analysis could not be verified.");
        }
        panel.rows = panel.rows.map(sensitivity);
        return panel;
    }

    function pairedPlot(rows, selected, updateSelection) {
        const figure = text("figure", "", "research-paired-plot");
        const canvas = document.createElement("canvas");
        const detail = text("p", "", "research-pair-detail");
        detail.setAttribute("role", "status");
        canvas.setAttribute("role", "img");
        canvas.setAttribute("aria-label", "Condition-centered rank correlation by distance from TSS. All values appear in the table.");
        const ctx = canvas.getContext("2d");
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
            ctx.font = "300 13px " + getComputedStyle(canvas).fontFamily;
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
        const nav = text("div", "", "research-result-controls");
        const previous = text("button", "Previous pair", "secondary");
        const next = text("button", "Next pair", "secondary");
        const position = text("span", "");
        previous.type = next.type = "button";
        nav.append(previous, next, position);
        const interval = text("a", "View cCRE in genome browser");
        const symbol = text("a", "");
        const line = text("span", "");
        const report = text("span", "");
        const scale = text("span", "", "research-scale");
        scale.setAttribute("aria-hidden", "true");
        scale.append(...["−1", "0", "+1"].map(label => text("span", label)));
        const track = text("span", "");
        detail.append(symbol, line, track, scale, report, interval);
        function inspect(row, update = true) {
            focus = row;
            const i = rows.indexOf(row);
            position.textContent = (i + 1) + " of " + rows.length;
            previous.setAttribute("aria-disabled", String(i === 0));
            next.setAttribute("aria-disabled", String(i + 1 === rows.length));
            symbol.textContent = row.gene;
            symbol.href = "/cross-omics/?" + new URLSearchParams({gene: row.gene, assembly: "GRCh38"});
            interval.href = "/cross-omics/?" + new URLSearchParams({genes: row.gene, assembly: "GRCh38",
                chrom: row.chr, start: row.start, end: row.end}) + "#integration";
            line.textContent = row.region + " · " + row.chr + ":" + row.start + "–" + row.end +
                " · ρ " + format(row.rho) + " · FDR " + format(row.fdr);
            track.replaceChildren(rangeBar(row));
            report.textContent = signLabels[row.loo_sign] + " · Leave-one-out ρ " + format(cleanRho(row.loo_min)) +
                " to " + format(cleanRho(row.loo_max)) + " · Largest absolute shift " + format(row.max_abs_shift);
            updateSelection(row, update);
            draw();
        }
        function step(delta) {
            const target = rows[rows.indexOf(focus) + delta];
            if (target) inspect(target);
        }
        previous.onclick = () => step(-1);
        next.onclick = () => step(1);
        nav.addEventListener("keydown", event => {
            if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
            if (!["Home", "End", "ArrowLeft", "ArrowRight"].includes(event.key)) return;
            event.preventDefault();
            if (event.key === "Home") inspect(rows[0]);
            else if (event.key === "End") inspect(rows.at(-1));
            else step(event.key === "ArrowLeft" ? -1 : 1);
        });
        canvas.addEventListener("click", event => {
            let distance = 18, match;
            for (const point of points) {
                const d = Math.hypot(event.offsetX - point.x, event.offsetY - point.y);
                if (d < distance) { distance = d; match = point.row; }
            }
            if (match) inspect(match);
        });
        figure.append(canvas, text("figcaption", "Orange points pass BH FDR < 0.05. Select a point or a cCRE. Use the arrow keys on either pair button to step through the results."), nav, detail,
            text("figcaption", "The dot shows the full estimate. The bar spans leave-one-donor-out estimates on a scale from −1 to +1."));
        inspect(selected, false);
        return {figure, inspect, draw};
    }

    let chartObserver;
    async function showPanel() {
        const output = el("paired-catalog");
        let panel = cachedPanel;
        if (!panel) {
            const request = panelRequest = new AbortController();
            const {signal} = request;
            const finish = window.MultiSAIDLoading?.start("Loading paired associations…", {signal});
            const message = text("p", "Loading paired associations…", "research-status");
            message.setAttribute("role", "status");
            const retry = output.querySelector(".research-retry") ?? text("button", "Try again", "secondary research-retry");
            if (!retry.isConnected) output.replaceChildren(message);
            else {
                output.firstChild.replaceWith(message);
                retry.setAttribute("aria-disabled", "true");
            }
            try {
                panel = await fetchPanel(signal);
                if (signal.aborted) return;
                cachedPanel = panel;
            } catch (error) {
                if (signal.aborted) return;
                message.textContent = error.message;
                retry.removeAttribute("aria-disabled");
                retry.onclick = () => { if (!panelRequest) showPanel(); };
                if (!retry.isConnected) output.append(retry);
                return;
            } finally {
                if (panelRequest === request) panelRequest = null;
                finish?.();
            }
        }
        if (el("pairs").hidden) return;
        const restoreRetry = output.querySelector(".research-retry") === document.activeElement;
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
        const save = text("button", "Download filtered TSV", "primary");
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
        const sign = document.createElement("select");
        sign.append(new Option("All ranges", "all"));
        for (const [key, caption] of Object.entries(signLabels)) sign.append(new Option(caption, key));
        if (Object.hasOwn(signLabels, query.get("pairSign"))) sign.value = query.get("pairSign");
        const order = document.createElement("select");
        const rankings = {
            fdr: ["Lowest FDR", (a, b) => a.fdr - b.fdr],
            shift: ["Largest shift in ρ", (a, b) => b.max_abs_shift - a.max_abs_shift],
            span: ["Widest range", (a, b) => b.loo_span - a.loo_span],
            distance: ["Nearest to TSS", (a, b) => Math.abs(a.distance_tss) - Math.abs(b.distance_tss)],
        };
        for (const [key, [caption]] of Object.entries(rankings)) order.append(new Option(caption, key));
        if (Object.hasOwn(rankings, query.get("pairOrder"))) order.value = query.get("pairOrder");
        const clear = text("button", "Reset filters", "secondary");
        clear.type = save.type = "button";
        methods.append(text("p", "Each range shows the smallest and largest ρ after omitting one donor at a time. " +
            "The largest shift is the greater absolute distance from the full estimate to either end. " +
            "Values within 10⁻¹² of zero count as zero for sign classification. The TSV retains the original estimates. " +
            "The range measures sensitivity. It cannot establish replication or provide a confidence interval."));
        const actions = text("div", "", "research-pair-actions");
        actions.append(clear, save);
        filter.append(field("Panel gene", gene), field("Evidence", evidence), field("Candidate element", search),
            field("Leave-one-out sign", sign), field("Order by", order), actions);
        output.replaceChildren(text("p", "14 donors · 39,493 nuclei · 8 genes · 12 of 637 associations at BH FDR < 0.05"),
            methods, notice, filter, metrics, result);
        let selected = query.get("pairSelected");
        function remember() {
            const url = new URL(location.href);
            const update = {panelGene: gene.value, pairFdr: evidence.value, ccre: search.value.trim(),
                pairSign: sign.value, pairOrder: order.value, pairSelected: selected};
            for (const [key, value] of Object.entries(update)) {
                if (value || key === "panelGene") url.searchParams.set(key, value);
                else url.searchParams.delete(key);
            }
            history.replaceState(history.state, "", url);
        }
        function render(event) {
            chartObserver?.disconnect();
            if (event) {
                selected = null;
                if (event.target === gene || event.target === clear) notice.textContent = "";
            }
            const rows = panel.rows.filter(row => (!gene.value || row.gene === gene.value) &&
                (evidence.value === "all" || row.fdr < .05) && (sign.value === "all" || sign.value === row.loo_sign) &&
                row.region.includes(search.value.trim().toUpperCase())).sort(rankings[order.value][1]);
            const counts = key => rows.filter(row => row.loo_sign === key).length;
            metrics.textContent = rows.length + " of 637 tests in view · " + rows.filter(row => row.fdr < .05).length +
                " pass FDR < 0.05 · " + counts("crosses") + " cross zero · " + counts("touches") + " reach zero";
            save.disabled = !rows.length;
            save.onclick = () => saveTable("GSE312129-paired-" + panel.version + ".tsv", rows.map(row => ({
                study: panel.study, version: panel.version, analysis: "condition_centered_rank_correlation",
                assembly: panel.assembly, donors: panel.donors, nuclei: panel.cells, status: panel.status, scientific_status: panel.scientific_status,
                correction: "BH", tests: panel.region_count, permutations: panel.permutations,
                coordinates: "0-based half-open", source_sha256: panelHash, ...row, zero_tolerance: zeroTolerance,
                source: new URL(panelPath, location.origin).href,
            })));
            if (!rows.length) {
                result.replaceChildren(text("p", "No associations match these filters. Reset filters to see all tested pairs."));
                if (event) remember();
                return;
            }
            const first = rows.find(row => row.region === selected) ?? rows[0];
            const selection = {index: rows.indexOf(first)};
            const chart = pairedPlot(rows, first, (row, update) => {
                selected = row.region;
                if (update) {
                    remember();
                    selection.reveal(rows.indexOf(row));
                }
            });
            const rowCells = row => {
                const button = text("button", row.region, "research-ccre");
                button.type = "button";
                button.addEventListener("click", () => {
                    chart.inspect(row);
                    chart.figure.querySelector(".research-pair-detail").scrollIntoView({block: "center"});
                });
                const range = text("div", format(cleanRho(row.loo_min)) + " to " + format(cleanRho(row.loo_max)));
                range.append(rangeBar(row));
                return [row.gene, button, row.chr + ":" + row.start + "–" + row.end, format(row.distance_tss), format(row.rho),
                    format(row.p), format(row.fdr), range, signLabels[row.loo_sign], format(row.max_abs_shift)];
            };
            result.replaceChildren(chart.figure, table("Association statistics", ["Gene", "cCRE", "GRCh38 · 0-based, end-exclusive",
                "TSS distance (bp)", "ρ", "P", "BH FDR", "Leave-one-out ρ", "Sign", "Max |Δρ|"], rows, rowCells, selection));
            chartObserver = new ResizeObserver(chart.draw);
            chartObserver.observe(chart.figure.querySelector("canvas"));
            chart.draw();
            document.fonts?.ready.then(() => { if (chart.figure.isConnected) chart.draw(); });
            selection.reveal(selection.index);
            if (event) remember();
        }
        clear.onclick = event => {
            gene.value = search.value = "";
            evidence.value = sign.value = "all";
            order.value = "fdr";
            render(event);
        };
        filter.addEventListener("input", render);
        render();
        if (restoreRetry) gene.focus({preventScroll: true});
    }

    window.addEventListener("pagehide", () => panelRequest?.abort());
    window.addEventListener("pageshow", event => {
        if (event.persisted && !el("pairs").hidden && !cachedPanel && !panelRequest) showPanel();
    });
    function restoreMode() {
        const query = new URLSearchParams(location.search);
        el("pair-source").value = query.get("source") === "local" ? "local" : "archive";
        setMode(query.get("mode"));
    }
    el("pair-source").addEventListener("change", () => {
        const next = new URL(location.href);
        if (el("pair-source").value === "local") next.searchParams.set("source", "local");
        else next.searchParams.delete("source");
        history.pushState(null, "", next);
        setMode(mode);
    });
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
    window.addEventListener("popstate", restoreMode);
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
        if (button.dataset.researchTemplate === "example") return exampleCohorts();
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
    }
    // Reuse the originating query only in a compatible tool. Local research
    // inputs and uploaded data never enter outgoing links.
    for (const a of document.querySelectorAll(".co-tabs [data-tool]")) {
        const tool = a.dataset.tool;
        const fields = ["regulatory", "priority"].includes(tool)
            ? "species contrast direction kind cut mature target sort min page picked"
            : tool === "integration" ? "gene assembly genes flank slide library methylome experiment focus tracks chrom start end"
            : "gene assembly slide library methylome experiment chrom start end";
        const url = new URL(a.href);
        for (const key of fields.split(" ")) if (query.has(key)) url.searchParams.set(key, query.get(key));
        a.href = url.href;
    }
    restoreMode();
    // Do not accept mode changes or submit the form before deferred scripts are ready.
    form.removeAttribute("inert");
    tabs.forEach(tab => { tab.disabled = false; });
})();
