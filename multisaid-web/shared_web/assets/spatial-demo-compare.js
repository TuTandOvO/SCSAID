(() => {
    'use strict';

    const inventoryPath = '/api/inventory/spatial/';
    const comparisonPath = '/assays/spatial/details.html';
    const collator = new Intl.Collator('en', {numeric: true, sensitivity: 'base'});
    const number = new Intl.NumberFormat('en-US', {maximumFractionDigits: 8});
    const defaultGene = 'KRT14';

    function element(tag, text, className) {
        const node = document.createElement(tag);
        if (text !== undefined) node.textContent = text;
        if (className) node.className = className;
        return node;
    }

    async function inventory(route, params, signal) {
        const response = await window.readSpatialResource(`${inventoryPath}${route}?${new URLSearchParams(params)}`, {
            headers: {Accept: 'application/json'}, signal,
        });
        if (!response.ok) throw new Error('The spatial inventory could not be loaded.');
        return response.json();
    }

    function sampleOptions(select, records, isRegistered) {
        const studies = new Map();
        [...records].sort((a, b) => Number(isRegistered(b)) - Number(isRegistered(a)) ||
            collator.compare(a.study, b.study) || collator.compare(a.sample, b.sample)).forEach(record => {
            const label = record.study || 'Study not recorded';
            if (!studies.has(label)) {
                const group = document.createElement('optgroup');
                group.label = label;
                studies.set(label, group);
            }
            const sampleLabel = [record.sample, record.platform].filter(Boolean).join(' · ');
            studies.get(label).append(new Option(sampleLabel, record.id));
        });
        select.replaceChildren(...studies.values());
    }

    // Keep the other member of the comparison when following either sample.
    function overviewLink(record, feature) {
        const target = new URL(comparisonPath, location.href);
        target.search = location.search;
        const q = target.searchParams;
        if (record.id === q.get('compare') && q.get('dataset')) q.set('compare', q.get('dataset'));
        q.set('dataset', record.id);
        q.delete('id');
        if (feature) {
            q.set('gene', feature);
            q.set('layer', 'gene');
        }
        target.hash = feature ? 'spatial-map' : 'sample-overview';
        return target.href;
    }

    function sampleCard(record) {
        const card = element('div', undefined, 'spatial-comparison-sample');
        const title = element('a', record.sample);
        title.href = overviewLink(record);
        const heading = element('h3');
        heading.append(title);
        card.append(heading, element('p', [record.study, record.platform, record.species].filter(Boolean).join(' · '), 'analysis-note'));
        return card;
    }

    function matches(query, ...values) {
        return values.some(value => typeof value === 'string' && value.toUpperCase() === query.toUpperCase());
    }

    async function featureSummary(record, query, signal) {
        const response = await inventory('query', {dataset: record.id, tool: 'features', q: query}, signal);
        if (!Array.isArray(response.columns) || !Array.isArray(response.rows)) {
            throw new Error('The feature summary could not be loaded.');
        }
        return {...response, exact: response.rows.filter(row => matches(query, row[0], row[1]))};
    }

    function nativeCard(record, summary, query) {
        const card = sampleCard(record);
        if (!summary) {
            card.append(element('p', 'The feature summary could not be loaded.', 'analysis-note'));
            return card;
        }
        if (!summary.exact.length) {
            card.append(element('p', `No indexed feature matched ${query}. Try a feature ID or choose a suggestion.`, 'analysis-note'));
            return card;
        }
        const wrap = element('div', undefined, 'detail-table-wrap');
        const table = element('table', undefined, 'detail-table');
        const header = table.createTHead().insertRow();
        for (const label of summary.columns) {
            const cell = element('th', label);
            cell.scope = 'col';
            header.append(cell);
        }
        const body = table.createTBody();
        for (const values of summary.exact) {
            const row = body.insertRow();
            for (const value of values) {
                const text = typeof value === 'number' ? number.format(value) : value ?? 'Unavailable';
                row.append(element('td', text));
            }
        }
        wrap.append(table);
        card.append(wrap);
        return card;
    }

    async function compatiblePair(live, records, slides, query) {
        const [first, second] = slides;
        if (!first || !second || !first.panel || first.panel !== second.panel ||
            first.species !== second.species || !/^[a-z0-9][a-z0-9_.-]{0,63}$/i.test(query)) return null;

        const sections = Promise.all(slides.map(slide => live.slide(slide.sample)));
        const features = Promise.all(slides.map(slide => live.feature(slide.sample, query)));
        const [coordinates, expressions] = await Promise.all([sections, features]);
        const [a, b] = expressions;
        if (!a?.targeted || !b?.targeted || a.id !== b.id || !matches(query, a.id, a.symbol) ||
            coordinates.some(({slide, spots}, index) => slide.sample !== slides[index].sample || slide.panel !== first.panel ||
                expressions[index].slide !== slide.sample || expressions[index].total_spots !== spots.length ||
                expressions[index].value_columns?.[2] !== 'log1p_umi_per_10000_panel_umi')) return null;

        const maximum = Math.max(1, ...expressions.flatMap(expression => expression.values.map(entry => entry[2])));
        if (!Number.isFinite(maximum)) return null;
        const cards = records.map((record, index) => {
            const card = sampleCard(record);
            const map = element('div', undefined, 'spatial-comparison-map');
            const graphic = live.drawMap(map, coordinates[index], expressions[index], {maximum, histology: true});
            if (graphic instanceof SVGElement && !map.contains(graphic)) map.append(graphic);
            card.append(map, element('p', `${a.symbol || a.id} · ${number.format(expressions[index].detected_spots)} of ${number.format(expressions[index].total_spots)} retained spots detected.`, 'analysis-note'));
            return card;
        });
        return {cards, maximum};
    }

    window.mountSpatialDemoCompare = async function mountSpatialDemoCompare() {
        const first = document.getElementById('st-cross-first');
        const second = document.getElementById('st-cross-second');
        const gene = document.getElementById('st-cross-gene');
        const result = document.getElementById('st-cross-result');
        const live = window.MultiSAIDSpatialLive;
        if (!first || !second || !gene || !result || !live) throw new Error('The Cross-study comparison controls are unavailable.');

        const status = document.getElementById('st-cross-status') || element('p', undefined, 'analysis-note');
        status.setAttribute('role', 'status');
        if (!status.isConnected) result.after(status);
        const controls = [first, second, gene];
        controls.forEach(control => { control.disabled = true; });
        status.textContent = 'Loading spatial samples…';

        let records;
        let registered;
        const finishLoading = window.MultiSAIDLoading?.start('Loading spatial samples…', {announce: false});
        try {
            const [samples, catalog] = await Promise.all([live.inventoryCatalog(), live.catalog().catch(() => ({slides: []}))]);
            records = new Map(samples.map(record => [record.id, record]));
            registered = new Map(catalog.slides.map(slide => [slide.sample, slide]));
        } catch {
            status.textContent = 'The spatial sample list could not be loaded. Reload to try again.';
            return;
        } finally {
            finishLoading?.();
        }

        function registeredRecord(record) {
            const slide = registered.get(live.registeredSample(record.id) || live.registeredSample(record.sample));
            return slide?.sample === record.sample && slide.study === record.study &&
                slide.species === record.species && slide.platform === record.platform ? slide : null;
        }
        const samples = [...records.values()];
        const sections = samples.filter(registeredRecord).sort((a, b) => collator.compare(a.sample, b.sample));
        const initial = new URLSearchParams(location.search);
        const initialRecord = id => {
            if (records.has(id)) return records.get(id);
            const matches = samples.filter(record => record.sample === id);
            if (matches.length === 1) return matches[0];
        };
        const primaryId = initial.get('dataset') || initial.get('id');
        const primary = primaryId ? initialRecord(primaryId) : sections[0] || samples[0];
        if (!primary || (initial.has('compare') && !initialRecord(initial.get('compare')))) {
            status.textContent = 'A sample in this link was not found or is ambiguous. Choose the samples in the Sample Browser.';
            return;
        }
        const other = record => record.id !== primary.id && record.species === primary.species;
        const secondary = initialRecord(initial.get('compare')) ||
            sections.find(other) || samples.find(record => other(record) && record.study !== primary.study) ||
            samples.find(other) || samples.find(record => record.id !== primary.id);
        sampleOptions(first, samples, record => !!registeredRecord(record));
        sampleOptions(second, samples, record => !!registeredRecord(record));
        first.value = primary.id;
        second.value = secondary.id;
        const requested = initial.get('gene') || gene.value.trim() || defaultGene;
        if (gene instanceof HTMLSelectElement && ![...gene.options].some(option => option.value === requested)) {
            gene.add(new Option(requested, requested));
        }

        const form = document.getElementById('st-feature-search');
        const input = document.getElementById('st-cross-query');
        const root = '/data/spatial-panels-20261208/';
        const cache = new Map();
        const json = async (path, signal) => {
            const r = await window.readSpatialResource(path,{signal});
            if (!r.ok) throw Error('The measured panel is temporarily unavailable.');
            return r.json();
        };
        async function panel(id,signal) {
            if (!cache.has('index')) cache.set('index',await json(root+'index.json',signal));
            const key=cache.get('index')[id];
            if (!key) return [];
            if (!/^[a-f0-9]{64}$/.test(key)) throw Error('Invalid panel.');
            if (!cache.has(key)) {
                const names=await json(root+key+'.json',signal);
                if (cache.size>7) cache.delete([...cache.keys()][1]);
                cache.set(key,names);
            }
            return cache.get(key);
        }
        const lower=s=>s.toLowerCase();
        const chosen=new Map();
        let lists=[], shared=[], request, last=requested, currentPair='';
        const api=(view,dataset,signal,more={})=>window.STReview.api({view,dataset,...more},signal);
        function more(parent,label) {
            const d=element('details',undefined,'st-method');
            d.append(element('summary',label)); parent.append(d);return d;
        }
        function setGene(value) {
            if (![...gene.options].some(o=>lower(o.value)===lower(value))) gene.prepend(new Option(value,value));
            gene.value=[...gene.options].find(o=>lower(o.value)===lower(value)).value;
        }
        function options(names,value) {
            const fragment=document.createDocumentFragment();
            const order=[...new Set([value,...names].filter(Boolean))];
            if (value) fragment.append(new Option(value,value));
            fragment.append(new Option('Search by name or ID…',''));
            for (const name of order) if (name!==value) fragment.append(new Option(name,name));
            gene.replaceChildren(fragment);gene.value=value;
        }
        function draw(host,record,map,expr,feature,change) {
            if (map.kind!=='points'||!expr||expr.axis_key!==map.axis_key||expr.values.length!==map.ids.length)
                throw Error('This sample has no matching spatial measurements for this feature.');
            const title=element('a',record.sample);
            title.href=overviewLink(record,feature);
            title.title=[record.study,record.platform,record.species].join(' · ');
            host.append(title);
            const fields=[...new Set(map.fov)];
            const figure=element('div'), caption=element('p',undefined,'analysis-note'), readout=element('output');
            const selected=chosen.get(record.id);
            let field=fields.includes(selected)?selected:fields[0];
            if(fields.length>1){
                const select=element('select',undefined,'filter-select');
                select.setAttribute('aria-label',record.sample+' field');
                for(const f of fields) select.add(new Option(f||'Unlabelled field',f));
                select.value=field;
                select.onchange=()=>{field=select.value;chosen.set(record.id,field);paint();change();};
                host.append(select);
            }
            host.append(figure,caption,readout);
            const frame={map,indices:[]};
            const legend=element('div');caption.before(legend);let setting='robust';
            function paint(){
                figure.replaceChildren();readout.textContent='';
                let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity,max=0,min=0,n=0;
                const ids=frame.indices=[];
                map.ids.forEach((_,i)=>{
                    if(map.fov[i]!==field)return;
                    ids.push(i);left=Math.min(left,map.x[i]);right=Math.max(right,map.x[i]);
                    top=Math.min(top,map.y[i]);bottom=Math.max(bottom,map.y[i]);
                    const v=expr.values[i];if(Number.isFinite(v)){n++;max=Math.max(max,v);min=Math.min(min,v);}
                });
                const expressionScale=window.STMeasure.scale(expr.values,ids);
                expressionScale.legend(legend,choice=>{setting=choice;paint();},feature,setting);
                const w=right-left,h=bottom-top,scale=Math.min(508/(w||1),308/(h||1));
                const r=Math.min(6,Math.max(.8,125/Math.sqrt(ids.length)));
                const dense=ids.length>7000;
                const ns='http://www.w3.org/2000/svg';
                const plot=dense?element('canvas'):document.createElementNS(ns,'svg');
                plot.setAttribute('role','img');plot.setAttribute('aria-label',record.sample+' · '+feature+' spatial expression');
                plot.classList.add('st-pair-map');
                let ctx;
                if(dense){plot.width=1120;plot.height=720;ctx=plot.getContext('2d');ctx.scale(2,2);}
                else plot.setAttribute('viewBox','0 0 560 360');
                const dots=[];
                for(const i of ids){
                    const x=280+(map.x[i]-left-w/2)*scale,y=180+(map.y[i]-top-h/2)*scale,v=expr.values[i];
                    const fill=expressionScale.color(v);
                    const label=()=>map.ids[i]+' · '+feature+' '+(Number.isFinite(v)?window.STMeasure.number(v):'not measured');
                    if(dense){
                        ctx.fillStyle=fill;ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();dots.push({x,y,label});
                    }else{
                        const dot=document.createElementNS(ns,'circle'),tip=document.createElementNS(ns,'title');
                        for(const [k,value] of Object.entries({cx:x,cy:y,r,fill,stroke:'white','stroke-width':Math.min(1,r*.22)}))dot.setAttribute(k,value);
                        tip.textContent=label();dot.append(tip);plot.append(dot);
                    }
                }
                plot.onclick=e=>{
                    if(!dense){readout.textContent=e.target.closest('circle')?.textContent||'';return;}
                    const rect=plot.getBoundingClientRect(),x=(e.clientX-rect.left)*560/rect.width,y=(e.clientY-rect.top)*360/rect.height;
                    let best=36,hit;
                    for(const d of dots){const dist=(x-d.x)**2+(y-d.y)**2;if(dist<best){best=dist;hit=d;}}
                    readout.textContent=hit?hit.label():'';
                };
                figure.append(plot);
                caption.textContent=n.toLocaleString()+' of '+ids.length.toLocaleString()+' '+window.STMeasure.unit(record.platform).toLowerCase()+'s measured.';
                if(map.notes?.gene)caption.append(' '+window.STReview.english(map.notes.gene));
                if(n!==ids.length)caption.append(' Gray marks missing values.');
            }
            paint();return frame;
        }
        function composition(host,pair,frames){
            host.replaceChildren();
            if(!pair.every((r,i)=>/Xenium|CosMx|MERFISH|single.cell|seqFISH/i.test(r.platform)&&frames[i]?.map.layers.cell)){
                host.append(element('p','Cell composition is unavailable for mixtures or regions without validated abundance.'));return;
            }
            const counts=frames.map(({map,indices})=>{
                const {labels,codes}=map.layers.cell;
                const tally=new Map();
                for(const i of indices){
                    const name=window.STReview.english(labels[codes[i]]||'Unassigned');
                    tally.set(name,(tally.get(name)||0)+1);
                }
                return tally;
            });
            const scroll=element('div',undefined,'detail-table-wrap'),table=element('table',undefined,'detail-table');
            const head=table.createTHead().insertRow();
            for(const label of ['Cell type',...pair.map(r=>r.sample+' %')])head.append(element('th',label));
            const body=table.createTBody();
            for(const name of [...new Set(counts.flatMap(m=>[...m.keys()]))].sort(collator.compare)){
                const row=body.insertRow();row.append(element('td',name));
                counts.forEach((m,i)=>row.append(element('td',(100*(m.get(name)||0)/frames[i].indices.length).toFixed(1))));
            }
            scroll.append(table);host.append(scroll,element('p','Recorded labels in the displayed fields. Annotation methods and label sets can differ.','analysis-note'));
        }
        function extras(pair,query,signal){
            const extra=more(result,'Source measurements and registered tissue');
            extra.ontoggle=async()=>{
                if(!extra.open||extra.dataset.loaded)return;
                extra.dataset.loaded='1';
                const cards=element('div',undefined,'pair');extra.append(cards);
                const summaries=await Promise.allSettled(pair.map(r=>featureSummary(r,query,signal)));
                if(signal.aborted)return;
                pair.forEach((r,i)=>cards.append(nativeCard(r,summaries[i].value,query)));
                const paired=await compatiblePair(live,pair,pair.map(registeredRecord),query).catch(()=>null);
                if(signal.aborted)return;
                if(paired){
                    const images=element('div',undefined,'pair');images.append(...paired.cards);
                    extra.append(element('p','Registered tissue · shared scale from 0 to '+number.format(paired.maximum)+' in log(1 + UMI per 10,000 panel UMIs).'),images);
                }
                const button=element('button','Compare cell labels','btn'),labels=element('div',undefined,'pair st-label-comparison');
                button.type='button';labels.hidden=true;button.setAttribute('aria-expanded','false');
                button.onclick=()=>{
                    labels.hidden=!labels.hidden;button.setAttribute('aria-expanded',String(!labels.hidden));
                    if(labels.childElementCount)return;
                    for(const record of pair){const card=sampleCard(record),body=element('div');card.append(body);labels.append(card);void live.showLabels(body,record.id);}
                };
                extra.append(button,labels);
            };
        }
        async function compare(value,auto=false){
            request?.abort();request=new AbortController();const {signal}=request;
            const pair=[records.get(first.value),records.get(second.value)];
            result.replaceChildren();form.hidden=true;
            if(first.value===second.value){gene.disabled=false;status.textContent='Select two different samples.';return;}
            status.textContent='Reading measured panels…';
            const finish = window.MultiSAIDLoading?.start('Reading feature measurements…', {signal, announce: false});
            try{
                const key=JSON.stringify(pair.map(r=>r.id));
                if(key!==currentPair){
                    const next=await Promise.all(pair.map(r=>panel(r.id,signal)));
                    if(signal.aborted)return;
                    lists=next;
                    const right=new Set(lists[1].flat().map(lower));
                    shared=pair[0].species===pair[1].species?lists[0].map(row=>row.find(s=>right.has(lower(s)))).filter(Boolean):[];
                    currentPair=key;
                    if(auto&&shared.length&&!shared.some(x=>matches(value,x)))value=shared[0];
                    options([...shared,...lists[0].map(row=>row[0])],value);
                }
                setGene(value);last=value;
                const url=new URL(location.href);
                url.searchParams.delete('id');
                for(const [k,v] of Object.entries({dataset:first.value,compare:second.value,gene:value}))url.searchParams.set(k,v);
                history.replaceState(history.state,'',url);
                document.dispatchEvent(new CustomEvent('multisaid:spatial-slide',{detail:{sample:first.value}}));
                document.dispatchEvent(new CustomEvent('multisaid:spatial-feature',{detail:{gene:value}}));
                status.textContent='';
                const mixed=pair[0].species!==pair[1].species;
                if(mixed)result.append(element('p','Cross-species comparison requires ortholog mapping. Inspect the separate source measurements below.','warn'));
                else if(lists.some(list=>!list.length))result.append(element('p','A selected sample has area identifiers only. Source measurements are available below.'));
                else if(!lists.every(list=>list.some(row=>row.some(x=>matches(value,x)))))result.append(element('p','The selected gene is outside the shared measured panel. Choose a shared gene or inspect the individual summaries.'));
                else{
                    const grid=element('div',undefined,'pair'),table=element('div'),frames=[];
                    result.append(grid,table);
                    status.textContent='Reading spatial measurements…';
                    await Promise.all(pair.map(async(record,i)=>{
                        const host=element('div');grid.append(host);
                        try{
                            const [map,expr]=await Promise.all([api('overview-map',record.id,signal),api('overview-gene',record.id,signal,{target:value})]);
                            if(!signal.aborted)frames[i]=draw(host,record,map,expr,value,()=>composition(table,pair,frames));
                        }catch(err){if(!signal.aborted)host.textContent=record.sample+' · '+err.message;}
                    }));
                    if(signal.aborted)return;
                    status.textContent='';
                    if(frames[0]&&frames[1])composition(table,pair,frames);
                }
                if(shared.length){
                    const line=element('p','Shared genes: '+shared.slice(0,6).join(', '));
                    if(shared.length>6)line.append(' and '+(shared.length-6).toLocaleString()+' more in the gene menu');
                    line.append('. Each map uses its own source expression scale. Matched donors, tissues, assays and normalization are required for statistical comparisons.');
                    result.append(line);
                }
                extras(pair,value,signal);
                if(!result.querySelector('.st-pair-map'))result.querySelector('details').open=true;
            }catch(err){
                if(!signal.aborted){status.textContent='The measured panels could not be loaded. Source summaries remain available.';options([],value);extras(pair,value,signal);result.querySelector('details').open=true;}
            }finally{
                finish?.();
                if(!signal.aborted)gene.disabled=false;
            }
        }
        for(const control of [first,second]){control.disabled=false;control.onchange=()=>compare(last,true);}
        gene.onchange=()=>{
            if(gene.value)void compare(gene.value);
            else{form.hidden=false;input.value='';input.focus();}
        };
        form.onsubmit=e=>{e.preventDefault();if(input.value.trim())void compare(input.value.trim());};
        await compare(requested,!initial.has('gene'));
    };
})();
