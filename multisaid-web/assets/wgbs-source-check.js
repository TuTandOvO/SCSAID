(() => {
    'use strict';
    const encodeLibraries = {
        GSM3633635: ['GSE127285', 'ENCFF219GCQ'],
        GSM3633681: ['GSE127290', 'ENCFF649IEY'],
        GSM3633992: ['GSE127326', 'ENCFF121VIX']
    };
    const groupNames = {
        dorsal_young: 'young control', dorsal_old: 'aged control', dorsal_old_treated: 'aged OSKM-treated',
        tail_young: 'young control', tail_old: 'aged control'
    };
    const format = value => value.toLocaleString('en-US');
    const pct = value => value.toFixed(2) + '%';
    const geo = id => 'https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=' + encodeURIComponent(id);
    function element(tag, text) {
        const el = document.createElement(tag);
        el.textContent = text;
        return el;
    }
    function link(title, href) {
        const el = element('a', title);
        el.href = href;
        return el;
    }
    function interval(chrom, start) {
        return chrom + ':' + format(start) + '–' + format(start + 10000);
    }
    function observation(measure) {
        return pct(measure.percent) + ' (' + format(measure.sites) + ' CpG records, depth ' + format(measure.depth) + ')';
    }
    function encodeCheck(body, entry, file) {
        const bins = entry.bins;
        const diff = b => Math.abs(b.multiSAID.percent - b.source.percent);
        const ordered = [...bins].sort((a, b) => diff(a) - diff(b));
        const middle = Math.floor(ordered.length / 2);
        const median = (diff(ordered[middle]) + diff(ordered[Math.floor((ordered.length - 1) / 2)])) / 2;
        const max = ordered[ordered.length - 1];
        body.append(element('p', 'Across ' + bins.length + ' consecutive 10 kb windows on ' + entry.assembly + ' ' + entry.chrom +
            ', the median absolute difference in depth-weighted CpG methylation was ' + median.toFixed(2) + ' percentage points. Both tracks used a minimum depth of 5.'));
        body.append(element('p', 'Largest difference: ' + diff(max).toFixed(2) + ' percentage points at ' +
            interval(entry.chrom, max.start) + ' (0-based, end exclusive). ENCODE: ' + observation(max.source) +
            '. multiSAID: ' + observation(max.multiSAID) + '.'));
        body.append(link('ENCODE CpG track ' + file, 'https://www.encodeproject.org/files/' + file + '/'));
    }
    function honCheck(body, bins) {
        body.append(element('p', 'Three 10 kb windows surrounding skin loci from Hon et al., Supplementary Table 1. The author’s mm9 CpG calls were mapped by interval to the corresponding mm10 windows. Each track used a minimum depth of 5; the author combined strands before filtering.'));
        const list = document.createElement('ul');
        for (const bin of bins) {
            list.append(element('li', interval('chr1', bin.mm10BinStart) + ' (mm10, 0-based, end exclusive). Author: ' +
                observation(bin.source) + '. multiSAID: ' + observation(bin.multiSAID) + '.'));
        }
        body.append(list, element('p', 'This comparison covers methylation in one skin library. The paper’s cross-tissue differential regions require other tissues.'),
            link('Hon et al., Supplementary Table 1', 'https://www.nature.com/articles/ng.2746'), ' · ',
            link('Published skin CpG calls', geo('GSM1051162')));
    }
    function camachoCheck(body, groups, sample) {
        const groupKey = Object.keys(groups).find(key => groups[key].samples.some(row => row.sample === sample));
        if (!groupKey) return false;
        const dorsal = groupKey.startsWith('dorsal_');
        const group = groups[groupKey], member = group.samples.find(row => row.sample === sample);
        const tissue = dorsal ? 'dorsal skin' : 'tail epidermis';
        body.append(element('p', 'This ' + groupNames[groupKey] + ' ' + tissue + ' library had ' + pct(member.percent) +
            ' genome-wide read-weighted CpG methylation. Each library contributes equally to its group mean.'));
        const keys = dorsal ? ['dorsal_young', 'dorsal_old', 'dorsal_old_treated'] : ['tail_young', 'tail_old'];
        const means = keys.map(k => groupNames[k] + ' ' + pct(groups[k].meanOfSpecimenPercents) + ' (n = ' + groups[k].samples.length + ')');
        body.append(element('p', 'Group means for ' + tissue + ': ' + means.join(', ') + '.'));
        const interpretation = dorsal
            ? 'The lower mean with age and higher mean after OSKM match the directions in Fig. 1B–E. The paper averaged 150 bp informME windows. This check covers direction only.'
            : 'Tail libraries were summarized separately. The published Fig. 1B–E comparison used dorsal skin.';
        body.append(element('p', interpretation), link('Camacho et al., Fig. 1', 'https://doi.org/10.1038/s44320-026-00195-9'), ' · ',
            link('Submitted study groups', geo('GSE231658')));
        return true;
    }
    window.renderWgbsSourceCheck = async (host, record) => {
        const finishLoading = window.MultiSAIDLoading?.start("Loading study evidence…");
        try {
            const details = document.createElement('details');
            const body = document.createElement('div');
            details.append(element('summary', 'Comparison with published data'), body);
            host.append(details);
            try {
                const response = await fetch('/assets/wgbs-paper-checks.json');
                if (!response.ok) throw Error('Source checks unavailable');
                const data = await response.json();
                const file = encodeLibraries[record.sample];
                if (file && file[0] === record.study && data.encode[record.sample]?.assembly === record.reference) {
                    encodeCheck(body, data.encode[record.sample], file[1]);
                } else if (record.study === 'GSE42836' && record.sample === 'GSM1051162' && record.reference === 'GRCm38') {
                    honCheck(body, data.hon);
                } else if (record.study === 'GSE231658' && record.reference === 'GRCm38' && camachoCheck(body, data.camacho, record.sample)) {
                    return;
                } else {
                    body.textContent = 'No published-data comparison is available for this library.';
                }
            } catch {
                body.textContent = 'Published-data comparisons could not be loaded.';
            }
        } finally {
            finishLoading?.();
        }
    };
})();
