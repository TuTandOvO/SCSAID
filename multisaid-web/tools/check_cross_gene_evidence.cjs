'use strict';
// CROSS_STAGE intercepts only the HTML and JS under test. Without it, use the unmodified public site.
const {chromium} = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const fs = require('node:fs'), path = require('node:path');
const {CROSS_STAGE:stage, CROSS_QA:out} = process.env;
const host = 'https://skin-multisaid.com', route = '/cross-omics/', script = '/assets/cross-omics.js';
const url = host + route + '?gene=KRT14';
const sha = value => createHash('sha256').update(value).digest('hex');
const experiment = 'EXP__human__CHIP__H3K27ac__GSE68257__GSE68257_H3K27ac_NHEK_D__a5fa2ea0d7';
const gene = {gene_id:'ENSG00000186847', gene_symbol:'KRT14', species:'human'};
const region = {assembly:'GRCh38', chrom:'chr17', window_start0:41576894, window_end0_exclusive:41596895,
    TSS_range_start0:41586894, TSS_range_end0_exclusive:41586895};
const matches = (row, fields) => {
    assert.ok(row, 'Missing measurement');
    for (const [field,value] of Object.entries(fields)) assert.equal(row[field], String(value ?? ''), field);
};
async function download(page, label, suffix) {
    const control = page.getByRole('button', {name:label, exact:true});
    const [file] = await Promise.all([page.waitForEvent('download'), control.click()]);
    assert.equal(file.suggestedFilename(), gene.gene_id + '-' + suffix + '.tsv');
    const text = fs.readFileSync(await file.path(), 'utf8');
    await file.delete();
    const [keys,...rows] = text.replace(/\r?\n$/, '').split(/\r?\n/).map(line => line.split('\t'));
    assert.equal(new Set(keys).size, keys.length);
    return rows.map(cells => {
        assert.equal(cells.length, keys.length, 'Missing TSV field');
        return Object.fromEntries(keys.map((key,i) => [key,cells[i]]));
    });
}

