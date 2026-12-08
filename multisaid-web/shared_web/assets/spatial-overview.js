/* Sample maps use either registered public spot coordinates or a verified,
   dataset-specific review axis. Never infer an image transform from extents. */
(() => {
    'use strict';
    const $ = id => document.getElementById(id);
    const count = n => n.toLocaleString('en-US');
    const fmt = n => n == null ? 'Missing' : Number(n.toPrecision(5)).toString();
    const palette = ['#176ab2','#c14e2c','#078575','#905bb3','#b47d0a','#c25280','#497d32','#516689','#a83949','#218b9f','#695343','#84893a'];
    const missing = '#c0c8ce';
    const review = '/api/review/spatial/analysis';
    const tissue = '/api/review/spatial/';
    const node = (tag, value) => {
        const el = document.createElement(tag);
        el.textContent = value;
        return el;
    };
    const ramp = Array.from({length: 256}, (_, i) => {
        const t = i / 255;
        return `rgb(${Math.round(227-208*t)},${Math.round(237-156*t)},${Math.round(245-86*t)})`;
    });
    const colors = i => i < 0 ? missing : palette[i % palette.length];
    const axis = spots => ({
        ids: spots.map(s => s.barcode), x: spots.map(s => s.x), y: spots.map(s => s.y),
        fov: spots.map(() => ''), layers: {}, markers: {}, notes: {}, unit: 'registered image pixels'
    });

    async function open({record, slide, internal, read, address}) {
        const dataset = record.id;
        const status = $('st-sample-map-status');
        const api = async (view, params = {}, signal) => {
            if (!internal) throw Error('No internal access');
            const result = await read(review, {view, dataset, ...params}, signal);
            if (result.access !== 'internal_preview_only' || result.public_admission !== 'HOLD' || result.dataset !== dataset)
                throw Error('Unexpected map response');
            return result;
        };
        const [data, registered] = await Promise.all([
            internal ? api('overview-map').catch(() => null) : null,
            slide ? read(tissue + 'slide', {slide: slide.sample}).catch(() => null) : null
        ]);
        $('ov-scope').textContent = data ? 'Internal review · HOLD' : '';
        if (data?.kind === 'areas') {
            status.textContent = 'This assay reports areas by ID without point coordinates. Select an area in the Region Explorer.';
            const box = $('ov-areas');
            box.hidden = false;
            const link = node('a', 'Open Region Explorer');
            link.href = address('/assays/spatial/regions.html', {dataset}) + '#roi-selection';
            box.append(link, node('p', count(data.ids.length) + ' recorded area IDs'), node('pre', data.ids.join('\n')));
            return;
        }
        if (!data && !registered) {
            status.textContent = internal || slide ? 'The map service is unavailable for this sample.'
                : 'No coordinates are released for this sample. Search measured features below.';
            return;
        }
        const source = data || axis(registered.spots);
        const byBarcode = new Map((registered?.spots || []).map((s,i) => [s.barcode,i]));
        const matched = registered && byBarcode.size === registered.spots.length &&
            source.ids.length === byBarcode.size && source.ids.every(id => byBarcode.has(id));
        const spotOrder = matched ? source.ids.map(id => byBarcode.get(id)) : [];
        const image = $('st-sample-histology');
        const layers = {...source.layers};
        const mode = $('ov-layer'), field = $('ov-field'), gene = $('ov-gene');
        const canvas = $('ov-canvas'), ctx = canvas.getContext('2d');
        const imageToggle = $('tissueVisible'), spotsToggle = $('regionVisible');
        const url = new URL(location.href);
        let fullImage = false, imageReady = false, feature = '', geneTicket = 0, suggest, searchTimer;
        let active = source, geometry = source, rows = [], shown = [], selected = -1;
        let width = 1, height = 1, fit = 1, cx = 0, cy = 0, zoom = 1, dx = 0, dy = 0;
        let selectedLabel = null, low = 0, high = 1, pixel = 1, frame = 0;
        const points = matched ? axis(spotOrder.map(i => registered.spots[i])) : null;
        const initial = url.searchParams.get('gene') || (record.species === 'mouse' ? 'Krt14' : 'KRT14');
        gene.value = initial;
        if (matched) {
            for (const [key,title] of [['total_umi','Total UMIs'],['panel_umi','Panel UMIs'],['stain_fraction','Stain fraction']])
                layers[key] = {title, values: spotOrder.map(i => registered.spots[i][key])};
            image.onload = () => { imageReady = true; $('ov-image-control').hidden = false; $('ov-fit-image').hidden = false; draw(); };
            image.onerror = () => { imageReady = false; $('ov-image-control').hidden = true; draw(); };
            image.src = address(tissue + 'histology', {slide:slide.sample});
        }
        const addLayer = (id,title) => {
            const existing = [...mode.options].find(o => o.value === id);
            if (existing) existing.text = title;
            else mode.add(new Option(title,id));
        };
        Object.entries(layers).forEach(([k,v]) => addLayer(k,v.title));
        status.textContent = matched ? 'Spot centers are registered to the tissue image by barcode.'
            : 'Native coordinates. No registered tissue image is available for this map.';
        $('ov-tools').hidden = false;
        $('ov-overlay-control').hidden = !matched;
        const pointAt = i => [width/2 + dx + (geometry.x[i]-cx)*fit*zoom, height/2 + dy + (geometry.y[i]-cy)*fit*zoom];
        const radius = () => (matched && active === source ? slide.spot_diameter * fit * zoom / 2 :
            Math.max(1,Math.min(8, 0.31*Math.sqrt(width*height/Math.max(1,rows.length)))) * Math.sqrt(zoom)) * +$('ov-size').value/100;
        function draw() {
            if (!frame) frame = requestAnimationFrame(paint);
        }
        function paint() {
            frame = 0;
            ctx.setTransform(pixel,0,0,pixel,0,0);
            ctx.globalAlpha = 1;
            ctx.fillStyle = '#fff'; ctx.fillRect(0,0,width,height);
            const overlay = matched && active === source;
            if (overlay && imageReady && imageToggle.checked)
                ctx.drawImage(image,width/2+dx-cx*fit*zoom,height/2+dy-cy*fit*zoom,slide.image_width*fit*zoom,slide.image_height*fit*zoom);
            if (overlay && !spotsToggle.checked) return;
            ctx.globalAlpha = +$('ov-opacity').value/100;
            const r = radius(), layer = layers[mode.value];
            if (!layer) return;
            for (const i of shown) {
                const [x,y] = pointAt(i);
                if (x < -r || y < -r || x > width+r || y > height+r) continue;
                const v = layer.values?.[i];
                ctx.fillStyle = layer.codes ? colors(layer.codes[i]) : v == null ? missing :
                    ramp[Math.round(255*(v-low)/(high-low || 1))];
                if (r <= 1.3) ctx.fillRect(x-r,y-r,2*r,2*r);
                else { ctx.beginPath(); ctx.arc(x,y,r,0,Math.PI*2); ctx.fill(); }
            }
            if (selected >= 0) {
                const [x,y] = pointAt(selected);
                ctx.globalAlpha = 1; ctx.lineWidth = 2; ctx.strokeStyle = '#182c3f';
                ctx.beginPath(); ctx.arc(x,y,r+3,0,Math.PI*2); ctx.stroke();
            }
        }
        function reset() { zoom = 1; dx = dy = 0; draw(); }
        function resize() {
            const rect = canvas.getBoundingClientRect();
            if (!rect.width || !rect.height) return;
            width = rect.width; height = rect.height; pixel = Math.min(devicePixelRatio || 1,2);
            canvas.width = Math.round(width*pixel); canvas.height = Math.round(height*pixel);
            let x0=Infinity, x1=-Infinity, y0=Infinity, y1=-Infinity;
            if (fullImage && matched && active === source) {
                x0=y0=0; x1=slide.image_width; y1=slide.image_height;
            } else for (const i of rows) {
                x0=Math.min(x0,geometry.x[i]); x1=Math.max(x1,geometry.x[i]);
                y0=Math.min(y0,geometry.y[i]); y1=Math.max(y1,geometry.y[i]);
            }
            if (!fullImage && matched && active===source) {
                const margin=0.12*Math.max(x1-x0,y1-y0);
                x0-=margin; x1+=margin; y0-=margin; y1+=margin;
            }
            cx=(x0+x1)/2; cy=(y0+y1)/2;
            fit=Math.min((width-32)/(x1-x0 || 1),(height-32)/(y1-y0 || 1));
            draw();
        }
        function inspect(i) {
            selected=i;
            const detail=$('ov-point'), layer=layers[mode.value];
            if (i < 0) detail.textContent='Select a point for its coordinates and recorded value.';
            else {
                const value=layer.codes ? layer.labels[layer.codes[i]] || 'Unassigned' : fmt(layer.values[i]);
                detail.textContent=`${active.ids[i]}\n${layer.title}: ${value}\nx ${fmt(geometry.x[i])} · y ${fmt(geometry.y[i])}`;
                if (active===source && source.layers.domain)
                    detail.textContent+='\nDomain: '+(source.layers.domain.labels[source.layers.domain.codes[i]] || 'Unassigned');
            }
            draw();
        }
        function legend() {
            const layer=layers[mode.value], box=$('regionLegend');
            shown=selectedLabel === null ? rows : rows.filter(i => layer.codes[i] === selectedLabel);
            $('ov-count').textContent=count(shown.length)+' of '+count(rows.length)+' observations'+(field.value ? ' in this field' : '');
            $('ov-title').textContent=layer.title;
            box.replaceChildren();
            if (layer.codes) {
                const entries=new Map();
                for (const i of rows) entries.set(layer.codes[i],(entries.get(layer.codes[i]) || 0)+1);
                for (const [code,n] of [...entries].sort((a,b) => b[1]-a[1])) {
                    const b=node('button','');
                    b.type='button'; b.setAttribute('aria-pressed',String(code===selectedLabel));
                    const swatch=node('i',''); swatch.style.backgroundColor=colors(code);
                    b.append(swatch,node('span',layer.labels[code] || 'Unassigned'),node('small',count(n)));
                    b.onclick=()=>{selectedLabel=selectedLabel===code ? null : code; legend(); inspect(-1);};
                    box.append(b);
                }
                if (layer.labels.length>palette.length) box.append(node('small','Colors repeat. Select a label to isolate it.'));
            } else {
                low=Infinity; high=-Infinity; let n=0;
                for (const i of rows) {
                    const v=layer.values[i]; if (v==null) continue;
                    n++; low=Math.min(low,v); high=Math.max(high,v);
                }
                if (n) {
                    const bar=node('div',''); bar.className='ov-ramp';
                    box.append(bar,node('p',fmt(low)+' to '+fmt(high)));
                }
                if (n!==rows.length) box.append(node('small',count(rows.length-n)+' missing values shown in grey.'));
            }
        }
        function refresh(changeAxis=false) {
            const layer=layers[mode.value];
            const previous=active;
            active=layer.axis || source;
            geometry=matched && active===source ? points : active;
            if (previous!==active || changeAxis) {
                const fields=[...new Set(active.fov)];
                field.replaceChildren(...fields.map(v=>new Option(v || 'Unspecified',v)));
                field.parentElement.hidden=fields.length<2;
            }
            rows=[];
            for (let i=0;i<active.ids.length;i++) if (active.fov[i]===field.value) rows.push(i);
            selectedLabel=null;
            const axisNote=active!==source ? 'Separate pooled coordinates. Assignments are shown only on their recorded grid.'
                : matched ? 'Registered image pixels.' : source.unit.replaceAll('_',' ')+'.';
            const note=layer.note || source.notes[mode.value] || '';
            $('ov-note').textContent=[axisNote,note,'Drag to pan. Scroll to zoom. Select a legend label to isolate it.'].filter(Boolean).join(' ');
            legend(); inspect(-1); resize();
            if (changeAxis || previous!==active) reset();
        }
        function magnify(factor,x=width/2,y=height/2) {
            const next=Math.max(0.5,Math.min(40,zoom*factor));
            dx=x-width/2-(x-width/2-dx)*next/zoom;
            dy=y-height/2-(y-height/2-dy)*next/zoom;
            zoom=next; draw();
        }
        $('detailZoom').onclick=()=>magnify(1.4);
        $('detailZoomOut').onclick=()=>magnify(1/1.4);
        $('detailReset').onclick=()=>{fullImage=false;resize();reset();};
        $('ov-fit-image').onclick=()=>{fullImage=true;imageToggle.checked=true;resize();reset();};
        for (const id of ['tissueVisible','regionVisible','ov-size','ov-opacity']) $(id).oninput=draw;
        mode.onchange=()=>{
            status.textContent = matched ? 'Registered spot coordinates.' : 'Native coordinates from the reviewed sample.';
            refresh();
        };
        field.onchange=()=>{refresh();reset();};
        canvas.addEventListener('wheel',e=>{
            e.preventDefault(); const box=canvas.getBoundingClientRect();
            magnify(Math.exp(-e.deltaY*.0015),e.clientX-box.left,e.clientY-box.top);
        },{passive:false});
        canvas.onkeydown=e=>{
            if (e.key==='+' || e.key==='=') magnify(1.4);
            else if (e.key==='-') magnify(1/1.4);
            else if (e.key==='0') reset();
            else if (e.key.startsWith('Arrow')) {
                dx+=e.key==='ArrowRight'?30:e.key==='ArrowLeft'?-30:0;
                dy+=e.key==='ArrowDown'?30:e.key==='ArrowUp'?-30:0; draw();
            } else return;
            e.preventDefault();
        };
        let drag;
        canvas.onpointerdown=e=>{
            drag={x:e.clientX,y:e.clientY,dx,dy}; canvas.setPointerCapture(e.pointerId);
        };
        canvas.onpointermove=e=>{
            if (!drag) return;
            dx=drag.dx+e.clientX-drag.x; dy=drag.dy+e.clientY-drag.y; draw();
        };
        canvas.onpointerup=e=>{
            if (!drag) return;
            if (Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<5) {
                const box=canvas.getBoundingClientRect();
                let closest=-1, distance=Math.max(10,radius()+3);
                for (const i of shown) {
                    const [x,y]=pointAt(i),d=Math.hypot(x-e.clientX+box.left,y-e.clientY+box.top);
                    if (d<distance) { distance=d; closest=i; }
                }
                inspect(closest);
            }
            drag=null;
        };
        canvas.onlostpointercapture=()=>{drag=null;};
        $('ov-save').onclick=()=>{
            const link=node('a','');
            link.download=('ST-'+(data?'HOLD-':'')+record.sample+'-'+mode.value+'-'+feature+'.png').replace(/[^\w.-]/g,'_');
            link.href=canvas.toDataURL('image/png'); link.click();
        };
        const queryPublic=async q=>(await read(tissue+'search',{slide:slide.sample,q})).matches.filter(m=>m.targeted);
        async function expression() {
            const ticket=++geneTicket, target=gene.value.trim();
            if (!target) {status.textContent='Enter a measured gene or feature ID.';return;}
            status.textContent='Reading measured expression…';
            try {
                let layer;
                if (matched) {
                    const hits=await queryPublic(target);
                    const match=hits.find(m=>[m.id,m.symbol].some(s=>s?.toLowerCase()===target.toLowerCase())) || (hits.length===1 && hits[0]);
                    if (!match) throw Error();
                    const result=await read(tissue+'expression',{slide:slide.sample,gene:match.id});
                    if (ticket!==geneTicket) return;
                    if (result.total_spots!==registered.spots.length || result.targeted!==true) throw Error();
                    const values=Array(result.total_spots).fill(0), raw=values.slice();
                    for (const [i,n,v] of result.values) { values[i]=v; raw[i]=n; }
                    feature=result.symbol || result.id;
                    layer={title:feature+' · expression',values:spotOrder.map(i=>values[i]),note:'log(1 + UMI per 10,000 panel UMIs).'};
                    layers.raw={title:feature+' · raw UMI',values:spotOrder.map(i=>raw[i])};
                    addLayer('raw',layers.raw.title);
                } else {
                    const result=await api('overview-gene',{target});
                    if (ticket!==geneTicket) return;
                    if (result.axis_key!==source.axis_key || result.values.length!==source.ids.length) throw Error();
                    feature=target;
                    layer={title:target+' · expression',values:result.values,note:source.notes.gene};
                }
                layers.gene=layer; addLayer('gene',layer.title); mode.value='gene'; refresh();
                status.textContent='Showing '+feature+' on the recorded observation axis. Missing measurements remain unassigned.';
                for (const id of ['st-native-viewer','st-sample-map-viewer']) {
                    const link=$(id); if (!link.href) continue;
                    const next=new URL(link.href); next.searchParams.set('gene',feature); link.href=next.href;
                }
            } catch {
                if (ticket===geneTicket) status.textContent='No unique measurement could be loaded. Check the gene or feature ID. The displayed layer is unchanged.';
            }
        }
        $('ov-controls').onsubmit=e=>{e.preventDefault();expression();};
        gene.oninput=()=>{
            clearTimeout(searchTimer); suggest?.abort();
            const signal=(suggest=new AbortController()).signal, target=gene.value.trim();
            $('ov-genes').replaceChildren();
            if (target.length<2) return;
            searchTimer=setTimeout(async()=>{
                try {
                    const options=matched ? (await queryPublic(target)).map(m=>[m.symbol,m.id]) :
                        (await api('overview-search',{target},signal)).matches;
                    if (!signal.aborted) $('ov-genes').replaceChildren(...options.map(([name,id])=>new Option(id||name,name||id)));
                } catch { /* An exact feature query can still be submitted. */ }
            },240);
        };
        if (Object.keys(source.markers).length) {
            const section=$('ov-markers'), list=section.querySelector('div');
            section.hidden=false;
            list.append(node('p','Leading genes in each recorded domain marker table. '+(source.notes.markers || '')));
            for (const [name,genes] of Object.entries(source.markers)) {
                const line=node('div',''); line.append(node('strong',name));
                for (const symbol of genes) {
                    const b=node('button',symbol); b.type='button'; b.className='btn';
                    b.onclick=()=>{gene.value=symbol;expression();canvas.scrollIntoView({block:'center'});};
                    line.append(b);
                }
                list.append(line);
            }
        }
        if (data?.pmid && /^\d+$/.test(data.pmid)) {
            const link=node('a','PubMed '+data.pmid);
            link.href='https://pubmed.ncbi.nlm.nih.gov/'+data.pmid+'/';
            $('study-information').append(link);
        }
        new ResizeObserver(resize).observe(canvas);
        refresh(true);
        if (matched || url.searchParams.has('gene')) await expression();
    }
    window.SpatialOverview={open};
})();
