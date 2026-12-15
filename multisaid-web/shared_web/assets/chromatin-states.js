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
        const blob = new Blob([[header, ...rows].map(row => row.join("\t")).join("\n") + "\n"],
            {type: "text/tab-separated-values;charset=utf-8"});
        const url = URL.createObjectURL(blob);
        const link = node("a");
        link.href = url;
        link.download = [reference.id, result.assembly, result.chrom, result.start, result.end].join("-") + ".tsv";
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
    }

    window.mountChromatinStates = function (host, {assembly, signal, interval, table}) {
        if (assembly !== "GRCh38") return undefined;
        const panel = node("details");
        panel.hidden = true;
        panel.append(node("summary", "Chromatin state reference"));
        const description = node("p", "Roadmap foreskin keratinocyte reference tracks · GRCh38 lift-over. ");
        const methods = node("a", "Model and state definitions");
        methods.href = "https://egg2.wustl.edu/roadmap/web_portal/chr_state_learning.html";
        description.append(methods);

        const selector = node("select");
        const field = node("label", "Reference epigenome ");
        field.append(selector);
        const status = node("p");
        status.setAttribute("role", "status");
        const output = node("div");
        panel.append(description, field, status, output);
        host.append(panel);

        let catalog;
        let request;
        async function refresh() {
            if (!panel.open || !catalog || signal?.aborted) return;
            request?.abort();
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
            const args = new URLSearchParams({assembly, track, ...locus});
            const finish = window.MultiSAIDLoading?.start("Loading reference chromatin states…", {signal: controller.signal});
            status.textContent = "Loading reference chromatin states…";
            output.replaceChildren();
            try {
                const response = await fetch(endpoint + "?" + args, {signal: controller.signal});
                if (!response.ok) throw new Error("Chromatin states are temporarily unavailable.");
                const result = await response.json();
                if (controller.signal.aborted) return;
                let position = locus.start;
                if (result.track !== track || result.assembly !== assembly || result.chrom !== locus.chrom ||
                    result.start !== locus.start || result.end !== locus.end ||
                    !Array.isArray(result.segments) || !result.segments.length) {
                    throw new Error("The reference response did not match the selected interval.");
                }
                for (const segment of result.segments) {
                    if (segment.start !== position || !Number.isSafeInteger(segment.end) ||
                        segment.end <= segment.start || segment.end > locus.end || !Array.isArray(segment.states) ||
                        segment.states.some(code => !Object.hasOwn(catalog.states, code))) {
                        throw new Error("The reference response contained inconsistent segments.");
                    }
                    position = segment.end;
                }
                if (position !== locus.end) throw new Error("The reference response did not cover the selected interval.");

                const rows = result.segments.map(row => [
                    number.format(row.start), number.format(row.end), assignState(row.states, catalog),
                    row.states.length > 1 ? "Ambiguous lift-over" : "",
                ]);
                status.textContent = `${reference.label} · ${number.format(result.unmapped_bases)} bp unmapped · ${number.format(result.ambiguous_bases)} bp ambiguous`;
                const download = node("button", "Download states TSV");
                download.type = "button";
                download.addEventListener("click", () => exportSegments(result, reference));
                output.append(table("Reference states at " + locus.chrom + ":" + locus.start + "–" + locus.end,
                    ["Start", "End", "State", "Assignment"], rows), download);
            } catch (error) {
                if (controller.signal.aborted) return;
                status.textContent = error.message;
                const retry = node("button", "Retry reference");
                retry.type = "button";
                retry.addEventListener("click", refresh, {once: true});
                output.replaceChildren(retry);
            } finally {
                signal?.removeEventListener("abort", abort);
                finish?.();
            }
        }
        getCatalog().then(data => {
            if (signal?.aborted || data?.assembly !== assembly || !data?.tracks?.length || !data.states) return;
            catalog = data;
            selector.replaceChildren(...catalog.tracks.map(track => new Option(track.label, track.id)));
            panel.hidden = false;
        });
        selector.addEventListener("change", refresh);
        panel.addEventListener("toggle", () => {
            if (panel.open) refresh();
            else request?.abort();
        });
        return refresh;
    };
})();
