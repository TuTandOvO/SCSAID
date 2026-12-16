// Small, local intent model. Each labelled phrase is a training example, not a
// response. Character features generalize over inflection, spelling and case.
// Ambiguous / unsupported questions abstain so the planner can ask for context.
(() => {
    'use strict';
    const training = {
        module: {
            scrna: 'single cell RNA seq|scRNA expression|identify marker genes for a cell cluster|feature plot and violin plot|cell identities on UMAP|psospotter|single nucleus transcriptome|单细胞转录组',
            spatial: 'spatial transcriptomics|map a gene in tissue|where on the slide|Visium Xenium Stereo-seq|in situ distribution|tissue section|spot coordinates|spatial domains|空间转录组',
            accessibility: 'ATAC seq|open chromatin peaks|chromatin accessibility|accessible sites|transposase hypersensitive sites|footprints of transcription factors|染色质开放性',
            chromatin: 'histone modification|ChIP sequencing|CUT and Tag|CUT and RUN|histone enrichment|H3K27ac H3K4me3|histone marks|组蛋白修饰',
            methylation: 'methylation|DNA methylation|whole genome bisulfite sequencing|methylated cytosines|CpG site|hypomethylated promoters|WGBS|甲基化',
            mirna: 'small RNA|microRNAs|miRNA|miR target binding|post transcriptional repression|mature micro RNA|小RNA',
            'cross-omics': 'multiple omics|multiomic integration|across modalities|cross omics|combine epigenetic and expression evidence|link transcription to chromatin|跨组学',
            'cross-study': 'cross study comparison|between independent studies|compare multiple tissue sections|across cohorts|replicate across studies|跨研究比较'
        },
        topic: {
            expression:'expressed genes|transcript expression|how abundant is the transcript|show where a gene is expressed|transcript level|mRNA signal|expression map|表达分布',
            molecular:'spatially variable genes|molecular patterns|spatial heterogeneity|variable pathways|SVG|空间变异基因',
            architecture:'domains|domain markers|tissue architecture|tissue organization|tissue regions|domain boundaries|what separates these compartments|结构域标记',
            microenvironment:'microenvironment|cell composition|niche|deconvolution|which cell types are present|cell abundance map|immune infiltration|细胞组成|微环境',
            interactions:'spatial interactions|cell communication|ligand receptor pairs|who talks to whom|adjacent cell neighbors|neighborhood enrichment|gradients|CCI|细胞通讯',
            differential:'differential expression|contrasts between groups|DEG|upregulated in controls|volcano plot|fold change|significantly altered|差异分析',
            roi:'region of interest|draw a polygon|custom tissue area|ROI selection|圈选区域',
            target:'target genes|validated targets|target prediction|downstream targets|靶基因',
            enrichment:'GO terms|pathway analysis|gene ontology|KEGG enrichment|enriched biological processes|functional annotations|富集分析',
            motif:'motif enrichment|TF binding motifs|transcription factor activity|chromVAR',
            tss:'transcription start site|TSS profile|signal around promoters',
            dmr:'methylated regions DMR|DMR',
            qc:'quality control|sequencing depth|library quality|sample QC|quality metrics|质控'
        },
        mode: {
            compare:'comparing sections|cross study comparison|side by side|between studies|compare with another dataset|how reproducible between cohorts|compare slides|跨研究|比较样本',
            single:'one study|individual sample|only this section|explore just this slide|单个样本',
            integration:'integrate evidence|multi omics|link across assays|combine different modalities|cross omics|联合分析',
            regulatory:'regulatory relationships|candidate regulators|what regulates this gene|regulatory explorer|regulation network|regulatory mechanism|调控关系',
            priority:'prioritize targets|which candidates should I follow up|rank genes by evidence|target prioritization|prioritise genes|靶点优先级'
        }
    };
    const stop = new Set('a an the on at by in to me and for of get is are this my i we do please how what where which can could show tell find explain would like help explore show genes gene samples sample studies study feature map level signal comparedata data assay results result expression analysis control site sequencing candidates section sections identify across charts different between evidence cells cell tissue human mouse slides markers pathways patterns'.split(' '));
    function vector(text) {
        const terms = new Map();
        const add = (k, w) => terms.set(k, w);
        for (const word of text.toLowerCase().match(/[a-z0-9]+|[\u3400-\u9fff]+/g) || []) {
            if (stop.has(word) || word.length < 2) continue;
            add(word, 2);
            const token = '^' + word + '$';
            const n = /[\u3400-\u9fff]/.test(word) ? 2 : 4;
            for (let i = 0; i + n <= token.length; i++) add('~' + token.slice(i, i+n), .72);
        }
        return terms;
    }
    function train(groups) {
        const docs = [], df = new Map();
        for (const [label, examples] of Object.entries(groups)) {
            for (const sentence of examples.split('|')) {
                const weights = vector(sentence);
                if (!weights.size) continue;
                docs.push({label, weights});
                for (const term of weights.keys()) df.set(term, 1 + (df.get(term) || 0));
            }
        }
        function normalized(v) {
            let norm = 0;
            for (const [term, count] of v) {
                if (!df.has(term)) { v.delete(term); continue; }
                const w = count * Math.log(1 + docs.length / df.get(term));
                v.set(term, w);
                norm += w*w;
            }
            for (const [k, w] of v) v.set(k, w / Math.sqrt(norm));
            return v;
        }
        docs.forEach(d => normalized(d.weights));
        return text => {
            const q = normalized(vector(text));
            const scores = new Map();
            for (const {label, weights} of docs) {
                let sim = 0, hits = 0;
                for (const [term,w] of weights) {
                    if (q.has(term)) { sim += w*q.get(term); hits += term[0] === '~' ? 1 : 4; }
                }
                if (hits >= 3 && sim > .23) scores.set(label, (scores.get(label) || 0) + sim**3);
            }
            const [a,b] = Array.from(scores).sort((a,b) => b[1] - a[1]);
            return a && a[1] >= .085 && (!b || a[1] > b[1]*1.45) ? a[0] : '';
        };
    }
    const classifiers = Object.entries(training).map(([k, rows]) => [k, train(rows)]);
    window.MultiSAIDIntent = question => Object.fromEntries(classifiers.map(([k, predict]) => [k, predict(question)]));
})();
