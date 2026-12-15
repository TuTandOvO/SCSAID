// Read-only group summaries. The existing piloted analyses retain their own test families.
(() => {
    'use strict';
    const version = '20261214-v1';
    const root = document.querySelector('[data-wgbs-browser], [data-atac-browser]');
    if (!root) return;
    const wgbs = root.hasAttribute('data-wgbs-browser');
    const accession = wgbs ? 'GSE231658' : 'GSE312129';
    const dataset = new URL(location.href).searchParams.get('dataset');
    if (!dataset || (!wgbs && !dataset.split(':').includes(accession))) return;
    const path = '/data/assay-supplement/' + version + '/' + (wgbs ? 'wgbs' : 'atac') + '.json';
    const el = (tag, text, cls) => {
        const element = document.createElement(tag);
        if (text != null) element.textContent = text;
        if (cls) element.className = cls;
        return element;
    };
    function choice(title, options) {
        const label = el('label', title);
        const select = el('select');
        select.setAttribute('aria-label', title);
        for (const [value, caption] of options) select.add(new Option(caption, value));
        label.append(select);
        return { label, select };
    }
    function fmt(value) {
        if (value == null) return '—';
        if (typeof value === 'boolean') return value ? 'Yes' : 'No';
        if (typeof value !== 'number') return value;
        return value !== 0 && Math.abs(value) < 0.001
            ? value.toExponential(3)
            : value.toLocaleString('en-US', { maximumFractionDigits: 5 });
    }
    function table(title, columns, records) {
        const frame = el('div', null, wgbs ? 'wg-scroll' : 'ds-scroll');
        frame.tabIndex = 0;
        const grid = el('table');
        grid.setAttribute('aria-label', title);
        const header = grid.createTHead().insertRow();
        for (const [name] of columns) {
            const col = el('th', name);
            col.scope = 'col';
            header.append(col);
        }
        const body = grid.createTBody();
        for (const record of records) {
            const row = body.insertRow();
            for (const [,key] of columns) {
                const value = typeof key === 'function' ? key(record) : record[key];
                row.append(el('td', fmt(value), !wgbs && typeof value === 'number' ? 'ds-number' : ''));
            }
        }
        frame.append(grid);
        return frame;
    }
    const note = text => el('p', text, wgbs ? 'wg-note' : 'ds-note');
    const link = (caption, url) => {
        const a = el('a', caption);
        a.href = url;
        return a;
    };
    function methylation(host, data, source) {
        const area = el('div', null, 'wg-controls');
        const body = el('div');
        const topics = {
            turnover: 'Call retention',
            shift: 'Matched CpGs',
            mml: 'Author MML',
            blocks: 'Author EV9 blocks',
            dox: 'Priority windows',
            mapq: 'Mapping quality',
            test1: 'Spatial test · 1 kb',
            test50: 'Spatial test · 50 kb',
        };
        const group = choice('Validation contrast', Array.from(source.options, opt => [opt.value, opt.text]));
        const test = choice('Evidence', []);
        const tissue = {
            tail_Old_Young: ['blocks', 'test1', 'test50'],
            dorsal_Dox_Old: ['dox', 'mapq'],
            dorsal_Old_Young: [],
        };
        const feature = ['Feature', r => r.feature === 'dmc' ? 'CpG' : '1 kb'];
        const tests = {
            turnover: ['Revised masking can change coverage, effect sizes and the BH adjustment. Screened calls require q ≤ 0.05 and |Δβ| ≥ 0.10.',
                [feature, ['Previous','old'],['Retained','retained'],['Added','new'],['Current','final'],['Untestable','untested'],
                    ['Lost q only','lost_q_only'],['Lost effect only','lost_effect_only'],['Lost both','lost_both']]],
            shift: ['Effects use CpGs supported both before and after masking. Changes are in percentage points (pp). A dash indicates no matched estimate.',
                [feature,['Set',r => r.scope.replaceAll('_',' ')],['Matched','paired'],['Shift (pp)','signed_shift_pp'],
                    ['Median |shift| (pp)','median_abs_shift_pp'],['RMS shift (pp)','rms_shift_pp'],['Same sign','same_nonzero_sign'],
                    ['Both zero','both_zero'],['Previous |Δ| (pp)','median_abs_old_pp'],['Current |Δ| (pp)','median_abs_new_pp']]],
            mml: ['At least three common CpGs per selected window. Effects are median absolute differences in percentage points (pp). The author’s smoothed methylation estimates (MML) use the same mice.',
                [['Selected','selected'],['Comparable','comparable'],['Same direction','new_author_agree'],['Same direction and both ≥10 pp','agree_10pp'],
                    ['Previous (pp)','median_abs_old_pp'],['Current (pp)','median_abs_new_pp'],['Author (pp)','median_abs_author_pp']]],
            blocks: ['Published EV9 blocks with fully contained 1 kb test windows. The call rate ratio compares windows inside and outside the blocks. This is a within-study check.',
                [['Blocks','blocks_with_interior'],['Same direction','same_direction'],['Spearman ρ','rho'],['Rate ratio','rate_ratio'],
                    ['Inside calls','in_call'],['Inside tested','in_count'],['Outside calls','out_call'],['Outside tested','out_count']]],
            dox: ['Three previously prioritized 1 kb windows. Start is zero-based. Strict calls also require support from the alternate β model, consistent leave-one-out direction and no blacklist overlap.',
                [['Chromosome','chrom'],['Start','start'],['Previous Δβ','old_delta'],['Revised Δβ','delta'],['Previous q','old_q'],['Revised q','q'],
                    ['Alternate q','q_beta'],['Leave-one-out min','loo_min'],['Max','loo_max'],['Strict','stable']]],
            mapq: ['Recheck with MAPQ ≥20 on both read ends, using matched CpGs. A dash means insufficient support. This sensitivity check does not refit the significance model.',
                [['Chromosome','chrom'],['Start (0-based)','start0'],['Strict',r=>r.stable?'Yes':'No'],['Matched CpGs','matched_nc'],
                    ['Before filter','delta_before_mapq'],['After filter','delta_q20'],['Same direction',r=>r.same_direction==null?null:!!r.same_direction],
                    ['Status',r=>r.status.replaceAll('_',' ')]]],
        };
        for (const key of ['test1','test50']) {
            tests[key] = ['Circular shifts test whether GO overlap persists after accounting for spatial clustering. Bonferroni adjustment covers the indicated test family.',
                [['GO ID','term_id'],['Set',r=>r.panel==='stable'?'Strict':r.panel==='masked'?'Screened':'Shared'],
                    ['Mapping',r=>r.rule==='any'?'Promoter or body':'Promoter'],['Eligible','eligible_members'],['Observed','observed'],['Expected','expected'],
                    ['P','p'],['Tests',key==='test1'?'m_panel':'m_primary'],['Bonferroni P',key==='test1'?'bonferroni_panel':'bonferroni_primary'],
                    ['Across both sets','bonferroni_both']]];
        }
        function display() {
            const key = test.select.value;
            const rows = data[key].filter(r => !r.contrast || r.contrast === group.select.value);
            const [description, columns] = tests[key];
            body.replaceChildren(note(description), table(topics[key], columns, rows));
        }
        function update() {
            const keys = ['turnover','shift','mml',...tissue[group.select.value]];
            const previous = test.select.value;
            test.select.replaceChildren(...keys.map(key=>new Option(topics[key],key)));
            if (keys.includes(previous)) test.select.value = previous;
            display();
        }
        group.select.value = source.value;
        source.addEventListener('change', () => { group.select.value = source.value; update(); });
        group.select.onchange = update;
        test.select.onchange = display;
        area.append(group.label, test.label, link('Study summaries (JSON)', path));
        host.append(note('GSE231658 · mm10 · Exploratory · 2 Dec 2026. Comparisons use independent mice. The two dorsal contrasts share controls.'), area, body,
            link('Original study', 'https://doi.org/10.1038/s44320-026-00195-9'));
        update();
    }
    const pairKey = row => row.gene + ':' + row.region;
    const validFdr = value => Number.isFinite(value) && value >= 0 && value <= 1;
    async function originalPanel(data, signal) {
        // Compare frozen test families only. Never re-adjust after filtering.
        const pages = await Promise.all([0, 200].map(async offset => {
            const url = '/api/downstream/paired-links?module=ATAC&offset='+offset+'&limit=200';
            const response = await fetch(url, {signal});
            if (!response.ok) throw Error('Original panel unavailable');
            const page = await response.json();
            const meta = page.metadata;
            const fields = ['study','assembly','cells','donors','window_bp','permutations','scientific_status','status'];
            if (page.offset !== offset || page.total !== 357 || meta.region_count !== 357 ||
                page.rows.length !== Math.min(200,357-offset) ||
                fields.some(key => meta[key] !== data[key]) ||
                meta.genes.join() !== data.genes.slice(0,3).join()) throw Error('Panel mismatch');
            return page.rows;
        }));
        const original = new Map(pages.flat().map(row => [pairKey(row),row]));
        if (original.size !== 357) throw Error('Incomplete original panel');
        const values = new Map();
        for (const row of data.rows) {
            const key = pairKey(row);
            const prior = original.get(key);
            if (!data.genes.slice(0,3).includes(row.gene)) continue;
            if (!prior || !validFdr(prior.fdr) || prior.donors !== data.donors ||
                ['chr','start','end','distance_tss','rho','p','loo_min','loo_max'].some(k => prior[k] !== row[k])) {
                throw Error('Inconsistent pair');
            }
            values.set(key,prior.fdr);
        }
        if (values.size !== original.size) throw Error('Unmatched original pairs');
        return values;
    }
    function downloadPairs(rows, comparing) {
        const fields = ['study','assembly','scientific_status','gene','region','chr','start','end','distance_tss',
            'rho','p','fdr_8_genes',...(comparing ? ['fdr_3_genes','below_0.05'] : []),'loo_min','loo_max'];
        function field(value) {
            if (value == null) return '';
            if (typeof value === 'number') return String(value);
            return String(value).replace(/[\r\n\t]/g,' ').replace(/^[=+@-]/,"'$&");
        }
        const lines = rows.map(row => fields.map(k=>field(row[k])).join('\t'));
        const blob = new Blob([[fields.join('\t'),...lines,''].join('\n')],{type:'text/tab-separated-values;charset=utf-8'});
        const url = URL.createObjectURL(blob);
        const a = link('Download',url);
        a.download = 'GSE312129-exploratory-'+(comparing?'3-vs-8':'8-genes')+'.tsv';
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(()=>URL.revokeObjectURL(url),30000);
    }
    function libraryExplorer(data, toggle, report, host) {
        const region=choice('Regulatory element',[]);
        const units=choice('Display',[['rate','Per million insertions'],['raw','Raw insertions']]);
        const order=choice('Library order',[['group','By group'],['high','Highest first']]);
        const tools=el('div',null,'ds-controls'), exportButton=el('button','Download library counts');
        exportButton.type='button';
        const caption=note(''), plot=el('ol',null,'panel-libraries'), warning=note(
            'HC3 has an unresolved difference between the fragment file and the peak matrix in a separate chromosome 1 check. ');
        warning.append(link('Review the source checks','/assays/accessibility/?dataset=human%3AGSE312129%3AGSM9338167#atac-input-checks'));
        caption.setAttribute('aria-live','polite');
        plot.setAttribute('aria-label','Whole-library ATAC accessibility');
        tools.append(region.label,units.label,order.label,exportButton);
        host.append(el('h4','Whole-library accessibility'),
            note('These bars include all 56,853 retained nuclei. The RNA–ATAC associations use the 39,493 nuclei that also passed RNA quality checks. Select a library to open the original interval.'),
            tools,caption,plot,warning);
        let source,request,rows=[];
        function draw() {
            if (!source || host.hidden) return;
            const row=rows.find(r=>r.region===region.select.value);
            plot.replaceChildren();
            region.select.disabled=exportButton.disabled=!row;
            if (!row) {
                caption.textContent='No elements match the current panel filters.';
                return;
            }
            const entries=source.libraries.map((lib,i)=>{
                const raw=source.counts[row.region][i];
                return {...lib,raw,rate:raw*1e6/lib.total};
            });
            const field=units.select.value;
            if (order.select.value==='high') entries.sort((a,b)=>b[field]-a[field]);
            const max=Math.max(1e-12,...entries.map(s=>s[field]));
            caption.textContent=row.gene+' · '+row.region+' · '+row.chr+' ['+row.start+', '+row.end+') · GRCh38 · '+
                (field==='rate'?'Insertions per million cCRE insertions':'Insertions')+'.';
            for (const item of entries) {
                const li=el('li'),line=el('div'),bar=el('div'),value=el('span',fmt(item[field]));
                const params=new URLSearchParams({dataset:item.id,chrom:row.chr,start:row.start,end:row.end,offset:'0'});
                const anchor=link(item.label,'/review/atac/?'+params);
                anchor.setAttribute('aria-label',item.label+' · '+item.id+' · Open interval');
                if (dataset.split(':').at(-1)===item.id) {
                    li.className='panel-current';
                    anchor.setAttribute('aria-label',anchor.getAttribute('aria-label')+' · Current library');
                }
                line.setAttribute('aria-hidden','true');
                bar.style.width=(item[field]/max*100)+'%';
                line.append(bar);
                li.title=item.id+' · '+fmt(item.nuclei)+' nuclei · '+fmt(item.raw)+' insertions';
                li.append(anchor,line,value);
                plot.append(li);
            }
        }
        function update(filtered) {
            rows=filtered;
            if (host.hidden || !source) return;
            const selected=region.select.value;
            region.select.replaceChildren(...rows.map(r=>new Option(r.gene+' · '+r.region,r.region)));
            if (rows.some(r=>r.region===selected)) region.select.value=selected;
            draw();
        }
        region.select.onchange=units.select.onchange=order.select.onchange=draw;
        toggle.setAttribute('aria-controls',host.id);
        toggle.setAttribute('aria-expanded','false');
        function close() {
            request?.abort();request=null;
            host.hidden=true;
            report.textContent='';
            toggle.textContent='Compare 14 libraries';
            toggle.setAttribute('aria-expanded','false');
        }
        toggle.onclick=async()=>{
            if (request || !host.hidden) {close();return;}
            const active=new AbortController();
            request=active;
            const finish=window.MultiSAIDLoading?.start('Loading library counts…',{signal:active.signal});
            toggle.textContent='Cancel library comparison';
            report.textContent='Loading whole-library ATAC counts…';
            try {
                if (!source) {
                    const res=await fetch('/assets/atac-panel-counts.json?v=20261216-libraries',{signal:active.signal});
                    if (!res.ok) throw Error('Unavailable');
                    const bytes=await res.arrayBuffer();
                    const digest=await crypto.subtle.digest('SHA-256',bytes);
                    const hex=Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('');
                    if (hex!=='2d9ab201d3c825fe8929b9fcdbc99ec43b11a3f9119273a0649c148138fd7b5a') throw Error('File mismatch');
                    const content=JSON.parse(new TextDecoder().decode(bytes));
                    if (content.study!==data.study || content.assembly!==data.assembly || data.version!==content.panel ||
                        content.scope!=='whole_library' || content.libraries.length!==14 ||
                        data.rows.some(r=>content.counts[r.region]?.length!==14)) throw Error('Inconsistent panel');
                    active.signal.throwIfAborted();
                    source=content;
                }
                report.textContent='';
                host.hidden=false;
                toggle.setAttribute('aria-expanded','true');
                toggle.textContent='Hide library comparison';
                update(rows);
            } catch {
                if (!active.signal.aborted) {
                    close();
                    report.textContent='Library counts could not be verified. Select Compare 14 libraries to retry.';
                }
            } finally {
                if (request===active) request=null;
                finish?.();
            }
        };
        exportButton.onclick=async()=>{
            const selectedRows=rows;
            const finish=window.MultiSAIDLoading?.start('Preparing library counts…');
            try {
                await new Promise(resolve=>setTimeout(resolve,0));
                if (host.hidden || selectedRows!==rows) return;
                const fields=['study','assembly','scope','gene','element','chrom','start0','end_exclusive','library',
                    'accession','nuclei','insertions','library_ccre_insertions','per_million_ccre_insertions'];
                const lines=[fields.join('\t')];
                for (const r of rows) source.libraries.forEach((s,i)=>{
                    const n=source.counts[r.region][i];
                    lines.push([source.study,source.assembly,source.scope,r.gene,r.region,r.chr,r.start,r.end,
                        s.label,s.id,s.nuclei,n,s.total,n*1e6/s.total].join('\t'));
                });
                const url=URL.createObjectURL(new Blob([lines.join('\n')+'\n'],{type:'text/tab-separated-values;charset=utf-8'}));
                const a=link('Download',url);
                a.download='GSE312129-whole-library-counts.tsv';
                a.click();
                setTimeout(()=>URL.revokeObjectURL(url),30000);
            } finally {finish?.();}
        };
        window.addEventListener('pagehide',close,{once:true});
        return update;
    }


    function accessibility(host, data) {
        if (data.genes.length !== 8 || data.rows.length !== 637 || data.region_count !== 637 ||
            new Set(data.rows.map(r=>r.region)).size !== 637 ||
            data.rows.some(r=>!data.genes.includes(r.gene) || !validFdr(r.fdr) ||
                !/^[A-Z][A-Z0-9]+$/.test(r.gene) || !/^EH38E[0-9]+$/.test(r.region) ||
                !/^chr[0-9]+$/.test(r.chr) || !Number.isSafeInteger(r.start) || !Number.isSafeInteger(r.end) ||
                r.start<0 || r.start>=r.end)) throw Error('Incomplete panel');
        const gene = choice('Panel gene', [['','All genes'], ...data.genes.map(g=>[g,g])]);
        const threshold = choice('Show pairs', [['strict','8 genes · BH FDR < 0.05'],['all','All tested pairs']]);
        const sort = choice('Order by', [['fdr','Lowest FDR'],['rho','Largest |ρ|'],['distance_tss','Nearest to TSS']]);
        const search = el('input');
        search.type = 'search';
        search.placeholder = 'e.g. EH38E3229938';
        const label = el('label','cCRE ID');
        label.append(search);
        const controls = el('div',null,'ds-controls');
        const compare = el('button','Compare 3 vs 8 genes');
        const download = el('button','Download filtered TSV');
        compare.type = download.type = 'button';
        const summary = note('');
        summary.setAttribute('role','status');
        const libraries=el('button','Compare 14 libraries'), libraryMessage=note(''), explorer=el('section');
        libraries.type='button';
        libraryMessage.setAttribute('role','status');
        explorer.id='atac-library-counts';
        explorer.hidden=true;
        const updateLibraries=libraryExplorer(data,libraries,libraryMessage,explorer);
        controls.append(gene.label,threshold.label,sort.label,label,compare,libraries);
        const pager = el('div', null, 'ds-controls');
        const back = el('button','Previous'), next = el('button','Next');
        back.type = next.type = 'button';
        const count = el('span');
        count.setAttribute('role','status');
        pager.append(back,count,next,download,link('Group statistics (JSON)',path),link('Original three-gene analysis','#downstream-paired'));
        const body = el('div');
        const facts = el('dl',null,'ds-facts');
        for (const [name,value] of [['Donors',data.donors],['Paired cells',data.cells],['Tested pairs',data.region_count],
            ['BH FDR < 0.05',data.significant],['Cis window','±50 kb'],['Permutations',data.permutations]]) {
            const fact = el('div');
            fact.append(el('dt',name),el('dd',fmt(value)));
            facts.append(fact);
        }
        host.append(note('GSE312129 · GRCh38 · Exploratory · Scientific review HOLD · 14 Dec 2026. The expanded panel uses the same donors as the original three-gene analysis. BH correction covers all 637 pairs separately from the original 357.'),
            facts, controls, summary, libraryMessage, explorer, pager, body, note('RNA and accessibility were aggregated by donor across whole skin. Two-sided permutations compare centered ranks within condition. Cell composition can affect associations. The leave-one-out range shows sensitivity to individual donors. These associations do not establish direct regulation.'));
        let start = 0;
        const limit = 12;
        let prior, pending, filtered;
        const filters = {
            strict: r=>r.fdr<0.05, all: ()=>true, shared: r=>r.fdr_3_genes != null,
            changed: r=>r.fdr_3_genes != null && (r.fdr<0.05)!==(r.fdr_3_genes<0.05),
            both: r=>r.fdr_3_genes != null && r.fdr_3_genes<0.05 && r.fdr<0.05,
            original: r=>r.fdr_3_genes != null && r.fdr_3_genes<0.05, added: r=>r.fdr_3_genes == null
        };
        function annotate(r) {
            const q = prior?.get(pairKey(r));
            const hit = r.fdr<0.05;
            const status = q == null ? (hit?'Yes (new pair)':'No (new pair)') :
                q<0.05 ? (hit?'Both':'3 only') : (hit?'8 only':'Neither');
            return {...r,study:data.study,assembly:data.assembly,scientific_status:data.scientific_status,
                fdr_3_genes:q,fdr_8_genes:r.fdr,'below_0.05':status};
        }
        function render() {
            const key = sort.select.value;
            const query = search.value.trim().toUpperCase();
            const rows = data.rows.map(annotate).filter(r=>(!gene.select.value || r.gene === gene.select.value)
                && filters[threshold.select.value](r) && r.region.includes(query))
                .sort((a,b)=>(Math.abs(a[key])-Math.abs(b[key]))*(key==='rho'?-1:1) || a.p-b.p);
            filtered = rows;
            updateLibraries(rows);
            download.disabled = !rows.length;
            const end = Math.min(rows.length, start+limit);
            count.textContent = rows.length ? (start+1)+'–'+end+' of '+rows.length : 'No matching pairs';
            back.disabled = !start;
            next.disabled = end >= rows.length;
            body.replaceChildren(rows.length ? table('Expanded RNA and ATAC associations', [
                ['Gene','gene'],['cCRE','region'],
                ...(prior ? [['3-gene FDR','fdr_3_genes'],['8-gene FDR','fdr'],['FDR < 0.05','below_0.05']] : [['BH FDR','fdr']]),
                ['ρ','rho'],['P','p'],
                ['Leave-one-out min','loo_min'],['Max','loo_max'],['Distance to TSS (bp)','distance_tss'],
                ['Chromosome','chr'],['Start (0-based)','start'],['End','end'],
            ], rows.slice(start,end)) : note('No pair meets these filters. Choose all tested pairs or clear the cCRE search.'));
        }
        for (const item of [gene.select,threshold.select,sort.select,search]) {
            item.addEventListener(item===search?'input':'change',()=>{start=0;render();});
        }
        download.onclick = () => downloadPairs(filtered,Boolean(prior));
        compare.onclick = async () => {
            if (pending) { pending.abort(); return; }
            if (prior) {
                prior = null;
                threshold.select.options.length = 2;
                if (!threshold.select.value) threshold.select.value = 'strict';
                compare.textContent = 'Compare 3 vs 8 genes';
                summary.textContent = '';
                start = 0;
                render();
                return;
            }
            const initialFilter = threshold.select.value;
            const task = pending = new AbortController();
            const cancel = () => task.abort();
            window.addEventListener('pagehide',cancel);
            const finish = window.MultiSAIDLoading?.start('Comparing panels…',{signal:task.signal});
            compare.textContent = 'Cancel comparison';
            summary.textContent = '';
            try {
                const values = await originalPanel(data,task.signal);
                if (task.signal.aborted) return;
                prior = values;
                for (const [id,caption] of [['shared','Shared pairs'],['changed','Crossed 0.05'],['both','Below 0.05 in both'],
                    ['original','3 genes · BH FDR < 0.05'],['added','New pairs in 8 genes']]) {
                    threshold.select.add(new Option(caption,id));
                }
                const all = data.rows.map(annotate);
                const n = id => all.filter(filters[id]).length;
                summary.textContent = 'Full panels · '+n('original')+' of 357 pairs below 0.05 with 3 genes, '+
                    n('strict')+' of 637 with 8 genes. Of 357 shared pairs, '+n('both')+' were below 0.05 in both and '+
                    n('changed')+' crossed the threshold. A dash marks a pair absent from the original panel. Filters leave FDR values unchanged.';
                compare.textContent = 'Hide comparison';
                if (initialFilter === 'strict' && threshold.select.value === initialFilter) threshold.select.value = 'shared';
                start = 0;
                render();
            } catch {
                if (!task.signal.aborted) summary.textContent = 'Could not verify the original panel. Try comparing again.';
                task.abort();
            } finally {
                window.removeEventListener('pagehide',cancel);
                if (!prior) compare.textContent = 'Compare 3 vs 8 genes';
                pending = null;
                finish?.();
            }
        };
        back.onclick = () => { start-=limit; render(); };
        next.onclick = () => { start+=limit; render(); };
        render();
    }
    async function mount(target) {
        const panel = el('article',null,wgbs?'wg-card':'ds-inline ds-workspace');
        panel.id = wgbs?'wg-validation':'atac-expanded-pairs';
        const headline = wgbs?'Validation and sensitivity':'Paired RNA and ATAC · Eight-gene panel';
        const title = el('h3',headline,wgbs?'':'ds-inline-title');
        title.id = panel.id+'-heading';
        panel.setAttribute('aria-labelledby',title.id);
        const host = el('div');
        panel.append(title,host);
        if (wgbs) {
            root.querySelector('#wg-private-diff').after(panel);
            root.querySelector('.wg-quick-links')?.append(link('Validation','#'+panel.id));
        } else {
            target.before(panel);
        }
        const retry = el('button','Retry');
        retry.type = 'button';
        retry.onclick = load;
        async function load() {
            if (retry.getAttribute('aria-disabled') === 'true') return;
            const retrying = host.contains(retry);
            retry.setAttribute('aria-disabled','true');
            const controller = new AbortController();
            const cancel = () => controller.abort();
            window.addEventListener('pagehide',cancel);
            const finish = window.MultiSAIDLoading?.start('Loading study summaries…',{signal:controller.signal});
            if (retrying) host.firstChild.textContent = 'Loading study summaries…';
            else host.replaceChildren(note('Loading study summaries…'));
            try {
                const response = await fetch(path,{signal:controller.signal});
                if (!response.ok) throw Error('Unavailable');
                const data = await response.json();
                if (data.study!==accession || data.version!==version) throw Error('Study mismatch');
                const content = el('div');
                if (wgbs) methylation(content,data,target);
                else accessibility(content,data);
                const restore = document.activeElement === retry;
                host.replaceChildren(...content.childNodes);
                if (restore) {
                    title.tabIndex = -1;
                    title.focus({preventScroll:true});
                }
            } catch {
                if (retrying) host.firstChild.textContent = 'Study summaries are temporarily unavailable.';
                else host.replaceChildren(note('Study summaries are temporarily unavailable.'),retry);
            } finally {
                retry.removeAttribute('aria-disabled');
                window.removeEventListener('pagehide',cancel);
                finish?.();
            }
        }
        await load();
    }
    // Both existing workspaces populate sections asynchronously. Attach only
    // after the relevant study panel is mounted, leaving other datasets alone.
    const observer = new MutationObserver(attach);
    function attach() {
        const target = root.querySelector(wgbs
            ? '#wg-private-diff select[aria-label="Within-tissue comparison"]'
            : '#downstream-paired');
        if (!target) {
            if (wgbs && root.querySelector('#wg-private-diff')) observer.disconnect();
            return;
        }
        observer.disconnect();
        if (wgbs && !['dorsal_Old_Young','dorsal_Dox_Old','tail_Old_Young'].includes(target.value)) return;
        mount(target);
    }
    observer.observe(root, {childList:true,subtree:true});
    attach();
})();
