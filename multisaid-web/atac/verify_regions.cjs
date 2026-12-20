// node atac/verify_regions.cjs [public-root overlay ...] with playwright-core and CHROME_PATH.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require('playwright-core');
const origin = 'https://skin-multisaid.com';
const overlays = process.argv.slice(2);
const cases = [
    ['human:GSE312129:GSM9338143','COL1A2','237 / 5,299',1440],
    ['GSM5397136','Col1a2','538 / 1,601',390],
    ['GSM5696149','Col1a2','3,218 / 7,440',320],
    ['mouse:GSE189210:GSM5696149','Krt14','291 / 7,440',1440],
    ['GSM7108146','Col1a2','383 / 7,696',320],
    ['mouse:GSE227783:GSM7108146','Krt14','1,250 / 7,696',1440],
    ['human:GSE230842:GSM7244926','KRT14','3,255 / 16,863',1440],
    ['GSM7244926','COL1A2','49 / 16,863',320],
    ['GSM8539201','Col1a2','120 / 2,602',320],
    ['mouse:GSE278069:GSM8539201','Krt14','653 / 2,602',1440],
    ['GSM8539202','Col1a2','107 / 3,002',320],
    ['GSM8539203','Col1a2','158 / 1,534',320],
    ['mouse:GSE278069:GSM8539203','Vim','335 / 1,534',1440],
    ['GSM8539204','Vim','348 / 2,661',390],
    ['extra:GSM7108145','Krt14','3,367 / 6,454',320],
    ['extra:GSM7761852','Krt14','2,726 / 7,817',390],
    ['extra:GSM8515688','ACTB','213 / 1,151',1440],
    ['extra:GSM8515689','ACTB','580 / 9,708',1440],
    ['extra:GSM8515691','ACTB','329 / 3,885',390],
    ['extra:GSM8515692','ACTB','310 / 6,160',390],
    ['extra:GSM8515693','ACTB','243 / 5,880',1440],
    ['human:GSE308361:GSM9244046_SC3-38','ENSG00000241860','13 / 481',1440],
    ['human:GSE308361:GSM9244049_SC6-68','ENSG00000237491','165 / 1,615',320],
    ['human:GSE308361:GSM9244050_SC7-19','ENSG00000237491','62 / 848',320],
    ['human:GSE308361:GSM9244051_SC8-4R','ENSG00000237491','145 / 697',320]
];
// SHA-256 covers the first six columns of every data row in source order,
// with tab separators and single newlines. Pins come from the native API
// points or independently decoded, manifest-checked sparse columns.
const exportSources={
    GSM9338143:['GSE312129','V8_exploratory',4000,5299,'fc26936fb64787895b27cc25005d239278c907fee7576b9b254d9858b20b3b8f'],
    GSM9244046:['GSE308361','recalled_exploratory',481,481,'bf0bb76f397e847131836b038ce8555839eb4d0b0380a5b286e07c499799d05f'],
    GSM9244050:['GSE308361','recalled_exploratory',848,848,'d9d22a961f900a2fbb1771d5f4de0a52e1d3e182d6ec2b1e0c4a884864d99b8f'],
    GSM8515688:['GSE277165','extra_exploratory',1151,1151,'ac10c045a6cef51472ab9c438d36460ccdfa5b236cf1c98eb0dc7689658f195b'],
    GSM7244926:['GSE230842','atac-recovered-v1',16863,16863,'1e8a25b0949a2384dcf8593d099c30f41e8dd134dbd90b001824f48de1125e81']
};
const exportRows={
    'chr7:94367982-94368876':[4000,49,'1e69db129ce60da8d1ebc0b3d56019fa9334c58c602de49fb03b58d9fbdac834'],
    'chr7:94367982-94368876/Fibroblast':[708,21,'bcb9d8fa00f97873a7e81939bc8a6f882d88513faa6ef16039ac8e243bcb324a'],
    'chr1:181370-181563':[481,13,'ba9eabfec4b652c9fad7fb744f6aba054b10ab4559341da208071bed22711eef'],
    'chr1:778554-778916':[848,62,'38520be6b9a8d9e46c39cd4da0813cec7b769de7e3094894a93ea64c9f33b773'],
    'chr1:778554-778916/Cluster 1':[155,2,'355120701d2b781981a5e4f9be307adbc0802c46eb496a7f2d97eea7d7bfbb3f'],
    'chr7:5563389-5564040':[1151,213,'f67863abcddd85eb4be3a5415e6a8877c7eeb4c6309f1e7eb54de2efb8bee1b0'],
    'chr17:41575392-41589771':[16863,3255,'0b43550c1e1774eef9116cd66dc236c1eff2db1b29858a788d68b991eef2d0dc'],
    'chr7:94394541-94394901':[16863,49,'49b0cf1a85dc508c2a9011125878749a4ae105b140892ff8ad12c43bedbd2c11']
};
async function verifyDownload(page,chart,library,gene,filter='') {
    const [study,release,plotted,total,source]=exportSources[library];
    const peak=await chart.locator('h3').innerText();
    const [n,positive,pin]=exportRows[peak+(filter?'/'+filter:'')];
    const recalled=release==='recalled_exploratory',recovered=release==='atac-recovered-v1';
    const type=recalled?'recalled':'native';
    const [file]=await Promise.all([
        page.waitForEvent('download'),
        chart.getByRole('button',{name:'Download plotted nuclei',exact:true}).click()
    ]);
    assert.equal(file.suggestedFilename(),[library,'GRCh38',type,'peak',peak.replace(':','-'),filter.replace(' ','-')||'all'].join('-')+'.tsv');
    const lines=fs.readFileSync(await file.path(),'utf8').trimEnd().split('\n');
    const header=lines.shift().split('\t');
    assert.deepEqual(header.slice(0,6),['Nucleus','UMAP1','UMAP2','Candidate label','Cluster',peak]);
    assert.equal(new Set(header).size,header.length);
    assert.equal(lines.length,n);
    const expected={
        library, atac_accession:library==='GSM9338143'?'GSM9338144':library,
        study,assembly:'GRCh38',release,source_sha256:source,peak_origin:type,
        count_unit:recalled?'overlapping fragment records per nucleus':'native peak counts per nucleus',
        qc_status:recovered?'not_reported':'HOLD',technical_status:recovered?'verified_singlets':'verified_technical',
        gene_id:{COL1A2:'ENSG00000164692',KRT14:'ENSG00000186847',ACTB:'ENSG00000075624'}[gene]||gene,
        gene_symbol:gene==='ENSG00000237491'?'LINC01409':gene,
        filter_type:filter.startsWith('Cluster ')?'cluster':filter?'candidate_label':'all',filter_value:filter,
        exported_nuclei:String(n),plotted_nuclei:String(plotted),total_nuclei:String(total)
    };
    const columns=header.slice(6);
    assert.deepEqual([...columns].sort(),Object.keys(expected).sort());
    const suffix=columns.map(k=>expected[k]).join('\t');
    const ids=new Set(),points=[];
    let zeros=0;
    for(const line of lines) {
        const row=line.split('\t');
        assert.equal(row.length,header.length);
        assert.equal(row.slice(6).join('\t'),suffix);
        if(filter) assert.equal(expected.filter_type==='cluster'?'Cluster '+row[4]:row[3],filter);
        if(row[5]==='0') zeros++;
        ids.add(row[0]);
        points.push(row.slice(0,6).join('\t'));
    }
    assert.equal(ids.size,n);
    assert.equal(zeros,n-positive);
    assert.equal(require('node:crypto').createHash('sha256').update(points.join('\n')).digest('hex'),pin);
    assert((await chart.locator('canvas').getAttribute('aria-label')).endsWith(positive+' of '+n+' have nonzero counts.'));
    console.log('TSV',library,peak,filter||'all',n,'rows,',zeros,'zeros,',plotted,'plotted of',total);
}
async function errorAndCancellation(page,panel) {
    const peak=panel.getByRole('button',{name:/chr7:94367982-94368876/});
    const chart=panel.locator('.atac-region-activity'),ring=page.locator('.multisaid-loading__ring');
    let resume;
    const gate=new Promise(resolve=>{resume=resolve;});
    let mode='wait';
    await page.route(origin+'/api/downstream/marker_view?*',async route=>{
        if (mode==='wait') {
            await gate;
            await route.abort().catch(()=>{});
        } else if (mode==='bad') {
            await route.fulfill({json:{study:'wrong library',points:[]}});
        } else await route.continue();
    });
    try {
        await peak.press('Enter');
        await ring.waitFor({state:'visible'});
        assert(await ring.evaluate(element=>{
            const r=element.getBoundingClientRect();
            return Math.abs(r.x+r.width/2-innerWidth/2)<2 && Math.abs(r.y+r.height/2-innerHeight/2)<2;
        }));
        assert(await peak.evaluate(b=>b===document.activeElement));
        mode='bad';
        await panel.locator('.atac-region-list button').first().press('Enter');
        await chart.getByText(/could not be loaded or verified/).waitFor();
        await ring.waitFor({state:'hidden'});
        assert.equal(await chart.locator('canvas').count(),0);
        resume();
        mode='normal';
        await peak.press('Enter');
        await chart.locator('canvas').waitFor();
        assert.match(await chart.innerText(),/71 \/ 5,299/);
        assert(await peak.evaluate(b=>b===document.activeElement));
        await verifyDownload(page,chart,'GSM9338143','COL1A2');
        const select=chart.locator('select');
        await select.selectOption('Fibroblast');
        assert.match(await chart.innerText(),/Fibroblast · .+ plotted nuclei/);
        await verifyDownload(page,chart,'GSM9338143','COL1A2','Fibroblast');
        const url=new URL(await chart.getByText('Link to this region').getAttribute('href'));
        assert.equal(url.searchParams.get('atacPeak'),'chr7:94367982-94368876');
        await panel.locator('input').fill('NO_MATCH_1');
        await panel.locator('input').press('Enter');
        await panel.getByText(/No gene matched/).waitFor();
        assert.equal(await chart.locator('canvas').count(),0);
    } finally {resume();}
}
async function check(browser,[dataset,gene,expected,width]) {
    const page=await browser.newPage({viewport:{width,height:900}});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(90000);
    if (overlays.length) await page.route(origin+'/**',route=>{
        const pathname=new URL(route.request().url()).pathname;
        for (const base of overlays) {
            const file=path.join(base,pathname,pathname.endsWith('/')?'index.html':'');
            if (fs.existsSync(file)&&fs.statSync(file).isFile()) return route.fulfill({path:file});
        }
        return route.continue();
    });
    const panel=page.locator('#gene-regions');
    try {
        await page.goto(origin+'/assays/accessibility/?dataset='+encodeURIComponent(dataset)+'#gene-regions',
            {waitUntil:'domcontentloaded'});
        const input=panel.locator('input');
        await input.fill(gene);
        await input.press('Enter');
        await panel.locator('canvas').waitFor();
        assert((await panel.locator('.atac-region-activity').innerText()).includes(expected+' nuclei'));
        assert.equal(await panel.locator('button[aria-pressed=true]').count(),1);
        assert.equal(await page.locator('#downstream-pathway').count(),0);
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
        assert.deepEqual(errors,[]);
        const key=dataset.match(/GSM\d+/)?.[0];
        if (exportSources[key] && key!=='GSM9338143') {
            const chart=panel.locator('.atac-region-activity');
            await verifyDownload(page,chart,key,gene);
            if(key==='GSM9244050') {
                await chart.locator('select').selectOption('Cluster 1');
                await verifyDownload(page,chart,key,gene,'Cluster 1');
            }
        }
        if (dataset.endsWith('GSM7244926')) {
            const hero=await page.locator('.mi-hero').innerText();
            assert.match(hero,/Human .*Psoriasis/);
            assert.match(hero,/GRCh38/);
            assert.match(await page.locator('.mi-study').innerText(),/one ATAC library/);
            const qc=page.locator('.mi-qc');
            await qc.locator('summary').press('Enter');
            const source=await qc.innerText();
            assert.match(source,/GSM7244926_ATAC_PSORIASIS_peaks\.bed\.gz/);
            assert.match(source,/reconstructed fragments/);
            assert.match(source,/UMAP trustworthiness at 15 neighbors/);
        }
        if (dataset.endsWith('GSM7108146')) {
            const hero=await page.locator('.mi-hero').innerText();
            assert.match(hero,/12-month control/);
            assert.match(hero,/172,155/);
            assert.match(await page.locator('.mi-study').innerText(),/12-month control/);
            const qc=page.locator('.mi-qc');
            await qc.locator('summary').press('Enter');
            assert.match(await qc.innerText(),/GSM7108146_12month_Ctrl_matrix.mtx.gz/);
            assert.doesNotMatch(await qc.innerText(),/fragment file deposited by the authors/);
        }
        if (dataset.endsWith('GSM5696149')) {
            assert.match(await page.locator('.mi-hero').innerText(),/Postnatal day 0 .*Trunk skin/);
            const study=page.locator('.mi-study');
            assert.match(await study.innerText(),/four wild-type littermates/);
            assert.equal(await study.locator('a[href="https://pubmed.ncbi.nlm.nih.gov/34922949/"]').count(),1);
            for (const acc of ['GSE189210','GSM5696149']) {
                assert.equal(await page.locator('.study-supplement a[href$="acc='+acc+'"]').count(),1);
            }
            const details=page.locator('.mi-qc details');
            await details.locator('summary').press('Enter');
            assert.match(await details.innerText(),/all 8,618 input barcodes/);
            for (const file of ['fragments.tsv.gz','singlecell.csv.gz','peaks.bed.gz']) {
                assert.ok((await details.innerText()).includes('GSM5696149_'+file));
            }
        }
        if (dataset.startsWith('human:GSE312129')) await errorAndCancellation(page,panel);
        console.log('PASS',dataset,gene,width,expected);
    } catch (error) {
        console.error('FAIL',dataset,gene,errors,(await panel.allInnerTexts()).join(' ').slice(0,450));
        throw error;
    } finally {await page.close();}
}
module.exports={verifyDownload};
if (require.main===module) (async()=>{
    const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
    try {
        for (let i=0;i<cases.length;i+=3) {
            const batch=await Promise.allSettled(cases.slice(i,i+3).map(row=>check(browser,row)));
            for (const result of batch) if (result.status==='rejected') throw result.reason;
        }
    } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
