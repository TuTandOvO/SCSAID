'use strict';

const assert = require('node:assert/strict');
const {chromium} = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
const origin = process.argv[2] || 'http://127.0.0.1:8789';
const widths = process.argv[3] ? [Number(process.argv[3])] : [1440, 390];
assert.ok(widths.every(width => width === 1440 || width === 390), 'Choose 1440 or 390 px.');
const query = new URLSearchParams({
    dataset:'EXP__human__CHIP__H3K27ac__GSE68257__GSE68257_H3K27ac_NHEK_D__a5fa2ea0d7',
    chrom:'chr1',start:'825000',end:'833000',
});

(async () => {
    const browser = await chromium.launch({headless:true, executablePath:process.env.CHROME_PATH});
    try {
        for (const width of widths) {
            const context = await browser.newContext({viewport:{width,height:900},hasTouch:width===390,isMobile:width===390,acceptDownloads:true});
            const stateResponses = [];
            try {
                const page = await context.newPage();
                page.on('response', response => {
                    if (new URL(response.url()).pathname === '/api/chromatin/states') stateResponses.push(response.status());
                });
                const url = origin + '/assays/chromatin/?' + query + '#genome';
                assert.equal((await page.goto(url,{waitUntil:'domcontentloaded',timeout:40000})).status(),200);
                const summary = page.getByText('Chromatin state reference',{exact:true});
                await summary.waitFor({timeout:27000});
                await summary.focus();
                await summary.press('Enter');
                const reference = page.getByLabel('Reference epigenome');
                await reference.waitFor({state:'visible'});
                assert.equal(await reference.inputValue(),'E057');
                const table = summary.locator('..').getByRole('table');
                await table.waitFor({timeout:35000});
                assert.match(await table.innerText(),/825,000/);
                assert.match(await table.innerText(),/Weak transcription/);
                await reference.selectOption('E058');
                await page.waitForFunction(() => document.querySelector('details[open] [role="status"]')?.textContent.includes('E058'));
                await table.waitFor();
                assert.match(await table.innerText(),/825,820/);
                const download = page.waitForEvent('download');
                await page.getByRole('button',{name:'Download states TSV'}).click();
                const result = await download;
                const stream = await result.createReadStream();
                const chunks = [];
                for await (const chunk of stream) chunks.push(chunk);
                const body = Buffer.concat(chunks).toString();
                assert.match(body,/E058\tGRCh38\tchr1\t825000\t825820\t5_TxWk\tassigned/);
                assert.match(body,/6109653d8cbbadcaaf27850d801539feee330ce81d5b7e957fd3bbf0f73dd2d9/);
                console.log(width+' px: live Histone sample, keyboard open, real Roadmap track choice, TSV checksum and coordinates verified.');
            } catch (error) {
                console.error(width+' px reference response codes:', stateResponses, error);
                process.exitCode = 1;
            } finally {await context.close();}
        }
    } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