async function results(page, width) {
    const endpoints = [script, '/api/review/chromatin/interval', '/api/review/chromatin/catalog',
        '/api/review/atac/interval', '/api/review/wgbs/analysis', '/api/review/spatial/expression', '/api/review/spatial/slide'];
    const [document, code, ...responses] = await Promise.all([
        page.goto(url,{waitUntil:'domcontentloaded'}),
        ...endpoints.map(endpoint => page.waitForResponse(r => new URL(r.url()).pathname === endpoint))
    ]);
    assert.equal(document.status(),200);
    assert.equal(new URL(code.url()).searchParams.get('v'),'20261220-evidence24');
    assert.equal(sha(await code.body()), sha(fs.readFileSync(path.join(stage || path.resolve(__dirname,'../shared_web'),script))));
    for (const response of responses) assert.ok(response.ok(),response.url());
    const [peaks,catalog,atac,sites,expression,slide] = await Promise.all(responses.map(r => r.json()));
    const source = catalog.experiments.find(row => row.id === experiment);
    assert.deepEqual([source.replicates,catalog.archive,catalog.summary.public_status], [['GSM1666386'],'chip-cut-v1.0.0-20260919','HOLD']);
    assert.deepEqual([peaks.experiment,peaks.peak_type,peaks.rows.length,atac.rows.length,sites.total,expression.total_spots],
        [experiment,'narrowPeak',15,27,46,737]);
    const result = page.locator('#cross-chip-result');
    await result.getByRole('button',{name:'Download peaks'}).waitFor();
    const selected = [...peaks.rows].sort((a,b) => b.signal_value - a.signal_value)[0];
    assert.deepEqual([selected.name,selected.signal_value,selected.caller_score,selected.summit0],
        ['peak_0127014',6.00269,742,41580039]);
    const facts = await result.locator('dl > div').evaluateAll(entries =>
        Object.fromEntries(entries.map(row => [row.firstChild.textContent,row.lastChild.textContent])));
    matches(facts, {'Native caller signal':selected.signal_value, 'Caller score':selected.caller_score,
        'Summit (0-based)':selected.summit0, '−log₁₀ P':selected.minus_log10_p, '−log₁₀ Q':selected.minus_log10_q});
    assert.match(await result.innerText(), /chip-cut-v1\.0\.0-20260919 · Review HOLD/);
    await page.locator('.multisaid-loading__ring').waitFor({state:'hidden'});
    await page.evaluate(() => document.fonts.ready);
    await result.evaluate(el => el.scrollIntoView({behavior:'instant',block:'center'}));
    assert.ok(await result.evaluate(el => el.scrollWidth <= el.clientWidth+1 && document.documentElement.scrollWidth <= innerWidth+1));
    if (out) await page.screenshot({path:path.join(out,'KRT14-'+width+'.png')});

    const chip = await download(page,'Download peaks','chip');
    assert.equal(chip.length, peaks.rows.length);
    for (const [i,p] of peaks.rows.entries()) {
        matches(chip[i], {...gene,...region,study:source.study, GEO_accession:source.replicates[0], catalog_key:source.id,
            start0:p.start0,end0_exclusive:p.end0,peak_name:p.name,native_caller_signal:p.signal_value,
            overlaps_TSS_range:p.start0<region.TSS_range_end0_exclusive && p.end0>region.TSS_range_start0,
            caller_score:p.caller_score,summit0:p.summit0,minus_log10_p:p.minus_log10_p,minus_log10_q:p.minus_log10_q,
            assay:source.assay,target:source.target,peak_type:peaks.peak_type,peak_set:'archive',
            release:catalog.archive,QC:catalog.summary.public_status});
    }
    // Distinct summits share this interval and both must survive the download.
    assert.equal(chip[1].start0, chip[2].start0);
    assert.equal(chip[1].end0_exclusive, chip[2].end0_exclusive);
    assert.notEqual(chip[1].summit0, chip[2].summit0);
    const summary = await download(page,'Download evidence TSV','gene-evidence');
    for (const field of ['signal_value','caller_score','summit0','minus_log10_p','minus_log10_q']) {
        const entry = summary.find(row => row.metric === 'H3K27ac_selected_' + field);
        matches(entry, {assay:'chip',gene_id:gene.gene_id,catalog_key:experiment,GEO_accession:'GSM1666386',
            start0:selected.start0,end0_exclusive:selected.end0,value:selected[field],state:'available'});
        assert.ok(entry.unit && entry.notes.includes(selected.name) && entry.notes.includes(catalog.archive) && entry.notes.includes('HOLD'));
    }
    const elements = await download(page,'Download cCREs','atac');
    assert.equal(elements.length,atac.rows.length);
    const lib = atac.libraries[0];
    matches(summary.find(r => r.metric==='library_cCRE_insertions'),{value:lib.ccre_insertions});
    for (const [i,row] of atac.rows.entries()) {
        matches(elements[i],{...gene,...region,catalog_key:'GSM9338143',GEO_accession:'GSM9338144',
            element:row.element,insertions:row.insertions[0],per_million_cCRE_insertions:row.per_million_ccre_insertions[0],
            library_cCRE_insertions:lib.ccre_insertions,indexed_nuclei:lib.nuclei});
        assert.ok(Math.abs(+elements[i].per_million_cCRE_insertions-row.insertions[0]*1e6/lib.ccre_insertions) <= 1e-6);
    }
    const cpg = await download(page,'Download CpGs','wgbs');
    assert.equal(cpg.length,sites.total);
    for (const [i,row] of sites.rows.entries()) {
        matches(cpg[i], {...gene,...region,window_start0:41585894,window_end0_exclusive:41587895,
            GEO_accession:'GSM3633635',start0:row.start0,end0_exclusive:row.end0,m:row.m,u:row.u,depth:row.depth,
            beta:row.m/(row.m+row.u),min_depth:5,counting_method:'corrected strand-collapsed reference C anchors'});
    }
    const spots = await download(page,'Download spots','spatial');
    assert.equal(spots.length,expression.total_spots);
    const detected = new Map(expression.values.map(([i,n,v]) => [i,[n,v]]));
    for (const [i,spot] of slide.spots.entries()) {
        const [count,signal] = detected.get(i) || [0,0];
        matches(spots[i], {...gene, catalog_key:'SSC1',GEO_accession:'GSM9338171',spot_number:i+1,
            barcode:spot.barcode, panel_UMIs:spot.panel_umi,gene_UMIs:count,log1p_per_10000_panel_UMIs:signal,
            platform:'Visium',panel:slide.slide.panel});
    }
    console.log('PASS', width, 'KRT14 gene summary and 15 peaks, 27 cCREs, 46 CpGs and 737 spots match the public responses.');
    return {peaks, atac, sites};
}

