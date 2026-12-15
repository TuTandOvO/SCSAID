"use strict";

(() => {
    const modes = new Set(["rna-atac", "shared-program"]);
    const designs = new Set(["independent", "paired"]);
    const missing = /^(?:|NA|N\/A|NULL|\.)$/i;
    const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;

    function label(value, field) {
        if (typeof value !== "string" || !value.trim()) throw new Error(`Provide ${field}.`);
        return value.trim();
    }

    function measure(value, field) {
        if (value === undefined || value === null) return null;
        const input = typeof value === "string" ? value.trim() : value;
        if (typeof input === "string" && missing.test(input)) return null;
        if (typeof input !== "number" && (typeof input !== "string" || !decimal.test(input))) {
            throw new Error(`${field} must be a finite number or an empty measurement.`);
        }
        const result = Number(input);
        if (!Number.isFinite(result)) throw new Error(`${field} must be finite.`);
        return result;
    }

    function options(input) {
        const {mode, design = "independent", cohorts, genes, minDonors = 3,
            rnaThreshold = 0.25, atacThreshold = 0.25, tissue} = input;
        if (!modes.has(mode)) throw new Error("Choose an RNA–ATAC or a shared-program comparison.");
        if (!designs.has(design)) throw new Error("Choose a paired or independent donor design.");
        if (!Array.isArray(cohorts) || cohorts.length < (mode === "shared-program" ? 2 : 1)) {
            throw new Error(mode === "shared-program" ? "Select at least two study contrasts." : "Select at least one study contrast.");
        }
        if (!Number.isSafeInteger(minDonors) || minDonors < 2) throw new Error("Set the minimum donor count to at least two.");
        if (![rnaThreshold, atacThreshold].every(value => Number.isFinite(value) && value >= 0)) {
            throw new Error("Change thresholds must be finite and nonnegative.");
        }
        const contrasts = new Map();
        for (const cohort of cohorts) {
            if (!cohort || typeof cohort !== "object") throw new Error("Provide a study with its target and reference conditions.");
            const study = label(cohort.study, "study"), target = label(cohort.target, "target condition");
            const reference = label(cohort.reference, "reference condition");
            const studyDesign = cohort.design ?? design;
            if (target === reference || contrasts.has(study)) throw new Error("Select one distinct target and reference contrast per study.");
            if (!designs.has(studyDesign)) throw new Error(`${study} needs a paired or independent donor design.`);
            contrasts.set(study, {study, target, reference, design: studyDesign,
                specimens: new Map(), arms: new Map([[target, new Map()], [reference, new Map()]]), genes: new Map()});
        }
        if (genes !== undefined && !Array.isArray(genes)) throw new Error("Provide selected genes as a list.");
        return {mode, design, contrasts, features: new Set((genes ?? []).map(value => label(value, "gene"))),
            cellState: label(input.cellState, "cell state"), minDonors, rnaThreshold, atacThreshold,
            tissue: tissue ? label(tissue, "tissue site") : null};
    }

    function one(values, field, required = true) {
        if (values.size === 0 && !required) return null;
        if (values.size !== 1) throw new Error(`The comparison needs one declared ${field} across the selected studies and groups.`);
        return values.values().next().value;
    }

    function select(rows, settings) {
        const {contrasts, features, cellState, tissue} = settings;
        const species = new Set(), assemblies = new Set(), rnaUnits = new Set(), atacUnits = new Set(), tissues = new Set();
        const candidatePeaks = new Map();
        for (const row of rows) {
            const cohort = contrasts.get(row.study?.trim());
            const arm = row.condition?.trim();
            const rowTissue = row.tissue?.trim() || null;
            if (!cohort || row.cell_state?.trim() !== cellState || !cohort.arms.has(arm) ||
                (tissue && tissue !== rowTissue)) continue;
            const donor = label(row.donor, "donor"), gene = label(row.gene, "gene identifier");
            const specimen = row.specimen?.trim() || null;
            if (missing.test(donor)) throw new Error("Provide a donor ID for every selected row.");
            if (settings.mode === "rna-atac") {
                if (missing.test(specimen ?? "")) throw new Error("Provide a specimen ID for each matched RNA–ATAC row.");
                if (cohort.specimens.has(specimen) && cohort.specimens.get(specimen) !== donor) {
                    throw new Error(`Specimen ${specimen} is assigned to multiple donors in ${cohort.study}.`);
                }
                cohort.specimens.set(specimen, donor);
            }
            const donors = cohort.arms.get(arm);
            if (specimen && donors.get(donor) && donors.get(donor) !== specimen) {
                throw new Error(`More than one specimen for ${cohort.study}, ${donor}, ${arm}. Aggregate technical records first.`);
            }
            if (!donors.has(donor) || specimen) donors.set(donor, specimen);
            if (features.size && !features.has(gene)) continue;

            species.add(label(row.species, "species"));
            assemblies.add(label(row.assembly, "reference assembly"));
            if ([row.species, row.assembly, row.rna_unit].some(v => missing.test(v?.trim() ?? "")) ||
                (measure(row.atac, "ATAC value") !== null && missing.test(row.atac_unit?.trim() ?? ""))) {
                throw new Error("Declare species, assembly and measurement units. A missing-value label is not a unit.");
            }
            rnaUnits.add(label(row.rna_unit, "RNA measurement unit"));
            tissues.add(rowTissue);
            const rna = measure(row.rna, "RNA value"), atac = measure(row.atac, "ATAC value");
            const peak = row.peak?.trim() || null;
            if (atac !== null) {
                if (missing.test(peak ?? "")) throw new Error(`Provide an exact ATAC peak identifier for ${gene}.`);
                atacUnits.add(label(row.atac_unit, "ATAC measurement unit"));
            }

            if (!candidatePeaks.has(gene)) candidatePeaks.set(gene, new Set());
            if (peak) candidatePeaks.get(gene).add(peak);
            if (!cohort.genes.has(gene)) cohort.genes.set(gene, new Map([[cohort.target, new Map()], [cohort.reference, new Map()]]));
            const observations = cohort.genes.get(gene).get(arm);
            if (!observations.has(donor)) observations.set(donor, {rna: null, peaks: new Map()});
            const record = observations.get(donor);
            if (record.peaks.has(peak)) {
                throw new Error(`Duplicate donor summary for ${cohort.study}, ${donor}, ${arm}, ${gene}${peak ? `, ${peak}` : ""}.`);
            }
            if (rna !== null && record.rna !== null && rna !== record.rna) {
                throw new Error(`Conflicting donor summary for ${cohort.study}, ${donor}, ${arm}, ${gene}.`);
            }
            record.rna ??= rna;
            record.peaks.set(peak, {rna, atac});
        }
        for (const cohort of contrasts.values()) {
            const target = cohort.arms.get(cohort.target), reference = cohort.arms.get(cohort.reference);
            if (!target.size || !reference.size) throw new Error(`${cohort.study} needs observations in both selected conditions for ${cellState}.`);
            if (cohort.design === "independent" && Array.from(target.keys()).some(donor => reference.has(donor))) {
                throw new Error(`${cohort.study} has donors in both conditions. Use the paired design with matched donor IDs.`);
            }
        }
        if (!candidatePeaks.size) throw new Error("No records match the selected genes and cell state.");
        return {species: one(species, "species"), assembly: one(assemblies, "reference assembly"),
            rnaUnit: one(rnaUnits, "RNA measurement unit"), atacUnit: one(atacUnits, "ATAC measurement unit", false),
            tissue: one(tissues, "tissue site or a uniformly omitted tissue column"), candidatePeaks};
    }

    // Sorted once per arm or paired difference vector. Skip one rank in O(1),
    // including ties, without copying or exposing individual donor records.
    function median(sorted, skip = -1) {
        const size = sorted.length - Number(skip >= 0);
        if (!size) return null;
        const at = index => sorted[index + Number(skip >= 0 && index >= skip)];
        const mid = Math.floor(size / 2);
        if (size % 2) return at(mid);
        const a = at(mid - 1), b = at(mid);
        return a === b ? a : a / 2 + b / 2;
    }

    function difference(a, b) {
        const delta = a - b;
        if (!Number.isFinite(delta)) throw new Error("Contrast is outside the numeric range. Check measurement units and scaling.");
        return delta;
    }

    function direction(effect, threshold) {
        if (effect === null) return "unmeasured";
        const magnitude = Math.abs(effect);
        const boundaryRounding = 4 * Number.EPSILON * Math.max(magnitude, threshold);
        if (effect === 0 || threshold - magnitude > boundaryRounding) return "small";
        return effect > 0 ? "up" : "down";
    }

    function measured(arm, pick) {
        const values = new Map();
        for (const [donor, record] of arm ?? []) {
            const value = pick(record);
            if (value !== null) values.set(donor, value);
        }
        return values;
    }

    function contrast(target, reference, config, threshold) {
        const {minDonors, design} = config;
        const nTarget = target.size, nReference = reference.size;
        const matched = design === "paired" ? Array.from(target.keys()).filter(donor => reference.has(donor)) : null;
        if (matched) {
            target = new Map(matched.map(donor => [donor, target.get(donor)]));
            reference = new Map(matched.map(donor => [donor, reference.get(donor)]));
        }
        const sorted = values => Array.from(values).sort((a, b) => a - b);
        const targets = sorted(target.values()), references = sorted(reference.values());
        const targetMedian = median(targets), referenceMedian = median(references);
        let effect = null;
        const loo = {total: matched ? matched.length : nTarget + nReference, valid: 0,
            min: null, max: null, maxShift: null, changed: null};
        if (target.size >= minDonors && reference.size >= minDonors) {
            const deltas = matched && sorted(matched.map(id => difference(target.get(id), reference.get(id))));
            effect = deltas ? median(deltas) : difference(targetMedian, referenceMedian);
            const fullDirection = direction(effect, threshold);
            function omit(values, estimate) {
                if (values.length <= minDonors) return;
                for (let i = 0; i < values.length; i++) {
                    const value = estimate(median(values, i));
                    loo.min = Math.min(loo.min ?? value, value);
                    loo.max = Math.max(loo.max ?? value, value);
                    loo.maxShift = Math.max(loo.maxShift ?? 0, Math.abs(difference(value, effect)));
                    loo.changed = (loo.changed ?? 0) + Number(direction(value, threshold) !== fullDirection);
                    loo.valid++;
                }
            }
            if (deltas) omit(deltas, value => value);
            else {
                omit(targets, value => difference(value, referenceMedian));
                omit(references, value => difference(targetMedian, value));
            }
        }
        return {effect, direction: direction(effect, threshold), nTarget, nReference, loo,
            nPairs: matched?.length ?? null, targetMedian, referenceMedian};
    }

    function assayContrasts(cohort, gene, peak, config) {
        const observations = cohort.genes.get(gene);
        const target = observations?.get(cohort.target), reference = observations?.get(cohort.reference);
        const requireBothAssays = config.mode === "rna-atac";
        const studyConfig = {minDonors: config.minDonors, design: cohort.design};
        const pick = assay => record => {
            const pair = record.peaks.get(peak);
            if (requireBothAssays) return pair && pair.rna !== null && pair.atac !== null ? pair[assay] : null;
            return assay === "rna" ? record.rna : pair?.atac ?? null;
        };
        const rna = contrast(measured(target, pick("rna")), measured(reference, pick("rna")), studyConfig, config.rnaThreshold);
        const atac = contrast(measured(target, pick("atac")), measured(reference, pick("atac")), studyConfig, config.atacThreshold);
        return {study: cohort.study, target: cohort.target, reference: cohort.reference, design: cohort.design,
            rna: rna.effect, atac: atac.effect, rnaDirection: rna.direction, atacDirection: atac.direction,
            nTarget: rna.nTarget, nReference: rna.nReference, nPairs: rna.nPairs,
            atacNTarget: atac.nTarget, atacNReference: atac.nReference, atacNPairs: atac.nPairs,
            rnaTargetMedian: rna.targetMedian, rnaReferenceMedian: rna.referenceMedian,
            atacTargetMedian: atac.targetMedian, atacReferenceMedian: atac.referenceMedian,
            rnaOmission: rna.loo, atacOmission: atac.loo,
            classification: pairedClassification(rna.direction, atac.direction)};
    }

    function pairedClassification(rna, atac) {
        if (rna === "unmeasured" || atac === "unmeasured") return "insufficient";
        if (rna === "small") return atac === "small" ? "neither" : "atac_only";
        if (atac === "small") return "rna_only";
        return rna === atac ? `concordant_${rna}` : "opposite_directions";
    }

    function sharedClassification(directions) {
        const observed = new Set(directions);
        if (observed.has("unmeasured")) return "insufficient";
        if (observed.has("up") && observed.has("down")) return "opposite_directions";
        if (observed.size > 1) return "subset_only";
        const [direction] = observed;
        return direction === "small" ? "neither" : `shared_${direction}`;
    }

    // A row is an upstream donor-level sample summary. In RNA–ATAC mode,
    // both assay values must come from the harmonized sample represented by the row.
    function analyze(rows, input = {}) {
        if (!Array.isArray(rows) || !rows.length) throw new Error("Load a table of donor-level summaries.");
        const config = options(input);
        const {mode, design, cellState, contrasts, minDonors, rnaThreshold, atacThreshold} = config;
        const {species, assembly, rnaUnit, atacUnit, tissue, candidatePeaks} = select(rows, config);
        const cohorts = Array.from(contrasts.values());
        const results = [];
        for (const gene of Array.from(candidatePeaks.keys()).sort()) {
            const peaks = Array.from(candidatePeaks.get(gene)).sort();
            for (const peak of peaks.length ? peaks : [null]) {
                const evidence = cohorts.map(cohort => assayContrasts(cohort, gene, peak, config));
                const local = new Set(evidence.map(row => row.classification));
                const classification = mode === "shared-program"
                    ? sharedClassification(evidence.map(row => row.rnaDirection))
                    : local.has("insufficient") ? "insufficient" : local.size === 1 ? local.values().next().value : "mixed_across_studies";
                const atacClassification = mode === "shared-program"
                    ? peak === null || !atacUnit ? "unavailable" : sharedClassification(evidence.map(row => row.atacDirection)) : null;
                results.push({gene, peak, classification, atacClassification, cohorts: evidence});
            }
        }
        const usedDesigns = new Set(cohorts.map(cohort => cohort.design));
        const missingGenes = [...config.features].filter(gene => !candidatePeaks.has(gene));
        return {mode, design: usedDesigns.size === 1 ? cohorts[0].design : "mixed", missingGenes,
            cellState, minDonors, rnaThreshold, atacThreshold, species, assembly, tissue, rnaUnit, atacUnit,
            cohorts: cohorts.map(({study, target, reference, design, arms}) => ({study, target, reference, design,
                targetDonors: arms.get(target).size, referenceDonors: arms.get(reference).size,
                sharedDonors: [...arms.get(target).keys()].filter(id => arms.get(reference).has(id)).length,
            })), results};
    }

    // RNA effects in a shared-program analysis are the same across a gene's peak rows.
    function summarizePrograms(result, programs) {
        if (result?.mode !== "shared-program") throw new Error("Run a shared-program comparison before summarizing gene sets.");
        if (!programs || typeof programs !== "object" || Array.isArray(programs)) {
            throw new Error("Provide named programs with lists of gene identifiers.");
        }
        const entries = programs instanceof Map ? programs : Object.entries(programs);
        const byGene = new Map(result.results.map(gene => [gene.gene, gene]));
        const names = new Set();
        const summaries = [];
        for (const [program, members] of entries) {
            const name = label(program, "program name");
            if (names.has(name)) throw new Error(`Give each program a unique name: ${name}.`);
            if (!Array.isArray(members) || !members.length) throw new Error(`Provide gene identifiers for ${name}.`);
            names.add(name);
            const genes = new Set(members.map(gene => label(gene, "gene identifier")));
            const missingGenes = [];
            const classificationCounts = {shared_up: 0, shared_down: 0, opposite_directions: 0,
                subset_only: 0, neither: 0, insufficient: 0};
            const byStudy = new Map(result.cohorts.map(cohort => [cohort.study, {...cohort, up: 0, down: 0, small: 0, missing: 0}]));
            for (const gene of genes) {
                const evidence = byGene.get(gene);
                if (!evidence) {
                    missingGenes.push(gene);
                    continue;
                }
                classificationCounts[evidence.classification]++;
                for (const {study, rnaDirection} of evidence.cohorts) {
                    byStudy.get(study)[rnaDirection === "unmeasured" ? "missing" : rnaDirection]++;
                }
            }
            const missingCount = missingGenes.length;
            const cohorts = Array.from(byStudy.values(), cohort => ({...cohort, missing: cohort.missing + missingCount}));
            summaries.push({name, geneCount: genes.size, overlapCount: genes.size - missingCount, missingCount, missingGenes,
                classificationCounts, cohorts});
        }
        return summaries;
    }

    const api = Object.freeze({analyze, summarizePrograms});
    if (typeof module === "object" && module.exports) module.exports = api;
    else globalThis.crossOmicsPaired = api;
})();
