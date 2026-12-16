// Two distinct actions. The back link restores the original workspace. A result
// link opens the interval returned by the API, even after switching libraries.
(() => {
    'use strict';
    const page = document.querySelector('.epi-viewer');
    const back = page.querySelector('a.back-link');
    const source = new URL(back.href); // catalog-return.js validated the path and origin
    const assay = source.pathname.split('/')[2];
    const origin = source.searchParams.get('dataset');
    const nav = document.createElement('nav');
    nav.className = 'epi-viewer-links';
    nav.setAttribute('aria-label', 'Return to sample analysis');
    back.before(nav);
    nav.append(back);
    if (origin) {
        back.textContent = assay === 'chromatin' ? '← Back to original experiment' : '← Back to original sample';
        const section = new URLSearchParams(location.search).get('returnSection');
        if (['regions', 'genome', 'wg-private-sites', 'wg-original-genome'].includes(section))
            back.href = source.pathname + source.search + '#' + section;
        const browser = new URL(source.pathname, source.origin);
        const filters = ['q','page','sort','order','offset','species','study','condition','tissue','platform',
            'umap','assay','target','bias','mask'];
        if (assay !== 'chromatin') filters.push('assembly');
        for (const key of filters) {
            if (source.searchParams.has(key)) browser.searchParams.set(key, source.searchParams.get(key));
        }
        const browse = document.createElement('a');
        browse.textContent = 'Sample Browser';
        browse.href = browser.pathname + browser.search;
        nav.append(browse);
    }
    // The independent view may have moved to a different library. Only carry
    // sample-specific controls over for the same library or its curated alias.
    function detail({dataset, assembly, chrom, start, end, aliases = [], gene}) {
        const same = origin && (origin === dataset || aliases.includes(origin));
        const url = same ? new URL(source) : new URL(source.pathname, source.origin);
        const params = url.searchParams;
        const interval = chrom + ':' + start + '-' + end;
        const previous = params.get('locus') || params.get('chrom') + ':' + params.get('start') + '-' + params.get('end');
        if (!same) params.set('dataset', dataset);
        if (assay !== 'methylation' && previous !== interval) params.delete('gene');
        if (gene) params.set('gene', gene);
        if (assay === 'methylation') {
            const oldTrack = params.get('wg.track') || previous;
            // A mask comparison can span 1 Mb. Open its full original track
            // without overwriting a separate, shorter corrected CpG query.
            if (end - start > 200000) {
                if (!same) params.set('assembly', assembly);
                if (!params.has('wg.sites') && /^([\w.-]+):(\d+)-(\d+)$/.test(previous)) {
                    const [, a, b] = previous.split(/[:-]/);
                    if (+b - +a > 200000) {
                        for (const key of ['chrom','start','end','depth','locus','wg.highlight','wg.sites.offset'])
                            params.delete(key);
                    }
                }
                params.set('wg.track', interval);
                params.delete('wg.bin');
                url.hash = 'wg-original-genome';
                return url.pathname + url.search + url.hash;
            }
            if (same && oldTrack !== interval && /^[\w.-]+:\d+-\d+$/.test(oldTrack))
                params.set('wg.track', oldTrack);
            if ((params.get('wg.sites') || previous) !== interval) {
                params.delete('wg.sites.offset');
                params.delete('wg.highlight');
            }
            params.delete('wg.sites');
        }
        // In the ATAC and WGBS catalogs assembly doubles as a filter. Returning
        // to an unfiltered catalog must not introduce a new assembly restriction.
        if (assay === 'chromatin' || !same || params.has('assembly')) params.set('assembly', assembly);
        for (const [name, value] of Object.entries({chrom, start, end})) params.set(name, value);
        if (assay !== 'chromatin') params.set('locus', interval);
        else params.delete('locus');
        url.hash = assay === 'methylation' ? 'wg-private-sites' : 'genome';
        return url.pathname + url.search + url.hash;
    }
    window.epigenomicsViewer = Object.freeze({detail});
})();
