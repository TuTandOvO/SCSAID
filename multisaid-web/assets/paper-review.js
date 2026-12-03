/* Frozen paper comparisons used by the ATAC and chromatin sample browsers. */
(() => {
    'use strict';
    const base='/assets/paper-review-20261202/';
    const comparisons={
        GSE201213: [
            ['QC','Barcode filtering','Project depth and TSS filtering preceded doublet removal. The published final barcode list was unavailable.',[
                ['stage','Stage'],['input','Input barcodes'],['project_depth_tss_excluded','Depth / TSS exclusions'],['additional_doublets','Additional doublets'],['project_retained','Project retained'],['author_reported','Paper retained']]],
            ['rule-bounds','Published threshold sensitivity','The author peak-fragment gate alone yields fewer nuclei than the paper reports. The combined estimate uses approximate project TSS and nucleosome metrics.',[
                ['starting_barcodes','Input'],['single_published_gate_upper_bound','Peak-fragment gate'],['including_other_QC_proxies','Combined estimate'],['paper_reported','Paper retained']]],
        ],
        GSE140203: [
            ['label-QC','Neighborhood agreement by author cell type','Fractions of 15 nearest neighbors sharing the author label in the project UMAP and LSI representations. The baseline is the label frequency.',[
                ['author_label','Author cell type'],['nuclei','Nuclei'],['same_label_UMAP','UMAP fraction'],['same_label_LSI','LSI fraction'],['random_baseline','Baseline fraction']]],
        ],
        GSE312129: [
            ['window-sensitivity','COL1A2 accessibility by window','Candidate cell labels. NA denotes a window with no overlapping native feature. The assessed denominator is shown for each group.',[
                ['window','Window'],['chrom','Chromosome'],['start','Start (0-based)'],['end','End (exclusive)'],['group','Group'],['intersecting_features','Features'],['assigned','Assigned'],['detected','Detected'],['assessed','Assessed']]],
        ],
        GSE178758: [
            ['marker-scope','Whole-sample promoter accessibility','The counts cover the whole sample. The paper’s ArchR cluster 1 enrichment was not tested. NA denotes absent feature coverage.',[
                ['gene','Gene'],['overlapping_features','Overlapping features'],['positive_nuclei','Positive nuclei'],['cluster1_enrichment','Cluster 1 enrichment']]],
        ],
        GSE226425: [
            ['caller-comparison','S100A8 promoter and genome-wide peak agreement','GRCh38 chr1:153389573–153392573 (0-based, end exclusive). Jaccard compares base coverage on chr1–22, X and Y with the author peaks. The reviewed calls use MACS2 on the project deduplicated BAM, q = 0.01.',[
                ['arm','Peak set'],['all_contig_rows','Genome-wide calls'],['canonical_unique','Unique canonical peaks'],['bp_jaccard','Jaccard'],['S100A8_call_rows','S100A8 calls'],['S100A8_unique_peaks','S100A8 unique peaks']]],
            ['evidence-partition','Support for original archive intervals','Unique original intervals on canonical chromosomes are grouped by overlap with both the author and the recalled sets. The remaining intervals have unresolved support.',[
                ['unique_project_intervals','Original intervals'],['overlap_author_and_dedup_recall','Supported by both sets'],['remaining_project_intervals','Remaining']]],
        ],
        GSE111009: [
            ['GDNF-unique-peaks','GDNF promoter peak counts','Project calls at GRCh38 chr5:37838541–37841541 (0-based, end exclusive), deduplicated by their genomic boundaries. Author counts use the corresponding hg19 promoter.',[
                ['condition','Condition'],['mark','Mark'],['author_unique_hg19','Author unique (hg19)'],['project_call_rows','Project call rows'],['project_unique_GRCh38','Project unique (GRCh38)'],['project_intervals','Project intervals on chr5']]],
        ],
        GSE212824: [
            ['metric-specific','Krt28 and Krt14 signal','Means and maxima use the same 1,001 bp windows. Units follow each track. Compare the ordering of conditions within each source.',[
                ['gene','Gene'],['GSM','Library'],['condition','Condition'],['author_mean','Author mean'],['project_mean_CPM','Project mean CPM'],['author_max','Author maximum'],['project_max_CPM','Project maximum CPM'],['covered_bp','Covered bp']]],
        ],
        GSE84657: [
            ['HOPX-direction','HOPX promoter contacts and H3K27ac','Study-level comparison for the two donors, day 6 versus day 0. Contact-count changes come from the companion contact assay. H3K27ac ratios use the project signal tracks.',[
                ['contact','Contact'],['chr','Chr'],['start','Start'],['end','End'],['contact_count_change_rep1','Contact change 1'],['contact_count_change_rep2','Contact change 2'],['H3K27ac_ratio_rep1','H3K27ac ratio 1'],['H3K27ac_ratio_rep2','H3K27ac ratio 2']]],
        ],
    };
    const arms={author:'Author',release:'Original release',original_macs3_split:'Original MACS3 (split summits)',
        macs3_unsplit:'MACS3 (unsplit)',macs2_marked:'MACS2 (marked BAM)',macs2_dedup:'Reviewed MACS2 (deduplicated BAM)'};
    const samplesByStudy={
        GSE140203:['GSM4156597'],
        GSE201213:['GSM6052781','GSM6052782','GSM6052783'],
        GSE178758:['GSM5397134','GSM5397135','GSM5397137','GSM5397138','GSM5397139'],
        GSE312129:['GSM9338143','GSM9338145','GSM9338147','GSM9338149','GSM9338151','GSM9338153','GSM9338155',
            'GSM9338157','GSM9338159','GSM9338161','GSM9338163','GSM9338165','GSM9338167','GSM9338169'],
        GSE226425:['GSM7074767','GSM7074768','GSM7074769','GSM7074770','GSM7074771'],
        GSE84657:['GSM2247241','GSM2247244','GSM2247243','GSM2247246'],
        GSE212824:['GSM6553050','GSM6553062'],
        GSE111009:['GSM3020117','GSM3020118','GSM3020119','GSM3020121','GSM3020122','GSM3020123'],
    };
    function relevant(study,samples) {
        return Object.hasOwn(comparisons,study) && samples.some(s=>samplesByStudy[study].includes(s));
    }
    async function lines(file,signal) {
        const response=await fetch(base+file,{signal});
        if (!response.ok) throw Error('The reviewed data could not be loaded.');
        const bytes=new Uint8Array(await response.arrayBuffer());
        const text=bytes[0]===31 && bytes[1]===139
            ? await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text()
            : new TextDecoder().decode(bytes);
        return text.trimEnd().split(/\r?\n/).map(line=>line.split('\t'));
    }
    function display(value) {
        if (Object.hasOwn(arms,value)) return arms[value];
        if (/^-?\d+\.\d+$/.test(value)) return Number(value).toLocaleString('en-US',{maximumSignificantDigits:5});
        return value;
    }
    async function show({study,samples,host,element,table,signal}) {
        const finishLoading = window.MultiSAIDLoading?.start("Loading research evidence…");
        try {
            const response=await fetch(base+study+'.json',{signal});
            if (!response.ok) throw Error('The paper comparison could not be loaded.');
            const data=await response.json();
            for (const [key,title,description,columns] of comparisons[study]) {
                const rows=data[key].filter(row=>{
                    if (study==='GSE212824') return true; // Both conditions are needed for this comparison.
                    const gsm=(row.sample || row.GSM || '').match(/^GSM\d+/)?.[0];
                    return !gsm || samples.includes(gsm);
                });
                if (!rows.length) continue;
                host.append(element('h3',title),element('p',description),
                    table(title,columns.map(c=>c[1]),rows.map(row=>columns.map(([field])=>display(row[field])))));
            }
            if (study==='GSE201213') {
                const form=element('form',null,'atac-controls'),input=element('input'),result=element('div');
                input.required=true;input.placeholder='Exact barcode, including suffix';input.setAttribute('aria-label','Cell barcode');
                const submit=element('button','Find barcode decision');submit.type='submit';form.append(input,submit);
                let records;
                form.onsubmit=async event=>{
                    event.preventDefault();const query=input.value.trim();result.textContent='Looking up barcode…';
                    try {
                        const all=await (records ??= lines('GSE201213-barcodes.tsv.gz',signal).catch(error=>{records=null;throw error;}));
                        const row=all.find(r=>samples.includes(r[0]) && r[1]===query);
                        result.replaceChildren(row ? table('Barcode decision',all[0].map(k=>k.replaceAll('_',' ')),[row])
                            : element('p','No matching barcode in this library.'));
                    } catch(error) { if (!signal.aborted) result.textContent=error.message; }
                };
                host.append(form,result);
            }
        } finally {
            finishLoading?.();
        }
    }
    window.paperReview={relevant,lines,show};
})();