// Replay two interval pages locally after the real staged run. No live routes are changed.
async function stagingChecks(page, {peaks, atac, sites}) {
    const rows = Array.from({length:82}, (_,i) => ({
        ...peaks.rows[0], name:'peak_' + String(i+1).padStart(7,'0'), signal_value:i ? null : 0,
        caller_score:i ? null : 0, summit0:i ? null : peaks.rows[0].start0,
        minus_log10_p:i ? null : 0, minus_log10_q:i ? null : 0
    }));
    let fault = 'summit';
    await page.route('**/api/**', request => {
        const u = new URL(request.request().url());
        if (u.pathname === '/api/review/chromatin/interval') {
            const offset = Number(u.searchParams.get('offset'));
            const part = structuredClone(rows.slice(offset,offset+80));
            if (offset === 80 && fault === 'summit') part[0].summit0 = part[0].end0;
            if (offset === 80 && fault === 'duplicate') part[0] = rows[0];
            return request.fulfill({json:{...peaks, rows:part, offset, next_offset:offset ? null : 80}});
        }
        if (u.pathname === '/api/review/atac/interval') {
            const changed = structuredClone(atac);
            changed.rows[0].per_million_ccre_insertions[0]++;
            return request.fulfill({json:changed});
        }
        if (u.pathname === '/api/review/wgbs/analysis') {
            const changed = structuredClone(sites);
            changed.rows[0].beta = 0;
            return request.fulfill({json:changed});
        }
        return request.fulfill({status:404, json:{}});
    });
    await page.locator('[data-cross-omics-search] button').click();
    const retry = page.locator('#cross-chip-status button');
    const peakDownload = page.getByRole('button',{name:'Download peaks',exact:true});
    for (const next of ['duplicate','none']) {
        await retry.waitFor({timeout:10000});
        assert.equal(await peakDownload.count(),0);
        fault = next;
        await retry.click();
    }
    const records = await download(page,'Download peaks','chip');
    assert.equal(records.length,82);
    matches(records[0], {native_caller_signal:0,caller_score:0,summit0:rows[0].summit0,minus_log10_p:0,minus_log10_q:0});
    matches(records[81], {native_caller_signal:'',caller_score:'',summit0:'',minus_log10_p:'',minus_log10_q:''});
    for (const key of ['atac','wgbs']) {
        await page.locator('#cross-'+key+'-status button').waitFor({timeout:10000});
        assert.equal(await page.locator('#cross-'+key+'-result .cross-save').count(),0);
    }
    console.log('PASS staged retry, malformed summit, duplicate page entry, missing versus zero and inconsistent denominators.');
}

(async () => {
    if (out) fs.mkdirSync(out,{recursive:true});
    const browser = await chromium.launch({headless:true, executablePath:process.env.CHROME_PATH || undefined});
    try {
        for (const width of [1440,390,320]) {
            const page = await browser.newPage({viewport:{width,height:930},hasTouch:width<600,isMobile:width<600,
                serviceWorkers:'block',locale:'en-US'});
            page.setDefaultTimeout(100000);
            const errors = [];
            page.on('pageerror', e => errors.push(e.message));
            if (stage) await page.route('**/*', request => {
                const u = new URL(request.request().url());
                if (u.origin !== host || request.request().method() !== 'GET') return request.abort();
                if (u.pathname !== route && u.pathname !== script) return request.continue();
                return request.fulfill({path:path.join(stage,u.pathname === route ? route+'index.html' : script)});
            });
            try {
                const data = await results(page,width);
                if (stage && width===1440) await stagingChecks(page,data);
                assert.deepEqual(errors,[]);
            } finally { await page.close(); }
        }
    } finally { await browser.close(); }
})().catch(e => {console.error(e); process.exitCode=1;});
