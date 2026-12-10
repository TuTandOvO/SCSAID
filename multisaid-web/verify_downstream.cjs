'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {chromium} = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');

async function capture(app,name) {
    if(!process.env.DOWNSTREAM_QA_DIR) return;
    await fs.mkdir(process.env.DOWNSTREAM_QA_DIR,{recursive:true});
    const chart=app.locator('figure').last();
    await chart.screenshot({path:path.join(process.env.DOWNSTREAM_QA_DIR,name+'.png')});
}

const atacRoute = '/assays/accessibility/';
const panelSections = {
    differential:'differential', annotation:'regions', motif:'enrichment', pathway:'enrichment',
    profile:'landscape', activity:'genes', markers:'markers', paired:'genes'
};

async function atacSamples(page,origin) {
    const rows = [];
    let offset = 0;
    do {
        const response = await page.request.get(origin+'/api/inventory/atac/datasets?offset='+offset);
        assert.equal(response.status(),200);
        const data = await response.json();
        rows.push(...data.rows);
        offset = data.next_offset;
    } while (offset != null);
    return rows;
}

async function verifyAtacArchiveLibraries(page,origin) {
    const list=page.locator('details[data-atac-archive-libraries]');
    for(const [study,count] of [['GSE227783',2],['GSE277165',5]]) {
        const url=new URL(atacRoute,origin);
        url.search=new URLSearchParams({analysis:'downstream',study,tab:'motif'});
        await page.goto(url.href);
        await list.locator('a[data-archive-library]').first().waitFor();
        assert.ok(await list.evaluate(e=>e.open),'Archive chooser expanded for '+study);
        assert.equal(await list.locator('a[data-archive-library]').count(),count);
        if(study!=='GSE227783') continue;
        const library='GSM7108145';
        const native=[];
        const trackNative=request=>{
            if(/\/api\/(?:inventory\/atac\/detail|atac\/matrix)(?:\?|$)/.test(request.url())) native.push(request.url());
        };
        page.on('request',trackNative);
        try {
            await list.locator('a[data-archive-library="'+library+'"]').click();
            const nav=page.getByRole('navigation',{name:'Sample analyses'});
            await nav.waitFor();
            assert.equal(new URL(page.url()).searchParams.get('archiveLibrary'),library);
            assert.equal(new URL(page.url()).hash,'#downstream-motif');
            assert.deepEqual(await nav.locator('a').evaluateAll(links=>links.map(a=>a.hash)),['#overview','#regions','#enrichment']);
            assert.equal(await page.locator('#genome,#clustering,#matrix,.mi-content canvas').count(),0);
            assert.equal(await page.locator('[data-downstream-panel]').count(),2);
            for(const kind of ['motif','annotation']) {
                const result=page.locator('[data-downstream-panel="'+kind+'"]');
                await result.scrollIntoViewIfNeeded();
                await result.locator('tbody tr').first().waitFor();
                const keys=await result.getByLabel('Library or fitted contrast').locator('option').evaluateAll(opts=>opts.map(o=>o.value));
                assert.deepEqual(keys,[library]);
                assert.match(await result.innerText(),/HOLD/);
                assert.equal(await result.getByRole('link',{name:/View (?:interval|locus|region)/i}).count(),0);
            }
            assert.deepEqual(native,[]);
        } finally {page.off('request',trackNative);}
    }
}

