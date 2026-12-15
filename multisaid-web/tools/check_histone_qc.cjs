// Run against a built website directory with playwright-core and CHROME_PATH.
'use strict';
const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const assets=path.join(process.argv[2],'assets'), directory=path.join(assets,'chip-evidence');
const code=fs.readFileSync(path.join(assets,'chip-samples.js'),'utf8');
const studies=fs.readdirSync(directory).filter(name=>/^GSE\d+\.json$/.test(name));
const experiments=studies.flatMap(name=>Object.values(JSON.parse(fs.readFileSync(path.join(directory,name))).experiments));
const libs=experiments.flatMap(exp=>exp.libraries);
const cases=[[null,9],[0,0],[1,2],[10,-1],[5,null],[5,0],[3,1],[1,1],[4,1.5],['3',1]];
async function check(browser) {
    assert(libs.length>0);
    const page=await browser.newPage({offline:true});
    const rows=await page.evaluate(({code,libs,cases})=>{
        const source=code.slice(code.indexOf('const number ='),code.indexOf('function factList('))+
            code.slice(code.indexOf('function libraryTable('),code.indexOf('async function detail('));
        const table=Function(source+';return libraryTable;')()([...libs,...cases.map(([rawReads,finalReads])=>({rawReads,finalReads}))]);
        return Array.from(table.querySelectorAll('tbody tr'),row=>Array.from(row.cells,cell=>cell.textContent));
    },{code,libs:libs.map(({gsm,rawReads,finalReads,rawMappingPercent})=>({gsm,rawReads,finalReads,rawMappingPercent})),cases});
    assert.equal(rows.length,libs.length+cases.length);
    for(const [i,{gsm,rawReads,finalReads,rawMappingPercent}] of libs.entries()){
        const row=rows[i];
        assert.equal(row[0],gsm);
        assert.equal(+row[6].replaceAll(',',''),rawReads);
        assert.equal(+row[7].slice(0,-1),rawMappingPercent);
        assert.equal(+row[8].replaceAll(',',''),finalReads);
        assert(row[9].endsWith('%'));
        assert.equal(Math.round(100*parseFloat(row[9])),Math.round(10000*finalReads/rawReads));
    }
    assert.deepEqual(rows.slice(libs.length).map(row=>row[9]),[
        ...Array(5).fill('Not reported'),'0%','33.33%','100%','Not reported','Not reported']);
    console.log('PASS',libs.length,'library rows,',experiments.length,'experiments,',studies.length,'studies and',cases.length,'edge cases');
}
(async()=>{
    const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
    try {await check(browser);} finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
