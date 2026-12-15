// GSE312129 family SOFT and archived matrix/fragment manifests. The GEO
// accession hosting a filtered multiome matrix is the immutable API key.
// The paired ATAC accession hosts the fragments, not a second sample.
(() => {
    'use strict';
    const pairs = new Map([
        ['GSM9338143', ['GSM9338144', 'SSc1']],
        ['GSM9338145', ['GSM9338146', 'SSc2']],
        ['GSM9338147', ['GSM9338148', 'SSc3']],
        ['GSM9338149', ['GSM9338150', 'SSc4']],
        ['GSM9338151', ['GSM9338152', 'SSc5']],
        // GEX title reads SS62. Both source files carry the SSC6 label.
        ['GSM9338153', ['GSM9338154', 'SSc6']],
        ['GSM9338155', ['GSM9338156', 'SSc7']],
        ['GSM9338157', ['GSM9338158', 'SSc8']],
        ['GSM9338159', ['GSM9338160', 'SSc9']],
        ['GSM9338161', ['GSM9338162', 'SSc10']],
        ['GSM9338163', ['GSM9338164', 'HC1']],
        ['GSM9338165', ['GSM9338166', 'HC2']],
        ['GSM9338167', ['GSM9338168', 'HC3']],
        ['GSM9338169', ['GSM9338170', 'HC4']],
    ]);
    function info({study, accession, sample}) {
        const key = accession || sample;
        if (study === 'GSE254758' && key === 'GSE254758_Multiome') {
            return {pooled:true, title:'GSE254758_Multiome.zip'};
        }
        const pair = study === 'GSE312129' && pairs.get(key);
        if (!pair) return {atac:key?.match(/^GSM\d+(?=[_.-]|$)/)?.[0]};
        const [atac, name] = pair;
        return {atac, matrix:key, name, title:'Multiome, ' + name + ', whole skin, ATAC',
            condition:name.startsWith('HC') ? 'Healthy control' : 'Systemic sclerosis'};
    }
    function label(record) {
        const {atac,name,pooled} = info(record);
        if (pooled) return 'GSE254758 · pooled';
        return name ? atac + ' · ' + name : atac || record.accession || record.sample;
    }
    // Resolve short GEO links only against the live catalog. Do not infer
    // a sample from a prefix shared by multiple libraries or a study ID.
    function resolve(records, value) {
        const matches = records.filter(r => {
            const key = r.accession || r.sample;
            const {atac} = info(r);
            return value === r.id || value === key || value === atac ||
                (atac && r.id && value === [r.species,r.study,atac].join(':'));
        });
        return matches.length === 1 ? matches[0] : null;
    }
    // A gene is a label for one linked interval. Manual panning, zooming or
    // editing the locus must not associate a new region with the old gene.
    function geneAt({chrom,start,end},assembly) {
        const params=new URLSearchParams(location.search);
        if (params.getAll('gene').length!==1) return null;
        if (params.has('assembly')) {
            const given=params.get('assembly');
            const reference=({hg38:'GRCh38',mm10:'GRCm38',mm39:'GRCm39'})[given] || given;
            if (params.getAll('assembly').length!==1 || reference!==assembly) return null;
        }
        const fields=['chrom','start','end'];
        const split=fields.some(key=>params.has(key));
        if (split && (fields.some(key=>params.getAll(key).length!==1) || params.get('chrom')!==chrom ||
            Number(params.get('start'))!==start || Number(params.get('end'))!==end)) return null;
        if (params.has('locus') && (params.getAll('locus').length!==1 ||
            params.get('locus').replaceAll(',','')!==chrom+':'+start+'-'+end)) return null;
        return split || params.has('locus') ? params.get('gene') : null;
    }
    window.atacSources = Object.freeze({info, label, resolve, geneAt});
})();
