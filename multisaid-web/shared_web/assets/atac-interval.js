// The underlying service pages the shared human SCREEN registry in genomic order.
'use strict';
window.createAtacIntervalRanking = function ({api, inspect, pageSize, maxOffset}) {
    const get = id => document.getElementById(id);
    const section = get('interval-ranking');
    if (!section) return null;
    const action = get('rank-locus'), status = get('rank-status'), results = get('rank-results');
    const order = get('rank-order'), detection = get('rank-detected'), category = get('rank-class');
    const search = get('rank-search'), download = get('rank-download');
    const prev = get('rank-prev'), next = get('rank-next');
    const decimal = new Intl.NumberFormat('en-US',{maximumSignificantDigits:6});
    const integer = new Intl.NumberFormat('en-US');
    const limit = 12;
    let context, pending, rows = [], filtered = [], start = 0;

    function validate(page, offset, current, seen, previous) {
        const {catalog, fields, libraries} = current;
        const count = libraries.length;
        if (page.assembly !== catalog.assembly || page.chrom !== fields.chrom ||
            page.start0 !== +fields.start || page.end0 !== +fields.end ||
            page.offset !== offset || page.page_size !== pageSize ||
            !Array.isArray(page.rows) || page.rows.length > pageSize || (offset > 0 && !page.rows.length) ||
            !Array.isArray(page.libraries) || page.libraries.length !== count ||
            (page.next_offset !== null && (page.next_offset !== offset+pageSize || page.rows.length !== pageSize)) ||
            (offset === maxOffset && page.rows.length === pageSize)) throw Error('Invalid interval page');
        for (const [i,library] of libraries.entries()) {
            const actual = page.libraries[i];
            if (!library || !Number.isSafeInteger(library.ccre_insertions) || library.ccre_insertions <= 0 ||
                ['accession','study','ccre_insertions','nuclei'].some(k=>actual[k]!==library[k])) {
                throw Error('Library or denominator changed');
            }
        }
        for (const row of page.rows) {
            if (!/^EH38E[0-9]+$/.test(row.element) || seen.has(row.element) || typeof row.classes!=='string' ||
                !Number.isSafeInteger(row.start0) || !Number.isSafeInteger(row.end0) ||
                row.start0 < previous || row.start0 < 0 || row.start0 >= row.end0 ||
                row.start0 >= page.end0 || row.end0 <= page.start0 || row.end0 > catalog.chromosomes[page.chrom] ||
                !Array.isArray(row.insertions) || !Array.isArray(row.per_million_ccre_insertions) ||
                row.insertions.length !== count || row.per_million_ccre_insertions.length !== count) {
                throw Error('Malformed or duplicate cCRE');
            }
            const rates = row.insertions.map((n,i) => {
                const denominator = libraries[i].ccre_insertions;
                const expected = n*1000000/denominator;
                const reported = row.per_million_ccre_insertions[i];
                if (!Number.isSafeInteger(n) || n<0 || n>denominator || !Number.isFinite(reported) ||
                    Math.abs(expected-reported)>0.00000051) throw Error('Inconsistent normalized value');
                return expected;
            });
            seen.set(row.element, {...row,offset,rates,delta:count===2 ? rates[0]-rates[1] : null,
                tags:row.classes.split(',').map(s=>s.trim()).filter(Boolean)});
            previous = row.start0;
        }
        return previous;
    }

    function choices(select, options) {
        select.replaceChildren(...options.map(([value,title])=>new Option(title,value)));
    }

    function show() {
        const paired = context.libraries.length===2;
        const tags = Array.from(new Set(rows.flatMap(r=>r.tags))).sort();
        choices(category, [['','All classes'],...tags.map(tag=>[tag,tag])]);
        choices(detection, [['','All elements'],...(paired ? [['both','Both libraries'],['a','A only'],['b','B only'],
            ['zero','Neither library']] : [['a','Detected'],['zero','Zero insertions']])]);
        choices(order, [...(paired ? [['abs','Largest |A − B|'],['up','Highest A − B'],['down','Highest B − A']] : []),
            ['a',paired?'Highest A':'Highest per million'],...(paired ? [['b','Highest B']] : []),['start','Genomic order']]);
        get('rank-rows').classList.toggle('rank-paired',paired);
        const columns = ['cCRE','A per million',...(paired?['B per million','A − B']:[]),'Class','Start','End'];
        get('rank-columns').replaceChildren(...columns.map(name=>{
            const cell=document.createElement('th');
            cell.scope='col';
            cell.textContent=name;
            return cell;
        }));
        const samples = context.libraries.map((r,i)=>(i?'B':'A')+' · '+window.atacSources.label(r)+' · '+r.study+' · '+
            integer.format(r.ccre_insertions)+' assigned insertions');
        get('rank-context').textContent = samples.join('  /  ')+'. '+context.catalog.registry+
            ' · '+context.catalog.assembly+' · '+context.catalog.candidate+' · Evidence only.';
        search.value='';
        results.hidden=false;
        start=0;
        render();
    }

    function render() {
        const text=search.value.trim().toUpperCase();
        const score={
            abs:r=>-Math.abs(r.delta), up:r=>-r.delta, down:r=>r.delta, a:r=>-r.rates[0], b:r=>-r.rates[1],
            start:r=>r.start0,
        }[order.value];
        filtered=rows.filter(r=>{
            const [a,b] = r.insertions;
            const detected=a ? (b?'both':'a') : (b?'b':'zero');
            return (!detection.value || detection.value===detected) && r.element.includes(text) &&
                (!category.value || r.tags.includes(category.value));
        }).sort((a,b)=>score(a)-score(b) || a.start0-b.start0 || a.element.localeCompare(b.element));
        const end=Math.min(filtered.length,start+limit);
        get('rank-count').textContent=filtered.length ? (start+1)+'–'+end+' of '+filtered.length : 'No matching cCREs';
        prev.disabled=!start;
        next.disabled=end>=filtered.length;
        download.disabled=!filtered.length;
        const body = get('rank-rows');
        body.replaceChildren();
        for (const item of filtered.slice(start,end)) {
            const tr=body.insertRow();
            const button=document.createElement('button');
            button.type='button';
            button.textContent=item.element;
            button.addEventListener('click',()=>inspect(context.fields,item,button));
            const id=tr.insertCell();
            id.append(button);
            id.className='rank-id';
            const coordinates=document.createElement('small');
            coordinates.className='narrow-range';
            coordinates.setAttribute('aria-hidden','true');
            coordinates.textContent=context.fields.chrom+':'+integer.format(item.start0)+'–'+integer.format(item.end0);
            id.append(coordinates);
            function valueCell(text,label) {
                const cell=tr.insertCell();
                const title=document.createElement('small');
                title.className='narrow-label';
                title.setAttribute('aria-hidden','true');
                title.textContent=label;
                cell.append(title,text);
                return cell;
            }
            for (const [i,rate] of item.rates.entries()) {
                const cell=valueCell(decimal.format(rate),(i?'B':'A')+' per million');
                const raw=document.createElement('small');
                raw.textContent=integer.format(item.insertions[i])+' raw';
                cell.append(raw);
            }
            if (item.delta!=null) {
                const cell=valueCell((item.delta>0?'+':'')+decimal.format(item.delta),'A − B');
                cell.className=item.delta>0?'more-a':item.delta<0?'more-b':'';
            }
            const annotation=tr.insertCell();
            annotation.className='rank-annotation';
            annotation.textContent=item.classes;
            for (const value of [item.start0,item.end0]) {
                const coord=tr.insertCell();
                coord.className='wide-coordinate';
                coord.textContent=integer.format(value);
            }
        }
    }

    function exportTable() {
        const {libraries,catalog,fields}=context;
        const header=['release','scope','registry','assembly','chrom','query_start0','query_end0','element',
            'element_start0','element_end0','classes'];
        for (const id of ['A','B'].slice(0,libraries.length)) {
            header.push(...['accession','study','nuclei','assigned_insertions','raw','per_million'].map(k=>id+'_'+k));
        }
        if (libraries.length===2) header.push('A_minus_B_per_million');
        for (const id of ['A','B'].slice(0,libraries.length)) header.push(id+'_atac_gsm',id+'_paired_matrix_gsm');
        const sources=libraries.flatMap(lib=>{
            const {atac,matrix}=window.atacSources.info(lib);
            return [atac || '',matrix || ''];
        });
        const lines=filtered.map(row=>[catalog.candidate,catalog.mode,catalog.registry,catalog.assembly,
            fields.chrom,fields.start,fields.end,row.element,row.start0,row.end0,row.classes,
            ...libraries.flatMap((lib,i)=>[lib.accession,lib.study,lib.nuclei,lib.ccre_insertions,row.insertions[i],row.rates[i]]),
            ...(libraries.length===2?[row.delta]:[]),...sources]);
        const field=v=>typeof v==='number'?String(v):String(v).replace(/[\t\n\r]/g,' ').replace(/^[=+@-]/,"'$&");
        const tsv=[header,...lines].map(line=>line.map(field).join('\t')).join('\n')+'\n';
        const link=document.createElement('a');
        link.href=URL.createObjectURL(new Blob([tsv],{type:'text/tab-separated-values;charset=utf-8'}));
        link.download=['SCREEN',...libraries.map(r=>r.accession),fields.chrom,fields.start,fields.end].join('-')+'.tsv';
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(()=>URL.revokeObjectURL(link.href),30000);
    }

    function cancel() {
        if (!pending) return;
        pending.abort();
        pending=null;
        action.textContent='Rank all cCREs';
        status.textContent='Ranking cancelled.';
    }
    async function load() {
        if (pending) { cancel(); return; }
        if (rows.length) {
            results.hidden=!results.hidden;
            action.textContent=results.hidden?'Show ranking':'Hide ranking';
            return;
        }
        const current=context;
        const task=pending=new AbortController();
        const finish=window.MultiSAIDLoading?.start('Ranking regulatory elements…',{signal:task.signal});
        action.textContent='Cancel ranking';
        const seen=new Map();
        let offset=0, previous=-1;
        try {
            do {
                status.textContent='Reading elements '+(offset+1)+'–'+(offset+pageSize)+'…';
                const page=offset===current.page.offset ? current.page :
                    await api('interval',{...current.fields,offset},task.signal);
                if (task.signal.aborted) return;
                previous=validate(page,offset,current,seen,previous);
                offset=page.next_offset;
                // Pace additional read-only pages from this bounded interval.
                if (offset!==null) await new Promise(resolve=>setTimeout(resolve,150));
                if (task.signal.aborted) return;
            } while (offset!==null && offset<=maxOffset);
            if (offset!==null || !seen.size || !seen.has(current.page.rows[0].element)) throw Error('Incomplete interval');
            rows=Array.from(seen.values());
            show();
            action.textContent='Hide ranking';
            status.textContent=integer.format(rows.length)+' cCREs across the full interval.';
        } catch {
            if (!task.signal.aborted) {
                rows=[];
                results.hidden=true;
                status.textContent='The full interval could not be verified. Retry to load all pages.';
                action.textContent='Retry ranking';
            }
        } finally {
            if (pending===task) pending=null;
            finish?.();
        }
    }
    action.onclick=load;
    download.onclick=exportTable;
    prev.onclick=()=>{start-=limit;render();};
    next.onclick=()=>{start+=limit;render();};
    for (const control of [search,category,detection,order]) {
        control.addEventListener(control===search?'input':'change',()=>{start=0;render();});
    }
    window.addEventListener('pagehide',cancel);
    return {
        cancel,
        update(page, catalog, fields) {
            const key=JSON.stringify([fields.library,fields.compare,fields.chrom,fields.start,fields.end]);
            if (key===context?.key && (context.page.rows.length>0)===(page.rows.length>0)) {
                context.page=page;
                return;
            }
            cancel();
            const libraries=[fields.library,fields.compare].filter(Boolean).map(id=>catalog.libraries.find(lib=>lib.accession===id));
            context={key,fields,page,catalog,libraries};
            section.hidden=!page.rows.length;
            results.hidden=true;
            rows=[];
            filtered=[];
            action.textContent='Rank all cCREs';
            status.textContent='';
        },
    };
};
