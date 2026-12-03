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

async function verifyStudy(page, origin, module) {
    const route = module === 'ATAC' ? '/assays/accessibility/' : '/assays/chromatin/';
    const query = (name, params = {}) => '/api/downstream/' + name + '?' + new URLSearchParams({module, ...params});
    const api = async (name, params) => {
        const response = await page.request.get(origin + query(name, params));
        assert.equal(response.status(),200,'API '+name);
        return response.json();
    };
    const catalog = await api('catalog');
    const target = catalog.contrasts.find(r => r.status==='exploratory');
    assert.ok(target, 'No archived exploratory contrast in '+module);
    const url = new URL(route,origin);
    url.search = new URLSearchParams({analysis:'downstream',study:target.study,contrast:target.id});
    await page.goto(url.href);
    const app=page.locator('.ds-workspace');
    await app.getByRole('heading',{name:'Differential analysis',exact:true}).waitFor();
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
    await app.getByRole('button',{name:'TSS profiles',exact:true}).click();
    await app.getByRole('img',{name:'TSS signal profile'}).waitFor();
    const fig=page.waitForEvent('download');
    await app.getByRole('button',{name:'PNG',exact:true}).click();
    const png=await fs.readFile(await (await fig).path());
    assert.equal(png.subarray(1,4).toString(),'PNG');
    const profile=module==='ATAC'?catalog.profiles.find(r=>r.library==='GSM9338143'):catalog.profiles.find(r=>r.library==='GSM7074769');
    if(profile) {
        await app.getByLabel('Study',{exact:true}).selectOption(profile.study);
        await app.getByRole('button',{name:'TSS profiles',exact:true}).click();
        await app.getByLabel('Source library').selectOption(profile.library);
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
        await app.getByLabel('Study',{exact:true}).selectOption(entry.study);
        await app.getByRole('button',{name:'Gene activity',exact:true}).click();
        await app.getByLabel('ATAC library').selectOption(entry.library);
        await app.getByLabel('Genes (up to 6, comma-separated)').fill('ACTB');
        for(const [which,name] of [['umap','ACTB activity by cell'],['violin','ACTB activity by cluster'],['heatmap','Cluster mean gene activity']]){
            await app.getByLabel('View',{exact:true}).selectOption(which);
            await app.getByRole('button',{name:'Show activity',exact:true}).click();
            await app.getByRole('img',{name,exact:true}).waitFor();
        }
        await app.getByRole('button',{name:'Cluster marker peaks'}).click();
        await app.getByLabel('ATAC library').selectOption(entry.library);
        await app.getByRole('columnheader',{name:'peak row',exact:true}).waitFor();
        const markers=await api('markers',{library:entry.library,cluster:'0',fdr:'.05',limit:1});
        assert.equal((await app.locator('tbody tr').first().locator('td').first().textContent()).replaceAll(',',''),String(markers.rows[0].peak_row));
        await app.getByRole('button',{name:'View peak UMAP'}).first().click();
        await app.getByRole('img',{name:/peak counts by cell/}).waitFor();
        await app.getByLabel('View',{exact:true}).selectOption('heatmap');
        await app.getByRole('img',{name:'Marker detection by library cluster',exact:true}).waitFor();
        await capture(app,'ATAC-marker-heatmap');
        if(catalog.paired_links?.study) {
            await app.getByLabel('Study',{exact:true}).selectOption(catalog.paired_links.study);
            await app.getByRole('button',{name:'Paired RNA and ATAC',exact:true}).click();
            await app.getByRole('button',{name:'View donor plot'}).first().click();
            const graph=app.getByRole('img',{name:/donor association$/});
            await graph.waitFor();
            const samples=app.locator('tbody').last().locator('tr');
            assert.equal(await graph.locator('circle').count(),await samples.count());
            assert.ok(await samples.count()>=4);
            await capture(app,'ATAC-paired-donor-association');
            const dl=page.waitForEvent('download');
            await app.getByRole('link',{name:'Download filtered TSV'}).click();
            assert.ok((await fs.readFile(await (await dl).path(),'utf-8')).includes('loo_min'));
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
        await app.getByLabel('Study',{exact:true}).selectOption(e.study);
        await app.getByRole('button',{name:title,exact:true}).click();
        await app.getByLabel('Library or fitted contrast').selectOption(e.key);
        await app.getByLabel('Analysis result').selectOption(e.id);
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

