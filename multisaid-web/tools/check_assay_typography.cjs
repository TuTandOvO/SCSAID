'use strict';
// Check the built site offline. Unavailable scientific requests cannot supply its stylesheet.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const {chromium} = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
const [base,out] = process.argv.slice(2);
const origin='https://skin-multisaid.com';
const pages=['/','/releases/','/cross-omics/',...['spatial','mirna','accessibility','methylation','chromatin'].map(a=>'/assays/'+a+'/')];
(async()=>{
    const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined});
    let failures=0;
    try {
        for (const route of pages) {
            const page=await browser.newPage({viewport:{width:1440,height:920}});
            const fonts=[];
            page.on('request',r=>{if(r.resourceType()==='font') fonts.push(r.url());});
            await page.route('**/*',route=>{
                const u=new URL(route.request().url());
                if(u.origin!==origin||route.request().method()!=='GET') return route.abort();
                const f=path.join(base,u.pathname.endsWith('/')?u.pathname+'index.html':u.pathname);
                return fs.existsSync(f)&&fs.statSync(f).isFile()?route.fulfill({path:f}):route.fulfill({status:503,body:'offline'});
            });
            assert.equal((await page.goto(origin+route,{waitUntil:'domcontentloaded'})).status(),200);
            for(const width of [1440,390,320]) {
                await page.setViewportSize({width,height:920});
                const metrics=await page.evaluate(async()=>{
                    await document.fonts.ready;
                    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
                    const list=[...document.querySelectorAll('body,body *')].filter(e=>e.getClientRects().length &&
                        (e.matches('body,h1,h2,h3,button,input,textarea,select') ||
                         [...e.childNodes].some(n=>n.nodeType===3 && n.textContent.trim())));
                    const errors=[];
                    for(const el of list){
                        const st=getComputedStyle(el);
                        const btn=el.matches('button,[role=button],.subtitle,.mi-subtitle,.dataset-hero__subtitle,.page-hero__description,a.btn,.home-hero-lead,.lead');
                        const heading=el.matches('h1,h2,h3,h4,h5,h6,body');
                        const form=el.matches('input,select,textarea');
                        if(+st.fontWeight>300 || !st.fontFamily.includes('Inter Variable') && !(form && st.fontFamily.includes('JetBrains Mono Variable')) ||
                           btn && st.fontWeight!=='200' || heading && st.fontWeight!=='300') {
                            errors.push([el.tagName,String(el.className).slice(0,34),st.fontFamily.split(',')[0],st.fontWeight]);
                        }
                    }
                    return {n:list.length,errors:errors.slice(0,5),overflow:document.documentElement.scrollWidth-innerWidth,
                        inter:[...document.fonts].some(f=>f.family.includes('Inter Variable')&&f.status==='loaded')};
                });
                console.log(width,route,JSON.stringify(metrics));
                if(metrics.n<2 || metrics.errors.length || !metrics.inter || metrics.overflow>1) failures++;
                if(out && width!==320)await page.screenshot({animations:'disabled',path:path.join(out,'types-'+(route.split('/').filter(Boolean).at(-1)||'home')+width+'.png')});
            }
            assert.ok(!fonts.some(f=>f.includes('nunito')));
            await page.close();
        }
        assert.equal(failures,0);
    }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
