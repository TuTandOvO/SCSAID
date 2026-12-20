// Emit the spatial review register from the same public records as the website.
// Run with node spatial/review_status.cjs > spatial-review.csv
'use strict';
const assert = require('node:assert/strict');
global.window = {};
for (const name of ['scope-metadata', 'qc-metadata', 'scope', 'reference-data', 'matrix-data', 'reference', 'histology-index']) {
    require('../shared_web/assets/spatial-' + name + '.js');
}
require('../shared_web/assets/spatial-author-regions.js');
require('../shared_web/assets/spatial-fractions-index.js');
require('../shared_web/assets/spatial-tangram-data.js');
const { STScopeData: samples, STQuality: quality, STScope: scope,
    STReferenceData: reference, STReference: check, STTissueIndex: tissue } = window;
const context = require('../shared_web/assets/spatial-adjacent.js');
const markerEvidence = {
    concordant: 'Label agreement',
    signature: 'Signal only',
    area: 'Area measurements',
    pooled: 'Pooled locations',
    few: 'Too few candidates',
    markers: 'Insufficient marker support',
    discordance: 'Insufficient agreement'
};
const base = 'https://skin-multisaid.com/assays/spatial/';
// Author regions describe native spots. Keep them separate from cell identities
// and from the pooled annotation units on some sections.
const authors = window.STAuthorRegionData;
const sources = {
    GSE202011: ['Data File S3', 'https://www.ebi.ac.uk/biostudies/files/S-EPMC10502701/NIHMS1915255-supplement-data_file_S3.xlsx'],
    GSE206391: ['Supplementary Fig. 3A', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC9747967/#MOESM4'],
    GSE241124: ['GEO AnnoType', 'https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE241124']
};
const byStudy = {GSE202011: authors, ...authors.studies};
assert.deepEqual(Object.keys(byStudy).sort(), Object.keys(sources).sort());
for (const [study, data] of Object.entries(byStudy)) {
    for (const id of Object.keys(data.sections)) assert.equal(samples[id]?.study, study, id);
}
// Figure 4 has its own selection of native spots. An author region, RNA fit or
// cell-identity decision neither supplies nor removes a Tangram weight.
const tangram = window.STTangramData;
assert.deepEqual(Object.values(tangram).map(d => d.gsm).sort(), ['GSM6252914','GSM6252917','GSM6252934']);
for (const [id, d] of Object.entries(tangram)) {
    const row = byStudy.GSE206391.sections[id];
    assert.equal(samples[id]?.study, 'GSE206391', id);
    assert.equal(row?.gsm, d.gsm, id);
    assert.equal(row.axis, d.axis, id);
    assert.equal(samples[id].map, d.size, id);
    assert.equal(d.version, 'st_scientific_review_20261202_01', id);
    assert.ok(d.rows.length && new Set(d.rows.map(r => r[0])).size === d.rows.length, id);
    for (const [i, barcode, x, y, count, ...weights] of d.rows) {
        assert.ok(Number.isInteger(i) && i >= 0 && i < d.size && barcode && Number.isFinite(x) && Number.isFinite(y), id);
        assert.ok(Number.isSafeInteger(count) && count > 0 && weights.length === 4, id);
        assert.ok(weights.every(v => typeof v === 'string' && v.trim() && +v >= 0 && +v <= 1), id);
        const total = weights.reduce((sum,v) => sum + Number(v), 0);
        assert.ok(total > .995 && total <= 1, id);
    }
}
function authorRegions(id, sample, param) {
    const data = byStudy[sample.study];
    const row = data?.sections[id];
    const fractions = window.STFractionIndex[id];
    const model = tangram[id];
    assert.equal(Boolean(fractions),sample.study === 'GSE202011',id);
    const [source, url] = sources[sample.study] || [];
    let labeled = '', unassigned = '';
    if (data) {
        assert.ok(row?.sample && /^GSM\d+$/.test(row.gsm), id);
        assert.equal(row.codes.length, sample.map, id);
        labeled = 0;
        for (const code of row.codes) {
            if (code === '.') continue;
            assert.ok(data.labels[code.charCodeAt(0) - 65], id);
            labeled++;
        }
        unassigned = sample.map - labeled;
    }
    if (fractions) {
        assert.equal(fractions.gsm,row.gsm,id);
        assert.equal(fractions.sample,row.sample,id);
        assert.equal(fractions.n,labeled,id);
    }
    return {
        'Author sample': row?.sample ?? '',
        'Author accession': row?.gsm ?? '',
        'Author region source': source ?? '',
        'Author region source link': url ?? '',
        'Spots with author region': labeled,
        'Spots without author region': unassigned,
        'Author region map': row ? base + 'details.html' + param + '&layer=authorRegions#spatial-map' : '',
        'Spots with author RNA estimate': fractions ? fractions.n : '',
        'Spots without author RNA estimate': fractions ? sample.map - fractions.n : '',
        'Author RNA map': fractions ? base + 'details.html' + param + '&layer=authorFractions#spatial-map' : '',
        'Author RNA source': fractions ? 'https://doi.org/10.5281/zenodo.7562864' : '',
        'Tangram transcript': model?.gene ?? '',
        'Spots with Tangram weights': model?.rows.length ?? '',
        'Spots without Tangram weights': model ? sample.map - model.rows.length : '',
        'Tangram transcript count': model ? model.rows.reduce((n,r) => n + r[4], 0) : '',
        'Tangram weight count': model ? 4 * model.rows.length : '',
        'Tangram source sheets': model ? '4' + model.locations + ', 4' + model.weights : '',
        'Tangram source': model ? sources.GSE206391[1] : '',
        'Tangram DOI': model ? 'https://doi.org/10.1038/s41467-022-35319-w' : '',
        'Tangram map version': model?.version ?? '',
        'Tangram map': model ? base + 'details.html' + param + '&layer=tangram-apc#spatial-map' : '',
        'Tangram interpretation': model ? 'Schäbitz et al. (2022), CC BY 4.0. Four model weights per selected transcript-positive spot. ' +
            'Blank means no published weight and gives no evidence about expression. ' +
            'Weights do not establish cell identities, cell counts or RNA fractions.' : ''
    };
}
const rows = Object.keys(samples).sort().map(id => {
    const s = samples[id], q = quality.records[id], r = reference.records[id], image = tissue[id];
    const fit = window.STMatrixEvidence[id];
    const {matching: adjacent, xenium, paper} = context(id);
    const previews = adjacent.filter(row => row[3]);
    if (paper) {
        assert.equal(paper.gsm, image.gsm, id);
        assert.equal(image.stain, 'DAPI', id);
        if (paper.map) assert.equal(image.file, paper.map, id);
    }
    const area = q.method === 'area';
    assert.equal(area, !image, id);
    assert.equal(area, r.status === 'area', id);
    const direct = scope.annotationSource(id) === 'scsaid';
    const evidence = [
        direct && (q.mapped ? 'Direct with names' : 'Direct without names'),
        r.status === 'concordant' && 'Marker agreement',
        r.status === 'signature' && 'Marker signal only',
        fit?.agreed && 'RNA fit agreement'
    ].filter(Boolean);
    const axis = q.grid || q.native;
    const param = '?dataset=' + encodeURIComponent(id);
    const marker = r.limitedOverlap ? 'Insufficient overlap' : markerEvidence[r.status];
    assert.ok(marker && check.status(id) && scope.qualification(id), id);
    return {
        Dataset: id, Study: s.study, Species: id.split(':')[0], Platform: s.platform,
        'Visual reference': image?.stain || 'Area IDs',
        'Alternate image': image?.dapi ? 'DAPI' : image?.ssDNA ? 'ssDNA' : '',
        'Lossless H&E link': image?.lossless ? 'https://skin-multisaid.com/assets/st-histology/' + image.lossless + '.webp' : '',
        'H&E uncovered centers': image?.missingHE ?? '',
        'H&E patch discrepancy p95 (µm)': image?.error95 ?? '',
        'H&E evidence': area ? 'No point map' : image.dapi ? 'Approximate registration to DAPI'
            : image.stain === 'H&E' ? 'Confirmed'
            : image.stain === 'Histology' ? 'Stain unspecified'
            : s.study === 'S-BIAD2376' ? 'Donor histology lacks a verified section transform'
            : 'No verified registered H&E',
        'Adjacent H&E context': previews.some(row => row[4]) ? 'Grouped slide overview only'
            : previews.length ? 'Donor previews only' : adjacent.length ? 'Grouped slide links only'
            : s.study === 'S-BIAD2376' ? 'No matching donor' : '',
        'Donor slide filenames': adjacent.map(row => row[0]).join(', '),
        'Donor slide archive': adjacent.length ? 'https://doi.org/10.6019/S-BIAD2376' : '',
        'Xenium H&E context': xenium ? (xenium.kind === 'tma' ? 'Unregistered tissue microarray' : 'Separate serial section') : '',
        'Xenium H&E accession': xenium?.gsm || '',
        'Xenium H&E filename': xenium?.name || '',
        'Xenium H&E archive': xenium?.archive || '',
        'Xenium H&E original': xenium?.download || '',
        'Xenium H&E reference': xenium ? base + 'details.html' + param + '#st-adjacent' : '',
        'Published H&E panel': paper?.figure || '',
        'Published H&E scope': paper?.scope || '',
        'Published H&E notes': paper ? ['Unregistered', paper.external && 'Possible match by cell pattern',
            paper.rotated && 'Rotated approximately 180°', paper.reflected && 'Mirrored', paper.uncertainScale && 'Scale uncertain'].filter(Boolean).join(' · ') : '',
        'Published H&E accession': paper?.gsm || '',
        'Published H&E study': paper?.study || '',
        'Published H&E source': paper ? paper.source + '#page=' + paper.page : '',
        'Published H&E reference': paper ? base + 'details.html' + param + '#st-adjacent' : '',
        'Map positions or areas': s.map,
        'scSAID evidence': area ? 'Area only' : evidence.join(' + ') || 'No qualifying evidence',
        'Named direct label or agreement': area ? '' : (direct && q.mapped) || r.status === 'concordant' || fit?.agreed ? 'Yes' : 'No',
        'Annotation source': scope.annotationSources[scope.annotationSource(id)],
        'Original scSAID method': area ? 'Not applicable' : scope.annotationSource(id) === 'scsaid' ? 'Yes' : 'No',
        'Annotation method': scope.qualification(id),
        'Annotation units': area ? '' : q.units,
        'Units with standard name': area ? '' : q.mapped,
        'Unresolved units': area ? '' : q.unresolved,
        'Unmapped units': area ? '' : q.units - q.mapped - q.unresolved,
        'Unmapped labels': (q.unmapped || []).map(name => name + ' (' + quality.unmapped[s.study][name] + ')').join(', '),
        'Marker check': marker,
        'Supported positions': r.counts ? r.counts.reduce((a,b) => a+b, 0) : '',
        'Marker evidence or limitation': check.status(id),
        'RNA fit eligible lineages': fit?.valid ?? '',
        'RNA fit dominant spots': fit?.dominant ?? '',
        'RNA fit comparable spots': fit?.compared ?? '',
        'RNA fit agreements': fit?.agreed ?? '',
        'RNA fit evidence or limitation': check.matrixStatus(id),
        'RNA fit map': fit?.agreed ? base + 'details.html' + param + '&layer=matrix#spatial-map' : '',
        'QC geometry': area ? 'Measured area' : q.grid ? '50 × 50 µm square' : '55 µm spot',
        'QC units': axis[0], 'Flagged units': axis[3],
        'View sample': base + 'details.html' + param,
        'Select regions': base + 'regions.html' + param + '#roi-selection',
        ...authorRegions(id, s, param)
    };
});
const columns = Object.keys(rows[0]);
function cell(value) {
    assert.ok(value != null && !/^\s*[=+@-]/.test(String(value)), 'Invalid CSV field');
    return '"' + String(value).replaceAll('"', '""') + '"';
}
const lines = [columns, ...rows.map(row => columns.map(c => row[c]))];
process.stdout.write('\ufeff' + lines.map(line => line.map(cell).join(',')).join('\r\n') + '\r\n');
