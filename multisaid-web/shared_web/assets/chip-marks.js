// Experiment-level archived peak calls. The signal library picker has a separate scope.
(() => {
    'use strict';
    const archive = 'chip-cut-v1.0.0-20260919';
    const key = 'comparePeaks';
    function compatible({catalog, experiment:base, studyEvidence:study}) {
        const options = new Map();
        // The corrected GSE226425 supplement supersedes part of this earlier archive.
        if (base.study === 'GSE226425' || study?.study !== base.study ||
            catalog?.archive !== archive || catalog.mode !== 'archive_evidence_only' ||
            catalog.summary?.public_status !== 'HOLD' || study.source?.release !== archive ||
            study.source.coordinates !== '0-based, half-open' ||
            study.source.releaseCatalogSha256 !== '0dfdbd87b1ff268257b07a246cdabb3ddbf8e9525af49d288b8924c7e4625dc2') return options;
        function valid(exp) {
            const record = study.experiments?.[exp.id];
            const ids = exp.replicates;
            return record && ['study','species','assembly','assay'].every(k => base[k] && exp[k] === base[k]) &&
                ['study','assembly','target'].every(k => exp[k] && record[k] === exp[k]) &&
                ['broadPeak','narrowPeak'].includes(exp.peak_type) && exp.fallback === false &&
                Array.isArray(ids) && ids.length && ids.length === new Set(ids).size &&
                ids.every(id => /^GSM\d+$/.test(id)) && record.libraries?.length === ids.length &&
                ids.every(id => record.libraries.some(lib => lib.gsm === id));
        }
        if (!valid(base)) return options;
        for (const exp of catalog.experiments) {
            if (!valid(exp) || exp.id === base.id || exp.replicates.some(id => base.replicates.includes(id))) continue;
            if (exp.target === base.target && (exp.peak_type !== base.peak_type || !base.method || exp.method !== base.method)) continue;
            options.set(exp.id,exp);
        }
        return options;
    }

    async function read(exp, locus, size, signal) {
        const calls = [], seen = new Set();
        let previousStart = -1;
        const invalid = () => Error('Incomplete or mismatched peak data. No overlap was calculated.');
        for (let offset = 0; ; offset += 80) {
            const query = new URLSearchParams({experiment:exp.id, ...locus, offset});
            const response = await fetch('/api/review/chromatin/interval?'+query,{signal});
            if (!response.ok) throw Error('Could not load both peak sets. Try again or choose a smaller interval.');
            const page = await response.json();
            signal.throwIfAborted();
            if (page.experiment !== exp.id || page.assembly !== exp.assembly || page.peak_type !== exp.peak_type ||
                page.chrom !== locus.chrom || page.start0 !== locus.start || page.end0 !== locus.end ||
                page.offset !== offset || page.page_size !== 80 || 'peak_set' in page ||
                !Array.isArray(page.rows) || page.rows.length > 80 || (offset && !page.rows.length) ||
                (page.next_offset !== null && (page.rows.length !== 80 || page.next_offset !== offset+80))) throw invalid();
            for (const {start0:left,end0:right,name} of page.rows) {
                if (!/^peak_\d{7}$/.test(name) || seen.has(name) || !Number.isSafeInteger(left) ||
                    !Number.isSafeInteger(right) || left < 0 || left >= right || right > size ||
                    left >= locus.end || right <= locus.start || left < previousStart) throw invalid();
                previousStart = left;
                seen.add(name);
                calls.push([Math.max(locus.start,left), Math.min(locus.end,right)]);
            }
            if (calls.length > exp.peaks) throw invalid();
            if (page.next_offset === null) return calls;
            if (calls.length >= 800) throw Error('More than 800 peaks in one set. Zoom in to compare the full interval.');
        }
    }

    // Sweep simultaneous half-open boundaries together. Depth counts prevent nested calls
    // from duplicating coverage or ending a span early.
    function partition(pair) {
        const events = [];
        pair.forEach((calls,i) => {
            for (const [start,end] of calls) events.push([start,i,1],[end,i,-1]);
        });
        events.sort((a,b) => a[0]-b[0]);
        const depth = [0,0], spans = [], bp = [0,0,0,0];
        let start = 0;
        for (const [end,i,delta] of events) {
            const mask = Number(depth[0]>0) + 2*Number(depth[1]>0);
            if (mask && end > start) {
                bp[mask] += end-start;
                const last = spans.at(-1);
                if (last?.mask === mask && last.end === start) last.end = end;
                else spans.push({start,end,mask});
            }
            start = end;
            depth[i] += delta;
        }
        const union = bp[1]+bp[2]+bp[3];
        return {spans,bp,union,jaccard:union ? bp[3]/union : null};
    }

    function mount(ctx, ui, change) {
        const {el,svg,metric,note,select,field,block,button,table,details,link,state,subrequest,locusName} = ui;
        const {experiment:base, studyEvidence:study} = ctx;
        const options = compatible(ctx);
        const requested = new URLSearchParams(location.search).getAll(key);
        const describe = exp => exp.target+' · '+exp.replicates.join(' + ')+' · '+
            study.experiments[exp.id].libraries.map(lib => lib.title || lib.condition).filter(Boolean).join(' / ');
        if (!options.size && !requested.length) return;
        const card = block(ctx.sections.genome,'Peak overlap between experiments');
        card.classList.add('chip-marks');
        card.id = 'cross-mark-peaks';
        const picker = select([['','Choose another experiment']]);
        for (const same of [true,false]) {
            const group = el('optgroup');
            group.label = same ? 'Same mark · '+base.target : 'Other marks';
            for (const [id,exp] of options) {
                if ((exp.target === base.target) === same) group.append(new Option(describe(exp),id));
            }
            if (group.childElementCount) picker.append(group);
        }
        const output = el('div');
        const selection = note('');
        selection.classList.add('chip-mark-selection');
        if (options.size) {
            card.append(note('Compare archived peaks in this interval. Check the specimen and condition in each experiment before interpreting overlap. The signal library selection only affects the tracks above.'),
                note('A · '+describe(base)),field('Compare peaks with',picker),selection);
        }
        card.append(output);
        if (requested.length === 1 && options.has(requested[0])) picker.value = requested[0];
        else if (requested.length) output.append(state('The linked peak comparison is unavailable for this experiment.'));
        function showSelection() {
            selection.textContent = picker.value ? 'B · '+describe(options.get(picker.value)) : '';
            selection.style.display = options.get(picker.value)?.target === base.target ? 'block' : '';
            picker.title = selection.textContent;
        }
        showSelection();
        picker.addEventListener('change',() => { showSelection(); change(); });

        function render(exps,pair,locus) {
            const {bp,spans,union,jaccard} = partition(pair);
            const [a,b] = exps.map(exp => exp.target);
            const same = a === b;
            const labels = ['',same ? 'A only' : a+' only',same ? 'B only' : b+' only','Both'];
            const titles = same ? ['A · '+a,'B · '+b] : [a,b];
            const fraction = mask => (bp[mask]+bp[3]) ? bp[3]/(bp[mask]+bp[3]) : null;
            const score = union ? metric(bp[3])+' shared bp of '+metric(union)+' bp in either set · Jaccard '+metric(jaccard)
                : 'Neither set has peaks in this interval. Jaccard is undefined.';
            const view = el('div',null,'chip-mark-result');
            view.append(state(score),note(base.study+' · '+base.assay+' · '+base.assembly+' · '+locusName(locus)+
                ' · 0-based, half-open. Each base counts once per set.'));
            if (same) view.append(note('Shared coverage across conditions does not establish replication.'));
            const rows = [];
            for (const mask of [1,2,3]) {
                const total = mask === 3 ? bp[3] : bp[mask]+bp[3];
                const row = el('div',null,'chip-mark-row');
                const label = el('div',null,'chip-pair-line');
                const coverage = mask === 3 || !total ? '' : ' · '+metric(Number((100*fraction(mask)).toPrecision(4)))+'% shared';
                label.append(el('span',mask === 3 ? 'Shared' : titles[mask-1]),
                    el('span',metric(total)+' bp'+(mask===3 ? '' : ' · '+metric(bp[mask])+' unique')+coverage));
                const plot = svg('svg',{viewBox:'0 0 '+(locus.end-locus.start)+' 1',preserveAspectRatio:'none','aria-hidden':'true'});
                for (const span of spans) {
                    if ((span.mask & mask) !== mask) continue;
                    plot.append(svg('rect',{x:span.start-locus.start,width:span.end-span.start,height:1,
                        fill:['','#337ab7','#49857b','#284762'][mask]}));
                }
                row.append(label,plot);
                view.append(row);
                if (mask !== 3) {
                    const exp = exps[mask-1];
                    const url = new URL(location.href);
                    url.search = new URLSearchParams({dataset:exp.id,...locus});
                    url.hash = 'genome';
                    rows.push([link(titles[mask-1],url.href),exp.replicates.join(' + '),exp.peak_type,metric(pair[mask-1].length),exp.method]);
                }
            }
            view.append(note('Scientific use HOLD. Matching study and assembly do not guarantee matched specimens. Overlap alone cannot establish co-binding or a chromatin state.'),
                details('Peak sources and calls',table('Peak sources',['Mark','Libraries','Format','Calls in interval','Method'],rows)));
            if (union) {
                const download = button('Download overlap TSV',() => {
                    const header = ['archive','review','study','assembly','chrom','window_start0','window_end0',
                        'experiment_A','experiment_B','start0','end0','bp','membership','shared_bp','union_bp','jaccard',
                        'mark_A','mark_B','libraries_A','libraries_B','fraction_A_shared','fraction_B_shared'];
                    const lines = spans.map(s => [archive,'HOLD',base.study,base.assembly,locus.chrom,locus.start,locus.end,
                        base.id,exps[1].id,s.start,s.end,s.end-s.start,labels[s.mask],bp[3],union,jaccard,
                        a,b,base.replicates.join(','),exps[1].replicates.join(','),fraction(1),fraction(2)]);
                    const blob = new Blob([[header,...lines].map(r => r.join('\t')).join('\n')+'\n'],{type:'text/tab-separated-values'});
                    const url = URL.createObjectURL(blob);
                    const save = link('Download',url);
                    save.download = [base.study,a,same ? base.replicates[0]+'-'+exps[1].replicates[0] : b,locus.chrom,locus.start,locus.end,'overlap.tsv'].join('-');
                    save.click();
                    setTimeout(() => URL.revokeObjectURL(url),30000);
                });
                view.append(details('Inspect '+metric(spans.length)+' segments',table('Peak membership',
                    ['Start','End','Length (bp)','Peaks'],spans.map(s => [metric(s.start),metric(s.end),metric(s.end-s.start),labels[s.mask]]))),download);
            }
            output.replaceChildren(view);
        }

        let request;
        async function update(locus) {
            request?.abort();
            const other = options.get(picker.value);
            if (!other) {
                if (request) output.replaceChildren();
                return;
            }
            if (!locus) return output.replaceChildren(state('Choose a valid interval above to compare peaks.'));
            const task = request = subrequest(ctx.signal);
            const finish = window.MultiSAIDLoading?.start('Comparing peak sets…',{signal:task.signal});
            output.replaceChildren(state('Reading both peak sets…'));
            try {
                const exps = [base,other];
                const pair = await Promise.all(exps.map(exp => read(exp,locus,ctx.chromosomes[locus.chrom],task.signal)));
                if (!task.signal.aborted) render(exps,pair,locus);
            } catch (error) {
                if (!task.signal.aborted) {
                    task.abort();
                    output.replaceChildren(state(error.message),button('Retry overlap',() => { picker.focus({preventScroll:true}); update(locus); }));
                }
            } finally { finish?.(); }
        }
        return {update, available:options.size>0, sync(url) {
            if (picker.value) url.searchParams.set(key,picker.value);
            else url.searchParams.delete(key);
        }};
    }
    window.chipMarks = {mount,compatible,partition,read};
})();
