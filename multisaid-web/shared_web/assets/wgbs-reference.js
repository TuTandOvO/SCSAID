// Public GENCODE gene spans and union-of-exon blocks, BED half-open.
// WGBS stores the promoter, body and downstream values against these exact
// nuclear gene boundaries. A union block is not a transcript-specific exon.
(() => {
    'use strict';

    const releases = {
        hg38: {
            assembly:'GRCh38', version:'GENCODE_v50',
            genes:'d72914c5ddcc07e1d2bf00a3f2c7abdcefef4b1fa17adbd2ea52bb8623f203cc',
            exons:'ad647e4bd5e2ea90a2535a2d256943e64ecde7634ae88bce863960a65689cc7b',
            blocks:459010,
        },
        mm10: {
            assembly:'GRCm38', version:'GENCODE_vM25',
            genes:'b1913c08fb961bfe06105fb02a209d77a8b71d9db9931a35cb1f24837befbc38',
            exons:'72e6e0b5fbfd260a3d9db12b1b197ed8d93afa83b8d5bf989a0f14d484e3d591',
            blocks:291534,
        },
    };
    const aliases = new Map([['GRCh38','hg38'], ['GRCm38','mm10'], ['hg38','hg38'], ['mm10','mm10']]);
    const cache = new Map();

    // Hash the decoded bytes to handle either a gzip file or HTTP gzip.
    async function checked(path, digest) {
        const response = await fetch(path, {signal:AbortSignal.timeout(30000)});
        if (!response.ok) throw Error('Annotation reference unavailable.');
        const bytes = new Uint8Array(await response.arrayBuffer());
        const raw = bytes[0]===31 && bytes[1]===139
            ? await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
            : bytes;
        const sum = new Uint8Array(await crypto.subtle.digest('SHA-256',raw));
        if (Array.from(sum,b => b.toString(16).padStart(2,'0')).join('') !== digest)
            throw Error('Annotation reference version mismatch.');
        return new TextDecoder().decode(raw).trimEnd().split('\n');
    }
    function cached(key,load) {
        if (!cache.has(key)) cache.set(key,load().catch(error => {
            cache.delete(key);
            throw error;
        }));
        return cache.get(key);
    }
    async function load(key) {
        const release = releases[key];
        if (!release) throw Error('No matching WGBS reference.');
        const [catalog, exons] = await Promise.all([
            cached(key, async () => {
                const lines = await checked('/assets/chip-evidence/'+release.assembly+'-genes.tsv.gz', release.genes);
                if (lines.shift() !== 'id\tsymbol\tchrom\tstart\tend\tstrand\ttss0')
                    throw Error('Unexpected reference columns.');
                const rows = lines.map((line,index) => {
                    const [id,symbol,chrom,s,e,strand,t] = line.split('\t');
                    const start0 = +s, end0 = +e, tss0 = +t;
                    const plus = strand === '+';
                    return {
                        index, id, symbol, chrom, start0, end0, strand, tss0,
                        promoterStart0: Math.max(0,tss0-(plus ? 2000 : 500)),
                        promoterEnd0: tss0+(plus ? 501 : 2001),
                        downstreamStart0: plus ? end0 : Math.max(0,start0-2000),
                        downstreamEnd0: plus ? end0+2000 : start0,
                        source: release.version.replace('_',' '),
                    };
                }).filter(r => r.chrom !== 'chrM');
                // Differential tables may request dozens of IDs together.
                // Keep all symbol collisions so users can select the intended locus.
                const byId = new Map(), bySymbol = new Map();
                for (const r of rows) {
                    byId.set(r.id.toUpperCase(),r);
                    const symbol = r.symbol.toUpperCase();
                    if (!bySymbol.has(symbol)) bySymbol.set(symbol,[]);
                    bySymbol.get(symbol).push(r);
                }
                return {rows,byId,bySymbol};
            }),
            cached(key+'-exons', async () => {
                const lines = await checked('/data/assay-supplement/20261216-wgbs-v1/'+key+'-exons.tsv.gz', release.exons);
                const header = ['#wgbs-exons-v1',release.assembly,release.version,release.genes,release.blocks].join('\t');
                if (lines.shift() !== header) throw Error('Unmatched exon reference.');
                return lines;
            }).catch(() => null),
        ]);
        return {...catalog,exons};
    }
    function decode(gene, lines) {
        const {index,...model} = gene;
        if (!lines) return {...model,exons:null};
        const [i,row] = lines[index].split('\t');
        const nums = row.split(',').map(Number);
        const exons = [];
        let cursor = model.start0;
        for (let n=0; n<nums.length; n+=2) {
            cursor += nums[n];
            exons.push([cursor, cursor+nums[n+1]]);
            cursor += nums[n+1];
        }
        if (+i!==index || cursor!==model.end0) throw Error('Exon coordinates do not match the gene.');
        return {...model,exons};
    }
    async function query(assembly,chrom,start0,end0) {
        if (!Number.isSafeInteger(start0) || !Number.isSafeInteger(end0) || start0<0 || end0<=start0)
            throw Error('Invalid annotation interval.');
        const {rows,exons} = await load(aliases.get(assembly));
        return rows.filter(r => r.chrom===chrom && Math.max(r.end0,r.promoterEnd0)>start0 &&
            Math.min(r.start0,r.promoterStart0)<end0).map(r => decode(r,exons));
    }
    async function find(assembly,term) {
        const q = String(term || '').trim().toUpperCase().replace(/^(ENS(?:MUS)?G\d+)\.\d+$/, '$1');
        if (!q) return [];
        const {byId,bySymbol,exons} = await load(aliases.get(assembly));
        const matches = byId.has(q) ? [byId.get(q)] : bySymbol.get(q) || [];
        return matches.map(r => decode(r,exons));
    }
    window.WgbsReference = Object.freeze({query,find});
})();
