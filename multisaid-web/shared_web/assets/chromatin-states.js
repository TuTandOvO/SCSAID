"use strict";

(() => {
    const endpoint = "/api/chromatin/states";
    const number = new Intl.NumberFormat("en-US");
    let catalogRequest;

    function node(tag, text) {
        const element = document.createElement(tag);
        if (text) element.textContent = text;
        return element;
    }

    function getCatalog() {
        catalogRequest ??= fetch(endpoint, {headers: {Accept: "application/json"}})
            .then(response => response.ok ? response.json() : null)
            .catch(() => null);
        return catalogRequest;
    }

    function assignState(codes, catalog) {
        return codes.length ? codes.map(code => catalog.states[code]).join("; ") : "Unmapped in GRCh38 lift-over";
    }

    function exportSegments(result, reference) {
        const header = ["reference", "assembly", "chromosome", "start0", "end0", "states", "assignment",
            "source_sha256", "source_url"];
        const rows = result.segments.map(row => [
            reference.id, result.assembly, result.chrom, row.start, row.end, row.states.join(","),
            row.states.length === 1 ? "assigned" : row.states.length ? "ambiguous" : "unmapped",
            reference.sha256, reference.source_url,
        ]);
        saveTable([header, ...rows], [reference.id, result.assembly, result.chrom, result.start, result.end]);
    }

    function saveTable(lines, name) {
        const blob = new Blob([lines.map(row => row.join("\t")).join("\n") + "\n"],
            {type: "text/tab-separated-values;charset=utf-8"});
        const url = URL.createObjectURL(blob);
        const link = node("a");
        link.href = url;
        link.download = name.join("-") + ".tsv";
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
    }

    function validate(result, track, locus, catalog) {
        let position = locus.start, ambiguous = 0, unmapped = 0;
        if (result.track !== track || result.assembly !== catalog.assembly || result.chrom !== locus.chrom ||
            result.start !== locus.start || result.end !== locus.end ||
            !Array.isArray(result.segments) || !result.segments.length) {
            throw new Error("The reference response did not match the selected interval.");
        }
        for (const segment of result.segments) {
            if (segment.start !== position || !Number.isSafeInteger(segment.end) ||
                segment.end <= position || segment.end > locus.end || !Array.isArray(segment.states) ||
                new Set(segment.states).size !== segment.states.length ||
                segment.states.some(code => typeof code !== "string" || !Object.hasOwn(catalog.states, code))) {
                throw new Error("The reference response contained inconsistent segments.");
            }
            if (!segment.states.length) unmapped += segment.end - position;
            if (segment.states.length > 1) ambiguous += segment.end - position;
            position = segment.end;
        }
        if (position !== locus.end || result.unmapped_bases !== unmapped || result.ambiguous_bases !== ambiguous) {
            throw new Error("The reference coverage totals were inconsistent.");
        }
        return result;
    }

    // Both validated tracks cover the entire window. Split at every boundary in either track.
    function compare(left, right) {
        const rows = [], totals = {Same:0, Different:0, Ambiguous:0, Unmapped:0};
        let i = 0, j = 0, start = left.start;
        while (start < left.end) {
            const a = left.segments[i], b = right.segments[j];
            const end = Math.min(a.end, b.end);
            const kind = !a.states.length || !b.states.length ? "Unmapped" :
                a.states.length > 1 || b.states.length > 1 ? "Ambiguous" :
                a.states[0] === b.states[0] ? "Same" : "Different";
            rows.push({start, end, kind, first:a.states, second:b.states});
            totals[kind] += end - start;
            if (a.end === end) i++;
            if (b.end === end) j++;
            start = end;
        }
        return {rows, totals};
    }

    function comparisonView(output, status, table, left, right, catalog) {
        const {rows, totals} = compare(left, right);
        const comparable = totals.Same + totals.Different;
        const shared = comparable ? (100 * totals.Same / comparable).toFixed(1) + "% agreement across " +
            number.format(comparable) + " comparable bp" : "No bases have a unique state in both references";
        const range = left.chrom + ":" + number.format(left.start) + "–" + number.format(left.end);
        status.textContent = range + " · " + shared + ".";
        const chart = node("div"), strip = node("div"), legend = node("div");
        chart.className = "state-comparison";
        strip.className = "state-band";
        strip.setAttribute("aria-hidden", "true");
        legend.className = "state-key";
        for (const row of rows) {
            const part = node("span");
            part.dataset.kind = row.kind;
            part.style.flexGrow = String(row.end - row.start);
            part.title = number.format(row.start) + "–" + number.format(row.end) + " · " + row.kind +
                " · E057 " + assignState(row.first, catalog) + " · E058 " + assignState(row.second, catalog);
            strip.append(part);
        }
        for (const [kind, bp] of Object.entries(totals)) {
            const item = node("span", kind + " · " + number.format(bp) + " bp");
            item.dataset.kind = kind;
            legend.append(item);
        }
        const note = node("p", "Only bases with one state in each reference count toward agreement. " +
            "A gap in either track is unmapped, even if the other track is ambiguous. " +
            "These reference states describe Roadmap keratinocytes. The selected experiment has its own signal track.");
        note.className = "chip-note";
        const controls = node("div"), field = node("label", "Show intervals "), filter = node("select");
        controls.className = "chip-controls";
        field.className = "chip-field";
        filter.add(new Option("All intervals", ""));
        for (const kind of Object.keys(totals)) filter.add(new Option(kind, kind));
        field.append(filter);
        const download = node("button", "Download comparison TSV");
        download.type = "button";
        download.className = "chip-button";
        const share = node("a", "Link to comparison");
        const url = new URL(location.href);
        url.searchParams.delete("gene");
        for (const key of ["assembly", "chrom", "start", "end"]) url.searchParams.set(key, left[key]);
        url.hash = "state-comparison";
        share.href = url.href;
        share.className = "chip-link";
        const count = node("span");
        count.setAttribute("aria-live", "polite");
        const body = node("div");
        let visible;
        function render() {
            visible = rows.filter(row => !filter.value || row.kind === filter.value);
            download.disabled = !visible.length;
            const bp = visible.reduce((sum, row) => sum + row.end - row.start, 0);
            count.textContent = number.format(visible.length) + " of " + number.format(rows.length) +
                " intervals · " + number.format(bp) + " bp";
            body.replaceChildren(visible.length ? table("Roadmap comparison at " + range,
                ["Start (0-based)", "End (exclusive)", "bp", "E057", "E058", "Comparison"],
                visible.map(row => [number.format(row.start), number.format(row.end), number.format(row.end-row.start),
                    assignState(row.first, catalog), assignState(row.second, catalog), row.kind])) :
                node("p", "No intervals match this filter."));
            const grid = body.querySelector("table");
            if (grid) {
                // Keep real headers and explicit roles when narrow screens stack each interval.
                grid.setAttribute("role", "table");
                for (const tr of grid.rows) {
                    tr.setAttribute("role", "row");
                    for (const cell of tr.cells) {
                        cell.setAttribute("role", cell.tagName === "TH" ? "columnheader" : "cell");
                        if (cell.tagName === "TD") cell.dataset.label = grid.rows[0].cells[cell.cellIndex].textContent;
                    }
                }
            }
        }
        download.addEventListener("click", () => {
            const refs = [left, right].map(track => catalog.tracks.find(t => t.id === track.track));
            const header = ["assembly","chromosome","start0","end0","bp","E057","E058","comparison",
                "E057_sha256","E058_sha256","E057_source","E058_source"];
            const selected = visible.map(row => [left.assembly, left.chrom, row.start, row.end, row.end-row.start,
                row.first.join(","), row.second.join(","), row.kind, ...refs.map(t => t.sha256), ...refs.map(t => t.source_url)]);
            saveTable([header, ...selected], ["E057-E058", left.assembly, left.chrom, left.start, left.end, filter.value || "all"]);
        });
        filter.addEventListener("change", render);
        controls.append(field, download, share, count);
        chart.append(strip, legend, note, controls, body);
        render();
        output.append(chart);
    }

    window.mountChromatinStates = function (host, {assembly, signal, interval, table}) {
        if (assembly !== "GRCh38") return undefined;
        const panel = node("details");
        panel.hidden = true;
        panel.className = "chip-details state-reference";
        panel.id = "state-comparison";
        panel.append(node("summary", "Chromatin state reference"));
        const description = node("p", "Roadmap foreskin keratinocyte reference tracks · GRCh38 lift-over. ");
        const methods = node("a", "Model and state definitions");
        methods.href = "https://egg2.wustl.edu/roadmap/web_portal/chr_state_learning.html";
        description.append(methods);

        const selector = node("select");
        const field = node("label", "Reference epigenome ");
        field.className = "chip-field";
        field.append(selector);
        const status = node("p");
        status.setAttribute("role", "status");
        const output = node("div");
        const retry = node("button", "Retry reference");
        retry.type = "button";
        retry.className = "chip-button";
        retry.hidden = true;
        retry.addEventListener("click", () => {
            if (!retry.hasAttribute("aria-disabled")) refresh();
        });
        panel.append(description, field, status, retry, output);
        host.append(panel);

        let catalog;
        let request;
        async function refresh() {
            if (!panel.open || !catalog || signal?.aborted) return;
            request?.abort();
            if (document.activeElement !== retry) retry.hidden = true;
            const locus = interval();
            if (!locus) {
                status.textContent = "Choose a valid GRCh38 interval to inspect reference states.";
                output.replaceChildren();
                return;
            }
            const controller = new AbortController();
            request = controller;
            const abort = () => controller.abort();
            signal?.addEventListener("abort", abort, {once: true});
            const track = selector.value;
            const reference = catalog.tracks.find(option => option.id === track);
            const finish = window.MultiSAIDLoading?.start("Loading reference chromatin states…", {signal: controller.signal});
            status.textContent = "Loading reference chromatin states…";
            retry.setAttribute("aria-disabled", "true");
            output.replaceChildren();
            async function read(id) {
                const args = new URLSearchParams({assembly, track:id, ...locus});
                const response = await fetch(endpoint + "?" + args, {signal: controller.signal});
                if (!response.ok) throw new Error("Chromatin states are temporarily unavailable.");
                return validate(await response.json(), id, locus, catalog);
            }
            try {
                const ids = track === "compare" ? ["E057", "E058"] : [track];
                const [result, second] = await Promise.all(ids.map(read));
                if (controller.signal.aborted) return;
                retry.hidden = document.activeElement !== retry;
                retry.textContent = "Refresh reference";
                retry.removeAttribute("aria-disabled");
                if (second) {
                    comparisonView(output, status, table, result, second, catalog);
                    return;
                }
                const rows = result.segments.map(row => [
                    number.format(row.start), number.format(row.end), assignState(row.states, catalog),
                    row.states.length > 1 ? "Ambiguous lift-over" : "",
                ]);
                status.textContent = `${reference.label} · ${number.format(result.unmapped_bases)} bp unmapped · ${number.format(result.ambiguous_bases)} bp ambiguous`;
                const download = node("button", "Download states TSV");
                download.type = "button";
                download.className = "chip-button";
                download.addEventListener("click", () => exportSegments(result, reference));
                output.append(table("Reference states at " + locus.chrom + ":" + locus.start + "–" + locus.end,
                    ["Start", "End", "State", "Assignment"], rows), download);
            } catch (error) {
                if (controller.signal.aborted) return;
                controller.abort();
                status.textContent = error.message;
                retry.textContent = "Retry reference";
                retry.hidden = false;
                retry.removeAttribute("aria-disabled");
                output.replaceChildren();
            } finally {
                signal?.removeEventListener("abort", abort);
                finish?.();
            }
        }
        function openComparison() {
            if (!catalog || location.hash !== "#state-comparison" ||
                !Array.from(selector.options).some(option => option.value === "compare")) return;
            selector.value = "compare";
            if (panel.open) refresh();
            else panel.open = true;
            panel.scrollIntoView({block:"start", behavior:"instant"});
        }
        window.addEventListener("hashchange", openComparison, {signal});
        getCatalog().then(data => {
            if (signal?.aborted || data?.assembly !== assembly || !data?.tracks?.length || !data.states) return;
            catalog = data;
            selector.replaceChildren(...catalog.tracks.map(track => new Option(track.label, track.id)));
            if (["E057", "E058"].every(id => catalog.tracks.some(t => t.id === id))) {
                selector.add(new Option("Compare E057 and E058", "compare"));
            }
            panel.hidden = false;
            openComparison();
        });
        selector.addEventListener("change", refresh);
        panel.addEventListener("toggle", () => {
            if (panel.open) refresh();
            else request?.abort();
        });
        return refresh;
    };
})();