async function verifyAtacNavigation(page,origin,samples) {
    await verifyAtacArchiveLibraries(page,origin);
    const catalog = page.locator('[data-atac-browser] .assay-demo-catalog');
    await page.goto(origin+atacRoute+'?analysis=downstream&study=GSE312129&tab=differential');
    await catalog.getByRole('heading',{name:'Browse ATAC-seq Datasets'}).waitFor();
    assert.equal(await catalog.locator('select[name=study]').inputValue(),'GSE312129');
    assert.equal(await page.locator('.ds-tabs, .ds-workspace').count(),0);
    assert.match(await catalog.locator('.catalog-status').innerText(),/14 samples/);
    const choice=catalog.getByRole('link',{name:/View details for /}).first();
    const chosenId=new URL(await choice.getAttribute('href'),origin).searchParams.get('dataset');
    await choice.click();
    const fromCatalog=page.locator('#differential [data-downstream-panel=differential]');
    await fromCatalog.waitFor();
    assert.equal(new URL(page.url()).searchParams.get('dataset'),chosenId);
    assert.equal(new URL(page.url()).hash,'#downstream-differential');

    const missing = new URL(atacRoute,origin);
    missing.search = new URLSearchParams({analysis:'downstream',study:'GSE312129',dataset:'human:GSE312129:UNKNOWN',tab:'motif'});
    await page.goto(missing.href);
    await page.locator('[data-atac-browser]').getByText('This dataset could not be opened.',{exact:false}).waitFor();
    assert.equal(await page.locator('[data-downstream-panel],.mi-hero').count(),0);

    const unpaired = samples.find(s=>s.study==='GSE140203');
    const sampleUrl = new URL(atacRoute,origin);
    sampleUrl.searchParams.set('dataset',unpaired.id);
    sampleUrl.hash='differential';
    await page.goto(sampleUrl.href);
    const nav = page.getByRole('navigation',{name:'Sample analyses'});
    await nav.waitFor();
    assert.equal(await nav.locator('a[href="#paired"]').count(),0);
    assert.equal(await page.locator('[data-downstream-panel=paired]').count(),0);
    const diff=page.locator('[data-downstream-panel=differential]');
    await diff.scrollIntoViewIfNeeded();
    await diff.getByText(/No .*comparison|No .*contrast/i).first().waitFor();
    assert.equal(await diff.getByLabel('Fitted model').count(),0);

    const recalledAccession='GSM9244046';
    const recalled=samples.find(r=>r.study==='GSE308361' && r.sample.startsWith(recalledAccession+'_'));
    assert.ok(recalled);
    sampleUrl.searchParams.set('dataset',recalled.id);
    sampleUrl.hash='downstream-motif';
    await page.goto(sampleUrl.href);
    const recalledMotif=page.locator('#enrichment [data-downstream-panel=motif]');
    const peakSource=recalledMotif.getByLabel('Library or fitted contrast');
    await peakSource.waitFor();
    assert.equal(await peakSource.inputValue(),recalledAccession+'_recall');
    const libraryKeys=await peakSource.locator('option').evaluateAll(opts=>opts.map(o=>o.value).filter(v=>v.startsWith('GSM')));
    assert.deepEqual(libraryKeys,[recalledAccession+'_recall']);
    await recalledMotif.locator('tbody tr').first().waitFor();
    assert.match(await recalledMotif.innerText(),/re[- ]?called peaks|re[- ]?called peak set|re[- ]?calling/i);

    for(const sample of samples.filter(s=>s.study==='GSE312129').slice(0,2)) {
        sampleUrl.searchParams.set('dataset',sample.id);
        sampleUrl.hash='landscape';
        await page.goto(sampleUrl.href);
        const profile=page.locator('#landscape [data-downstream-panel=profile]');
        await profile.scrollIntoViewIfNeeded();
        await profile.getByRole('img',{name:'TSS signal profile'}).waitFor();
        assert.equal(await profile.getByLabel('Source library').inputValue(),sample.sample);
        await nav.getByRole('link',{name:/Functional Enrichment/i}).click();
        const motif=page.locator('#enrichment [data-downstream-panel=motif]');
        await motif.scrollIntoViewIfNeeded();
        const key=motif.getByLabel('Library or fitted contrast');
        await key.waitFor();
        const options=await key.locator('option').evaluateAll(items=>items.map(o=>o.value));
        assert.ok(options.includes(sample.sample));
        assert.ok(options.every(o=>o===sample.sample || o.startsWith(sample.study+'_')));
        assert.equal(new URL(page.url()).searchParams.get('dataset'),sample.id);
        assert.equal(await page.locator('.ds-tabs').count(),0);
        assert.equal(await nav.locator('a').count(),11);
        for (const [name,section] of Object.entries(panelSections)) {
            assert.equal(await page.locator('#'+section+' [data-downstream-panel="'+name+'"]').count(),1,name);
        }
        const navOrder=[];
        for (const [name, sections] of [
            ['Data exploration',['overview','genome','matrix','cells','clustering']],
            ['Downstream analysis',['landscape','regions','markers','differential','genes','enrichment']]
        ]) {
            const group=nav.getByRole('group',{name,exact:true});
            await group.getByRole('heading',{name,exact:true}).waitFor();
            const ids=await group.getByRole('link').evaluateAll(links=>links.map(a=>a.hash.slice(1)));
            assert.deepEqual(ids,sections);
            navOrder.push(...ids);
        }
        assert.ok((await nav.getByRole('link').allTextContents()).every(name=>!name.includes('Downstream analysis')));
        const bodyOrder=await page.locator('[data-atac-browser] :is(.mi-hero,.atac-panel)[id]').evaluateAll(nodes=>nodes.map(n=>n.id));
        assert.deepEqual(bodyOrder,navOrder);
        await page.locator('#clustering canvas').waitFor({state:'attached'});
    }
    await page.setViewportSize({width:390,height:844});
    await nav.getByRole('link',{name:/Accessibility Landscape/}).click();
    const chart=page.locator('#landscape').getByRole('img',{name:'TSS signal profile'});
    await chart.scrollIntoViewIfNeeded();
    await chart.waitFor();
    await page.waitForFunction(()=>{
        const nav=document.querySelector('.mi-index nav');
        const active=nav.querySelector('a[aria-current="location"]');
        if(active?.hash!=='#landscape') return false;
        const item=active.getBoundingClientRect(), bounds=nav.getBoundingClientRect();
        return item.left>=bounds.left-1 && item.right<=bounds.right+1;
    });
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'ATAC mobile navigation overflow');
    await page.setViewportSize({width:1360,height:900});
}

