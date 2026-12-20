'use strict';
const assert = require('node:assert/strict');
const {chromium} = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
const path = require('node:path');
const fs = require('node:fs');

const experiment = 'EXP__human__CHIP__H3K27ac__GSE111009__GSE111009_H3K27ac_Skin_Fibroblas__f29fec1a8d';
const fmt = new Intl.NumberFormat('en-US',{maximumFractionDigits:5});
const readRow = row => row.locator('td').allTextContents();

async function verify() {
    const origin = new URL(process.argv[2] || 'http://127.0.0.1:8791');
    assert.ok(origin.hostname === '127.0.0.1' || origin.origin === 'https://skin-multisaid.com');
    const screenshots = process.argv[3];
    const browser = await chromium.launch({executablePath:process.env.CHROME_PATH || undefined});
    try {
        const page = await browser.newPage({viewport:{width:1440,height:950},locale:'en-US'});
        const exceptions=[];
        page.on('pageerror',error=>exceptions.push(error.message));
        const url = new URL('/assays/chromatin/',origin);
        url.searchParams.set('dataset',experiment);
        url.hash='genome';
        const archive=page.waitForResponse(response=>{
            const u=new URL(response.url());
            return u.pathname==='/api/review/chromatin/interval' && u.searchParams.get('experiment')===experiment &&
                u.searchParams.get('start')==='825683' && !u.searchParams.has('peak_set');
        });
        await page.goto(url.href);
        const peaks = page.getByRole('table',{name:'Native peak calls',exact:true});
        await peaks.waitFor({timeout:30000});
        assert.deepEqual((await readRow(peaks.locator('tbody tr').first())).slice(0,5),
            ['peak_0000001','826,683','827,573','827,114','6.19777']);
        const raw=await (await archive).json();
        assert.equal(await peaks.locator('th').last().textContent(),'Caller score');
        assert.equal(await peaks.locator('tbody tr').first().locator('td').last().textContent(),fmt.format(raw.rows[0].caller_score));
        const [file]=await Promise.all([page.waitForEvent('download'),page.getByText('Download this page (TSV)',{exact:true}).click()]);
        const [columns,...records]=fs.readFileSync(await file.path(),'utf8').trimEnd().split('\n').map(line=>line.split('\t'));
        assert.equal(records.length,raw.rows.length);
        for(const [i,row] of raw.rows.entries()){
            const fields=Object.fromEntries(columns.map((k,j)=>[k,records[i][j]]));
            assert.equal(fields.experiment,experiment);
            assert.equal(fields.peak,row.name);
            for(const key of ['start0','end0','summit0','signal_value','minus_log10_p','minus_log10_q','caller_score'])
                assert.equal(fields[key],String(row[key]??'NA'));
        }
        const binsLabel = page.getByText('Inspect signal bins',{exact:true});
        await binsLabel.click({timeout:90000});
        const track = page.getByRole('table',{name:'CPM signal bins',exact:true});

        // Independent pyBigWig.values() on the release GSM3020119.CPM.bw. The query is
        // chr1:[825683,828573), separated into floor-defined bins. Zeros are covered.
        for (const [index,start,end,covered,mean] of [
            [0,825683,825713,30,.026221050694584847],
            [47,827097,827128,31,.6700932806537997],
            [71,827820,827850,30,0],
        ]) {
            const row=track.locator('tbody tr').nth(index);
            assert.deepEqual(await readRow(row),[start,end,covered,mean].map(n=>fmt.format(n)));
        }
        await binsLabel.click();
        if (screenshots) {
            await page.locator('#genome').scrollIntoViewIfNeeded();
            await page.screenshot({path:path.join(screenshots,'chromatin-public-window.png')});
        }
        const matrix=page.getByRole('table',{name:'Ranked consensus-region matrix'});
        assert.equal(await matrix.locator('tbody tr').count(),25);
        assert.match((await readRow(matrix.locator('tbody tr').first()))[0],/chr17:59,837,867–59,841,078/);
        const measurement=page.getByLabel('Measurement',{exact:true});
        await measurement.selectOption('count');
        assert.equal((await readRow(matrix.locator('tbody tr').first()))[1],'3,073');
        await measurement.selectOption('cpm');
        assert.equal((await readRow(matrix.locator('tbody tr').first()))[1],'89.53031');

        const genes=page.getByRole('table',{name:'Top promoter-associated genes'});
        await page.getByLabel('Find ranked gene').fill('RNVU1-28');
        assert.deepEqual((await readRow(genes.locator('tbody tr').first())).slice(1,7),
            ['RNVU1-28','ENSG00000277918','snRNA','-','25.2858','1']);
        await page.getByLabel('Find ranked gene').fill('');
        assert.equal((await readRow(page.getByRole('table',{name:'Annotated native peaks'}).locator('tbody tr').first()))[2],'LINC00115');
        const panel=page.locator('#differential');
        await panel.getByText(/No applicable reviewed comparison for GSE111009/).waitFor();
        assert.match(await panel.innerText(),/Scientific review · HOLD .*GSE111009 · H3K27ac · hg38/);
        assert.equal(await panel.getByRole('table').count(),0);
        assert.doesNotMatch(await page.locator('#enrichment').innerText(),/GO |KEGG|Functional enrichment/);
        assert.equal(await page.locator('#genome .epi-entry').count(),1);
        assert.equal((await readRow(page.getByRole('table',{name:'Archived sequence motif rankings'}).locator('tbody tr').first()))[1],'MA2328.1');

        await page.getByRole('button',{name:'Load TSS signals'}).click();
        await page.getByText('Inspect TSS values',{exact:true}).click({timeout:120000});
        const tss=page.getByRole('table',{name:'TSS-centered CPM'});
        // Archived GENCODE v50 one-base TSS positions and independent pyBigWig means.
        // Minus-strand intervals use tss0 + 1 as their right edge before reversing.
        assert.deepEqual(await readRow(tss.locator('tbody tr').nth(20)),
            [0,100,6,.7400161664187909,.12003404036164284,.605997097492218,1.126048765182495,.6715499378740788,
                0.5856031233072281,1.3308640342950822].map(n=>fmt.format(n)));
        await page.getByText('Inspect TSS values',{exact:true}).click();
        if (screenshots) {
            const fig=page.locator('#landscape article').filter({has:page.getByRole('heading',{name:'TSS-centered signal profile',exact:true})});
            await fig.screenshot({path:path.join(screenshots,'chromatin-tss.png')});
        }
        if (await page.locator('[data-chip-browser][data-chip-annotations]').count()) {
            await page.getByText('Browse all annotations in this interval',{exact:true}).click();
            const a=page.getByRole('table',{name:'Complete peak annotations in interval',exact:true});
            await a.waitFor();
            const first=await readRow(a.locator('tbody tr').first());
            assert.deepEqual(first.slice(1,4),['826,683','827,573','827,114']);
            assert.deepEqual(first.slice(5,9),['LINC00115','ENSG00000225880','-','874']);
            const search=page.getByLabel('Find annotated peak',{exact:true});
            await search.fill('NONEXISTENT-GENE-TEST');
            await page.getByRole('button',{name:'Search annotations',exact:true}).click();
            await page.getByRole('status').filter({hasText:'No matching annotated peak in this interval.'}).waitFor();
        }
        if (await page.locator('[data-chip-browser][data-chip-matrices]').count()) {
            await page.getByText('Browse all quantified regions',{exact:true}).click();
            const all=page.getByRole('table',{name:'Complete consensus-region matrix',exact:true});
            await all.waitFor({timeout:45000});
            assert.equal(await all.locator('tbody tr').count(),50);
            const first=await readRow(all.locator('tbody tr').first());
            await page.getByRole('button',{name:'Next regions',exact:true}).click();
            await page.locator('#matrix .chip-note').filter({hasText:'51–100 of'}).waitFor();
            assert.notDeepEqual(await readRow(all.locator('tbody tr').first()),first);
            const coords='chr17:59837867-59841078';
            await page.getByLabel('Filter regions by locus',{exact:true}).fill(coords);
            await page.locator('#matrix').getByRole('button',{name:'Apply filters'}).click();
            const row=all.locator('tbody tr').filter({has:page.getByRole('cell',{name:'89.53031',exact:true})});
            await row.waitFor();
            assert.ok((await readRow(row)).includes('3,073'));
            await page.getByText('Browse all quantified genes',{exact:true}).click();
            await page.getByLabel('Exact gene',{exact:true}).fill('ENSG00000277918');
            await page.locator('#genes').getByRole('button',{name:'Apply filters'}).click();
            const g=page.getByRole('table',{name:'Complete gene matrix',exact:true});
            await g.getByRole('cell',{name:'ENSG00000277918',exact:true}).waitFor();
            assert.deepEqual((await readRow(g.locator('tbody tr').first())).slice(0,2),['ENSG00000277918','RNVU1-28']);
            assert.equal((await readRow(g.locator('tbody tr').first()))[6],'25.2858');
        }
        const firstRegion=matrix.getByRole('button').first();
        await firstRegion.click();
        assert.equal(new URL(page.url()).hash,'#genome');
        assert.equal(await page.getByLabel('Gene or locus · GRCh38').inputValue(),'chr17:59837367-59841578');
        const locus=page.getByLabel('Gene or locus · GRCh38');
        await locus.fill('ENSG00000167186');
        await page.getByRole('button',{name:'View interval',exact:true}).click();
        await page.getByRole('status').filter({hasText:'COQ7 · ENSG00000167186'}).waitFor();
        assert.equal(await locus.inputValue(),'chr16:19067063-19082690');
        await locus.fill('NONEXISTENT-GENCODE-TEST');
        await page.getByRole('button',{name:'View interval',exact:true}).click();
        await page.getByRole('status').filter({hasText:'Gene symbol or Ensembl ID not found'}).waitFor();
        const bookmark=await page.getByRole('link',{name:'Link to this interval'}).getAttribute('href');
        const shared=new URL(bookmark);
        assert.equal(shared.searchParams.get('sample'),'GSM3020119');
        assert.equal(shared.searchParams.get('chrom'),'chr16');
        assert.equal(shared.hash,'#genome');
        await page.goto(shared.href);
        await page.reload();
        await page.getByText('Inspect signal bins',{exact:true}).waitFor({timeout:90000});
        assert.equal(await page.getByLabel('Gene or locus · GRCh38').inputValue(),'chr16:19067063-19082690');
        shared.searchParams.set('sample','GSM0000000');
        await page.goto(shared.href);
        await page.getByRole('status').filter({hasText:'linked library or interval is unavailable'}).waitFor();
        assert.equal(await page.locator('#genome .chip-chart').count(),0);
        for (const width of [390,320]) {
            await page.setViewportSize({width,height:840});
            assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth),
                'The analysis must not cause full-page horizontal overflow at '+width+'px.');
        }
        assert.deepEqual(exceptions,[]);
        console.log('PASS real GSM3020119 peak, measured zero and covered bigWig means, archive matrix and gene bindings, strand-aligned TSS profile, scientific result scopes, locus links.');
    } finally {
        await browser.close();
    }
}
verify().catch(error=>{console.error(error);process.exitCode=1;});
