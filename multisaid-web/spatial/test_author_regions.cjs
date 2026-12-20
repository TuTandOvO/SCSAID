// Offline coverage for every reviewed section. The full Details interaction
// test separately checks navigation, keyboard focus, imagery and mobile layout.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {chromium} = require('playwright-core');

async function test(browser, maps, extraMaps = maps) {
    const root = path.join(__dirname, '../shared_web');
    let page;
    const errors = [];
    const shell = fs.readFileSync(path.join(root, 'assays/spatial/details.html'), 'utf8')
        .replace(/<script\b[\s\S]*?<\/script>/gi, '').replace(/<link\b[^>]*>/gi,'');
    async function view(data, mode='') {
        // Each sample starts in a fresh context, with all network access intercepted.
        if (page) await page.close();
        page = await browser.newPage({acceptDownloads:true});
        page.on('pageerror', error => errors.push(error.message));
        await page.route('**/*', route => route.request().resourceType() === 'document'
            ? route.fulfill({contentType:'text/html',body:shell}) : route.abort());
        await page.goto('https://skin-multisaid.com/assays/spatial/details.html?layer=authorRegions');
        for (const script of ['measure','author-regions','author-labels','overview']) {
            await page.addScriptTag({path:path.join(root,'assets','spatial-'+script+'.js')});
        }
        return page.evaluate(async ({data,mode})=>{
            document.getElementById('detailSections').hidden = false;
            window.STHistology = {axis:()=>null,pair:()=>null,isOutline:()=>false,unavailable:()=>''};
            const {dataset:id} = data;
            const record = {id,platform:'Visium',sample:id.split(':')[2],species:'human'};
            if (mode === 'coordinates') data.x[0]++;
            if (mode === 'order') [data.ids[0],data.ids[1]] = [data.ids[1],data.ids[0]];
            if (mode === 'public') data.public_admission = 'unconfirmed';
            const index = window.STAuthorRegionData;
            const region = index.studies[id.split(':')[1]] || index;
            const row = region.sections[id];
            if (mode === 'layer') row.codes = row.codes.slice(1);
            if (mode === 'axis') data.axis_key = 'changed';
            if (mode === 'unit') data.unit = 'unregistered';
            if (mode === 'names') region.labels.reverse();
            if (mode === 'access') data.access = 'private';
            if (mode === 'sample') row.sample += 'X';
            if (mode === 'codes') row.codes = (row.codes[0] === 'A' ? '.' : 'A') + row.codes.slice(1);
            if (mode === 'missing') delete window.STAuthorRegionData;
            const read = async () => data;
            await window.SpatialOverview.open({record,read,address:()=>''});
            const layer = document.getElementById('ov-layer');
            return {
                value:layer.value,offered:[...layer.options].some(x=>x.value==='authorRegions'),
                count:document.getElementById('ov-count').textContent,
                cells:data.layers.cell.codes,
                legend:[...document.querySelectorAll('#regionLegend button')].map(b=>[
                    b.querySelector('span').textContent,
                    +b.querySelector('small').textContent.replaceAll(',',''),
                    b.querySelector('i').style.backgroundColor
                ])
            };
        },{data, mode});
    }
    const context = {};
    global.window = context;
    require(path.join(root,'assets/spatial-author-regions.js'));
    const index = context.STAuthorRegionData;
    const expected = {
        GSE202011: [25,17,19784,4892,'Data File S3'],
        GSE206391: [61,10,56765,43370,'Supplementary Fig. 3A'],
        GSE241124: [16,17,25969,3054,'GEO AnnoType']
    };
    assert.deepEqual(Object.keys(index.studies).sort(), ['GSE206391','GSE241124']);
    for (const [study,[size,numLabels,positions,gaps,credit]] of Object.entries(expected)) {
        const numbered = study === 'GSE202011';
        const {sections,labels} = numbered ? index : index.studies[study];
        assert.equal(labels.length,numLabels);
        assert.equal(Object.keys(sections).length,size);
        const samples = [];
        let zero=0,missing=0,total=0;
        for (const [id,expected] of Object.entries(sections)) {
            const file = path.join(numbered ? maps : extraMaps,id.replaceAll(':','_')+'-overview-map.json');
            const data = JSON.parse(fs.readFileSync(file));
            assert.equal(id.split(':')[1],study);
            const got = await view(data);
            assert.deepEqual(got.cells,data.layers.cell.codes);
            assert.equal(got.value,'authorRegions',id);
            assert(got.offered);
            const codes = [...expected.codes].map(c=>c==='.' ? -1 : c.charCodeAt(0)-65);
            const named = codes.filter(c=>c>=0).length;
            assert.equal(got.count,[named.toLocaleString('en-US'),'of',codes.length.toLocaleString('en-US'),'spots labeled'].join(' '));
            const counts = new Map();
            for (const code of codes) counts.set(code,(counts.get(code)||0)+1);
            assert.equal(got.legend.length,counts.size);
            assert.equal(new Set(got.legend.map(e=>e[2])).size,counts.size);
            for (const [code,n] of counts) {
                assert.equal(got.legend.find(e=>e[0]===(labels[code]||'Unassigned'))[1],n);
            }
            assert.equal(await page.locator('#ov-note a:not([download])').textContent(),credit);
            assert((await page.locator('#ov-method').textContent()).includes(expected.gsm));
            const link = page.locator('#ov-note a[download]');
            assert.equal(await link.textContent(),'Download spot labels (TSV)');
            const [saved] = await Promise.all([
                page.waitForEvent('download',{timeout:10000}),
                link.click({timeout:5000})
            ]);
            assert.equal(saved.suggestedFilename(),expected.gsm+'-author-regions.tsv');
            const [head,...records]=fs.readFileSync(await saved.path(),'utf8').replace(/\n$/,'').split('\n');
            assert.equal(head.split('\t').length,8);
            assert.equal(records.length,codes.length);
            codes.forEach((code,i)=>{
                const region=code<0 ? '' : !numbered ? labels[code] : labels[code].replace(/^\d+ /,'');
                assert.equal(records[i],[id,expected.gsm,expected.sample,data.ids[i],data.x[i],data.y[i],
                    !numbered || code<0?'':code,region].join('\t'));
            });
            await saved.delete();
            await page.locator('#ov-layer').evaluate(e => {
                e.value='domain';
                e.dispatchEvent(new Event('change'));
            });
            assert.equal(await page.locator('#ov-note a').count(),0);
            samples.push(data);
            total+=codes.length;
            missing+=counts.get(-1)||0;
            zero+=counts.get(0)||0;
        }
        assert.deepEqual([total,missing],[positions,gaps]);
        if (numbered) assert.equal(zero,3765);
        for (const mutation of ['coordinates','order','public','layer','axis','names','unit','access','sample','codes','missing']) {
            const got=await view(samples[0],mutation);
            assert.equal(got.offered,false,mutation);
            assert.equal(got.value,'domain',mutation);
        }
        console.log(study, size, 'maps', total, 'TSV rows', total-missing, 'named', missing, 'unassigned, 11 changes rejected');
    }
    assert.deepEqual(errors,[]);
    console.log('Verified 102 sections and 102,518 TSV rows across all three studies');
}

(async()=>{
    const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
    try { await test(browser,process.argv[2],process.argv[3]); }
    finally { await browser.close(); }
})().catch(err=>{console.error(err);process.exitCode=1;});