async function verifyAtacPresentation(page,origin,catalog) {
    const url=new URL(atacRoute,origin);
    url.searchParams.set('dataset','human:GSE312129:GSM9338143');
    url.searchParams.set('contrast','GSE312129_whole_main');
    url.hash='downstream-differential';
    await page.goto(url.href);
    const diff=page.locator('#downstream-differential');
    await diff.locator('tbody tr').first().waitFor();
    const note=await diff.innerText();
    assert.match(note,/systemic sclerosis/i);
    assert.match(note,/candidate fibroblast/i);
    assert.doesNotMatch(note,/\p{Script=Han}/u);

    const go=catalog.enrichment.find(r=>r.key==='GSE312129_fibro_adjusted' && r.feature==='GO_nearest50k' && r.direction==='down');
    assert.ok(go?.available);
    await page.getByRole('link',{name:'Functional Enrichment',exact:true}).click();
    const pathway=page.locator('#downstream-pathway');
    await pathway.getByLabel('Library or fitted contrast').selectOption(go.key);
    await pathway.getByLabel('Analysis result').selectOption(go.id);
    const term='GOBP_POSITIVE_REGULATION_OF_AUTOPHAGY';
    const source='https://www.gsea-msigdb.org/gsea/msigdb/human/geneset/'+term;
    const link=pathway.locator('a[href="'+source+'"]');
    await link.waitFor();
    assert.equal(await link.innerText(),'MSigDB');
    for (const width of [1440,390]) {
        await page.setViewportSize({width,height:900});
        const overlaps=await pathway.locator('tbody td').evaluateAll(cells=>cells.flatMap(td=>{
            const range=document.createRange();
            range.selectNodeContents(td);
            const cell=td.getBoundingClientRect();
            return [...range.getClientRects()].some(r=>r.width && (r.left<cell.left-1 || r.right>cell.right+1))
                ? [td.cellIndex] : [];
        }));
        assert.deepEqual(overlaps,[],'Content outside enrichment cells at '+width+'px');
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    }
    await page.setViewportSize({width:1360,height:900});
}

