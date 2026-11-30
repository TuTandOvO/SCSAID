"use strict";

window.createWgbsBinInspector = function ({onSelect}) {
    const inspector = document.getElementById("wgbs-bin-inspector");
    const scope = inspector.querySelector("#wgbs-bin-scope");
    const locus = inspector.querySelector("#wgbs-bin-locus");
    const profiles = inspector.querySelector("#wgbs-bin-profiles");
    const note = inspector.querySelector("#wgbs-bin-note");
    const whole = new Intl.NumberFormat();
    const decimal = new Intl.NumberFormat(undefined, {maximumFractionDigits: 2});
    const percent = new Intl.NumberFormat(undefined, {style: "percent", maximumFractionDigits: 2});
    const signed = new Intl.NumberFormat(undefined, {maximumFractionDigits: 2, signDisplay: "exceptZero"});
    let data;

    function element(tag, value) {
        const node = document.createElement(tag);
        if (value !== undefined) node.textContent = value;
        return node;
    }

    function coordinateRange({start0, end0}) {
        return `${data.chrom}:${whole.format(start0)}–${whole.format(end0)}`;
    }

    function addMetric(list, label, value) {
        const row = element("div");
        row.append(element("dt", label), element("dd", value));
        list.append(row);
    }

    function validFraction(value) {
        return Number.isFinite(value) && value >= 0 && value <= 1;
    }

    function validDepth(value) {
        return Number.isFinite(value) && value > 0;
    }

    function count(value) {
        return Number.isSafeInteger(value) && value >= 0 ? whole.format(value) : "Unavailable";
    }

    function render(row) {
        if (!data) {
            locus.textContent = "";
            profiles.replaceChildren();
            note.textContent = "";
            return;
        }

        const values = row ? row.values : data.summaries;
        const common = data.support === "common";
        const baseline = values[data.profiles.indexOf("baseline")];
        const comparable = common && baseline?.positions > 0 &&
            validFraction(baseline.methylation_fraction) && validDepth(baseline.mean_depth) &&
            values.every(value => value.positions === baseline.positions);

        locus.textContent = `${data.assembly} · ${coordinateRange(row || data)}`;
        profiles.replaceChildren(...data.profiles.map((profile, index) => {
            const value = values[index];
            const isBaseline = profile === "baseline";
            const card = element("article");
            card.className = `wgbs-profile-card wgbs-profile-${index}`;
            card.dataset.profile = profile;
            card.append(element("h4", isBaseline ? "Unmasked baseline" : profile.replaceAll("-", " / ")));
            const metrics = element("dl");
            const measuredFraction = value.positions > 0 && validFraction(value.methylation_fraction);
            const measuredDepth = value.positions > 0 && validDepth(value.mean_depth);
            addMetric(metrics, "Qualifying CpGs", count(value.positions));
            addMetric(metrics, "Methylated calls", count(value.methylated));
            addMetric(metrics, "Unmethylated calls", count(value.unmethylated));
            addMetric(metrics, "Methylation", measuredFraction ? percent.format(value.methylation_fraction) : "Unavailable");
            addMetric(metrics, "Mean depth", measuredDepth ? `${decimal.format(value.mean_depth)}×` : "Unavailable");

            if (common) {
                let methylationChange = "Unavailable";
                let depthChange = "Unavailable";
                if (comparable && isBaseline) {
                    methylationChange = "Reference profile";
                    depthChange = "Reference profile";
                } else if (comparable) {
                    if (measuredFraction) {
                        const difference = (value.methylation_fraction - baseline.methylation_fraction) * 100;
                        methylationChange = `${signed.format(difference)} pp`;
                    }
                    if (measuredDepth) depthChange = `${decimal.format(value.mean_depth / baseline.mean_depth)}×`;
                }
                addMetric(metrics, "Methylation change", methylationChange);
                addMetric(metrics, "Mean-depth ratio", depthChange);
            }
            card.append(metrics);
            return card;
        }));

        const messages = [];
        if (values.every(value => value.positions === 0)) messages.push("No qualifying CpGs in this selection.");
        if (!common) {
            messages.push("Choose Shared across profiles to compare changes against the unmasked baseline.");
        } else if (comparable) {
            messages.push("Methylation changes are in percentage points (pp). Both metrics use the same CpGs and the unmasked baseline as reference.");
        } else if (messages.length === 0) {
            messages.push("Changes require qualifying CpGs shared by every profile and measurements from the unmasked baseline.");
        }
        note.textContent = messages.join(" ");
    }

    function commit(start0) {
        const row = data?.rows.find(candidate => candidate.start0 === start0);
        scope.value = row ? String(row.start0) : "";
        render(row);
        return row?.start0 ?? null;
    }

    function select(start0) {
        onSelect(commit(start0));
    }

    scope.addEventListener("change", () => select(scope.value === "" ? null : Number(scope.value)));

    return {
        update(next, preferredStart0) {
            data = next;
            inspector.hidden = !data;
            const interval = element("option", "Displayed interval");
            interval.value = "";
            const bins = data?.rows.map(row => {
                const option = element("option", coordinateRange(row));
                option.value = String(row.start0);
                return option;
            }) || [];
            scope.replaceChildren(interval, ...bins);
            scope.disabled = bins.length === 0;
            return commit(preferredStart0);
        },
        select
    };
};
