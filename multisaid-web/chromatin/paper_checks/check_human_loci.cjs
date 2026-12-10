// Re-read the released peaks and full-resolution bigWigs through the same viewer used by researchers.
// node check_human_loci.cjs http://127.0.0.1:8791 > human-loci.json
const assert = require('node:assert/strict');
const {chromium} = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');

const checks = [
    {study:'GSE111009', figure:'3A', paper:'https://pmc.ncbi.nlm.nih.gov/articles/PMC6615668/#F3',
        gene:'GDNF', transcript:'NM_000514.4', chrom:'chr5', tssBoundary:37840041,
        groups:{DMSO:['GSM3020117','GSM3020118','GSM3020119'],Nutlin3A:['GSM3020121','GSM3020122','GSM3020123']}},
    {study:'GSE226425', figure:'7C,D', paper:'https://pmc.ncbi.nlm.nih.gov/articles/PMC10710069/#fig07',
        gene:'S100A8', transcript:'NM_002964.5', chrom:'chr1', tssBoundary:153391073,
        groups:{Healthy:['GSM7074767','GSM7074768'],HS:['GSM7074769','GSM7074770','GSM7074771']}},
];

async function main() {
    const origin = new URL(process.argv[2] || 'http://127.0.0.1:8791');
    assert.ok(origin.hostname === '127.0.0.1' || origin.origin === 'https://skin-multisaid.com');
    const browser = await chromium.launch({executablePath:process.env.CHROME_PATH || undefined});
    try {
        const page = await browser.newPage();
        await page.goto(new URL('/assays/chromatin/',origin).href);
        await page.waitForFunction(() => typeof window.readChipSignal === 'function');
        const results = await page.evaluate(async specs => {
            async function json(url) {
                const res = await fetch(url);
                if (!res.ok) throw new Error('Request failed '+res.status+' '+url);
                return res.json();
            }
            const {experiments} = await json('/api/review/chromatin/catalog');
            for (const spec of specs) {
                const start = spec.tssBoundary - 1500, end = spec.tssBoundary + 1500;
                const evidence = await json('/assets/chip-evidence/'+spec.study+'.json');
                spec.assembly = 'GRCh38'; spec.start = start; spec.end = end;
                spec.window = 'Three kb around the RefSeq Curated transcript boundary, zero-based, half-open.';
                spec.reference = 'https://hgdownload.soe.ucsc.edu/goldenPath/hg38/database/ncbiRefSeqCurated.txt.gz';
                spec.measurements = [];
                for (const [group,samples] of Object.entries(spec.groups)) {
                    for (const sample of samples) {
                        const matches = experiments.filter(e => e.study===spec.study && e.replicates.includes(sample));
                        if (matches.length!==1 || matches[0].assembly!==spec.assembly) throw new Error('Ambiguous sample '+sample);
                        const experiment=matches[0];
                        const label=evidence.experiments[experiment.id].libraries.find(l => l.gsm===sample);
                        if (!label || !experiment.contigs.includes(spec.chrom)) throw new Error('No matching locus/library.');
                        const params=new URLSearchParams({experiment:experiment.id,chrom:spec.chrom,start,end,offset:0});
                        const peaks=await json('/api/review/chromatin/interval?'+params);
                        if(peaks.next_offset != null || peaks.experiment!==experiment.id || peaks.start0!==start || peaks.end0!==end) throw new Error('Incomplete native peak query.');
                        const {bins}=await window.readChipSignal({experiment,sample,chrom:spec.chrom,start,end,bins:1});
                        const bin=bins[0];
                        if(!bin || !Number.isFinite(bin.value)) throw new Error('Missing signal for '+sample);
                        spec.measurements.push({group,sample,title:label.title,target:experiment.target,experiment:experiment.id,
                            meanCPMCovered:bin.value,coveredBases:bin.covered,windowBases:end-start,
                            meanCPMWholeWindow:bin.value*bin.covered/(end-start),
                            overlappingPeaks:peaks.rows.map(r=>[r.start0,r.end0])});
                    }
                }
            }
            return specs;
        },checks);
        console.log(JSON.stringify(results,null,2));
    } finally { await browser.close(); }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
