"use strict";
// Set RANGE_STAGE to a built public root for offline checks. Otherwise exercise production.
const {chromium} = require("playwright-core");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const {RANGE_STAGE:stage, RANGE_QA:out} = process.env;
const base = "https://skin-multisaid.com";
async function check(browser,width) {
    const page = await browser.newPage({viewport:{width,height:900},isMobile:width<600,hasTouch:width<600,
        serviceWorkers:"block",locale:"en-US"});
    const errors = [], requests = [];
    page.on("pageerror",e=>errors.push(e.message));
    page.setDefaultTimeout(stage ? 6500 : 70000);
    await page.route("**/*",route=>{
        const req = route.request(), url = new URL(req.url());
        if (url.origin!==base || req.method()!=="GET" || /Synthetic|EXAMPLE|Target-|Reference-/.test(req.url())) {
            requests.push(req.url());
            return route.abort();
        }
        if (!stage) return route.continue();
        const file = path.join(stage,url.pathname+(url.pathname.endsWith("/")?"index.html":""));
        return fs.existsSync(file) ? route.fulfill({path:file}) : route.abort();
    });
    const field = name=>page.locator("#research-"+name);
    const table = page.getByRole("region",{name:"Leave-one-donor-out sensitivity"});
    const ring = page.locator(".multisaid-loading__ring");
    const get = async button=>{
        const [d] = await Promise.all([page.waitForEvent("download"),button.click()]);
        return fs.readFileSync(await d.path(),"utf8");
    };
    async function open(tsv) {
        await field("cohort-file").setInputFiles({name:"demo.tsv",mimeType:"text/tab-separated-values",buffer:Buffer.from(tsv)});
        await field("status").filter({hasText:"16 donor measurement rows loaded"}).waitFor();
        for (const design of ["independent","paired"]) {
            const card = field("cohorts").locator("fieldset").filter({hasText:"Synthetic "+design});
            await card.getByRole("checkbox").check();
            await card.getByLabel("Target condition").selectOption("Target");
            await card.getByLabel("Reference condition").selectOption("Reference");
            await card.getByLabel("Donor design").selectOption(design);
        }
    }
    async function run() {
        await field("run").focus();
        await field("run").press("Enter");
        await table.waitFor();
        await ring.waitFor({state:"hidden"});
        assert.ok(await field("run").evaluate(el=>el===document.activeElement));
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    }
    try {
        const res = await page.goto(base+"/cross-omics/research/?mode=rna-atac&source=local",{waitUntil:"domcontentloaded"});
        assert.equal(res.status(),200);
        await field("cohort-file").waitFor();
        assert.equal(await field("pair-source").inputValue(),"local");
        const example = await get(page.getByRole("button",{name:"Download synthetic example"}));
        assert.equal(example.trim().split("\n").length,17);
        await open(example);
        await field("run").click();
        await field("status").filter({hasText:"Confirm the specimen"}).waitFor();
        await ring.waitFor({state:"hidden"});
        assert.ok(await field("export").isHidden());
        await field("confirm-matching").check();
        // Cancel on another input while the first frame of the spinner is showing.
        const state = await page.evaluate(()=>{
            const run = document.querySelector("#research-run");
            run.focus();
            run.click();
            const box = document.querySelector(".multisaid-loading__ring").getBoundingClientRect();
            const centered = box.width>0 && Math.abs(box.x+box.width/2-innerWidth/2)<2 &&
                Math.abs(box.y+box.height/2-innerHeight/2)<2;
            const input = document.querySelector("#research-min-donors");
            input.focus();
            input.dispatchEvent(new Event("input",{bubbles:true}));
            return [centered,input===document.activeElement,run.hasAttribute("aria-disabled")];
        });
        assert.deepEqual(state,[true,true,false]);
        await ring.waitFor({state:"hidden"});
        assert.ok(await field("results").isHidden());
        await run();
        assert.match(await field("output").innerText(),/changed the direction category for 2 of 4 tested effects/);
        assert.deepEqual(await table.locator("tbody tr").evaluateAll(rows=>rows.map(r=>[...r.cells].slice(-4).map(c=>c.innerText))),[
            ["8 / 8","-1 to 2","1.5","2 / 8"],["8 / 8","1 to 1","0","0 / 8"],
            ["4 / 4","-1 to 2","1.5","2 / 4"],["4 / 4","1 to 1","0","0 / 4"]
        ]);
        if (out) {
            await table.evaluate(el=>el.scrollIntoView({block:"center"}));
            await page.screenshot({path:path.join(out,"omissions-"+(stage?"stage":"live")+width+".png")});
        }
        const payload = JSON.parse(await get(field("export")));
        assert.equal(payload.analysis_version,"20261215-omissions");
        const [ind,paired] = payload.result.results[0].cohorts;
        assert.deepEqual(paired.rnaOmission,{total:4,valid:4,min:-1,max:2,maxShift:1.5,changed:2});
        assert.deepEqual(ind.rnaOmission,{...paired.rnaOmission,total:8,valid:8});
        const tsv = await get(field("tsv"));
        assert.doesNotMatch(tsv+JSON.stringify(payload),/\[object Object\]|Target1|P1-Target/);
        const [head,...lines] = tsv.trim().split(/\r?\n/).map(line=>line.split("\t"));
        for (const [i,row] of [ind,paired].entries()) {
            for (const assay of ["rna","atac"]) for (const [key,value] of Object.entries(row[assay+"Omission"])) {
                assert.equal(lines[i][head.indexOf(assay+"_omission_"+key)],String(value));
            }
        }
        await field("min-donors").fill("4");
        assert.ok(await field("tsv").isHidden());
        await run();
        assert.match(await field("output").innerText(),/No donor can be omitted/);
        assert.match(await table.innerText(),/0 \/ 8/);
        assert.equal(JSON.parse(await get(field("export"))).result.results[0].cohorts[1].rnaOmission.changed,null);
        await page.locator('[data-research-mode="shared-program"]').click();
        await open(example.trim().split(/\r?\n/).map(line=>line.split("\t").slice(0,9).join("\t")).join("\n"));
        await field("min-donors").fill("3");
        await field("programs").fill("Sample set: EXAMPLE");
        await run();
        assert.equal(await table.locator("tbody tr").count(),2);
        assert.doesNotMatch(await table.innerText(),/ATAC|Peak/);
        await page.goBack();
        assert.equal(await field("pair-source").inputValue(),"local");
        assert.ok(await field("results").isHidden());
        assert.deepEqual(errors,[]);
        assert.deepEqual(requests,[]);
        console.log("PASS",width,"example, mixed designs, omission limits, both exports, RNA-only, navigation, focus and spinner cleanup");
    } catch(e) {
        console.error(width,errors,requests,(await field("status").allTextContents()).join(""),await table.allTextContents());
        throw e;
    } finally { await page.close(); }
}
(async()=>{
    const browser = await chromium.launch({executablePath:process.env.CHROME_PATH});
    try {
        for (const width of process.argv.length>2 ? process.argv.slice(2).map(Number) : [1440,390,320]) await check(browser,width);
    } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1});
