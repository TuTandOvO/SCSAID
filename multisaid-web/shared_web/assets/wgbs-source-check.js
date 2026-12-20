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
        return pct(measure.percent) + ' (' + format(measure.sites) + ' CpG records, summed depth ' + format(measure.depth) + ')';
    }
    // From wgbs/paper_checks/human-windows.csv. The maximum can move when sites are matched.
    const matchedWindows = {
        GSM3633635: { chrom: 'chr12', start: 1010000, sites: 108, encode: 87.229672, corrected: 88.553497, peakStart: 1010000, peakDiff: 1.323825 },
        GSM3633681: { chrom: 'chr1', start: 1070000, sites: 90, encode: 65.729358, corrected: 63.23319, peakStart: 1060000, peakDiff: 2.957815 },
        GSM3633992: { chrom: 'chrX', start: 1020000, sites: 235, encode: 76.096311, corrected: 77.18726, peakStart: 1040000, peakDiff: 1.752459 }
    };
    function encodeCheck(body, entry, file, sample) {
        const bins = entry.bins;
        const shared = matchedWindows[sample];
        if (entry.assembly !== 'GRCh38' || entry.chrom !== shared.chrom || bins.length !== 10 ||
            bins.some((b, i) => b.start !== 1000000 + 10000 * i)) throw Error('Unexpected comparison interval');
        const diff = b => Math.abs(b.multiSAID.percent - b.source.percent);
        const ordered = [...bins].sort((a, b) => diff(a) - diff(b));
        const median = (diff(ordered[4]) + diff(ordered[5])) / 2;
        const max = ordered.at(-1);
        if (max.start !== shared.start) throw Error('Unexpected comparison window');
        body.append(element('p', 'The three human skin libraries in MultiSAID represent two donors. GSM3633681 and GSM3633992 share a donor and cannot count as independent replicates.'));
        body.append(element('p', 'This check covers ten consecutive 10 kb windows on GRCh38 ' + entry.chrom +
            '. It cannot estimate genome-wide agreement. Coordinates start at zero and exclude the end position.'));
        body.append(element('p', 'Original counts. Each track used strand records with at least five reads, so the CpGs can differ. The median absolute difference in depth-weighted methylation was ' +
            median.toFixed(2) + ' percentage points. The largest was ' + diff(max).toFixed(2) + ' points at ' +
            interval(entry.chrom, max.start) + '. ENCODE measured ' + observation(max.source) +
            ' and MultiSAID measured ' + observation(max.multiSAID) + '.'));
        const gap = Math.abs(shared.encode - shared.corrected).toFixed(2);
        const largest = shared.peakStart === max.start
            ? 'This was the largest difference across the ten windows after matching.'
            : 'The largest difference after matching was ' + shared.peakDiff.toFixed(2) +
              ' points at ' + interval(entry.chrom, shared.peakStart) + '.';
        body.append(element('p', 'Matched sites after masking. Combining strands in that window left ' +
            format(shared.sites) + ' CpGs with at least five reads in both tracks. ENCODE measured ' +
            pct(shared.encode) + ' and corrected MultiSAID measured ' + pct(shared.corrected) +
            ', a difference of ' + gap + ' percentage points. ' + largest));
        body.append(link('ENCODE CpG track ' + file, 'https://www.encodeproject.org/files/' + file + '/'));
    }
    function honCheck(body, bins) {
        body.append(element('p', 'Three 10 kb windows surrounding skin loci from Hon et al., Supplementary Table 1. The author’s mm9 CpG calls were mapped by interval to the corresponding mm10 windows. Each track used a minimum depth of 5. The authors combined strands before filtering.'));
        const list = document.createElement('ul');
        for (const bin of bins) {
            list.append(element('li', interval('chr1', bin.mm10BinStart) + ' (mm10, 0-based, end exclusive). Author: ' +
                observation(bin.source) + '. MultiSAID measured ' + observation(bin.multiSAID) + '.'));
        }
        body.append(list, element('p', 'The 15 sequencing runs for this skin library came from one mouse. The paper’s cross-tissue differential regions require other tissues.'),
            link('Hon et al., Supplementary Table 1', 'https://www.nature.com/articles/ng.2746'), ' · ',
            link('Published skin CpG calls', geo('GSM1051162')));
    }
    function camachoCheck(body, groups, sample) {
        const groupKey = Object.keys(groups).find(key => groups[key].samples.some(row => row.sample === sample));
        if (!groupKey) return false;
        const dorsal = groupKey.startsWith('dorsal_');
        const group = groups[groupKey], member = group.samples.find(row => row.sample === sample);
        const tissue = dorsal ? 'dorsal skin' : 'tail epidermis';
        body.append(element('p', 'The original inventory reports ' + pct(member.percent) +
            ' genome-wide read-weighted CpG methylation for this ' + groupNames[groupKey] + ' ' + tissue + ' library. Each mouse contributes equally to its group mean.'));
        const keys = dorsal ? ['dorsal_young', 'dorsal_old', 'dorsal_old_treated'] : ['tail_young', 'tail_old'];
        const means = keys.map(k => pct(groups[k].meanOfSpecimenPercents) + ' for ' + groupNames[k] + ' mice (n = ' + groups[k].samples.length + ')');
        body.append(element('p', 'Original group means for ' + tissue + ' were ' + means.slice(0, -1).join(', ') + ' and ' + means.at(-1) + '.'));
        body.append(element('p', 'The corrected profiles combine both strands at CpGs with at least five reads after masking. Their percentages can differ from the original inventory.'));
        const interpretation = dorsal
            ? 'The lower mean with age and higher mean after OSKM match the directions in Fig. 1B–E. The paper averaged 150 bp informME windows. Both comparisons share the same four aged controls. This check covers direction only.'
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
                    encodeCheck(body, data.encode[record.sample], file[1], record.sample);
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
