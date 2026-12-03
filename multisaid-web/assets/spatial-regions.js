"use strict";

window.createSpatialRegionComparison = function ({ request, formatCount, formatValue }) {
    const container = document.querySelector("[data-st-region-comparison]");
    if (!container) return undefined;
    const status = container.querySelector("[role=status]");
    const output = container.querySelector(".st-table-scroll");
    const geneHeading = container.querySelector("[data-st-region-gene]");
    const rows = container.querySelector("tbody");
    const regions = [];
    let feature;
    let slide;
    let featureId;
    let requests = new Map();
    let generation = 0;

    async function measurements(sample) {
        if (!feature) return undefined;
        if (sample === slide) return feature;
        if (!requests.has(sample)) {
            const id = feature.id;
            const pending = request("expression", { slide: sample, gene: id }).catch(() => {
                if (requests.get(sample) === pending) requests.delete(sample);
                return undefined;
            });
            requests.set(sample, pending);
        }
        return requests.get(sample);
    }

    async function render() {
        const finishLoading = window.MultiSAIDLoading?.start("Loading regional measurements…");
        try {
            const issued = ++generation;
            output.hidden = !regions.length;
            status.textContent = regions.length ? "Updating region summaries…" : "Select a region on the map to compare observations.";
            geneHeading.textContent = feature?.symbol ? `Mean ${feature.symbol} (descriptive)` : "Mean expression (descriptive)";
            const expression = new Map(await Promise.all([...new Set(regions.map(region => region.sample))].map(async sample => {
                const measured = await measurements(sample);
                const values = measured?.targeted && measured.slide === sample && measured.id === featureId
                    ? new Map(measured.values.map(([index, , value]) => [index, value])) : null;
                return [sample, values];
            })));
            if (issued !== generation) return;
            rows.replaceChildren(...regions.map(({ sample, indices }, index) => {
                const values = expression.get(sample);
                const mean = values ? formatValue.format(indices.reduce((sum, spot) => sum + (values.get(spot) ?? 0), 0) / indices.length)
                    : feature ? "Unavailable" : "Choose a gene";
                const row = document.createElement("tr");
                for (const label of [index + 1, sample, formatCount.format(indices.length), mean, "Data not yet connected"]) {
                    const cell = document.createElement("td");
                    cell.textContent = label;
                    row.append(cell);
                }
                return row;
            }));
            if (regions.length) status.textContent = `${formatCount.format(regions.length)} ${regions.length === 1 ? "region" : "regions"} selected.`;
        } finally {
            finishLoading?.();
        }
    }

    return {
        add(section, bounds) {
            const [left, top, right, bottom] = bounds;
            const indices = section.spots.flatMap(({ x, y }, index) => x >= left && x <= right && y >= top && y <= bottom ? [index] : []);
            if (!indices.length) return;
            regions.push({ sample: section.slide.sample, bounds, indices });
            void render();
        },
        update(section, expression) {
            if (expression && featureId !== expression.id) {
                requests = new Map();
                featureId = expression.id;
            }
            slide = section?.slide.sample;
            feature = expression;
            void render();
        },
        clear() {
            regions.length = 0;
            requests.clear();
            void render();
        },
        forSlide(sample) {
            return regions.filter(region => region.sample === sample).map(region => region.bounds);
        }
    };
};
