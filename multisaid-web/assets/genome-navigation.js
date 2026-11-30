"use strict";

window.initializeGenomeNavigation = ({start, end, limits, onMove}) => {
    const group = document.createElement("div");
    group.className = "genome-navigation";
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", "Genome navigation");

    function destinations() {
        const region = limits();
        const start0 = start.valueAsNumber;
        const end0 = end.valueAsNumber;
        if (!region) return {};
        const {chromosomeSize, maxUnits, unitSize = 1} = region;
        if (!Number.isSafeInteger(chromosomeSize) || chromosomeSize < 1
            || !Number.isSafeInteger(maxUnits) || maxUnits < 1
            || !Number.isSafeInteger(unitSize) || unitSize < 1) return {};
        if (!Number.isSafeInteger(start0) || !Number.isSafeInteger(end0)
            || start0 < 0 || end0 <= start0 || end0 > chromosomeSize) return {};

        const chromosomeUnits = Math.ceil(chromosomeSize / unitSize);
        const first = Math.floor(start0 / unitSize);
        const last = Math.ceil(end0 / unitSize);
        const width = last - first;
        const cap = Math.min(maxUnits, chromosomeUnits);
        if (width > cap) return {};

        const fit = (left, span) => {
            const offset = Math.max(0, Math.min(left, chromosomeUnits - span));
            return [offset * unitSize, Math.min(chromosomeSize, (offset + span) * unitSize)];
        };
        const zoom = span => fit(Math.floor((first + last - span) / 2), span);
        const step = Math.ceil(width / 2);
        return {
            "pan-left": first > 0 ? fit(first - step, width) : null,
            "zoom-in": width > 1 ? zoom(step) : null,
            "zoom-out": width < cap ? zoom(Math.min(width * 2, cap)) : null,
            "pan-right": last < chromosomeUnits ? fit(first + step, width) : null
        };
    }

    const buttons = Object.entries({
        "pan-left": "Pan left", "zoom-in": "Zoom in", "zoom-out": "Zoom out", "pan-right": "Pan right"
    }).map(([action, label]) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "genome-navigation-button";
        button.dataset.action = action;
        button.textContent = label;
        button.addEventListener("click", () => {
            const destination = destinations()[action];
            if (!destination) return;
            [start.value, end.value] = destination;
            refresh();
            onMove();
        });
        group.append(button);
        return button;
    });

    function refresh() {
        const moves = destinations();
        buttons.forEach(button => { button.disabled = !moves[button.dataset.action]; });
    }

    start.closest(".review-coordinates").after(group);
    const form = start.form;
    form.addEventListener("input", refresh);
    form.addEventListener("change", refresh);
    refresh();
    return refresh;
};