async function verifyStudy(page, origin, module) {
    const route = module === 'ATAC' ? '/assays/accessibility/' : '/assays/chromatin/';
    const query = (name, params = {}) => '/api/downstream/' + name + '?' + new URLSearchParams({module, ...params});
    const api = async (name, params) => {
        const response = await page.request.get(origin + query(name, params));
        assert.equal(response.status(),200,'API '+name);
        return response.json();
    };
    const catalog = await api('catalog');
    for (const model of catalog.contrasts) assert.doesNotMatch(model.restriction,/\p{Script=Han}/u,model.id);
    const target = catalog.contrasts.find(r => r.status==='exploratory');
    assert.ok(target, 'No archived exploratory contrast in '+module);
    const samples = module==='ATAC' ? await atacSamples(page,origin) : [];
    const findSample = (study,key) => {
        const options = samples.filter(r=>r.study===study);
        const native = catalog.enrichment.find(r=>r.kind==='annotation' && r.study===study && r.key===key && r.dataset_id);
        const sample = options.find(r=>r.id===native?.dataset_id || r.sample===key)
            || (key===study && options.length===1 ? options[0] : undefined);
        assert.ok(sample,'Missing ATAC inventory mapping for '+study+' / '+key);
        return sample;
    };
    const url = new URL(route,origin);
    url.search = new URLSearchParams({analysis:'downstream',study:target.study,contrast:target.id});
    if(module==='ATAC') {
        await verifyAtacNavigation(page,origin,samples);
        await verifyAtacPresentation(page,origin,catalog);
        url.searchParams.set('dataset',samples.find(r=>r.study===target.study).id);
        url.searchParams.set('tab','differential');
    }
    await page.goto(url.href);
    const workspace=page.locator('.ds-workspace');
    async function panel(tab,title,{study,library}={}) {
        if(module==='Histone') {
            if(study) await workspace.getByLabel('Study',{exact:true}).selectOption(study);
            if(title) await workspace.getByRole('button',{name:title,exact:true}).click();
            return workspace;
        }
        if(study) {
            const sample=library ? findSample(study,library) : samples.find(r=>r.study===study);
            assert.ok(sample,'Missing ATAC sample in '+study);
            const direct=new URL(atacRoute,origin);
            direct.searchParams.set('dataset',sample.id);
            direct.hash='downstream-'+tab;
            await page.goto(direct.href);
        }
        const current=page.locator('#'+panelSections[tab]+' [data-downstream-panel="'+tab+'"]');
        await current.scrollIntoViewIfNeeded();
        return current;
    }
    let app=await panel('differential');
    if(module==='Histone') await app.getByRole('heading',{name:'Differential analysis',exact:true}).waitFor();
    else {
        assert.equal(new URL(page.url()).hash,'#downstream-differential');
        assert.equal(new URL(page.url()).searchParams.get('dataset'),url.searchParams.get('dataset'));
    }
    const view=app.getByLabel('View',{exact:true});
    const table=app.locator('tbody tr').first();
    await table.waitFor();
    const expected=await api('differential',{contrast:target.id,limit:1,view:'table',sort:'fdr',order:'asc'});
    const row=expected.rows[0];
    assert.equal(await table.locator('td').first().textContent(),row.region);
    await app.getByLabel('Exact search').fill(row.region);
    await app.getByRole('button',{name:'Apply',exact:true}).click();
    await app.getByText('1–1 of 1',{exact:true}).waitFor();
    const downloadPromise=page.waitForEvent('download');
    await app.getByRole('link',{name:'Download filtered TSV'}).click();
    const download=await downloadPromise;
    const data=await fs.readFile(await download.path(),'utf8');
    assert.match(data,/logFC/);
    assert.ok(data.includes(row.region));
    assert.equal(data.trim().split('\n').length,2);
    await app.getByLabel('Exact search').fill('');
    await view.selectOption('volcano');
    await app.getByRole('img',{name:'Volcano plot'}).waitFor();
    await view.selectOption('MA');
    await app.getByRole('img',{name:'MA plot'}).waitFor();
    await view.selectOption('heatmap');
    await app.getByRole('img',{name:'Differential heatmap'}).waitFor();
    await view.selectOption('design');
    await app.getByRole('columnheader',{name:'Library / sample'}).waitFor();
    app=await panel('profile','TSS profiles');
    await app.getByRole('img',{name:'TSS signal profile'}).waitFor();
    const fig=page.waitForEvent('download');
    await app.getByRole('button',{name:'PNG',exact:true}).click();
    const png=await fs.readFile(await (await fig).path());
    assert.equal(png.subarray(1,4).toString(),'PNG');
    const profile=module==='ATAC'?catalog.profiles.find(r=>r.library==='GSM9338143'):catalog.profiles.find(r=>r.library==='GSM7074769');
    if(profile) {
        app=await panel('profile','TSS profiles',profile);
        if(module==='Histone') await app.getByLabel('Source library').selectOption(profile.library);
        else assert.equal(await app.getByLabel('Source library').inputValue(),profile.library);
        await app.getByLabel('Custom genes').fill('ACTB,KRT14');
        await app.getByLabel('Upstream (bp)').selectOption('1000');
        await app.getByLabel('Downstream (bp)').selectOption('2000');
        await app.getByLabel('View',{exact:true}).selectOption('heat');
        await app.getByRole('button',{name:'Show profile'}).click();
        await app.getByRole('img',{name:'TSS signal heatmap',exact:true}).waitFor();
        await app.getByRole('img',{name:'TSS signal heatmap'}).locator('text').filter({hasText:'ACTB'}).waitFor();
        await app.getByLabel('Custom genes').fill('');
        await app.getByRole('button',{name:'Show profile'}).click();
        const geneBins=app.getByRole('img',{name:'TSS signal heatmap'}).locator('text').filter({hasText:/^Genes /});
        await geneBins.first().waitFor();
        assert.equal(await geneBins.count(),40);
        await capture(app,module+'-aggregate-TSS-heatmap');
    }
    if(module==='ATAC') {
        const entry=catalog.cell_libraries.find(r=>r.library==='GSE254758');
        assert.ok(entry);
        app=await panel('activity','Gene activity',entry);
        assert.equal(await app.getByLabel('ATAC library').inputValue(),entry.library);
        await app.getByLabel('Genes (up to 6, comma-separated)').fill('ACTB');
        for(const [which,name] of [['umap','ACTB activity by cell'],['violin','ACTB activity by cluster'],['heatmap','Cluster mean gene activity']]){
            await app.getByLabel('View',{exact:true}).selectOption(which);
            await app.getByRole('button',{name:'Show activity',exact:true}).click();
            await app.getByRole('img',{name,exact:true}).waitFor();
        }
        app=await panel('markers','Cluster marker peaks');
        assert.equal(await app.getByLabel('ATAC library').inputValue(),entry.library);
        await app.getByRole('columnheader',{name:'peak row',exact:true}).waitFor();
        const markers=await api('markers',{library:entry.library,cluster:'0',fdr:'.05',limit:1});
        assert.equal((await app.locator('tbody tr').first().locator('td').first().textContent()).replaceAll(',',''),String(markers.rows[0].peak_row));
        await app.getByRole('button',{name:'View peak UMAP'}).first().click();
        await app.getByRole('img',{name:/peak counts by cell/}).waitFor();
        await app.getByLabel('View',{exact:true}).selectOption('heatmap');
        await app.getByRole('img',{name:'Marker detection by library cluster',exact:true}).waitFor();
        await capture(app,'ATAC-marker-heatmap');
        if(catalog.paired_links?.study) {
            app=await panel('paired','Paired RNA and ATAC',catalog.paired_links);
            await app.getByRole('button',{name:'View donor plot'}).first().click();
            const graph=app.getByRole('img',{name:/donor association$/});
            await graph.waitFor();
            const samples=app.locator('tbody').last().locator('tr');
            assert.equal(await graph.locator('circle').count(),await samples.count());
            assert.ok(await samples.count()>=4);
            await capture(app,'ATAC-paired-donor-association');
            const dl=page.waitForEvent('download');
            await app.getByRole('link',{name:'Download filtered TSV'}).click();
            const pairs=await fs.readFile(await (await dl).path(),'utf-8');
            assert.ok(pairs.includes('loo_min'));
            assert.equal(pairs.trimEnd().split('\n').length-1,catalog.paired_links.region_count,'Full filtered pair list in TSV');
        }


    } else {
        await app.getByLabel('Study',{exact:true}).selectOption('GSE226425');
        await app.getByRole('button',{name:'Peak-set overlap',exact:true}).click();
        await app.getByRole('img',{name:'Peak coverage UpSet plot',exact:true}).waitFor();
        await capture(app,'Histone-overlap-UpSet');
        await app.getByLabel('View',{exact:true}).selectOption('venn');
        await app.getByRole('img',{name:'Peak coverage Venn diagram',exact:true}).waitFor();
        await app.getByLabel('View',{exact:true}).selectOption('jaccard');
        await app.getByRole('img',{name:'Base-pair Jaccard similarity',exact:true}).waitFor();
        await app.getByLabel('View',{exact:true}).selectOption('table');
        await app.getByLabel('Exact membership').selectOption('3');
        const interval=app.getByRole('link',{name:'View interval'}).first();
        await interval.waitFor();
        const linked=new URL(await interval.getAttribute('href'));
        assert.ok(linked.searchParams.get('dataset').startsWith('EXP__'));
        assert.ok(+linked.searchParams.get('end')>+linked.searchParams.get('start'));
        const shared=await app.locator('tbody').last().locator('tr').first().locator('td').nth(4).textContent();
        assert.equal(shared,'1 & 2');
        if(catalog.histone_regions?.length) {
            const first=catalog.histone_regions.find(r=>r.library==='GSM3020119');
            assert.ok(first);
            await app.getByLabel('Study',{exact:true}).selectOption(first.study);
            await app.getByRole('button',{name:'TES, gene body & regions',exact:true}).click();
            await app.getByLabel('Sample',{exact:true}).selectOption(first.library);
            await app.getByRole('img',{name:'TES signal profile',exact:true}).waitFor();
            await app.getByLabel('Alignment').selectOption('body');
            await app.getByLabel('View',{exact:true}).selectOption('heatmap');
            await app.getByRole('img',{name:'Gene-body signal heatmap',exact:true}).waitFor();
            await app.getByLabel('Alignment').selectOption('region');
            await app.getByRole('img',{name:'Regional signal heatmap',exact:true}).waitFor();
            await capture(app,'Histone-regional-signal');
            const downloaded=page.waitForEvent('download');
            await app.getByRole('link',{name:'Download selected signal TSV'}).click();
            assert.ok((await fs.stat(await (await downloaded).path())).size>80);
            const partner=catalog.histone_regions.find(r=>r.study===first.study&&r.build===first.build&&r.assay===first.assay&&r.target!==first.target);
            if(partner) {
                await app.getByLabel('Compare with').selectOption(partner.library);
                await app.getByRole('button',{name:'Show signal'}).click();
                await app.getByRole('heading',{name:partner.target,exact:true}).waitFor();
                assert.equal(await app.getByRole('img',{name:'Regional signal heatmap',exact:true}).count(),2);
            }

        }

    }
    for (const [kind,title] of [['pathway','Functional enrichment'],['motif','Motif enrichment'],['annotation','Peak annotation']]) {
        const candidates=catalog.enrichment.filter(x=>x.kind===kind && x.available && x.rows>0);
        const e=candidates.find(x=>x.collection==='Reactome')||candidates[0];
        if(!e && module==='Histone' && kind==='annotation'){
            await app.getByLabel('Study',{exact:true}).selectOption('GSE111009');
            await app.getByRole('button',{name:title,exact:true}).click();
            const link=app.locator('section ul a').first();
            const target=new URL(await link.getAttribute('href'));
            assert.equal(target.hash,'#regions');
            assert.ok(target.searchParams.get('dataset').startsWith('EXP__'));
            console.log('Histone native annotation sample links verified');
            continue;
        }
        if(!e) {console.log(module,kind,'no staged rows');continue;}
        const library = catalog.profiles.find(r=>r.study===e.study && r.library===e.key)?.library;
        app=await panel(kind,title,{study:e.study,library});
        const key=app.getByLabel('Library or fitted contrast');
        if(await key.inputValue()!==e.key) await key.selectOption(e.key);
        const result=app.getByLabel('Analysis result');
        if(await result.inputValue()!==e.id) await result.selectOption(e.id);
        await app.locator('tbody tr').first().waitFor();
        if(kind==='motif' && e.has_logos) {
            await app.getByRole('button',{name:'View logo'}).first().click();
            await app.getByRole('img',{name:/logo/i}).waitFor();
        }
        if(kind==='annotation') {
            await app.getByLabel('View',{exact:true}).selectOption('summary');
            await app.getByRole('img',{name:'Genomic feature distribution',exact:true}).waitFor();
            await capture(app,module+'-native-annotation');
        } else {
            await app.getByLabel('View',{exact:true}).selectOption('dot');
            await app.getByRole('img',{name:title+' · current page',exact:true}).waitFor();
        }
    }
    await page.setViewportSize({width:390,height:844});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Mobile viewport overflow');
    if(process.env.DOWNSTREAM_QA_DIR) {
        await fs.mkdir(process.env.DOWNSTREAM_QA_DIR,{recursive:true});
        await page.screenshot({path:path.join(process.env.DOWNSTREAM_QA_DIR,module+'-mobile.png')});
    }
    await page.setViewportSize({width:1360,height:900});
    console.log(module, target.id, 'real TSV row, MA/volcano/heatmap, sample design, TSS/PNG and available enrichment views passed');
}

(async()=>{
    const origin=process.argv[2];
    if(!origin) throw Error('Usage: node verify_downstream.cjs http://127.0.0.1:PORT');
    const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH || undefined});
    try {
        const page=await browser.newPage({viewport:{width:1360,height:900}});
        const pageErrors=[];page.on('pageerror',e=>pageErrors.push(e.message));
        for (const module of ['ATAC','Histone']) await verifyStudy(page,origin,module);
        assert.deepEqual(pageErrors,[]);
    } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
