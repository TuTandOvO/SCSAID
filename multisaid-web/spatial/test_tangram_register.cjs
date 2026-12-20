// Run with node spatial/test_tangram_register.cjs. No map directory, workbook or browser needed.
'use strict';
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
global.window = {};
for (const name of ['scope-metadata','qc-metadata','author-regions','tangram-data']) {
    require('../shared_web/assets/spatial-' + name + '.js');
}

const columns = ['Tangram transcript','Spots with Tangram weights','Spots without Tangram weights',
    'Tangram transcript count','Tangram weight count','Tangram source sheets','Tangram source',
    'Tangram DOI','Tangram map version','Tangram map','Tangram interpretation'];
const expected = {
    'human:GSE206391:P16357_1020_20': {
        gsm:'GSM6252934', gene:'IFNG', sheets:'4A, 4C', positions:979, scored:31, transcripts:49, overlap:29,
        named:'Yes', mapped:423, unresolved:556, flagged:21
    },
    'human:GSE206391:P16357_1003_7': {
        gsm:'GSM6252917', gene:'IL13', sheets:'4D, 4F', positions:521, scored:2, transcripts:2, overlap:0,
        named:'Yes', mapped:131, unresolved:390, flagged:14
    },
    'human:GSE206391:P15509_1004_4': {
        gsm:'GSM6252914', gene:'IL17A', sheets:'4G, 4I', positions:752, scored:27, transcripts:35, overlap:17,
        named:'No', mapped:0, unresolved:752, flagged:18
    }
};

// The register quotes every field. Validate the actual CSV, including embedded
// commas in the sheet names and quotation marks in unrelated text columns.
const csv = execFileSync(process.execPath,['review_status.cjs'],{cwd:__dirname,encoding:'utf8'});
assert.ok(csv.startsWith('\ufeff') && csv.endsWith('\r\n'));
const [headers,...records] = csv.slice(1,-2).split('\r\n').map(line => {
    const fields = [...line.matchAll(/"((?:[^"]|"")*)"/g)];
    assert.equal(fields.map(f => f[0]).join(','),line);
    return fields.map(f => f[1].replaceAll('""','"'));
});
assert.equal(new Set(headers).size,headers.length);
assert.deepEqual(headers.filter(h => h.includes('Tangram')),columns);
const rows = records.map(fields => {
    assert.equal(fields.length,headers.length);
    return Object.fromEntries(headers.map((key,i) => [key,fields[i]]));
});
assert.equal(rows.length,406);
assert.deepEqual(rows.map(r => r.Dataset),Object.keys(window.STScopeData).sort());
assert.deepEqual(Object.keys(window.STTangramData).sort(),Object.keys(expected).sort());
assert.equal(rows.filter(r => r.Study === 'GSE206391').length,61);
let blankSections = 0, supported = 0;
for (const row of rows) {
    const id = row.Dataset, spec = expected[id];
    const values = columns.map(k => row[k]);
    const qc = window.STQuality.records[id];
    const axis = qc.grid || qc.native;
    assert.equal(row['QC units'],String(axis[0]),id);
    assert.equal(row['Flagged units'],String(axis[3]),id);
    if (!spec) {
        assert.ok(values.every(value => value === ''),id + ' has no published Tangram weights');
        blankSections++;
        continue;
    }
    supported++;
    const model = window.STTangramData[id];
    const metadata = window.STAuthorRegionData.studies.GSE206391.sections[id];
    const tissue = model.rows.filter(([i]) => metadata.codes[i] !== '.').length;
    assert.equal(tissue,spec.overlap,id);
    assert.equal(model.axis,metadata.axis);
    assert.deepEqual([model.rows.length,model.rows.reduce((n,r) => n+r[4],0),model.size],
        [spec.scored,spec.transcripts,spec.positions]);
    const url = 'https://skin-multisaid.com/assays/spatial/details.html?dataset=' + encodeURIComponent(id);
    assert.deepEqual(values.slice(0,-1),[
        spec.gene,String(spec.scored),String(spec.positions-spec.scored),String(spec.transcripts),String(spec.scored*4),
        spec.sheets,'https://pmc.ncbi.nlm.nih.gov/articles/PMC9747967/#MOESM4',
        'https://doi.org/10.1038/s41467-022-35319-w','st_scientific_review_20261202_01',
        url+'&layer=tangram-apc#spatial-map'
    ],id);
    assert.equal(row['Tangram transcript'],model.gene);
    assert.equal(row['Tangram map version'],model.version);
    assert.equal(row['Tangram source sheets'],'4'+model.locations+', 4'+model.weights);
    assert.equal(row['Author accession'],model.gsm);
    assert.equal(row['Author sample'],metadata.sample);
    assert.match(row['Tangram interpretation'],/Schäbitz et al\. \(2022\), CC BY 4\.0/);
    assert.match(row['Tangram interpretation'],/Blank means no published weight and gives no evidence about expression/);
    assert.match(row['Tangram interpretation'],/do not establish cell identities, cell counts or RNA fractions/);
    // The independent Figure 3A mask and the original scSAID decisions must survive.
    assert.deepEqual([row['Author accession'],row['Map positions or areas'],row['Author region source'],
        row['Author region map'],row['Spots with author RNA estimate'],row['Author RNA map']],
        [spec.gsm,String(spec.positions),'Supplementary Fig. 3A',url+'&layer=authorRegions#spatial-map','','']);
    assert.deepEqual([row['Named direct label or agreement'],row['Units with standard name'],row['Unresolved units'],
        row['Flagged units'],row['Marker check']],[spec.named,String(spec.mapped),String(spec.unresolved),
        String(spec.flagged),'Insufficient marker support'],id);
}
assert.deepEqual([supported,blankSections],[3,403]);
const totals = columns.slice(1,5).map(k => rows.reduce((n,row) => n+Number(row[k]),0));
assert.deepEqual(totals,[60,2192,86,240]);
assert.deepEqual(['Yes','No',''].map(value => rows.filter(row => row['Named direct label or agreement'] === value).length),
    [376,22,8]);
console.log('PASS 406 spatial records, 3 verified Tangram sections, 403 unreported, 60 scored spots, 2192 blank spots, 86 transcripts, 240 weights. QC and annotation decisions preserved.');
