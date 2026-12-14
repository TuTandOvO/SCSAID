// Compare native CPM tracks. Peak calls, annotations and all other panels stay on the primary experiment.
(() => {
    'use strict';
    const release = '20261125-chromatin-v1';
    const archive = 'chip-cut-v1.0.0-20260919';
    function compatible(ctx, primary) {
        const {catalog, experiment:exp, studyEvidence:study} = ctx;
        const choices = new Map();
        if (catalog?.archive !== archive || catalog.mode !== 'archive_evidence_only' ||
            catalog.summary?.public_status !== 'HOLD' || study?.source?.release !== archive ||
            study.study !== exp.study || !exp.replicates.includes(primary) ||
            (exp.study === 'GSE226425' && exp.target === 'H3K4me3')) return choices;
        const base = study.experiments[exp.id];
        const ref = base?.libraries?.find(row => row.gsm === primary);
        if (!base?.group || !ref?.countUnit || !ref.layout) return choices;
        const seen = new Set();
        for (const candidate of catalog.experiments) {
            const record = study.experiments[candidate.id];
            if (!['study','species','assembly','assay','target'].every(k => exp[k] && candidate[k] === exp[k]) ||
                !record || record.group !== base.group || !['study','assembly','target'].every(k => record[k] === exp[k]) ||
                !Array.isArray(record.libraries) || !Array.isArray(candidate.replicates) ||
                record.libraries.length !== candidate.replicates.length ||
                new Set(record.libraries.map(r => r.gsm)).size !== record.libraries.length ||
                !record.libraries.every(r => candidate.replicates.includes(r.gsm))) continue;
            for (const library of record.libraries) {
                const id = library.gsm;
                if (seen.has(id)) { choices.delete(id); continue; }
                seen.add(id);
                if (/^GSM\d+$/.test(id) && library.layout === ref.layout && library.countUnit === ref.countUnit) {
                    choices.set(id, {library, experiment:candidate});
                }
            }
        }
        if (!choices.has(primary)) choices.clear();
        return choices;
    }

    function validate(bins, locus) {
        const span = locus.end-locus.start, count = Math.min(96,span);
        const edge = i => locus.start + Math.floor(i*span/count);
        if (!Array.isArray(bins) || bins.length !== count) throw Error('Unexpected CPM bin count.');
        for (let i=0; i<count; ++i) {
            const b=bins[i];
            if (!b || b.start!==edge(i) || b.end!==edge(i+1) ||
                !Number.isSafeInteger(b.covered) || b.covered<0 || b.covered>b.end-b.start ||
                (b.covered===0 ? b.value!==null : !Number.isFinite(b.value) || b.value<0)) {
                throw Error('Signal bins do not match the requested interval or coverage.');
            }
        }
    }

    function exportText(pair, locus) {
        const headers=['release','archive','review','study','species','assembly','assay','target',
            'chrom','start0','end0','experiment_A','library_A','covered_bp_A','mean_CPM_A',
            'experiment_B','library_B','covered_bp_B','mean_CPM_B','layout','count_unit'];
        const {experiment:exp,library}=pair[0];
        const lines=pair[0].bins.map((b,i)=>[release,archive,'HOLD',exp.study,exp.species,exp.assembly,
            exp.assay,exp.target,locus.chrom,b.start,b.end,
            ...pair.flatMap(t=>[t.experiment.id,t.library.gsm,t.bins[i].covered,t.bins[i].value ?? 'NA']),
            library.layout,library.countUnit]);
        return [headers,...lines].map(row=>row.map(v=>{
            const s=String(v);
            if (/^[=+@-]|[\t\r\n]/.test(s)) throw Error('Invalid track metadata.');
            return s;
        }).join('\t')).join('\n')+'\n';
    }

    function render(root,pair,locus,ui) {
        const {el,svg,metric,note,field,link,details,table,locusName}=ui;
        const [a,b]=pair, ids=pair.map(t=>t.library.gsm);
        const output=exportText(pair,locus);
        const panel=el('div',null,'chip-aligned');
        panel.append(note(locusName(locus)+' · '+a.experiment.assembly+' · '+a.experiment.study+
            ' · '+a.experiment.target+' · '+a.experiment.assay+' · Scientific review HOLD'));
        const max=Math.max(0,...pair.flatMap(t=>t.bins.map(bin=>bin.value ?? 0)));
        const frames=el('div',null,'chip-pair-frames');
        const cursors=[], values=[];
        const x=bp=>1000*(bp-locus.start)/(locus.end-locus.start);
        const picker=el('input');
        picker.type='range';picker.min=0;picker.max=a.bins.length-1;picker.step=1;picker.value=0;
        const position=el('span');
        for (const [j,t] of pair.entries()) {
            const id=ids[j], tag=j?'B':'A', row=el('div',null,'chip-pair-row');
            const label=el('span',tag+' · '+id), reading=el('span');
            values.push(reading);
            const heading=el('div',null,'chip-pair-line');
            heading.append(label,reading);
            const graph=svg('svg',{viewBox:'0 0 1000 100',preserveAspectRatio:'none',role:'img',
                'aria-label':id+' mean CPM, scale 0 to '+metric(max)});
            for (const bin of t.bins) {
                if (bin.value===null) continue;
                const h=max ? Math.max(2,bin.value/max*100) : 2;
                const bar=svg('rect',{x:x(bin.start),width:x(bin.end)-x(bin.start),y:100-h,height:h,
                    fill:j?'#2189ad':'#337ab7'});
                graph.append(bar);
            }
            const cursor=svg('rect',{y:0,height:100,fill:'#253c56','fill-opacity':.13,stroke:'#253c56',
                'stroke-width':1,'vector-effect':'non-scaling-stroke'});
            cursors.push(cursor);
            graph.append(cursor);
            function inspect(event) {
                const rect=graph.getBoundingClientRect();
                const bp=locus.start+Math.floor((event.clientX-rect.left)/rect.width*(locus.end-locus.start));
                const index=t.bins.findIndex(bin=>bp<bin.end);
                picker.value=index<0 ? t.bins.length-1 : index;
                update();
            }
            graph.addEventListener('pointermove',e=>{if(e.pointerType==='mouse') inspect(e);});
            graph.addEventListener('click',inspect);
            row.append(heading,graph);
            frames.append(row);
        }
        function update() {
            const i=Number(picker.value), bin=a.bins[i];
            position.textContent=locus.chrom+':'+metric(bin.start)+'–'+metric(bin.end)+' · Bin '+(i+1)+' of '+a.bins.length;
            pair.forEach((t,j)=>{
                const {covered,value}=t.bins[i];
                values[j].textContent=covered===0 ? 'No coverage' : metric(value)+' CPM · '+covered+'/'+(bin.end-bin.start)+' bp';
                cursors[j].setAttribute('x',x(bin.start));
                cursors[j].setAttribute('width',x(bin.end)-x(bin.start));
            });
            picker.setAttribute('aria-valuetext',position.textContent+' · A '+values[0].textContent+' · B '+values[1].textContent);
        }
        picker.addEventListener('input',update);
        update();
        const control=field('Inspect aligned bins',picker);
        control.append(position);
        const save=link('Download aligned TSV','data:text/tab-separated-values;charset=utf-8,'+encodeURIComponent(output));
        save.download=ids.join('-')+'-'+locus.chrom+'-'+locus.start+'-'+locus.end+'.tsv';
        const summary=el('div',null,'chip-pair-line');
        summary.append(el('span','Shared scale · 0–'+metric(max)+' CPM'),save);
        panel.append(summary,frames,control);
        for (const [j,t] of pair.entries()) {
            const peer=link((j?'B':'A')+' · '+t.library.gsm,location.pathname+'?'+new URLSearchParams({
                dataset:t.experiment.id,sample:t.library.gsm,...locus})+'#genome');
            const p=note('');
            p.append(peer,' · '+(t.library.title || t.library.condition || 'No submitted title'));
            panel.append(p);
        }
        panel.append(note('Each mean uses covered bases only. A blank span has no measurement. A baseline bar includes measured zero. Only the signal tracks are paired. Peaks and annotations belong to A. These profiles cannot establish differential binding.'));
        panel.append(details('Inspect both signal tracks',table('Aligned CPM signal bins',
            ['Start','End','A covered bp','A mean CPM','B covered bp','B mean CPM'],
            a.bins.map((bin,i)=>[metric(bin.start),metric(bin.end),...pair.flatMap(t=>[metric(t.bins[i].covered),metric(t.bins[i].value)])]))));
        root.replaceChildren(panel);
    }
    const api = {compatible,validate,exportText,render};
    if (typeof module!=='undefined' && module.exports) module.exports=api;
    else window.chipAligned=api;
})();
