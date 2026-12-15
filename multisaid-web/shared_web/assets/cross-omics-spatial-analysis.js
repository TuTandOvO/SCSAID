"use strict";

(() => {
    const maxSpots = 20000;
    const maxAnchors = 20000;
    const maxCoordinate = 1e9;
    const minRadius = 1e-6;
    const maxDistanceChecks = 5000000;

    function object(value) {
        return value !== null && typeof value === "object" && !Array.isArray(value);
    }

    function label(value, field) {
        if (typeof value !== "string" || !value.trim() || value.length > 160) {
            throw new Error(`${field} must be a nonempty label of at most 160 characters.`);
        }
        return value.trim();
    }

    function list(value, field, minimum, maximum) {
        if (!Array.isArray(value) || value.length < minimum || value.length > maximum) {
            throw new Error(`${field} must contain ${minimum}–${maximum} entries.`);
        }
        return value;
    }

    function distinctLabels(value, field, minimum, maximum) {
        const labels = list(value, field, minimum, maximum).map(item => label(item, field));
        if (new Set(labels).size !== labels.length) throw new Error(`${field} contains duplicate labels.`);
        return labels;
    }

    function moduleList(value) {
        if (!object(value)) throw new Error("Modules must map names to lists of genes.");
        const entries = list(Object.entries(value), "Modules", 1, 8);
        distinctLabels(entries.map(([name]) => name), "Module names", 1, 8);
        return entries.map(([name, genes]) => ({
            name: label(name, "Module name"), genes: distinctLabels(genes, "Module genes", 1, 20),
        }));
    }

    function identity(entry) {
        if (!object(entry)) throw new Error("Each spot or anchor must be a record.");
        const donor = label(entry.donor, "Donor ID");
        const slide = label(entry.slide, "Slide ID");
        return {donor, slide, key: JSON.stringify([donor, slide])};
    }

    function coordinate(value) {
        if (!Number.isFinite(value) || Math.abs(value) > maxCoordinate) {
            throw new Error("Coordinates must be finite numbers between −1 billion and 1 billion.");
        }
        return value;
    }

    function neighborhood(request) {
        const radius = request.radius;
        if (!Number.isFinite(radius) || radius < minRadius || radius > maxCoordinate) {
            throw new Error("Radius must be a finite number between 0.000001 and 1 billion.");
        }
        const units = label(request.units, "Coordinate units");
        const targets = request.targetRegions === undefined ? null
            : new Set(distinctLabels(request.targetRegions, "Target regions", 1, 30));
        const anchorsBySlide = new Map();
        const cell = value => Math.floor(value / radius);
        const bucketKey = (x, y) => `${x},${y}`;
        for (const anchor of list(request.anchors, "Anchors", 1, maxAnchors)) {
            const {key} = identity(anchor);
            const x = coordinate(anchor.x);
            const y = coordinate(anchor.y);
            if (!anchorsBySlide.has(key)) anchorsBySlide.set(key, new Map());
            const tiles = anchorsBySlide.get(key);
            const bucket = bucketKey(cell(x), cell(y));
            if (!tiles.has(bucket)) tiles.set(bucket, []);
            tiles.get(bucket).push([x, y]);
        }

        let distanceChecks = 0;
        const squaredRadius = radius * radius;
        function inRadius(tiles, x, y) {
            const col = cell(x);
            const row = cell(y);
            for (let i = col - 1; i <= col + 1; i++) {
                for (let j = row - 1; j <= row + 1; j++) {
                    for (const [anchorX, anchorY] of tiles.get(bucketKey(i, j)) ?? []) {
                        if (++distanceChecks > maxDistanceChecks) {
                            throw new Error("Too many spot-to-anchor comparisons. Analyze fewer spots or anchors at a time.");
                        }
                        const dx = x - anchorX;
                        const dy = y - anchorY;
                        if (dx * dx + dy * dy <= squaredRadius) return true;
                    }
                }
            }
            return false;
        }

        return {
            groups: ["far", "near"],
            radius,
            units,
            select(spot, slideKey, region) {
                const x = coordinate(spot.x);
                const y = coordinate(spot.y);
                if (targets && !targets.has(region)) return "outside";
                const tiles = anchorsBySlide.get(slideKey);
                if (!tiles) return "noAnchor";
                return inRadius(tiles, x, y) ? 1 : 0;
            },
        };
    }

    function compartment(request) {
        const groups = distinctLabels(request.regions, "Regions", 2, 2);
        return {groups, select: (_spot, _slideKey, region) => groups.includes(region) ? groups.indexOf(region) : "outside"};
    }

    function score(values, genes) {
        let sum = 0;
        let missing = false;
        for (const gene of genes) {
            const value = Object.hasOwn(values, gene) ? values[gene] : null;
            if (value === null) {
                missing = true;
            } else {
                if (!Number.isFinite(value) || Math.abs(value) > 1e12) {
                    throw new Error(`Expression value for ${gene} must be null or a finite number with magnitude at most 1 trillion.`);
                }
                sum += value;
            }
        }
        return missing ? null : sum / genes.length;
    }

    const mean = values => values.length ? values.reduce((total, value) => total + value, 0) / values.length : null;

    function donorContrast(slides, index, minSpots) {
        const paired = [];
        for (const slide of slides) {
            const groups = slide.modules[index];
            if (groups.every(({n}) => n >= minSpots)) paired.push(groups);
        }
        const groups = [0, 1].map(role => ({
            n: paired.reduce((sum, pair) => sum + pair[role].n, 0),
            mean: mean(paired.map(pair => pair[role].sum / pair[role].n)),
        }));
        return {
            groups,
            difference: paired.length ? groups[1].mean - groups[0].mean : null,
            pairedSlides: paired.length,
            unpairedSlides: slides.length - paired.length,
        };
    }

    function analyze(request) {
        if (!object(request) || !["compartment", "neighborhood"].includes(request.mode)) {
            throw new Error("Select compartment or neighborhood analysis.");
        }
        const modules = moduleList(request.modules);
        const minSpots = request.minSpots ?? 1;
        if (!Number.isInteger(minSpots) || minSpots < 1 || minSpots > maxSpots) {
            throw new Error(`Minimum spots per group must be an integer from 1 to ${maxSpots}.`);
        }
        const mode = request.mode;
        const grouping = mode === "compartment" ? compartment(request) : neighborhood(request);
        const {groups, select, ...distance} = grouping;
        const bySlide = new Map();
        const excluded = {outside: 0, noAnchor: 0};
        const classified = [0, 0];
        for (const spot of list(request.spots, "Spots", 1, maxSpots)) {
            const {donor, key} = identity(spot);
            const spotID = label(spot.spot, "Spot ID");
            const region = spot.region === undefined || spot.region === null ? null : label(spot.region, "Region");
            if (!object(spot.values)) throw new Error("Every spot needs gene values keyed by gene ID.");
            if (!bySlide.has(key)) bySlide.set(key, {
                donor, slide: spot.slide.trim(), classified: [0, 0], seen: new Set(), modules: modules.map(() => [{n: 0, sum: 0}, {n: 0, sum: 0}]),
            });
            const slide = bySlide.get(key);
            if (slide.seen.has(spotID)) throw new Error(`Duplicate spot ID in the same donor and slide: ${spotID}.`);
            slide.seen.add(spotID);
            const group = select(spot, key, region);
            if (typeof group !== "number") {
                excluded[group]++;
                continue;
            }
            classified[group]++;
            slide.classified[group]++;
            modules.forEach(({genes}, index) => {
                const value = score(spot.values, genes);
                if (value === null) return;
                const stats = slide.modules[index][group];
                stats.n++;
                stats.sum += value;
            });
        }

        const byDonor = new Map();
        for (const slide of bySlide.values()) {
            if (!byDonor.has(slide.donor)) byDonor.set(slide.donor, []);
            byDonor.get(slide.donor).push(slide);
        }
        const donors = Array.from(byDonor, ([donor, slides]) => ({
            donor, slides: slides.length, modules: Object.fromEntries(modules.map(({name}, i) => [
                name, donorContrast(slides, i, minSpots),
            ])),
        }));
        const summary = modules.map(({name}) => {
            const values = donors.map(row => row.modules[name].difference).filter(value => value !== null);
            values.sort((a, b) => a - b);
            const middle = Math.floor(values.length / 2);
            const medianDifference = values.length ? (values[middle] + values[Math.floor((values.length - 1) / 2)]) / 2 : null;
            return {module: name, donorCount: values.length, meanDifference: mean(values), medianDifference};
        });
        const slides = Array.from(bySlide.values(), slide => ({
            donor: slide.donor, slide: slide.slide, classified: slide.classified,
            modules: modules.map(({name}, index) => {
                const measurements = slide.modules[index].map(({n, sum}) => ({n, mean: n ? sum / n : null}));
                const included = measurements.every(({n}) => n >= minSpots);
                return {name, measurements, included,
                    difference: included ? measurements[1].mean - measurements[0].mean : null};
            }),
        }));
        return {mode, groups, modules, minSpots, ...distance, classified, excluded, slides, donors, summary};
    }

    const api = Object.freeze({analyze});
    if (typeof module === "object" && module.exports) module.exports = api;
    else globalThis.crossOmicsSpatial = api;
})();
