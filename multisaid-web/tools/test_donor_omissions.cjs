"use strict";
const assert = require("node:assert/strict");
const {analyze} = require("../shared_web/assets/cross-omics-paired-analysis.js");
const base = {study:"A", cell_state:"Basal", species:"human", assembly:"GRCh38", gene:"X",
    peak:"chr1:1-200", rna_unit:"normalized", atac_unit:"counts"};
const contrast = {study:"A", target:"case", reference:"control"};
const options = {cellState:"Basal", mode:"rna-atac", rnaThreshold:1, atacThreshold:0, cohorts:[contrast]};
function make(n, m, paired) {
    return [n,m].flatMap((count, arm) => Array.from({length:count}, (_, i) => ({
        ...base, condition:arm ? "control" : "case", donor:String(paired ? i : arm+"-"+i),
        specimen:arm+"-"+i, rna:((i*5+n+arm*m)%7)-3, atac:(i+arm)%3
    })));
}
// Independent oracle: recompute every median from scratch after filtering by donor.
function expected(rows, paired, minimum, field, cutoff) {
    const median = a => {
        a.sort((x,y) => x-y);
        return (a[(a.length-1)>>1]+a[a.length>>1])/2;
    };
    const arms = ["case","control"].map(condition => rows.filter(r => r.condition === condition &&
        r.rna != null && r.atac != null));
    if (paired) {
        const shared = arms[0].filter(r => arms[1].some(s => s.donor === r.donor)).map(r => r.donor);
        for (const arm of [0,1]) arms[arm] = arms[arm].filter(r => shared.includes(r.donor));
    }
    const donors = new Set(arms.flat().map(r => r.donor));
    function estimate(drop) {
        const [a,b] = arms.map(arm => arm.filter(r => r.donor !== drop));
        if (Math.min(a.length,b.length) < minimum) return null;
        if (paired) return median(a.map(r => r[field]-b.find(s => s.donor === r.donor)[field]));
        return median(a.map(r => r[field]))-median(b.map(r => r[field]));
    }
    const effect = estimate();
    const values = Array.from(donors,estimate).filter(x => x !== null);
    const direction = x => Math.abs(x) < cutoff ? 0 : Math.sign(x);
    const check = {total:donors.size, valid:values.length, min:null, max:null, maxShift:null, changed:null};
    if (values.length) Object.assign(check,{min:Math.min(...values), max:Math.max(...values),
        maxShift:Math.max(...values.map(x => Math.abs(effect-x))),
        changed:values.filter(x => direction(x) !== direction(effect)).length});
    return [effect,check];
}
let tests = 0;
for (const paired of [false,true]) for (let n=1;n<=10;n++) for (let m=1;m<=10;m++) {
    for (const minDonors of [2,3,5]) for (const missing of [false,true]) {
        const rows = make(n,m,paired);
        if (missing) { rows[0].rna = null; rows.at(-1).atac = null; }
        const config = {...options, minDonors, design:paired ? "paired" : "independent"};
        const row = analyze(rows.slice().reverse(),config).results[0].cohorts[0];
        for (const f of ["rna","atac"]) {
            assert.deepEqual([row[f],row[f+"Omission"]],expected(rows,paired,minDonors,f,options[f+"Threshold"]));
            tests++;
        }
    }
}
console.log("PASS",tests,"full and leave-one-out estimates, paired, independent, ties, missing, unequal sizes and donor minima");
const a = make(5,4,false);
const b = make(4,4,true).map(r => ({...r,study:"B"}));
const config = {...options,mode:"shared-program",cohorts:[contrast,{...contrast,study:"B",design:"paired"}]};
const rows = [...a,...b].flatMap(r => [r,{...r,peak:"second",atac:null}]);
const result = analyze(rows,config);
for (const item of result.results) {
    assert.deepEqual(item.cohorts.map(c=>c.rnaOmission.valid),[9,4]);
    assert.deepEqual(item.cohorts.map(c=>c.atacOmission.valid),item.peak==="second" ? [0,0] : [9,4]);
}
const rnaOnly = analyze([...a,...b].map(r=>({...r,peak:null,atac:null,atac_unit:null})),config);
assert.deepEqual(rnaOnly.results[0].cohorts.map(r => r.rnaOmission),result.results[0].cohorts.map(r => r.rnaOmission));
assert.equal(rnaOnly.atacUnit,null);
assert.throws(()=>analyze([...a,a[0]],options),/Duplicate/);
const extreme = make(4,4,true).map(r=>({...r,rna:r.condition==="case"?1e308:-1e308}));
assert.throws(()=>analyze(extreme,{...options,design:"paired"}),/numeric range/);
console.log("PASS mixed designs, RNA only, multiple peaks, duplicates and overflow");
